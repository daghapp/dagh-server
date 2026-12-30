import { Request, Response } from "express";
import { ok, created, fail } from "../../helpers/response.js";
import {
  discoverContacts,
  isCommunityRelationship,
  isConnectionStatus,
  listConnections,
  removeConnection,
  requestConnection,
  respondToConnection,
  COMMUNITY_RELATIONSHIPS,
  CONNECTION_STATUSES,
} from "./community-connection.service.js";
import { getConnectionStreak } from "./community-engagement-streak.service.js";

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
  if (status) return fail(res, status, { code, message: code });
  console.error(`[community-connections] ${context}:`, error);
  return fail(res, 500, "Internal server error");
}

export class CommunityConnectionController {
  /** GET /community/connections/discover */
  async discover(req: Request, res: Response) {
    try {
      return ok(res, await discoverContacts(req.user!.id));
    } catch (error) {
      return mapError(res, error, "discover");
    }
  }

  /** GET /community/connections?status=ACCEPTED */
  async list(req: Request, res: Response) {
    try {
      const status = req.query.status;
      if (status !== undefined && !isConnectionStatus(status)) {
        return fail(res, 400, `status must be one of ${CONNECTION_STATUSES.join(", ")}`);
      }
      return ok(res, await listConnections(req.user!.id, status));
    } catch (error) {
      return mapError(res, error, "list");
    }
  }

  /** POST /community/connections/request */
  async request(req: Request, res: Response) {
    try {
      const targetId = typeof req.body?.targetId === "string" ? req.body.targetId.trim() : "";
      if (!targetId) return fail(res, 400, "targetId is required");

      const relationship = req.body?.relationship;
      if (relationship !== undefined && !isCommunityRelationship(relationship)) {
        return fail(res, 400, `relationship must be one of ${COMMUNITY_RELATIONSHIPS.join(", ")}`);
      }

      const { connection, outcome } = await requestConnection(
        req.user!.id,
        targetId,
        relationship ?? "OTHER",
      );
      return created(res, { ...connection, outcome }, "Connection request handled");
    } catch (error) {
      return mapError(res, error, "request");
    }
  }

  /** POST /community/connections/:id/respond */
  async respond(req: Request, res: Response) {
    try {
      const action = req.body?.action;
      if (action !== "ACCEPT" && action !== "DECLINE") {
        return fail(res, 400, "action must be ACCEPT or DECLINE");
      }
      const relationship = req.body?.relationship;
      if (relationship !== undefined && !isCommunityRelationship(relationship)) {
        return fail(res, 400, `relationship must be one of ${COMMUNITY_RELATIONSHIPS.join(", ")}`);
      }

      const connection = await respondToConnection(
        req.user!.id,
        req.params.id as string,
        action === "ACCEPT",
        relationship,
      );
      return ok(res, connection, "Connection updated");
    } catch (error) {
      return mapError(res, error, "respond");
    }
  }

  /** GET /community/connections/:id/streak */
  async streak(req: Request, res: Response) {
    try {
      const streak = await getConnectionStreak(req.user!.id, req.params.id as string);
      if (!streak) return fail(res, 404, "Connection not found");
      return ok(res, streak);
    } catch (error) {
      return mapError(res, error, "streak");
    }
  }

  /** DELETE /community/connections/:id */
  async remove(req: Request, res: Response) {
    try {
      const removed = await removeConnection(req.user!.id, req.params.id as string);
      if (!removed) return fail(res, 404, "Connection not found");
      return ok(res, { id: req.params.id }, "Connection removed");
    } catch (error) {
      return mapError(res, error, "remove");
    }
  }
}
