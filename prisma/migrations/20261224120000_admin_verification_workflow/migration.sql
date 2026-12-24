-- Unified admin verification workflow: OCR/biometric confidence signals,
-- structured rejection reason codes and manual face-match override audit.

-- ── ProfileVerification ──────────────────────────────────────────────────────
ALTER TABLE "profile_verification"
  ADD COLUMN "ocr_confidence" DOUBLE PRECISION,
  ADD COLUMN "face_match_score" DOUBLE PRECISION,
  ADD COLUMN "liveness_status" TEXT,
  ADD COLUMN "liveness_score" DOUBLE PRECISION,
  ADD COLUMN "face_match_manual_override" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "face_match_override_by" TEXT,
  ADD COLUMN "face_match_override_at" TIMESTAMP(3),
  ADD COLUMN "face_match_override_note" TEXT,
  ADD COLUMN "bio_data_rejection_code" TEXT,
  ADD COLUMN "face_rejection_code" TEXT,
  ADD COLUMN "document_rejection_code" TEXT;

-- ── IdentityVerification ─────────────────────────────────────────────────────
ALTER TABLE "identity_verifications"
  ADD COLUMN "liveness_status" TEXT,
  ADD COLUMN "ocr_confidence" DOUBLE PRECISION,
  ADD COLUMN "rejection_reason_code" TEXT;

-- Queue lookups by pending/rejected section status.
CREATE INDEX "profile_verification_bioDataStatus_idx" ON "profile_verification"("bioDataStatus");
CREATE INDEX "profile_verification_faceStatus_idx" ON "profile_verification"("faceStatus");
CREATE INDEX "profile_verification_documentStatus_idx" ON "profile_verification"("documentStatus");
