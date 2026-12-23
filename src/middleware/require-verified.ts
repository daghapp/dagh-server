import { Request, Response, NextFunction } from "express";
import { fail } from "../helpers/response.js";
import { getMembershipStatus } from "../services/membership-access.service.js";

/**
 * Requires a verified member before a publishing or transaction action.
 *
 * Verification is satisfied by either the legacy identity pipeline
 * (`IdentityVerification.status === APPROVED`) or an approved, unexpired card
 * in the reusable vault. The vault path is how a member verified in one module
 * can act in another without a second upload.
 */
export function requireVerified(action?: string) {
  return async (req: Request, res: Response, next: NextFunction) => {
    const userId = req.user?.id;
    if (!userId) return fail(res, 401, "Unauthorized");

    const membership = await getMembershipStatus(userId);
    if (!membership.canPublish) {
      return fail(res, 403, {
        code: "VERIFICATION_REQUIRED",
        message: "Identity verification required",
        action: action ?? null,
        status: membership.identityStatus ?? "NOT_STARTED",
        reason: membership.reason,
        card: membership.card,
      });
    }
    next();
  };
}
