import express from "express";
import protectedRoute from "../../middleware/protected.js";
import { UsersController } from "./users.controller.js";

const router = express.Router();
const controller = new UsersController();

/** Client-reported avatar load failure telemetry. */
router.post(
  "/metrics/avatar-load-error",
  protectedRoute,
  controller.reportAvatarLoadError.bind(controller),
);

/** Observability snapshot for avatar/connection metrics. */
router.get("/metrics/avatars", protectedRoute, controller.avatarMetrics.bind(controller));

/**
 * @swagger
 * /users/{userId}/summary:
 *   get:
 *     summary: Get a lightweight public author/profile summary
 *     description: >
 *       Returns a sanitized author summary for the post author bottom sheet.
 *       Includes avatar, verification, headline, bio excerpt, connection state
 *       relative to the viewer, and mutual connection count. No private fields.
 *     tags: [Users]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: userId
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Author summary
 *       404:
 *         description: User not found
 */
router.get("/:userId/summary", protectedRoute, controller.summary.bind(controller));

export { router };
