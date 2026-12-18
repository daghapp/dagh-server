import { Request, Response } from "express";
import { ok, fail, paginated } from "../../helpers/response.js";
import * as svc from "./provider-reviews.service.js";

function param(value: string | string[]): string {
  return Array.isArray(value) ? value[0] : value;
}

export class ProviderReviewsController {
  async upsert(req: Request, res: Response) {
    const authorId = req.user?.id;
    if (!authorId) return fail(res, 401, "Unauthorized");

    const providerId = param(req.params.id);
    const { rating, body } = req.body ?? {};
    if (typeof rating !== "number") return fail(res, 400, "rating (1-5) is required");

    try {
      const row = await svc.upsertReview(providerId, authorId, { rating, body });
      return ok(res, row, "Review saved");
    } catch (e: any) {
      const message = e?.message ?? "Failed";
      return fail(res, message === "Provider not found" ? 404 : 400, message);
    }
  }

  async list(req: Request, res: Response) {
    const providerId = param(req.params.id);
    const limit = Math.min(50, Math.max(1, Number(req.query.limit ?? 20)));
    const page = Math.max(1, Number(req.query.page ?? 1));

    const { rows, total } = await svc.listReviews(providerId, limit, (page - 1) * limit);
    return paginated(res, rows, total, page, limit, "Provider reviews");
  }

  async remove(req: Request, res: Response) {
    const authorId = req.user?.id;
    if (!authorId) return fail(res, 401, "Unauthorized");

    const removed = await svc.deleteReview(param(req.params.id), authorId);
    if (!removed) return fail(res, 404, "Review not found");
    return ok(res, { deleted: true }, "Review deleted");
  }
}
