import { prisma } from "../../config/index.js";
import { logAdminActivity } from "../../helpers/admin-activity.js";
import { VerificationStatus } from "../../../generated/prisma/client.js";
import type { Prisma } from "../../../generated/prisma/client.js";
import {
  inferCurrentStep,
  isPatchFullyVerified,
  mergeVerificationState,
} from "../../helpers/verification-status.js";
import {
  NEEDS_REUPLOAD_REASON_CODES,
  REJECTION_REASON_CODE_VALUES,
  buildRiskAndCompleteness,
  buildVerificationPacket,
  computeQueueStatus,
  normalizeRejectionReasonCode,
  type VerificationSection,
} from "../../helpers/verification-packet.js";
import { buildSignedVerificationMediaSet } from "../../helpers/verification-media.js";
import { approveDatingApplicationForVerification } from "../../helpers/dating-verification-sync.js";

export type DecisionSection = VerificationSection | "ALL";
export type DecisionAction = "APPROVED" | "REJECTED" | "NEEDS_REUPLOAD";

export class VerificationDecisionError extends Error {
  statusCode: number;
  code: string;
  details?: unknown;
  constructor(message: string, statusCode: number, code: string, details?: unknown) {
    super(message);
    this.name = "VerificationDecisionError";
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

export interface DecisionInput {
  section?: unknown;
  action?: unknown;
  decision?: unknown;
  reasonCode?: unknown;
  reason_code?: unknown;
  code?: unknown;
  reason?: unknown;
  note?: unknown;
  manualOverride?: unknown;
  manual_override?: unknown;
  overrideNote?: unknown;
  override_note?: unknown;
}

export interface DecisionOptions {
  /** Unified decisions require a structured code whenever a section is rejected. */
  requireReasonCode: boolean;
}

function normalizeToken(raw: unknown): string {
  return String(raw ?? "")
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, "_");
}

export function normalizeDecisionSection(raw: unknown): DecisionSection {
  const value = normalizeToken(raw);
  if (value === "BIO_DATA" || value === "BIODATA" || value === "BIO") return "BIO_DATA";
  if (value === "FACE" || value === "FACIAL" || value === "FACIAL_MATCH" || value === "SELFIE") {
    return "FACE";
  }
  if (value === "DOCUMENT" || value === "DOCUMENTS" || value === "DOC" || value === "ID_DOCUMENT") {
    return "DOCUMENT";
  }
  if (value === "ALL" || value === "BATCH" || value === "BATCH_ALL" || value === "EVERYTHING") {
    return "ALL";
  }
  throw new VerificationDecisionError(
    "section must be one of BIO_DATA, FACE, DOCUMENT, ALL",
    400,
    "INVALID_SECTION",
  );
}

export function normalizeDecisionAction(raw: unknown): DecisionAction {
  const value = normalizeToken(raw);
  if (value === "APPROVE" || value === "APPROVED") return "APPROVED";
  if (value === "REJECT" || value === "REJECTED") return "REJECTED";
  if (
    value === "REQUEST_REUPLOAD" ||
    value === "REQUEST_RESUBMISSION" ||
    value === "NEEDS_REUPLOAD" ||
    value === "REUPLOAD"
  ) {
    return "NEEDS_REUPLOAD";
  }
  throw new VerificationDecisionError(
    "action must be APPROVE, REJECT or REQUEST_REUPLOAD",
    400,
    "INVALID_ACTION",
  );
}

function optionalText(raw: unknown): string | null {
  return typeof raw === "string" && raw.trim() ? raw.trim() : null;
}

/**
 * Resolve the rejection code + optional reviewer note.
 *
 * Rejections always carry a canonical `reasonCode` (one of
 * {@link REJECTION_REASON_CODE_VALUES}). The legacy `reason` field is accepted
 * as a code alias so older clients keep working; a free-text legacy `reason`
 * is only treated as the note when an explicit structured code is also sent.
 */
export function resolveDecisionReason(
  input: DecisionInput,
  action: DecisionAction,
  options: DecisionOptions,
): { reasonCode: string | null; note: string | null } {
  const explicitCode = input.reasonCode ?? input.reason_code ?? input.code;
  const rawCode = explicitCode !== undefined ? explicitCode : input.reason;
  const explicitNote =
    input.note ??
    input.overrideNote ??
    input.override_note ??
    (explicitCode !== undefined ? input.reason : undefined);

  if (action === "APPROVED") {
    const note =
      optionalText(input.note) ??
      optionalText(input.overrideNote) ??
      optionalText(input.override_note) ??
      (normalizeRejectionReasonCode(input.reason) ? null : optionalText(input.reason));
    return { reasonCode: null, note };
  }

  const code = normalizeRejectionReasonCode(rawCode);
  if (!code) {
    if (optionalText(rawCode) && rawCode !== null && rawCode !== "") {
      // Distinguish "some text was supplied but it is not a known code" from
      // "nothing was supplied" so the UI can tell the reviewer what to fix.
      if (options.requireReasonCode) {
        throw new VerificationDecisionError(
          "Unknown rejection reason code",
          400,
          "INVALID_REJECTION_REASON_CODE",
          { allowedReasonCodes: REJECTION_REASON_CODE_VALUES },
        );
      }
    }
    if (options.requireReasonCode) {
      throw new VerificationDecisionError(
        "A structured rejection reason code is required",
        400,
        "REJECTION_REASON_CODE_REQUIRED",
        { allowedReasonCodes: REJECTION_REASON_CODE_VALUES },
      );
    }
    return { reasonCode: null, note: optionalText(explicitNote) };
  }

  const candidateNote = optionalText(explicitNote);
  const note = candidateNote && candidateNote === String(rawCode).trim() ? null : candidateNote;
  return { reasonCode: code, note };
}

interface VerificationRow {
  id: string;
  userProfileId: string;
  phone_number_verified?: boolean;
  bio_profile_verification?: boolean;
  document_verification?: boolean;
  isVerified?: boolean;
  validationStep?: string | null;
  bioDataStatus?: string;
  faceStatus?: string;
  documentStatus?: string;
  bioDataRejectionCode?: string | null;
  faceRejectionCode?: string | null;
  documentRejectionCode?: string | null;
  bioDataRejectionReason?: string | null;
  faceRejectionReason?: string | null;
  documentRejectionReason?: string | null;
  [key: string]: unknown;
}

export function buildSectionDecisionUpdate(input: {
  verification: VerificationRow;
  section: VerificationSection;
  action: DecisionAction;
  reasonCode: string | null;
  note: string | null;
  adminId: string | null;
  manualOverride?: boolean;
}): {
  updateData: Record<string, unknown>;
  patch: Record<string, unknown>;
  previousStatus: string;
  newStatus: string;
} {
  const { verification, section, action, reasonCode, note, adminId } = input;
  const now = new Date();
  const patch: Record<string, unknown> = {};
  const nextStatus = action === "APPROVED" ? "APPROVED" : "REJECTED";
  const rejectionReason = note ?? reasonCode ?? null;

  if (section === "BIO_DATA") {
    const previousStatus = String(verification.bioDataStatus ?? "PENDING");
    patch.bioDataStatus = nextStatus;
    if (action === "APPROVED") {
      patch.bioDataApprovedBy = adminId;
      patch.bioDataApprovedAt = now;
      patch.bioDataApprovalReason = note;
      patch.bioDataRejectedBy = null;
      patch.bioDataRejectedAt = null;
      patch.bioDataRejectionReason = null;
      patch.bioDataRejectionCode = null;
    } else {
      patch.bioDataRejectedBy = adminId;
      patch.bioDataRejectedAt = now;
      patch.bioDataRejectionReason = rejectionReason;
      patch.bioDataRejectionCode = reasonCode;
      patch.bioDataApprovedBy = null;
      patch.bioDataApprovedAt = null;
      patch.bioDataApprovalReason = null;
    }
    const statePatch = {
      bioDataStatus: nextStatus,
      bioDataRejectionReason: action === "APPROVED" ? null : rejectionReason,
    };
    const merged = mergeVerificationState(verification as never, statePatch);
    patch.isVerified = isPatchFullyVerified(verification as never, statePatch);
    patch.validationStep = inferCurrentStep(merged, null);
    return { updateData: patch, patch, previousStatus, newStatus: nextStatus };
  }

  if (section === "FACE") {
    const previousStatus = String(verification.faceStatus ?? "PENDING");
    patch.faceStatus = nextStatus;
    patch.bio_profile_verification = action === "APPROVED";
    if (action === "APPROVED") {
      patch.faceApprovedBy = adminId;
      patch.faceApprovedAt = now;
      patch.faceApprovalReason = note;
      patch.faceRejectedBy = null;
      patch.faceRejectedAt = null;
      patch.faceRejectionReason = null;
      patch.faceRejectionCode = null;
      if (input.manualOverride) {
        patch.faceMatchManualOverride = true;
        patch.faceMatchOverrideBy = adminId;
        patch.faceMatchOverrideAt = now;
        patch.faceMatchOverrideNote = note;
      }
    } else {
      patch.faceRejectedBy = adminId;
      patch.faceRejectedAt = now;
      patch.faceRejectionReason = rejectionReason;
      patch.faceRejectionCode = reasonCode;
      patch.faceApprovedBy = null;
      patch.faceApprovedAt = null;
      patch.faceApprovalReason = null;
    }
    const statePatch = {
      faceStatus: nextStatus,
      bio_profile_verification: action === "APPROVED",
      faceRejectionReason: action === "APPROVED" ? null : rejectionReason,
    };
    const merged = mergeVerificationState(verification as never, statePatch);
    patch.isVerified = isPatchFullyVerified(verification as never, statePatch);
    patch.validationStep = inferCurrentStep(merged, null);
    return { updateData: patch, patch, previousStatus, newStatus: nextStatus };
  }

  const previousStatus = String(verification.documentStatus ?? "PENDING");
  patch.documentStatus = nextStatus;
  patch.document_verification = action === "APPROVED";
  if (action === "APPROVED") {
    patch.documentApprovedBy = adminId;
    patch.documentApprovedAt = now;
    patch.documentApprovalReason = note;
    patch.documentRejectedBy = null;
    patch.documentRejectedAt = null;
    patch.documentRejectionReason = null;
    patch.documentRejectionCode = null;
  } else {
    patch.documentRejectedBy = adminId;
    patch.documentRejectedAt = now;
    patch.documentRejectionReason = rejectionReason;
    patch.documentRejectionCode = reasonCode;
    patch.documentApprovedBy = null;
    patch.documentApprovedAt = null;
    patch.documentApprovalReason = null;
  }
  const statePatch = {
    documentStatus: nextStatus,
    document_verification: action === "APPROVED",
    documentRejectionReason: action === "APPROVED" ? null : rejectionReason,
  };
  const merged = mergeVerificationState(verification as never, statePatch);
  patch.isVerified = isPatchFullyVerified(verification as never, statePatch);
  patch.validationStep = inferCurrentStep(merged, null);
  return { updateData: patch, patch, previousStatus, newStatus: nextStatus };
}

async function safeAudit(input: {
  actorId: string | null;
  entityId: string;
  action: string;
  note?: string | null;
  metadata: Record<string, unknown>;
}) {
  if (!input.actorId) return;
  try {
    await logAdminActivity({
      actorId: input.actorId,
      entityType: "PROFILE_VERIFICATION",
      entityId: input.entityId,
      action: input.action,
      note: input.note ?? undefined,
      metadata: input.metadata,
    });
  } catch (error) {
    // Audit failures must never turn a successful verification decision into a
    // 500, and legacy unit tests mock prisma without adminActivityLog.
    console.error("[admin-verification] audit log failed:", error);
  }
}

async function resolveAuditEntityId(verification: VerificationRow): Promise<string> {
  try {
    const profile = await prisma.userProfile?.findUnique?.({
      where: { id: verification.userProfileId },
      select: { userId: true },
    });
    if (profile?.userId) return profile.userId;
  } catch {
    // fall through to profile id
  }
  return verification.userProfileId;
}

/**
 * Apply a single section decision (also used by the legacy section endpoints).
 * Returns the raw updated ProfileVerification row.
 */
export async function decideSection(options: {
  verificationId: string;
  adminId: string | null;
  section: VerificationSection;
  action: DecisionAction;
  reasonCode: string | null;
  note: string | null;
  manualOverride?: boolean;
  requireReasonCode?: boolean;
}): Promise<Record<string, unknown>> {
  const verification = (await prisma.profileVerification.findUnique({
    where: { id: options.verificationId },
  })) as VerificationRow | null;
  if (!verification) {
    throw new VerificationDecisionError(
      "Profile verification not found",
      404,
      "VERIFICATION_NOT_FOUND",
    );
  }

  const { updateData, previousStatus, newStatus } = buildSectionDecisionUpdate({
    verification,
    section: options.section,
    action: options.action,
    reasonCode: options.reasonCode,
    note: options.note,
    adminId: options.adminId,
    manualOverride: options.manualOverride,
  });

  const updated = await prisma.profileVerification.update({
    where: { id: options.verificationId },
    data: updateData as Prisma.ProfileVerificationUpdateInput,
  });

  const previousQueueStatus = computeQueueStatus(verification as never);
  const newQueueStatus = computeQueueStatus({
    ...verification,
    ...updateData,
  } as never);
  const isFaceOverride =
    options.section === "FACE" && options.action === "APPROVED" && Boolean(options.manualOverride);
  const entityId = await resolveAuditEntityId(verification);
  const timestamp = new Date().toISOString();
  await safeAudit({
    actorId: options.adminId,
    entityId,
    action: isFaceOverride
      ? "FACE_MANUAL_OVERRIDE"
      : options.action === "APPROVED"
        ? `${options.section}_APPROVED`
        : options.action === "NEEDS_REUPLOAD"
          ? `${options.section}_NEEDS_REUPLOAD`
          : `${options.section}_REJECTED`,
    note: options.note ?? options.reasonCode,
    metadata: {
      verificationId: options.verificationId,
      section: options.section,
      previousStatus,
      newStatus,
      previousQueueStatus,
      newQueueStatus,
      reasonCode: options.reasonCode,
      reason: options.note ?? options.reasonCode,
      note: options.note,
      reviewerId: options.adminId,
      timestamp,
      manualOverride: Boolean(options.manualOverride),
      isVerified: updateData.isVerified,
      validationStep: updateData.validationStep,
    },
  });

  if (options.action === "APPROVED" && updateData.isVerified === true) {
    await approveDatingApplicationForVerification(verification.userProfileId, options.adminId);
  }

  return updated as unknown as Record<string, unknown>;
}

/**
 * Strict unified decision entrypoint used by `PATCH /admin/profile-verifications/:id/decision`.
 * Rejections require a canonical structured reason code; batch ALL approval
 * requires the completeness strip to pass (unless an audited manual override is
 * explicitly requested for a non-missing-evidence check).
 */
export async function decideVerification(input: {
  verificationId: string;
  adminId: string | null;
  decision: DecisionInput;
}): Promise<{
  verification: Record<string, unknown>;
  packet: ReturnType<typeof buildVerificationPacket>;
}> {
  const action = normalizeDecisionAction(input.decision.action ?? input.decision.decision);
  const rawSection = input.decision.section;
  const section =
    rawSection === undefined || rawSection === null || rawSection === ""
      ? action === "APPROVED" && (input.decision as { batch?: unknown }).batch
        ? "ALL"
        : rawSection
      : rawSection;
  const normalizedSection = normalizeDecisionSection(section);
  const { reasonCode, note } = resolveDecisionReason(input.decision, action, {
    requireReasonCode: true,
  });
  const manualOverride =
    input.decision.manualOverride === true || input.decision.manual_override === true;

  const verification = (await prisma.profileVerification.findUnique({
    where: { id: input.verificationId },
    include: { userProfile: { include: { user: true } } },
  })) as
    | (VerificationRow & {
        userProfile?: Record<string, any> | null;
      })
    | null;
  if (!verification) {
    throw new VerificationDecisionError(
      "Profile verification not found",
      404,
      "VERIFICATION_NOT_FOUND",
    );
  }

  // Some callers/mocks fetch the profile separately; resolve it lazily so
  // completeness checks always see the real bio/document fields.
  if (!verification.userProfile) {
    try {
      const fallbackProfile = await prisma.userProfile?.findUnique?.({
        where: { id: verification.userProfileId },
        include: { user: { select: USER_PUBLIC_SELECT } },
      });
      if (fallbackProfile) {
        verification.userProfile = fallbackProfile as Record<string, any>;
      }
    } catch {
      // ignore — completeness checks will report missing evidence
    }
  }

  let updated: Record<string, unknown>;

  if (normalizedSection === "ALL") {
    const isApprove = action === "APPROVED";
    const profile = verification.userProfile ?? {};
    const risk = buildRiskAndCompleteness({ verification, profile });

    if (isApprove) {
      if (risk.missing.length > 0) {
        throw new VerificationDecisionError(
          "Cannot batch approve until all required evidence is present",
          409,
          "VERIFICATION_INCOMPLETE",
          { missing: risk.missing, checks: risk },
        );
      }
      if (!manualOverride && risk.blockingChecks.length > 0) {
        throw new VerificationDecisionError(
          "Cannot batch approve until all verification checks pass",
          409,
          "VERIFICATION_CHECKS_FAILED",
          {
            missing: risk.missing,
            blockingChecks: risk.blockingChecks,
            checks: risk,
            manualOverrideAllowed: true,
          },
        );
      }
    }

    const now = new Date();
    const rejectionReason = note ?? reasonCode ?? null;
    const rejectedState = {
      ...verification,
      bioDataStatus: "REJECTED",
      faceStatus: "REJECTED",
      documentStatus: "REJECTED",
      bio_profile_verification: false,
      document_verification: false,
    };
    const data: Record<string, unknown> = {
      isVerified: isApprove,
      phone_number_verified: isApprove ? true : verification.phone_number_verified,
      bio_profile_verification: isApprove,
      document_verification: isApprove,
      bioDataStatus: isApprove ? "APPROVED" : "REJECTED",
      faceStatus: isApprove ? "APPROVED" : "REJECTED",
      documentStatus: isApprove ? "APPROVED" : "REJECTED",
      bioDataRejectionCode: isApprove ? null : reasonCode,
      faceRejectionCode: isApprove ? null : reasonCode,
      documentRejectionCode: isApprove ? null : reasonCode,
      bioDataRejectionReason: isApprove ? null : rejectionReason,
      faceRejectionReason: isApprove ? null : rejectionReason,
      documentRejectionReason: isApprove ? null : rejectionReason,
      validationStep: isApprove
        ? "DOCUMENT_VERIFICATION"
        : inferCurrentStep(rejectedState as never, null),
      verification_message: isApprove
        ? "All verification sections approved"
        : (note ?? reasonCode ?? "Verification rejected"),
      ...(isApprove
        ? {
            bioDataApprovedBy: input.adminId,
            bioDataApprovedAt: now,
            bioDataApprovalReason: note,
            faceApprovedBy: input.adminId,
            faceApprovedAt: now,
            faceApprovalReason: note,
            documentApprovedBy: input.adminId,
            documentApprovedAt: now,
            documentApprovalReason: note,
            bioDataRejectedBy: null,
            bioDataRejectedAt: null,
            faceRejectedBy: null,
            faceRejectedAt: null,
            documentRejectedBy: null,
            documentRejectedAt: null,
            ...(manualOverride
              ? {
                  faceMatchManualOverride: true,
                  faceMatchOverrideBy: input.adminId,
                  faceMatchOverrideAt: now,
                  faceMatchOverrideNote: note,
                }
              : {}),
          }
        : {
            bioDataRejectedBy: input.adminId,
            bioDataRejectedAt: now,
            faceRejectedBy: input.adminId,
            faceRejectedAt: now,
            documentRejectedBy: input.adminId,
            documentRejectedAt: now,
            bioDataApprovedBy: null,
            bioDataApprovedAt: null,
            faceApprovedBy: null,
            faceApprovedAt: null,
            documentApprovedBy: null,
            documentApprovedAt: null,
          }),
    };
    updated = (await prisma.profileVerification.update({
      where: { id: input.verificationId },
      data: data as Prisma.ProfileVerificationUpdateInput,
    })) as unknown as Record<string, unknown>;
    const newQueueStatus = isApprove
      ? "APPROVED"
      : reasonCode && NEEDS_REUPLOAD_REASON_CODES.has(reasonCode)
        ? "NEEDS_REUPLOAD"
        : "REJECTED";
    await safeAudit({
      actorId: input.adminId,
      entityId: verification.userProfile?.user?.id ?? verification.userProfileId,
      action: isApprove ? "ALL_APPROVED" : "ALL_REJECTED",
      note: rejectionReason,
      metadata: {
        verificationId: input.verificationId,
        section: "ALL",
        previousStatus: computeQueueStatus(verification as never),
        newStatus: newQueueStatus,
        previousSections: {
          bioData: verification.bioDataStatus ?? "PENDING",
          face: verification.faceStatus ?? "PENDING",
          document: verification.documentStatus ?? "PENDING",
        },
        reasonCode,
        reason: rejectionReason,
        note,
        reviewerId: input.adminId,
        timestamp: now.toISOString(),
        manualOverride,
        isVerified: isApprove,
        validationStep: data.validationStep,
      },
    });
    if (isApprove) {
      await approveDatingApplicationForVerification(verification.userProfileId, input.adminId);
    }
  } else {
    updated = await decideSection({
      verificationId: input.verificationId,
      adminId: input.adminId,
      section: normalizedSection,
      action,
      reasonCode,
      note,
      manualOverride,
      requireReasonCode: true,
    });
  }

  const userProfile = verification.userProfile ?? null;
  const media = buildSignedVerificationMediaSet({
    verificationId: input.verificationId,
    profile: userProfile,
    actorId: input.adminId,
  });
  const user = userProfile?.user ?? null;
  const packet = buildVerificationPacket({
    user,
    profile: userProfile,
    verification: updated as never,
    media,
  });

  return { verification: updated, packet };
}

// ── Admin queue / detail read helpers ────────────────────────────────────────

export interface QueueFilter {
  status?: string | null;
  search?: string | null;
  limit?: number;
  offset?: number;
  actorId?: string | null;
}

function normalizeQueueFilter(value: unknown): string {
  const raw = normalizeToken(value);
  if (raw === "PENDING" || raw === "PENDING_REVIEW" || raw === "PENDING_REVIEWS") {
    return "PENDING_REVIEW";
  }
  if (raw === "NEEDS_REUPLOAD" || raw === "NEEDS_REUPLOADS" || raw === "REUPLOAD") {
    return "NEEDS_REUPLOAD";
  }
  if (raw === "APPROVED" || raw === "VERIFIED") return "APPROVED";
  if (raw === "REJECTED" || raw === "REJECT") return "REJECTED";
  if (raw === "ALL" || raw === "") return "ALL";
  return "ALL";
}

const USER_PUBLIC_SELECT = {
  id: true,
  fullName: true,
  email: true,
  phoneNumber: true,
  dateOfBirth: true,
  gender: true,
  profileImageUrl: true,
  accountType: true,
  accountStatus: true,
  createdAt: true,
} as const;

function mapVerificationRow(
  v: Record<string, any>,
  actorId: string | null,
  includeAudit = false,
  auditTrail?: unknown[],
) {
  const profile = v.userProfile ?? null;
  const user = profile?.user ?? null;
  const media = buildSignedVerificationMediaSet({
    verificationId: v.id,
    profile,
    actorId,
  });
  const packet = buildVerificationPacket({
    user,
    profile,
    verification: v,
    media,
    auditTrail: includeAudit ? auditTrail : undefined,
  });
  return {
    id: v.id,
    isVerified: v.isVerified,
    validationStep: v.validationStep,
    verificationMessage: v.verification_message,
    phoneVerified: v.phone_number_verified,
    ipAddressVerified: v.ip_address_verification,
    bioProfileVerified: v.bio_profile_verification,
    documentVerified: v.document_verification,
    createdAt: v.createdAt,
    lastUpdatedAt: v.lastUpdatedAt,
    queueStatus: computeQueueStatus(v as never),
    riskAndCompleteness: packet.riskAndCompleteness,
    completeness: packet.completeness,
    extractedDocumentData: packet.extractedDocumentData,
    biometricCheck: packet.biometricCheck,
    profileBio: packet.profileBio,
    fieldDiffs: packet.fieldDiffs,
    sections: packet.sections,
    documentInspector: packet.documentInspector,
    verificationPacket: packet,
    // Backward-compatible flattened fields (now signed short-lived URLs).
    faceScanUrl: packet.faceScanUrl,
    documentUrls: packet.documentUrls,
    documentType: packet.documentType,
    documentNumberLast4: packet.documentNumberLast4,
    documentExpiryDate: packet.documentExpiryDate,
    documentExtracted: packet.documentExtracted,
    ocrConfidence: packet.ocrConfidence,
    faceMatchScore: packet.faceMatchScore,
    livenessStatus: packet.livenessStatus,
    batchApprovalEligible: packet.batchApprovalEligible,
    bioData: packet.bioData,
    faceVerification: packet.faceVerification,
    facialMatch: packet.facialMatch,
    documents: packet.documents,
    user,
    auditTrail: includeAudit ? (auditTrail ?? []) : undefined,
  };
}

export async function listProfileVerificationsQueue(filter: QueueFilter) {
  const rows = await prisma.profileVerification.findMany({
    include: {
      userProfile: {
        include: {
          user: { select: USER_PUBLIC_SELECT },
        },
      },
    },
    orderBy: { lastUpdatedAt: "desc" },
  });

  const search = (filter.search ?? "").trim().toLowerCase();
  const searched = search
    ? rows.filter((row) => {
        const u = (row as any).userProfile?.user;
        return [u?.fullName, u?.email, u?.phoneNumber]
          .filter(Boolean)
          .some((v) => String(v).toLowerCase().includes(search));
      })
    : rows;

  const counts = {
    pendingReview: 0,
    needsReupload: 0,
    approved: 0,
    rejected: 0,
    total: searched.length,
  };
  for (const row of searched) {
    const status = computeQueueStatus(row as never);
    if (status === "PENDING_REVIEW") counts.pendingReview += 1;
    else if (status === "NEEDS_REUPLOAD") counts.needsReupload += 1;
    else if (status === "APPROVED") counts.approved += 1;
    else if (status === "REJECTED") counts.rejected += 1;
  }

  const statusFilter = normalizeQueueFilter(filter.status);
  const filtered =
    statusFilter === "ALL"
      ? searched
      : searched.filter((row) => computeQueueStatus(row as never) === statusFilter);
  const limit = Math.max(1, Math.min(100, filter.limit ?? 50));
  const offset = Math.max(0, filter.offset ?? 0);
  const page = filtered.slice(offset, offset + limit);
  const items = page.map((row) =>
    mapVerificationRow(row as Record<string, any>, filter.actorId ?? null),
  );

  return {
    rows: items,
    items,
    total: filtered.length,
    limit,
    offset,
    statusFilter: statusFilter === "ALL" ? null : statusFilter,
    counts: {
      pending_review: counts.pendingReview,
      needs_reupload: counts.needsReupload,
      approved: counts.approved,
      rejected: counts.rejected,
      total: counts.total,
      // camelCase aliases for the console badges
      pendingReview: counts.pendingReview,
      needsReupload: counts.needsReupload,
    },
  };
}

async function loadAuditTrail(userId: string, take = 50) {
  try {
    return await prisma.adminActivityLog.findMany({
      where: { entityType: "PROFILE_VERIFICATION", entityId: userId },
      orderBy: { createdAt: "desc" },
      take,
      include: { actor: { select: { id: true, fullName: true, email: true } } },
    });
  } catch {
    return [];
  }
}

export async function getProfileVerificationPacketById(
  id: string,
  actorId: string | null,
  options: { includeAudit?: boolean } = {},
) {
  const verification = await prisma.profileVerification.findUnique({
    where: { id },
    include: {
      userProfile: {
        include: {
          user: { select: USER_PUBLIC_SELECT },
        },
      },
    },
  });
  if (!verification) return null;
  const userId = (verification as any).userProfile?.user?.id;
  const includeAudit = options.includeAudit !== false;
  const auditTrail = includeAudit && userId ? await loadAuditTrail(userId) : [];
  return mapVerificationRow(verification as Record<string, any>, actorId, includeAudit, auditTrail);
}

export async function getProfileVerificationPacketByUserId(
  userId: string,
  actorId: string | null,
  options: { includeAudit?: boolean } = {},
) {
  const profile = await prisma.userProfile.findUnique({
    where: { userId },
    include: {
      user: { select: USER_PUBLIC_SELECT },
      profileVerification: true,
    },
  });
  if (!profile || !profile.profileVerification) return null;
  const includeAudit = options.includeAudit !== false;
  const auditTrail = includeAudit ? await loadAuditTrail(userId) : [];
  return mapVerificationRow(
    { ...profile.profileVerification, userProfile: profile } as Record<string, any>,
    actorId,
    includeAudit,
    auditTrail,
  );
}

export async function getProfileVerificationQueueSummary() {
  const rows = await prisma.profileVerification.findMany({
    select: {
      isVerified: true,
      bioDataStatus: true,
      faceStatus: true,
      documentStatus: true,
      bioDataRejectionCode: true,
      faceRejectionCode: true,
      documentRejectionCode: true,
    },
  });
  const counts = {
    pending_review: 0,
    needs_reupload: 0,
    approved: 0,
    rejected: 0,
    total: rows.length,
  };
  for (const row of rows) {
    const status = computeQueueStatus(row as never);
    if (status === "PENDING_REVIEW") counts.pending_review += 1;
    else if (status === "NEEDS_REUPLOAD") counts.needs_reupload += 1;
    else if (status === "APPROVED") counts.approved += 1;
    else counts.rejected += 1;
  }
  return {
    ...counts,
    pendingReview: counts.pending_review,
    needsReupload: counts.needs_reupload,
  };
}

export async function getProfileVerificationAuditTrail(userId: string) {
  return loadAuditTrail(userId, 100);
}

/** Status helper used by admin list filter. */
export function queueFilterStatus(value: unknown): string {
  return normalizeQueueFilter(value);
}

/** Expose the canonical reason-code list to controllers/validators. */
export { REJECTION_REASON_CODE_VALUES, VerificationStatus };
export type { VerificationSection };
