import { describe, it, expect, vi, beforeEach } from "vitest";

vi.stubEnv("OPENAI_API_KEY", "");

const contentPostFindUnique = vi.fn();
const commentFindMany = vi.fn();
const commentCount = vi.fn();
const commentCreate = vi.fn();
const commentFindUnique = vi.fn();

vi.mock("../src/config/index.js", () => ({
  prisma: {
    contentPost: { findUnique: contentPostFindUnique },
    comment: {
      findMany: commentFindMany,
      count: commentCount,
      create: commentCreate,
      findUnique: commentFindUnique,
    },
  },
}));

const { listPostComments, createPostComment } =
  await import("../src/modules/content-moderation/content-moderation.service.js");

beforeEach(() => {
  contentPostFindUnique.mockReset().mockResolvedValue({ id: "post-1", status: "APPROVED" });
  commentFindMany.mockReset().mockResolvedValue([]);
  commentCount.mockReset().mockResolvedValue(0);
  commentCreate.mockReset().mockImplementation(async ({ data }: { data: object }) => ({
    id: "comment-1",
    ...data,
  }));
  commentFindUnique.mockReset();
});

describe("content-post comments", () => {
  it("only lists approved comments for a published post", async () => {
    await listPostComments("post-1");
    expect(commentFindMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { postId: "post-1", status: "APPROVED" } }),
    );
  });

  it("refuses to list comments on an unpublished post", async () => {
    contentPostFindUnique.mockResolvedValue({ id: "post-1", status: "FLAGGED" });
    await expect(listPostComments("post-1")).rejects.toThrow("not published");
  });

  it("rejects a parent comment from another post", async () => {
    commentFindUnique.mockResolvedValue({ postId: "post-2" });
    await expect(createPostComment("user-1", "post-1", "A reply", "parent-1")).rejects.toThrow(
      "Parent comment not found",
    );
    expect(commentCreate).not.toHaveBeenCalled();
  });

  it("creates an approved comment for benign text", async () => {
    const row = await createPostComment("user-1", "post-1", "Thanks for sharing this.");
    expect(commentCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ postId: "post-1", authorId: "user-1", status: "APPROVED" }),
      }),
    );
    expect(row.id).toBe("comment-1");
  });

  it("flags an assertive statutory claim for review", async () => {
    await createPostComment(
      "user-1",
      "post-1",
      "The Land Act guarantees your title certificate is valid after 6 months.",
    );
    const data = commentCreate.mock.calls[0][0].data;
    expect(data.status).toBe("FLAGGED");
  });
});
