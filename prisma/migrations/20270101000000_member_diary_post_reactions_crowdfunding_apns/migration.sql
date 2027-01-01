-- Extend payment providers and push providers used by the new features.
ALTER TYPE "PaymentProviderExt" ADD VALUE IF NOT EXISTS 'BANK_TRANSFER';
ALTER TYPE "PaymentProviderExt" ADD VALUE IF NOT EXISTS 'CASH';
ALTER TYPE "PushProvider" ADD VALUE IF NOT EXISTS 'APNS';

-- Member Diary.
CREATE TYPE "DiaryVisibility" AS ENUM ('PRIVATE', 'CONNECTIONS', 'PUBLIC');

CREATE TABLE "member_diary_entries" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "title" TEXT,
    "body" TEXT NOT NULL,
    "mood" TEXT,
    "entryDate" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "location" TEXT,
    "tags" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "images" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "videos" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "mediaUrls" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "visibility" "DiaryVisibility" NOT NULL DEFAULT 'PRIVATE',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "member_diary_entries_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "member_diary_entries_userId_entryDate_idx" ON "member_diary_entries"("userId", "entryDate");
CREATE INDEX "member_diary_entries_userId_visibility_idx" ON "member_diary_entries"("userId", "visibility");

ALTER TABLE "member_diary_entries" ADD CONSTRAINT "member_diary_entries_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Post link previews and reactions.
ALTER TABLE "content_posts"
    ADD COLUMN "linkUrls" TEXT[] DEFAULT ARRAY[]::TEXT[],
    ADD COLUMN "previewUrl" TEXT,
    ADD COLUMN "previewTitle" TEXT,
    ADD COLUMN "previewDescription" TEXT,
    ADD COLUMN "previewImage" TEXT,
    ADD COLUMN "previewSiteName" TEXT,
    ADD COLUMN "previewFetchedAt" TIMESTAMP(3);

CREATE TABLE "post_reactions" (
    "id" TEXT NOT NULL,
    "postId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "reaction" TEXT NOT NULL DEFAULT 'LIKE',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "post_reactions_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "post_reactions_postId_userId_key" ON "post_reactions"("postId", "userId");
CREATE INDEX "post_reactions_postId_reaction_idx" ON "post_reactions"("postId", "reaction");
CREATE INDEX "post_reactions_userId_idx" ON "post_reactions"("userId");

ALTER TABLE "post_reactions" ADD CONSTRAINT "post_reactions_postId_fkey" FOREIGN KEY ("postId") REFERENCES "content_posts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "post_reactions" ADD CONSTRAINT "post_reactions_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Crowdfunding collection modes.
ALTER TABLE "campaigns"
    ADD COLUMN "collectionMode" TEXT NOT NULL DEFAULT 'HUBTEL_MOMO',
    ADD COLUMN "collectionModes" TEXT[] DEFAULT ARRAY['HUBTEL_MOMO']::TEXT[],
    ADD COLUMN "acceptedProviders" "PaymentProviderExt"[] DEFAULT ARRAY['HUBTEL_MOMO']::"PaymentProviderExt"[],
    ADD COLUMN "collectionInstructions" TEXT,
    ADD COLUMN "collectionDetails" JSONB;
