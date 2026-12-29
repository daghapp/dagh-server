// ─────────────────────────────────────────
// Membership verification gate
// ─────────────────────────────────────────
// Posting, hosting, fundraising and listing property require a verified member.
//
// The source of truth is the shared member-verification predicate
// (member-verification.service.ts). A member is verified by profile KYC,
// an approved legacy IdentityVerification, or an approved unexpired vault card.
// Fraud signals (revoked / flagged-duplicate card) override everything.

import {
  getMemberVerification,
  type MemberVerificationCard,
} from "./member-verification.service.js";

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
  /** The most relevant linked card (approved / fraud / latest), if any. */
  card: MembershipCardSummary | null;
  /**
   * VERIFIED | NO_IDENTITY | NOT_APPROVED | CARD_PENDING | CARD_EXPIRED |
   * CARD_REVOKED | FLAGGED_DUPLICATE. The client uses this to choose the CTA.
   */
  reason: string;
  /** Which record satisfied verification (optional, for support/debugging). */
  source?: "PROFILE_KYC" | "IDENTITY" | "CARD" | null;
}

function toCardSummary(card: MemberVerificationCard | null): MembershipCardSummary | null {
  if (!card) return null;
  return {
    id: card.id,
    cardCode: card.cardCode,
    status: card.status,
    gender: card.gender,
    isGenderLocked: card.isGenderLocked,
    expiryDate: card.expiryDate,
  };
}

export async function getMembershipStatus(userId: string): Promise<MembershipStatus> {
  const v = await getMemberVerification(userId);
  return {
    canPublish: v.verified,
    identityStatus: v.identityStatus,
    card: toCardSummary(v.card),
    reason: v.reason,
    source: v.source,
  };
}
