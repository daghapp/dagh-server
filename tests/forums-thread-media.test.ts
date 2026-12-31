import { describe, it, expect, vi, beforeEach } from "vitest";

vi.stubEnv("OPENAI_API_KEY", "");

const forumFindUnique = vi.fn();
const forumThreadCreate = vi.fn();
const forumThreadFindUnique = vi.fn();
const forumThreadUpdate = vi.fn();

vi.mock("../src/config/index.js", () => ({
  prisma: {
    forum: { findUnique: forumFindUnique },
    forumThread: {
      create: forumThreadCreate,
      findUnique: forumThreadFindUnique,
      update: forumThreadUpdate,
    },
    contentPost: { create: vi.fn(), update: vi.fn() },
  },
}));

vi.mock("../src/config/redis.js", () => ({
  getRedisClient: () => null,
}));

const { createThread, updateThread } = await import("../src/modules/forums/forums.service.js");

beforeEach(() => {
  forumFindUnique.mockReset().mockResolvedValue({ id: "forum-1", slug: "general" });
  forumThreadCreate.mockReset().mockImplementation(async ({ data }: { data: object }) => ({
    id: "thread-1",
    ...data,
  }));
  forumThreadFindUnique.mockReset().mockResolvedValue({
    id: "thread-1",
    authorId: "user-1",
    locked: false,
    images: [],
    videos: [],
    mediaUrls: [],
    forum: { slug: "general" },
  });
  forumThreadUpdate.mockReset().mockImplementation(async ({ data }: { data: object }) => ({
    id: "thread-1",
    ...data,
  }));
});

describe("forum thread media", () => {
  it("stores images, videos and combined mediaUrls when creating a thread", async () => {
    await createThread("user-1", "general", {
      title: "My trip",
      body: "Sharing a few pictures and clips.",
      images: ["https://cdn.example.com/photo.jpg"],
      videos: ["https://cdn.example.com/clip.mp4"],
    });

    expect(forumThreadCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          title: "My trip",
          images: ["https://cdn.example.com/photo.jpg"],
          videos: ["https://cdn.example.com/clip.mp4"],
          mediaUrls: ["https://cdn.example.com/photo.jpg", "https://cdn.example.com/clip.mp4"],
        }),
      }),
    );
  });

  it("keeps supporting the legacy mediaUrls field on create", async () => {
    await createThread("user-1", "general", {
      title: "Old client",
      body: "Using mediaUrls",
      mediaUrls: ["https://cdn.example.com/photo.jpg"],
    });

    expect(forumThreadCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          mediaUrls: ["https://cdn.example.com/photo.jpg"],
        }),
      }),
    );
  });

  it("updates media fields independently", async () => {
    await updateThread("thread-1", "user-1", false, {
      videos: ["https://cdn.example.com/new.mp4"],
    });

    expect(forumThreadUpdate).toHaveBeenCalledWith({
      where: { id: "thread-1" },
      data: {
        videos: ["https://cdn.example.com/new.mp4"],
        mediaUrls: ["https://cdn.example.com/new.mp4"],
      },
    });
  });
});
