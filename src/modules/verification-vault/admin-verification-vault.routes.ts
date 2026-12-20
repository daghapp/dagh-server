import express from "express";
import protectedRoute from "../../middleware/protected.js";
import { requirePermission, PERMISSIONS } from "../../middleware/permissions.js";
import { validate } from "../../middleware/validation.js";
import { decideCardSchema } from "../../validator/verification-vault-validator.js";
import { VerificationVaultController } from "./verification-vault.controller.js";

const router = express.Router();
const c = new VerificationVaultController();

// ── Admin routes (mounted at /admin/verification-cards) ─────────────────────

/**
 * @swagger
 * /admin/verification-cards:
 *   get:
 *     summary: List vault cards for manual review
 *     description: >
 *       Filters by status (or ALL) and searches card code, user email or name.
 *       Storage keys are never included in the list.
 *     tags: [Verification Vault]
 *     security:
 *       - bearerAuth: []
 */
router.get(
  "/",
  protectedRoute,
  requirePermission(PERMISSIONS.IDENTITY.VIEW),
  c.adminList.bind(c),
);

/**
 * @swagger
 * /admin/verification-cards/{cardId}:
 *   get:
 *     summary: Card detail for the split-pane review drawer
 *     description: >
 *       Includes linked users and the review history. Document storage keys
 *       are only returned to admins holding identity.view_biometric.
 *     tags: [Verification Vault]
 *     security:
 *       - bearerAuth: []
 */
router.get(
  "/:cardId",
  protectedRoute,
  requirePermission(PERMISSIONS.IDENTITY.VIEW),
  c.adminGet.bind(c),
);

/**
 * @swagger
 * /admin/verification-cards/{cardId}/decide:
 *   post:
 *     summary: Record a manual approval, rejection or resubmission request
 *     description: >
 *       Updates the card lifecycle and appends an immutable verification_reviews
 *       row (reviewer, decision, reason code, notes, timestamp). It never edits
 *       a locked gender.
 *     tags: [Verification Vault]
 *     security:
 *       - bearerAuth: []
 */
router.post(
  "/:cardId/decide",
  protectedRoute,
  requirePermission(PERMISSIONS.IDENTITY.REVIEW),
  validate(decideCardSchema),
  c.adminDecide.bind(c),
);

export { router };
