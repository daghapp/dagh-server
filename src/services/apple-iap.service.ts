// ─────────────────────────────────────────
// Apple In-App Purchase (StoreKit 2) service
// ─────────────────────────────────────────
// Entry points:
//   verifyApplePurchase()               the app sends the signed transaction it
//                                       just bought; we verify it and activate.
//   restoreApplePurchases()             the app replays currentEntitlements
//                                       after a reinstall/device change.
//   handleAppStoreServerNotification()  Apple sends renewals, refunds and
//                                       expiries to the server webhook.
//   getAppleSubscriptionStatus()        entitlement view for the app.
//   reconcileAppleSubscription()        asks Apple when a notification was
//                                       missed.
//
// Every write path verifies Apple's JWS before touching the database. None
// trusts a client-supplied plan, price or user: the plan comes from
// MembershipPlan.appleProductId, and the user is the authenticated caller (or,
// for notifications, the user linked to the transaction or its appAccountToken).

import { prisma } from "../config/index.js";
import { getAppleIapConfig, type AppleIapConfig } from "../config/apple-iap.js";
import {
  verifyAppleJws,
  assertAppleTransactionPayload,
  isAppleTransactionActive,
  appleTransactionEndDate,
  appleTransactionStartDate,
  resolveAppleNotificationEffect,
  selectBestAppleTransaction,
  decideAppleNotificationApplication,
  AppleJwsVerificationError,
  type AppleTransactionPayload,
  type AppleAppStoreNotificationPayload,
  type AppleRenewalInfoPayload,
  type AppleSubscriptionEffect,
} from "../helpers/apple-iap.js";
import {
  verifyTransactionWithApple,
  getAppStoreServerApiClient,
  AppleOfficialVerifierUnavailableError,
} from "../helpers/apple-store-server.js";
import { getEffectiveAccess } from "../helpers/membership.js";
import { SubscriptionStatus, type MembershipTierCode } from "../../generated/prisma/client.js";
import { generateUniqueMemberCode } from "./membership.service.js";

export type AppleIapErrorCode =
  | "APPLE_IAP_NOT_CONFIGURED"
  | "INVALID_APPLE_SIGNATURE"
  | "INVALID_APPLE_PAYLOAD"
  | "APPLE_TRANSACTION_ACCOUNT_MISMATCH"
  | "APPLE_PRODUCT_NOT_MAPPED"
  | "APPLE_TRANSACTION_EXPIRED"
  | "APPLE_TRANSACTION_REVOKED"
  | "APPLE_TRANSACTION_ALREADY_LINKED"
  | "APPLE_SUBSCRIPTION_CONFLICT"
  | "APPLE_IAP_ERROR";

const ERROR_STATUS: Record<AppleIapErrorCode, number> = {
  APPLE_IAP_NOT_CONFIGURED: 503,
  INVALID_APPLE_SIGNATURE: 400,
  INVALID_APPLE_PAYLOAD: 400,
  APPLE_TRANSACTION_ACCOUNT_MISMATCH: 409,
  APPLE_PRODUCT_NOT_MAPPED: 422,
  APPLE_TRANSACTION_EXPIRED: 409,
  APPLE_TRANSACTION_REVOKED: 409,
  APPLE_TRANSACTION_ALREADY_LINKED: 409,
  APPLE_SUBSCRIPTION_CONFLICT: 409,
  APPLE_IAP_ERROR: 500,
};

export class AppleIapError extends Error {
  readonly code: AppleIapErrorCode;
  readonly status: number;

  constructor(code: AppleIapErrorCode, message: string) {
    super(message);
    this.name = "AppleIapError";
    this.code = code;
    this.status = ERROR_STATUS[code];
  }
}

interface PlanSummary {
  id: string;
  code: string;
  name: string;
  interval: string;
}

interface PlanRecord {
  id: string;
  code: MembershipTierCode;
  name: string;
  interval: string;
  appleProductId: string | null;
  isActive: boolean;
}

function requireConfig(): AppleIapConfig {
  const config = getAppleIapConfig();
  if (!config) {
    throw new AppleIapError(
      "APPLE_IAP_NOT_CONFIGURED",
      "Apple In-App Purchase is not configured on this server",
    );
  }
  return config;
}

function verifySignedJws<T>(token: string, config: AppleIapConfig): T {
  try {
    return verifyAppleJws<T>(token, { trustedRootCertificates: config.trustedRoots });
  } catch (error) {
    const detail =
      error instanceof AppleJwsVerificationError ? error.message : "verification failed";
    throw new AppleIapError(
      "INVALID_APPLE_SIGNATURE",
      `Apple signature verification failed: ${detail}`,
    );
  }
}

function validateTransactionPayload(
  transaction: AppleTransactionPayload,
  config: AppleIapConfig,
): void {
  try {
    assertAppleTransactionPayload(transaction, {
      expectedBundleId: config.bundleId,
      allowedEnvironments: config.allowedEnvironments,
    });
  } catch (error) {
    const detail = error instanceof Error ? error.message : "invalid payload";
    throw new AppleIapError("INVALID_APPLE_PAYLOAD", detail);
  }
}

/**
 * Verifies a StoreKit transaction. Prefers Apple's official SignedDataVerifier
 * and falls back to the pinned-root verifier only when the official verifier
 * cannot be constructed (no App Apple ID / roots). A rejection from Apple is
 * never retried against the fallback.
 */
