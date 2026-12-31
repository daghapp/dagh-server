import { Request, Response } from "express";
import crypto from "crypto";
import { prisma } from "../../config/index.js";
import { created, fail, ok } from "../../helpers/response.js";
import { getIoInstance } from "./calls.controller.js";
import { recordCommunityEngagement } from "../community-connections/community-engagement-streak.service.js";

async function getGroupConversationForUser(conversationId: string, userId: string) {
  const conv = await prisma.conversation.findUnique({
    where: { id: conversationId },
    include: { participantsRows: { where: { leftAt: null } } },
  });
  if (!conv || conv.type !== "GROUP") return null;
  const isMember = conv.participantsRows.some((p) => p.userId === userId);
  if (!isMember) return null;
  return conv;
}

export const initiateGroupCall = async (req: Request, res: Response) => {
  try {
    const callerId = req.user!.id;
    const conversationId = String(req.body?.conversationId || "");
    const callType = (req.body?.callType === "VIDEO" ? "VIDEO" : "VOICE") as "VOICE" | "VIDEO";
    if (!conversationId) return fail(res, 400, "conversationId is required");

    const conv = await getGroupConversationForUser(conversationId, callerId);
    if (!conv) return fail(res, 404, "Group not found");

    const memberIds = conv.participantsRows.map((p) => p.userId);
    const recipients = memberIds.filter((id) => id !== callerId);
    if (recipients.length === 0) return fail(res, 400, "No other members in group");

    const now = new Date();
    const expiresAt = new Date(now.getTime() + 45_000);
    const roomId = `group-call-${crypto.randomUUID()}`;

    const call = await prisma.call.create({
      data: {
        roomId,
        callerId,
        receiverId: null,
        conversationId,
        isGroup: true,
        callType,
        status: "RINGING",
        ringingAt: now,
        expiresAt,
        participants: {
          create: memberIds.map((userId) => ({
            userId,
            status: userId === callerId ? "JOINED" : "RINGING",
            joinedAt: userId === callerId ? now : null,
          })),
        },
      },
      include: { participants: true },
    });

    const io = getIoInstance();
    if (io) {
      const payload = {
        callId: call.id,
        roomId: call.roomId,
        conversationId,
        callType,
        isGroup: true,
        callerId,
        status: "RINGING",
        createdAt: call.createdAt.toISOString(),
      };
      for (const recipientId of recipients)
        io.to(`user:${recipientId}`).emit("call.incoming", payload);
      io.to(`user:${callerId}`).emit("call.ringing", payload);
    }

    return created(res, call);
  } catch (error) {
    console.error("[group-calls] initiate error:", error);
    return fail(res, 500, "Failed to initiate group call");
  }
};

export const joinGroupCall = async (req: Request, res: Response) => {
  try {
    const userId = req.user!.id;
    const callId = String(req.params.callId);
    const call = await prisma.call.findUnique({
      where: { id: callId },
      include: { participants: true },
    });
    if (!call || !call.isGroup) return fail(res, 404, "Group call not found");
    const participant = call.participants.find((p) => p.userId === userId);
    if (!participant) return fail(res, 403, "Not a call participant");
    if (["ENDED", "FAILED", "MISSED", "CANCELLED", "DECLINED"].includes(call.status))
      return fail(res, 409, "Call is not active");

    const now = new Date();
    await prisma.$transaction(async (tx) => {
      await tx.callParticipant.update({
        where: { callId_userId: { callId, userId } },
        data: { status: "JOINED", joinedAt: participant.joinedAt ?? now },
      });
      if (call.status !== "ANSWERED") {
        await tx.call.update({
          where: { id: callId },
          data: { status: "ANSWERED", answeredAt: call.answeredAt ?? now },
        });
      }
    });

    const updated = await prisma.call.findUnique({
      where: { id: callId },
      include: { participants: true },
    });
    const io = getIoInstance();
    if (io) {
      const payload = { callId, userId, status: "JOINED" };
      for (const p of updated?.participants ?? [])
        io.to(`user:${p.userId}`).emit("call.participant_joined", payload);
    }
    return ok(res, updated);
  } catch (error) {
    console.error("[group-calls] join error:", error);
    return fail(res, 500, "Failed to join group call");
  }
};

export const leaveGroupCall = async (req: Request, res: Response) => {
  try {
    const userId = req.user!.id;
    const callId = String(req.params.callId);
    const call = await prisma.call.findUnique({
      where: { id: callId },
      include: { participants: true },
    });
    if (!call || !call.isGroup) return fail(res, 404, "Group call not found");
    const participant = call.participants.find((p) => p.userId === userId);
    if (!participant) return fail(res, 403, "Not a call participant");

    const now = new Date();
    await prisma.callParticipant.update({
      where: { callId_userId: { callId, userId } },
      data: { status: "LEFT", leftAt: now },
    });
    const updated = await prisma.call.findUnique({
      where: { id: callId },
      include: { participants: true },
    });

    const active = (updated?.participants ?? []).filter(
      (p) => p.status === "JOINED" || p.status === "RINGING",
    );
    const anyoneJoined = (updated?.participants ?? []).some((p) => p.joinedAt);

    if (active.length === 0) {
      const durationSec = updated?.answeredAt
        ? Math.max(0, Math.floor((now.getTime() - updated.answeredAt.getTime()) / 1000))
        : 0;
      await prisma.call.update({
        where: { id: callId },
        data: { status: "ENDED", endedAt: now, endedBy: userId, durationSec },
      });
      // engagement for pairs who joined
      if (anyoneJoined) {
        const joined = (updated?.participants ?? []).filter((p) => p.joinedAt).map((p) => p.userId);
        for (let i = 0; i < joined.length; i++) {
          for (let j = i + 1; j < joined.length; j++) {
            void recordCommunityEngagement(joined[i], joined[j]).catch(() => {});
            void recordCommunityEngagement(joined[j], joined[i]).catch(() => {});
          }
        }
      }
    }

    const io = getIoInstance();
    if (io) {
      const payload = { callId, userId, status: "LEFT" };
      for (const p of updated?.participants ?? [])
        io.to(`user:${p.userId}`).emit("call.participant_left", payload);
    }
    return ok(res, { ok: true });
  } catch (error) {
    console.error("[group-calls] leave error:", error);
    return fail(res, 500, "Failed to leave group call");
  }
};

export const getGroupCallParticipants = async (req: Request, res: Response) => {
  try {
    const userId = req.user!.id;
    const callId = String(req.params.callId);
    const call = await prisma.call.findUnique({
      where: { id: callId },
      include: {
        participants: {
          include: { user: { select: { id: true, fullName: true, profileImageUrl: true } } },
        },
      },
    });
    if (!call || !call.isGroup) return fail(res, 404, "Group call not found");
    if (!call.participants.some((p) => p.userId === userId))
      return fail(res, 403, "Not a call participant");
    return ok(res, call);
  } catch (error) {
    console.error("[group-calls] participants error:", error);
    return fail(res, 500, "Failed to fetch participants");
  }
};
