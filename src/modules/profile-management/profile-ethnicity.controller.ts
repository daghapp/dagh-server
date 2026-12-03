import { Request, Response } from "express";
import { prisma } from "../../config/index.js";
import { ok, fail } from "../../helpers/response.js";
import { normalizeEthnicity } from "../../helpers/ethnicity.js";

export async function setUserEthnicity(req: Request, res: Response) {
  try {
    const userId = req.user?.id as string;
    if (!userId) {
      return fail(res, 401, "Unauthorized");
    }

    const { ethnicity: rawEthnicity } = req.body as { ethnicity?: string };

    if (rawEthnicity === undefined || rawEthnicity === null) {
      return fail(res, 400, "ethnicity is required");
    }

    const ethnicity = normalizeEthnicity(rawEthnicity);
    if (!ethnicity) {
      return fail(res, 400, "Invalid ethnicity");
    }

    const updated = await prisma.user.update({
      where: { id: userId },
      data: { ethnicity },
      select: { id: true, ethnicity: true },
    });

    return ok(res, updated, "Ethnicity updated successfully.");
  } catch (error) {
    console.error("[setUserEthnicity]", error);
    return fail(res, 500, "Failed to update ethnicity.");
  }
}
