import { beforeEach, describe, expect, it, vi } from "vitest";

const prismaMock = {
  userBlock: { findFirst: vi.fn() },
  userMatch: { findFirst: vi.fn() },
  communityConnection: { findFirst: vi.fn() },
  conversation: { findFirst: vi.fn(), create: vi.fn(), update: vi.fn() },
  message: { create: vi.fn(), findUnique: vi.fn(), findMany: vi.fn(), update: vi.fn() },
  notificationOutbox: { create: vi.fn() },
  $transaction: vi.fn(),
};

vi.mock("../src/config/index.js", () => ({ prisma: prismaMock }));
vi.mock("../src/helpers/pushNotifications.js", () => ({
  dispatchNotificationOutbox: vi.fn(async () => {}),
}));

const { sendMessage, sendMessageBatch, sendVoiceNote, syncMessages, markAsDelivered } =
  await import("../src/modules/messages/messages.controller.js");

function makeRes() {
  const res = {
    statusCode: 200,
    body: null as unknown,
    status(code: number) {
      res.statusCode = code;
      return res;
    },
    json(payload: unknown) {
      res.body = payload;
      return res;
    },
  };
  return res;
}

describe("message match gate", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    prismaMock.userBlock.findFirst.mockResolvedValue(null);
    prismaMock.userMatch.findFirst.mockResolvedValue(null);
    prismaMock.communityConnection.findFirst.mockResolvedValue(null);
    prismaMock.$transaction.mockImplementation(async (cb: (tx: typeof prismaMock) => unknown) =>
      cb(prismaMock),
    );
  });

  it("blocks text messages unless the users are matched", async () => {
    prismaMock.userMatch.findFirst.mockResolvedValue(null);
    const res = makeRes();

    await sendMessage(
      {
        user: { id: "sender" },
        body: { receiverId: "receiver", content: "Hello" },
      } as never,
      res as never,
    );

    expect(res.statusCode).toBe(403);
    expect(res.body).toEqual({
      success: false,
      error: {
        code: "NOT_MATCHED",
        message: "You must be matched or connected to chat with this user",
      },
    });
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
  });

  it("allows text messages when the users share an accepted community connection", async () => {
    prismaMock.communityConnection.findFirst.mockResolvedValue({ id: "connection-1" });
    prismaMock.conversation.findFirst.mockResolvedValue({ id: "conversation-1" });
    prismaMock.conversation.update.mockResolvedValue({ id: "conversation-1" });
    prismaMock.message.create.mockResolvedValue({
      id: "message-1",
      conversationId: "conversation-1",
      senderId: "sender",
      receiverId: "receiver",
    });
    prismaMock.notificationOutbox.create.mockResolvedValue({ id: "outbox-1" });
    const res = makeRes();

    await sendMessage(
      {
        user: { id: "sender" },
        body: { receiverId: "receiver", content: "Hello" },
      } as never,
      res as never,
    );

    expect(prismaMock.communityConnection.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          status: "ACCEPTED",
          OR: expect.arrayContaining([
            { requesterId: "sender", addresseeId: "receiver" },
            { requesterId: "receiver", addresseeId: "sender" },
          ]),
        }),
      }),
    );
    expect(res.statusCode).toBe(201);
  });

  it("allows text messages when the users are matched", async () => {
    prismaMock.userMatch.findFirst.mockResolvedValue({ id: "match-1" });
    prismaMock.conversation.findFirst.mockResolvedValue({ id: "conversation-1" });
    prismaMock.conversation.update.mockResolvedValue({ id: "conversation-1" });
    prismaMock.message.create.mockResolvedValue({
      id: "message-1",
      conversationId: "conversation-1",
      senderId: "sender",
      receiverId: "receiver",
    });
    prismaMock.notificationOutbox.create.mockResolvedValue({ id: "outbox-1" });
    const res = makeRes();

    await sendMessage(
      {
        user: { id: "sender" },
        body: { receiverId: "receiver", content: "Hello" },
      } as never,
      res as never,
    );

    expect(prismaMock.userMatch.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          status: "MATCHED",
          OR: expect.arrayContaining([
            { userId: "sender", matchedId: "receiver" },
            { userId: "receiver", matchedId: "sender" },
          ]),
        }),
      }),
    );
    expect(res.statusCode).toBe(201);
  });

  it("returns the original message for a repeated clientId instead of sending twice", async () => {
    prismaMock.userMatch.findFirst.mockResolvedValue({ id: "match-1" });
    prismaMock.message.findUnique.mockResolvedValue({ id: "message-1", clientId: "retry-1" });
    const res = makeRes();

    await sendMessage(
      {
        user: { id: "sender" },
        body: { receiverId: "receiver", content: "Hello", clientId: "retry-1" },
      } as never,
      res as never,
    );

    expect(res.statusCode).toBe(200);
    expect(
      (res.body as { data: { notification: { status: string } } }).data.notification.status,
    ).toBe("DUPLICATE");
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
  });

  it("blocks voice notes unless the users are matched", async () => {
    prismaMock.userMatch.findFirst.mockResolvedValue(null);
    const res = makeRes();

    await sendVoiceNote(
      {
        user: { id: "sender" },
        body: { receiverId: "receiver", mediaDuration: "3" },
        file: { path: "https://cdn.example.com/voice.m4a" },
      } as never,
      res as never,
    );

    expect(res.statusCode).toBe(403);
    expect(res.body).toEqual({
      success: false,
      error: {
        code: "NOT_MATCHED",
        message: "You must be matched or connected to chat with this user",
      },
    });
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
  });

  it("flushes a queued batch and reports per-item status", async () => {
    prismaMock.userMatch.findFirst.mockResolvedValue({ id: "match-1" });
    prismaMock.conversation.findFirst.mockResolvedValue({ id: "conversation-1" });
    prismaMock.conversation.update.mockResolvedValue({ id: "conversation-1" });
    prismaMock.message.create.mockResolvedValue({ id: "message-1" });
    prismaMock.message.findUnique.mockResolvedValue(null);
    prismaMock.notificationOutbox.create.mockResolvedValue({ id: "outbox-1" });
    const res = makeRes();

    await sendMessageBatch(
      {
        user: { id: "sender" },
        body: {
          messages: [
            { receiverId: "receiver", content: "one", clientId: "q1" },
            { receiverId: "receiver", content: "two", clientId: "q2" },
          ],
        },
      } as never,
      res as never,
    );

    expect(res.statusCode).toBe(200);
    expect((res.body as { data: { counts: Record<string, number> } }).data.counts).toEqual({
      CREATED: 2,
    });
  });

  it("returns a reconnect cursor for missed messages", async () => {
    const createdAt = new Date("2026-12-22T10:00:00.000Z");
    prismaMock.message.findMany.mockResolvedValue([{ id: "m1", createdAt }]);
    const res = makeRes();

    await syncMessages(
      {
        user: { id: "user-1" },
        query: { since: "2026-12-22T09:00:00.000Z", limit: "50" },
      } as never,
      res as never,
    );

    expect((res.body as { data: { nextSince: string; hasMore: boolean } }).data).toEqual({
      messages: [{ id: "m1", createdAt }],
      nextSince: createdAt.toISOString(),
      hasMore: false,
    });
  });

  it("marks a received message delivered", async () => {
    prismaMock.message.findUnique.mockResolvedValue({ receiverId: "user-1", deliveredAt: null });
    prismaMock.message.update.mockResolvedValue({ id: "m1" });
    const res = makeRes();

    await markAsDelivered(
      { user: { id: "user-1" }, params: { messageId: "m1" } } as never,
      res as never,
    );

    expect(prismaMock.message.update).toHaveBeenCalledWith({
      where: { id: "m1" },
      data: { deliveredAt: expect.any(Date) },
    });
    expect(res.statusCode).toBe(200);
  });
});
