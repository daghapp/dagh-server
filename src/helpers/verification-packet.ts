// ─────────────────────────────────────────
// Unified verification packet + workflow vocabulary
// ─────────────────────────────────────────
// The admin review drawer needs one synchronized object per user: the queue
// state, completeness strip, extracted document fields, biometric signals,
// section decisions, and field-by-field diffs against the profile bio.
//
// This module is pure and unit-testable. Media URLs are not placed here
// directly; callers pass a signer so raw Cloudinary/storage URLs can stay
// behind short-lived signed proxy URLs.
import { buildSignedVerificationMediaSet } from "./verification-media.js";

export const VERIFICATION_QUEUE_STATUSES = [
  "PENDING_REVIEW",
  "NEEDS_REUPLOAD",
  "APPROVED",
  "REJECTED",
] as const;

export type VerificationQueueStatus = (typeof VERIFICATION_QUEUE_STATUSES)[number];

export const VERIFICATION_SECTIONS = ["BIO_DATA", "FACE", "DOCUMENT"] as const;
export type VerificationSection = (typeof VERIFICATION_SECTIONS)[number];

/**
 * Structured rejection reason codes. The API accepts the canonical codes and
 * a small set of legacy aliases; UI should always send the canonical value.
 */
export const REJECTION_REASON_CODES = {
  BLURRY_ID: "BLURRY_ID",
  NAME_MISMATCH: "NAME_MISMATCH",
  DOB_MISMATCH: "DOB_MISMATCH",
  SEX_MISMATCH: "SEX_MISMATCH",
  EXPIRED_CARD: "EXPIRED_CARD",
  SELFIE_MISMATCH: "SELFIE_MISMATCH",
  FACE_NOT_DETECTED: "FACE_NOT_DETECTED",
  DOCUMENT_INCOMPLETE: "DOCUMENT_INCOMPLETE",
  DUPLICATE_DOCUMENT: "DUPLICATE_DOCUMENT",
  OTHER: "OTHER",
} as const;

export type RejectionReasonCode =
  (typeof REJECTION_REASON_CODES)[keyof typeof REJECTION_REASON_CODES];

export const REJECTION_REASON_CODE_VALUES = Object.values(REJECTION_REASON_CODES);

/** Rejections that can be fixed by uploading new evidence (Needs Re-upload). */
export const NEEDS_REUPLOAD_REASON_CODES: ReadonlySet<string> = new Set([
  REJECTION_REASON_CODES.BLURRY_ID,
  REJECTION_REASON_CODES.EXPIRED_CARD,
  REJECTION_REASON_CODES.DOCUMENT_INCOMPLETE,
  REJECTION_REASON_CODES.DUPLICATE_DOCUMENT,
]);

export function isRejectionReasonCode(value: unknown): value is RejectionReasonCode {
  return (
    typeof value === "string" &&
    (REJECTION_REASON_CODE_VALUES as readonly string[]).includes(value.trim().toUpperCase())
  );
}

export function normalizeRejectionReasonCode(value: unknown): RejectionReasonCode | null {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value !== "string") return null;
  const raw = value
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, "_");
  if (isRejectionReasonCode(raw)) return raw as RejectionReasonCode;
  // Common client aliases.
  if (raw === "BLURRY_DOCUMENT" || raw === "POOR_IMAGE_QUALITY") return "BLURRY_ID";
  if (raw === "EXPIRED_ID" || raw === "CARD_EXPIRED") return "EXPIRED_CARD";
  if (raw === "FACE_MISMATCH" || raw === "SELFIE_DOES_NOT_MATCH") return "SELFIE_MISMATCH";
  if (raw === "MISSING_DOCUMENT" || raw === "INCOMPLETE_DOCUMENT") return "DOCUMENT_INCOMPLETE";
  return null;
}

/** Accept scores in 0..1 or 0..100 and normalize to a 0..1 rounded float. */
export function normalizeConfidence(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return null;
  const normalized = n > 1 && n <= 100 ? n / 100 : n;
  if (normalized < 0) return 0;
  if (normalized > 1) return 1;
  return Math.round(normalized * 1000) / 1000;
}

export function normalizeLivenessStatus(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== "string") return null;
  const raw = value
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, "_");
  if (!raw) return null;
  const allowed = new Set(["PASSED", "FAILED", "PENDING_REVIEW", "UNAVAILABLE"]);
  if (allowed.has(raw)) return raw;
  if (raw === "PENDING" || raw === "IN_REVIEW") return "PENDING_REVIEW";
  if (raw === "PASS" || raw === "VERIFIED" || raw === "LIVE") return "PASSED";
  if (raw === "FAIL" || raw === "SPOOF_DETECTED") return "FAILED";
  return raw.slice(0, 64);
}

