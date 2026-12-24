import { prisma } from "../config/index.js";
import { isFullyVerified, type VerificationStepState } from "./verification-status.js";

export async function approveDatingApplication(
  userId: string,
  reviewerId: string | null,
): Promise<void> {
  const existing = await prisma.datingApplication.findUnique({
    where: { userId },
    select: { reviewerId: true },
  });
  const reviewedAt = new Date();
  const effectiveReviewerId = reviewerId ?? existing?.reviewerId ?? null;
  await prisma.datingApplication.upsert({
    where: { userId },
    create: { userId, status: "APPROVED", reviewerId: effectiveReviewerId, reviewedAt },
    update: { status: "APPROVED", reviewerId: effectiveReviewerId, reviewedAt },
  });
}

export async function approveDatingApplicationForVerification(
  userProfileId: string,
  reviewerId: string | null,
): Promise<boolean> {
  const userProfile = await prisma.userProfile.findUnique({
    where: { id: userProfileId },
    select: { userId: true },
  });
  if (!userProfile) return false;

  await approveDatingApplication(userProfile.userId, reviewerId);
  return true;
}

type DatingVerificationState = VerificationStepState & {
  isVerified?: boolean | null;
  documentApprovedBy?: string | null;
  faceApprovedBy?: string | null;
  bioDataApprovedBy?: string | null;
};

/**
 * A dating application may only be auto-approved when all verification steps
 * are complete. `isVerified` is the persisted signal; `isFullyVerified` also
 * covers rows that were completed through older approval paths.
 */
export function isDatingVerificationComplete(
  verification: DatingVerificationState | null,
): boolean {
  if (!verification) return false;
  return Boolean(verification.isVerified) || isFullyVerified(verification);
}

/**
 * Build the initial DatingApplication row for a user from their current
 * verification state. Fully verified users are created as APPROVED so opening
 * the admin queue can never turn them into bogus pending requests.
 */
export function buildDatingApplicationCreate(input: {
  userId: string;
  verification?: DatingVerificationState | null;
}): {
  userId: string;
  status: "APPROVED" | "PENDING";
  reviewerId: string | null;
  reviewedAt: Date | null;
  notes?: string;
} {
  const approved = isDatingVerificationComplete(input.verification ?? null);
  const reviewerId =
    input.verification?.documentApprovedBy ??
    input.verification?.faceApprovedBy ??
    input.verification?.bioDataApprovedBy ??
    null;
  return {
    userId: input.userId,
    status: approved ? "APPROVED" : "PENDING",
    reviewerId: approved ? reviewerId : null,
    reviewedAt: approved ? new Date() : null,
    ...(approved ? { notes: "Auto-approved from completed profile verification" } : {}),
  };
}

/**
 * Ensure every supplied userId has a DatingApplication row, deriving the
 * initial status from verification instead of defaulting to PENDING. Used by
 * the admin queue read and by dating profile initialization so no path can
 * manufacture pending requests for already-verified users.
 */
export async function ensureDatingApplicationsForUsers(userIds: string[]): Promise<number> {
  const uniqueIds = [...new Set(userIds)];
  if (uniqueIds.length === 0) return 0;

  const [existing, users] = await Promise.all([
    prisma.datingApplication.findMany({
      where: { userId: { in: uniqueIds } },
      select: { userId: true },
    }),
    prisma.user.findMany({
      where: { id: { in: uniqueIds } },
      select: {
        id: true,
        profile: { select: { profileVerification: true } },
      },
    }),
  ]);

  const existingIds = new Set(existing.map((a) => a.userId));
  const verificationByUser = new Map(
    users.map((u) => [u.id, u.profile?.profileVerification ?? null]),
  );
  const data = uniqueIds
    .filter((id) => !existingIds.has(id))
    .map((userId) =>
      buildDatingApplicationCreate({
        userId,
        verification: verificationByUser.get(userId) ?? null,
      }),
    );
  if (data.length === 0) return 0;

  await prisma.datingApplication.createMany({ data, skipDuplicates: true });
  return data.length;
}
