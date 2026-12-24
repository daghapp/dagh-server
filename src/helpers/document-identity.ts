// ─────────────────────────────────────────
// Identification-document identity helpers
// ─────────────────────────────────────────
// One place defines how document numbers are normalized, hashed and
// fingerprinted. Every verification flow must use these so the same physical
// card produces the same hash in Profile KYC, IdentityVerification and the
// reusable VerificationCard vault.
//
// Document numbers are never stored in the clear. Extracted MRZ lines also
// repeat the document number, so they are hashed with the same one-way helper
// instead of being persisted as plaintext metadata.

import crypto from "node:crypto";

/** Trim, collapse internal whitespace and upper-case a free-text component. */
export function canonicalDocumentText(value: string | null | undefined): string {
  return (value ?? "").trim().replace(/\s+/g, " ").toUpperCase();
}

/** Document numbers differ only by separators and spacing in practice. */
export function normalizeDocNumber(value: string): string {
  return value
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");
}

export function hashDocNumber(value: string): string {
  return crypto.createHash("sha256").update(normalizeDocNumber(value)).digest("hex");
}

/** Last four normalized characters, safe to display to the owner/support. */
export function last4DocNumber(value: string): string | null {
  const normalized = normalizeDocNumber(value);
  return normalized ? normalized.slice(-4) : null;
}

/** Hash a full MRZ or other extracted text that must not be stored verbatim. */
export function hashDocumentText(value: string): string {
  return crypto.createHash("sha256").update(canonicalDocumentText(value)).digest("hex");
}

export interface DocFingerprintInput {
  issuer?: string | null;
  country?: string | null;
  docType: string;
  docNumber: string;
  expiryDate?: Date | null;
}

/**
 * SHA-256 over canonical issuer + country + type + normalized number + expiry.
 * Expiry is part of the identity on purpose: a renewed document is a different
 * card, and treating it as the same one would keep a stale expiry on record.
 */
export function computeDocFingerprint(input: DocFingerprintInput): string {
  const expiry = input.expiryDate ? input.expiryDate.toISOString().slice(0, 10) : "";
  const canonicalInput = [
    canonicalDocumentText(input.issuer),
    canonicalDocumentText(input.country),
    canonicalDocumentText(input.docType),
    normalizeDocNumber(input.docNumber),
    expiry,
  ].join("|");
  return crypto.createHash("sha256").update(canonicalInput).digest("hex");
}