type VerificationLike =
  | {
      id?: string;
      isVerified?: boolean | null;
      bioDataStatus?: string | null;
      faceStatus?: string | null;
      documentStatus?: string | null;
      bioDataRejectionCode?: string | null;
      faceRejectionCode?: string | null;
      documentRejectionCode?: string | null;
      bioDataRejectionReason?: string | null;
      faceRejectionReason?: string | null;
      documentRejectionReason?: string | null;
      bioDataApprovedBy?: string | null;
      bioDataApprovedAt?: Date | null;
      bioDataRejectedBy?: string | null;
      bioDataRejectedAt?: Date | null;
      faceApprovedBy?: string | null;
      faceApprovedAt?: Date | null;
      faceRejectedBy?: string | null;
      faceRejectedAt?: Date | null;
      documentApprovedBy?: string | null;
      documentApprovedAt?: Date | null;
      documentRejectedBy?: string | null;
      documentRejectedAt?: Date | null;
      phone_number_verified?: boolean | null;
      ocrConfidence?: number | null;
      faceMatchScore?: number | null;
      livenessStatus?: string | null;
      livenessScore?: number | null;
      faceMatchManualOverride?: boolean | null;
      faceMatchOverrideBy?: string | null;
      faceMatchOverrideAt?: Date | null;
      faceMatchOverrideNote?: string | null;
      validationStep?: string | null;
      lastUpdatedAt?: Date | null;
      verification_message?: string | null;
    }
  | null
  | undefined;

type UserProfileLike = Record<string, any> | null | undefined;
type UserLike = Record<string, any> | null | undefined;
type IdentityLike = Record<string, any> | null | undefined;

function asArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string" && !!v) : [];
}

function normText(value: unknown): string {
  return String(value ?? "")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();
}

function normSex(value: unknown): string {
  const raw = normText(value);
  if (!raw) return "";
  if (["m", "male", "man"].includes(raw)) return "M";
  if (["f", "female", "woman"].includes(raw)) return "F";
  return raw.toUpperCase();
}

function isoDate(value: unknown): string | null {
  if (!value) return null;
  const d = value instanceof Date ? value : new Date(value as string);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString().slice(0, 10);
}

function roundScore(value: unknown): number | null {
  return normalizeConfidence(value);
}

export function getSectionStatus(
  verification: VerificationLike,
  section: VerificationSection,
): string {
  if (section === "BIO_DATA") return String(verification?.bioDataStatus ?? "PENDING");
  if (section === "FACE") return String(verification?.faceStatus ?? "PENDING");
  return String(verification?.documentStatus ?? "PENDING");
}

export function getSectionRejectionCode(
  verification: VerificationLike,
  section: VerificationSection,
): string | null {
  if (section === "BIO_DATA") {
    return verification?.bioDataRejectionCode ?? null;
  }
  if (section === "FACE") return verification?.faceRejectionCode ?? null;
  return verification?.documentRejectionCode ?? null;
}

export function computeQueueStatus(verification: VerificationLike): VerificationQueueStatus {
  if (!verification) return "PENDING_REVIEW";
  const statuses = [
    String(verification.bioDataStatus ?? "PENDING"),
    String(verification.faceStatus ?? "PENDING"),
    String(verification.documentStatus ?? "PENDING"),
  ];
  if (verification.isVerified === true || statuses.every((s) => s === "APPROVED")) {
    return "APPROVED";
  }
  const rejectedSections = [
    ["BIO_DATA", statuses[0]],
    ["FACE", statuses[1]],
    ["DOCUMENT", statuses[2]],
  ] as const;
  const rejected = rejectedSections.filter(([, status]) => status === "REJECTED");
  if (rejected.length > 0) {
    const codes = rejected.map(([section]) => getSectionRejectionCode(verification, section) ?? "");
    if (codes.some((code) => NEEDS_REUPLOAD_REASON_CODES.has(code))) {
      return "NEEDS_REUPLOAD";
    }
    return "REJECTED";
  }
  return "PENDING_REVIEW";
}

