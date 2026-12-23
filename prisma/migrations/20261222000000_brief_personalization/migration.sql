-- Daily Brief personalization.
--
-- 1. Preferences gain muted topics, a push item cap, and a preferred delivery
--    time (Africa/Accra, "HH:mm").
-- 2. A feedback log records how members engage with brief items so ranking can
--    learn from behaviour instead of only profile data.

ALTER TABLE "brief_preferences"
  ADD COLUMN "mutedTopics" "BriefTopic"[] NOT NULL DEFAULT ARRAY[]::"BriefTopic"[],
  ADD COLUMN "maxPushItems" INTEGER NOT NULL DEFAULT 3,
  ADD COLUMN "deliveryTime" TEXT;

CREATE TYPE "BriefInteractionAction" AS ENUM ('VIEW', 'OPEN', 'SAVE', 'DISMISS');

CREATE TABLE "brief_interactions" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "briefId" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "topic" "BriefTopic",
    "action" "BriefInteractionAction" NOT NULL DEFAULT 'OPEN',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "brief_interactions_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "brief_interactions_userId_briefId_itemId_action_key"
  ON "brief_interactions"("userId", "briefId", "itemId", "action");
CREATE INDEX "brief_interactions_userId_createdAt_idx"
  ON "brief_interactions"("userId", "createdAt");
CREATE INDEX "brief_interactions_briefId_itemId_idx"
  ON "brief_interactions"("briefId", "itemId");

ALTER TABLE "brief_interactions"
  ADD CONSTRAINT "brief_interactions_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "brief_interactions"
  ADD CONSTRAINT "brief_interactions_briefId_fkey"
  FOREIGN KEY ("briefId") REFERENCES "daily_briefs"("id") ON DELETE CASCADE ON UPDATE CASCADE;
