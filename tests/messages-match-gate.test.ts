import { beforeEach, describe, expect, it, vi } from "vitest";

const prismaMock = {
  userBlock: { findFirst: vi.fn() },
  userMatch: { findFirst: vi.fn() },
  conversation: { findFirst: vi.fn(), create: vi.fn(), update: vi.fn() },
  message: { create: vi.fn() },
  notificationOutbox: { create: vi.fn() },
  $transaction: vi.fn(),
};

vi.mock("../src/config/index.js", () => ({ prisma: prismaMock }));
vi.mock("../src/helpers/pushNotifications.js", () => ({
  dispatchNotificationOutbox: vi.fn(async () => {}),
}));

const { sendMessage, sendVoiceNote } =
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
      error: { code: "NOT_MATCHED", message: "You must be matched to chat with this user" },
    });
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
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
      error: { code: "NOT_MATCHED", message: "You must be matched to chat with this user" },
    });
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
  });
});
