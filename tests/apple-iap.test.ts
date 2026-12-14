import { readFileSync } from "node:fs";
import { sign, X509Certificate } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  verifyAppleJws,
  assertAppleTransactionPayload,
  isAppleTransactionActive,
  resolveAppleNotificationEffect,
  selectBestAppleTransaction,
  decideAppleNotificationApplication,
  AppleJwsVerificationError,
  type AppleTransactionPayload,
} from "../src/helpers/apple-iap.js";
import { getAppleIapConfig, APPLE_ROOT_CA_G3_PEM } from "../src/config/apple-iap.js";
import { appleRestoreSchema } from "../src/validator/membership-validator.js";

const fixture = (name: string) =>
  readFileSync(new URL(`./fixtures/apple-iap/${name}`, import.meta.url), "utf8");

const rootPem = fixture("root.pem");
const intermediatePem = fixture("intermediate.pem");
const leafPem = fixture("leaf.pem");
const leafKey = fixture("leaf.key");

const x5c = [leafPem, intermediatePem, rootPem].map((pem) =>
  new X509Certificate(pem).raw.toString("base64"),
);

const base64url = (value: Buffer | string) =>
  (typeof value === "string" ? Buffer.from(value) : value).toString("base64url");

function signJws(
  payload: Record<string, unknown>,
  overrides: { alg?: string; x5c?: string[]; key?: string } = {},
): string {
  const header = { alg: overrides.alg ?? "ES256", x5c: overrides.x5c ?? x5c };
  const encodedHeader = base64url(JSON.stringify(header));
  const encodedPayload = base64url(JSON.stringify(payload));
  const signature = sign("sha256", Buffer.from(`${encodedHeader}.${encodedPayload}`), {
    key: overrides.key ?? leafKey,
    dsaEncoding: "ieee-p1363",
  });
  return `${encodedHeader}.${encodedPayload}.${base64url(signature)}`;
}

const now = Date.now();

const transactionPayload: AppleTransactionPayload = {
  transactionId: "2000000000000001",
  originalTransactionId: "2000000000000001",
  bundleId: "app.dagh.test",
  productId: "app.dagh.membership.gold.monthly",
  purchaseDate: now - 86_400_000,
  expiresDate: now + 30 * 86_400_000,
  signedDate: now,
  environment: "Production",
};

const verifyOptions = { trustedRootCertificates: [rootPem], now };

describe("verifyAppleJws", () => {
  it("verifies a valid ES256 JWS and returns the payload", () => {
    const token = signJws(transactionPayload);
    const payload = verifyAppleJws<AppleTransactionPayload>(token, verifyOptions);

    expect(payload.transactionId).toBe(transactionPayload.transactionId);
    expect(payload.productId).toBe(transactionPayload.productId);
    expect(payload.bundleId).toBe("app.dagh.test");
  });

  it("rejects a tampered payload", () => {
    const token = signJws(transactionPayload);
    const [header, , signature] = token.split(".");
    const tampered = base64url(
      JSON.stringify({ ...transactionPayload, productId: "app.dagh.membership.elite" }),
    );

    expect(() => verifyAppleJws(`${header}.${tampered}.${signature}`, verifyOptions)).toThrow(
      AppleJwsVerificationError,
    );
  });

  it("rejects a chain that does not terminate at a trusted root", () => {
    const token = signJws(transactionPayload);

    expect(() =>
      verifyAppleJws(token, { trustedRootCertificates: [intermediatePem], now }),
    ).toThrow(/trusted Apple root/);
  });

  it("rejects a non-ES256 algorithm", () => {
    const token = signJws(transactionPayload, { alg: "none" });

    expect(() => verifyAppleJws(token, verifyOptions)).toThrow(/ES256/);
  });

  it("rejects a JWS without an x5c chain", () => {
    const token = signJws(transactionPayload, { x5c: [] });

    expect(() => verifyAppleJws(token, verifyOptions)).toThrow(/certificate chain/);
  });

  it("rejects a malformed token", () => {
    expect(() => verifyAppleJws("not-a-jws", verifyOptions)).toThrow(AppleJwsVerificationError);
    expect(() => verifyAppleJws("", verifyOptions)).toThrow(AppleJwsVerificationError);
  });

  it("rejects an invalid signature", () => {
    const token = signJws(transactionPayload);
    const [header, payload] = token.split(".");

    expect(() =>
      verifyAppleJws(`${header}.${payload}.${base64url(Buffer.alloc(64))}`, verifyOptions),
    ).toThrow(/signature/);
  });
});

