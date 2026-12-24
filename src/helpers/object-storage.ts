import crypto from "crypto";

/**
 * Direct-to-object-storage presigned uploads for Business App compliance
 * documents (Title Certificate, Indenture, Cadastral Site Plan, Proof of
 * Ownership). Supports AWS S3 (and S3-compatible endpoints) and Google Cloud
 * Storage using only Node's crypto module, so no provider SDK is required.
 *
 * Every upload is requested with server-side encryption (AES-256) and a short
 * expiry; the API server never proxies document bytes.
 */

export const BUSINESS_DOCUMENT_TYPES = [
  "TITLE_CERTIFICATE",
  "INDENTURE",
  "CADASTRAL_SITE_PLAN",
  "PROOF_OF_OWNERSHIP",
] as const;

export type BusinessDocumentType = (typeof BUSINESS_DOCUMENT_TYPES)[number];

const DOCUMENT_TYPE_ALIASES: Record<string, BusinessDocumentType> = {
  TITLE_CERTIFICATE: "TITLE_CERTIFICATE",
  TITLECERTIFICATE: "TITLE_CERTIFICATE",
  TITLE_DEED: "TITLE_CERTIFICATE",
  INDENTURE: "INDENTURE",
  CADASTRAL_SITE_PLAN: "CADASTRAL_SITE_PLAN",
  CADASTRALSITEPLAN: "CADASTRAL_SITE_PLAN",
  SITE_PLAN: "CADASTRAL_SITE_PLAN",
  PROOF_OF_OWNERSHIP: "PROOF_OF_OWNERSHIP",
  PROOFOFOWNERSHIP: "PROOF_OF_OWNERSHIP",
  OWNERSHIP_PROOF: "PROOF_OF_OWNERSHIP",
};

export function normalizeDocumentType(input: unknown): BusinessDocumentType | null {
  if (typeof input !== "string") return null;
  const key = input
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, "_")
    .replace(/[^A-Z0-9_]/g, "");
  return DOCUMENT_TYPE_ALIASES[key] ?? DOCUMENT_TYPE_ALIASES[key.replace(/_/g, "")] ?? null;
}

const ALLOWED_CONTENT_TYPES = new Set([
  "application/pdf",
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp",
  "image/heic",
  "image/heif",
]);

const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;

export class ObjectStorageError extends Error {
  statusCode: number;
  code: string;
  constructor(message: string, statusCode = 400, code = "OBJECT_STORAGE_ERROR") {
    super(message);
    this.name = "ObjectStorageError";
    this.statusCode = statusCode;
    this.code = code;
  }
}

export interface PresignedUpload {
  provider: "s3" | "gcs";
  bucket: string;
  storageKey: string;
  uploadUrl: string;
  method: "PUT";
  headers: Record<string, string>;
  expiresAt: string;
  expiresInSeconds: number;
  encryption: "AES256";
  documentType: BusinessDocumentType;
}

