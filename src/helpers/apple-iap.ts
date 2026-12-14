// ─────────────────────────────────────────
// Apple StoreKit 2 JWS verification
// ─────────────────────────────────────────
// StoreKit 2 signs transactions and App Store Server Notifications as compact
// JWS with an ES256 signature and an x5c header carrying the certificate chain
// (leaf -> WWDR intermediate -> Apple Root CA - G3). Verification is:
//   1. the chain is intact and terminates at a pinned Apple root;
//   2. every certificate is currently valid;
//   3. the ES256 signature matches the leaf certificate;
//   4. the payload says what we expect (bundle ID, environment, product).
//
// Nothing here trusts a field the client could have written: the payload is
// only read after the signature checks out.

import { X509Certificate, verify as cryptoVerify } from "node:crypto";

export class AppleJwsVerificationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AppleJwsVerificationError";
  }
}

export interface AppleJwsHeader {
  alg?: string;
  x5c?: string[];
  [key: string]: unknown;
}

export interface AppleTransactionPayload {
  transactionId?: string;
  originalTransactionId?: string;
  bundleId?: string;
  productId?: string;
  subscriptionGroupIdentifier?: string;
  purchaseDate?: number;
  originalPurchaseDate?: number;
  expiresDate?: number;
  type?: string;
  inAppOwnershipType?: string;
  signedDate?: number;
  environment?: string;
  revocationDate?: number;
  revocationReason?: number;
  appAccountToken?: string;
  price?: number;
  currency?: string;
  [key: string]: unknown;
}

export interface AppleAppStoreNotificationPayload {
  notificationType?: string;
  subtype?: string;
  notificationUUID?: string;
  version?: string;
  signedDate?: number;
  data?: {
    appAppleId?: number;
    bundleId?: string;
    environment?: string;
    signedTransactionInfo?: string;
    signedRenewalInfo?: string;
    status?: number;
  };
  [key: string]: unknown;
}

/**
 * Decoded `signedRenewalInfo` from App Store Server Notifications V2 and the
 * App Store Server API. Optional because not every notification carries one.
 */
export interface AppleRenewalInfoPayload {
  originalTransactionId?: string;
  autoRenewProductId?: string;
  productId?: string;
  autoRenewStatus?: number;
  expirationIntent?: number;
  gracePeriodExpiresDate?: number;
  isInBillingRetryPeriod?: boolean;
  environment?: string;
  appAccountToken?: string;
  signedDate?: number;
  [key: string]: unknown;
}

export interface AppleJwsVerificationOptions {
  /** PEM-encoded roots that a chain is allowed to terminate at. */
  trustedRootCertificates: string[];
  now?: number;
}

function decodeJsonPart<T>(part: string, label: string): T {
  try {
    return JSON.parse(Buffer.from(part, "base64url").toString("utf8")) as T;
  } catch {
    throw new AppleJwsVerificationError(`Apple JWS ${label} is not valid JSON`);
  }
}

function isCertificateCurrentlyValid(cert: X509Certificate, now: number): boolean {
  const from = Date.parse(cert.validFrom);
  const to = Date.parse(cert.validTo);
  if (Number.isNaN(from) || Number.isNaN(to)) return false;
  return now >= from && now <= to;
}

function certificateDer(cert: X509Certificate): Buffer {
  return cert.raw;
}

function chainTerminatesAtTrustedRoot(
  root: X509Certificate,
  trustedRoots: X509Certificate[],
): boolean {
  const raw = certificateDer(root);
  return trustedRoots.some((trusted) => certificateDer(trusted).equals(raw));
}

/**
 * Verifies an Apple-signed JWS and returns its decoded payload.
 * Throws AppleJwsVerificationError for any structural, chain or signature issue.
 */
