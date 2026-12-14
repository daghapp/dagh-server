// ─────────────────────────────────────────
// Subscription Routes — mounted at /subscriptions
// ─────────────────────────────────────────
// These are the App Store-facing endpoints the iOS app calls. The older
// /membership/* names remain mounted for existing clients; both use the same
// controller and service, so there is one entitlement implementation.

import express from "express";
import { MembershipController } from "../modules/membership/membership.controller.js";
import { validate } from "../middleware/validation.js";
import protectedRoute from "../middleware/protected.js";
import {
  appleVerifyPurchaseSchema,
  appleRestoreSchema,
  appleServerNotificationSchema,
} from "../validator/index.js";

const router = express.Router();
const controller = new MembershipController();

/**
 * @swagger
 * /subscriptions/status:
 *   get:
 *     summary: Get the authenticated user's premium entitlement
 *     description: |
 *       Returns the backend's source-of-truth view of premium access, the
 *       subscription record, the latest verified App Store transaction, and the
 *       stable `appAccountToken` the iOS app must pass to StoreKit.
 *     tags: [Subscriptions]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Entitlement status
 *       401:
 *         description: Unauthorized
 */
router.get("/status", protectedRoute, controller.getSubscriptionStatus.bind(controller));

/**
 * @swagger
 * /subscriptions/apple/verify:
 *   post:
 *     summary: Verify a StoreKit 2 transaction and update entitlement
 *     description: |
 *       Verifies Apple's signed transaction (signature, certificate chain,
 *       bundle ID, environment, product mapping, account token), stores it and
 *       updates the user's premium entitlement. Idempotent for transaction
 *       replays.
 *     tags: [Subscriptions]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [signedTransaction]
 *             properties:
 *               signedTransaction:
 *                 type: string
 *                 description: StoreKit 2 `VerificationResult.jwsRepresentation`
 *     responses:
 *       200:
 *         description: Purchase verified and entitlement updated
 *       400:
 *         description: Invalid Apple signature or payload
 *       409:
 *         description: Transaction belongs to another account, is expired/revoked, or conflicts with an active subscription
 *       422:
 *         description: App Store product is not mapped to a membership plan
 *       503:
 *         description: Apple IAP is not configured
 */
router.post(
  "/apple/verify",
  protectedRoute,
  validate(appleVerifyPurchaseSchema),
  controller.verifyApplePurchase.bind(controller),
);

/**
 * @swagger
 * /subscriptions/apple/restore:
 *   post:
 *     summary: Restore access from StoreKit currentEntitlements
 *     description: |
 *       Accepts one or more signed transactions from the app's StoreKit
 *       restore/synchronization flow. Every signature is verified, expired or
 *       revoked transactions are skipped, and the eligible transaction with the
 *       latest expiry is applied.
 *     tags: [Subscriptions]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               signedTransaction:
 *                 type: string
 *               signedTransactions:
 *                 type: array
 *                 maxItems: 20
 *                 items:
 *                   type: string
 *     responses:
 *       200:
 *         description: Restore completed (may be a no-op when nothing is active)
 *       400:
 *         description: Invalid Apple signature or payload
 *       409:
 *         description: Transaction already belongs to another account or conflicts
 *       503:
 *         description: Apple IAP is not configured
 */
router.post(
  "/apple/restore",
  protectedRoute,
  validate(appleRestoreSchema),
  controller.restoreApplePurchases.bind(controller),
);

/**
 * @swagger
 * /subscriptions/apple/reconcile:
 *   post:
 *     summary: Reconcile entitlement with Apple's server state
 *     description: |
 *       Queries the App Store Server API for the authenticated user's current
 *       subscription state. Useful after an app reinstall or when a server
 *       notification may have been missed. No-op when credentials are absent.
 *     tags: [Subscriptions]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Reconciliation result
 *       503:
 *         description: App Store Server API credentials are not configured
 */
router.post(
  "/apple/reconcile",
  protectedRoute,
  controller.reconcileAppleSubscription.bind(controller),
);

/**
 * @swagger
 * /subscriptions/apple/notifications:
 *   post:
 *     summary: App Store Server Notifications V2 webhook
 *     description: |
 *       Public Apple callback. Verifies the notification and nested transaction
 *       JWS before changing entitlement. Duplicate notification UUIDs are
 *       acknowledged without reapplying.
 *     tags: [Subscriptions]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [signedPayload]
 *             properties:
 *               signedPayload:
 *                 type: string
 *     responses:
 *       200:
 *         description: Notification processed or safely ignored
 *       400:
 *         description: Invalid Apple signature or payload
 *       503:
 *         description: Apple IAP is not configured
 */
router.post(
  "/apple/notifications",
  validate(appleServerNotificationSchema),
  controller.handleAppleNotification.bind(controller),
);

export { router };
