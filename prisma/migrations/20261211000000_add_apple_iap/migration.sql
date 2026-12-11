-- Apple StoreKit 2 memberships.
--
-- `membership_plans.appleProductId` maps an App Store product to a tier.
-- `user_subscriptions.appleOriginalTransactionId` marks a row whose lifecycle
-- is owned by Apple (renewals/refunds arrive via App Store Server Notifications),
-- so the server must not renew or cancel it itself.
-- `apple_iap_transactions` is the verified-transaction ledger; it is separate
-- from `payments` because App Store purchases never touch the Hubtel gateway.

ALTER TABLE "membership_plans" ADD COLUMN "appleProductId" TEXT;
ALTER TABLE "user_subscriptions" ADD COLUMN "appleOriginalTransactionId" TEXT;

CREATE TABLE "apple_iap_transactions" (
    "id" TEXT NOT NULL,
    "transactionId" TEXT NOT NULL,
    "originalTransactionId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "planId" TEXT,
    "productId" TEXT NOT NULL,
    "environment" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "purchaseDate" TIMESTAMP(3),
    "expiresDate" TIMESTAMP(3),
    "revocationDate" TIMESTAMP(3),
    "signedDate" TIMESTAMP(3),
    "price" INTEGER,
    "currency" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "apple_iap_transactions_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "apple_iap_transactions_transactionId_key" ON "apple_iap_transactions"("transactionId");
CREATE INDEX "apple_iap_transactions_originalTransactionId_idx" ON "apple_iap_transactions"("originalTransactionId");
CREATE INDEX "apple_iap_transactions_userId_idx" ON "apple_iap_transactions"("userId");
CREATE UNIQUE INDEX "membership_plans_appleProductId_key" ON "membership_plans"("appleProductId");

ALTER TABLE "apple_iap_transactions"
  ADD CONSTRAINT "apple_iap_transactions_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "users"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "apple_iap_transactions"
  ADD CONSTRAINT "apple_iap_transactions_planId_fkey"
  FOREIGN KEY ("planId") REFERENCES "membership_plans"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;