describe("assertAppleTransactionPayload", () => {
  const options = { expectedBundleId: "app.dagh.test", allowedEnvironments: ["Production"] };

  it("accepts a matching transaction", () => {
    expect(() => assertAppleTransactionPayload(transactionPayload, options)).not.toThrow();
  });

  it("rejects a transaction for another bundle", () => {
    expect(() =>
      assertAppleTransactionPayload({ ...transactionPayload, bundleId: "com.other.app" }, options),
    ).toThrow(/bundle/);
  });

  it("rejects a sandbox transaction when only production is allowed", () => {
    expect(() =>
      assertAppleTransactionPayload({ ...transactionPayload, environment: "Sandbox" }, options),
    ).toThrow(/environment/);
  });

  it("rejects a transaction missing its identifiers", () => {
    expect(() =>
      assertAppleTransactionPayload({ ...transactionPayload, transactionId: undefined }, options),
    ).toThrow(/transactionId/);
    expect(() =>
      assertAppleTransactionPayload({ ...transactionPayload, productId: undefined }, options),
    ).toThrow(/productId/);
  });
});

describe("isAppleTransactionActive", () => {
  it("is active before expiry", () => {
    expect(isAppleTransactionActive(transactionPayload, now)).toBe(true);
  });

  it("is inactive after expiry", () => {
    expect(isAppleTransactionActive({ ...transactionPayload, expiresDate: now - 1000 }, now)).toBe(
      false,
    );
  });

  it("is inactive once revoked", () => {
    expect(
      isAppleTransactionActive({ ...transactionPayload, revocationDate: now - 1000 }, now),
    ).toBe(false);
  });

  it("treats a non-expiring product as active", () => {
    expect(isAppleTransactionActive({ ...transactionPayload, expiresDate: undefined }, now)).toBe(
      true,
    );
  });
});

describe("resolveAppleNotificationEffect", () => {
  it("activates on renewal with a future expiry", () => {
    expect(
      resolveAppleNotificationEffect({ notificationType: "DID_RENEW" }, transactionPayload, now),
    ).toMatchObject({ status: "ACTIVE" });
  });

  it("expires on EXPIRED", () => {
    expect(
      resolveAppleNotificationEffect({ notificationType: "EXPIRED" }, transactionPayload, now),
    ).toMatchObject({ status: "EXPIRED" });
  });

  it("cancels on REFUND even if the expiry is in the future", () => {
    const effect = resolveAppleNotificationEffect(
      { notificationType: "REFUND" },
      { ...transactionPayload, revocationDate: now },
      now,
    );
    expect(effect.status).toBe("CANCELLED");
  });

  it("keeps access during the grace period after a failed renewal", () => {
    expect(
      resolveAppleNotificationEffect(
        { notificationType: "DID_FAIL_TO_RENEW" },
        transactionPayload,
        now,
      ),
    ).toMatchObject({ status: "ACTIVE" });
  });

  it("expires a failed renewal once the entitlement has lapsed", () => {
    expect(
      resolveAppleNotificationEffect(
        { notificationType: "DID_FAIL_TO_RENEW" },
        { ...transactionPayload, expiresDate: now - 1000 },
        now,
      ),
    ).toMatchObject({ status: "EXPIRED" });
  });

  it("reflects auto-renew changes without ending the current period", () => {
    expect(
      resolveAppleNotificationEffect(
        { notificationType: "DID_CHANGE_RENEWAL_STATUS", subtype: "AUTO_RENEW_DISABLED" },
        transactionPayload,
        now,
      ),
    ).toMatchObject({ status: "ACTIVE", autoRenew: false });
  });

  it("does not revive an expired entitlement on a late renewal event", () => {
    expect(
      resolveAppleNotificationEffect(
        { notificationType: "DID_RENEW" },
        { ...transactionPayload, expiresDate: now - 1000 },
        now,
      ),
    ).toMatchObject({ status: "EXPIRED" });
  });
});

