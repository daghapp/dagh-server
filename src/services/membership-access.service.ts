// ─────────────────────────────────────────
// Membership verification gate
// ─────────────────────────────────────────
// Posting, hosting, fundraising and listing property require a verified member.
// Two records can establish that:
//
//   IdentityVerification (the original per-user pipeline), APPROVED, or
//   VerificationCard (the reusable vault), APPROVED and not expired.
//
// The card path is what lets a member verified in one module act in another
// without re-uploading their ID. Both are checked server-side; a client flag is
// never accepted as proof.

import { prisma } from "../config/index.js";

export interface MembershipCardSummary {
  id: string;
  cardCode: string;
  status: string;
  gender: string | null;
  isGenderLocked: boolean;
  expiryDate: Date | null;
}

export interface MembershipStatus {
  canPublish: boolean;
  /** The legacy identity pipeline's status, if a row exists. */
  identityStatus: string | null;
  /** The most recently linked usable card, if any. */
  card: MembershipCardSummary | null;
  /**
   * NO_IDENTITY | NOT_APPROVED | CARD_PENDING | CARD_EXPIRED | CARD_REVOKED |
   * VERIFIED. The client uses this to choose between "finish verification",
   * "wait for review" and "reconnect".
   */
  reason: string;
}

export async function getMembershipStatus(userId: string): Promise<MembershipStatus> {
  const [identity, links] = await Promise.all([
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

  const now = new Date();
  const approvedCard =
    links
      .map((link) => link.card)
      .find(
        (card) => card.status === "APPROVED" && (card.expiryDate === null || card.expiryDate > now),
      ) ?? null;

  if (identity?.status === "APPROVED" || approvedCard) {
    return {
      canPublish: true,
      identityStatus: identity?.status ?? null,
      card: approvedCard,
      reason: "VERIFIED",
    };
  }

  const latest = links[0]?.card ?? null;
  let reason = "NO_IDENTITY";
  if (latest) {
    if (latest.status === "REVOKED") reason = "CARD_REVOKED";
    else if (latest.expiryDate && latest.expiryDate <= now) reason = "CARD_EXPIRED";
    else reason = "CARD_PENDING";
  } else if (identity) {
    reason = "NOT_APPROVED";
  }

  return {
    canPublish: false,
    identityStatus: identity?.status ?? null,
    card: latest,
    reason,
  };
}
