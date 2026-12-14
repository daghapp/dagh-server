-- Apple IAP: notification audit log and explicit entitlement ownership.
--
-- `apple_iap_notifications` makes App Store Server Notifications V2 idempotent
-- by Apple's notificationUUID and keeps an audit trail of what was applied.
-- The extra `user_subscriptions` / `apple_iap_transactions` columns record the
-- appAccountToken, latest transaction and renewal state so the backend can
-- answer entitlement questions without trusting the client.

ALTER TABLE "user_subscriptions"
    ADD COLUMN "paymentProvider" TEXT,
    ADD COLUMN "appleLatestTransactionId" TEXT,
    ADD COLUMN "appleProductId" TEXT,
    ADD COLUMN "appleEnvironment" TEXT,
    ADD COLUMN "appleAppAccountToken" TEXT;

CREATE INDEX "user_subscriptions_appleOriginalTransactionId_idx"
    ON "user_subscriptions"("appleOriginalTransactionId");
CREATE INDEX "user_subscriptions_appleAppAccountToken_idx"
    ON "user_subscriptions"("appleAppAccountToken");

ALTER TABLE "apple_iap_transactions"
    ADD COLUMN "appAccountToken" TEXT,
    ADD COLUMN "autoRenewStatus" INTEGER,
    ADD COLUMN "isInBillingRetry" BOOLEAN,
    ADD COLUMN "gracePeriodExpiresDate" TIMESTAMP(3);

CREATE INDEX "apple_iap_transactions_originalTransactionId_expiresDate_idx"
    ON "apple_iap_transactions"("originalTransactionId", "expiresDate");
CREATE INDEX "apple_iap_transactions_appAccountToken_idx"
    ON "apple_iap_transactions"("appAccountToken");

CREATE TABLE "apple_iap_notifications" (
    "id" TEXT NOT NULL,
    "notificationUUID" TEXT NOT NULL,
    "notificationType" TEXT,
    "subtype" TEXT,
    "environment" TEXT,
    "bundleId" TEXT,
    "appAppleId" TEXT,
    "signedDate" TIMESTAMP(3),
    "transactionId" TEXT,
    "originalTransactionId" TEXT,
    "userId" TEXT,
    "processingStatus" TEXT NOT NULL DEFAULT 'RECEIVED',
    "resultReason" TEXT,
    "errorMessage" TEXT,
    "payloadSummary" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 1,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processedAt" TIMESTAMP(3),

    CONSTRAINT "apple_iap_notifications_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "apple_iap_notifications_notificationUUID_key"
    ON "apple_iap_notifications"("notificationUUID");
CREATE INDEX "apple_iap_notifications_notificationType_idx"
    ON "apple_iap_notifications"("notificationType");
CREATE INDEX "apple_iap_notifications_userId_idx"
    ON "apple_iap_notifications"("userId");
CREATE INDEX "apple_iap_notifications_originalTransactionId_idx"
    ON "apple_iap_notifications"("originalTransactionId");
CREATE INDEX "apple_iap_notifications_receivedAt_idx"
    ON "apple_iap_notifications"("receivedAt");