async function verifyTransactionJws(
  token: string,
  config: AppleIapConfig,
): Promise<AppleTransactionPayload> {
  try {
    const transaction = await verifyTransactionWithApple(token, config);
    validateTransactionPayload(transaction, config);
    return transaction;
  } catch (error) {
    if (error instanceof AppleOfficialVerifierUnavailableError) {
      const transaction = verifySignedJws<AppleTransactionPayload>(token, config);
      validateTransactionPayload(transaction, config);
      return transaction;
    }
    if (error instanceof AppleIapError) throw error;
    if (error instanceof AppleJwsVerificationError) {
      throw new AppleIapError("INVALID_APPLE_SIGNATURE", error.message);
    }
    throw new AppleIapError("INVALID_APPLE_SIGNATURE", "Apple transaction verification failed");
  }
}

function verifyRenewalInfo(
  token: string,
  config: AppleIapConfig,
  transaction: AppleTransactionPayload,
): AppleRenewalInfoPayload {
  const renewal = verifySignedJws<AppleRenewalInfoPayload>(token, config);
  if (
    renewal.environment &&
    config.allowedEnvironments.length > 0 &&
    !config.allowedEnvironments.includes(renewal.environment)
  ) {
    throw new AppleIapError(
      "INVALID_APPLE_PAYLOAD",
      `Apple renewal environment "${renewal.environment}" is not accepted`,
    );
  }
  if (
    renewal.originalTransactionId &&
    transaction.originalTransactionId &&
    renewal.originalTransactionId !== transaction.originalTransactionId
  ) {
    throw new AppleIapError(
      "INVALID_APPLE_PAYLOAD",
      "Apple renewal info does not belong to the notified transaction",
    );
  }
  return renewal;
}

function dateFromEpochSeconds(value: unknown): Date | null {
  return typeof value === "number" && value > 0 ? new Date(value) : null;
}

function transactionStatus(
  effect: { status: string },
  transaction: AppleTransactionPayload,
): string {
  if (typeof transaction.revocationDate === "number" && transaction.revocationDate > 0) {
    return "CANCELLED";
  }
  if (effect.status === "ACTIVE") return "ACTIVE";
  if (effect.status === "CANCELLED") return "CANCELLED";
  if (effect.status === "EXPIRED") return "EXPIRED";
  return "ACTIVE";
}

function subscriptionStatusFor(effectStatus: string): SubscriptionStatus {
  if (effectStatus === "ACTIVE") return SubscriptionStatus.ACTIVE;
  if (effectStatus === "CANCELLED") return SubscriptionStatus.CANCELLED;
  return SubscriptionStatus.EXPIRED;
}

function accountToken(transaction: AppleTransactionPayload): string | null {
  return typeof transaction.appAccountToken === "string" && transaction.appAccountToken.length > 0
    ? transaction.appAccountToken.toLowerCase()
    : null;
}

function userKey(userId: string): string {
  return userId.toLowerCase();
}

function isUniqueConstraintError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === "P2002"
  );
}

async function findPlanForProduct(productId: string): Promise<PlanRecord | null> {
  const plan = await prisma.membershipPlan.findUnique({ where: { appleProductId: productId } });
  if (!plan || !plan.isActive) return null;
  return plan;
}

function planSummary(plan: PlanRecord): PlanSummary {
  return { id: plan.id, code: plan.code, name: plan.name, interval: plan.interval };
}

async function assertAccountCanLinkTransaction(
  userId: string,
  transaction: AppleTransactionPayload,
): Promise<void> {
  const transactionId = transaction.transactionId as string;
  const originalTransactionId = transaction.originalTransactionId as string;
  const token = accountToken(transaction);

  if (token && token !== userKey(userId)) {
    throw new AppleIapError(
      "APPLE_TRANSACTION_ACCOUNT_MISMATCH",
      "This Apple transaction belongs to a different account",
    );
  }

  const existing = await prisma.appleIapTransaction.findFirst({
    where: {
      OR: [{ transactionId }, { originalTransactionId }],
    },
    select: { userId: true },
  });

  // A missing appAccountToken is only safe when the transaction group is not
  // already bound to someone else. Once bound, always require the token.
  if (existing && existing.userId !== userId) {
    throw new AppleIapError(
      "APPLE_TRANSACTION_ALREADY_LINKED",
      "This Apple transaction is already linked to another account",
    );
  }
}

/**
 * Rejects buying an App Store subscription on top of a live subscription from
 * another channel, or a different App Store subscription group. The intent is
 * one authoritative entitlement per account, not two rows fighting.
 */
async function assertNoConflictingSubscription(
  userId: string,
  originalTransactionId: string,
): Promise<void> {
  const subscription = await prisma.userSubscription.findUnique({ where: { userId } });
  if (!subscription) return;

  const now = Date.now();
  const isLive =
    subscription.status === SubscriptionStatus.ACTIVE &&
    subscription.tierCode !== "FREE" &&
    (!subscription.endDate || subscription.endDate.getTime() > now);

  if (!isLive) return;

  if (
    subscription.appleOriginalTransactionId &&
    subscription.appleOriginalTransactionId !== originalTransactionId
  ) {
    throw new AppleIapError(
      "APPLE_SUBSCRIPTION_CONFLICT",
      "This account already has a different App Store subscription",
    );
  }

  if (!subscription.appleOriginalTransactionId && subscription.paymentProvider !== "APPLE") {
    throw new AppleIapError(
      "APPLE_SUBSCRIPTION_CONFLICT",
      "This account already has an active subscription from another payment channel",
    );
  }
}

