// ─────────────────────────────────────────
// Reusable identification-card vault
// ─────────────────────────────────────────
// One canonical card per real ID document, linked into modules rather than
// re-uploaded per module. Two rules shape everything here:
//
//   1. A fingerprint, not a client id, decides whether a submission is a
//      duplicate. The client never chooses which existing card it is linked to.
//   2. Gender is immutable once confirmed against a card. The API rejects the
//      change first, and a database trigger rejects it again for any writer that
//      bypasses this service.
//
// Document numbers are never stored in the clear: only a SHA-256 hash and the
// last four characters, both for display and support.

import crypto from "node:crypto";
import { prisma } from "../../config/index.js";
import { VerificationCardStatus } from "../../../generated/prisma/client.js";
import { normalizeGender } from "../../helpers/dating-gender.js";

export const CARD_CONTEXTS = ["dating", "profile", "membership"] as const;
export type CardContext = (typeof CARD_CONTEXTS)[number];

export const REVIEW_DECISIONS = ["APPROVE", "REJECT", "REQUEST_RESUBMISSION"] as const;
export type ReviewDecision = (typeof REVIEW_DECISIONS)[number];

export class GenderLockedError extends Error {
  readonly code = "GENDER_LOCKED";
  constructor(readonly lockedGender: string) {
    super(`Gender is locked to ${lockedGender} by your verified identification card.`);
    this.name = "GenderLockedError";
  }
}

export class CardNotFoundError extends Error {
  readonly code = "CARD_NOT_FOUND";
  constructor() {
    super("Verification card not found");
    this.name = "CardNotFoundError";
  }
}

export class CardNotReviewableError extends Error {
  readonly code = "CARD_NOT_REVIEWABLE";
  constructor(message: string) {
    super(message);
    this.name = "CardNotReviewableError";
  }
}

export interface CardFingerprintInput {
  issuer?: string | null;
  country?: string | null;
  docType: string;
  docNumber: string;
  expiryDate?: Date | null;
}

/** Trim, collapse internal whitespace and upper-case a free-text component. */
function canonical(value: string | null | undefined): string {
  return (value ?? "").trim().replace(/\s+/g, " ").toUpperCase();
}

/** Document numbers differ only by separators and spacing in practice. */
export function normalizeDocNumber(value: string): string {
  return value
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");
}

export function hashDocNumber(value: string): string {
  return crypto.createHash("sha256").update(normalizeDocNumber(value)).digest("hex");
}

/**
 * SHA-256 over canonical issuer + country + type + normalized number + expiry.
 * Expiry is part of the identity on purpose: a renewed document is a different
 * card, and treating it as the same one would keep a stale expiry on record.
 */
export function computeDocFingerprint(input: CardFingerprintInput): string {
  const expiry = input.expiryDate ? input.expiryDate.toISOString().slice(0, 10) : "";
  const canonicalInput = [
    canonical(input.issuer),
    canonical(input.country),
    canonical(input.docType),
    normalizeDocNumber(input.docNumber),
    expiry,
  ].join("|");
  return crypto.createHash("sha256").update(canonicalInput).digest("hex");
}

async function nextCardCode(tx: { $queryRaw: typeof prisma.$queryRaw }): Promise<string> {
  const rows = await tx.$queryRaw<Array<{ value: bigint }>>`
    SELECT nextval('verification_card_code_seq') AS value
  `;
  const n = Number(rows[0]?.value ?? 1);
  return `CRD-${String(n).padStart(6, "0")}`;
}

// ── Gender lock ──────────────────────────────────────────────────────────────

/**
 * The locked gender for a user, if a confirmed card is linked to them or their
 * dating application has been approved. Returns null when the user has no lock
 * and may still change gender.
 *
 * Dating matching is opposite-gender, so once an application is approved a
 * later gender change would silently re-target every existing match and every
 * profile gate. The gender the approval was based on is therefore frozen.
 */
export async function getLockedGender(userId: string): Promise<string | null> {
  const link = await prisma.userCardLink.findFirst({
    where: { userId, card: { isGenderLocked: true, gender: { not: null } } },
    orderBy: { card: { genderConfirmedAt: "desc" } },
    select: { card: { select: { gender: true } } },
  });
  if (link?.card.gender) return link.card.gender;

  const application = await prisma.datingApplication.findUnique({
    where: { userId },
    select: { status: true },
  });
  if (application?.status !== "APPROVED") return null;

  // Re-saving the current value stays allowed (mirror sync); anything else is
  // refused by assertGenderMutable.
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { gender: true },
  });
  return normalizeGender(user?.gender) ?? null;
}

