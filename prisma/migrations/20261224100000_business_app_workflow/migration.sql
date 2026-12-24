-- Business App owned workflow: handoff auth, KYC/role gate, vetting fee,
-- GELIS legal portal, SDR-moderated inquiries, DLP audit and listing reviews.

ALTER TYPE "PaymentTargetType" ADD VALUE IF NOT EXISTS 'VETTING_FEE';
ALTER TYPE "PaymentTargetType" ADD VALUE IF NOT EXISTS 'LISTING_INQUIRY';

CREATE TYPE "AccountRole" AS ENUM ('CLIENT', 'PROPERTY_OWNER', 'BUSINESS', 'SDR_STAFF', 'LEGAL_CLERK', 'LAWYER', 'ADMIN');
CREATE TYPE "KycStatus" AS ENUM ('NOT_STARTED', 'PENDING', 'VERIFIED', 'REJECTED');
CREATE TYPE "BusinessVerificationStatus" AS ENUM ('PENDING', 'SUBMITTED', 'UNDER_REVIEW', 'GELIS_REQUESTED', 'GELIS_VERIFIED', 'ENCUMBRANCE_FOUND', 'REJECTED');

ALTER TABLE "users"
  ADD COLUMN "accountRole" "AccountRole" NOT NULL DEFAULT 'CLIENT',
  ADD COLUMN "kycStatus" "KycStatus" NOT NULL DEFAULT 'NOT_STARTED';

ALTER TABLE "property_listings"
  ADD COLUMN "public_alias_code" TEXT,
  ADD COLUMN "vetting_fee_paid" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "vetting_fee_payment_id" TEXT,
  ADD COLUMN "vetting_fee_paid_at" TIMESTAMP(3),
  ADD COLUMN "verification_status" "BusinessVerificationStatus" NOT NULL DEFAULT 'PENDING',
  ADD COLUMN "search_report_pdf_url" TEXT,
  ADD COLUMN "gelis_findings" TEXT,
  ADD COLUMN "published_to_main_app" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "published_at" TIMESTAMP(3),
  ADD COLUMN "overlap_detected" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "overlap_details" JSONB,
  ADD COLUMN "nlp_flags" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN "nlp_screened_at" TIMESTAMP(3),
  ADD COLUMN "sanitized_title" TEXT,
  ADD COLUMN "sanitized_description" TEXT,
  ADD COLUMN "verification_updated_at" TIMESTAMP(3);

CREATE UNIQUE INDEX "property_listings_public_alias_code_key" ON "property_listings"("public_alias_code");
CREATE INDEX "property_listings_published_to_main_app_createdAt_idx" ON "property_listings"("published_to_main_app", "createdAt");

