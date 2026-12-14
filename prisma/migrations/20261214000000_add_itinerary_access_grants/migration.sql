-- Itinerary access decision + generation job record.
--
-- One row per tour request, created atomically by the POST /generate route.
-- Reads use it instead of client flags, and its status makes generation
-- idempotent: a retry after a lost response resumes the same job rather than
-- enqueuing a second one.

CREATE TABLE "itinerary_access_grants" (
    "id" TEXT NOT NULL,
    "tourRequestId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "entitlementSource" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lastError" TEXT,
    "grantedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "generationStartedAt" TIMESTAMP(3),
    "generationCompletedAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "itinerary_access_grants_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "itinerary_access_grants_tourRequestId_key"
    ON "itinerary_access_grants"("tourRequestId");
CREATE INDEX "itinerary_access_grants_userId_idx"
    ON "itinerary_access_grants"("userId");
CREATE INDEX "itinerary_access_grants_status_idx"
    ON "itinerary_access_grants"("status");

ALTER TABLE "itinerary_access_grants"
  ADD CONSTRAINT "itinerary_access_grants_tourRequestId_fkey"
  FOREIGN KEY ("tourRequestId") REFERENCES "tour_requests"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;