interface ApplyAppleTransactionInput {
  userId: string;
  plan: PlanRecord;
  transaction: AppleTransactionPayload;
  status: string;
  endDate: Date | null;
  autoRenew?: boolean;
  renewalInfo?: AppleRenewalInfoPayload;
  environment: string;
}

/**
 * Upserts the transaction ledger and updates the owning subscription row.
 * Idempotent: the same transaction can be replayed by verify, restore, a
 * notification retry or reconciliation without double-activating.
 */
async function applyAppleTransaction(input: ApplyAppleTransactionInput) {
  const { userId, plan, transaction, status, endDate, autoRenew, renewalInfo } = input;
  const transactionId = transaction.transactionId as string;
  const originalTransactionId = transaction.originalTransactionId as string;
  const productId = transaction.productId as string;
  const environment = transaction.environment ?? input.environment;
  const purchaseDate = dateFromEpochSeconds(transaction.purchaseDate);
  const signedDate = dateFromEpochSeconds(transaction.signedDate);
  const revocationDate = dateFromEpochSeconds(transaction.revocationDate);
  const token = accountToken(transaction);
  const gracePeriodExpiresDate = dateFromEpochSeconds(renewalInfo?.gracePeriodExpiresDate);

  return prisma.$transaction(async (tx) => {
    await tx.appleIapTransaction.upsert({
      where: { transactionId },
      update: {
        planId: plan.id,
        productId,
        environment,
        status,
        purchaseDate,
        expiresDate: endDate,
        revocationDate,
        signedDate,
        ...(token ? { appAccountToken: token } : {}),
        autoRenewStatus:
          typeof renewalInfo?.autoRenewStatus === "number" ? renewalInfo.autoRenewStatus : null,
        isInBillingRetry: renewalInfo?.isInBillingRetryPeriod ?? null,
        gracePeriodExpiresDate,
        price: typeof transaction.price === "number" ? transaction.price : null,
        currency: typeof transaction.currency === "string" ? transaction.currency : null,
      },
      create: {
        transactionId,
        originalTransactionId,
        userId,
        planId: plan.id,
        productId,
        environment,
        status,
        purchaseDate,
        expiresDate: endDate,
        revocationDate,
        signedDate,
        appAccountToken: token,
        autoRenewStatus:
          typeof renewalInfo?.autoRenewStatus === "number" ? renewalInfo.autoRenewStatus : null,
        isInBillingRetry: renewalInfo?.isInBillingRetryPeriod ?? null,
        gracePeriodExpiresDate,
        price: typeof transaction.price === "number" ? transaction.price : null,
        currency: typeof transaction.currency === "string" ? transaction.currency : null,
      },
    });

    const existing = await tx.userSubscription.findUnique({ where: { userId } });
    const ownedByAnotherGroup =
      existing?.appleOriginalTransactionId &&
      existing.appleOriginalTransactionId !== originalTransactionId;

    // A different Apple transaction group may only take over an expired or
    // non-Apple row. A live conflict is rejected before we get here.
    if (ownedByAnotherGroup && existing?.status === SubscriptionStatus.ACTIVE) {
      const stillLive = !existing.endDate || existing.endDate.getTime() > Date.now();
      if (stillLive) return existing;
    }

    const memberCode = existing?.memberCode ?? (await generateUniqueMemberCode());
    const sameGroup = existing?.appleOriginalTransactionId === originalTransactionId;
    const startDate =
      sameGroup && existing ? existing.startDate : appleTransactionStartDate(transaction);

    const subscription = await tx.userSubscription.upsert({
      where: { userId },
      update: {
        paymentProvider: "APPLE",
        planId: plan.id,
        tierCode: plan.code,
        memberCode,
        startDate,
        endDate,
        status: subscriptionStatusFor(status === "CANCELLED" ? "CANCELLED" : status),
        ...(autoRenew === undefined ? {} : { autoRenew }),
        appleOriginalTransactionId: originalTransactionId,
        appleLatestTransactionId: transactionId,
        appleProductId: productId,
        appleEnvironment: environment,
        ...(token ? { appleAppAccountToken: token } : {}),
      },
      create: {
        userId,
        paymentProvider: "APPLE",
        planId: plan.id,
        tierCode: plan.code,
        memberCode,
        startDate,
        endDate,
        status: subscriptionStatusFor(status === "CANCELLED" ? "CANCELLED" : status),
        autoRenew: autoRenew ?? true,
        appleOriginalTransactionId: originalTransactionId,
        appleLatestTransactionId: transactionId,
        appleProductId: productId,
        appleEnvironment: environment,
        appleAppAccountToken: token,
      },
    });

    return subscription;
  });
}

export interface ApplePurchaseResult {
  subscriptionId: string;
  plan: PlanSummary;
  status: string;
  productId: string;
  transactionId: string;
  originalTransactionId: string;
  environment: string;
  expiresDate: string | null;
  appAccountToken: string;
}

/**
 * Verifies a StoreKit 2 signed transaction and activates/renews the caller's
 * membership. Idempotent: replaying the same transaction returns the same
 * subscription instead of double-activating.
 */
