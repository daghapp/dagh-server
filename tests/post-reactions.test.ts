import { beforeEach, describe, expect, it, vi } from "vitest";
import { ModerationStatus } from "../generated/prisma/client.js";

const prismaMock = {
  contentPost: { findUnique: vi.fn(), findMany: vi.fn(), count: vi.fn() },
  postReaction: {
    findMany: vi.fn(),
    findUnique: vi.fn(),
    upsert: vi.fn(),
    deleteMany: vi.fn(),
  },
};

vi.mock("../src/config/index.js", () => ({ prisma: prismaMock }));

const {
  normalizeReaction,
  getPostReactions,
  setPostReaction,
  removePostReaction,
  togglePostLike,
  getPost,
  listApproved,
} = await import("../src/modules/content-moderation/content-moderation.service.js");

beforeEach(() => {
  vi.clearAllMocks();
  prismaMock.contentPost.findUnique.mockResolvedValue({
    id: "post-1",
    status: ModerationStatus.APPROVED,
  });
  prismaMock.postReaction.findMany.mockResolvedValue([
    { postId: "post-1", userId: "u1", reaction: "LIKE" },
    { postId: "post-1", userId: "u2", reaction: "LOVE" },
    { postId: "post-1", userId: "u3", reaction: "LIKE" },
  ]);
  prismaMock.postReaction.upsert.mockResolvedValue({});
  prismaMock.postReaction.deleteMany.mockResolvedValue({ count: 1 });
});

describe("normalizeReaction", () => {
  it("normalizes canonical keys and common emoji", () => {
    expect(normalizeReaction("like")).toBe("LIKE");
    expect(normalizeReaction("❤️")).toBe("LOVE");
    expect(normalizeReaction("❤")).toBe("LOVE");
    expect(normalizeReaction("😂")).toBe("HAHA");
    expect(normalizeReaction("wow")).toBe("WOW");
    expect(normalizeReaction("")).toBe("LIKE");
    expect(normalizeReaction(undefined)).toBe("LIKE");
  });

  it("accepts raw short emoji and rejects oversized values", () => {
    expect(normalizeReaction("🔥")).toBe("🔥");
    expect(() => normalizeReaction("x".repeat(33))).toThrow("reaction is too long");
  });
});

describe("post reactions persistence", () => {
  it("upserts one reaction per user and returns the aggregated summary", async () => {
    const result = await setPostReaction("u1", "post-1", "❤️");

    expect(prismaMock.postReaction.upsert).toHaveBeenCalledWith({
      where: { postId_userId: { postId: "post-1", userId: "u1" } },
      update: { reaction: "LOVE" },
      create: { postId: "post-1", userId: "u1", reaction: "LOVE" },
    });
    expect(result).toMatchObject({
      postId: "post-1",
      userId: "u1",
      reaction: "LOVE",
      counts: { LIKE: 2, LOVE: 1 },
      total: 3,
      likes: 2,
      mine: "LIKE",
      myReaction: "LIKE",
    });
  });

  it("rejects reactions on posts that are not approved", async () => {
    prismaMock.contentPost.findUnique.mockResolvedValue({
      id: "post-1",
      status: ModerationStatus.PENDING,
    });
    await expect(setPostReaction("u1", "post-1", "LIKE")).rejects.toThrow("Post is not published");
    expect(prismaMock.postReaction.upsert).not.toHaveBeenCalled();
  });

  it("removes a reaction and reports whether anything was removed", async () => {
    const result = await removePostReaction("u1", "post-1");
    expect(prismaMock.postReaction.deleteMany).toHaveBeenCalledWith({
      where: { postId: "post-1", userId: "u1" },
    });
    expect(result.removed).toBe(true);
  });

  it("toggles a like off when the user already liked the post", async () => {
    prismaMock.postReaction.findUnique.mockResolvedValue({
      postId: "post-1",
      userId: "u1",
      reaction: "LIKE",
    });
    const result = await togglePostLike("u1", "post-1");
    expect(prismaMock.postReaction.deleteMany).toHaveBeenCalled();
    expect(prismaMock.postReaction.upsert).not.toHaveBeenCalled();
    expect("removed" in result && result.removed).toBe(true);
  });

  it("changes another emoji to LIKE when the like endpoint is called", async () => {
    prismaMock.postReaction.findUnique.mockResolvedValue({
      postId: "post-1",
      userId: "u1",
      reaction: "LOVE",
    });
    await togglePostLike("u1", "post-1");
    expect(prismaMock.postReaction.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        update: { reaction: "LIKE" },
      }),
    );
  });

  it("summarizes reactions for the viewer", async () => {
    const summary = await getPostReactions("post-1", "u2");
    expect(summary).toEqual({
      counts: { LIKE: 2, LOVE: 1 },
      total: 3,
      likes: 2,
      mine: "LOVE",
      myReaction: "LOVE",
    });
  });
});

describe("reactions attached to post responses", () => {
  it("includes a reaction summary in getPost", async () => {
    prismaMock.contentPost.findUnique.mockResolvedValue({
      id: "post-1",
      status: ModerationStatus.APPROVED,
      body: "hello",
      author: { id: "u1", email: "u1@example.com", fullName: "Ama" },
    });
    const post = await getPost("post-1", "u1");
    expect(post?.reactions).toMatchObject({ total: 3, likes: 2, mine: "LIKE" });
  });

  it("includes summaries for each approved post in the feed", async () => {
    prismaMock.contentPost.findMany.mockResolvedValue([{ id: "p1" }, { id: "p2" }]);
    prismaMock.contentPost.count.mockResolvedValue(2);
    prismaMock.postReaction.findMany.mockResolvedValue([
      { postId: "p1", userId: "u1", reaction: "LIKE" },
    ]);
    const feed = await listApproved(10, 0, "u1");
    expect(feed.total).toBe(2);
    expect(feed.rows[0].reactions).toMatchObject({ total: 1, likes: 1, mine: "LIKE" });
    expect(feed.rows[1].reactions).toMatchObject({ total: 0, likes: 0, mine: null });
  });
});
