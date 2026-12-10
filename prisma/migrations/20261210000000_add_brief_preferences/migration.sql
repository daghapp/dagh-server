-- Brief topic preferences: lets a member choose which topics the Daily Brief
-- favours. An empty `topics` array means "no explicit choice" and the brief
-- falls back to ranking by implicit signals.

CREATE TYPE "BriefTopic" AS ENUM ('TRAVEL', 'DATING', 'COMMUNITY', 'PROPERTY', 'EVENTS');

CREATE TABLE "brief_preferences" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "topics" "BriefTopic"[],
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "brief_preferences_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "brief_preferences_userId_key" ON "brief_preferences"("userId");

ALTER TABLE "brief_preferences"
  ADD CONSTRAINT "brief_preferences_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "users"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

-- Per-recipient payload override for curated broadcasts (Daily Brief).
ALTER TABLE "announcement_deliveries" ADD COLUMN "payload" JSONB;
