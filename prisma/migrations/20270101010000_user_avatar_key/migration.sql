-- Add canonical avatar key + version timestamp for feed/avatar rendering.
ALTER TABLE "users"
  ADD COLUMN "avatar_key" TEXT,
  ADD COLUMN "avatar_updated_at" TIMESTAMP(3);
