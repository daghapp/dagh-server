import { Request, Response } from "express";
import { ok, created, fail } from "../../helpers/response.js";
import * as svc from "./content-moderation.service.js";
import { parseMediaFields } from "../../helpers/media-fields.js";

export class ContentModerationController {
  async create(req: Request, res: Response) {
    const userId = req.user?.id;
    if (!userId) return fail(res, 401, "Unauthorized");
    const { kind, title, body } = req.body ?? {};
    if (!body) return fail(res, 400, "body required");
    try {
      const media = parseMediaFields(req.body ?? {});
      const row = (await svc.createPost(userId, { kind, title, body, ...media })) as any;
      // Handoff: return saved item with status; include moderation when blocked/reviewed.
      const moderation =
        row.status === "REJECTED" || row.status === "FLAGGED"
          ? {
              reason: (row.aiLabels ?? []).includes("spam")
                ? "SPAM"
                : (row.aiLabels ?? []).some((l: string) => /misinfo|inaccurate/i.test(l))
                  ? "MISINFORMATION"
                  : "OTHER",
              message: row.rejectionReason ?? undefined,
            }
          : undefined;
      return res
        .status(201)
        .json({ success: true, data: moderation ? { ...row, moderation } : row });
    } catch (e: any) {
      if (e?.moderationBlock) {
        return res.status(e.statusCode ?? 422).json({ success: false, error: e.moderationBlock });
      }
      const msg = e?.message ?? "Failed";
      return fail(res, 400, msg);
    }
  }

  async get(req: Request, res: Response) {
    const row = await svc.getPost(req.params.id as string, req.user?.id);
    if (!row) return fail(res, 404, "Not found");
    return ok(res, row);
  }

  async deletePost(req: Request, res: Response) {
    const userId = req.user?.id;
    if (!userId) return fail(res, 401, "Unauthorized");
    try {
      const row = await svc.deletePost(
        req.params.id as string,
        userId,
        req.user?.accountType === "ADMIN",
      );
      return ok(res, row);
    } catch (e: any) {
      if (e?.message === "Post not found") return fail(res, 404, e.message);
      if (e?.message === "Not allowed") return fail(res, 403, e.message);
      return fail(res, 400, e?.message ?? "Failed");
    }
  }

  async listApproved(req: Request, res: Response) {
    const limit = Number(req.query.limit ?? 50);
    const offset = Number(req.query.offset ?? 0);
    const data = await svc.listApproved(limit, offset, req.user?.id);
    return ok(res, data);
  }

  async appeal(req: Request, res: Response) {
    const userId = req.user?.id;
    if (!userId) return fail(res, 401, "Unauthorized");
    const { reason } = req.body ?? {};
    if (!reason) return fail(res, 400, "reason required");
    try {
      const row = await svc.createAppeal(req.params.id as string, userId, reason);
      return ok(res, row);
    } catch (e: any) {
      return fail(res, 400, e?.message ?? "Failed");
    }
  }

  async adminQueue(req: Request, res: Response) {
    const status = (req.query.status as string) ?? "FLAGGED";
    const limit = Number(req.query.limit ?? 50);
    const offset = Number(req.query.offset ?? 0);
    const data = await svc.listQueue(status, limit, offset);
    return ok(res, data);
  }

  async adminLegalContextQueue(req: Request, res: Response) {
    const limit = Number(req.query.limit ?? 50);
    const offset = Number(req.query.offset ?? 0);
    const reviewOnly = req.query.reviewOnly === "true";
    const data = await svc.listLegalContextQueue(limit, offset, reviewOnly);
    return ok(res, data);
  }

  async adminDecide(req: Request, res: Response) {
    const adminId = req.user?.id;
    if (!adminId) return fail(res, 401, "Unauthorized");
    const { approve, reason } = req.body ?? {};
    if (typeof approve !== "boolean") return fail(res, 400, "approve boolean required");
    try {
      const row = await svc.decidePost(req.params.id as string, adminId, approve, reason);
      return ok(res, row);
    } catch (e: any) {
      return fail(res, 400, e?.message ?? "Failed");
    }
  }