export async function verifyApplePurchase(
  userId: string,
  signedTransaction: string,
): Promise<ApplePurchaseResult> {
  const config = requireConfig();
  const transaction = await verifyTransactionJws(signedTransaction, config);

  if (typeof transaction.revocationDate === "number" && transaction.revocationDate > 0) {
    throw new AppleIapError("APPLE_TRANSACTION_REVOKED", "This Apple transaction was revoked");
  }
  if (!isAppleTransactionActive(transaction)) {
    throw new AppleIapError("APPLE_TRANSACTION_EXPIRED", "This Apple subscription has expired");
  }

  const productId = transaction.productId as string;
  const plan = await findPlanForProduct(productId);
  if (!plan) {
    throw new AppleIapError(
      "APPLE_PRODUCT_NOT_MAPPED",
      "This App Store product is not linked to an active membership plan",
    );
  }

  const transactionId = transaction.transactionId as string;
  const originalTransactionId = transaction.originalTransactionId as string;

  await assertAccountCanLinkTransaction(userId, transaction);
  await assertNoConflictingSubscription(userId, originalTransactionId);

  const endDate = appleTransactionEndDate(transaction);
  const effectiveTransaction: AppleSubscriptionEffect = {
    status: "ACTIVE",
    endDate,
    autoRenew: true,
  };

  const subscription = await applyAppleTransaction({
    userId,
    plan,
    transaction,
    status: transactionStatus(effectiveTransaction, transaction),
    endDate,
    autoRenew: true,
    environment: transaction.environment ?? config.allowedEnvironments[0],
  });

  return {
    subscriptionId: subscription.id,
    plan: planSummary(plan),
    status: subscription.status,
    productId,
    transactionId,
    originalTransactionId,
    environment: transaction.environment ?? config.allowedEnvironments[0],
    expiresDate: endDate?.toISOString() ?? null,
    appAccountToken: accountToken(transaction) ?? userKey(userId),
  };
}

export interface AppleSkippedTransaction {
  transactionId: string | null;
  reason: "EXPIRED" | "REVOKED" | "PRODUCT_NOT_MAPPED" | "NOT_ACTIVE";
}

export interface AppleRestoreResult {
  restored: boolean;
  restoredCount: number;
  skipped: AppleSkippedTransaction[];
  transactionId: string | null;
  entitlement: AppleSubscriptionStatus;
}

/**
 * Restores access from the transactions StoreKit returns through
 * `Transaction.currentEntitlements` / `AppStore.sync()`. Every submitted JWS
 * must verify; invalid signatures reject the whole batch. Expired/revoked
 * transactions are skipped rather than granted.
 */
export async function restoreApplePurchases(
  userId: string,
  signedTransactions: string[],
): Promise<AppleRestoreResult> {
  const config = requireConfig();
  const uniqueTokens = [...new Set(signedTransactions)];
  const verified: Array<{ transaction: AppleTransactionPayload; plan: PlanRecord }> = [];
  const skipped: AppleSkippedTransaction[] = [];

  for (const token of uniqueTokens) {
    const transaction = await verifyTransactionJws(token, config);
    await assertAccountCanLinkTransaction(userId, transaction);

    const transactionId =
      typeof transaction.transactionId === "string" ? transaction.transactionId : null;

    if (typeof transaction.revocationDate === "number" && transaction.revocationDate > 0) {
      skipped.push({ transactionId, reason: "REVOKED" });
      continue;
    }
    if (!isAppleTransactionActive(transaction)) {
      skipped.push({ transactionId, reason: "EXPIRED" });
      continue;
    }

    const plan = await findPlanForProduct(transaction.productId as string);
    if (!plan) {
      skipped.push({ transactionId, reason: "PRODUCT_NOT_MAPPED" });
      continue;
    }

    verified.push({ transaction, plan });
  }

  const best = selectBestAppleTransaction(verified.map((item) => item.transaction));
  const bestPlan = best
    ? verified.find((item) => item.transaction.transactionId === best.transactionId)?.plan
    : undefined;

  let restoredCount = 0;
  if (best && bestPlan) {
    const originalTransactionId = best.originalTransactionId as string;
    await assertNoConflictingSubscription(userId, originalTransactionId);
    const endDate = appleTransactionEndDate(best);
    const effect: AppleSubscriptionEffect = { status: "ACTIVE", endDate, autoRenew: true };
    await applyAppleTransaction({
      userId,
      plan: bestPlan,
      transaction: best,
      status: transactionStatus(effect, best),
      endDate,
      autoRenew: undefined,
      environment: best.environment ?? config.allowedEnvironments[0],
    });
    restoredCount = 1;
  }

  // Keep the ledger complete even when a lower-ranked transaction did not win
  // the entitlement. Only transactions already belonging to this user reach
  // this point (ownership was checked above).
  for (const { transaction, plan } of verified) {
    if (transaction.transactionId === best?.transactionId) continue;
    const endDate = appleTransactionEndDate(transaction);
    await prisma.appleIapTransaction
      .upsert({
        where: { transactionId: transaction.transactionId as string },
        update: {
          planId: plan.id,
          environment: transaction.environment ?? config.allowedEnvironments[0],
          status: "ACTIVE",
          purchaseDate: dateFromEpochSeconds(transaction.purchaseDate),
          expiresDate: endDate,
          signedDate: dateFromEpochSeconds(transaction.signedDate),
          appAccountToken: accountToken(transaction),
        },
        create: {
          transactionId: transaction.transactionId as string,
          originalTransactionId: transaction.originalTransactionId as string,
          userId,
          planId: plan.id,
          productId: transaction.productId as string,
          environment: transaction.environment ?? config.allowedEnvironments[0],
          status: "ACTIVE",
          purchaseDate: dateFromEpochSeconds(transaction.purchaseDate),
          expiresDate: endDate,
          signedDate: dateFromEpochSeconds(transaction.signedDate),
          appAccountToken: accountToken(transaction),
        },
      })
      .catch((error) => {
        if (!isUniqueConstraintError(error)) throw error;
      });
  }

  return {
    restored: restoredCount > 0,
    restoredCount,
    skipped,
    transactionId: (best?.transactionId as string | undefined) ?? null,
    entitlement: await getAppleSubscriptionStatus(userId),
  };
}

