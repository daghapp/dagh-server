// ─────────────────────────────────────────
// Apple App Store / StoreKit 2 configuration
// ─────────────────────────────────────────
// StoreKit 2 hands the app a signed JWS transaction. The server verifies that
// JWS against Apple's certificate chain before granting anything, so the only
// things we need here are the app's bundle ID, the trusted Apple root(s), and
// which environments (Production vs Sandbox) this deployment accepts.
//
// The root is inlined rather than shipped as a .pem because `npm run build`
// only copies src/views to dist/ — a cert file would silently disappear from
// the production bundle.

import { X509Certificate } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";

function clean(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

/**
 * Apple Root CA - G3 (SHA-256 fingerprint
 * 63:34:3A:BF:B8:9A:6A:03:EB:B5:7E:9B:3F:5F:A7:BE:7C:4F:5C:75:6F:30:17:B3:A8:C4:88:C3:65:3E:91:79).
 * StoreKit 2 signed transactions chain leaf -> WWDR intermediate -> this root.
 */
export const APPLE_ROOT_CA_G3_PEM = `-----BEGIN CERTIFICATE-----
MIICQzCCAcmgAwIBAgIILcX8iNLFS5UwCgYIKoZIzj0EAwMwZzEbMBkGA1UEAwwS
QXBwbGUgUm9vdCBDQSAtIEczMSYwJAYDVQQLDB1BcHBsZSBDZXJ0aWZpY2F0aW9u
IEF1dGhvcml0eTETMBEGA1UECgwKQXBwbGUgSW5jLjELMAkGA1UEBhMCVVMwHhcN
MTQwNDMwMTgxOTA2WhcNMzkwNDMwMTgxOTA2WjBnMRswGQYDVQQDDBJBcHBsZSBS
b290IENBIC0gRzMxJjAkBgNVBAsMHUFwcGxlIENlcnRpZmljYXRpb24gQXV0aG9y
aXR5MRMwEQYDVQQKDApBcHBsZSBJbmMuMQswCQYDVQQGEwJVUzB2MBAGByqGSM49
AgEGBSuBBAAiA2IABJjpLz1AcqTtkyJygRMc3RCV8cWjTnHcFBbZDuWmBSp3ZHtf
TjjTuxxEtX/1H7YyYl3J6YRbTzBPEVoA/VhYDKX1DyxNB0cTddqXl5dvMVztK517
IDvYuVTZXpmkOlEKMaNCMEAwHQYDVR0OBBYEFLuw3qFYM4iapIqZ3r6966/ayySr
MA8GA1UdEwEB/wQFMAMBAf8wDgYDVR0PAQH/BAQDAgEGMAoGCCqGSM49BAMDA2gA
MGUCMQCD6cHEFl4aXTQY2e3v9GwOAEZLuN+yRhHFD/3meoyhpmvOwgPUnPWTxnS4
at+qIxUCMG1mihDK1A3UT82NQz60imOlM27jbdoXt2QfyFMm+YhidDkLF1vLUagM
6BgD56KyKA==
-----END CERTIFICATE-----`;

/** Extra roots, e.g. during a rotation. Newline-separated PEM blocks. */
export function getAppleIapTrustedRoots(): string[] {
  const inline = clean(process.env.APPLE_APP_STORE_ROOT_CA);
  if (inline) {
    return [inline.replace(/\\n/g, "\n")].filter(Boolean);
  }

  const path = clean(process.env.APPLE_APP_STORE_ROOT_CA_PATH);
  if (path && existsSync(path)) {
    return [readFileSync(path, "utf8")];
  }

  return [APPLE_ROOT_CA_G3_PEM];
}

export interface AppleIapServerApiConfig {
  issuerId: string;
  keyId: string;
  privateKey: string;
  /** Default environment for API calls when the transaction has none. */
  environment: string;
}

export interface AppleIapConfig {
  /** The iOS app's bundle identifier, compared against the JWS payload. */
  bundleId: string;
  /** App Store Connect App ID (numeric). Required for the official verifier in Production. */
  appAppleId?: number;
  trustedRoots: string[];
  /** DER-encoded roots for Apple's SignedDataVerifier. */
  trustedRootBuffers: Buffer[];
  /** "Production" always; "Sandbox" only when explicitly allowed. */
  allowedEnvironments: string[];
  /** Run Apple's online certificate revocation/expiry checks. */
  enableOnlineChecks: boolean;
  /** App Store Server API credentials (issuer/key/private key). */
  serverApi: AppleIapServerApiConfig | null;
}

function positiveInt(value: string | undefined): number | undefined {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : undefined;
}

function inlineServerApiKey(): string | undefined {
  const raw = clean(process.env.APPLE_IAP_PRIVATE_KEY);
  return raw ? raw.replace(/\\n/g, "\n") : undefined;
}

function serverApiKeyPath(): string | undefined {
  const path = clean(process.env.APPLE_IAP_PRIVATE_KEY_PATH);
  return path && existsSync(path) ? readFileSync(path, "utf8") : undefined;
}

function getServerApiConfig(): AppleIapServerApiConfig | null {
  const issuerId = clean(process.env.APPLE_IAP_ISSUER_ID);
  const keyId = clean(process.env.APPLE_IAP_KEY_ID);
  const privateKey = inlineServerApiKey() ?? serverApiKeyPath();
  if (!issuerId || !keyId || !privateKey) return null;

  const environment =
    clean(process.env.APPLE_IAP_ENVIRONMENT) === "Sandbox" ? "Sandbox" : "Production";
  return { issuerId, keyId, privateKey, environment };
}

export function getAppleIapConfig(): AppleIapConfig | null {
  const bundleId = clean(process.env.APPLE_APP_BUNDLE_ID) ?? clean(process.env.APPLE_BUNDLE_ID);
  if (!bundleId) return null;

  // Sandbox purchases must not be able to unlock real memberships in production.
  // Non-production deployments default to accepting both so TestFlight/dev works
  // without extra configuration; production must opt in explicitly.
  const allowSandbox =
    process.env.APPLE_IAP_ALLOW_SANDBOX === "true" ||
    (process.env.APPLE_IAP_ALLOW_SANDBOX !== "false" && process.env.NODE_ENV !== "production");

  const trustedRoots = getAppleIapTrustedRoots();
  const trustedRootBuffers: Buffer[] = [];
  for (const pem of trustedRoots) {
    try {
      trustedRootBuffers.push(new X509Certificate(pem).raw);
    } catch {
      console.error("[APPLE_IAP] Ignoring a trusted root that is not a valid PEM certificate");
    }
  }

  return {
    bundleId,
    appAppleId: positiveInt(clean(process.env.APPLE_APP_APPLE_ID)),
    trustedRoots,
    trustedRootBuffers,
    allowedEnvironments: allowSandbox ? ["Production", "Sandbox"] : ["Production"],
    enableOnlineChecks: process.env.APPLE_IAP_ENABLE_ONLINE_CHECKS === "true",
    serverApi: getServerApiConfig(),
  };
}

export function isAppleIapConfigured(): boolean {
  return getAppleIapConfig() !== null;
}
