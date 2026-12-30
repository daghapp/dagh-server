import express from "express";
import protectedRoute from "../middleware/protected.js";
import { requireAdult } from "../middleware/require-adult.js";
import { validate } from "../middleware/validation.js";
import { audioUpload, handleAudioUploadError } from "../middleware/audioUpload.js";
import {
  sendMessageSchema,
  sendVoiceNoteSchema,
  batchSendMessageSchema,
  blockUserSchema,
  reportUserSchema,
} from "../validator/messageValidation.js";
import {
  sendMessage,
  sendMessageBatch,
  sendVoiceNote,
  syncMessages,
  getNewMatches,
  getConversations,
  getMessages,
  markAsRead,
  markAsDelivered,
  blockUser,
  unblockUser,
  reportUser,
} from "../modules/messages/messages.controller.js";
import {
  addGroupMembers,
  createGroupConversation,
  getGroupConversation,
  removeGroupMember,
  sendGroupMessage,
} from "../modules/messages/group-chat.controller.js";

const router = express.Router();

router.use(protectedRoute);
// Chat is an adult-only surface: reject under-18 accounts server-side.
router.use(requireAdult("chat"));

/**
 * @swagger
 * /messages:
 *   post:
 *     summary: Send a text or media message to another user
 *     tags: [Messages]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - receiverId
 *             properties:
 *               receiverId:
 *                 type: string
 *                 format: uuid
 *               content:
 *                 type: string
 *                 description: Required when type is TEXT
 *                 minLength: 1
 *                 maxLength: 2000
 *               type:
 *                 type: string
 *                 enum: [TEXT, VOICE_NOTE, IMAGE, VIDEO]
 *                 default: TEXT
 *               mediaUrl:
 *                 type: string
 *                 format: uri
 *                 description: Required when type is IMAGE or VIDEO
 *               mediaDuration:
 *                 type: number
 *                 description: Duration in seconds (used for voice notes)
 *     responses:
 *       201:
 *         description: Message sent successfully
 *       400:
 *         description: Validation error (e.g. missing content for TEXT type)
 *       403:
 *         description: Users are blocked from communicating or are not mutually matched (`NOT_MATCHED`)
 *       500:
 *         description: Internal server error
 */
router.post("/", validate(sendMessageSchema), sendMessage);

/**
 * @swagger
 * /messages/batch:
 *   post:
 *     summary: Flush the offline message queue in one request
 *     description: >
 *       Each entry is the same shape as POST /messages with its own clientId.
 *       Results are returned per item (CREATED, DUPLICATE, SKIPPED, FAILED) so
 *       the app can keep only failures queued. At most 50 entries.
 *     tags: [Messages]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [messages]
 *             properties:
 *               messages:
 *                 type: array
 *                 maxItems: 50
 *                 items:
 *                   type: object
 *                   description: Same fields as POST /messages, plus clientId.
 *     responses:
 *       200:
 *         description: Per-item results and status counts
 *       400:
 *         description: Validation error
 *       500:
 *         description: Internal server error
 */
router.post("/batch", validate(batchSendMessageSchema), sendMessageBatch);

/**
 * @swagger
 * /messages/voice-note:
 *   post:
 *     summary: Upload and send a voice note audio message
 *     tags: [Messages]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         multipart/form-data:
 *           schema:
 *             type: object
 *             required:
 *               - receiverId
 *               - audio
 *               - mediaDuration
 *             properties:
 *               receiverId:
 *                 type: string
 *                 format: uuid
 *               mediaDuration:
 *                 type: integer
 *                 description: Duration in seconds
 *               audio:
 *                 type: string
 *                 format: binary
 *                 description: Audio file (MP3, M4A, WAV, AAC, OGG, WEBM). Max 15MB.
 *     responses:
 *       201:
 *         description: Voice note sent successfully
 *       400:
 *         description: Validation error or invalid audio file type
 *       403:
 *         description: Users are blocked from communicating or are not mutually matched (`NOT_MATCHED`)
 *       413:
 *         description: Audio file exceeds 15MB limit
 *       500:
 *         description: Internal server error
 */
router.post(
  "/voice-note",
  audioUpload.single("audio"),
  handleAudioUploadError,
  validate(sendVoiceNoteSchema),
  sendVoiceNote,
);

