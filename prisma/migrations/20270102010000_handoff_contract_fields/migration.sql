-- Handoff contract fields (Community + SDR intake)

-- AlterEnum
ALTER TYPE "DiaryVisibility" ADD VALUE IF NOT EXISTS 'REFERENCE';

-- AlterTable
ALTER TABLE "content_posts" ADD COLUMN IF NOT EXISTS "intake_product" TEXT;

-- AlterTable
ALTER TABLE "content_guides" ADD COLUMN IF NOT EXISTS "intake_product" TEXT;

-- AlterTable
ALTER TABLE "member_diary_entries" ADD COLUMN IF NOT EXISTS "topic" TEXT;

-- AlterTable
ALTER TABLE "service_intakes" ADD COLUMN IF NOT EXISTS "client_request_id" TEXT;
ALTER TABLE "service_intakes" ADD COLUMN IF NOT EXISTS "source_module" TEXT;
ALTER TABLE "service_intakes" ADD COLUMN IF NOT EXISTS "source_reference" TEXT;
ALTER TABLE "service_intakes" ADD COLUMN IF NOT EXISTS "source_title" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "service_intakes_client_user_id_client_request_id_key"
ON "service_intakes"("client_user_id", "client_request_id");