export function buildRiskAndCompleteness(input: {
  verification: VerificationLike;
  profile: UserProfileLike;
  identity?: IdentityLike;
}) {
  const profile = input.profile ?? {};
  const verification = input.verification ?? {};
  const identity = input.identity ?? {};
  const urls = asArray(profile.bio_document_urls);
  const selfiePresent = Boolean(profile.bio_profile_image_url || identity.selfieUrl);
  const frontPresent = Boolean(urls[0] || identity.idFrontUrl);
  const backPresent = Boolean(urls[1] || identity.idBackUrl);
  const phoneVerified = Boolean(verification.phone_number_verified || identity.otpVerifiedAt);
  const ocrConfidence =
    roundScore(verification.ocrConfidence) ?? roundScore(identity.ocrConfidence);
  const faceMatchScore =
    roundScore(verification.faceMatchScore) ?? roundScore(identity.faceMatchScore);
  const livenessStatus = verification.livenessStatus ?? identity.livenessStatus ?? "PENDING_REVIEW";
  const documentExpiryDate = isoDate(
    profile.bio_document_expiry_date ?? identity?.idExpiryDate ?? null,
  );
  const documentExpired =
    documentExpiryDate !== null && documentExpiryDate < new Date().toISOString().slice(0, 10);

  const missing: string[] = [];
  if (!phoneVerified) missing.push("PHONE");
  if (!selfiePresent) missing.push("SELFIE");
  if (!frontPresent) missing.push("DOCUMENT_FRONT");
  if (!backPresent) missing.push("DOCUMENT_BACK");

  const blockingChecks: string[] = [];
  if (!phoneVerified) blockingChecks.push("PHONE_NOT_VERIFIED");
  if (!selfiePresent) blockingChecks.push("SELFIE_MISSING");
  if (!frontPresent) blockingChecks.push("DOCUMENT_FRONT_MISSING");
  if (!backPresent) blockingChecks.push("DOCUMENT_BACK_MISSING");
  if (documentExpired) blockingChecks.push("DOCUMENT_EXPIRED");
  if (livenessStatus === "FAILED") blockingChecks.push("LIVENESS_FAILED");

  return {
    phoneVerified,
    selfiePresent,
    cardFrontPresent: frontPresent,
    cardBackPresent: backPresent,
    frontPresent,
    backPresent,
    ocrConfidence,
    faceMatchScore,
    livenessStatus,
    documentExpiryDate,
    documentExpired,
    manualOverride: Boolean(verification.faceMatchManualOverride),
    missing,
    blockingChecks,
    complete: missing.length === 0,
    checksPassed: blockingChecks.length === 0,
  };
}

export interface FieldDiff {
  field: string;
  profileValue: string | null;
  documentValue: string | null;
  status: "MATCH" | "MISMATCH" | "MISSING" | "DOCUMENT_ONLY" | "EXPIRED" | "VALID";
}

export function buildFieldDiffs(input: {
  user: UserLike;
  profile: UserProfileLike;
  verification?: VerificationLike;
}): FieldDiff[] {
  const user = input.user ?? {};
  const profile = input.profile ?? {};
  const docName = profile.bio_document_full_name ?? null;
  const docDob = isoDate(profile.bio_document_date_of_birth);
  const docSex = profile.bio_document_sex ?? null;
  const docExpiry = isoDate(profile.bio_document_expiry_date);
  const docType = profile.bio_document_type ?? null;
  const docLast4 = profile.bio_document_number_last4 ?? null;
  const profileDob = isoDate(user.dateOfBirth);

  const nameMatch =
    docName && user.fullName
      ? normText(docName) === normText(user.fullName)
        ? "MATCH"
        : "MISMATCH"
      : "MISSING";
  const dobMatch =
    docDob && profileDob ? (docDob === profileDob ? "MATCH" : "MISMATCH") : "MISSING";
  const sexMatch =
    docSex && user.gender
      ? normSex(docSex) === normSex(user.gender)
        ? "MATCH"
        : "MISMATCH"
      : "MISSING";

  let expiryStatus: FieldDiff["status"] = "MISSING";
  if (docExpiry) {
    const today = new Date().toISOString().slice(0, 10);
    expiryStatus = docExpiry < today ? "EXPIRED" : "VALID";
  }

  return [
    {
      field: "documentType",
      profileValue: null,
      documentValue: docType,
      status: docType ? "DOCUMENT_ONLY" : "MISSING",
    },
    {
      field: "documentNumber",
      profileValue: null,
      documentValue: docLast4 ? `•••• ${docLast4}` : null,
      status: docLast4 ? "DOCUMENT_ONLY" : "MISSING",
    },
    {
      field: "fullName",
      profileValue: user.fullName ?? null,
      documentValue: docName,
      status: nameMatch as FieldDiff["status"],
    },
    {
      field: "dateOfBirth",
      profileValue: profileDob,
      documentValue: docDob,
      status: dobMatch as FieldDiff["status"],
    },
    {
      field: "sex",
      profileValue: user.gender ?? null,
      documentValue: docSex,
      status: sexMatch as FieldDiff["status"],
    },
    {
      field: "expiryDate",
      profileValue: null,
      documentValue: docExpiry,
      status: expiryStatus,
    },
  ];
}

