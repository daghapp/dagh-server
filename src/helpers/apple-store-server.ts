// ─────────────────────────────────────────
// Apple App Store Server Library integration
// ─────────────────────────────────────────
// The official library does two jobs:
//   1. AppStoreServerAPIClient — reconciles missed notifications and answers
//      "what does Apple currently think this subscription is?" using the
//      In-App Purchase key (issuer ID, key ID, .p8).
//   2. SignedDataVerifier — an additional check on StoreKit transaction JWS
//      using Apple's own verification rules and optional online revocation
//      checks.
//
// Signature verification for notifications stays on our small pinned-root
// verifier in helpers/apple-iap.ts: Apple's validator rejects notification
// types it does not know yet, and a new Apple event must be acknowledged, not
// dropped as a signature failure.

import {
  AppStoreServerAPIClient,
  Environment,
  SignedDataVerifier,
  VerificationException,
} from "@apple/app-store-server-library";
import type { AppleIapConfig } from "../config/apple-iap.js";
import type { AppleTransactionPayload } from "./apple-iap.js";
import { AppleJwsVerificationError } from "./apple-iap.js";

export class AppleServerApiNotConfiguredError extends Error {
  constructor() {
    super("Apple App Store Server API credentials are not configured");
    this.name = "AppleServerApiNotConfiguredError";
  }
}

export class AppleOfficialVerifierUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AppleOfficialVerifierUnavailableError";
  }
}

function decodeUnverifiedPayload<T>(token: string): T {
  const parts = token.split(".");
  if (parts.length !== 3) {
    throw new AppleJwsVerificationError("Apple JWS must have three segments");
  }
  try {
    return JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8")) as T;
  } catch {
    throw new AppleJwsVerificationError("Apple JWS payload is not valid JSON");
  }
}

function toEnvironment(value: string | undefined): Environment {
  return value === "Sandbox" ? Environment.SANDBOX : Environment.PRODUCTION;
}

/**
 * Verifies a StoreKit transaction JWS with Apple's SignedDataVerifier.
 *
 * The environment is read from the (still untrusted) payload only to choose the
 * matching verifier; the verifier itself then rejects a mismatch, a foreign
 * bundle ID, an untrusted chain or a bad signature. Callers must still enforce
 * `allowedEnvironments`.
 *
 * Throws AppleOfficialVerifierUnavailableError when the deployment cannot use
 * the official verifier (e.g. Production without APPLE_APP_APPLE_ID), so the
 * caller can fall back to the pinned-root verifier.
 */
export async function verifyTransactionWithApple(
  token: string,
  config: AppleIapConfig,
): Promise<AppleTransactionPayload> {
  if (config.trustedRootBuffers.length === 0) {
    throw new AppleOfficialVerifierUnavailableError(
      "No trusted Apple root certificates configured",
    );
  }

  const unverified = decodeUnverifiedPayload<AppleTransactionPayload>(token);
  const environment = unverified.environment;
  if (environment !== "Production" && environment !== "Sandbox") {
    throw new AppleJwsVerificationError(
      `Apple transaction environment "${environment ?? "unknown"}" is not accepted`,
    );
  }

  if (environment === "Production" && !config.appAppleId) {
    throw new AppleOfficialVerifierUnavailableError(
      "APPLE_APP_APPLE_ID is required to verify Production transactions",
    );
  }

  const verifier = new SignedDataVerifier(
    config.trustedRootBuffers,
    config.enableOnlineChecks,
    toEnvironment(environment),
    config.bundleId,
    config.appAppleId,
  );

  try {
    return (await verifier.verifyAndDecodeTransaction(token)) as AppleTransactionPayload;
  } catch (error) {
    if (error instanceof VerificationException) {
      throw new AppleJwsVerificationError(
        `Apple rejected the transaction (status ${error.status})`,
      );
    }
    throw new AppleJwsVerificationError("Apple transaction verification failed");
  }
}

const clientCache = new Map<string, AppStoreServerAPIClient>();

/**
 * Returns an App Store Server API client for the environment that owns the
 * subscription. Credentials are optional: when they are absent, reconciliation
 * is skipped and notification/verify flows continue to work.
 */
export function getAppStoreServerApiClient(
  config: AppleIapConfig,
  environment?: string,
): AppStoreServerAPIClient | null {
  if (!config.serverApi) return null;

  const target = environment ?? config.serverApi.environment;
  const cacheKey = `${target}:${config.serverApi.keyId}`;
  const cached = clientCache.get(cacheKey);
  if (cached) return cached;

  const client = new AppStoreServerAPIClient(
    config.serverApi.privateKey,
    config.serverApi.keyId,
    config.serverApi.issuerId,
    config.bundleId,
    toEnvironment(target),
  );
  clientCache.set(cacheKey, client);
  return client;
}

export function isAppleServerApiConfigured(config: AppleIapConfig | null): boolean {
  return Boolean(config?.serverApi);
}

/** Test-only: drop cached API clients after changing env vars. */
export function _resetAppleServerApiClients(): void {
  clientCache.clear();
}
