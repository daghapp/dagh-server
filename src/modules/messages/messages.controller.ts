import { Request, Response } from "express";
import { prisma } from "../../config/index.js";
import { Server } from "socket.io";
import { ok, created, fail } from "../../helpers/response.js";
import { canUsersCommunicate, isUserBlocked } from "../../helpers/safety.js";
import { MessageType, type Prisma } from "../../../generated/prisma/client.js";
import { dispatchNotificationOutbox } from "../../helpers/pushNotifications.js";
import { recordCommunityEngagement } from "../community-connections/community-engagement-streak.service.js";

let io: Server;

export const setIoInstance = (ioInstance: Server) => {
  io = ioInstance;
};

export const getIoInstance = (): Server | undefined => {
  return io;
};

/**
 * Shared relation shape for a message returned to clients. Kept in one place so
 * a retried send returns exactly the same payload as the original.
 */
const messageInclude = {
  sender: {
    select: {
      id: true,
      fullName: true,
      email: true,
      profile: { select: { bio_profile_image_url: true, profileUrl: true } },
    },
  },
  receiver: {
    select: {
      id: true,
      fullName: true,
      email: true,
      profile: { select: { bio_profile_image_url: true, profileUrl: true } },
    },
  },
} as const;

function clientIdFrom(body: unknown): string | undefined {
  const value = (body as { clientId?: unknown } | null)?.clientId;
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

type MessageWithUsers = Prisma.MessageGetPayload<{ include: typeof messageInclude }>;

export type DeliverMessageInput = {
  senderId: string;
  receiverId: string;
  content?: string | null;
  type?: MessageType;
  mediaUrl?: string | null;
  mediaDuration?: number | null;
  ciphertext?: string | null;
  nonce?: string | null;
  aad?: string | null;
  encryptionVersion?: number | null;
  clientId?: string | null;
};

export type DeliverMessageResult =
  | { status: "CREATED" | "DUPLICATE"; message: MessageWithUsers }
  | { status: "SKIPPED"; error: { code: string; message: string } };

/**
 * The one send path shared by REST sends, voice notes, and the offline batch
 * flush. Writes the message, conversation update, and push outbox row
 * atomically. Idempotent on (senderId, clientId) so a retry is a no-op.
 */
export async function deliverMessage(input: DeliverMessageInput): Promise<DeliverMessageResult> {
  const { senderId, receiverId, clientId } = input;

  if (await isUserBlocked(senderId, receiverId)) {
    return {
      status: "SKIPPED",
      error: {
        code: "USER_BLOCKED",
        message: "Cannot send message. Communication is blocked between users.",
      },
    };
  }
  if (!(await canUsersCommunicate(senderId, receiverId))) {
    return {
      status: "SKIPPED",
      error: {
        code: "NOT_MATCHED",
        message: "You must be matched or connected to chat with this user",
      },
    };
  }

  // Offline queue retry: the same clientId returns the original message
  // instead of creating a duplicate.
  if (clientId) {
    const existing = await prisma.message.findUnique({
      where: { senderId_clientId: { senderId, clientId } },
      include: messageInclude,
    });
    if (existing) return { status: "DUPLICATE", message: existing };
  }

  const type = input.type ?? MessageType.TEXT;
  const encrypted = input.encryptionVersion !== undefined && input.encryptionVersion !== null;
  const previewContent = encrypted
    ? "🔒 Encrypted message"
    : type === MessageType.VOICE_NOTE
      ? "🎵 Voice message"
      : type === MessageType.IMAGE
        ? "📷 Photo"
        : type === MessageType.VIDEO
          ? "🎥 Video"
          : input.content || "Media message";

  try {
    const { message } = await prisma.$transaction(async (tx) => {
      let conversation = await tx.conversation.findFirst({
        where: {
          AND: [{ participants: { has: senderId } }, { participants: { has: receiverId } }],
        },
      });

      if (!conversation) {
        conversation = await tx.conversation.create({
          data: {
            participants: [senderId, receiverId],
            lastMessage: previewContent,
            lastMessageAt: new Date(),
          },
        });
      } else {
        await tx.conversation.update({
          where: { id: conversation.id },
          data: { lastMessage: previewContent, lastMessageAt: new Date() },
        });
      }

      const createdMessage = await tx.message.create({
        data: {
          conversationId: conversation.id,
          senderId,
          receiverId,
          content: encrypted ? null : input.content || null,
          ciphertext: input.ciphertext || null,
          nonce: input.nonce || null,
          aad: input.aad || null,
          encryptionVersion: encrypted ? Number(input.encryptionVersion) : null,
          type,
          mediaUrl: input.mediaUrl || null,
          mediaDuration: input.mediaDuration ? Number(input.mediaDuration) : null,
          clientId: clientId ?? null,
        },
        include: messageInclude,
      });

      await tx.notificationOutbox.create({
        data: {
          eventType: "MESSAGE_CREATED",
          aggregateId: createdMessage.id,
          recipientUserId: receiverId,
          payload: {
            messageId: createdMessage.id,
            conversationId: conversation.id,
            senderId,
          },
        },
      });

      return { message: createdMessage };
    });

    if (io) {
      io.to(`user:${receiverId}`).emit("new_message", message);
      io.to(`user:${senderId}`).emit("message_sent", message);
    }
    // Community engagement streak (accepted connections only). Best-effort.
    void recordCommunityEngagement(senderId, receiverId).catch((error) => {
      console.error("[streak] message engagement record failed:", error);
    });
    return { status: "CREATED", message };
  } catch (error) {
    // A concurrent retry lost the unique race; return the winner.
    if ((error as { code?: string }).code === "P2002" && clientId) {
      const existing = await prisma.message.findUnique({
        where: { senderId_clientId: { senderId, clientId } },
        include: messageInclude,
      });
      if (existing) return { status: "DUPLICATE", message: existing };
    }
    throw error;
  }
}

function dispatchAfterSend(): void {
  // Best-effort immediate dispatch; the cron worker is the durable fallback.
  dispatchNotificationOutbox().catch((error) => {
    console.error("[outbox] fast dispatch error:", error);
  });
}

/**
 * Send a text or media message.
 * Writes the message, conversation update, and push outbox rows atomically,
 * then returns the created message.
 */
export const sendMessage = async (req: Request, res: Response) => {
  try {
    const result = await deliverMessage({
      senderId: req.user!.id,
      receiverId: req.body.receiverId,
      content: req.body.content,
      type: req.body.type as MessageType | undefined,
      mediaUrl: req.body.mediaUrl,
      mediaDuration: req.body.mediaDuration,
      ciphertext: req.body.ciphertext,
      nonce: req.body.nonce,
      aad: req.body.aad,
      encryptionVersion: req.body.encryptionVersion,
      clientId: clientIdFrom(req.body) ?? null,
    });

    if (result.status === "SKIPPED") {
      return result.error.code === "USER_BLOCKED"
        ? fail(res, 403, result.error.message)
        : fail(res, 403, result.error);
    }

    dispatchAfterSend();
    return result.status === "DUPLICATE"
      ? ok(res, { ...result.message, notification: { status: "DUPLICATE" } })
      : created(res, { ...result.message, notification: { status: "QUEUED" } });
  } catch (error) {
    console.error("Send message error:", error);
    return fail(res, 500, "Failed to send message");
  }
};

/**
 * Upload and send a Voice Note audio message.
 */
export const sendVoiceNote = async (req: Request, res: Response) => {
  try {
    if (!req.file || !req.file.path) {
      return fail(res, 400, "Voice note audio file is required");
    }

    const result = await deliverMessage({
      senderId: req.user!.id,
      receiverId: req.body.receiverId,
      type: MessageType.VOICE_NOTE,
      mediaUrl: req.file.path,
      mediaDuration: req.body.mediaDuration ? parseInt(req.body.mediaDuration, 10) : 0,
      clientId: clientIdFrom(req.body) ?? null,
    });

    if (result.status === "SKIPPED") {
      return result.error.code === "USER_BLOCKED"
        ? fail(res, 403, "Cannot send voice note. User is blocked.")
        : fail(res, 403, result.error);
    }

    dispatchAfterSend();
    return result.status === "DUPLICATE"
      ? ok(res, { ...result.message, notification: { status: "DUPLICATE" } })
      : created(res, { ...result.message, notification: { status: "QUEUED" } });
  } catch (error) {
    console.error("Send voice note error:", error);
    return fail(res, 500, "Failed to send voice note");
  }
};

/**
 * Flush the offline queue in one request. Each entry has the same shape as
 * POST /messages (receiverId plus content/media/encryption fields and a
 * clientId). Per-item results let the app keep only the failures queued.
 */
export const sendMessageBatch = async (req: Request, res: Response) => {
  try {
    const senderId = req.user!.id;
    const entries = (req.body?.messages ?? []) as Array<Record<string, unknown>>;
    const results: Array<Record<string, unknown>> = [];

    for (const entry of entries) {
      const clientId = clientIdFrom(entry) ?? null;
      try {
        const result = await deliverMessage({
          senderId,
          receiverId: String(entry.receiverId),
          content: entry.content as string | undefined,
          type: entry.type as MessageType | undefined,
          mediaUrl: entry.mediaUrl as string | undefined,
          mediaDuration: entry.mediaDuration as number | undefined,
          ciphertext: entry.ciphertext as string | undefined,
          nonce: entry.nonce as string | undefined,
          aad: entry.aad as string | undefined,
          encryptionVersion: entry.encryptionVersion as number | undefined,
          clientId,
        });

        results.push(
          result.status === "SKIPPED"
            ? { clientId, status: "SKIPPED", error: result.error }
            : {
                clientId,
                status: result.status,
                messageId: result.message.id,
                message: result.message,
              },
        );
      } catch (error) {
        console.error("[messages] batch item failed:", error);
        results.push({
          clientId,
          status: "FAILED",
          error: { code: "SEND_FAILED", message: "Failed to send" },
        });
      }
    }

    dispatchAfterSend();
    const counts = results.reduce<Record<string, number>>((acc, row) => {
      const status = String(row.status);
      acc[status] = (acc[status] ?? 0) + 1;
      return acc;
    }, {});

    return ok(res, { results, counts });
  } catch (error) {
    console.error("Batch send error:", error);
    return fail(res, 500, "Failed to send messages");
  }
};

/**
 * Pull everything missed while offline. Cursor by createdAt (ascending), so
 * the app can call repeatedly with the returned nextSince until hasMore is
 * false. Covers both sent and received messages.
 */
export const syncMessages = async (req: Request, res: Response) => {
  try {
    const userId = req.user!.id;
    const sinceParam = typeof req.query.since === "string" ? req.query.since : undefined;
    const since = sinceParam ? new Date(sinceParam) : new Date(0);
    if (Number.isNaN(since.getTime())) {
      return fail(res, 400, "since must be an ISO date");
    }

    const rawLimit = Number(req.query.limit ?? 200);
    const limit = Number.isFinite(rawLimit)
      ? Math.min(Math.max(Math.trunc(rawLimit), 1), 500)
      : 200;

    const messages = await prisma.message.findMany({
      where: {
        OR: [{ senderId: userId }, { receiverId: userId }],
        createdAt: { gt: since },
      },
      orderBy: { createdAt: "asc" },
      take: limit,
      include: messageInclude,
    });

    const nextSince = messages.length
      ? messages[messages.length - 1].createdAt.toISOString()
      : since.toISOString();

    return ok(res, { messages, nextSince, hasMore: messages.length === limit });
  } catch (error) {
    console.error("Sync messages error:", error);
    return fail(res, 500, "Failed to sync messages");
  }
};

/**
 * Mark a received message as delivered (the device got it, even if the user
 * has not read it). Read state stays on PATCH /:messageId/read.
 */
export const markAsDelivered = async (req: Request, res: Response) => {
  try {
    const userId = req.user!.id;
    const messageId = req.params.messageId as string;

    const existing = await prisma.message.findUnique({
      where: { id: messageId },
      select: { receiverId: true, deliveredAt: true },
    });
    if (!existing) return fail(res, 404, "Message not found");
    if (existing.receiverId !== userId) {
      return fail(res, 403, "You are not the receiver of this message");
    }

    const message = existing.deliveredAt
      ? await prisma.message.findUnique({ where: { id: messageId } })
      : await prisma.message.update({
          where: { id: messageId },
          data: { deliveredAt: new Date() },
        });
    return ok(res, message);
  } catch (error) {
    console.error("Mark delivered error:", error);
    return fail(res, 500, "Failed to mark message as delivered");
  }
};

/**
 * Get active matches ("New Matches" section)
 * TODO: No endpoint exists to create UserMatch records. Add a matching/swipe
 * feature or remove this endpoint if matches are created externally.
 */
export const getNewMatches = async (req: Request, res: Response) => {
  try {
    const userId = req.user!.id;

    const matches = await prisma.userMatch.findMany({
      where: {
        OR: [{ userId }, { matchedId: userId }],
        status: "MATCHED",
      },
      include: {
        user: {
          select: {
            id: true,
            fullName: true,
            email: true,
            profile: { select: { bio_profile_image_url: true, profileUrl: true } },
          },
        },
        matched: {
          select: {
            id: true,
            fullName: true,
            email: true,
            profile: { select: { bio_profile_image_url: true, profileUrl: true } },
          },
        },
      },
      orderBy: { createdAt: "desc" },
    });

    const formattedMatches = matches.map((m) => {
      const isSelfUser = m.userId === userId;
      const targetUser = isSelfUser ? m.matched : m.user;
      return {
        matchId: m.id,
        createdAt: m.createdAt,
        user: targetUser,
      };
    });

    return ok(res, formattedMatches);
  } catch (error) {
    console.error("Get matches error:", error);
    return fail(res, 500, "Failed to fetch matches");
  }
};

/**
 * Get all conversations for current user with details & unread badge count
 */
export const getConversations = async (req: Request, res: Response) => {
  try {
    const userId = req.user!.id;

    // Get list of blocked user IDs
    const blocks = await prisma.userBlock.findMany({
      where: {
        OR: [{ blockerId: userId }, { blockedId: userId }],
      },
      take: 500,
    });

    const blockedUserIds = new Set(
      blocks.map((b) => (b.blockerId === userId ? b.blockedId : b.blockerId)),
    );

    const conversations = await prisma.conversation.findMany({
      where: { participants: { has: userId } },
      orderBy: { lastMessageAt: "desc" },
      take: 100,
      include: { participantsRows: { where: { leftAt: null }, select: { userId: true } } },
    });

    const filteredConversations = conversations.filter((conv) => {
      if ((conv as any).type === "GROUP") return true;
      const otherId = conv.participants.find((p) => p !== userId) ?? "";
      return !blockedUserIds.has(otherId);
    });

    const otherParticipantIds = filteredConversations
      .filter((conv) => (conv as any).type !== "GROUP")
      .map((conv) => conv.participants.find((p) => p !== userId) ?? "")
      .filter(Boolean);

    const [users, profiles] = await Promise.all([
      prisma.user.findMany({
        where: { id: { in: otherParticipantIds } },
        select: { id: true, fullName: true, email: true, lastActiveAt: true },
      }),
      prisma.userProfile.findMany({
        where: { userId: { in: otherParticipantIds } },
        select: { userId: true, profileUrl: true, bio_profile_image_url: true },
      }),
    ]);

    const conversationIds = filteredConversations.map((c) => c.id);

    const unreadCounts = await prisma.message.groupBy({
      by: ["conversationId"],
      where: {
        conversationId: { in: conversationIds },
        receiverId: userId,
        isRead: false,
      },
      _count: { id: true },
    });

    const unreadMap = new Map(unreadCounts.map((row) => [row.conversationId, row._count.id]));

    const userMap = new Map(users.map((u) => [u.id, u]));
    const profileMap = new Map(profiles.map((p) => [p.userId, p]));

    const conversationsWithDetails = filteredConversations.map((conv) => {
      const isGroup = (conv as any).type === "GROUP";
      const otherParticipantId = isGroup ? "" : (conv.participants.find((p) => p !== userId) ?? "");
      return {
        ...conv,
        isGroup,
        unreadCount: unreadMap.get(conv.id) ?? 0,
        otherUser: isGroup ? null : (userMap.get(otherParticipantId) ?? null),
        profile: isGroup ? null : (profileMap.get(otherParticipantId) ?? null),
        memberCount: isGroup
          ? ((conv as any).participantsRows?.length ?? conv.participants.length)
          : 2,
      };
    });

    return ok(res, conversationsWithDetails);
  } catch (error) {
    console.error("Get conversations error:", error);
    return fail(res, 500, "Failed to fetch conversations");
  }
};

/**
 * Get all messages in a conversation
 */
export const getMessages = async (req: Request, res: Response) => {
  try {
    const userId = req.user!.id;
    const conversationId = req.params.conversationId as string;

    const conversation = await prisma.conversation.findFirst({
      where: { id: conversationId, participants: { has: userId } },
    });

    if (!conversation) {
      return fail(res, 404, "Conversation not found");
    }

    const messages = await prisma.message.findMany({
      where: { conversationId },
      orderBy: { createdAt: "asc" },
      take: 200,
      include: {
        sender: {
          select: {
            id: true,
            fullName: true,
            email: true,
            profile: { select: { bio_profile_image_url: true, profileUrl: true } },
          },
        },
        receiver: {
          select: {
            id: true,
            fullName: true,
            email: true,
            profile: { select: { bio_profile_image_url: true, profileUrl: true } },
          },
        },
      },
    });

    // Mark unread messages received by current user as read
    await prisma.message.updateMany({
      where: { conversationId, receiverId: userId, isRead: false },
      data: { isRead: true, readAt: new Date() },
    });

    return ok(res, messages);
  } catch (error) {
    console.error("Get messages error:", error);
    return fail(res, 500, "Failed to fetch messages");
  }
};

/**
 * Mark a single message as read
 */
export const markAsRead = async (req: Request, res: Response) => {
  try {
    const userId = req.user!.id;
    const messageId = req.params.messageId as string;

    const existing = await prisma.message.findUnique({
      where: { id: messageId },
      select: { receiverId: true },
    });

    if (!existing) {
      return fail(res, 404, "Message not found");
    }

    if (existing.receiverId !== userId) {
      return fail(res, 403, "You are not the receiver of this message");
    }

    const message = await prisma.message.update({
      where: { id: messageId, receiverId: userId },
      data: { isRead: true, readAt: new Date() },
    });

    return ok(res, message);
  } catch (_error) {
    return fail(res, 500, "Failed to mark message as read");
  }
};

/**
 * Block a user ("REPORT & BLOCK")
 */
export const blockUser = async (req: Request, res: Response) => {
  try {
    const blockerId = req.user!.id;
    const { blockedId } = req.body;

    if (blockerId === blockedId) {
      return fail(res, 400, "You cannot block yourself");
    }

    const block = await prisma.userBlock.upsert({
      where: {
        blockerId_blockedId: { blockerId, blockedId },
      },
      create: { blockerId, blockedId },
      update: {},
    });

    return created(res, block, "User blocked successfully");
  } catch (error) {
    console.error("Block user error:", error);
    return fail(res, 500, "Failed to block user");
  }
};

/**
 * Unblock a user
 */
export const unblockUser = async (req: Request, res: Response) => {
  try {
    const blockerId = req.user!.id;
    const { blockedId } = req.params;

    await prisma.userBlock.deleteMany({
      where: { blockerId, blockedId: blockedId as string },
    });

    return ok(res, null, "User unblocked successfully");
  } catch (error) {
    console.error("Unblock user error:", error);
    return fail(res, 500, "Failed to unblock user");
  }
};

/**
 * Report a user ("SAFETY TIPS & REPORT")
 */
export const reportUser = async (req: Request, res: Response) => {
  try {
    const reporterId = req.user!.id;
    const { targetId, reason, details } = req.body;

    if (reporterId === targetId) {
      return fail(res, 400, "You cannot report yourself");
    }

    const report = await prisma.userReport.create({
      data: {
        reporterId,
        targetId,
        reason,
        details: details || null,
      },
    });

    return created(res, report, "User reported successfully");
  } catch (error) {
    console.error("Report user error:", error);
    return fail(res, 500, "Failed to report user");
  }
};
