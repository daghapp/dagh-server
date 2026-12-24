import { z } from "zod";
import { extractedDocumentFields } from "./id-document-metadata.js";

export const submitIdentityIdSchema = z.object({
  type: z.string().trim().min(1).max(100),
  number: z.string().trim().min(1).max(100),
  frontUrl: z.string().trim().min(1).max(2048),
  backUrl: z.string().trim().min(1).max(2048).nullish(),
  ...extractedDocumentFields,
});

export type SubmitIdentityIdBody = z.infer<typeof submitIdentityIdSchema>;
