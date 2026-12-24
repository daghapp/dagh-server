import { Request, Response } from "express";
import { prisma } from "../../config/index.js";
import { ok, fail } from "../../helpers/response.js";
import {
  normalizeDecisionAction,
  resolveDecisionReason,
  decideSection,
  decideVerification,
  getProfileVerificationPacketById,
  getProfileVerificationPacketByUserId,
  getProfileVerificationQueueSummary,
  listProfileVerificationsQueue,
  VerificationDecisionError,
  type DecisionAction,
  type VerificationSection,
} from "./admin-verification.service.js";
import type { DecisionInput } from "./admin-verification.service.js";
import {
  isAllowedVerificationMediaHost,
  resolveVerificationMediaSource,
  verifyVerificationMediaToken,
  type VerificationMediaSide,
} from "../../helpers/verification-media.js";

const ADMIN_ACTIONS = ["APPROVED", "REJECTED"] as const;
const MEDIA_FETCH_TIMEOUT_MS = 15_000;
const MEDIA_MAX_REDIRECTS = 5;

function decisionFailure(res: Response, error: unknown): Response {
  if (error instanceof VerificationDecisionError) {
    return fail(res, error.statusCode, { code: error.code, message: error.message }, error.details);
  }
  console.error("[admin-verification] decision failed:", error);
  return fail(res, 500, {
    code: "VERIFICATION_DECISION_FAILED",
    message: "Failed to apply verification decision",
  });
}

function parseOptionalPositiveInt(raw: unknown): number | undefined {
  if (raw === undefined || raw === null || raw === "") return undefined;
  const n = Number(raw);
  return Number.isFinite(n) ? Math.trunc(n) : undefined;
}

export class AdminProfileController {
  async getAllVerifications(req: Request, res: Response) {
    try {
      const data = await listProfileVerificationsQueue({
        status: typeof req.query.status === "string" ? req.query.status : undefined,
        search:
          typeof req.query.search === "string"
            ? req.query.search
            : typeof req.query.q === "string"
              ? req.query.q
              : undefined,
        limit: parseOptionalPositiveInt(req.query.limit),
        offset: parseOptionalPositiveInt(req.query.offset),
        actorId: req.user?.id ? String(req.user.id) : null,
      });
      return ok(res, data);
    } catch (error) {
      console.error("getAllVerifications error:", error);
      return fail(res, 500, {
        code: "VERIFICATION_LIST_FAILED",
        message: "Failed to fetch profile verifications",
      });
    }
  }

  async getQueueSummary(_req: Request, res: Response) {
    try {
      const counts = await getProfileVerificationQueueSummary();
      return ok(res, { counts });
    } catch (error) {
      console.error("getQueueSummary error:", error);
      return fail(res, 500, {
        code: "VERIFICATION_SUMMARY_FAILED",
        message: "Failed to fetch verification queue summary",
      });
    }
  }

  async getVerificationById(req: Request, res: Response) {
    try {
      const id = String(req.params.id);
      const packet = await getProfileVerificationPacketById(id, req.user?.id ?? null);
      if (!packet) {
        return fail(res, 404, {
          code: "VERIFICATION_NOT_FOUND",
          message: "Profile verification not found",
        });
      }
      return ok(res, packet);
    } catch (error) {
      console.error("getVerificationById error:", error);
      return fail(res, 500, {
        code: "VERIFICATION_DETAIL_FAILED",
        message: "Failed to fetch profile verification",
      });
    }
  }

  async getVerificationByUserId(req: Request, res: Response) {
    try {
      const userId = String(req.params.userId);
      const packet = await getProfileVerificationPacketByUserId(userId, req.user?.id ?? null);
      if (!packet) {
        return fail(res, 404, {
          code: "VERIFICATION_NOT_FOUND",
          message: "Profile verification not found",
        });
      }
      return ok(res, packet);
    } catch (error) {
      console.error("getVerificationByUserId error:", error);
      return fail(res, 500, {
        code: "VERIFICATION_DETAIL_FAILED",
        message: "Failed to fetch profile verification",
      });
    }
  }

  private async applySectionDecision(req: Request, res: Response, section: VerificationSection) {
    try {
      const id = String(req.params.id);
      const body = (req.body ?? {}) as DecisionInput & { action?: unknown; reason?: unknown };
      if (
        typeof body.action !== "string" ||
        !ADMIN_ACTIONS.includes(body.action as (typeof ADMIN_ACTIONS)[number])
      ) {
        // Accept the richer decision vocabulary (REQUEST_REUPLOAD) as well.
        try {
          normalizeDecisionAction(body.action);
        } catch {
          return fail(res, 400, {
            code: "INVALID_ACTION",
            message: "Invalid action. Must be APPROVED or REJECTED",
          });
        }
      }
      const action = normalizeDecisionAction(body.action) as DecisionAction;
      const { reasonCode, note } = resolveDecisionReason(body, action, {
        requireReasonCode: true,
      });
      const manualOverride = body.manualOverride === true || body.manual_override === true;
      const updated = await decideSection({
        verificationId: id,
        adminId: req.user?.id ? String(req.user.id) : null,
        section,
        action,
        reasonCode,
        note,
        manualOverride,
        requireReasonCode: true,
      });
      const label =
        section === "BIO_DATA"
          ? "Bio data"
          : section === "FACE"
            ? "Face verification"
            : "Documents";
      return ok(res, updated, `${label} ${action.toLowerCase()} successfully`);
    } catch (error) {
      return decisionFailure(res, error);
    }
  }

  async updateBioDataStatus(req: Request, res: Response) {
    return this.applySectionDecision(req, res, "BIO_DATA");
  }