export function verifyAppleJws<T = Record<string, unknown>>(
  token: string,
  options: AppleJwsVerificationOptions,
): T {
  if (typeof token !== "string" || token.length === 0) {
    throw new AppleJwsVerificationError("Apple JWS is missing");
  }

  const parts = token.split(".");
  if (parts.length !== 3) {
    throw new AppleJwsVerificationError("Apple JWS must have three segments");
  }

  const [encodedHeader, encodedPayload, encodedSignature] = parts;
  const header = decodeJsonPart<AppleJwsHeader>(encodedHeader, "header");

  if (header.alg !== "ES256") {
    throw new AppleJwsVerificationError("Apple JWS must use ES256");
  }
  if (!Array.isArray(header.x5c) || header.x5c.length < 2) {
    throw new AppleJwsVerificationError("Apple JWS is missing its certificate chain");
  }

  const now = options.now ?? Date.now();
  const trustedRoots = options.trustedRootCertificates.map((pem) => new X509Certificate(pem));

  const chain = header.x5c.map((der) => {
    try {
      return new X509Certificate(Buffer.from(der, "base64"));
    } catch {
      throw new AppleJwsVerificationError("Apple JWS certificate chain is malformed");
    }
  });

  // Leaf first, root last. Each certificate must be issued by the next one.
  for (let i = 0; i < chain.length - 1; i++) {
    let issued: boolean;
    try {
      issued = chain[i].checkIssued(chain[i + 1]);
    } catch {
      issued = false;
    }
    if (!issued) {
      throw new AppleJwsVerificationError("Apple JWS certificate chain is broken");
    }
  }

  for (const cert of chain) {
    if (!isCertificateCurrentlyValid(cert, now)) {
      throw new AppleJwsVerificationError("Apple JWS certificate is not currently valid");
    }
  }

  const root = chain[chain.length - 1];
  if (!chainTerminatesAtTrustedRoot(root, trustedRoots)) {
    throw new AppleJwsVerificationError("Apple JWS does not chain to a trusted Apple root");
  }

  let signatureValid: boolean;
  try {
    signatureValid = cryptoVerify(
      "sha256",
      Buffer.from(`${encodedHeader}.${encodedPayload}`),
      { key: chain[0].publicKey, dsaEncoding: "ieee-p1363" },
      Buffer.from(encodedSignature, "base64url"),
    );
  } catch {
    signatureValid = false;
  }

  if (!signatureValid) {
    throw new AppleJwsVerificationError("Apple JWS signature is invalid");
  }

  return decodeJsonPart<T>(encodedPayload, "payload");
}

export interface AppleTransactionValidationOptions {
  expectedBundleId: string;
  allowedEnvironments?: string[];
}

/**
 * Validates a verified StoreKit transaction payload. Bundle ID and environment
 * checks are what stop a Sandbox transaction (or another app's receipt) from
 * unlocking a production membership.
 */
export function assertAppleTransactionPayload(
  payload: AppleTransactionPayload,
  options: AppleTransactionValidationOptions,
): void {
  if (typeof payload.transactionId !== "string" || payload.transactionId.length === 0) {
    throw new AppleJwsVerificationError("Apple transaction is missing transactionId");
  }
  if (
    typeof payload.originalTransactionId !== "string" ||
    payload.originalTransactionId.length === 0
  ) {
    throw new AppleJwsVerificationError("Apple transaction is missing originalTransactionId");
  }
  if (typeof payload.productId !== "string" || payload.productId.length === 0) {
    throw new AppleJwsVerificationError("Apple transaction is missing productId");
  }
  if (payload.bundleId !== options.expectedBundleId) {
    throw new AppleJwsVerificationError("Apple transaction is for a different app bundle");
  }
  if (
    options.allowedEnvironments &&
    options.allowedEnvironments.length > 0 &&
    !options.allowedEnvironments.includes(payload.environment ?? "")
  ) {
    throw new AppleJwsVerificationError(
      `Apple transaction environment "${payload.environment ?? "unknown"}" is not accepted`,
    );
  }
}

/** True while Apple still considers the transaction an entitlement. */
export function isAppleTransactionActive(
  payload: AppleTransactionPayload,
  now = Date.now(),
): boolean {
  if (typeof payload.revocationDate === "number" && payload.revocationDate > 0) return false;
  if (typeof payload.expiresDate === "number") return payload.expiresDate > now;
  // Non-expiring products (e.g. lifetime unlocks) stay active.
  return true;
}

export function appleTransactionEndDate(payload: AppleTransactionPayload): Date | null {
  return typeof payload.expiresDate === "number" ? new Date(payload.expiresDate) : null;
}

export function appleTransactionStartDate(payload: AppleTransactionPayload): Date {
  if (typeof payload.purchaseDate === "number") return new Date(payload.purchaseDate);
  return new Date();
}

