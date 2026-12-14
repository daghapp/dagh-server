import cron from "node-cron";
import { prisma } from "../config/index.js";
import { getAppleIapConfig } from "../config/apple-iap.js";
import { isAppleServerApiConfigured } from "../helpers/apple-store-server.js";
import { withDistributedLock } from "../helpers/jobLock.js";
import { reconcileAppleSubscription } from "../services/apple-iap.service.js";
import { SubscriptionStatus } from "../../generated/prisma/client.js";

const JOB_LOCK_TTL_MS = 30 * 60 * 1000;
const BATCH_SIZE = 100;

/**
 * Reconciles App Store subscriptions that are close to (or past) their paid
 * period with Apple's server state. This is the safety net for a notification
 * that was never delivered, not the primary renewal path.
 *
 * Runs every six hours under a distributed lock and only touches rows already
 * owned by Apple, so it can never resurrect a Hubtel subscription.
 */
export async function reconcileAppleSubscriptions(): Promise<number> {
  const config = getAppleIapConfig();
  if (!config || !isAppleServerApiConfigured(config)) return 0;

  const now = new Date();
  const soon = new Date(now.getTime() + 24 * 60 * 60 * 1000);
  const recentlyLapsed = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);

  const rows = await prisma.userSubscription.findMany({
    where: {
      appleOriginalTransactionId: { not: null },
      OR: [
        { status: SubscriptionStatus.ACTIVE, endDate: null },
        { status: SubscriptionStatus.ACTIVE, endDate: { lte: soon } },
        {
          status: { in: [SubscriptionStatus.EXPIRED, SubscriptionStatus.CANCELLED] },
          endDate: { gte: recentlyLapsed },
        },
      ],
    },
    select: { userId: true },
    orderBy: { updatedAt: "asc" },
    take: BATCH_SIZE,
  });

  let reconciled = 0;
  for (const row of rows) {
    try {
      const result = await reconcileAppleSubscription(row.userId);
      if (result.reconciled) reconciled++;
    } catch (error) {
      console.error("[APPLE_IAP_RECONCILE] user reconciliation failed", {
        userId: row.userId,
        error,
      });
    }
  }

  return reconciled;
}

export const appleSubscriptionReconcileJob = () => {
  console.log("✓ Apple subscription reconciliation job initialized (every 6 hours)");
  cron.schedule("0 */6 * * *", async () => {
    await withDistributedLock("apple-subscription-reconcile", JOB_LOCK_TTL_MS, async () => {
      try {
        const count = await reconcileAppleSubscriptions();
        if (count > 0) {
          console.log(`[Apple Reconciliation] Reconciled ${count} subscription(s)`);
        }
      } catch (error) {
        console.error("[Apple Reconciliation] Failed to reconcile subscriptions:", error);
      }
    });
  });
};
