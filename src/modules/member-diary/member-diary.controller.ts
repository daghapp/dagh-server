import { Request, Response } from "express";
import { ok, created, fail } from "../../helpers/response.js";
import { parseMediaFields } from "../../helpers/media-fields.js";
import * as svc from "./member-diary.service.js";

function errorStatus(message: string): number {
  if (message === "NOT_FOUND") return 404;
  if (message === "FORBIDDEN") return 403;
  return 400;
}

export class MemberDiaryController {
  async list(req: Request, res: Response) {
    const userId = req.user?.id;
    if (!userId) return fail(res, 401, "Unauthorized");
    try {
      const data = await svc.listDiaryEntries(userId, {
        limit: Number(req.query.limit ?? 20),
        offset: Number(req.query.offset ?? 0),
        from: req.query.from as string | undefined,
        to: req.query.to as string | undefined,
        mood: req.query.mood as string | undefined,
        visibility: req.query.visibility as string | undefined,
        tag: req.query.tag as string | undefined,
        q: req.query.q as string | undefined,
      });
      return ok(res, { ...data, entries: data.rows });
    } catch (e: any) {
      return fail(res, errorStatus(e?.message ?? ""), e?.message ?? "Failed");
    }
  }

  async references(req: Request, res: Response) {
    try {
      const data = await svc.listDiaryReferences({
        limit: Number(req.query.limit ?? 20),
        offset: Number(req.query.offset ?? 0),
        topic: req.query.topic as string | undefined,
        q: req.query.q as string | undefined,
      });
      return ok(res, data.rows);
    } catch (e: any) {
      return fail(res, 400, e?.message ?? "Failed");
    }
  }

  async get(req: Request, res: Response) {
    const userId = req.user?.id;
    if (!userId) return fail(res, 401, "Unauthorized");
    try {
      const row = await svc.getDiaryEntry(req.params.id as string, userId);
      if (!row) return fail(res, 404, "Not found");
      return ok(res, row);
    } catch (e: any) {
      if (e?.message === "NOT_FOUND") return fail(res, 404, "Not found");
      return fail(res, 400, e?.message ?? "Failed");
    }
  }

  async create(req: Request, res: Response) {
    const userId = req.user?.id;
    if (!userId) return fail(res, 401, "Unauthorized");
    try {
      const media = parseMediaFields(req.body ?? {});
      const row = await svc.createDiaryEntry(userId, { ...(req.body ?? {}), ...media });
      return created(res, row);
    } catch (e: any) {
      if (e?.moderationBlock)
        return res.status(e.statusCode ?? 422).json({ success: false, error: e.moderationBlock });
      return fail(res, 400, e?.message ?? "Failed");
    }
  }

  async update(req: Request, res: Response) {
    const userId = req.user?.id;
    if (!userId) return fail(res, 401, "Unauthorized");
    try {
      const media = parseMediaFields(req.body ?? {});
      const row = await svc.updateDiaryEntry(req.params.id as string, userId, {
        ...(req.body ?? {}),
        ...media,
      });
      return ok(res, row);
    } catch (e: any) {
      if (e?.moderationBlock)
        return res.status(e.statusCode ?? 422).json({ success: false, error: e.moderationBlock });
      return fail(res, errorStatus(e?.message ?? ""), e?.message ?? "Failed");
    }
  }

  async remove(req: Request, res: Response) {
    const userId = req.user?.id;
    if (!userId) return fail(res, 401, "Unauthorized");
    try {
      const row = await svc.deleteDiaryEntry(req.params.id as string, userId);
      return ok(res, row, "Diary entry deleted");
    } catch (e: any) {
      return fail(res, errorStatus(e?.message ?? ""), e?.message ?? "Failed");
    }
  }
}