/**
 * Guard for every profile-edit path that can write users.gender.
 *
 * Throws when the requested value differs from a confirmed card. Writing the
 * same value again is allowed (it is how the read-only mirror is synced), so
 * callers can pass the field through unconditionally instead of special-casing.
 */
export async function assertGenderMutable(
  userId: string,
  requested: string | null | undefined,
): Promise<void> {
  if (requested === undefined) return;
  const locked = await getLockedGender(userId);
  if (!locked) return;
  const normalized = normalizeGender(requested);
  if (normalized !== locked) throw new GenderLockedError(locked);
}

// ── Submission and reuse ────────────────────────────────────────────────────

export interface SubmitCardInput {
  docType: string;
  issuer?: string | null;
  country?: string | null;
  docNumber: string;
  expiryDate?: Date | null;
  storageKeyFront: string;
  storageKeyBack?: string | null;
  selfieStorageKey?: string | null;
  gender?: string | null;
  confirmGender?: boolean;
  context?: CardContext;
}

export interface SubmitCardResult {
  card: {
    id: string;
    cardCode: string;
    status: VerificationCardStatus;
    gender: string | null;
    isGenderLocked: boolean;
  };
  /** True when an existing card owned by this user was linked instead of a new one. */
  reused: boolean;
  /** True when another account already submitted the same document. */
  flaggedDuplicate: boolean;
  link: { id: string; context: string; isPrimary: boolean };
}

/**
 * Statuses a submission can attach to. REJECTED is deliberately excluded: a
 * rejected document must produce a new card on resubmission, not revive the old
 * verdict. FLAGGED_DUPLICATE is included so the owner still sees their pending
 * case instead of silently creating a third row.
 */
function isLiveCard(status: VerificationCardStatus): boolean {
  return (
    status === VerificationCardStatus.PENDING_REVIEW ||
    status === VerificationCardStatus.APPROVED ||
    status === VerificationCardStatus.FLAGGED_DUPLICATE
  );
}

export async function submitCard(
  userId: string,
  input: SubmitCardInput,
): Promise<SubmitCardResult> {
  const fingerprint = computeDocFingerprint(input);
  const context: CardContext = input.context ?? "profile";
  const requestedGender = input.gender ? normalizeGender(input.gender) : null;

  if (input.gender && !requestedGender) {
    throw new Error("Unsupported gender value");
  }
  if (requestedGender && !input.confirmGender) {
    throw new Error("Gender confirmation is required before it can be locked");
  }

  return prisma.$transaction(async (tx) => {
    const candidates = await tx.verificationCard.findMany({
      where: { docFingerprint: fingerprint },
      include: { userLinks: { select: { userId: true } } },
      orderBy: { createdAt: "asc" },
    });

    const owned = candidates.find(
      (card) => isLiveCard(card.status) && card.userLinks.some((link) => link.userId === userId),
    );

    if (owned) {
      const link = await tx.userCardLink.upsert({
        where: { userId_cardId_context: { userId, cardId: owned.id, context } },
        update: {},
        create: { userId, cardId: owned.id, context, isPrimary: false },
        select: { id: true, context: true, isPrimary: true },
      });
      return {
        card: {
          id: owned.id,
          cardCode: owned.cardCode,
          status: owned.status,
          gender: owned.gender,
          isGenderLocked: owned.isGenderLocked,
        },
        reused: true,
        flaggedDuplicate: owned.status === VerificationCardStatus.FLAGGED_DUPLICATE,
        link,
      };
    }

    const duplicate = candidates.some((card) => isLiveCard(card.status));
    const cardCode = await nextCardCode(tx);

    const card = await tx.verificationCard.create({
      data: {
        cardCode,
        docType: input.docType,
        issuer: input.issuer ?? null,
        country: input.country ?? null,
        docNumberHash: hashDocNumber(input.docNumber),
        docNumberLast4: normalizeDocNumber(input.docNumber).slice(-4) || null,
        docFingerprint: fingerprint,
        storageKeyFront: input.storageKeyFront,
        storageKeyBack: input.storageKeyBack ?? null,
        selfieStorageKey: input.selfieStorageKey ?? null,
        expiryDate: input.expiryDate ?? null,
        status: duplicate
          ? VerificationCardStatus.FLAGGED_DUPLICATE
          : VerificationCardStatus.PENDING_REVIEW,
      },
      select: { id: true, cardCode: true, status: true, gender: true, isGenderLocked: true },
    });

    const link = await tx.userCardLink.create({
      data: { userId, cardId: card.id, context, isPrimary: true },
      select: { id: true, context: true, isPrimary: true },
    });

    // A duplicate is deliberately not allowed to lock gender: the card may not
    // belong to this account at all, and the admin investigation decides that.
    if (requestedGender && !duplicate) {
      await confirmGenderTx(tx, userId, card.id, requestedGender);
      card.gender = requestedGender;
      card.isGenderLocked = true;
    }

    return { card, reused: false, flaggedDuplicate: duplicate, link };
  });
}