/**
 * @swagger
 * /messages/matches:
 *   get:
 *     summary: Get active user matches ("New Matches")
 *     tags: [Messages]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: List of new matches
 *       500:
 *         description: Internal server error
 */
router.get("/matches", getNewMatches);

/**
 * @swagger
 * /messages/conversations:
 *   get:
 *     summary: Get all conversations for authenticated user with unread counts
 *     tags: [Messages]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: List of conversations with unread counts, partner profiles, and online status
 *       500:
 *         description: Internal server error
 */
router.get("/conversations", getConversations);

/**
 * @swagger
 * /messages/conversations/{conversationId}:
 *   get:
 *     summary: Get all messages in a conversation
 *     tags: [Messages]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: conversationId
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *     responses:
 *       200:
 *         description: List of messages (also marks unread messages as read)
 *       404:
 *         description: Conversation not found
 *       500:
 *         description: Internal server error
 */
router.get("/conversations/:conversationId", getMessages);

/**
 * @swagger
 * /messages/sync:
 *   get:
 *     summary: Pull messages missed while offline
 *     description: >
 *       Returns sent and received messages created after `since`, oldest first.
 *       Cursor with the returned `nextSince` and repeat while `hasMore` is true.
 *     tags: [Messages]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: since
 *         schema: { type: string, format: date-time }
 *         description: ISO timestamp; omitted means from the beginning
 *       - in: query
 *         name: limit
 *         schema: { type: integer, minimum: 1, maximum: 500, default: 200 }
 *     responses:
 *       200:
 *         description: "{ messages, nextSince, hasMore }"
 *       400:
 *         description: Invalid since value
 *       500:
 *         description: Internal server error
 */
router.get("/sync", syncMessages);

/**
 * @swagger
 * /messages/{messageId}/read:
 *   patch:
 *     summary: Mark a message as read
 *     tags: [Messages]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: messageId
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *     responses:
 *       200:
 *         description: Message marked as read
 *       404:
 *         description: Message not found
 *       500:
 *         description: Internal server error
 */
router.patch("/:messageId/read", markAsRead);

/**
 * @swagger
 * /messages/{messageId}/delivered:
 *   patch:
 *     summary: Mark a received message as delivered
 *     description: Device-level acknowledgement; read state stays on /read.
 *     tags: [Messages]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: messageId
 *         required: true
 *         schema: { type: string, format: uuid }
 *     responses:
 *       200:
 *         description: Message marked delivered
 *       403:
 *         description: Not the receiver
 *       404:
 *         description: Message not found
 *       500:
 *         description: Internal server error
 */
router.patch("/:messageId/delivered", markAsDelivered);

/**
 * @swagger
 * /messages/block:
 *   post:
 *     summary: Block a user ("REPORT & BLOCK")
 *     tags: [Messages / Safety]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - blockedId
 *             properties:
 *               blockedId:
 *                 type: string
 *                 format: uuid
 *     responses:
 *       201:
 *         description: User blocked successfully
 *       400:
 *         description: Cannot block yourself
 *       500:
 *         description: Internal server error
 */
router.post("/block", validate(blockUserSchema), blockUser);

/**
 * @swagger
 * /messages/block/{blockedId}:
 *   delete:
 *     summary: Unblock a user
 *     tags: [Messages / Safety]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: blockedId
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *     responses:
 *       200:
 *         description: User unblocked successfully
 *       500:
 *         description: Internal server error
 */
router.delete("/block/:blockedId", unblockUser);

/**
 * @swagger
 * /messages/report:
 *   post:
 *     summary: Report a user for inappropriate behavior
 *     tags: [Messages / Safety]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - targetId
 *               - reason
 *             properties:
 *               targetId:
 *                 type: string
 *                 format: uuid
 *               reason:
 *                 type: string
 *                 minLength: 3
 *                 maxLength: 255
 *               details:
 *                 type: string
 *                 maxLength: 1000
 *     responses:
 *       201:
 *         description: Report submitted successfully
 *       400:
 *         description: Cannot report yourself
 *       500:
 *         description: Internal server error
 */
router.post("/report", validate(reportUserSchema), reportUser);

// Group chats (community)
router.post("/groups", createGroupConversation);
router.get("/groups/:conversationId", getGroupConversation);
router.post("/groups/:conversationId/members", addGroupMembers);
router.delete("/groups/:conversationId/members/:userId", removeGroupMember);
router.post("/groups/:conversationId/messages", sendGroupMessage);

export { router };
