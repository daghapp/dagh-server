-- Community engagement streaks (per accepted connection pair)
CREATE TABLE "community_engagement_streaks" (
    "id" TEXT NOT NULL,
    "connectionId" TEXT NOT NULL,
    "userAId" TEXT NOT NULL,
    "userBId" TEXT NOT NULL,
    "currentStreakDays" INTEGER NOT NULL DEFAULT 0,
    "longestStreakDays" INTEGER NOT NULL DEFAULT 0,
    "lastMutualDate" DATE,
    "lastActionDateByA" DATE,
    "lastActionDateByB" DATE,
    "startedAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "community_engagement_streaks_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "community_engagement_streaks_connectionId_key" ON "community_engagement_streaks"("connectionId");
CREATE INDEX "community_engagement_streaks_userAId_idx" ON "community_engagement_streaks"("userAId");
CREATE INDEX "community_engagement_streaks_userBId_idx" ON "community_engagement_streaks"("userBId");

ALTER TABLE "community_engagement_streaks"
ADD CONSTRAINT "community_engagement_streaks_connectionId_fkey"
FOREIGN KEY ("connectionId") REFERENCES "community_connections"("id") ON DELETE CASCADE ON UPDATE CASCADE;
