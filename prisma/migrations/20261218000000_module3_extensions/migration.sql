-- Module 3 extensions: provider reviews, webinar Q&A/polls, events, guides,
-- Rent Act / title due-diligence listing fields, and campaign categories.
-- Additive and guarded so a re-run is a no-op.

-- ── Enums ────────────────────────────────────────────────────────────────────
DO $$ BEGIN
  CREATE TYPE "CampaignCategory" AS ENUM ('GENERAL', 'ADVOCACY', 'CHARITY', 'PERSONAL', 'COMMUNITY');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ── Property listing disclosures ─────────────────────────────────────────────
ALTER TABLE "property_listings" ADD COLUMN IF NOT EXISTS "rentAdvanceMonths" INTEGER;
ALTER TABLE "property_listings" ADD COLUMN IF NOT EXISTS "statutoryAdvanceCapMonths" INTEGER;
ALTER TABLE "property_listings" ADD COLUMN IF NOT EXISTS "tenancyAgreementUrl" TEXT;
ALTER TABLE "property_listings" ADD COLUMN IF NOT EXISTS "utilityMetersSeparated" BOOLEAN;
ALTER TABLE "property_listings" ADD COLUMN IF NOT EXISTS "landlordIdVerified" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "property_listings" ADD COLUMN IF NOT EXISTS "landlordIdDocUrl" TEXT;
ALTER TABLE "property_listings" ADD COLUMN IF NOT EXISTS "ghanaPostGps" TEXT;
ALTER TABLE "property_listings" ADD COLUMN IF NOT EXISTS "parcelGeoJson" JSONB;

-- ── Campaign category ────────────────────────────────────────────────────────
ALTER TABLE "campaigns" ADD COLUMN IF NOT EXISTS "category" "CampaignCategory" NOT NULL DEFAULT 'GENERAL';

-- ── Provider reviews ─────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS "provider_reviews" (
    "id" TEXT NOT NULL,
    "providerId" TEXT NOT NULL,
    "authorId" TEXT NOT NULL,
    "rating" INTEGER NOT NULL,
    "body" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "provider_reviews_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "provider_reviews_providerId_authorId_key" ON "provider_reviews"("providerId", "authorId");
CREATE INDEX IF NOT EXISTS "provider_reviews_providerId_createdAt_idx" ON "provider_reviews"("providerId", "createdAt");
DO $$ BEGIN
  ALTER TABLE "provider_reviews" ADD CONSTRAINT "provider_reviews_providerId_fkey" FOREIGN KEY ("providerId") REFERENCES "providers"("provider_id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "provider_reviews" ADD CONSTRAINT "provider_reviews_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ── Webinar Q&A ──────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS "webinar_questions" (
    "id" TEXT NOT NULL,
    "webinarId" TEXT NOT NULL,
    "authorId" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "answer" TEXT,
    "answeredById" TEXT,
    "answeredAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "webinar_questions_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "webinar_questions_webinarId_createdAt_idx" ON "webinar_questions"("webinarId", "createdAt");
DO $$ BEGIN
  ALTER TABLE "webinar_questions" ADD CONSTRAINT "webinar_questions_webinarId_fkey" FOREIGN KEY ("webinarId") REFERENCES "webinars"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "webinar_questions" ADD CONSTRAINT "webinar_questions_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "webinar_questions" ADD CONSTRAINT "webinar_questions_answeredById_fkey" FOREIGN KEY ("answeredById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ── Webinar polls ────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS "webinar_polls" (
    "id" TEXT NOT NULL,
    "webinarId" TEXT NOT NULL,
    "question" TEXT NOT NULL,
    "isOpen" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "webinar_polls_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "webinar_polls_webinarId_createdAt_idx" ON "webinar_polls"("webinarId", "createdAt");
DO $$ BEGIN
  ALTER TABLE "webinar_polls" ADD CONSTRAINT "webinar_polls_webinarId_fkey" FOREIGN KEY ("webinarId") REFERENCES "webinars"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS "webinar_poll_options" (
    "id" TEXT NOT NULL,
    "pollId" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    CONSTRAINT "webinar_poll_options_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "webinar_poll_options_pollId_idx" ON "webinar_poll_options"("pollId");
DO $$ BEGIN
  ALTER TABLE "webinar_poll_options" ADD CONSTRAINT "webinar_poll_options_pollId_fkey" FOREIGN KEY ("pollId") REFERENCES "webinar_polls"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS "webinar_poll_votes" (
    "id" TEXT NOT NULL,
    "pollId" TEXT NOT NULL,
    "optionId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "webinar_poll_votes_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "webinar_poll_votes_pollId_userId_key" ON "webinar_poll_votes"("pollId", "userId");
DO $$ BEGIN
  ALTER TABLE "webinar_poll_votes" ADD CONSTRAINT "webinar_poll_votes_pollId_fkey" FOREIGN KEY ("pollId") REFERENCES "webinar_polls"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "webinar_poll_votes" ADD CONSTRAINT "webinar_poll_votes_optionId_fkey" FOREIGN KEY ("optionId") REFERENCES "webinar_poll_options"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "webinar_poll_votes" ADD CONSTRAINT "webinar_poll_votes_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ── Events hub ───────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS "events" (
    "id" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "startsAt" TIMESTAMP(3) NOT NULL,
    "endsAt" TIMESTAMP(3),
    "location" TEXT,
    "imageUrl" TEXT,
    "isPaid" BOOLEAN NOT NULL DEFAULT false,
    "price" DECIMAL(18,2),
    "currency" TEXT NOT NULL DEFAULT 'GHS',
    "capacity" INTEGER,
    "isPublished" BOOLEAN NOT NULL DEFAULT false,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "events_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "events_slug_key" ON "events"("slug");
CREATE INDEX IF NOT EXISTS "events_isPublished_startsAt_idx" ON "events"("isPublished", "startsAt");
DO $$ BEGIN
  ALTER TABLE "events" ADD CONSTRAINT "events_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS "event_registrations" (
    "id" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "event_registrations_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "event_registrations_eventId_userId_key" ON "event_registrations"("eventId", "userId");
CREATE INDEX IF NOT EXISTS "event_registrations_eventId_idx" ON "event_registrations"("eventId");
DO $$ BEGIN
  ALTER TABLE "event_registrations" ADD CONSTRAINT "event_registrations_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "events"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "event_registrations" ADD CONSTRAINT "event_registrations_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ── Content guides ───────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS "content_guides" (
    "id" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "summary" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "isPublished" BOOLEAN NOT NULL DEFAULT false,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "content_guides_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "content_guides_slug_key" ON "content_guides"("slug");
CREATE INDEX IF NOT EXISTS "content_guides_category_isPublished_idx" ON "content_guides"("category", "isPublished");

-- ── Event tickets as a payment target ────────────────────────────────────────
ALTER TYPE "PaymentTargetType" ADD VALUE IF NOT EXISTS 'EVENT_TICKET';