describe("selectBestAppleTransaction", () => {
  it("ignores expired and revoked transactions", () => {
    const result = selectBestAppleTransaction(
      [
        { ...transactionPayload, transactionId: "expired", expiresDate: now - 1000 },
        { ...transactionPayload, transactionId: "revoked", revocationDate: now - 1000 },
      ],
      now,
    );
    expect(result).toBeNull();
  });

  it("picks the active transaction with the latest expiry", () => {
    const result = selectBestAppleTransaction(
      [
        { ...transactionPayload, transactionId: "short", expiresDate: now + 1000 },
        { ...transactionPayload, transactionId: "long", expiresDate: now + 2000 },
      ],
      now,
    );
    expect(result?.transactionId).toBe("long");
  });
});

describe("decideAppleNotificationApplication", () => {
  const originalTransactionId = "2000000000000001";

  it("applies when there is no current entitlement", () => {
    expect(
      decideAppleNotificationApplication({
        originalTransactionId,
        effectStatus: "ACTIVE",
        effectEndDate: new Date(now + 1000),
        current: null,
        now,
      }),
    ).toBe("APPLY");
  });

  it("applies a renewal that extends the paid period", () => {
    expect(
      decideAppleNotificationApplication({
        originalTransactionId,
        effectStatus: "ACTIVE",
        effectEndDate: new Date(now + 60_000),
        current: {
          appleOriginalTransactionId: originalTransactionId,
          status: "ACTIVE",
          tierCode: "GOLD_INVESTOR",
          endDate: new Date(now + 30_000),
        },
        now,
      }),
    ).toBe("APPLY");
  });

  it("ignores a late event that would shorten a live paid period", () => {
    expect(
      decideAppleNotificationApplication({
        originalTransactionId,
        effectStatus: "ACTIVE",
        effectEndDate: new Date(now + 10_000),
        current: {
          appleOriginalTransactionId: originalTransactionId,
          status: "ACTIVE",
          tierCode: "GOLD_INVESTOR",
          endDate: new Date(now + 30_000),
        },
        now,
      }),
    ).toBe("STALE");
  });

  it("always applies a refund even though its transaction looks old", () => {
    expect(
      decideAppleNotificationApplication({
        originalTransactionId,
        transactionId: "2000000000000001",
        effectStatus: "CANCELLED",
        effectEndDate: new Date(now),
        current: {
          appleOriginalTransactionId: originalTransactionId,
          status: "ACTIVE",
          tierCode: "GOLD_INVESTOR",
          endDate: new Date(now + 30_000),
        },
        now,
      }),
    ).toBe("APPLY");
  });

  it("does not let a refund of an older renewal revoke a newer paid period", () => {
    expect(
      decideAppleNotificationApplication({
        originalTransactionId,
        transactionId: "2000000000000001",
        effectStatus: "CANCELLED",
        effectEndDate: new Date(now),
        current: {
          appleOriginalTransactionId: originalTransactionId,
          appleLatestTransactionId: "2000000000000002",
          status: "ACTIVE",
          tierCode: "GOLD_INVESTOR",
          endDate: new Date(now + 30_000),
        },
        now,
      }),
    ).toBe("STALE");
  });

  it("refuses to overwrite a live subscription from another App Store group", () => {
    expect(
      decideAppleNotificationApplication({
        originalTransactionId,
        effectStatus: "CANCELLED",
        effectEndDate: new Date(now),
        current: {
          appleOriginalTransactionId: "9999999999999999",
          status: "ACTIVE",
          tierCode: "GOLD_INVESTOR",
          endDate: new Date(now + 30_000),
        },
        now,
      }),
    ).toBe("DIFFERENT_SUBSCRIPTION");
  });

  it("refuses to overwrite a live non-Apple subscription", () => {
    expect(
      decideAppleNotificationApplication({
        originalTransactionId,
        effectStatus: "ACTIVE",
        effectEndDate: new Date(now + 30_000),
        current: {
          appleOriginalTransactionId: null,
          status: "ACTIVE",
          tierCode: "SILVER",
          endDate: new Date(now + 30_000),
        },
        now,
      }),
    ).toBe("DIFFERENT_SUBSCRIPTION");
  });
});

describe("appleRestoreSchema", () => {
  const signed = "a".repeat(40);

  it("accepts a single signed transaction or a bounded batch", () => {
    expect(appleRestoreSchema.safeParse({ signedTransaction: signed }).success).toBe(true);
    expect(appleRestoreSchema.safeParse({ signedTransactions: [signed, signed] }).success).toBe(
      true,
    );
  });

  it("rejects an empty restore request and oversized batches", () => {
    expect(appleRestoreSchema.safeParse({}).success).toBe(false);
    expect(appleRestoreSchema.safeParse({ signedTransactions: [] }).success).toBe(false);
    expect(
      appleRestoreSchema.safeParse({ signedTransactions: Array(21).fill(signed) }).success,
    ).toBe(false);
  });
});

