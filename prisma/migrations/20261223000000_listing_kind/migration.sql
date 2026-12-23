-- Property asset kind, so the community surface can separate land from
-- homes/shops while `type` keeps describing the transaction (sale/rent/lease).

CREATE TYPE "PropertyKind" AS ENUM ('LAND', 'RESIDENTIAL', 'COMMERCIAL', 'INDUSTRIAL', 'MIXED_USE', 'OTHER');

ALTER TABLE "property_listings"
  ADD COLUMN "kind" "PropertyKind" NOT NULL DEFAULT 'OTHER';

CREATE INDEX "property_listings_status_kind_idx" ON "property_listings"("status", "kind");
