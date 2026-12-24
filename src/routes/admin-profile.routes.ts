import express from "express";
import protectedRoute from "../middleware/protected.js";
import { requirePermission, PERMISSIONS } from "../middleware/permissions.js";
import { AdminProfileController } from "../modules/profile-management/admin-profile.controller.js";

const router = express.Router();
const adminProfileController = new AdminProfileController();

/**
 * @swagger
 * /admin/profile-verifications:
 *   get:
 *     summary: Get all profile verification requests
 *     description: Retrieve all user profile verification requests with approval status for each section
 *     tags: [Admin - Profile Verification]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: List of profile verification requests
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                   example: true
 *                 data:
 *                   type: array
 *                   items:
 *                     type: object
 *                     properties:
 *                       id:
 *                         type: string
 *                         format: uuid
 *                       isVerified:
 *                         type: boolean
 *                       bioData:
 *                         type: object
 *                         properties:
 *                           status:
 *                             type: string
 *                             enum: [PENDING, APPROVED, REJECTED]
 *                       faceVerification:
 *                         type: object
 *                         properties:
 *                           status:
 *                             type: string
 *                             enum: [PENDING, APPROVED, REJECTED]
 *                       documents:
 *                         type: object
 *                         properties:
 *                           status:
 *                             type: string
 *                             enum: [PENDING, APPROVED, REJECTED]
 *                       user:
 *                         type: object
 *                         properties:
 *                           id:
 *                             type: string
 *                           fullName:
 *                             type: string
 *                           email:
 *                             type: string
 *                           phoneNumber:
 *                             type: string
 *       500:
 *         description: Server error
 */
router.get(
  "/profile-verifications",
  protectedRoute,
  requirePermission(PERMISSIONS.DATING.VIEW),
  adminProfileController.getAllVerifications.bind(adminProfileController),
);

/**
 * @swagger
 * /admin/profile-verifications/summary:
 *   get:
 *     summary: Verification queue badge counts
 *     tags: [Admin - Profile Verification]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Counts for Pending Review, Needs Re-upload, Approved and Rejected
 */
router.get(
  "/profile-verifications/summary",
  protectedRoute,
  requirePermission(PERMISSIONS.DATING.VIEW),
  adminProfileController.getQueueSummary.bind(adminProfileController),
);

/**
 * @swagger
 * /admin/profile-verifications/{id}/bio-data:
 *   patch:
 *     summary: Approve or reject bio data section
 *     tags: [Admin - Profile Verification]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *         description: Profile verification ID
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - action
 *             properties:
 *               action:
 *                 type: string
 *                 enum: [APPROVED, REJECTED]
 *               reason:
 *                 type: string
 *     responses:
 *       200:
 *         description: Bio data status updated
 *       400:
 *         description: Invalid action
 *       404:
 *         description: Verification not found
 */
router.get(
  "/profile-verifications/user/:userId",
  protectedRoute,
  requirePermission(PERMISSIONS.DATING.VIEW),
  adminProfileController.getVerificationByUserId.bind(adminProfileController),
);

router.get(
  "/profile-verifications/:id",
  protectedRoute,
  requirePermission(PERMISSIONS.DATING.VIEW),
  adminProfileController.getVerificationById.bind(adminProfileController),
);

/**
 * Signed short-lived media link. The token is the authorization proof so this
 * route intentionally does not require a Bearer header (an <img>/<video> tag
 * cannot send one).
 */
router.get(
  "/profile-verifications/:id/media/:side",
  adminProfileController.getVerificationMedia.bind(adminProfileController),
);

/**
 * Unified section/batch decision endpoint.
 * Body: { section: "BIO_DATA"|"FACE"|"DOCUMENT"|"ALL",
 *         action: "APPROVE"|"REJECT"|"REQUEST_REUPLOAD",
 *         reasonCode?: string, note?: string, manualOverride?: boolean }
 */
router.patch(
  "/profile-verifications/:id/decision",
  protectedRoute,
  requirePermission(PERMISSIONS.DATING.APPROVE),
  adminProfileController.decideVerification.bind(adminProfileController),
);
router.post(
  "/profile-verifications/:id/decision",
  protectedRoute,
  requirePermission(PERMISSIONS.DATING.APPROVE),
  adminProfileController.decideVerification.bind(adminProfileController),
);

router.patch(
  "/profile-verifications/:id/bio-data",
  protectedRoute,
  requirePermission(PERMISSIONS.DATING.APPROVE),
  adminProfileController.updateBioDataStatus.bind(adminProfileController),
);

/**
 * @swagger
 * /admin/profile-verifications/{id}/face:
 *   patch:
 *     summary: Approve or reject face verification section
 *     tags: [Admin - Profile Verification]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *         description: Profile verification ID
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - action
 *             properties:
 *               action:
 *                 type: string
 *                 enum: [APPROVED, REJECTED]
 *               reason:
 *                 type: string
 *     responses:
 *       200:
 *         description: Face verification status updated
 *       400:
 *         description: Invalid action
 *       404:
 *         description: Verification not found
 */
router.patch(
  "/profile-verifications/:id/face",
  protectedRoute,
  requirePermission(PERMISSIONS.DATING.APPROVE),
  adminProfileController.updateFaceStatus.bind(adminProfileController),
);

/**
 * @swagger
 * /admin/profile-verifications/{id}/documents:
 *   patch:
 *     summary: Approve or reject documents section (Passport/Ghana Card)
 *     tags: [Admin - Profile Verification]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *         description: Profile verification ID
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - action
 *             properties:
 *               action:
 *                 type: string
 *                 enum: [APPROVED, REJECTED]
 *               reason:
 *                 type: string
 *     responses:
 *       200:
 *         description: Document status updated
 *       400:
 *         description: Invalid action
 *       404:
 *         description: Verification not found
 */
router.patch(
  "/profile-verifications/:id/documents",
  protectedRoute,
  requirePermission(PERMISSIONS.DATING.APPROVE),
  adminProfileController.updateDocumentStatus.bind(adminProfileController),
);

/**
 * @swagger
 * /admin/profile-verifications/{id}/verify:
 *   post:
 *     summary: Fully verify a user (approve all sections at once)
 *     tags: [Admin - Profile Verification]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *         description: Profile verification ID
 *     responses:
 *       200:
 *         description: User fully verified
 *       404:
 *         description: Verification not found
 */
router.post(
  "/profile-verifications/:id/verify",
  protectedRoute,
  requirePermission(PERMISSIONS.DATING.APPROVE),
  adminProfileController.verifyUserFully.bind(adminProfileController),
);

router.post(
  "/profile-verifications/:id/batch-approve",
  protectedRoute,
  requirePermission(PERMISSIONS.DATING.APPROVE),
  adminProfileController.verifyUserFully.bind(adminProfileController),
);

router.post(
  "/profile-verifications/:id/approve-all",
  protectedRoute,
  requirePermission(PERMISSIONS.DATING.APPROVE),
  adminProfileController.verifyUserFully.bind(adminProfileController),
);

export { router };
