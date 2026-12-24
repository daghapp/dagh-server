import { describe, it, expect, vi, afterEach } from "vitest";
import {
  createBusinessUploadPresign,
  normalizeDocumentType,
  ObjectStorageError,
  BUSINESS_DOCUMENT_TYPES,
} from "../src/helpers/object-storage.js";
import {
  buildIntelligenceBriefItem,
  buildIntelligenceFeed,
  type IntelligenceFeed,
} from "../src/services/intelligence-feed.service.js";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("Business App encrypted upload presigning", () => {
  it("normalises all four required compliance document types", () => {
    expect(BUSINESS_DOCUMENT_TYPES).toEqual([
      "TITLE_CERTIFICATE",
      "INDENTURE",
      "CADASTRAL_SITE_PLAN",
      "PROOF_OF_OWNERSHIP",
    ]);
    expect(normalizeDocumentType("Title Certificate")).toBe("TITLE_CERTIFICATE");
    expect(normalizeDocumentType("cadastral-site-plan")).toBe("CADASTRAL_SITE_PLAN");
    expect(normalizeDocumentType("Proof of Ownership")).toBe("PROOF_OF_OWNERSHIP");
    expect(normalizeDocumentType("Indenture")).toBe("INDENTURE");
    expect(normalizeDocumentType("passport")).toBeNull();
  });

  it("presigns an S3 PUT with AES-256 server-side encryption", () => {
    vi.stubEnv("S3_BUCKET", "sdr-docs");
    vi.stubEnv("AWS_ACCESS_KEY_ID", "AKIATEST");
    vi.stubEnv("AWS_SECRET_ACCESS_KEY", "secret-test");
    vi.stubEnv("S3_REGION", "eu-west-1");
    vi.stubEnv("STORAGE_PROVIDER", "s3");

    const result = createBusinessUploadPresign({
      userId: "user-1",
      documentType: "TITLE_CERTIFICATE",
      filename: "title.pdf",
      contentType: "application/pdf",
      sizeBytes: 1024,
    });

    expect(result.provider).toBe("s3");
    expect(result.method).toBe("PUT");
    expect(result.encryption).toBe("AES256");
    expect(result.headers["x-amz-server-side-encryption"]).toBe("AES256");
    expect(result.uploadUrl).toContain("X-Amz-Signature=");
    expect(result.uploadUrl).toContain("X-Amz-Algorithm=AWS4-HMAC-SHA256");
    expect(result.storageKey).toMatch(/^business\/user-1\/title_certificate\/[0-9a-f-]+\.pdf$/);
  });

  it("presigns a GCS v4 PUT with encryption metadata", () => {
    vi.stubEnv("GCS_BUCKET", "sdr-gcs-docs");
    vi.stubEnv("GCS_CLIENT_EMAIL", "signer@example.iam.gserviceaccount.com");
    vi.stubEnv(
      "GCS_PRIVATE_KEY",
      "-----BEGIN PRIVATE KEY-----\\nMIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC7\\n-----END PRIVATE KEY-----",
    );
    vi.stubEnv("STORAGE_PROVIDER", "gcs");

    // Node's crypto rejects the truncated key above; use a real generated key.
    return import("crypto").then(({ generateKeyPairSync }) => {
      const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
      const pem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
      vi.stubEnv("GCS_PRIVATE_KEY", pem.replace(/\n/g, "\\n"));

      const result = createBusinessUploadPresign({
        userId: "user-1",
        documentType: "CADASTRAL SITE PLAN",
        filename: "plan.png",
        contentType: "image/png",
      });

      expect(result.provider).toBe("gcs");
      expect(result.encryption).toBe("AES256");
      expect(result.headers["x-goog-meta-encrypted"]).toBe("true");
      expect(result.uploadUrl).toContain("X-Goog-Signature=");
    });
  });

  it("rejects unsupported document types and unconfigured storage", () => {
    expect(() =>
      createBusinessUploadPresign({ userId: "u1", documentType: "PASSPORT" }),
    ).toThrowError(ObjectStorageError);

    vi.stubEnv("STORAGE_PROVIDER", "");
    vi.stubEnv("S3_BUCKET", "");
    vi.stubEnv("AWS_S3_BUCKET", "");
    vi.stubEnv("S3_BUCKET_NAME", "");
    vi.stubEnv("GCS_BUCKET", "");
    vi.stubEnv("GCS_BUCKET_NAME", "");
    vi.stubEnv("GOOGLE_CLOUD_STORAGE_BUCKET", "");
    vi.stubEnv("AWS_ACCESS_KEY_ID", "");
    vi.stubEnv("S3_ACCESS_KEY_ID", "");
    vi.stubEnv("AWS_SECRET_ACCESS_KEY", "");
    vi.stubEnv("S3_SECRET_ACCESS_KEY", "");
    vi.stubEnv("GCS_CLIENT_EMAIL", "");
    vi.stubEnv("GCS_SERVICE_ACCOUNT_EMAIL", "");
    vi.stubEnv("GCS_PRIVATE_KEY", "");
    vi.stubEnv("GCS_SERVICE_ACCOUNT_PRIVATE_KEY", "");
    try {
      createBusinessUploadPresign({ userId: "u1", documentType: "INDENTURE" });
      throw new Error("should have thrown");
    } catch (error) {
      expect(error).toBeInstanceOf(ObjectStorageError);
      expect((error as ObjectStorageError).statusCode).toBe(503);
    }
  });
});

