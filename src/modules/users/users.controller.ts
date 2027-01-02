import { Request, Response } from "express";
import { ok, fail } from "../../helpers/response.js";
import {
  getAuthorSummary,
  getAuthorMetrics,
  recordAvatarLoadError,
} from "../../services/author-summary.service.js";
import { prisma } from "../../config/index.js";

export class UsersController {
  /**
   * GET /users/:userId/summary
   * Lightweight author/profile summary for the feed bottom sheet.
   */
  async summary(req: Request, res: Response) {
    const userId = req.params.userId as string;
    if (!userId) return fail(res, 400, "userId is required");

    try {
      const [author, mutuals] = await Promise.all([
        getAuthorSummary(req.user?.id, userId),
        countMutualConnections(req.user?.id, userId),
      ]);
      if (!author) return fail(res, 404, "User not found");

      // Do not expose private fields. Author summary is already sanitized.
      const user = (await prisma.user.findUnique({
        where: { id: userId },
        select: {
          accountRole: true,
          region: true,
          datingProfile: { select: { about: true, headline: true } } as any,
          businessProfile: {
            select: { businessName: true, description: true, city: true, country: true },
          } as any,
        } as any,
      })) as any;
      const location =
        [user?.businessProfile?.city, user?.businessProfile?.country].filter(Boolean).join(", ") ||
        user?.region ||
        null;
      const bio = (user?.datingProfile?.about ?? user?.businessProfile?.description ?? null) as
        string | null;
      const highlights: string[] = [];
      if (author.headline) highlights.push(author.headline);
      if (
        user?.businessProfile?.businessName &&
        user.businessProfile.businessName !== author.headline
      ) {
        highlights.push(String(user.businessProfile.businessName));
      }
      return ok(res, {
        ...author,
        bio,
        communityRole: user?.accountRole ?? null,
        location: location || null,
        mutualConnections: mutuals,
        highlights,
      });
    } catch (error) {
      console.error("[users] summary error", { userId, error });
      return fail(res, 500, "Internal server error");
    }
  }

  /** POST /users/avatar-load-error (telemetry from client) */
  async reportAvatarLoadError(req: Request, res: Response) {
    const authorId = typeof req.body?.authorId === "string" ? req.body.authorId : undefined;
    const uri = typeof req.body?.uri === "string" ? req.body.uri : undefined;
    recordAvatarLoadError({ authorId, uri });
    return ok(res, { recorded: true });
  }

  /** GET /users/metrics/avatars (internal/admin-friendly observability snapshot) */
  async avatarMetrics(_req: Request, res: Response) {
    return ok(res, getAuthorMetrics());
  }
}

async function countMutualConnections(
  viewerId: string | undefined,
  targetUserId: string,
): Promise<number> {
  if (!viewerId || viewerId === targetUserId) return 0;

  // Mutuals = accepted connections of viewer that are also accepted connections of target.
  // Keep it lightweight: fetch ids then intersect in memory (bounded by connection counts).
  const [viewerRows, targetRows] = await Promise.all([
    prisma.communityConnection.findMany({
      where: {
        status: "ACCEPTED",
        OR: [{ requesterId: viewerId }, { addresseeId: viewerId }],
      },
      select: { requesterId: true, addresseeId: true },
    }),
    prisma.communityConnection.findMany({
      where: {
        status: "ACCEPTED",
        OR: [{ requesterId: targetUserId }, { addresseeId: targetUserId }],
      },
      select: { requesterId: true, addresseeId: true },
    }),
  ]);

  const viewerSet = new Set<string>();
  for (const r of viewerRows)
    viewerSet.add(r.requesterId === viewerId ? r.addresseeId : r.requesterId);
  viewerSet.delete(targetUserId);

  let mutuals = 0;
  for (const r of targetRows) {
    const other = r.requesterId === targetUserId ? r.addresseeId : r.requesterId;
    if (other !== viewerId && viewerSet.has(other)) mutuals += 1;
  }
  return mutuals;
}