export async function listMyCards(userId: string) {
  return prisma.userCardLink.findMany({
    where: { userId },
    orderBy: { linkedAt: "desc" },
    select: {
      id: true,
      context: true,
      isPrimary: true,
      linkedAt: true,
      card: {
        select: {
          id: true,
          cardCode: true,
          docType: true,
          issuer: true,
          country: true,
          docNumberLast4: true,
          expiryDate: true,
          gender: true,
          genderConfirmedAt: true,
          isGenderLocked: true,
          status: true,
          createdAt: true,
          updatedAt: true,
        },
      },
    },
  });
}

/**
 * Links a card the user already owns into another module context. The ownership
 * check is the point: a client cannot name someone else's card id and inherit
 * their verified identity.
 */
export async function linkCardToContext(userId: string, cardId: string, context: CardContext) {
  const owned = await prisma.userCardLink.findFirst({
    where: { userId, cardId },
    select: { id: true },
  });
  if (!owned) throw new CardNotFoundError();

  const card = await prisma.verificationCard.findUniqueOrThrow({
    where: { id: cardId },
    select: { id: true, cardCode: true, gender: true, isGenderLocked: true, status: true },
  });
  // A flagged duplicate or a rejected/expired/revoked card must not spread into
  // another module just because the row still exists.
  if (
    card.status !== VerificationCardStatus.APPROVED &&
    card.status !== VerificationCardStatus.PENDING_REVIEW
  ) {
    throw new CardNotReviewableError("This card is not eligible to be reused");
  }

  const link = await prisma.userCardLink.upsert({
    where: { userId_cardId_context: { userId, cardId, context } },
    update: {},
    create: { userId, cardId, context, isPrimary: false },
    select: { id: true, context: true, isPrimary: true, linkedAt: true },
  });
  return { link, card };
}

// ── Gender confirmation ─────────────────────────────────────────────────────

async function confirmGenderTx(
  tx: {
    user: typeof prisma.user;
    verificationCard: typeof prisma.verificationCard;
  },
  userId: string,
  cardId: string,
  gender: string,
): Promise<void> {
  // users first: the users trigger only blocks a value that contradicts an
  // already-locked card, so the first confirmation writes the mirror before the
  // lock exists. Both statements are in the caller's transaction.
  await tx.user.update({ where: { id: userId }, data: { gender } });
  await tx.verificationCard.update({
    where: { id: cardId },
    data: { gender, genderConfirmedAt: new Date(), isGenderLocked: true },
  });
}

/**
 * Confirms (and locks) the gender on a card owned by the user.
 *
 * Idempotent for the same value. A different value on an already-locked card is
 * a 409, never a silent overwrite.
 */
export async function confirmCardGender(userId: string, cardId: string, rawGender: string) {
  const gender = normalizeGender(rawGender);
  if (!gender) throw new Error("Unsupported gender value");

  // A confirmed card or an approved dating application already froze the
  // gender; identity confirmation must not quietly overwrite it.
  await assertGenderMutable(userId, gender);

  return prisma.$transaction(async (tx) => {
    const link = await tx.userCardLink.findFirst({
      where: { userId, cardId },
      select: { id: true, card: true },
    });
    if (!link) throw new CardNotFoundError();

    const card = link.card;
    if (card.isGenderLocked) {
      if (card.gender !== gender) throw new GenderLockedError(card.gender ?? "UNKNOWN");
      await tx.user.update({ where: { id: userId }, data: { gender } });
      return card;
    }

    if (
      card.status === VerificationCardStatus.FLAGGED_DUPLICATE ||
      card.status === VerificationCardStatus.REJECTED ||
      !isLiveCard(card.status)
    ) {
      throw new CardNotReviewableError(
        "Gender can only be confirmed on a card that is not flagged, rejected, revoked or expired",
      );
    }

    await confirmGenderTx(tx, userId, cardId, gender);
    return tx.verificationCard.findUniqueOrThrow({ where: { id: cardId } });
  });
}