export interface VerificationMediaUrls {
  selfieUrl: string | null;
  cardFrontUrl: string | null;
  cardBackUrl: string | null;
  cardPortraitUrl?: string | null;
  expiresAt?: string | null;
}

export function buildVerificationPacket(input: {
  user: UserLike;
  profile: UserProfileLike;
  verification: VerificationLike;
  identity?: IdentityLike;
  media?: VerificationMediaUrls;
  auditTrail?: unknown[];
}) {
  const user = input.user ?? {};
  const profile = input.profile ?? {};
  const verification = input.verification ?? null;
  const identity = input.identity ?? null;
  let media: VerificationMediaUrls = input.media ?? {
    selfieUrl: null,
    cardFrontUrl: null,
    cardBackUrl: null,
  };
  if (!input.media && verification?.id) {
    // Direct helper callers get signed short-lived URLs too — raw Cloudinary/
    // storage URLs are never placed into a verification packet.
    media = buildSignedVerificationMediaSet({
      verificationId: String(verification.id),
      profile,
    });
  }
  const urls = asArray(profile.bio_document_urls);
  const risk = buildRiskAndCompleteness({
    verification,
    profile,
    identity,
  });
  const ocrConfidence = roundScore(verification?.ocrConfidence ?? identity?.ocrConfidence);
  const faceMatchScore = roundScore(verification?.faceMatchScore ?? identity?.faceMatchScore);
  const livenessStatus =
    verification?.livenessStatus ?? identity?.livenessStatus ?? "PENDING_REVIEW";
  const expiryDate = isoDate(profile.bio_document_expiry_date ?? identity?.idExpiryDate ?? null);
  const documentNumberLast4 =
    profile.bio_document_number_last4 ??
    (identity?.idNumberLast4 ? String(identity.idNumberLast4).slice(-4) : null);

  const section = (
    status: string,
    rejectionCode: string | null,
    rejectionReason: string | null,
    approvedBy: string | null,
    approvedAt: Date | null,
    rejectedBy: string | null,
    rejectedAt: Date | null,
  ) => ({
    status,
    rejectionCode,
    rejectionReason,
    approvedBy,
    approvedAt,
    rejectedBy,
    rejectedAt,
  });

  const bioDataSection = section(
    String(verification?.bioDataStatus ?? "PENDING"),
    verification?.bioDataRejectionCode ?? null,
    verification?.bioDataRejectionReason ?? null,
    verification?.bioDataApprovedBy ?? null,
    verification?.bioDataApprovedAt ?? null,
    verification?.bioDataRejectedBy ?? null,
    verification?.bioDataRejectedAt ?? null,
  );
  const faceSection = section(
    String(verification?.faceStatus ?? "PENDING"),
    verification?.faceRejectionCode ?? null,
    verification?.faceRejectionReason ?? null,
    verification?.faceApprovedBy ?? null,
    verification?.faceApprovedAt ?? null,
    verification?.faceRejectedBy ?? null,
    verification?.faceRejectedAt ?? null,
  );
  const documentSection = section(
    String(verification?.documentStatus ?? "PENDING"),
    verification?.documentRejectionCode ?? null,
    verification?.documentRejectionReason ?? null,
    verification?.documentApprovedBy ?? null,
    verification?.documentApprovedAt ?? null,
    verification?.documentRejectedBy ?? null,
    verification?.documentRejectedAt ?? null,
  );
  const sections = {
    bioData: bioDataSection,
    face: faceSection,
    facialMatch: faceSection,
    documents: documentSection,
    document: documentSection,
  };

  const extractedDocumentData = {
    documentType: profile.bio_document_type ?? identity?.idDocumentType ?? null,
    // The raw number is never returned; only the last four characters are kept
    // in the database. `documentNumber` is a masked display value.
    documentNumber: documentNumberLast4 ? `•••• ${documentNumberLast4}` : null,
    documentNumberLast4,
    fullName: profile.bio_document_full_name ?? identity?.idFullName ?? null,
    dateOfBirth:
      isoDate(profile.bio_document_date_of_birth) ?? isoDate(identity?.idDateOfBirth ?? null),
    expiryDate,
    dateOfExpiry: expiryDate,
    sex: profile.bio_document_sex ?? identity?.idSex ?? null,
    nationality: profile.bio_document_nationality ?? identity?.idNationality ?? null,
    issuer: profile.bio_document_issuer ?? identity?.idIssuer ?? null,
    issueDate: isoDate(profile.bio_document_issue_date) ?? isoDate(identity?.idIssueDate ?? null),
    address: profile.bio_document_address ?? identity?.idAddress ?? null,
    mrzProvided: Boolean(profile.bio_document_mrz_hash || identity?.idMrzHash),
    ocrConfidence,
    uploadedAt: profile.bio_document_uploaded_at ?? null,
    selfieUploadedAt: profile.bio_profile_image_uploaded_at ?? null,
  };

  const biometricCheck = {
    selfieUrl: media.selfieUrl,
    cardPortraitUrl: media.cardPortraitUrl ?? null, // cropped portrait is produced by the client/OCR provider
    cardFrontUrl: media.cardFrontUrl,
    cardBackUrl: media.cardBackUrl,
    matchScore: faceMatchScore,
    faceMatchScore,
    livenessStatus,
    livenessScore: roundScore(verification?.livenessScore ?? identity?.livenessScore) ?? null,
    manualOverride: Boolean(verification?.faceMatchManualOverride),
    manualOverrideBy: verification?.faceMatchOverrideBy ?? null,
    manualOverrideAt: verification?.faceMatchOverrideAt ?? null,
    manualOverrideNote: verification?.faceMatchOverrideNote ?? null,
    faceStatus: String(verification?.faceStatus ?? "PENDING"),
  };

  return {
    verificationId: verification?.id ?? null,
    userId: user.id ?? profile.userId ?? null,
    queueStatus: computeQueueStatus(verification),
    isVerified: verification?.isVerified === true,
    validationStep: verification?.validationStep ?? null,
    riskAndCompleteness: risk,
    completeness: risk,
    extractedDocumentData,
    biometricCheck,
    profileBio: {
      fullName: user.fullName ?? null,
      dateOfBirth: isoDate(user.dateOfBirth),
      sex: user.gender ?? null,
      email: user.email ?? null,
      phoneNumber: user.phoneNumber ?? null,
      profileImageUrl: media.selfieUrl ?? null,
    },
    fieldDiffs: buildFieldDiffs({ user, profile, verification }),
    sections,
    documentInspector: {
      verificationId: verification?.id ?? null,
      selfieUrl: media.selfieUrl,
      selfieUploadedAt: profile.bio_profile_image_uploaded_at ?? null,
      cardFrontUrl: media.cardFrontUrl,
      cardBackUrl: media.cardBackUrl,
      documentUrls: [media.cardFrontUrl, media.cardBackUrl].filter((u): u is string => Boolean(u)),
      documentUploadedAt: profile.bio_document_uploaded_at ?? null,
      documentExpiryDate: risk.documentExpiryDate,
      mediaExpiresAt: media.expiresAt ?? null,
    },
    // Backwards-compatible aliases used by the existing admin list response.
    faceScanUrl: media.selfieUrl,
    documentUrls: [media.cardFrontUrl, media.cardBackUrl].filter((u): u is string => Boolean(u)),
    documentType: extractedDocumentData.documentType,
    documentNumberLast4,
    documentExpiryDate: risk.documentExpiryDate,
    documentExpired: risk.documentExpired,
    ocrConfidence,
    faceMatchScore,
    livenessStatus,
    batchApprovalEligible: risk.checksPassed,
    documentExtracted: {
      fullName: extractedDocumentData.fullName,
      dateOfBirth: extractedDocumentData.dateOfBirth,
      sex: extractedDocumentData.sex,
      nationality: extractedDocumentData.nationality,
      issuer: extractedDocumentData.issuer,
      issueDate: extractedDocumentData.issueDate,
      expiryDate: extractedDocumentData.expiryDate,
      address: extractedDocumentData.address,
      mrzProvided: extractedDocumentData.mrzProvided,
    },
    bioData: sections.bioData,
    faceVerification: sections.face,
    facialMatch: sections.face,
    documents: sections.documents,
    mediaExpiresAt: media.expiresAt ?? null,
    auditTrail: input.auditTrail ?? undefined,
    rawDocumentUrlCount: urls.length,
  };
}
