import express from "express";
import protectedRoute from "../../middleware/protected.js";
import { ConnectionsController } from "./connections.controller.js";

const router = express.Router();
const controller = new ConnectionsController();

/**
 * @swagger
 * /connections/requests:
 *   post:
 *     summary: Create a connection request
 *     description: >
 *       Idempotent creation of a community connection request. Validates self/block
 *       rules and returns 409 with the existing state if already pending/connected.
 *     tags: [Connections]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [targetUserId]
 *             properties:
 *               targetUserId:
 *                 type: string
 *               note:
 *                 type: string
 *                 description: Optional note (accepted but not persisted by all clients)
 *               relationship:
 *                 type: string
 *                 enum: [FRIEND, FAMILY, BUSINESS, OTHER]
 *     responses:
 *       201:
 *         description: Request created or accepted
 *       409:
 *         description: Already pending/connected
 */
router.post("/requests", protectedRoute, controller.createRequest.bind(controller));

/**
 * @swagger
 * /connections/requests/{requestId}/respond:
 *   post:
 *     summary: Accept or decline a connection request
 *     tags: [Connections]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: requestId
 *         required: true
 *         schema:
 *           type: string
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [action]
 *             properties:
 *               action:
 *                 type: string
 *                 enum: [ACCEPT, DECLINE]
 *     responses:
 *       200:
 *         description: Connection updated
 */
router.post("/requests/:requestId/respond", protectedRoute, controller.respond.bind(controller));

/**
 * @swagger
 * /connections/{userId}:
 *   delete:
 *     summary: Withdraw pending request or remove connection
 *     tags: [Connections]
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
 *         description: Connection removed
 *       404:
 *         description: Connection not found
 */
router.delete("/:userId", protectedRoute, controller.removeByUser.bind(controller));

export { router };
