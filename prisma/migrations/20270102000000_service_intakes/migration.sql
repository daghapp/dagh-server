-- Community Module service intake tickets (rentals, land, eVisa, land title verification)
CREATE TYPE "ServiceIntakeProduct" AS ENUM ('RENTAL', 'LAND_PURCHASE', 'EVISA', 'LAND_TITLE_VERIFICATION');
CREATE TYPE "ServiceIntakeStatus" AS ENUM ('NEW', 'TRIAGED', 'FEE_SENT', 'ACTIVE', 'HANDED_OFF', 'COMPLETED', 'CLOSED');

CREATE TABLE "service_intakes" (
    "id" TEXT NOT NULL,
    "ticket_id" TEXT NOT NULL,
    "product" "ServiceIntakeProduct" NOT NULL,
    "status" "ServiceIntakeStatus" NOT NULL DEFAULT 'NEW',
    "source_type" TEXT,
    "source_ref_id" TEXT,
    "client_user_id" TEXT,
    "client_name" TEXT NOT NULL,
    "client_email" TEXT NOT NULL,
    "client_phone" TEXT,
    "payload" JSONB NOT NULL,
    "attachments" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "masked_client_code" TEXT,
    "assigned_to_id" TEXT,
    "business_inquiry_id" TEXT,
    "staff_notes" TEXT,
    "fee_amount" DECIMAL(10,2),
    "fee_currency" TEXT,
    "fee_sent_at" TIMESTAMP(3),
    "handed_off_at" TIMESTAMP(3),
    "completed_at" TIMESTAMP(3),
    "closed_at" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "service_intakes_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "service_intake_audits" (
    "id" TEXT NOT NULL,
    "intake_id" TEXT NOT NULL,
    "actor_id" TEXT,
    "action" TEXT NOT NULL,
    "from_status" TEXT,
    "to_status" TEXT,
    "metadata" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "service_intake_audits_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "service_intakes_ticket_id_key" ON "service_intakes"("ticket_id");
CREATE INDEX "service_intakes_product_status_createdAt_idx" ON "service_intakes"("product", "status", "createdAt");
CREATE INDEX "service_intakes_client_user_id_createdAt_idx" ON "service_intakes"("client_user_id", "createdAt");
CREATE INDEX "service_intakes_source_ref_id_idx" ON "service_intakes"("source_ref_id");
CREATE INDEX "service_intake_audits_intake_id_created_at_idx" ON "service_intake_audits"("intake_id", "created_at");

ALTER TABLE "service_intake_audits" ADD CONSTRAINT "service_intake_audits_intake_id_fkey" FOREIGN KEY ("intake_id") REFERENCES "service_intakes"("id") ON DELETE CASCADE ON UPDATE CASCADE;
