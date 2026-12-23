import express from "express";
import protectedRoute from "../../middleware/protected.js";
import { validate } from "../../middleware/validation.js";
import {
  submitCardSchema,
  linkCardSchema,
  confirmGenderSchema,
} from "../../validator/verification-vault-validator.js";
import { VerificationVaultController } from "./verification-vault.controller.js";

const router = express.Router();
const c = new VerificationVaultController();

// ── User routes (mounted at /verification/cards) ─────────────────────────────

/**
 * @swagger
 * /verification/cards:
 *   post:
 *     summary: Submit an identification card to the reusable vault
 *     description: >
 *       Fingerprints the document and links it to the calling user. If the same
 *       user already owns a card with that fingerprint it is reused; if another
 *       account owns it, the new submission is stored as FLAGGED_DUPLICATE for
 *       manual review instead of merging accounts. Including a gender with
 *       confirmGender=true confirms and permanently locks it.
 *     tags: [Verification Vault]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       201:
 *         description: Card submitted, reused or flagged
 *       400:
 *         description: Invalid body or unconfirmed gender
 *       409:
 *         description: GENDER_LOCKED or CARD_NOT_REVIEWABLE
 */
router.post("/", protectedRoute, validate(submitCardSchema), c.submit.bind(c));

/**
 * @swagger
 * /verification/cards/me:
 *   get:
 *     summary: List the calling user's linked cards and contexts
 *     tags: [Verification Vault]
 *     security:
 *       - bearerAuth: []
 */
/**
 * @swagger
 * /verification/cards/membership:
 *   get:
 *     summary: Membership verification status for the calling user
 *     description: >
 *       Reports whether the user may publish or transact (canPublish) from either
 *       an approved identity verification or an approved, unexpired vault card.
 *       `reason` distinguishes no identity, pending review, expired, revoked and
 *       verified so the app can show the right next action.
 *     tags: [Verification Vault]
 *     security:
 *       - bearerAuth: []
 */
router.get("/membership", protectedRoute, c.membership.bind(c));

router.get("/me", protectedRoute, c.listMine.bind(c));

/**
 * @swagger
 * /verification/cards/{cardId}/link:
 *   post:
 *     summary: Reuse an owned card in another module context
 *     description: >
 *       Only cards already linked to the caller can be linked further, so a
 *       client cannot name someone else's card and inherit their identity.
 *     tags: [Verification Vault]
 *     security:
 *       - bearerAuth: []
 */
router.post("/:cardId/link", protectedRoute, validate(linkCardSchema), c.link.bind(c));

/**
 * @swagger
 * /verification/cards/{cardId}/gender/confirm:
 *   post:
 *     summary: Confirm and permanently lock the gender on an owned card
 *     description: >
 *       Idempotent for the same value. Once locked, a different value returns
 *       409 GENDER_LOCKED and the database rejects it as well.
 *     tags: [Verification Vault]
 *     security:
 *       - bearerAuth: []
 */
router.post(
  "/:cardId/gender/confirm",
  protectedRoute,
  validate(confirmGenderSchema),
  c.confirmGender.bind(c),
);

export { router };
