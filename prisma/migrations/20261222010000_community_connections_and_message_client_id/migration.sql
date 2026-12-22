-- Community connections + idempotent message retries.
--
-- CommunityConnection is the non-dating social graph used by the community
-- chat/call gate. Message.clientId lets the mobile offline queue retry a send
-- without creating duplicates.

CREATE TYPE "CommunityConnectionStatus" AS ENUM ('PENDING', 'ACCEPTED', 'DECLINED', 'BLOCKED');
CREATE TYPE "CommunityRelationship" AS ENUM ('FRIEND', 'FAMILY', 'BUSINESS', 'OTHER');

CREATE TABLE "community_connections" (
    "id" TEXT NOT NULL,
    "requesterId" TEXT NOT NULL,
    "addresseeId" TEXT NOT NULL,
    "status" "CommunityConnectionStatus" NOT NULL DEFAULT 'PENDING',
    "relationship" "CommunityRelationship" NOT NULL DEFAULT 'OTHER',
    "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "respondedAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "community_connections_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "community_connections_requesterId_addresseeId_key"
  ON "community_connections"("requesterId", "addresseeId");
CREATE INDEX "community_connections_addresseeId_status_idx"
  ON "community_connections"("addresseeId", "status");
CREATE INDEX "community_connections_requesterId_status_idx"
  ON "community_connections"("requesterId", "status");

ALTER TABLE "community_connections"
  ADD CONSTRAINT "community_connections_requesterId_fkey"
  FOREIGN KEY ("requesterId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "community_connections"
  ADD CONSTRAINT "community_connections_addresseeId_fkey"
  FOREIGN KEY ("addresseeId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "messages" ADD COLUMN "clientId" TEXT;
CREATE UNIQUE INDEX "messages_senderId_clientId_key" ON "messages"("senderId", "clientId");
