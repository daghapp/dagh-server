import { Request, Response } from "express";
import { created, ok, fail } from "../../helpers/response.js";
import { prisma } from "../../config/index.js";
import {
  isCommunityRelationship,
  requestConnection,
  respondToConnection,
} from "../community-connections/community-connection.service.js";
import { recordConnectionRequestFailure } from "../../services/author-summary.service.js";

const ERROR_STATUS: Record<string, number> = {
  CANNOT_CONNECT_TO_SELF: 400,
  TARGET_NOT_FOUND: 404,
  USER_BLOCKED: 403,
  CONNECTION_NOT_FOUND: 404,
  CONNECTION_NOT_PENDING: 409,
};

function mapError(res: Response, error: unknown, context: string): Response {
  const code = error instanceof Error ? error.message : undefined;
  const status = code ? ERROR_STATUS[code] : undefined;
  if (status && code) {
    if (context === "request") recordConnectionRequestFailure(code);
    return fail(res, status, { code, message: code });
  }
  if (context === "request") recordConnectionRequestFailure("INTERNAL");
  console.error(`[connections] ${context}:`, error);
  return fail(res, 500, "Internal server error");
}

function toConnectionPayload(connection: any) {
  return {
    id: connection.id,
    status: connection.status,
    relationship: connection.relationship,
    direction: connection.direction,
    requestedAt: connection.requestedAt,
    respondedAt: connection.respondedAt,
    user: connection.user,
  };
}

export class ConnectionsController {
  /**
   * POST /api/connections/requests
   * Spec-friendly alias for creating a connection request.
   */
  async createRequest(req: Request, res: Response) {
    try {
      const userId = req.user!.id;
      const targetUserId =
        typeof req.body?.targetUserId === "string"
          ? req.body.targetUserId.trim()
          : typeof req.body?.targetId === "string"
            ? req.body.targetId.trim()
            : "";
      if (!targetUserId) return fail(res, 400, "targetUserId is required");

      const relationship = req.body?.relationship;
      if (relationship !== undefined && !isCommunityRelationship(relationship)) {
        return fail(res, 400, "Invalid relationship");
      }

      const result = await requestConnection(userId, targetUserId, relationship ?? "OTHER");

      // Spec: idempotent; return 409 or existing state if already pending/connected.
      if (result.outcome === "ALREADY_CONNECTED" || result.outcome === "ALREADY_REQUESTED") {
        return fail(res, 409, {
          code: result.outcome,
          message:
            result.outcome === "ALREADY_CONNECTED"
              ? "Connection already exists"
              : "Connection request already pending",
          connection: toConnectionPayload(result.connection),
        });
      }

      return created(
        res,
        { ...toConnectionPayload(result.connection), outcome: result.outcome },
        "Connection request handled",
      );
    } catch (error) {
      return mapError(res, error, "request");
    }
  }

  /**
   * POST /api/connections/requests/:requestId/respond
   * Body: { action: "ACCEPT" | "DECLINE" }
   */
  async respond(req: Request, res: Response) {
    try {
      const action = req.body?.action;
      if (action !== "ACCEPT" && action !== "DECLINE") {
        return fail(res, 400, "action must be ACCEPT or DECLINE");
      }
      const relationship = req.body?.relationship;
      if (relationship !== undefined && !isCommunityRelationship(relationship)) {
        return fail(res, 400, "Invalid relationship");
      }

      const connection = await respondToConnection(
        req.user!.id,
        req.params.requestId as string,
        action === "ACCEPT",
        relationship,
      );
      return ok(res, toConnectionPayload(connection), "Connection updated");
    } catch (error) {
      return mapError(res, error, "respond");
    }
  }

  /**
   * DELETE /api/connections/:userId
   * Withdraw pending request or remove connection (by other user's id).
   */
  async removeByUser(req: Request, res: Response) {
    try {
      const userId = req.user!.id;
      const otherUserId = req.params.userId as string;
      if (!otherUserId || otherUserId === "requests") {
        return fail(res, 400, "userId is required");
      }
      if (otherUserId === userId) return fail(res, 400, "Cannot remove connection to self");

      const existing = await prisma.communityConnection.findFirst({
        where: {
          OR: [
            { requesterId: userId, addresseeId: otherUserId },
            { requesterId: otherUserId, addresseeId: userId },
          ],
        },
        select: { id: true },
      });
      if (!existing)
        return fail(res, 404, { code: "CONNECTION_NOT_FOUND", message: "Connection not found" });

      await prisma.communityConnection.delete({ where: { id: existing.id } });
      return ok(res, { userId: otherUserId, removed: true }, "Connection removed");
    } catch (error) {
      return mapError(res, error, "remove");
    }
  }
}
