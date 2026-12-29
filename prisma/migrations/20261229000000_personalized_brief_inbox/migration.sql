-- Personalized Daily Brief inbox.
--
-- 1. `daily_briefs.candidates` stores the ranked candidate pool so each member's
--    brief can be assembled from a larger pool than the shared default items.
-- 2. `user_daily_briefs` materializes one member's brief snapshot, enabling
--    catch-up reads after long offline periods and push fallback when a push is
--    dropped or expired.

ALTER TABLE "daily_briefs"
  ADD COLUMN "candidates" JSONB;

CREATE TABLE "user_daily_briefs" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "briefId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "title" TEXT NOT NULL,
    "summary" TEXT NOT NULL,
    "items" JSONB NOT NULL,
    "generatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "seenAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "user_daily_briefs_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "user_daily_briefs_userId_briefId_key"
  ON "user_daily_briefs"("userId", "briefId");
CREATE INDEX "user_daily_briefs_userId_date_idx"
  ON "user_daily_briefs"("userId", "date");
CREATE INDEX "user_daily_briefs_userId_seenAt_idx"
  ON "user_daily_briefs"("userId", "seenAt");

ALTER TABLE "user_daily_briefs"
  ADD CONSTRAINT "user_daily_briefs_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "user_daily_briefs"
  ADD CONSTRAINT "user_daily_briefs_briefId_fkey"
  FOREIGN KEY ("briefId") REFERENCES "daily_briefs"("id") ON DELETE CASCADE ON UPDATE CASCADE;