export type AppleSubscriptionEffectStatus =
  "ACTIVE" | "EXPIRED" | "CANCELLED" | "SUSPENDED" | "NOOP";

export interface AppleSubscriptionEffect {
  status: AppleSubscriptionEffectStatus;
  endDate: Date | null;
  autoRenew?: boolean;
  isInBillingRetry?: boolean;
  gracePeriodEndsAt?: Date | null;
  /** The reason Apple gave for an expiry, e.g. 1 = customer cancelled. */
  expirationIntent?: number;
}

/**
 * Maps an App Store Server Notification to the membership state it implies.
 * Pure so it can be tested without Apple or a database; the caller applies it.
 *
 * Out-of-order delivery is handled by the transaction's expiresDate rather than
 * by notification type alone: a late DID_RENEW must not revive an expired
 * entitlement, and a late EXPIRED must not revoke a renewed one.
 *
 * `renewalInfo` is the verified `signedRenewalInfo` when Apple supplied one. It
 * is optional because older notifications and the per-transaction verify
 * endpoint do not carry it.
 */
export function resolveAppleNotificationEffect(
  notification: AppleAppStoreNotificationPayload,
  transaction: AppleTransactionPayload,
  now = Date.now(),
  renewalInfo?: AppleRenewalInfoPayload,
): AppleSubscriptionEffect {
  const endDate = appleTransactionEndDate(transaction);
  const revoked = typeof transaction.revocationDate === "number" && transaction.revocationDate > 0;
  const type = notification.notificationType ?? "";

  const gracePeriodEndsAt =
    renewalInfo && typeof renewalInfo.gracePeriodExpiresDate === "number"
      ? new Date(renewalInfo.gracePeriodExpiresDate)
      : null;
  const isInBillingRetry = renewalInfo?.isInBillingRetryPeriod === true;
  const autoRenew =
    typeof renewalInfo?.autoRenewStatus === "number"
      ? renewalInfo.autoRenewStatus === 1
      : undefined;
  const expirationIntent =
    typeof renewalInfo?.expirationIntent === "number" ? renewalInfo.expirationIntent : undefined;

  // Apple's grace period extends paid access past expiresDate while it retries
  // the charge. Prefer the later of the two so a DID_FAIL_TO_RENEW does not
  // shorten an entitlement Apple is still honoring.
  const activeEndDate =
    gracePeriodEndsAt && gracePeriodEndsAt.getTime() > now ? gracePeriodEndsAt : endDate;

  if (revoked || type === "REFUND" || type === "REVOKE") {
    return {
      status: "CANCELLED",
      endDate: revoked ? new Date(transaction.revocationDate as number) : new Date(now),
      autoRenew: false,
      isInBillingRetry: false,
      gracePeriodEndsAt,
      expirationIntent,
    };
  }

  if (type === "EXPIRED") {
    return {
      status: "EXPIRED",
      endDate: activeEndDate ?? new Date(now),
      autoRenew,
      isInBillingRetry,
      gracePeriodEndsAt,
      expirationIntent,
    };
  }

  if (type === "DID_FAIL_TO_RENEW" || type === "GRACE_PERIOD_EXPIRED") {
    // Apple keeps access during the billing-retry/grace window; only the
    // expiresDate (or a grace period that is still running) decides whether the
    // entitlement is actually over.
    const active =
      isAppleTransactionActive(transaction, now) ||
      (gracePeriodEndsAt !== null && gracePeriodEndsAt.getTime() > now);
    return {
      status: active ? "ACTIVE" : "EXPIRED",
      endDate: activeEndDate,
      autoRenew,
      isInBillingRetry,
      gracePeriodEndsAt,
      expirationIntent,
    };
  }

  if (type === "DID_CHANGE_RENEWAL_STATUS") {
    const nextAutoRenew =
      autoRenew ?? (notification.subtype === "AUTO_RENEW_ENABLED" ? true : false);
    return isAppleTransactionActive(transaction, now)
      ? { status: "ACTIVE", endDate, autoRenew: nextAutoRenew, gracePeriodEndsAt }
      : { status: "EXPIRED", endDate, autoRenew: nextAutoRenew, gracePeriodEndsAt };
  }

  if (
    type === "SUBSCRIBED" ||
    type === "DID_RENEW" ||
    type === "RENEWAL_EXTENDED" ||
    type === "OFFER_REDEEMED" ||
    type === "ONE_TIME_CHARGE"
  ) {
    return isAppleTransactionActive(transaction, now)
      ? { status: "ACTIVE", endDate, autoRenew, gracePeriodEndsAt }
      : { status: "EXPIRED", endDate, autoRenew, gracePeriodEndsAt };
  }

  // Unrecognised event types are harmless: reconcile from the transaction itself.
  if (isAppleTransactionActive(transaction, now)) {
    return { status: "ACTIVE", endDate, autoRenew, gracePeriodEndsAt };
  }
  return { status: "EXPIRED", endDate, autoRenew, gracePeriodEndsAt };
}

