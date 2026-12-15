-- Add optional trip start date and pace preference to tour requests.

ALTER TABLE "tour_requests"
  ADD COLUMN "startDate" TIMESTAMP(3),
  ADD COLUMN "pace" TEXT NOT NULL DEFAULT 'BALANCED';
