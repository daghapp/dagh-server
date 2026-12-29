import { prisma } from "../config/index.js";
import {
  VERIFICATION_STEPS,
  getCompletedVerificationSteps,
  inferCurrentStep,
  isFullyVerified,
} from "../helpers/verification-status.js";

// ─────────────────────────────────────────
// KYC verification gate for tour-to-dating.
// The dating module (casual dating during a tour) is only unlocked once the
// user has completed every mandatory verification step (phone, profile image,
// documents). Unverified users are flagged and blocked from matching.
// ─────────────────────────────────────────

export class KYCVerificationError extends Error {
  statusCode: number;
  code: string;
  currentStep: string | null;
  details: { completedSteps: string[]; requiredSteps: readonly string[]; nextStep: string | null };

  constructor(
    message: string,
    currentStep: string | null = null,
    details: {
      completedSteps: string[];
      requiredSteps: readonly string[];
      nextStep: string | null;
    } = {
      completedSteps: [],
      requiredSteps: VERIFICATION_STEPS,
      nextStep: currentStep,
    },
  ) {
    super(message);
    this.name = "KYCVerificationError";
    this.statusCode = 403;
    this.code = "KYC_VERIFICATION_REQUIRED";
    this.currentStep = currentStep;
    this.details = details;
  }
}

export interface KYCVerdict {
  verified: boolean;
  profileExists: boolean;
  currentStep: string | null;
  completedSteps: string[];
}

/**
 * Resolve the authenticated user's KYC verification state. Returns a verdict
 * without throwing so callers can branch (proceed vs. block).
 */
export async function getKYCVerificationState(userId: string): Promise<KYCVerdict> {
  const now = new Date();
  const [userProfile, approvedCardLinks] = await Promise.all([
    prisma.userProfile.findUnique({ where: { userId } }),
    prisma.userCardLink.findMany({
      where: {
        userId,
        card: {
          status: "APPROVED",
          OR: [{ expiryDate: null }, { expiryDate: { gt: now } }],
        },
      },
      orderBy: { linkedAt: "desc" },
      select: { id: true },
      take: 1,
    }),
  ]);
  const approvedCard = approvedCardLinks[0] ?? null;

  const verification = userProfile
    ? await prisma.profileVerification.findUnique({
        where: { userProfileId: userProfile.id },
      })
    : null;

  const profileVerified = isFullyVerified(verification);
  const cardVerified = Boolean(approvedCard);
  const verified = profileVerified || cardVerified;

  return {
    verified,
    profileExists: userProfile !== null,
    currentStep:
      cardVerified && !profileVerified
        ? null
        : inferCurrentStep(verification, verification?.validationStep ?? null),
    completedSteps: cardVerified
      ? [...VERIFICATION_STEPS]
      : getCompletedVerificationSteps(verification),
  };
}

/**
 * Verify the user is KYC-clean for dating. Throws KYCVerificationError (HTTP 403)
 * when any verification step is incomplete or rejected, which the controller
 * converts into a block response prompting the user to finish verification.
 */
export async function requireKYCVerification(userId: string): Promise<KYCVerdict> {
  const verdict = await getKYCVerificationState(userId);

  if (!verdict.verified) {
    throw new KYCVerificationError(
      "Complete identity verification to unlock casual dating on your tour.",
      verdict.currentStep,
      {
        completedSteps: verdict.completedSteps,
        requiredSteps: VERIFICATION_STEPS,
        nextStep: verdict.currentStep,
      },
    );
  }

  return verdict;
}