  async updateFaceStatus(req: Request, res: Response) {
    return this.applySectionDecision(req, res, "FACE");
  }

  async updateDocumentStatus(req: Request, res: Response) {
    return this.applySectionDecision(req, res, "DOCUMENT");
  }

  /**
   * Unified decision endpoint: PATCH/POST /admin/profile-verifications/:id/decision
   * Body: `{ section: BIO_DATA|FACE|DOCUMENT|ALL, action: APPROVE|REJECT|REQUEST_REUPLOAD,
   *          reasonCode?, note?, manualOverride? }`
   */
  async decideVerification(req: Request, res: Response) {
    try {
      const id = String(req.params.id);
      const body = (req.body ?? {}) as DecisionInput;
      const result = await decideVerification({
        verificationId: id,
        adminId: req.user?.id ? String(req.user.id) : null,
        decision: body,
      });
      return ok(
        res,
        { ...result.packet, verification: result.verification },
        "Verification decision saved successfully",
      );
    } catch (error) {
      return decisionFailure(res, error);
    }
  }

  /** Batch approve every section once the risk/completeness checks pass. */
  async verifyUserFully(req: Request, res: Response) {
    try {
      const id = String(req.params.id);
      const body = (req.body ?? {}) as Record<string, unknown>;
      const result = await decideVerification({
        verificationId: id,
        adminId: req.user?.id ? String(req.user.id) : null,
        decision: {
          section: "ALL",
          action: "APPROVE",
          note:
            typeof body.note === "string"
              ? body.note
              : typeof body.reason === "string"
                ? body.reason
                : undefined,
          manualOverride: body.manualOverride === true || body.manual_override === true,
        },
      });
      return ok(
        res,
        { ...result.packet, verification: result.verification },
        "User fully verified successfully",
      );
    } catch (error) {
      return decisionFailure(res, error);
    }
  }

  /**
   * Authenticated/signed media proxy for verification documents. The URL is
   * short-lived and signed by `buildSignedVerificationMediaSet`; the upstream
   * Cloudinary/storage URL is never returned to the admin client.
   */
  async getVerificationMedia(req: Request, res: Response) {
    try {
      const verificationId = String(req.params.id);
      const side = String(req.params.side) as VerificationMediaSide;
      if (side !== "selfie" && side !== "front" && side !== "back") {
        return fail(res, 400, {
          code: "INVALID_MEDIA_SIDE",
          message: "Media side must be selfie, front or back",
        });
      }
      const token =
        (typeof req.query.token === "string" ? req.query.token : undefined) ||
        (typeof req.headers?.["x-media-token"] === "string"
          ? req.headers["x-media-token"]
          : undefined);
      const payload = verifyVerificationMediaToken(token);
      if (!payload) {
        return fail(res, 401, {
          code: "MEDIA_TOKEN_INVALID",
          message: "Verification media link is invalid or has expired",
        });
      }
      if (payload.verificationId !== verificationId || payload.side !== side) {
        return fail(res, 403, {
          code: "MEDIA_TOKEN_SCOPE_MISMATCH",
          message: "Verification media link does not match this document",
        });
      }

      const verification = await prisma.profileVerification.findUnique({
        where: { id: verificationId },
        include: { userProfile: true },
      });
      if (!verification) {
        return fail(res, 404, {
          code: "VERIFICATION_NOT_FOUND",
          message: "Profile verification not found",
        });
      }
      const sourceUrl = resolveVerificationMediaSource(
        (verification as any).userProfile ?? null,
        side,
      );
      if (!sourceUrl) {
        return fail(res, 404, {
          code: "MEDIA_NOT_FOUND",
          message: "Verification media is not available",
        });
      }
      if (!isAllowedVerificationMediaHost(sourceUrl)) {
        return fail(res, 403, {
          code: "MEDIA_HOST_NOT_ALLOWED",
          message: "Verification media host is not allowed",
        });
      }

      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), MEDIA_FETCH_TIMEOUT_MS);
      try {
        let currentUrl = new URL(sourceUrl);
        let upstream: globalThis.Response | null = null;
        for (let hop = 0; hop <= MEDIA_MAX_REDIRECTS; hop += 1) {
          if (!isAllowedVerificationMediaHost(currentUrl.toString())) {
            return fail(res, 403, {
              code: "MEDIA_HOST_NOT_ALLOWED",
              message: "Verification media redirect host is not allowed",
            });
          }
          upstream = await fetch(currentUrl, { signal: controller.signal, redirect: "manual" });
          if (upstream.status >= 300 && upstream.status < 400) {
            const location = upstream.headers.get("location");
            if (!location) {
              return fail(res, 502, {
                code: "MEDIA_REDIRECT_INVALID",
                message: "Verification media redirect is invalid",
              });
            }
            currentUrl = new URL(location, currentUrl);
            continue;
          }
          break;
        }
        if (!upstream || !upstream.ok) {
          return fail(res, 502, {
            code: "MEDIA_FETCH_FAILED",
            message: "Unable to fetch verification media",
          });
        }
        const contentType = upstream.headers.get("content-type") || "application/octet-stream";
        const buffer = Buffer.from(await upstream.arrayBuffer());
        res.status(200);
        res.setHeader("Content-Type", contentType);
        res.setHeader("Cache-Control", "private, no-store, max-age=0");
        res.setHeader("X-Content-Type-Options", "nosniff");
        return res.send(buffer);
      } finally {
        clearTimeout(timeout);
      }
    } catch (error) {
      console.error("getVerificationMedia error:", error);
      return fail(res, 502, {
        code: "MEDIA_FETCH_FAILED",
        message: "Unable to fetch verification media",
      });
    }
  }
}