// ── Admin review ────────────────────────────────────────────────────────────

export interface AdminCardFilters {
  status?: VerificationCardStatus | "ALL";
  q?: string;
  page?: number;
  limit?: number;
}

export async function adminListCards(filters: AdminCardFilters = {}) {
  const page = Math.max(1, filters.page ?? 1);
  const limit = Math.min(100, Math.max(1, filters.limit ?? 25));
  const q = filters.q?.trim();

  const where = {
    ...(filters.status && filters.status !== "ALL" ? { status: filters.status } : {}),
    ...(q
      ? {
          OR: [
            { cardCode: { contains: q, mode: "insensitive" as const } },
            {
              userLinks: {
                some: { user: { email: { contains: q, mode: "insensitive" as const } } },
              },
            },
            {
              userLinks: {
                some: { user: { fullName: { contains: q, mode: "insensitive" as const } } },
              },
            },
          ],
        }
      : {}),
  };

  const [rows, total] = await Promise.all([
    prisma.verificationCard.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * limit,
      take: limit,
      select: {
        id: true,
        cardCode: true,
        docType: true,
        issuer: true,
        country: true,
        docNumberLast4: true,
        expiryDate: true,
        gender: true,
        isGenderLocked: true,
        status: true,
        createdAt: true,
        updatedAt: true,
        userLinks: {
          select: {
            userId: true,
            context: true,
            isPrimary: true,
            user: { select: { id: true, fullName: true, email: true } },
          },
        },
        _count: { select: { reviews: true } },
      },
    }),
    prisma.verificationCard.count({ where }),
  ]);

  return { rows, total, page, limit };
}

export async function adminGetCard(cardId: string) {
  const card = await prisma.verificationCard.findUnique({
    where: { id: cardId },
    include: {
      userLinks: {
        orderBy: { linkedAt: "asc" },
        include: { user: { select: { id: true, fullName: true, email: true, gender: true } } },
      },
      reviews: {
        orderBy: { reviewedAt: "desc" },
        include: { reviewer: { select: { id: true, fullName: true, email: true } } },
      },
    },
  });
  if (!card) throw new CardNotFoundError();
  return card;
}

export interface DecideCardInput {
  decision: ReviewDecision;
  reasonCode?: string | null;
  notes?: string | null;
}

/**
 * Records a manual decision and the immutable review row.
 *
 * The review is written for the card's primary linked user (or the oldest link
 * when none is primary), because a review row answers "whose submission was
 * this". A card flagged as a duplicate can still be approved: that is the admin
 * resolving the collision, and the audit row records which decision they made.
 */
export async function adminDecideCard(adminId: string, cardId: string, input: DecideCardInput) {
  return prisma.$transaction(async (tx) => {
    const card = await tx.verificationCard.findUnique({
      where: { id: cardId },
      include: {
        userLinks: { orderBy: [{ isPrimary: "desc" }, { linkedAt: "asc" }], take: 1 },
      },
    });
    if (!card) throw new CardNotFoundError();
    const link = card.userLinks[0];
    if (!link) throw new CardNotReviewableError("Card is not linked to a user");

    if (card.status === VerificationCardStatus.REVOKED) {
      throw new CardNotReviewableError("Revoked cards cannot be reviewed");
    }
    if (input.decision === "APPROVE" && card.expiryDate && card.expiryDate < new Date()) {
      throw new CardNotReviewableError("Expired documents cannot be approved");
    }

    const nextStatus =
      input.decision === "APPROVE"
        ? VerificationCardStatus.APPROVED
        : VerificationCardStatus.REJECTED;

    const updated = await tx.verificationCard.update({
      where: { id: cardId },
      data: { status: nextStatus },
      select: {
        id: true,
        cardCode: true,
        status: true,
        gender: true,
        isGenderLocked: true,
      },
    });

    const review = await tx.verificationReview.create({
      data: {
        userId: link.userId,
        cardId,
        reviewerAdminId: adminId,
        decision: input.decision,
        reasonCode: input.reasonCode ?? null,
        notes: input.notes ?? null,
      },
      select: { id: true, decision: true, reasonCode: true, notes: true, reviewedAt: true },
    });

    return { card: updated, review };
  });
}