export interface AppleSubscriptionStatus {
  userId: string;
  /** Stable UUID the iOS app must pass as StoreKit's appAccountToken. */
  appAccountToken: string;
  entitlement: {
    isPremium: boolean;
    tierCode: string;
    source: string;
    status: string;
    autoRenew: boolean;
    startDate: string | null;
    endDate: string | null;
    plan: PlanSummary | null;
  };
  subscription: {
    id: string;
    paymentProvider: string | null;
    status: string;
    autoRenew: boolean;
    startDate: string;
    endDate: string | null;
    tierCode: string;
    planId: string | null;
    memberCode: string | null;
  } | null;
  apple: {
    productId: string;
    originalTransactionId: string;
    latestTransactionId: string;
    environment: string;
    status: string;
    purchaseDate: string | null;
    expiresDate: string | null;
    revocationDate: string | null;
    autoRenewStatus: number | null;
    isInBillingRetry: boolean | null;
    gracePeriodExpiresDate: string | null;
    appAccountToken: string | null;
  } | null;
}

/**
 * The entitlement view used by GET /subscriptions/status. Derives premium
 * access from the same resolver every gated feature uses, and separately
 * reports auto-renew so "cancelled but still paid until the 30th" is possible.
 */
export async function getAppleSubscriptionStatus(userId: string): Promise<AppleSubscriptionStatus> {
  const [access, subscription, latestTransaction] = await Promise.all([
    getEffectiveAccess(userId),
    prisma.userSubscription.findUnique({ where: { userId }, include: { plan: true } }),
    prisma.appleIapTransaction.findFirst({
      where: { userId },
      orderBy: [{ signedDate: "desc" }, { createdAt: "desc" }],
    }),
  ]);

  const plan = subscription?.plan
    ? planSummary(subscription.plan as PlanRecord)
    : latestTransaction?.planId
      ? await prisma.membershipPlan
          .findUnique({ where: { id: latestTransaction.planId } })
          .then((p) => (p ? planSummary(p as PlanRecord) : null))
      : null;

  const isPremium = access.tierCode !== "FREE";
  const entitlementStatus = isPremium
    ? access.source === "SUBSCRIPTION"
      ? (subscription?.status ?? "ACTIVE")
      : "ACTIVE"
    : (subscription?.status ?? "FREE");

  return {
    userId,
    appAccountToken: userKey(userId),
    entitlement: {
      isPremium,
      tierCode: access.tierCode,
      source: access.source,
      status: entitlementStatus,
      autoRenew: subscription?.autoRenew ?? false,
      startDate: subscription?.startDate?.toISOString() ?? null,
      endDate: subscription?.endDate?.toISOString() ?? null,
      plan,
    },
    subscription: subscription
      ? {
          id: subscription.id,
          paymentProvider: subscription.paymentProvider,
          status: subscription.status,
          autoRenew: subscription.autoRenew,
          startDate: subscription.startDate.toISOString(),
          endDate: subscription.endDate?.toISOString() ?? null,
          tierCode: subscription.tierCode,
          planId: subscription.planId,
          memberCode: subscription.memberCode,
        }
      : null,
    apple: latestTransaction
      ? {
          productId: latestTransaction.productId,
          originalTransactionId: latestTransaction.originalTransactionId,
          latestTransactionId: latestTransaction.transactionId,
          environment: latestTransaction.environment,
          status: latestTransaction.status,
          purchaseDate: latestTransaction.purchaseDate?.toISOString() ?? null,
          expiresDate: latestTransaction.expiresDate?.toISOString() ?? null,
          revocationDate: latestTransaction.revocationDate?.toISOString() ?? null,
          autoRenewStatus: latestTransaction.autoRenewStatus ?? null,
          isInBillingRetry: latestTransaction.isInBillingRetry ?? null,
          gracePeriodExpiresDate: latestTransaction.gracePeriodExpiresDate?.toISOString() ?? null,
          appAccountToken: latestTransaction.appAccountToken ?? null,
        }
      : null,
  };
}

export interface AppleNotificationResult {
  handled: boolean;
  reason?: string;
  notificationType?: string;
  notificationUUID?: string;
  userId?: string;
  status?: string;
}