CREATE TABLE "business_profiles" (
    "id" TEXT NOT NULL,
    "owner_user_id" TEXT NOT NULL,
    "business_name" TEXT NOT NULL,
    "business_type" TEXT,
    "account_role" "AccountRole" NOT NULL DEFAULT 'BUSINESS',
    "kyc_status" "KycStatus" NOT NULL DEFAULT 'NOT_STARTED',
    "region" TEXT,
    "district" TEXT,
    "contact_email" TEXT,
    "contact_phone" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "business_profiles_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "business_profiles_owner_user_id_key" ON "business_profiles"("owner_user_id");
CREATE INDEX "business_profiles_kyc_status_idx" ON "business_profiles"("kyc_status");
ALTER TABLE "business_profiles" ADD CONSTRAINT "business_profiles_owner_user_id_fkey" FOREIGN KEY ("owner_user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "auth_handoff_tokens" (
    "id" TEXT NOT NULL,
    "jti" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "intent" TEXT NOT NULL,
    "scope" TEXT NOT NULL DEFAULT 'apply-to-list',
    "expires_at" TIMESTAMP(3) NOT NULL,
    "used_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "auth_handoff_tokens_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "auth_handoff_tokens_jti_key" ON "auth_handoff_tokens"("jti");
CREATE INDEX "auth_handoff_tokens_user_id_expires_at_idx" ON "auth_handoff_tokens"("user_id", "expires_at");
ALTER TABLE "auth_handoff_tokens" ADD CONSTRAINT "auth_handoff_tokens_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "sdr_moderated_inquiries" (
    "id" TEXT NOT NULL,
    "listing_id" TEXT NOT NULL,
    "client_id" TEXT NOT NULL,
    "owner_id" TEXT NOT NULL,
    "sdr_staff_id" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PENDING_OWNER_ACCEPTANCE',
    "service_fee_paid" BOOLEAN NOT NULL DEFAULT false,
    "service_fee_payment_id" TEXT,
    "client_alias_code" TEXT NOT NULL,
    "owner_access_code" TEXT,
    "owner_access_code_expires_at" TIMESTAMP(3),
    "owner_access_code_consumed_at" TIMESTAMP(3),
    "conversation_id" TEXT,
    "accepted_at" TIMESTAMP(3),
    "declined_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "sdr_moderated_inquiries_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "sdr_moderated_inquiries_conversation_id_key" ON "sdr_moderated_inquiries"("conversation_id");
CREATE INDEX "sdr_moderated_inquiries_listing_id_status_idx" ON "sdr_moderated_inquiries"("listing_id", "status");
CREATE INDEX "sdr_moderated_inquiries_owner_id_status_idx" ON "sdr_moderated_inquiries"("owner_id", "status");
CREATE INDEX "sdr_moderated_inquiries_sdr_staff_id_status_idx" ON "sdr_moderated_inquiries"("sdr_staff_id", "status");
ALTER TABLE "sdr_moderated_inquiries" ADD CONSTRAINT "sdr_moderated_inquiries_listing_id_fkey" FOREIGN KEY ("listing_id") REFERENCES "property_listings"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "sdr_moderated_inquiries" ADD CONSTRAINT "sdr_moderated_inquiries_client_id_fkey" FOREIGN KEY ("client_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "sdr_moderated_inquiries" ADD CONSTRAINT "sdr_moderated_inquiries_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "sdr_moderated_inquiries" ADD CONSTRAINT "sdr_moderated_inquiries_sdr_staff_id_fkey" FOREIGN KEY ("sdr_staff_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "sdr_inquiry_messages" (
    "id" TEXT NOT NULL,
    "inquiry_id" TEXT NOT NULL,
    "sender_id" TEXT NOT NULL,
    "sender_role" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "dlp_flags" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "dlp_redacted" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "sdr_inquiry_messages_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "sdr_inquiry_messages_inquiry_id_created_at_idx" ON "sdr_inquiry_messages"("inquiry_id", "created_at");
ALTER TABLE "sdr_inquiry_messages" ADD CONSTRAINT "sdr_inquiry_messages_inquiry_id_fkey" FOREIGN KEY ("inquiry_id") REFERENCES "sdr_moderated_inquiries"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "sdr_inquiry_messages" ADD CONSTRAINT "sdr_inquiry_messages_sender_id_fkey" FOREIGN KEY ("sender_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "sdr_inquiry_audit_logs" (
    "id" TEXT NOT NULL,
    "inquiry_id" TEXT NOT NULL,
    "actor_id" TEXT,
    "actor_role" TEXT,
    "action" TEXT NOT NULL,
    "flags" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "metadata" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "sdr_inquiry_audit_logs_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "sdr_inquiry_audit_logs_inquiry_id_created_at_idx" ON "sdr_inquiry_audit_logs"("inquiry_id", "created_at");
CREATE INDEX "sdr_inquiry_audit_logs_action_created_at_idx" ON "sdr_inquiry_audit_logs"("action", "created_at");
ALTER TABLE "sdr_inquiry_audit_logs" ADD CONSTRAINT "sdr_inquiry_audit_logs_inquiry_id_fkey" FOREIGN KEY ("inquiry_id") REFERENCES "sdr_moderated_inquiries"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "listing_reviews" (
    "id" TEXT NOT NULL,
    "listing_id" TEXT NOT NULL,
    "author_id" TEXT NOT NULL,
    "rating" INTEGER NOT NULL,
    "body" TEXT,
    "sanitized_body" TEXT,
    "nlp_flags" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "status" TEXT NOT NULL DEFAULT 'PUBLISHED',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "listing_reviews_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "listing_reviews_listing_id_author_id_key" ON "listing_reviews"("listing_id", "author_id");
CREATE INDEX "listing_reviews_listing_id_created_at_idx" ON "listing_reviews"("listing_id", "created_at");
ALTER TABLE "listing_reviews" ADD CONSTRAINT "listing_reviews_listing_id_fkey" FOREIGN KEY ("listing_id") REFERENCES "property_listings"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "listing_reviews" ADD CONSTRAINT "listing_reviews_author_id_fkey" FOREIGN KEY ("author_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- PostGIS is optional in local CI images. In deployments where it is available,
-- enable it (best effort) and create the restricted-zone table used by parcel
-- collision checks. Without PostGIS the API falls back to bounding-box checks.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_available_extensions WHERE name = 'postgis') THEN
    BEGIN
      EXECUTE 'CREATE EXTENSION IF NOT EXISTS postgis';
    EXCEPTION WHEN OTHERS THEN
      RAISE NOTICE 'PostGIS extension could not be enabled: %', SQLERRM;
    END;
  END IF;
END $$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_type WHERE typname = 'geometry') THEN
    EXECUTE $ddl$
      CREATE TABLE IF NOT EXISTS "spatial_restricted_zones" (
        "id" TEXT PRIMARY KEY,
        "name" TEXT NOT NULL,
        "zone_kind" TEXT NOT NULL,
        "buffer_meters" INTEGER NOT NULL DEFAULT 0,
        "geom" geometry(MultiPolygon, 4326) NOT NULL,
        "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    $ddl$;
    EXECUTE 'CREATE INDEX IF NOT EXISTS spatial_restricted_zones_geom_gist ON spatial_restricted_zones USING GIST (geom)';
  END IF;
END $$;
