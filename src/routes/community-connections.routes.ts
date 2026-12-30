import express from "express";
import protectedRoute from "../middleware/protected.js";
import { CommunityConnectionController } from "../modules/community-connections/community-connection.controller.js";

// ─────────────────────────────────────────
// Community connections — mounted at /community/connections
//
// The non-dating social graph behind community chat and calls. Discovery comes
// from synced phonebook contacts; a connection must be requested and accepted
// before messaging/calling unlocks.
// ─────────────────────────────────────────

const router = express.Router();
const controller = new CommunityConnectionController();

router.use(protectedRoute);

/**
 * @swagger
 * /community/connections/discover:
 *   get:
 *     summary: People from your phonebook who are on the app
 *     description: >
 *       Contact-book matches with the current connection state. No dating
 *       fields are returned. Use `canChat` to decide whether to show
 *       "Start Chat", otherwise "Connect", "Requested", or "Accept".
 *     tags: [Community]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Discovered contacts with connection state
 *       500:
 *         description: Internal server error
 */
router.get("/discover", controller.discover.bind(controller));

/**
 * @swagger
 * /community/connections:
 *   get:
 *     summary: List your community connections
 *     tags: [Community]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: status
 *         schema:
 *           type: string
 *           enum: [PENDING, ACCEPTED, DECLINED, BLOCKED]
 *         description: Filter by status (omit for all)
 *     responses:
 *       200:
 *         description: Connections with the other member and direction
 *       400:
 *         description: Invalid status
 *       500:
 *         description: Internal server error
 */
router.get("/", controller.list.bind(controller));

/**
 * @swagger
 * /community/connections/request:
 *   post:
 *     summary: Request a community connection
 *     description: >
 *       Creates a pending request, or accepts it immediately when the other
 *       member already requested you. Relationship is a label only
 *       (FRIEND, FAMILY, BUSINESS, OTHER) and carries no dating meaning.
 *     tags: [Community]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [targetId]
 *             properties:
 *               targetId:
 *                 type: string
 *                 format: uuid
 *               relationship:
 *                 type: string
 *                 enum: [FRIEND, FAMILY, BUSINESS, OTHER]
 *                 default: OTHER
 *     responses:
 *       201:
 *         description: Request handled (`outcome` says REQUESTED, ACCEPTED, ALREADY_REQUESTED, or ALREADY_CONNECTED)
 *       400:
 *         description: Missing targetId or self-connection
 *       403:
 *         description: USER_BLOCKED
 *       404:
 *         description: TARGET_NOT_FOUND
 *       500:
 *         description: Internal server error
 */
router.post("/request", controller.request.bind(controller));

/**
 * @swagger
 * /community/connections/{id}/respond:
 *   post:
 *     summary: Accept or decline a connection request
 *     tags: [Community]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string, format: uuid }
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
 *               relationship:
 *                 type: string
 *                 enum: [FRIEND, FAMILY, BUSINESS, OTHER]
 *                 description: Optional relabel while responding
 *     responses:
 *       200:
 *         description: Connection updated
 *       400:
 *         description: Invalid action or relationship
 *       404:
 *         description: CONNECTION_NOT_FOUND
 *       409:
 *         description: CONNECTION_NOT_PENDING
 *       500:
 *         description: Internal server error
 */
router.post("/:id/respond", controller.respond.bind(controller));

/**
 * @swagger
 * /community/connections/{id}/streak:
 *   get:
 *     summary: Get engagement streak for a connection
 *     description: Returns the mutual daily engagement streak for an accepted connection.
 *     tags: [Community]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string, format: uuid }
 *     responses:
 *       200:
 *         description: Streak summary
 *       404:
 *         description: Connection not found
 */
router.get("/:id/streak", controller.streak.bind(controller));

/**
 * @swagger
 * /community/connections/{id}:
 *   delete:
 *     summary: Remove a connection (either side)
 *     tags: [Community]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string, format: uuid }
 *     responses:
 *       200:
 *         description: Connection removed
 *       404:
 *         description: Connection not found
 *       500:
 *         description: Internal server error
 */
router.delete("/:id", controller.remove.bind(controller));

export { router };