async function applyNotification(
  notification: AppleAppStoreNotificationPayload,
  config: AppleIapConfig,
): Promise<AppleNotificationResult> {
  const data = notification.data;

  if (data?.bundleId && data.bundleId !== config.bundleId) {
    throw new AppleIapError("INVALID_APPLE_PAYLOAD", "Notification is for a different app bundle");
  }
  if (
    config.appAppleId &&
    typeof data?.appAppleId === "number" &&
    data.appAppleId !== config.appAppleId
  ) {
    throw new AppleIapError(
      "INVALID_APPLE_PAYLOAD",
      "Notification is for a different App Store app",
    );
  }
  if (data?.environment && !config.allowedEnvironments.includes(data.environment)) {
    throw new AppleIapError(
      "INVALID_APPLE_PAYLOAD",
      `Notification environment "${data.environment}" is not accepted`,
    );
  }

  if (notification.notificationType === "TEST") {
    return {
      handled: true,
      reason: "TEST_NOTIFICATION",
      notificationType: notification.notificationType,
      notificationUUID: notification.notificationUUID,
    };
  }

  if (!data?.signedTransactionInfo) {
    return {
      handled: false,
      reason: "NO_TRANSACTION_INFO",
      notificationType: notification.notificationType,
      notificationUUID: notification.notificationUUID,
    };
  }

  const transaction = await verifyTransactionJws(data.signedTransactionInfo, config);
  const renewalInfo = data.signedRenewalInfo
    ? verifyRenewalInfo(data.signedRenewalInfo, config, transaction)
    : undefined;

  const transactionId = transaction.transactionId as string;
  const originalTransactionId = transaction.originalTransactionId as string;
  const productId = transaction.productId as string;

  const record = await prisma.appleIapTransaction.findFirst({
    where: {
      OR: [{ originalTransactionId }, { transactionId }],
    },
    orderBy: { createdAt: "desc" },
  });

  let userId = record?.userId;

  // A SUBSCRIBED notification can beat the app's verify call (or arrive after
  // the app crashed). The appAccountToken is the account binding, so use it to
  // attach the purchase rather than dropping a paid subscription.
  if (!userId) {
    const token = accountToken(transaction);
    if (token) {
      const user = await prisma.user.findUnique({ where: { id: token }, select: { id: true } });
      userId = user?.id;
    }
  }

  if (!userId) {
    return {
      handled: false,
      reason: "UNKNOWN_TRANSACTION",
      notificationType: notification.notificationType,
      notificationUUID: notification.notificationUUID,
    };
  }

  if (accountToken(transaction) && accountToken(transaction) !== userKey(userId)) {
    throw new AppleIapError(
      "INVALID_APPLE_PAYLOAD",
      "Notification appAccountToken does not match the linked account",
    );
  }

  const plan = await findPlanForProduct(productId);
  if (!plan) {
    return {
      handled: false,
      reason: "PRODUCT_NOT_MAPPED",
      notificationType: notification.notificationType,
      notificationUUID: notification.notificationUUID,
      userId,
    };
  }

  const effect = resolveAppleNotificationEffect(notification, transaction, Date.now(), renewalInfo);

  const current = await prisma.userSubscription.findUnique({ where: { userId } });
  const decision = decideAppleNotificationApplication({
    originalTransactionId,
    transactionId,
    effectStatus: effect.status,
    effectEndDate: effect.endDate,
    current,
  });

  // One authoritative entitlement per account. A notification for a different
  // App Store subscription group (or a live Hubtel subscription) must not
  // overwrite the row the customer is actually entitled to.
  if (decision === "DIFFERENT_SUBSCRIPTION") {
    return {
      handled: false,
      reason: "SUBSCRIPTION_CONFLICT",
      notificationType: notification.notificationType,
      notificationUUID: notification.notificationUUID,
      userId,
    };
  }

  // Apple does not guarantee notification order. Compare the entitlement end
  // date rather than the nested transaction's signedDate: a REFUND reuses the
  // original transaction (so its signedDate looks old) but must still revoke.
  if (decision === "STALE") {
    return {
      handled: true,
      reason: "STALE_NOTIFICATION",
      notificationType: notification.notificationType,
      notificationUUID: notification.notificationUUID,
      userId,
    };
  }

  const environment =
    transaction.environment ??
    data.environment ??
    record?.environment ??
    config.allowedEnvironments[0];

  await applyAppleTransaction({
    userId,
    plan,
    transaction,
    status: transactionStatus(effect, transaction),
    endDate: effect.endDate,
    autoRenew: effect.autoRenew,
    renewalInfo,
    environment,
  });

  return {
    handled: true,
    notificationType: notification.notificationType,
    notificationUUID: notification.notificationUUID,
    userId,
    status: transactionStatus(effect, transaction),
  };
}

async function updateNotificationLog(
  logId: string,
  data: {
    processingStatus?: string;
    resultReason?: string | null;
    errorMessage?: string | null;
    userId?: string | null;
    transactionId?: string | null;
    originalTransactionId?: string | null;
    payloadSummary?: string | null;
    processedAt?: Date | null;
    attempts?: { increment: number };
  },
): Promise<void> {
  try {
    await prisma.appleIapNotification.update({ where: { id: logId }, data });
  } catch (error) {
    // Logging must never mask the notification result.
    console.error("[APPLE_IAP_NOTIFICATION_LOG_UPDATE_FAILED]", { logId, error });
  }
}

/**
 * A notification stuck in PROCESSING longer than this is assumed to belong to
 * a crashed worker and may be reclaimed by Apple's next retry.
 */
const STALE_NOTIFICATION_PROCESSING_MS = 10 * 60 * 1000;

