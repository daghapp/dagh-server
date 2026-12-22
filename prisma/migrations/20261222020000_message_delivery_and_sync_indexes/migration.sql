-- Offline reliability for chat.
--
-- deliveredAt lets the receiving device acknowledge a message, and the
-- composite indexes back the reconnect sync query (both directions, ordered by
-- time) so a member coming back online can pull everything missed in one pass.

ALTER TABLE "messages" ADD COLUMN "deliveredAt" TIMESTAMP(3);

CREATE INDEX "messages_senderId_createdAt_idx" ON "messages"("senderId", "createdAt");
CREATE INDEX "messages_receiverId_createdAt_idx" ON "messages"("receiverId", "createdAt");
