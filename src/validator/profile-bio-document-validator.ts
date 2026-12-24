import { z } from "zod";
import { BioDocumentType } from "../../generated/prisma/client.js";
import {
  documentAddress,
  documentDateOfBirth,
  documentExpiryDate,
  documentFullName,
  documentIssueDate,
  documentIssuer,
  documentMrz,
  documentNationality,
  documentSex,
} from "./id-document-metadata.js";

export const bioDocumentTypeEnum = z.nativeEnum(BioDocumentType);

export const postBioDocumentSchema = z.object({
  // Stored in prisma as `bio_document_urls`
  bio_document_urls: z
    .array(z.string().url({ message: "Each bio document URL must be a valid URL" }))
    .min(1, { message: "bio_document_urls must contain at least 1 url" }),

  // Stored in prisma as `bio_document_type`
  bio_document_type: bioDocumentTypeEnum.optional().nullable(),

  // ID document number (Ghana Card number, passport number, etc.). Hashed
  // before storage; only the hash and last four are kept.
  bio_document_number: z
    .string()
    .trim()
    .min(1, { message: "bio_document_number is required" })
    .max(50, { message: "bio_document_number must be 50 characters or less" }),

  // Extracted card/passport metadata (client-side OCR output).
  bio_document_full_name: documentFullName,
  bio_document_date_of_birth: documentDateOfBirth,
  bio_document_sex: documentSex,
  bio_document_nationality: documentNationality,
  bio_document_issuer: documentIssuer,
  bio_document_issue_date: documentIssueDate,
  bio_document_expiry_date: documentExpiryDate,
  bio_document_mrz: documentMrz,
  bio_document_address: documentAddress,

  // Optional OCR/biometric signals supplied by the client/provider. Scores
  // may arrive as 0..1 or 0..100; they are normalized before storage.
  bio_document_ocr_confidence: z.number().min(0).max(100).nullish(),
  bio_document_face_match_score: z.number().min(0).max(100).nullish(),
  bio_document_liveness_status: z
    .enum(["PASSED", "FAILED", "PENDING_REVIEW", "UNAVAILABLE"])
    .nullish(),
  bio_document_liveness_score: z.number().min(0).max(100).nullish(),
});

export type PostBioDocumentInput = z.infer<typeof postBioDocumentSchema>;
