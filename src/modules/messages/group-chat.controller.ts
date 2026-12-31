import { Request, Response } from "express";
import { prisma } from "../../config/index.js";
import { created, fail, ok } from "../../helpers/response.js";
import { canUsersCommunicate, isUserBlocked } from "../../helpers/safety.js";
import { MessageType } from "../../../generated/prisma/client.js";
import { getIoInstance } from "./messages.controller.js";
import { dispatchNotificationOutbox } from "../../helpers/pushNotifications.js";
import { recordCommunityEngagement } from "../community-connections/community-engagement-streak.service.js";

const MAX_GROUP_MEMBERS = 50;

function asString(v: unknown): string {
  return typeof v === "string" ? v.trim() : "";
}

async function ensureGroupMember(conversationId: string, userId: string) {
  const member = await prisma.conversationParticipant.findUnique({
    where: { conversationId_userId: { conversationId, userId } },
  });
  if (!member || member.leftAt) return null;
  return member;
}

async function activeGroupMembers(conversationId: string) {
  return prisma.conversationParticipant.findMany({
    where: { conversationId, leftAt: null },
    include: { user: { select: { id: true, fullName: true, profileImageUrl: true } } },
    orderBy: { joinedAt: "asc" },
  });
}

export const createGroupConversation = async (req: Request, res: Response) => {
  try {
    const userId = req.user!.id;
    const name = asString(req.body?.name);
    const memberIdsRaw: unknown[] = Array.isArray(req.body?.memberIds) ? req.body.memberIds : [];
    const memberIds: string[] = Array.from(
      new Set(
        memberIdsRaw.filter(
          (x): x is string => typeof x === "string" && x.length > 0 && x !== userId,
        ),
      ),
    );

    if (!name) return fail(res, 400, "name is required");
    if (memberIds.length < 1) return fail(res, 400, "At least one other member is required");
    if (memberIds.length + 1 > MAX_GROUP_MEMBERS)
      return fail(res, 400, `Max ${MAX_GROUP_MEMBERS} members`);

    // only allow people the user can communicate with / accepted connections
    for (const memberId of memberIds) {
      if (await isUserBlocked(userId, memberId)) return fail(res, 403, "Cannot add a blocked user");
      const allowed = await canUsersCommunicate(userId, memberId);
      if (!allowed) return fail(res, 403, "You can only add connected/matched users to a group");
    }

    const participants: string[] = [userId, ...memberIds];
    const conversation = await prisma.conversation.create({
      data: {
        type: "GROUP",
        name,
        createdById: userId,
        participants,
        participantsRows: {
          create: [
            { userId, role: "OWNER" as const },
            ...memberIds.map((id) => ({ userId: id, role: "MEMBER" as const })),
          ],
        },
      },
      include: { participantsRows: { where: { leftAt: null } } },
    });

    return created(res, conversation);
  } catch (error) {
    console.error("[group-chat] create error:", error);
    return fail(res, 500, "Failed to create group");
  }
};

export const getGroupConversation = async (req: Request, res: Response) => {
  try {
    const userId = req.user!.id;
    const conversationId = String(req.params.conversationId);
    const member = await ensureGroupMember(conversationId, userId);
    if (!member) return fail(res, 404, "Group not found");
    const conversation = await prisma.conversation.findUnique({
      where: { id: conversationId },
      include: {
        participantsRows: {
          where: { leftAt: null },
          include: { user: { select: { id: true, fullName: true, profileImageUrl: true } } },
        },
      },
    });
    if (!conversation || (conversation as any).type !== "GROUP")
      return fail(res, 404, "Group not found");
    return ok(res, conversation);
  } catch (error) {
    console.error("[group-chat] get error:", error);
    return fail(res, 500, "Failed to fetch group");
  }
};

export const addGroupMembers = async (req: Request, res: Response) => {
  try {
    const userId = req.user!.id;
    const conversationId = String(req.params.conversationId);
    const member = await ensureGroupMember(conversationId, userId);
    if (!member || (member.role !== "OWNER" && member.role !== "ADMIN"))
      return fail(res, 403, "Not allowed");

    const memberIdsRaw: unknown[] = Array.isArray(req.body?.memberIds) ? req.body.memberIds : [];
    const memberIds: string[] = Array.from(
      new Set(memberIdsRaw.filter((x): x is string => typeof x === "string" && x.length > 0)),
    );
    if (memberIds.length === 0) return fail(res, 400, "memberIds required");

    const conv = await prisma.conversation.findUnique({
      where: { id: conversationId },
      include: { participantsRows: { where: { leftAt: null } } },
    });
    if (!conv || conv.type !== "GROUP") return fail(res, 404, "Group not found");
    if (conv.participantsRows.length + memberIds.length > MAX_GROUP_MEMBERS)
      return fail(res, 400, `Max ${MAX_GROUP_MEMBERS} members`);

    for (const memberId of memberIds) {
      if (await isUserBlocked(userId, memberId)) return fail(res, 403, "Cannot add a blocked user");
      const allowed = await canUsersCommunicate(userId, memberId);
      if (!allowed) return fail(res, 403, "You can only add connected/matched users");
    }

    await prisma.$transaction(async (tx) => {
      for (const memberId of memberIds) {
        await tx.conversationParticipant.upsert({
          where: { conversationId_userId: { conversationId, userId: memberId } },
          update: { leftAt: null, role: "MEMBER", joinedAt: new Date() },
          create: { conversationId, userId: memberId, role: "MEMBER" },
        });
      }
      const active = await tx.conversationParticipant.findMany({
        where: { conversationId, leftAt: null },
        select: { userId: true },
      });
      await tx.conversation.update({
        where: { id: conversationId },
        data: { participants: active.map((p) => p.userId) },
      });
    });

    return ok(res, await activeGroupMembers(conversationId));
  } catch (error) {
    console.error("[group-chat] add members error:", error);
    return fail(res, 500, "Failed to add members");
  }
};

