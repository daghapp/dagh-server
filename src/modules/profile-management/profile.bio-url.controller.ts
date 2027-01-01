import { Request, Response } from "express";
import { prisma } from "../../config/index.js";
import { ok, fail } from "../../helpers/response.js";
import { ensureUserProfile } from "../../helpers/ensure-user-profile.js";
import { normalizeConfidence, normalizeLivenessStatus } from "../../helpers/verification-packet.js";

export async function postBioProfileUrl(req: Request, res: Response) {
  try {
    const userId = req.user?.id as string;
    if (!userId) {
      return fail(res, 401, "Unauthorized");
    }

    const bio_profile_url = req.body?.bio_profile_url as string | undefined;
    if (!bio_profile_url || typeof bio_profile_url !== "string") {
      return fail(res, 400, "bio_profile_url is required");
    }

    await ensureUserProfile(userId);

    const updated = await prisma.userProfile.update({
      where: { userId },
      data: {
        bio_profile_image_url: bio_profile_url,
        bio_profile_image_uploaded_at: new Date(),
      },
    });

    // Keep feed/avatar cache-bust in sync when bio profile image changes.
    const existingUser = await prisma.user.findUnique({
      where: { id: userId },
      select: { avatarKey: true },
    });
    await prisma.user.update({
      where: { id: userId },
      data: {
        avatarUpdatedAt: new Date(),
        ...(existingUser?.avatarKey
          ? {}
          : { avatarKey: updated.bio_profile_image_url ?? undefined }),
      },
    });

    const faceMatchScore = normalizeConfidence(
      req.body?.face_match_score ?? req.body?.faceMatchScore,
    );
    const livenessScore = normalizeConfidence(req.body?.liveness_score ?? req.body?.livenessScore);
    const livenessStatus = normalizeLivenessStatus(
      req.body?.liveness_status ?? req.body?.livenessStatus,
    );
    const signalData = {
      ...(faceMatchScore !== null ? { faceMatchScore } : {}),
      ...(livenessScore !== null ? { livenessScore } : {}),
      ...(livenessStatus !== null ? { livenessStatus } : {}),
    };

    await prisma.profileVerification.upsert({
      where: { userProfileId: updated.id },
      update: { validationStep: "PROFILE_IMAGE_VERIFICATION", ...signalData },
      create: {
        userProfileId: updated.id,
        validationStep: "PROFILE_IMAGE_VERIFICATION",
        ...signalData,
      },
    });

    return ok(
      res,
      {
        bio_profile_image_url: updated.bio_profile_image_url,
        bio_profile_image_uploaded_at: updated.bio_profile_image_uploaded_at,
        faceMatchScore,
        livenessStatus,
        livenessScore,
      },
      "Bio profile URL updated successfully.",
    );
  } catch (error) {
    console.error("[postBioProfileUrl]", error);
    return fail(res, 500, "Failed to update bio profile URL.");
  }
}
