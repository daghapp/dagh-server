-- AlterTable
ALTER TABLE "listing_search_requests" ADD COLUMN     "assignedAt" TIMESTAMP(3),
ADD COLUMN     "assignedLawyerId" TEXT,
ADD COLUMN     "completedAt" TIMESTAMP(3),
ADD COLUMN     "encumbranceFound" BOOLEAN,
ADD COLUMN     "resultSummary" TEXT,
ALTER COLUMN "status" SET DEFAULT 'SUBMITTED';

-- CreateIndex
CREATE INDEX "listing_search_requests_requesterId_createdAt_idx" ON "listing_search_requests"("requesterId", "createdAt");

-- CreateIndex
CREATE INDEX "listing_search_requests_assignedLawyerId_status_idx" ON "listing_search_requests"("assignedLawyerId", "status");

-- AddForeignKey
ALTER TABLE "listing_search_requests" ADD CONSTRAINT "listing_search_requests_assignedLawyerId_fkey" FOREIGN KEY ("assignedLawyerId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