/** True when the notification is Apple's delivery test. */
export function isAppleTestNotification(notification: AppleAppStoreNotificationPayload): boolean {
  return notification.notificationType === "TEST";
}

/**
 * Picks the transaction that should own an account after a StoreKit restore.
 * Only currently-active, non-revoked transactions are eligible; the one with
 * the latest expiry wins, which is the tier the customer actually paid for.
 * `null` means there is no entitlement to restore.
 */
export function selectBestAppleTransaction(
  transactions: AppleTransactionPayload[],
  now = Date.now(),
): AppleTransactionPayload | null {
  const active = transactions.filter((transaction) => isAppleTransactionActive(transaction, now));
  if (active.length === 0) return null;

  return active.reduce((best, candidate) => {
    const bestExpiry = typeof best.expiresDate === "number" ? best.expiresDate : 0;
    const candidateExpiry = typeof candidate.expiresDate === "number" ? candidate.expiresDate : 0;
    if (candidateExpiry !== bestExpiry) return candidateExpiry > bestExpiry ? candidate : best;

    const bestPurchase = typeof best.purchaseDate === "number" ? best.purchaseDate : 0;
    const candidatePurchase =
      typeof candidate.purchaseDate === "number" ? candidate.purchaseDate : 0;
    return candidatePurchase > bestPurchase ? candidate : best;
  });
}

/** Minimal current-entitlement shape needed to order an incoming notification. */
export interface AppleCurrentEntitlement {
  appleOriginalTransactionId: string | null;
  appleLatestTransactionId?: string | null;
  status: string;
  tierCode: string;
  endDate: Date | null;
}

/**
 * Decides whether a verified notification may change the current entitlement.
 *
 * - DIFFERENT_SUBSCRIPTION: the account is live on another App Store group (or
 *   another channel) and this event must not overwrite it.
 * - STALE: same group, but the event would shorten a still-live paid period
 *   (late DID_RENEW/DID_CHANGE_RENEWAL_STATUS), or refunds an older renewal
 *   while a newer transaction is the current entitlement.
 * - APPLY: safe to write.
 */
export function decideAppleNotificationApplication(params: {
  originalTransactionId: string;
  transactionId?: string;
  effectStatus: AppleSubscriptionEffectStatus;
  effectEndDate: Date | null;
  current: AppleCurrentEntitlement | null;
  now?: number;
}): "APPLY" | "STALE" | "DIFFERENT_SUBSCRIPTION" {
  const now = params.now ?? Date.now();
  const current = params.current;
  const currentIsLivePaid = Boolean(
    current &&
    current.status === "ACTIVE" &&
    current.tierCode !== "FREE" &&
    (!current.endDate || current.endDate.getTime() > now),
  );

  if (!currentIsLivePaid) return "APPLY";

  if (current?.appleOriginalTransactionId !== params.originalTransactionId) {
    return "DIFFERENT_SUBSCRIPTION";
  }

  if (params.effectStatus === "CANCELLED") {
    // A refund/revocation targets one transaction. If a later renewal already
    // owns the entitlement, do not let an older refund revoke the newer period.
    if (
      params.transactionId &&
      current?.appleLatestTransactionId &&
      current.appleLatestTransactionId !== params.transactionId
    ) {
      return "STALE";
    }
    return "APPLY";
  }

  const nextEnd = params.effectEndDate?.getTime() ?? Number.POSITIVE_INFINITY;
  const currentEnd = current?.endDate?.getTime() ?? Number.POSITIVE_INFINITY;
  return nextEnd < currentEnd ? "STALE" : "APPLY";
}
