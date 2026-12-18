import { Request, Response } from "express";
import { ok, fail, paginated } from "../../helpers/response.js";
import * as svc from "./events.service.js";

function param(value: string | string[]): string {
  return Array.isArray(value) ? value[0] : value;
}

export class EventsController {
  // ── Member ────────────────────────────────────────────────────────────────

  async list(req: Request, res: Response) {
    const limit = Math.min(50, Math.max(1, Number(req.query.limit ?? 20)));
    const page = Math.max(1, Number(req.query.page ?? 1));
    const upcomingOnly = req.query.upcoming === "true";

    const { rows, total } = await svc.listPublicEvents(limit, (page - 1) * limit, upcomingOnly);
    return paginated(res, rows, total, page, limit, "Events");
  }

  async get(req: Request, res: Response) {
    const event = await svc.getPublicEvent(param(req.params.id), req.user?.id);
    if (!event) return fail(res, 404, "Event not found");
    return ok(res, event);
  }

  async register(req: Request, res: Response) {
    const userId = req.user?.id;
    if (!userId) return fail(res, 401, "Unauthorized");
    const { paymentRef } = req.body ?? {};
    try {
      const result = await svc.registerForEvent(param(req.params.id), userId, paymentRef);
      return ok(res, result, "Registered");
    } catch (e: any) {
      const message = e?.message ?? "Failed";
      const status = message === "Event not found" ? 404 : message === "Event is full" ? 409 : 400;
      return fail(res, status, message);
    }
  }

  // ── Admin ─────────────────────────────────────────────────────────────────

  async adminList(req: Request, res: Response) {
    const limit = Math.min(100, Math.max(1, Number(req.query.limit ?? 50)));
    const page = Math.max(1, Number(req.query.page ?? 1));
    const { rows, total } = await svc.adminListEvents(limit, (page - 1) * limit);
    return paginated(res, rows, total, page, limit, "Events (admin)");
  }

  async adminGet(req: Request, res: Response) {
    const event = await svc.adminGetEvent(param(req.params.id));
    if (!event) return fail(res, 404, "Event not found");
    return ok(res, event);
  }

  async adminCreate(req: Request, res: Response) {
    const adminId = req.user?.id;
    if (!adminId) return fail(res, 401, "Unauthorized");
    try {
      const row = await svc.adminCreateEvent(adminId, req.body ?? {});
      return ok(res, row, "Event created");
    } catch (e: any) {
      return fail(res, 400, e?.message ?? "Failed");
    }
  }

  async adminUpdate(req: Request, res: Response) {
    try {
      const row = await svc.adminUpdateEvent(param(req.params.id), req.body ?? {});
      return ok(res, row, "Event updated");
    } catch (e: any) {
      return fail(res, e?.message === "Event not found" ? 404 : 400, e?.message ?? "Failed");
    }
  }

  async adminPublish(req: Request, res: Response) {
    const { isPublished } = req.body ?? {};
    if (typeof isPublished !== "boolean") return fail(res, 400, "isPublished boolean required");
    try {
      const row = await svc.adminSetPublished(param(req.params.id), isPublished);
      return ok(res, row, isPublished ? "Event published" : "Event unpublished");
    } catch (e: any) {
      return fail(res, e?.message === "Event not found" ? 404 : 400, e?.message ?? "Failed");
    }
  }
}
