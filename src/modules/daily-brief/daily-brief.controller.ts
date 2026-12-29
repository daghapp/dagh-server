import { Request, Response } from "express";
import { ok, fail } from "../../helpers/response.js";
import { CANONICAL_PUBLIC_ORIGIN } from "../../config/public-url.js";
import * as svc from "./daily-brief.service.js";
import { curatedItemsFromBrief } from "./curated-content.js";

const PUBLIC_BASE = (process.env.API_URL || CANONICAL_PUBLIC_ORIGIN).replace(/\/$/, "");
const APP_SCHEME = (process.env.APP_DEEP_LINK_SCHEME?.trim() || "diasporansync").trim();

function briefDateString(value: unknown): string {
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isNaN(date.getTime()) ? "" : date.toISOString().slice(0, 10);
}

function shareFields(date: unknown) {
  const dateStr = briefDateString(date);
  return dateStr
    ? {
        shareUrl: `${PUBLIC_BASE}/share/brief/${dateStr}`,
        shareDeepLink: `${APP_SCHEME}://share/brief/${dateStr}`,
      }
    : {};
}

function withItems<
  T extends {
    sourceIds: string[];
    summary: string;
    items?: unknown;
    date?: unknown;
    candidates?: unknown;
  },
>(row: T) {
  const { candidates: _candidates, ...rest } = row;
  const items = curatedItemsFromBrief(row.sourceIds, row.summary, row.items);
  const isLegacyEmptyBrief =
    items.length > 0 && /^no new content today\.?$/i.test(row.summary.trim());
  const summary = isLegacyEmptyBrief
    ? `Today's guide:\n${items.map((item) => `- ${item.title}`).join("\n")}`
    : row.summary;
  return { ...rest, summary, items, ...shareFields(row.date) };
}

type SnapshotLike = {
  summary: string;
  items: unknown;
  seenAt: Date | null;
  generatedAt: Date;
};

function presentPersonalized<
  T extends {
    sourceIds: string[];
    summary: string;
    items?: unknown;
    date?: unknown;
    candidates?: unknown;
  },
>(row: T, snapshot: SnapshotLike) {
  const { candidates: _candidates, ...rest } = row;
  return {
    ...rest,
    summary: snapshot.summary,
    items: Array.isArray(snapshot.items) ? snapshot.items : [],
    personalized: true,
    seen: snapshot.seenAt !== null,
    seenAt: snapshot.seenAt,
    generatedAt: snapshot.generatedAt,
    ...shareFields(row.date),
  };
}

/**
 * Serve each signed-in member their own materialized brief snapshot. Anonymous
 * readers keep the shared brief, and any failure falls back to the shared
 * response so public reads never break.
 */
async function personalize<
  T extends {
    id: string;
    title: string;
    sourceIds: string[];
    summary: string;
    items?: unknown;
    date?: unknown;
    candidates?: unknown;
    updatedAt?: Date;
  },
>(row: T, req: Request) {
  if (!req.user) return withItems(row);
  try {
    const snapshot = await svc.getOrCreateUserBrief(req.user.id, row);
    return presentPersonalized(row, snapshot);
  } catch (error) {
    console.error("[daily-brief] in-app personalization failed:", error);
    const base = withItems(row);
    if (base.items.length === 0) return base;
    try {
      const { items, personalized } = await svc.personalizeBriefItems(req.user.id, base.items);
      return { ...base, items, personalized };
    } catch {
      return base;
    }
  }
}

export class DailyBriefController {
  async latest(req: Request, res: Response) {
    const row = await svc.getLatest();
    if (!row) return fail(res, 404, "No brief");
    return ok(res, await personalize(row, req));
  }
  async byDate(req: Request, res: Response) {
    const row = await svc.getByDate(req.params.date as string);
    if (!row) return fail(res, 404, "Not found");
    return ok(res, await personalize(row, req));
  }
  async list(req: Request, res: Response) {
    const limit = Number(req.query.limit ?? 20);
    const offset = Number(req.query.offset ?? 0);
    const { rows, total } = await svc.listBriefs(limit, offset);
    return ok(res, {
      rows: await Promise.all(rows.map((row) => personalize(row, req))),
      total,
    });
  }
  /**
   * Catch-up endpoint for clients returning online: returns every published
   * brief the member has not marked seen yet, newest first, with `unseenCount`.
   */
  async pending(req: Request, res: Response) {
    try {
      const result = await svc.getPendingBrief(req.user!.id);
      if (!result) return fail(res, 404, "User not found");
      return ok(res, {
        briefs: result.briefs.map(({ brief, snapshot }) => presentPersonalized(brief, snapshot)),
        unseenCount: result.unseenCount,
        lastSeenAt: result.lastSeenAt,
      });
    } catch (error) {
      console.error("[daily-brief] pending error:", error);
      return fail(res, 500, "Failed to load pending briefs");
    }
  }
  async markSeen(req: Request, res: Response) {
    try {
      const snapshot = await svc.markUserBriefSeen(req.user!.id, req.params.id as string);
      if (!snapshot) return fail(res, 404, "Brief not found");
      return ok(
        res,
        { briefId: snapshot.briefId, seenAt: snapshot.seenAt },
        "Brief marked as seen",
      );
    } catch (error) {
      console.error("[daily-brief] markSeen error:", error);
      return fail(res, 500, "Failed to mark brief as seen");
    }
  }
  async generate(req: Request, res: Response) {
    const date = req.body?.date;
    const row = await svc.runDailyBrief(date ? new Date(date) : undefined);
    return ok(res, withItems(row));
  }
  async publish(req: Request, res: Response) {
    try {
      const row = await svc.publishBrief(req.params.id as string);
      return ok(res, withItems(row), "Brief published");
    } catch (e) {
      return fail(res, 400, (e as Error)?.message ?? "Failed");
    }
  }
  /** Record a member's engagement with one brief card (view/open/save/dismiss). */
  async recordInteraction(req: Request, res: Response) {
    try {
      const itemId = typeof req.body?.itemId === "string" ? req.body.itemId : "";
      const action = req.body?.action;
      if (!itemId) return fail(res, 400, "itemId is required");
      if (!svc.isBriefInteractionAction(action)) {
        return fail(res, 400, `action must be one of ${svc.BRIEF_INTERACTION_ACTIONS.join(", ")}`);
      }
      const row = await svc.recordBriefInteraction(
        req.user!.id,
        req.params.id as string,
        itemId,
        action,
      );
      if (!row) return fail(res, 404, "Brief item not found");
      return ok(res, row, "Interaction recorded");
    } catch (error) {
      console.error("[daily-brief] recordInteraction error:", error);
      return fail(res, 500, "Failed to record interaction");
    }
  }
}
