import { z } from "zod";

// Extracted document fields are supplied by the client (no server-side OCR is
// wired). These shared field schemas keep the same limits and validation across
// the profile KYC, identity pipeline and card vault endpoints.

const optionalText = (max: number) => z.string().trim().min(1).max(max).nullish();

/** Coerce an ISO date string / Date while preserving null/undefined and rejecting invalid dates. */
export const optionalDocumentDate = z.preprocess(
  (value) => {
    if (value === null || value === undefined) return value;
    if (value === "") return undefined;
    if (value instanceof Date) return value;
    if (typeof value === "string" || typeof value === "number") return new Date(value);
    return value;
  },
  z.date({ error: "Invalid date" }).nullish(),
);

export const documentFullName = optionalText(200);
export const documentDateOfBirth = optionalDocumentDate;
export const documentSex = optionalText(50);
export const documentNationality = optionalText(100);
export const documentIssuer = optionalText(255);
export const documentIssueDate = optionalDocumentDate;
export const documentExpiryDate = optionalDocumentDate;
export const documentMrz = optionalText(2000);
export const documentAddress = optionalText(500);

/** camelCase extracted fields accepted by the identity pipeline and card vault. */
export const extractedDocumentFields = {
  fullName: documentFullName,
  dateOfBirth: documentDateOfBirth,
  sex: documentSex,
  nationality: documentNationality,
  issuer: documentIssuer,
  issueDate: documentIssueDate,
  expiryDate: documentExpiryDate,
  mrz: documentMrz,
  address: documentAddress,
};
