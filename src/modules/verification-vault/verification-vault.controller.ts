import { Request, Response } from "express";
import { created, fail, ok, paginated } from "../../helpers/response.js";
import { loadAdminRole, hasPermissionKey, PERMISSIONS } from "../../middleware/permissions.js";
import { VerificationCardStatus } from "../../../generated/prisma/client.js";
import * as svc from "./verification-vault.service.js";
import { getMembershipStatus } from "../../services/membership-access.service.js";
import type {
  SubmitCardBody,
  DecideCardBody,
} from "../../validator/verification-vault-validator.js";

function param(value: string | string[]): string {
  return Array.isArray(value) ? value[0] : value;
}

function handleError(res: Response, error: unknown, fallback: string): Response {
  if (error instanceof svc.GenderLockedError) {
    return fail(res, 409, {
      code: error.code,
      message: error.message,
      lockedGender: error.lockedGender,
    });
  }
  if (error instanceof svc.CardNotFoundError) {
    return fail(res, 404, { code: error.code, message: error.message });
  }
  if (error instanceof svc.CardNotReviewableError) {
    return fail(res, 409, { code: error.code, message: error.message });
  }
  if (error instanceof Error && /Unsupported gender|confirmation is required/.test(error.message)) {
    return fail(res, 400, { code: "INVALID_GENDER", message: error.message });
  }
  console.error(`[verification-vault] ${fallback}`, error);
  return fail(res, 500, fallback);
}

export class VerificationVaultController {
  // ── POST /verification/cards ──────────────────────────────────────────────
  async submit(req: Request, res: Response) {
    const userId = req.user?.id as string;
    try {
      const result = await svc.submitCard(userId, req.body as SubmitCardBody);
      return created(
        res,
        result,
        result.reused
          ? "Existing verification card linked"
          : result.flaggedDuplicate
            ? "Card submitted and flagged for duplicate review"
            : "Verification card submitted",
      );
    } catch (error) {
      return handleError(res, error, "Failed to submit verification card");
    }
  }

  // ── GET /verification/cards/membership ────────────────────────────────────
  // What the frontend needs to decide whether to show "verified member" or a
  // verification CTA, without duplicating the gate's rules.
  async membership(req: Request, res: Response) {
    const userId = req.user?.id as string;
    try {
      const status = await getMembershipStatus(userId);
      return ok(res, status);
    } catch (error) {
      return handleError(res, error, "Failed to resolve membership status");
    }
  }

  // ── GET /verification/cards/me ────────────────────────────────────────────
  async listMine(req: Request, res: Response) {
    const userId = req.user?.id as string;
    try {
      const cards = await svc.listMyCards(userId);
      return ok(res, cards);
    } catch (error) {
      return handleError(res, error, "Failed to fetch verification cards");
    }
  }

  // ── POST /verification/cards/:cardId/link ─────────────────────────────────
  async link(req: Request, res: Response) {
    const userId = req.user?.id as string;
    const cardId = param(req.params.cardId);
    const { context } = req.body as { context: svc.CardContext };
    try {
      const result = await svc.linkCardToContext(userId, cardId, context);
      return ok(res, result, "Card linked to context");
    } catch (error) {
      return handleError(res, error, "Failed to link verification card");
    }
  }

  // ── POST /verification/cards/:cardId/gender/confirm ───────────────────────
  async confirmGender(req: Request, res: Response) {
    const userId = req.user?.id as string;
    const cardId = param(req.params.cardId);
    const { gender } = req.body as { gender: string };
    try {
      const card = await svc.confirmCardGender(userId, cardId, gender);
      return ok(res, card, "Gender confirmed and locked");
    } catch (error) {
      return handleError(res, error, "Failed to confirm gender");
    }
  }

  // ── GET /admin/verification-cards ─────────────────────────────────────────
  async adminList(req: Request, res: Response) {
    try {
      const page = Math.max(1, Number(req.query.page ?? 1) || 1);
      const limit = Math.min(100, Math.max(1, Number(req.query.limit ?? 25) || 25));
      const rawStatus = typeof req.query.status === "string" ? req.query.status : undefined;
      const status =
        rawStatus && rawStatus !== "ALL"
          ? (Object.values(VerificationCardStatus) as string[]).includes(rawStatus)
            ? (rawStatus as VerificationCardStatus)
            : undefined
          : undefined;
      const q = typeof req.query.q === "string" ? req.query.q : undefined;

      const result = await svc.adminListCards({ status, q, page, limit });
      return paginated(res, result.rows, result.total, page, limit, "Verification cards");
    } catch (error) {
      return handleError(res, error, "Failed to list verification cards");
    }
  }

  // ── GET /admin/verification-cards/:cardId ─────────────────────────────────
  async adminGet(req: Request, res: Response) {
    const cardId = param(req.params.cardId);
    try {
      const card = await svc.adminGetCard(cardId);
      const role = await loadAdminRole(req);
      const canViewBiometric = role
        ? hasPermissionKey(role, PERMISSIONS.IDENTITY.VIEW_BIOMETRIC)
        : false;

      // Storage keys are as sensitive as the documents they point at. Without
      // the biometric permission the reviewer sees the case, not the files.
      if (!canViewBiometric) {
        return ok(res, {
          ...card,
          storageKeyFront: null,
          storageKeyBack: null,
          selfieStorageKey: null,
        });
      }
      return ok(res, card);
    } catch (error) {
      return handleError(res, error, "Failed to fetch verification card");
    }
  }

  // ── POST /admin/verification-cards/:cardId/decide ─────────────────────────
  async adminDecide(req: Request, res: Response) {
    const adminId = req.user?.id as string;
    const cardId = param(req.params.cardId);
    try {
      const result = await svc.adminDecideCard(adminId, cardId, req.body as DecideCardBody);
      return ok(res, result, "Review recorded");
    } catch (error) {
      return handleError(res, error, "Failed to record review");
    }
  }
}