function encodeRfc3986(value: string): string {
  return encodeURIComponent(value).replace(
    /[!'()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

function encodeKeyPath(key: string): string {
  return key
    .split("/")
    .map((segment) => encodeRfc3986(segment))
    .join("/");
}

function sha256Hex(value: string): string {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function hmac(key: crypto.BinaryLike | crypto.KeyObject, value: string): Buffer {
  return crypto.createHmac("sha256", key).update(value).digest();
}

function amzDate(date: Date): { long: string; short: string } {
  const iso = date.toISOString().replace(/[:-]|\.\d{3}/g, "");
  return { long: iso, short: iso.slice(0, 8) };
}

function s3Bucket(): string | undefined {
  return (
    process.env.S3_BUCKET || process.env.AWS_S3_BUCKET || process.env.S3_BUCKET_NAME || undefined
  );
}

function s3AccessKey(): string | undefined {
  return process.env.AWS_ACCESS_KEY_ID || process.env.S3_ACCESS_KEY_ID;
}

function s3SecretKey(): string | undefined {
  return process.env.AWS_SECRET_ACCESS_KEY || process.env.S3_SECRET_ACCESS_KEY;
}

function gcsBucket(): string | undefined {
  return (
    process.env.GCS_BUCKET ||
    process.env.GCS_BUCKET_NAME ||
    process.env.GOOGLE_CLOUD_STORAGE_BUCKET ||
    undefined
  );
}

function gcsClientEmail(): string | undefined {
  return process.env.GCS_CLIENT_EMAIL || process.env.GCS_SERVICE_ACCOUNT_EMAIL;
}

function gcsPrivateKey(): string | undefined {
  const raw = process.env.GCS_PRIVATE_KEY || process.env.GCS_SERVICE_ACCOUNT_PRIVATE_KEY;
  return raw ? raw.replace(/\\n/g, "\n") : undefined;
}

function s3Configured(): boolean {
  return Boolean(s3Bucket() && s3AccessKey() && s3SecretKey());
}

function gcsConfigured(): boolean {
  return Boolean(gcsBucket() && gcsClientEmail() && gcsPrivateKey());
}

function presignS3(input: {
  key: string;
  contentType: string;
  expiresInSeconds: number;
  documentType: BusinessDocumentType;
}): PresignedUpload {
  const bucket = s3Bucket() as string;
  const region = process.env.S3_REGION || process.env.AWS_REGION || "us-east-1";
  const accessKey = s3AccessKey() as string;
  const secretKey = s3SecretKey() as string;
  const endpoint = process.env.S3_ENDPOINT?.replace(/\/+$/, "");
  const now = new Date();
  const { long, short } = amzDate(now);
  const credentialScope = `${short}/${region}/s3/aws4_request`;
  const credential = `${accessKey}/${credentialScope}`;

  let host: string;
  let canonicalUri: string;
  if (endpoint) {
    const url = new URL(endpoint);
    host = url.host;
    const basePath = url.pathname.replace(/\/+$/, "");
    canonicalUri = `${basePath}/${encodeRfc3986(bucket)}/${encodeKeyPath(input.key)}`;
  } else {
    host = `${bucket}.s3.${region}.amazonaws.com`;
    canonicalUri = `/${encodeKeyPath(input.key)}`;
  }

  const signedHeaders = "host;x-amz-server-side-encryption";
  const canonicalHeaders = `host:${host}\nx-amz-server-side-encryption:AES256\n`;
  const queryEntries: Array<[string, string]> = [
    ["X-Amz-Algorithm", "AWS4-HMAC-SHA256"],
    ["X-Amz-Credential", credential],
    ["X-Amz-Date", long],
    ["X-Amz-Expires", String(input.expiresInSeconds)],
    ["X-Amz-SignedHeaders", signedHeaders],
  ];
  const canonicalQuery = queryEntries
    .map(([k, v]) => `${encodeRfc3986(k)}=${encodeRfc3986(v)}`)
    .sort()
    .join("&");

  const canonicalRequest = [
    "PUT",
    canonicalUri,
    canonicalQuery,
    canonicalHeaders,
    signedHeaders,
    "UNSIGNED-PAYLOAD",
  ].join("\n");

  const stringToSign = [
    "AWS4-HMAC-SHA256",
    long,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join("\n");

  const kDate = hmac(`AWS4${secretKey}`, short);
  const kRegion = hmac(kDate, region);
  const kService = hmac(kRegion, "s3");
  const kSigning = hmac(kService, "aws4_request");
  const signature = crypto.createHmac("sha256", kSigning).update(stringToSign).digest("hex");

  const uploadUrl = `https://${host}${canonicalUri}?${canonicalQuery}&X-Amz-Signature=${signature}`;
  return {
    provider: "s3",
    bucket,
    storageKey: input.key,
    uploadUrl,
    method: "PUT",
    headers: {
      "Content-Type": input.contentType,
      "x-amz-server-side-encryption": "AES256",
    },
    expiresAt: new Date(now.getTime() + input.expiresInSeconds * 1000).toISOString(),
    expiresInSeconds: input.expiresInSeconds,
    encryption: "AES256",
    documentType: input.documentType,
  };
}

function presignGcs(input: {
  key: string;
  contentType: string;
  expiresInSeconds: number;
  documentType: BusinessDocumentType;
}): PresignedUpload {
  const bucket = gcsBucket() as string;
  const clientEmail = gcsClientEmail() as string;
  const privateKey = gcsPrivateKey() as string;
  const location = process.env.GCS_LOCATION || "auto";
  const now = new Date();
  const { long, short } = amzDate(now);
  const credentialScope = `${short}/${location}/storage/goog4_request`;
  const credential = `${clientEmail}/${credentialScope}`;
  const host = "storage.googleapis.com";
  const canonicalUri = `/${encodeRfc3986(bucket)}/${encodeKeyPath(input.key)}`;
  const signedHeaders = "host;x-goog-meta-encrypted";
  const canonicalHeaders = `host:${host}\nx-goog-meta-encrypted:true\n`;
  const queryEntries: Array<[string, string]> = [
    ["X-Goog-Algorithm", "GOOG4-RSA-SHA256"],
    ["X-Goog-Credential", credential],
    ["X-Goog-Date", long],
    ["X-Goog-Expires", String(input.expiresInSeconds)],
    ["X-Goog-SignedHeaders", signedHeaders],
  ];
  const canonicalQuery = queryEntries
    .map(([k, v]) => `${encodeRfc3986(k)}=${encodeRfc3986(v)}`)
    .sort()
    .join("&");

  const canonicalRequest = [
    "PUT",
    canonicalUri,
    canonicalQuery,
    canonicalHeaders,
    signedHeaders,
    "UNSIGNED-PAYLOAD",
  ].join("\n");
  const stringToSign = [
    "GOOG4-RSA-SHA256",
    long,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join("\n");
  const signature = crypto.createSign("RSA-SHA256").update(stringToSign).sign(privateKey, "hex");

  const uploadUrl = `https://${host}${canonicalUri}?${canonicalQuery}&X-Goog-Signature=${signature}`;
  return {
    provider: "gcs",
    bucket,
    storageKey: input.key,
    uploadUrl,
    method: "PUT",
    headers: {
      "Content-Type": input.contentType,
      "x-goog-meta-encrypted": "true",
    },
    expiresAt: new Date(now.getTime() + input.expiresInSeconds * 1000).toISOString(),
    expiresInSeconds: input.expiresInSeconds,
    encryption: "AES256",
    documentType: input.documentType,
  };
}

function extensionFor(filename: string | undefined, contentType: string): string {
  const fromName = filename?.split(".").pop()?.toLowerCase();
  if (fromName && /^[a-z0-9]{2,5}$/.test(fromName)) return fromName;
  if (contentType === "application/pdf") return "pdf";
  if (contentType === "image/png") return "png";
  if (contentType === "image/webp") return "webp";
  if (contentType.includes("heic") || contentType.includes("heif")) return "heic";
  return "jpg";
}

export interface PresignBusinessUploadInput {
  userId: string;
  documentType: unknown;
  filename?: string;
  contentType?: string;
  sizeBytes?: number;
}

export function createBusinessUploadPresign(input: PresignBusinessUploadInput): PresignedUpload {
  const documentType = normalizeDocumentType(input.documentType);
  if (!documentType) {
    throw new ObjectStorageError(
      `Unsupported document type. Allowed: ${BUSINESS_DOCUMENT_TYPES.join(", ")}`,
      400,
      "INVALID_DOCUMENT_TYPE",
    );
  }

  const contentType = (input.contentType || "application/pdf").toLowerCase().trim();
  if (!ALLOWED_CONTENT_TYPES.has(contentType)) {
    throw new ObjectStorageError(
      "Unsupported content type. Upload a PDF or image.",
      400,
      "INVALID_CONTENT_TYPE",
    );
  }
  if (input.sizeBytes !== undefined && input.sizeBytes > MAX_UPLOAD_BYTES) {
    throw new ObjectStorageError(
      "File too large. Maximum upload size is 25MB.",
      413,
      "FILE_TOO_LARGE",
    );
  }

  const expiresInSeconds = Math.min(
    Math.max(Number(process.env.UPLOAD_PRESIGN_TTL_SECONDS || 900), 60),
    3600,
  );
  const extension = extensionFor(input.filename, contentType);
  const key = `business/${input.userId}/${documentType.toLowerCase()}/${crypto.randomUUID()}.${extension}`;

  const preferred = (process.env.STORAGE_PROVIDER || "").toLowerCase();
  if (preferred === "gcs" || (!preferred && !s3Configured() && gcsConfigured())) {
    if (!gcsConfigured()) {
      throw new ObjectStorageError(
        "Object storage is not configured",
        503,
        "STORAGE_NOT_CONFIGURED",
      );
    }
    return presignGcs({ key, contentType, expiresInSeconds, documentType });
  }
  if (preferred === "s3" || s3Configured()) {
    if (!s3Configured()) {
      throw new ObjectStorageError(
        "Object storage is not configured",
        503,
        "STORAGE_NOT_CONFIGURED",
      );
    }
    return presignS3({ key, contentType, expiresInSeconds, documentType });
  }
  if (gcsConfigured()) {
    return presignGcs({ key, contentType, expiresInSeconds, documentType });
  }

  throw new ObjectStorageError("Object storage is not configured", 503, "STORAGE_NOT_CONFIGURED");
}
