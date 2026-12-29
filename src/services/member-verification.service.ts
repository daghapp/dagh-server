// ─────────────────────────────────────────
// Shared member verification predicate
// ─────────────────────────────────────────
// One source of truth for "is this member verified?" used by both gates and by
// the status endpoints:
//
//   - Dating gate: requireKYCVerification (kyc-verification.service.ts)
//   - Community gate: requireVerified middleware -> getMembershipStatus()
//   - GET /verification/status
//   - GET /verification/cards/membership
//
// A member is verified when ANY of these records is good:
//   - ProfileVerification (profile KYC: phone + selfie + document) is fully
//     verified (derived via isFullyVerified(), never the stored isVerified flag)
//   - IdentityVerification.status === APPROVED (legacy identity pipeline)
//   - A linked VerificationCard is APPROVED and not expired
//
// Fraud signals override everything, whichever record verified the member:
//   - a linked card is REVOKED  -> CARD_REVOKED
//   - a linked card is FLAGGED_DUPLICATE -> FLAGGED_DUPLICATE

import { prisma } from "../config/index.js";
import { isFullyVerified } from "../helpers/verification-status.js";

export type MemberVerificationSource = "PROFILE_KYC" | "IDENTITY" | "CARD";

export interface MemberVerificationCard {
  id: string;
  cardCode: string;
  status: string;
  gender: string | null;
  isGenderLocked: boolean;
  expiryDate: Date | null;
}

export interface MemberVerificationResult {
  verified: boolean;
  /** Why the member is (or is not) verified. Stable values consumed by the app. */
  reason: string;
  /** Which record satisfied verification (only when verified). */
  source: MemberVerificationSource | null;
  /** Legacy identity pipeline status, if a row exists. */
  identityStatus: string | null;
  /** Most relevant linked card (approved card when verified via card; otherwise latest). */
  card: MemberVerificationCard | null;
  /** The loaded profile KYC record (null when the member has no profile). */
  kyc: {
    isFullyVerified: boolean;
    record: any;
  } | null;
  profileExists: boolean;
}

function isCardExpired(card: { expiryDate: Date | null }, now: Date): boolean {
  return card.expiryDate !== null && card.expiryDate <= now;
}

function pickRelevantCard(
  cards: MemberVerificationCard[],
  now: Date,
): {
  approved: MemberVerificationCard | null;
  fraud: MemberVerificationCard | null;
  latest: MemberVerificationCard | null;
} {
  const latest = cards[0] ?? null;

  // Fraud signals override everything. Prefer the most recently linked fraud card.
  const fraud =
    cards.find((c) => c.status === "REVOKED" || c.status === "FLAGGED_DUPLICATE") ?? null;

  const approved = cards.find((c) => c.status === "APPROVED" && !isCardExpired(c, now)) ?? null;

  return { approved, fraud, latest };
}

function notVerifiedReason(opts: {
  hasKyc: boolean;
  kycFullyVerified: boolean;
  identityStatus: string | null;
  latestCard: MemberVerificationCard | null;
  now: Date;
}): string {
  const { hasKyc, kycFullyVerified, identityStatus, latestCard, now } = opts;

  if (latestCard) {
    if (latestCard.status === "REVOKED") return "CARD_REVOKED";
    if (latestCard.status === "FLAGGED_DUPLICATE") return "FLAGGED_DUPLICATE";
    if (latestCard.status === "APPROVED" && isCardExpired(latestCard, now)) return "CARD_EXPIRED";
    if (latestCard.status === "PENDING_REVIEW") return "CARD_PENDING";
    // REJECTED or other non-approved card state falls through to identity/KYC reason.
  }

  if (identityStatus && identityStatus !== "APPROVED") return "NOT_APPROVED";
  if (hasKyc && !kycFullyVerified) return "NOT_APPROVED";
  return "NO_IDENTITY";
}

export async function getMemberVerification(userId: string): Promise<MemberVerificationResult> {
  const now = new Date();

  const [userProfile, identity, links] = await Promise.all([
    prisma.userProfile.findUnique({
      where: { userId },
      select: { id: true },
    }),
    prisma.identityVerification.findUnique({
      where: { userId },
      select: { status: true },
    }),
    prisma.userCardLink.findMany({
      where: { userId },
      orderBy: { linkedAt: "desc" },
      select: {
        card: {
          select: {
            id: true,
            cardCode: true,
            status: true,
            gender: true,
            isGenderLocked: true,
            expiryDate: true,
          },
        },
      },
    }),
  ]);

  const verification = userProfile
    ? await prisma.profileVerification.findUnique({
        where: { userProfileId: userProfile.id },
      })
    : null;

  const cards: MemberVerificationCard[] = links.map((l) => l.card);
  const { approved, fraud, latest } = pickRelevantCard(cards, now);

  const kycFullyVerified = isFullyVerified(verification);
  const profileExists = userProfile !== null;
  const identityStatus = identity?.status ?? null;

  // Fraud signals override everything, whichever record verified the member.
  if (fraud) {
    return {
      verified: false,
      reason: fraud.status === "FLAGGED_DUPLICATE" ? "FLAGGED_DUPLICATE" : "CARD_REVOKED",
      source: null,
      identityStatus,
      card: fraud,
      kyc: { isFullyVerified: kycFullyVerified, record: verification },
      profileExists,
    };
  }

  if (kycFullyVerified) {
    return {
      verified: true,
      reason: "VERIFIED",
      source: "PROFILE_KYC",
      identityStatus,
      card: approved ?? latest,
      kyc: { isFullyVerified: true, record: verification },
      profileExists,
    };
  }

  if (identityStatus === "APPROVED") {
    return {
      verified: true,
      reason: "VERIFIED",
      source: "IDENTITY",
      identityStatus,
      card: approved ?? latest,
      kyc: { isFullyVerified: false, record: verification },
      profileExists,
    };
  }

  if (approved) {
    return {
      verified: true,
      reason: "VERIFIED",
      source: "CARD",
      identityStatus,
      card: approved,
      kyc: { isFullyVerified: false, record: verification },
      profileExists,
    };
  }

  return {
    verified: false,
    reason: notVerifiedReason({
      hasKyc: verification !== null,
      kycFullyVerified,
      identityStatus,
      latestCard: latest,
      now,
    }),
    identityStatus,
    source: null,
    card: latest,
    kyc: { isFullyVerified: false, record: verification },
    profileExists,
  };
}