  async listPostComments(req: Request, res: Response) {
    const limit = Number(req.query.limit ?? 50);
    const offset = Number(req.query.offset ?? 0);
    try {
      const data = await svc.listPostComments(req.params.id as string, limit, offset, req.user?.id);
      return ok(res, data);
    } catch (e: any) {
      return fail(res, 404, e?.message ?? "Failed");
    }
  }

  async createPostComment(req: Request, res: Response) {
    const userId = req.user?.id;
    if (!userId) return fail(res, 401, "Unauthorized");
    const { body, parentId } = req.body ?? {};
    if (typeof body !== "string" || !body.trim()) return fail(res, 400, "body required");
    try {
      const row = await svc.createPostComment(userId, req.params.id as string, body, parentId);
      return created(res, row);
    } catch (e: any) {
      if (e?.moderationBlock)
        return res.status(e.statusCode ?? 422).json({ success: false, error: e.moderationBlock });
      return fail(res, 400, e?.message ?? "Failed");
    }
  }

  async updatePostComment(req: Request, res: Response) {
    const userId = req.user?.id;
    if (!userId) return fail(res, 401, "Unauthorized");
    const { body } = req.body ?? {};
    if (typeof body !== "string" || !body.trim()) return fail(res, 400, "body required");
    try {
      const row = await svc.updatePostComment(
        req.params.id as string,
        userId,
        req.user?.accountType === "ADMIN",
        body,
      );
      return ok(res, row);
    } catch (e: any) {
      return fail(res, 400, e?.message ?? "Failed");
    }
  }

  async deletePostComment(req: Request, res: Response) {
    const userId = req.user?.id;
    if (!userId) return fail(res, 401, "Unauthorized");
    try {
      const row = await svc.deletePostComment(
        req.params.id as string,
        userId,
        req.user?.accountType === "ADMIN",
      );
      return ok(res, row);
    } catch (e: any) {
      return fail(res, 400, e?.message ?? "Failed");
    }
  }

  async listReactions(req: Request, res: Response) {
    try {
      const summary = await svc.getPostReactions(req.params.id as string, req.user?.id);
      return ok(res, summary);
    } catch (e: any) {
      return fail(res, 404, e?.message ?? "Failed");
    }
  }

  async react(req: Request, res: Response) {
    const userId = req.user?.id;
    if (!userId) return fail(res, 401, "Unauthorized");
    const body = req.body ?? {};
    const reaction = body.reaction ?? body.type ?? body.emoji ?? body.emojiReaction ?? "LIKE";
    try {
      const data = await svc.setPostReaction(userId, req.params.id as string, reaction);
      return ok(res, data, "Reaction saved");
    } catch (e: any) {
      if (e?.message === "Post not found") return fail(res, 404, e.message);
      if (e?.message === "Post is not published") return fail(res, 409, e.message);
      return fail(res, 400, e?.message ?? "Failed");
    }
  }

  async unreact(req: Request, res: Response) {
    const userId = req.user?.id;
    if (!userId) return fail(res, 401, "Unauthorized");
    try {
      const data = await svc.removePostReaction(userId, req.params.id as string);
      return ok(res, data, "Reaction removed");
    } catch (e: any) {
      if (e?.message === "Post not found") return fail(res, 404, e.message);
      if (e?.message === "Post is not published") return fail(res, 409, e.message);
      return fail(res, 400, e?.message ?? "Failed");
    }
  }

  async like(req: Request, res: Response) {
    const userId = req.user?.id;
    if (!userId) return fail(res, 401, "Unauthorized");
    try {
      const data = await svc.togglePostLike(userId, req.params.id as string);
      return ok(res, data, "Like toggled");
    } catch (e: any) {
      if (e?.message === "Post not found") return fail(res, 404, e.message);
      if (e?.message === "Post is not published") return fail(res, 409, e.message);
      return fail(res, 400, e?.message ?? "Failed");
    }
  }

  async adminDecideAppeal(req: Request, res: Response) {
    const adminId = req.user?.id;
    if (!adminId) return fail(res, 401, "Unauthorized");
    const { approve, note } = req.body ?? {};
    if (typeof approve !== "boolean") return fail(res, 400, "approve boolean required");
    try {
      const row = await svc.decideAppeal(req.params.appealId as string, adminId, approve, note);
      return ok(res, row);
    } catch (e: any) {
      return fail(res, 400, e?.message ?? "Failed");
    }
  }
}
