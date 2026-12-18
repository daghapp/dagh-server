import { Request, Response } from "express";
import { ok, fail, paginated } from "../../helpers/response.js";
import * as svc from "./guides.service.js";

function param(value: string | string[]): string {
  return Array.isArray(value) ? value[0] : value;
}

export class GuidesController {
  async list(req: Request, res: Response) {
    const limit = Math.min(50, Math.max(1, Number(req.query.limit ?? 20)));
    const page = Math.max(1, Number(req.query.page ?? 1));
    const { rows, total } = await svc.listGuides(
      req.query.category as string | undefined,
      limit,
      (page - 1) * limit,
    );
    return paginated(res, rows, total, page, limit, "Guides");
  }

  async get(req: Request, res: Response) {
    const guide = await svc.getGuide(param(req.params.id));
    if (!guide) return fail(res, 404, "Guide not found");
    return ok(res, guide);
  }

  async adminList(req: Request, res: Response) {
    const limit = Math.min(100, Math.max(1, Number(req.query.limit ?? 50)));
    const page = Math.max(1, Number(req.query.page ?? 1));
    const { rows, total } = await svc.adminListGuides(limit, (page - 1) * limit);
    return paginated(res, rows, total, page, limit, "Guides (admin)");
  }

  async adminCreate(req: Request, res: Response) {
    const adminId = req.user?.id;
    if (!adminId) return fail(res, 401, "Unauthorized");
    try {
      const row = await svc.adminCreateGuide(adminId, req.body ?? {});
      return ok(res, row, "Guide created");
    } catch (e: any) {
      return fail(res, 400, e?.message ?? "Failed");
    }
  }

  async adminUpdate(req: Request, res: Response) {
    try {
      const row = await svc.adminUpdateGuide(param(req.params.id), req.body ?? {});
      return ok(res, row, "Guide updated");
    } catch (e: any) {
      return fail(res, e?.message === "Guide not found" ? 404 : 400, e?.message ?? "Failed");
    }
  }

  async adminDelete(req: Request, res: Response) {
    try {
      await svc.adminDeleteGuide(param(req.params.id));
      return ok(res, { deleted: true }, "Guide deleted");
    } catch (e: any) {
      return fail(res, e?.message === "Guide not found" ? 404 : 400, e?.message ?? "Failed");
    }
  }
}