describe("resolveAppleNotificationEffect with renewal info", () => {
  it("uses Apple's auto-renew status when the renewal payload supplies it", () => {
    expect(
      resolveAppleNotificationEffect(
        { notificationType: "DID_CHANGE_RENEWAL_STATUS" },
        transactionPayload,
        now,
        { autoRenewStatus: 0 },
      ),
    ).toMatchObject({ status: "ACTIVE", autoRenew: false });
  });

  it("keeps access through a grace period past the transaction expiry", () => {
    const effect = resolveAppleNotificationEffect(
      { notificationType: "DID_FAIL_TO_RENEW" },
      { ...transactionPayload, expiresDate: now - 1000 },
      now,
      { isInBillingRetryPeriod: true, gracePeriodExpiresDate: now + 86_400_000 },
    );
    expect(effect.status).toBe("ACTIVE");
    expect(effect.endDate?.getTime()).toBe(now + 86_400_000);
  });

  it("expires once the grace period has also elapsed", () => {
    const effect = resolveAppleNotificationEffect(
      { notificationType: "DID_FAIL_TO_RENEW" },
      { ...transactionPayload, expiresDate: now - 2000 },
      now,
      { isInBillingRetryPeriod: true, gracePeriodExpiresDate: now - 1000 },
    );
    expect(effect.status).toBe("EXPIRED");
  });

  it("treats an unknown future notification type as a transaction reconciliation", () => {
    expect(
      resolveAppleNotificationEffect(
        { notificationType: "SOME_FUTURE_EVENT" },
        transactionPayload,
        now,
      ),
    ).toMatchObject({ status: "ACTIVE" });
  });
});

describe("getAppleIapConfig", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("returns null when the bundle ID is not configured", () => {
    vi.stubEnv("APPLE_APP_BUNDLE_ID", "");
    expect(getAppleIapConfig()).toBeNull();
  });

  it("defaults to Apple's G3 root and the given bundle", () => {
    vi.stubEnv("APPLE_APP_BUNDLE_ID", "app.dagh.test");
    vi.stubEnv("APPLE_APP_STORE_ROOT_CA", "");
    vi.stubEnv("APPLE_APP_STORE_ROOT_CA_PATH", "");

    const config = getAppleIapConfig();
    expect(config?.bundleId).toBe("app.dagh.test");
    expect(config?.trustedRoots[0]).toContain(APPLE_ROOT_CA_G3_PEM.split("\n")[0]);
  });

  it("accepts sandbox outside production but not in production by default", () => {
    vi.stubEnv("APPLE_APP_BUNDLE_ID", "app.dagh.test");
    vi.stubEnv("APPLE_IAP_ALLOW_SANDBOX", "");

    vi.stubEnv("NODE_ENV", "test");
    expect(getAppleIapConfig()?.allowedEnvironments).toContain("Sandbox");

    vi.stubEnv("NODE_ENV", "production");
    expect(getAppleIapConfig()?.allowedEnvironments).toEqual(["Production"]);

    vi.stubEnv("APPLE_IAP_ALLOW_SANDBOX", "true");
    expect(getAppleIapConfig()?.allowedEnvironments).toContain("Sandbox");
  });

  it("reads the App Apple ID and In-App Purchase API credentials", () => {
    vi.stubEnv("APPLE_APP_BUNDLE_ID", "app.dagh.test");
    vi.stubEnv("APPLE_APP_APPLE_ID", "6828555692");
    vi.stubEnv("APPLE_IAP_ISSUER_ID", "issuer");
    vi.stubEnv("APPLE_IAP_KEY_ID", "key");
    vi.stubEnv(
      "APPLE_IAP_PRIVATE_KEY",
      "-----BEGIN PRIVATE KEY-----\\nabc\\n-----END PRIVATE KEY-----",
    );
    vi.stubEnv("APPLE_IAP_ENVIRONMENT", "Sandbox");

    const config = getAppleIapConfig();
    expect(config?.appAppleId).toBe(6828555692);
    expect(config?.serverApi?.issuerId).toBe("issuer");
    expect(config?.serverApi?.environment).toBe("Sandbox");
    expect(config?.serverApi?.privateKey).toContain("BEGIN PRIVATE KEY");
  });
});
