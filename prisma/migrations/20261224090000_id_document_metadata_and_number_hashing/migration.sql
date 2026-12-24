-- Store extracted identity-document metadata and make document-number handling
-- consistent across Profile KYC, IdentityVerification and VerificationCard:
-- normalized SHA-256 hash + last four instead of plaintext numbers.

-- ── UserProfile (profile KYC / dating) ──────────────────────────────────────
ALTER TABLE "user_profiles" ADD COLUMN "bio_document_number_hash" TEXT;
ALTER TABLE "user_profiles" ADD COLUMN "bio_document_number_last4" TEXT;
ALTER TABLE "user_profiles" ADD COLUMN "bio_document_full_name" TEXT;
ALTER TABLE "user_profiles" ADD COLUMN "bio_document_date_of_birth" TIMESTAMP(3);
ALTER TABLE "user_profiles" ADD COLUMN "bio_document_sex" TEXT;
ALTER TABLE "user_profiles" ADD COLUMN "bio_document_nationality" TEXT;
ALTER TABLE "user_profiles" ADD COLUMN "bio_document_issuer" TEXT;
ALTER TABLE "user_profiles" ADD COLUMN "bio_document_issue_date" TIMESTAMP(3);
ALTER TABLE "user_profiles" ADD COLUMN "bio_document_expiry_date" TIMESTAMP(3);
ALTER TABLE "user_profiles" ADD COLUMN "bio_document_mrz_hash" TEXT;
ALTER TABLE "user_profiles" ADD COLUMN "bio_document_address" TEXT;

-- Backfill the normalized hash and last four from existing plaintext numbers
-- using the same normalization as src/helpers/document-identity.ts:
-- trim, upper-case, keep only A-Z/0-9, then SHA-256.
UPDATE "user_profiles"
SET
  "bio_document_number_hash" = encode(
    sha256(convert_to(regexp_replace(upper(btrim("bio_document_number")), '[^A-Z0-9]', '', 'g'), 'UTF8')),
    'hex'
  ),
  "bio_document_number_last4" = NULLIF(
    right(regexp_replace(upper(btrim("bio_document_number")), '[^A-Z0-9]', '', 'g'), 4),
    ''
  )
WHERE "bio_document_number" IS NOT NULL;

DROP INDEX IF EXISTS "user_profiles_bio_document_number_key";
ALTER TABLE "user_profiles" DROP COLUMN "bio_document_number";
CREATE UNIQUE INDEX "user_profiles_bio_document_number_hash_key" ON "user_profiles"("bio_document_number_hash");

-- ── IdentityVerification ────────────────────────────────────────────────────
ALTER TABLE "identity_verifications" ADD COLUMN "id_number_last4" TEXT;
ALTER TABLE "identity_verifications" ADD COLUMN "id_full_name" TEXT;
ALTER TABLE "identity_verifications" ADD COLUMN "id_date_of_birth" TIMESTAMP(3);
ALTER TABLE "identity_verifications" ADD COLUMN "id_sex" TEXT;
ALTER TABLE "identity_verifications" ADD COLUMN "id_nationality" TEXT;
ALTER TABLE "identity_verifications" ADD COLUMN "id_issuer" TEXT;
ALTER TABLE "identity_verifications" ADD COLUMN "id_issue_date" TIMESTAMP(3);
ALTER TABLE "identity_verifications" ADD COLUMN "id_expiry_date" TIMESTAMP(3);
ALTER TABLE "identity_verifications" ADD COLUMN "id_mrz_hash" TEXT;
ALTER TABLE "identity_verifications" ADD COLUMN "id_address" TEXT;

-- ── VerificationCard (reusable vault) ───────────────────────────────────────
ALTER TABLE "verification_cards" ADD COLUMN "full_name" TEXT;
ALTER TABLE "verification_cards" ADD COLUMN "date_of_birth" TIMESTAMP(3);
ALTER TABLE "verification_cards" ADD COLUMN "sex" TEXT;
ALTER TABLE "verification_cards" ADD COLUMN "nationality" TEXT;
ALTER TABLE "verification_cards" ADD COLUMN "issue_date" TIMESTAMP(3);
ALTER TABLE "verification_cards" ADD COLUMN "mrz_hash" TEXT;
ALTER TABLE "verification_cards" ADD COLUMN "address" TEXT;
