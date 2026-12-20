-- Reusable identification-card vault, immutable gender lock, review audit and
-- clickable media assets.

-- CreateEnum
CREATE TYPE "VerificationCardStatus" AS ENUM ('PENDING_REVIEW', 'APPROVED', 'REJECTED', 'EXPIRED', 'REVOKED', 'FLAGGED_DUPLICATE');

-- CreateEnum
CREATE TYPE "MediaOwnerType" AS ENUM ('TOUR', 'USER', 'DATING');

-- Human-readable card reference (CRD-000124) without a count-then-insert race.
CREATE SEQUENCE IF NOT EXISTS "verification_card_code_seq" START 1;

-- CreateTable
CREATE TABLE "verification_cards" (
    "id" TEXT NOT NULL,
    "card_code" TEXT NOT NULL,
    "doc_type" TEXT NOT NULL,
    "issuer" TEXT,
    "country" TEXT,
    "doc_number_hash" TEXT,
    "doc_number_last4" TEXT,
    "doc_fingerprint" TEXT NOT NULL,
    "storage_key_front" TEXT NOT NULL,
    "storage_key_back" TEXT,
    "selfie_storage_key" TEXT,
    "expiry_date" TIMESTAMP(3),
    "gender" TEXT,
    "gender_confirmed_at" TIMESTAMP(3),
    "is_gender_locked" BOOLEAN NOT NULL DEFAULT false,
    "status" "VerificationCardStatus" NOT NULL DEFAULT 'PENDING_REVIEW',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "verification_cards_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user_card_links" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "card_id" TEXT NOT NULL,
    "context" TEXT NOT NULL,
    "is_primary" BOOLEAN NOT NULL DEFAULT false,
    "linked_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "user_card_links_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "verification_reviews" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "card_id" TEXT NOT NULL,
    "reviewer_admin_id" TEXT NOT NULL,
    "decision" TEXT NOT NULL,
    "reason_code" TEXT,
    "notes" TEXT,
    "reviewed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "verification_reviews_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "media_assets" (
    "id" TEXT NOT NULL,
    "owner_type" "MediaOwnerType" NOT NULL,
    "owner_id" TEXT NOT NULL,
    "storage_key" TEXT NOT NULL,
    "mime_type" TEXT NOT NULL,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "media_assets_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "verification_cards_card_code_key" ON "verification_cards"("card_code");

-- CreateIndex
CREATE INDEX "verification_cards_doc_fingerprint_idx" ON "verification_cards"("doc_fingerprint");

-- CreateIndex
CREATE INDEX "verification_cards_status_created_at_idx" ON "verification_cards"("status", "created_at");

-- CreateIndex
CREATE INDEX "user_card_links_user_id_context_idx" ON "user_card_links"("user_id", "context");

-- CreateIndex
CREATE INDEX "user_card_links_card_id_idx" ON "user_card_links"("card_id");

-- CreateIndex
CREATE UNIQUE INDEX "user_card_links_user_id_card_id_context_key" ON "user_card_links"("user_id", "card_id", "context");

-- CreateIndex
CREATE INDEX "verification_reviews_card_id_reviewed_at_idx" ON "verification_reviews"("card_id", "reviewed_at");

-- CreateIndex
CREATE INDEX "verification_reviews_user_id_reviewed_at_idx" ON "verification_reviews"("user_id", "reviewed_at");

-- CreateIndex
CREATE INDEX "media_assets_owner_type_owner_id_sort_order_idx" ON "media_assets"("owner_type", "owner_id", "sort_order");

-- AddForeignKey
ALTER TABLE "user_card_links" ADD CONSTRAINT "user_card_links_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_card_links" ADD CONSTRAINT "user_card_links_card_id_fkey" FOREIGN KEY ("card_id") REFERENCES "verification_cards"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "verification_reviews" ADD CONSTRAINT "verification_reviews_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "verification_reviews" ADD CONSTRAINT "verification_reviews_reviewer_admin_id_fkey" FOREIGN KEY ("reviewer_admin_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "verification_reviews" ADD CONSTRAINT "verification_reviews_card_id_fkey" FOREIGN KEY ("card_id") REFERENCES "verification_cards"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ── Immutable gender lock ────────────────────────────────────────────────────
-- The API rejects a locked gender change first, but the API is not the only
-- writer (scripts, consoles, future services). These triggers make the rule a
-- property of the data. A privileged compliance session can opt out with:
--   SET app.allow_gender_override = 'on';
CREATE OR REPLACE FUNCTION enforce_verification_card_gender_lock()
RETURNS trigger AS $$
BEGIN
  IF OLD.is_gender_locked AND NEW.gender IS DISTINCT FROM OLD.gender THEN
    IF current_setting('app.allow_gender_override', true) IS DISTINCT FROM 'on' THEN
      RAISE EXCEPTION 'GENDER_LOCKED: gender is immutable once confirmed on a verification card'
        USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER verification_cards_gender_lock
BEFORE UPDATE OF gender ON verification_cards
FOR EACH ROW EXECUTE FUNCTION enforce_verification_card_gender_lock();

-- The users.gender column is a read-only mirror of the locked card. Blocking a
-- change here closes the ordinary profile-edit path even if a future endpoint
-- forgets to call the service guard. Writing the same value (the sync at lock
-- time) is allowed.
CREATE OR REPLACE FUNCTION enforce_user_gender_lock()
RETURNS trigger AS $$
DECLARE
  locked_gender text;
BEGIN
  IF NEW.gender IS DISTINCT FROM OLD.gender THEN
    SELECT vc.gender INTO locked_gender
    FROM verification_cards vc
    JOIN user_card_links ucl ON ucl.card_id = vc.id
    WHERE ucl.user_id = NEW.id
      AND vc.is_gender_locked = true
      AND vc.gender IS NOT NULL
    ORDER BY vc.gender_confirmed_at DESC NULLS LAST
    LIMIT 1;

    IF locked_gender IS NOT NULL AND NEW.gender IS DISTINCT FROM locked_gender THEN
      IF current_setting('app.allow_gender_override', true) IS DISTINCT FROM 'on' THEN
        RAISE EXCEPTION 'GENDER_LOCKED: gender is immutable once confirmed against an ID card'
          USING ERRCODE = '23514';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER users_gender_lock
BEFORE UPDATE OF gender ON users
FOR EACH ROW EXECUTE FUNCTION enforce_user_gender_lock();