export const removeGroupMember = async (req: Request, res: Response) => {
  try {
    const userId = req.user!.id;
    const conversationId = String(req.params.conversationId);
    const targetId = String(req.params.userId);
    const me = await ensureGroupMember(conversationId, userId);
    if (!me) return fail(res, 404, "Group not found");
    if (me.role !== "OWNER" && me.role !== "ADMIN" && userId !== targetId)
      return fail(res, 403, "Not allowed");

    await prisma.$transaction(async (tx) => {
      await tx.conversationParticipant.updateMany({
        where: { conversationId, userId: targetId, leftAt: null },
        data: { leftAt: new Date() },
      });
      const active = await tx.conversationParticipant.findMany({
        where: { conversationId, leftAt: null },
        select: { userId: true },
      });
      await tx.conversation.update({
        where: { id: conversationId },
        data: { participants: active.map((p) => p.userId) },
      });
    });
    return ok(res, { removed: true });
  } catch (error) {
    console.error("[group-chat] remove member error:", error);
    return fail(res, 500, "Failed to remove member");
  }
};

export const sendGroupMessage = async (req: Request, res: Response) => {
  try {
    const senderId = req.user!.id;
    const conversationId = String(req.params.conversationId);
    const me = await ensureGroupMember(conversationId, senderId);
    if (!me) return fail(res, 404, "Group not found");

    const content = typeof req.body?.content === "string" ? req.body.content : null;
    const type = (req.body?.type as MessageType) ?? MessageType.TEXT;
    const mediaUrl = typeof req.body?.mediaUrl === "string" ? req.body.mediaUrl : null;
    const clientId =
      typeof req.body?.clientId === "string" && req.body.clientId.trim()
        ? req.body.clientId.trim()
        : null;

    if (clientId) {
      const existing = await prisma.message.findUnique({
        where: { senderId_clientId: { senderId, clientId } },
      });
      if (existing) return ok(res, { ...existing, status: "DUPLICATE" });
    }

    const members = await prisma.conversationParticipant.findMany({
      where: { conversationId, leftAt: null },
      select: { userId: true },
    });
    const recipients = members.map((m) => m.userId).filter((id) => id !== senderId);
    if (recipients.length === 0) return fail(res, 400, "No recipients in group");

    const previewContent =
      type === MessageType.VOICE_NOTE
        ? "🎵 Voice message"
        : type === MessageType.IMAGE
          ? "📷 Photo"
          : type === MessageType.VIDEO
            ? "🎥 Video"
            : content || "Media message";

    const message = await prisma.$transaction(async (tx) => {
      const msg = await tx.message.create({
        data: {
          conversationId,
          senderId,
          receiverId: null,
          content,
          type,
          mediaUrl,
          clientId,
        },
        include: {
          sender: {
            select: {
              id: true,
              fullName: true,
              email: true,
              profile: { select: { bio_profile_image_url: true, profileUrl: true } },
            },
          },
        },
      });
      await tx.conversation.update({
        where: { id: conversationId },
        data: { lastMessage: previewContent, lastMessageAt: new Date() },
      });
      for (const recipientUserId of recipients) {
        await tx.notificationOutbox.create({
          data: {
            eventType: "MESSAGE_CREATED",
            aggregateId: msg.id,
            recipientUserId,
            payload: { messageId: msg.id, conversationId, senderId, group: true },
          },
        });
      }
      return msg;
    });

    const io = getIoInstance();
    if (io) {
      for (const recipientId of recipients)
        io.to(`user:${recipientId}`).emit("new_message", message);
      io.to(`user:${senderId}`).emit("message_sent", message);
    }

    // streaks for each connected pair (best-effort)
    for (const recipientId of recipients) {
      void recordCommunityEngagement(senderId, recipientId).catch(() => {});
    }

    dispatchNotificationOutbox().catch(() => {});
    return created(res, message);
  } catch (error) {
    console.error("[group-chat] send error:", error);
    return fail(res, 500, "Failed to send group message");
  }
};
