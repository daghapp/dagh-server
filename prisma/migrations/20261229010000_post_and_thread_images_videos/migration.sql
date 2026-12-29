-- Add explicit image and video attachment fields for community posts and
-- discussion threads. `mediaUrls` remains the combined ordered list used by
-- existing clients.

ALTER TABLE "content_posts"
ADD COLUMN "images" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
ADD COLUMN "videos" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

ALTER TABLE "forum_threads"
ADD COLUMN "mediaUrls" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
ADD COLUMN "images" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
ADD COLUMN "videos" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