describe("anonymized property intelligence feed", () => {
  const now = new Date("2026-12-24T00:00:00.000Z");

  it("aggregates turnaround and rental prices without exposing identities", () => {
    const feed = buildIntelligenceFeed(
      [
        {
          type: "RENT",
          region: "Greater Accra",
          priceGhs: 4000,
          currency: "GHS",
          status: "VERIFIED",
          publishedToMainApp: true,
          createdAt: new Date("2026-12-01T00:00:00.000Z"),
          publishedAt: new Date("2026-12-11T00:00:00.000Z"),
          ownerId: "secret-owner",
          address: "12 Exact Street",
          latitude: 5.603717,
          longitude: -0.186964,
        },
        {
          type: "RENT",
          region: "Greater Accra",
          priceGhs: 6000,
          currency: "GHS",
          status: "VERIFIED",
          publishedToMainApp: true,
          createdAt: new Date("2026-12-02T00:00:00.000Z"),
          publishedAt: new Date("2026-12-07T00:00:00.000Z"),
        },
        {
          type: "RENT",
          region: "Ashanti",
          priceGhs: 3000,
          currency: "GHS",
          status: "VERIFIED",
          publishedToMainApp: true,
          createdAt: new Date("2026-12-03T00:00:00.000Z"),
          publishedAt: new Date("2026-12-05T00:00:00.000Z"),
        },
        {
          // Draft row must never influence the public aggregates.
          type: "RENT",
          region: "Greater Accra",
          priceGhs: 999999,
          status: "DRAFT",
          publishedToMainApp: false,
          createdAt: new Date("2026-12-01T00:00:00.000Z"),
          publishedAt: new Date("2026-12-02T00:00:00.000Z"),
        },
      ],
      now,
    );

    expect(feed.anonymized).toBe(true);
    expect(feed.publishedListings).toBe(3);
    expect(feed.regionsCovered).toBe(2);
    expect(feed.legalTurnaround.sampleSize).toBe(3);
    expect(feed.legalTurnaround.medianDays).toBe(5);
    expect(feed.legalTurnaround.p90Days).toBe(10);

    const accra = feed.rentalPrices.find((row) => row.region === "Greater Accra")!;
    expect(accra).toMatchObject({
      type: "RENT",
      sampleSize: 2,
      averagePriceGhs: 5000,
      medianPriceGhs: 5000,
      minPriceGhs: 4000,
      maxPriceGhs: 6000,
    });

    const serialized = JSON.stringify(feed);
    expect(serialized).not.toContain("secret-owner");
    expect(serialized).not.toContain("12 Exact Street");
    expect(serialized).not.toContain("5.603717");
    expect(serialized).not.toContain("999999");
  });

  it("builds a daily-brief card only when there is published data", () => {
    const empty = buildIntelligenceFeed([], now);
    expect(buildIntelligenceBriefItem(empty, now)).toBeNull();

    const feed: IntelligenceFeed = {
      generatedAt: now.toISOString(),
      anonymized: true,
      publishedListings: 4,
      regionsCovered: 2,
      legalTurnaround: { sampleSize: 4, medianDays: 6, averageDays: 6.5, p90Days: 9 },
      rentalPrices: [
        {
          region: "Greater Accra",
          type: "RENT",
          currency: "GHS",
          sampleSize: 3,
          averagePriceGhs: 5000,
          medianPriceGhs: 4800,
          minPriceGhs: 4000,
          maxPriceGhs: 6000,
        },
      ],
    };
    const item = buildIntelligenceBriefItem(feed, now)!;
    expect(item.id).toBe("intelligence:property:2026-12-24");
    expect(item.topic).toBe("PROPERTY");
    expect(item.body).toContain("6 days");
    expect(item.body).toContain("4,800");
  });
});