/**
 * Handles an App Store Server Notifications V2 webhook. Apple retries anything
 * that is not a 2xx, so unknown or stale events are acknowledged (handled:false)
 * rather than thrown as errors.
 *
 * Idempotency is keyed on Apple's notificationUUID. A duplicate of an already
 * processed event returns 200; a retry of a FAILED event is reprocessed.
 */
export async function handleAppStoreServerNotification(
  signedPayload: string,
): Promise<AppleNotificationResult> {
  const config = requireConfig();
  const notification = verifySignedJws<AppleAppStoreNotificationPayload>(signedPayload, config);

  const notificationUUID = notification.notificationUUID;
  let logId: string | null = null;

  if (notificationUUID) {
    try {
      const log = await prisma.appleIapNotification.create({
        data: {
          notificationUUID,
          notificationType: notification.notificationType,
          subtype: notification.subtype,
          environment: notification.data?.environment,
          bundleId: notification.data?.bundleId,
          appAppleId:
            typeof notification.data?.appAppleId === "number"
              ? String(notification.data.appAppleId)
              : undefined,
          signedDate: dateFromEpochSeconds(notification.signedDate),
          processingStatus: "PROCESSING",
          payloadSummary: JSON.stringify({
            notificationType: notification.notificationType,
            subtype: notification.subtype,
            environment: notification.data?.environment,
            bundleId: notification.data?.bundleId,
            signedDate: notification.signedDate,
            status: notification.data?.status,
          }),
        },
      });
      logId = log.id;
    } catch (error) {
      if (!isUniqueConstraintError(error)) throw error;

      const existing = await prisma.appleIapNotification.findUnique({
        where: { notificationUUID },
      });
      if (!existing) throw error;

      // Reclaim only work that is not already in flight or finished. A
      // PROCESSING row older than the lease is treated as crashed work, so an
      // Apple retry can finish it instead of being acknowledged forever.
      const staleProcessing =
        existing.processingStatus === "PROCESSING" &&
        existing.receivedAt.getTime() < Date.now() - STALE_NOTIFICATION_PROCESSING_MS;
      const retryable =
        existing.processingStatus === "FAILED" ||
        existing.processingStatus === "RECEIVED" ||
        staleProcessing;

      if (!retryable) {
        await updateNotificationLog(existing.id, { attempts: { increment: 1 } });
        return {
          handled: true,
          reason: "DUPLICATE_NOTIFICATION",
          notificationType: notification.notificationType,
          notificationUUID,
          userId: existing.userId ?? undefined,
        };
      }

      // Conditional update closes the race between two Apple retries: only one
      // caller can move the row from a retryable state to PROCESSING.
      const claimed = await prisma.appleIapNotification.updateMany({
        where: {
          id: existing.id,
          processingStatus: existing.processingStatus,
        },
        data: {
          processingStatus: "PROCESSING",
          resultReason: null,
          errorMessage: null,
          attempts: { increment: 1 },
        },
      });
      if (claimed.count === 0) {
        return {
          handled: true,
          reason: "DUPLICATE_NOTIFICATION",
          notificationType: notification.notificationType,
          notificationUUID,
          userId: existing.userId ?? undefined,
        };
      }

      logId = existing.id;
    }
  }

  try {
    const result = await applyNotification(notification, config);

    if (logId) {
      const ids = notification.data?.signedTransactionInfo
        ? decodeSignedTransactionIds(notification.data.signedTransactionInfo)
        : {};
      await updateNotificationLog(logId, {
        processingStatus: result.handled ? "PROCESSED" : "IGNORED",
        resultReason: result.reason ?? null,
        userId: result.userId ?? null,
        transactionId: ids.transactionId ?? null,
        originalTransactionId: ids.originalTransactionId ?? null,
        processedAt: new Date(),
      });
    }

    return result;
  } catch (error) {
    if (logId) {
      await updateNotificationLog(logId, {
        processingStatus: "FAILED",
        errorMessage: error instanceof Error ? error.message : "Notification processing failed",
        processedAt: new Date(),
      });
    }
    throw error;
  }
}

/**
 * Best-effort transaction IDs for the audit log. The notification payload has
 * already been verified at this point; this only avoids re-parsing it for a
 * failed notification where the nested transaction was rejected.
 */
function decodeSignedTransactionIds(signedTransaction: string): {
  transactionId?: string;
  originalTransactionId?: string;
} {
  try {
    const parts = signedTransaction.split(".");
    const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8")) as {
      transactionId?: unknown;
      originalTransactionId?: unknown;
    };
    return {
      transactionId: typeof payload.transactionId === "string" ? payload.transactionId : undefined,
      originalTransactionId:
        typeof payload.originalTransactionId === "string"
          ? payload.originalTransactionId
          : undefined,
    };
  } catch {
    return {};
  }
}

export interface AppleReconcileResult {
  reconciled: boolean;
  reason?: string;
  userId: string;
  status?: string;
  expiresDate?: string | null;
}

/**
 * Reconciles a user's subscription against Apple's server state. Used by the
 * scheduled job and safe to call manually; failures are surfaced, not swallowed.
 */
