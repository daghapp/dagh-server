// ─────────────────────────────────────────
// Apple In-App Purchase (StoreKit 2) service
// ─────────────────────────────────────────
// Two entry points:
//   verifyApplePurchase()               the app sends the signed transaction it
//                                       just bought; we verify it and activate.
//   handleAppStoreServerNotification()   Apple sends renewals, refunds and
//                                       expiries to the server webhook.
//
// Both verify Apple's JWS before touching the database. Neither trusts a
// client-supplied plan, price or user: the plan comes from
// MembershipPlan.appleProductId, and the user is the authenticated caller (or,
// for notifications, the user already linked to the transaction).

import { prisma } from "../config/index.js";
import { getAppleIapConfig, type AppleIapConfig } from "../config/apple-iap.js";
import {
  verifyAppleJws,
  assertAppleTransactionPayload,
  isAppleTransactionActive,
  appleTransactionEndDate,
  appleTransactionStartDate,
  resolveAppleNotificationEffect,
  AppleJwsVerificationError,
  type AppleTransactionPayload,
  type AppleAppStoreNotificationPayload,
} from "../helpers/apple-iap.js";
import { SubscriptionStatus } from "../../generated/prisma/client.js";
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

export interface ApplePurchaseResult {
  subscriptionId: string;
  plan: { id: string; code: string; name: string; interval: string };
  status: string;
  productId: string;
  transactionId: string;
  originalTransactionId: string;
  environment: string;
  expiresDate: string | null;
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
  const transaction = verifySignedJws<AppleTransactionPayload>(signedTransaction, config);
  validateTransactionPayload(transaction, config);

  // The iOS app sets appAccountToken to the signed-in user's id at purchase
  // time. When present it must match the caller, otherwise one user could
  // replay another user's purchase.
  if (
    typeof transaction.appAccountToken === "string" &&
    transaction.appAccountToken.toLowerCase() !== userId.toLowerCase()
  ) {
    throw new AppleIapError(
      "APPLE_TRANSACTION_ACCOUNT_MISMATCH",
      "This Apple transaction belongs to a different account",
    );
  }

  if (typeof transaction.revocationDate === "number" && transaction.revocationDate > 0) {
    throw new AppleIapError("APPLE_TRANSACTION_REVOKED", "This Apple transaction was revoked");
  }
  if (!isAppleTransactionActive(transaction)) {
    throw new AppleIapError("APPLE_TRANSACTION_EXPIRED", "This Apple subscription has expired");
  }

  const productId = transaction.productId as string;
  const plan = await prisma.membershipPlan.findUnique({ where: { appleProductId: productId } });
  if (!plan || !plan.isActive) {
    throw new AppleIapError(
      "APPLE_PRODUCT_NOT_MAPPED",
      "This App Store product is not linked to an active membership plan",
    );
  }

  const transactionId = transaction.transactionId as string;
  const originalTransactionId = transaction.originalTransactionId as string;

  const existingTransaction = await prisma.appleIapTransaction.findUnique({
    where: { transactionId },
  });
  if (existingTransaction && existingTransaction.userId !== userId) {
    throw new AppleIapError(
      "APPLE_TRANSACTION_ALREADY_LINKED",
      "This Apple transaction is already linked to another account",
    );
  }

  const existingSubscription = await prisma.userSubscription.findUnique({ where: { userId } });
  const memberCode = existingSubscription?.memberCode ?? (await generateUniqueMemberCode());

  const startDate = existingSubscription?.startDate ?? appleTransactionStartDate(transaction);
  const endDate = appleTransactionEndDate(transaction);
  const signedDate = dateFromEpochSeconds(transaction.signedDate);
  const purchaseDate = dateFromEpochSeconds(transaction.purchaseDate);
  const revocationDate = dateFromEpochSeconds(transaction.revocationDate);

  const { subscription } = await prisma.$transaction(async (tx) => {
    const record = await tx.appleIapTransaction.upsert({
      where: { transactionId },
      update: {
        planId: plan.id,
        environment: transaction.environment ?? config.allowedEnvironments[0],
        status: "ACTIVE",
        purchaseDate,
        expiresDate: endDate,
        signedDate,
        price: typeof transaction.price === "number" ? transaction.price : null,
        currency: typeof transaction.currency === "string" ? transaction.currency : null,
      },
      create: {
        transactionId,
        originalTransactionId,
        userId,
        planId: plan.id,
        productId,
        environment: transaction.environment ?? config.allowedEnvironments[0],
        status: "ACTIVE",
        purchaseDate,
        expiresDate: endDate,
        revocationDate,
        signedDate,
        price: typeof transaction.price === "number" ? transaction.price : null,
        currency: typeof transaction.currency === "string" ? transaction.currency : null,
      },
    });

    const subscription = await tx.userSubscription.upsert({
      where: { userId },
      update: {
        planId: plan.id,
        tierCode: plan.code,
        memberCode,
        startDate,
        endDate,
        status: SubscriptionStatus.ACTIVE,
        autoRenew: true,
        appleOriginalTransactionId: originalTransactionId,
      },
      create: {
        userId,
        planId: plan.id,
        tierCode: plan.code,
        memberCode,
        startDate,
        endDate,
        status: SubscriptionStatus.ACTIVE,
        autoRenew: true,
        appleOriginalTransactionId: originalTransactionId,
      },
    });

    return { record, subscription };
  });

