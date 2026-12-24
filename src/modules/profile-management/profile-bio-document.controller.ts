import { Request, Response } from "express";
import { prisma } from "../../config/index.js";
import type { PostBioDocumentInput } from "../../validator/profile-bio-document-validator.js";
import type { BioDocumentType } from "../../../generated/prisma/client.js";
import {
  hashDocNumber,
  hashDocumentText,
  last4DocNumber,
} from "../../helpers/document-identity.js";
import { ok, fail } from "../../helpers/response.js";
import { ensureUserProfile } from "../../helpers/ensure-user-profile.js";

export async function postBioDocument(req: Request, res: Response) {
  try {
    const userId = req.user?.id as string;
    if (!userId) {
      return fail(res, 401, "Unauthorized");
    }

    const body = req.body as PostBioDocumentInput;
    const numberHash = hashDocNumber(body.bio_document_number);

    await ensureUserProfile(userId);

    const existingDoc = await prisma.userProfile.findUnique({
      where: { bio_document_number_hash: numberHash },
      select: { userId: true },
    });

    if (existingDoc && existingDoc.userId !== userId) {
      return fail(
        res,
        409,
        "This document number has already been used to verify another account.",
      );
    }

    // Omitted optional fields keep their current value; explicit null clears it.
    const optional = <T>(value: T | null | undefined): T | null | undefined =>
      value === undefined ? undefined : (value ?? null);

    const updated = await prisma.userProfile.update({
      where: { userId },
      data: {
        bio_document_urls: body.bio_document_urls,
        bio_document_type: (body.bio_document_type as BioDocumentType | null | undefined) ?? null,
        bio_document_number_hash: numberHash,
        bio_document_number_last4: last4DocNumber(body.bio_document_number),
        bio_document_uploaded_at: new Date(),
        bio_document_full_name: optional(body.bio_document_full_name),
        bio_document_date_of_birth: optional(body.bio_document_date_of_birth),
        bio_document_sex: optional(body.bio_document_sex),
        bio_document_nationality: optional(body.bio_document_nationality),
        bio_document_issuer: optional(body.bio_document_issuer),
        bio_document_issue_date: optional(body.bio_document_issue_date),
        bio_document_expiry_date: optional(body.bio_document_expiry_date),
        bio_document_mrz_hash:
          body.bio_document_mrz === undefined
            ? undefined
            : body.bio_document_mrz === null
              ? null
              : hashDocumentText(body.bio_document_mrz),
        bio_document_address: optional(body.bio_document_address),
      },
    });

    await prisma.profileVerification.upsert({
      where: { userProfileId: updated.id },
      update: { validationStep: "DOCUMENT_VERIFICATION" },
      create: { userProfileId: updated.id, validationStep: "DOCUMENT_VERIFICATION" },
    });

    return ok(
      res,
      {
        bio_document_urls: updated.bio_document_urls,
        bio_document_type: updated.bio_document_type,
        bio_document_number_last4: updated.bio_document_number_last4,
        bio_document_uploaded_at: updated.bio_document_uploaded_at,
        bio_document_full_name: updated.bio_document_full_name,
        bio_document_date_of_birth: updated.bio_document_date_of_birth,
        bio_document_sex: updated.bio_document_sex,
        bio_document_nationality: updated.bio_document_nationality,
        bio_document_issuer: updated.bio_document_issuer,
        bio_document_issue_date: updated.bio_document_issue_date,
        bio_document_expiry_date: updated.bio_document_expiry_date,
        bio_document_mrz_provided: Boolean(updated.bio_document_mrz_hash),
        bio_document_address: updated.bio_document_address,
      },
      "Bio documents updated successfully.",
    );
  } catch (error) {
    if ((error as { code?: string } | null)?.code === "P2002") {
      return fail(
        res,
        409,
        "This document number has already been used to verify another account.",
      );
    }
    console.error("[postBioDocument]", error);
    return fail(res, 500, "Failed to update bio documents.");
  }
}
