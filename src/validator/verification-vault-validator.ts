import { z } from "zod";
import {
  CARD_CONTEXTS,
  REVIEW_DECISIONS,
} from "../modules/verification-vault/verification-vault.service.js";
import { extractedDocumentFields } from "./id-document-metadata.js";

const optionalText = z.string().trim().min(1).max(255).nullish();

export const submitCardSchema = z.object({
  docType: z.string().trim().min(1).max(100),
  country: optionalText,
  docNumber: z.string().trim().min(1).max(100),
  storageKeyFront: z.string().trim().min(1).max(1024),
  storageKeyBack: z.string().trim().min(1).max(1024).nullish(),
  selfieStorageKey: z.string().trim().min(1).max(1024).nullish(),
  gender: z.string().trim().min(1).max(50).optional(),
  confirmGender: z.boolean().optional(),
  context: z.enum(CARD_CONTEXTS).optional(),
  ...extractedDocumentFields,
});

export const linkCardSchema = z.object({
  context: z.enum(CARD_CONTEXTS),
});

export const confirmGenderSchema = z.object({
  gender: z.string().trim().min(1).max(50),
});

export const decideCardSchema = z.object({
  decision: z.enum(REVIEW_DECISIONS),
  reasonCode: z.string().trim().min(1).max(100).nullish(),
  notes: z.string().trim().max(2000).nullish(),
});

export type SubmitCardBody = z.infer<typeof submitCardSchema>;
export type DecideCardBody = z.infer<typeof decideCardSchema>;