  return {
    subscriptionId: subscription.id,
    plan: { id: plan.id, code: plan.code, name: plan.name, interval: plan.interval },
    status: subscription.status,
    productId,
    transactionId,
    originalTransactionId,
    environment: transaction.environment ?? config.allowedEnvironments[0],
    expiresDate: endDate?.toISOString() ?? null,
  };
}

export interface AppleNotificationResult {
  handled: boolean;
  reason?: string;
  notificationType?: string;
  userId?: string;
  status?: string;
}

/**
 * Handles an App Store Server Notifications V2 webhook. Apple retries anything
 * that is not a 2xx, so unknown or stale events are acknowledged (handled:false)
 * rather than thrown as errors.
 */
export async function handleAppStoreServerNotification(
  signedPayload: string,
): Promise<AppleNotificationResult> {
  const config = requireConfig();
  const notification = verifySignedJws<AppleAppStoreNotificationPayload>(signedPayload, config);

  const data = notification.data;
  if (!data?.signedTransactionInfo) {
    return {
      handled: false,
      reason: "NO_TRANSACTION_INFO",
      notificationType: notification.notificationType,
    };
  }

  if (data.bundleId && data.bundleId !== config.bundleId) {
    throw new AppleIapError("INVALID_APPLE_PAYLOAD", "Notification is for a different app bundle");
  }
  if (data.environment && !config.allowedEnvironments.includes(data.environment)) {
    throw new AppleIapError(
      "INVALID_APPLE_PAYLOAD",
      `Notification environment "${data.environment}" is not accepted`,
    );
  }

  const transaction = verifySignedJws<AppleTransactionPayload>(data.signedTransactionInfo, config);
  validateTransactionPayload(transaction, config);

  const transactionId = transaction.transactionId as string;
  const originalTransactionId = transaction.originalTransactionId as string;

  const record = await prisma.appleIapTransaction.findFirst({
    where: {
      OR: [{ originalTransactionId }, { transactionId }],
    },
    orderBy: { createdAt: "desc" },
  });

  if (!record) {
    return {
      handled: false,
      reason: "UNKNOWN_TRANSACTION",
      notificationType: notification.notificationType,
    };
  }

  const signedDate = dateFromEpochSeconds(transaction.signedDate);
  // Apple does not guarantee notification order. A payload older than the one
  // already applied must not roll the entitlement backwards.
  if (record.signedDate && signedDate && signedDate.getTime() <= record.signedDate.getTime()) {
    return {
      handled: true,
      reason: "STALE_NOTIFICATION",
      notificationType: notification.notificationType,
      userId: record.userId,
    };
  }

  const effect = resolveAppleNotificationEffect(notification, transaction);
  const endDate = effect.endDate;
  const status = transactionStatus(effect, transaction);
  const purchaseDate = dateFromEpochSeconds(transaction.purchaseDate);
  const revocationDate = dateFromEpochSeconds(transaction.revocationDate);
  const environment = transaction.environment ?? data.environment ?? record.environment;

  await prisma.$transaction(async (tx) => {
    await tx.appleIapTransaction.upsert({
      where: { transactionId },
      update: {
        environment,
        status,
        purchaseDate,
        expiresDate: endDate,
        revocationDate,
        signedDate,
        price: typeof transaction.price === "number" ? transaction.price : null,
        currency: typeof transaction.currency === "string" ? transaction.currency : null,
      },
      create: {
        transactionId,
        originalTransactionId,
        userId: record.userId,
        planId: record.planId,
        productId: transaction.productId as string,
        environment,
        status,
        purchaseDate,
        expiresDate: endDate,
        revocationDate,
        signedDate,
        price: typeof transaction.price === "number" ? transaction.price : null,
        currency: typeof transaction.currency === "string" ? transaction.currency : null,
      },
    });

    const subscription = await tx.userSubscription.findUnique({
      where: { userId: record.userId },
    });
    // Only the subscription this transaction group owns may be changed. A user
    // who moved to a Hubtel/web subscription keeps that row untouched.
    if (!subscription || subscription.appleOriginalTransactionId !== originalTransactionId) {
      return;
    }

    const nextStatus =
      effect.status === "ACTIVE"
        ? SubscriptionStatus.ACTIVE
        : effect.status === "CANCELLED"
          ? SubscriptionStatus.CANCELLED
          : SubscriptionStatus.EXPIRED;

    await tx.userSubscription.update({
      where: { id: subscription.id },
      data: {
        status: nextStatus,
        endDate,
        ...(effect.autoRenew === undefined ? {} : { autoRenew: effect.autoRenew }),
      },
    });
  });

  return {
    handled: true,
    notificationType: notification.notificationType,
    userId: record.userId,
    status,
  };
}

export function isAppleIapError(error: unknown): error is AppleIapError {
  return error instanceof AppleIapError;
}
