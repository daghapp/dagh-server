import { beforeEach, describe, expect, it, vi } from "vitest";

vi.stubEnv("OPENAI_API_KEY", "");

const prismaMock = {
  contentPost: {
    create: vi.fn(),
    update: vi.fn(),
    findMany: vi.fn(),
  },
  comment: { create: vi.fn(), update: vi.fn(), findUnique: vi.fn() },
  notificationOutbox: { upsert: vi.fn() },
};

const previewMocks = vi.hoisted(() => ({
  extractLinks: vi.fn(),
  fetchLinkPreview: vi.fn(),
}));

vi.mock("../src/config/index.js", () => ({ prisma: prismaMock }));
vi.mock("../src/helpers/link-preview.js", () => previewMocks);

const { screenContent, mergeScreening, createPost, screenPendingPosts, moderationFeedback } =
  await import("../src/modules/content-moderation/content-moderation.service.js");

beforeEach(() => {
  vi.clearAllMocks();
  previewMocks.extractLinks.mockReturnValue([]);
  previewMocks.fetchLinkPreview.mockResolvedValue(null);
  prismaMock.contentPost.create.mockImplementation(async ({ data }: { data: object }) => ({
    id: "post-1",
    ...data,
  }));
  prismaMock.contentPost.update.mockImplementation(async ({ data }: { data: object }) => ({
    id: "post-1",
    ...data,
  }));
  prismaMock.notificationOutbox.upsert.mockResolvedValue({});
});

describe("content moderation heuristics", () => {
  it("approves clean content with a low score", async () => {
    const result = await screenContent("Visited Cape Coast Castle today. Beautiful history.");
    expect(result.labels).toEqual([]);
    expect(result.score).toBeLessThan(0.3);
    expect(mergeScreening("hello", result).status).toBe("APPROVED");
  });

  it("flags promotional spam", async () => {
    const result = await screenContent(
      "Buy now! Click here for a limited time offer. DM me on WhatsApp.",
    );
    expect(result.labels).toContain("spam");
    expect(result.score).toBeGreaterThanOrEqual(0.7);
    expect(mergeScreening("spam", result).status).toBe("REJECTED");
    expect(moderationFeedback(result.labels)).toContain("spam");
  });

  it("flags health and financial misinformation", async () => {
    const health = await screenContent("Vaccines cause autism and drinking bleach cures cancer.");
    expect(health.labels).toEqual(
      expect.arrayContaining(["misinformation", "health_misinformation"]),
    );
    expect(health.score).toBeGreaterThanOrEqual(0.9);

    const finance = await screenContent("Guaranteed returns with zero risk, double your money!");
    expect(finance.labels).toEqual(
      expect.arrayContaining(["misinformation", "financial_misinformation"]),
    );
  });

  it("flags unsupported absolute claims as inaccurate", async () => {
    const result = await screenContent("This treatment is 100% safe and proven to cure everyone.");
    expect(result.labels).toContain("inaccurate_claim");
  });

  it("rejects over-threshold content with a feedback reason", async () => {
    const result = mergeScreening(
      "miracle cure",
      await screenContent("Doctors are hiding the miracle cure for cancer."),
    );
    expect(result.status).toBe("REJECTED");
    expect(result.labels).toContain("health_misinformation");
    expect(moderationFeedback(result.labels)).toMatch(/medical professional/i);
  });
});

describe("createPost moderation and link previews", () => {
  it("persists moderation labels, rejection feedback, and preview metadata", async () => {
    previewMocks.extractLinks.mockReturnValue(["https://example.com/article"]);
    previewMocks.fetchLinkPreview.mockResolvedValue({
      url: "https://example.com/article",
      title: "Great article",
      description: "A description",
      image: "https://example.com/og.jpg",
      siteName: "Example",
    });

    await createPost("u1", {
      title: "Interesting read",
      body: "Check this out https://example.com/article",
    });

    expect(previewMocks.extractLinks).toHaveBeenCalledWith(
      "Interesting read\nCheck this out https://example.com/article",
    );
    const created = prismaMock.contentPost.create.mock.calls[0][0].data;
    expect(created.linkUrls).toEqual(["https://example.com/article"]);
    expect(created.status).toBe("PENDING");

    const updated = prismaMock.contentPost.update.mock.calls[0][0].data;
    expect(updated.status).toBe("APPROVED");
    expect(updated.publishedAt).toBeInstanceOf(Date);
    expect(updated.rejectionReason).toBeNull();
    expect(updated.previewTitle).toBe("Great article");
    expect(updated.previewImage).toBe("https://example.com/og.jpg");
    expect(updated.linkUrls).toBeUndefined();
    expect(prismaMock.notificationOutbox.upsert).toHaveBeenCalled();
  });

  it("persists rejection reason for spam posts", async () => {
    await createPost("u1", {
      body: "Buy now, click here, limited time offer!",
    });

    const updated = prismaMock.contentPost.update.mock.calls[0][0].data;
    expect(updated.status).toBe("REJECTED");
    expect(updated.aiLabels).toContain("spam");
    expect(updated.rejectionReason).toMatch(/Rejected by automated moderation/);
    expect(updated.publishedAt).toBeNull();
  });

  it("screens pending posts using both the title and body", async () => {
    prismaMock.contentPost.findMany.mockResolvedValue([
      {
        id: "pending-1",
        title: "Doctors are hiding the miracle cure",
        body: "Read more inside",
        status: "PENDING",
      },
    ]);

    const processed = await screenPendingPosts();

    expect(processed).toBe(1);
    const updated = prismaMock.contentPost.update.mock.calls[0][0].data;
    expect(updated.status).toBe("REJECTED");
    expect(updated.aiLabels).toEqual(
      expect.arrayContaining(["misinformation", "health_misinformation"]),
    );
  });
});
