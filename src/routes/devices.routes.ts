import express from "express";
import protectedRoute from "../middleware/protected.js";
import { validate } from "../middleware/validation.js";
import { registerDeviceSchema } from "../validator/deviceValidation.js";
import {
  registerDevice,
  unregisterDevice,
  sendTestPush,
  getNotificationPreferences,
  updateNotificationPreferences,
  getBriefPreferences,
  updateBriefPreferences,
  getUserEncryptionKeys,
} from "../modules/devices/devices.controller.js";

const router = express.Router();

router.use(protectedRoute);

/**
 * @swagger
 * /devices/register:
 *   post:
 *     summary: Register or update a device for push notifications
 *     tags: [Devices]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - deviceId
 *               - platform
 *             properties:
 *               deviceId:
 *                 type: string
 *               platform:
 *                 type: string
 *                 enum: [IOS, ANDROID]
 *               expoPushToken:
 *                 type: string
 *                 nullable: true
 *               fcmToken:
 *                 type: string
 *                 nullable: true
 *               apnsToken:
 *                 type: string
 *                 nullable: true
 *               voipPushToken:
 *                 type: string
 *                 nullable: true
 *     responses:
 *       200:
 *         description: Device registered successfully
 *       400:
 *         description: Validation error
 *       500:
 *         description: Internal server error
 */
router.post("/register", validate(registerDeviceSchema), registerDevice);

/**
 * @swagger
 * /devices/test-push:
 *   post:
 *     summary: Send a test push notification to the authenticated user's devices
 *     tags: [Devices]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Test push sent. data.results reports per-device outcomes
 *       500:
 *         description: Internal server error
 */
router.post("/test-push", sendTestPush);

/**
 * @swagger
 * /devices/{deviceId}:
 *   delete:
 *     summary: Unregister a device
 *     tags: [Devices]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: deviceId
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Device unregistered
 *       404:
 *         description: Device not found
 *       500:
 *         description: Internal server error
 */
router.delete("/:deviceId", unregisterDevice);

/**
 * @swagger
 * /devices/notifications/preferences:
 *   get:
 *     summary: Get notification preferences
 *     tags: [Devices]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Current notification preferences
 *       500:
 *         description: Internal server error
 */
router.get("/notifications/preferences", getNotificationPreferences);

/**
 * @swagger
 * /devices/notifications/preferences:
 *   patch:
 *     summary: Update notification preferences
 *     tags: [Devices]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - messagesEnabled
 *             properties:
 *               messagesEnabled:
 *                 type: boolean
 *     responses:
 *       200:
 *         description: Notification preferences updated
 *       400:
 *         description: Invalid input
 *       500:
 *         description: Internal server error
 */
router.patch("/notifications/preferences", updateNotificationPreferences);

/**
 * @swagger
 * /devices/brief/preferences:
 *   get:
 *     summary: Get Daily Brief topic preferences
 *     tags: [Devices]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Topics (empty means no explicit choice)
 *       500:
 *         description: Internal server error
 *   patch:
 *     summary: Replace Daily Brief topic preferences
 *     tags: [Devices]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - topics
 *             properties:
 *               topics:
 *                 type: array
 *                 items:
 *                   type: string
 *                   enum: [TRAVEL, DATING, COMMUNITY, PROPERTY, EVENTS]
 *     responses:
 *       200:
 *         description: Brief preferences updated
 *       400:
 *         description: Invalid input
 *       500:
 *         description: Internal server error
 */
router.get("/brief/preferences", getBriefPreferences);
router.patch("/brief/preferences", updateBriefPreferences);

/**
 * @swagger
 * /devices/users/{userId}/encryption-keys:
 *   get:
 *     summary: Get a user's device public keys for end-to-end encryption
 *     tags: [Devices]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: userId
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *     responses:
 *       200:
 *         description: Device public keys
 *       500:
 *         description: Internal server error
 */
router.get("/users/:userId/encryption-keys", getUserEncryptionKeys);

export { router };