export async function reconcileAppleSubscription(userId: string): Promise<AppleReconcileResult> {
  const config = requireConfig();
  const subscription = await prisma.userSubscription.findUnique({ where: { userId } });
  if (!subscription?.appleOriginalTransactionId) {
    return { reconciled: false, reason: "NO_APPLE_SUBSCRIPTION", userId };
  }

  const client = getAppStoreServerApiClient(
    config,
    subscription.appleEnvironment ?? config.serverApi?.environment,
  );
  if (!client) {
    return { reconciled: false, reason: "APPLE_SERVER_API_NOT_CONFIGURED", userId };
  }

  const response = await client.getAllSubscriptionStatuses(subscription.appleOriginalTransactionId);

  interface Candidate {
    transaction: AppleTransactionPayload;
    plan: PlanRecord;
    renewalInfo?: AppleRenewalInfoPayload;
    appleStatus: number;
  }
  const candidates: Candidate[] = [];

  for (const group of response.data ?? []) {
    for (const item of group.lastTransactions ?? []) {
      if (!item.signedTransactionInfo) continue;
      const transaction = await verifyTransactionJws(item.signedTransactionInfo, config);
      const plan = await findPlanForProduct(transaction.productId as string);
      if (!plan) continue;
      const renewalInfo = item.signedRenewalInfo
        ? verifyRenewalInfo(item.signedRenewalInfo, config, transaction)
        : undefined;
      candidates.push({
        transaction,
        plan,
        renewalInfo,
        appleStatus: typeof item.status === "number" ? item.status : Number(item.status ?? 0),
      });
    }
  }

  if (candidates.length === 0) {
    return { reconciled: false, reason: "NO_APPLE_TRANSACTIONS", userId };
  }

  const now = Date.now();
  const activeCandidates = candidates.filter(
    (candidate) =>
      candidate.appleStatus === 1 || isAppleTransactionActive(candidate.transaction, now),
  );
  const best = selectBestAppleTransaction(
    activeCandidates.map((candidate) => candidate.transaction),
    now,
  );
  let bestCandidate = best
    ? activeCandidates.find(
        (candidate) => candidate.transaction.transactionId === best.transactionId,
      )
    : undefined;

  // Apple reports an expired transaction as BILLING_GRACE_PERIOD (4) while it
  // retries the charge. Keep access until gracePeriodExpiresDate even though the
  // paid period has technically ended.
  if (!bestCandidate) {
    bestCandidate = candidates
      .filter((candidate) => {
        const graceDate = candidate.renewalInfo?.gracePeriodExpiresDate;
        return candidate.appleStatus === 4 && typeof graceDate === "number" && graceDate > now;
      })
      .sort(
        (a, b) =>
          (b.renewalInfo?.gracePeriodExpiresDate ?? 0) -
          (a.renewalInfo?.gracePeriodExpiresDate ?? 0),
      )[0];
  }

  // Apple's status is authoritative after signature verification. If it says
  // ACTIVE but the transaction expiry is just behind our clock, keep the row.
  if (!bestCandidate) {
    bestCandidate = activeCandidates
      .filter((candidate) => candidate.appleStatus === 1)
      .sort((a, b) => (b.transaction.expiresDate ?? 0) - (a.transaction.expiresDate ?? 0))[0];
  }

  if (bestCandidate) {
    const transactionEnd = appleTransactionEndDate(bestCandidate.transaction);
    const graceEnd = bestCandidate.renewalInfo?.gracePeriodExpiresDate;
    const endDate =
      typeof graceEnd === "number" &&
      graceEnd > now &&
      (!transactionEnd || graceEnd > transactionEnd.getTime())
        ? new Date(graceEnd)
        : transactionEnd;

    const effect: AppleSubscriptionEffect = {
      status: "ACTIVE",
      endDate,
      autoRenew:
        typeof bestCandidate.renewalInfo?.autoRenewStatus === "number"
          ? bestCandidate.renewalInfo.autoRenewStatus === 1
          : undefined,
    };
    await applyAppleTransaction({
      userId,
      plan: bestCandidate.plan,
      transaction: bestCandidate.transaction,
      status: transactionStatus(effect, bestCandidate.transaction),
      endDate: effect.endDate,
      autoRenew: effect.autoRenew,
      renewalInfo: bestCandidate.renewalInfo,
      environment:
        bestCandidate.transaction.environment ?? subscription.appleEnvironment ?? "Production",
    });

    return {
      reconciled: true,
      userId,
      status: effect.status,
      expiresDate: effect.endDate?.toISOString() ?? null,
    };
  }

  // No currently-entitled transaction: reflect Apple's latest state instead of
  // leaving a stale ACTIVE row behind a missed EXPIRED/REFUND notification.
  const latest = candidates.reduce((bestCandidate, candidate) => {
    const a = candidate.transaction.signedDate ?? 0;
    const b = bestCandidate.transaction.signedDate ?? 0;
    return a > b ? candidate : bestCandidate;
  });
  const revoked =
    latest.appleStatus === 5 ||
    (typeof latest.transaction.revocationDate === "number" &&
      latest.transaction.revocationDate > 0);
  const status = revoked ? "CANCELLED" : "EXPIRED";

  await applyAppleTransaction({
    userId,
    plan: latest.plan,
    transaction: latest.transaction,
    status,
    endDate: appleTransactionEndDate(latest.transaction),
    autoRenew: false,
    renewalInfo: latest.renewalInfo,
    environment: latest.transaction.environment ?? subscription.appleEnvironment ?? "Production",
  });

  return { reconciled: true, userId, status };
}

export function isAppleIapError(error: unknown): error is AppleIapError {
  return error instanceof AppleIapError;
}
