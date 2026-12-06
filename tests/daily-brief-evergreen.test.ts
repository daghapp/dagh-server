import { describe, it, expect, beforeEach, vi } from "vitest";

delete process.env.OPENAI_API_KEY;

const prismaMock = {
  contentPost: { findMany: vi.fn() },
  forumThread: { findMany: vi.fn() },
  propertyListing: { findMany: vi.fn() },
  comment: { findMany: vi.fn() },
  communityVideo: { findMany: vi.fn() },
  user: { count: vi.fn() },
  dailyBrief: { upsert: vi.fn(), update: vi.fn() },
  announcement: { create: vi.fn() },
};

const enqueueMock = vi.fn();

vi.mock("../src/config/index.js", () => ({ prisma: prismaMock }));
vi.mock("../src/config/prisma.js", () => ({ prisma: prismaMock }));
vi.mock("../src/services/announcement.service.js", () => ({ enqueueAnnouncement: enqueueMock }));

const { runDailyBrief, publishBrief } =
  await import("../src/modules/daily-brief/daily-brief.service.js");
const { curatedItemsFromBrief } = await import("../src/modules/daily-brief/curated-content.js");

const NOW = new Date("2026-11-28T06:00:00.000Z");

beforeEach(() => {
  vi.clearAllMocks();
  prismaMock.contentPost.findMany.mockResolvedValue([]);
  prismaMock.forumThread.findMany.mockResolvedValue([]);
  prismaMock.propertyListing.findMany.mockResolvedValue([]);
  prismaMock.comment.findMany.mockResolvedValue([]);
  prismaMock.communityVideo.findMany.mockResolvedValue([]);
  prismaMock.user.count.mockResolvedValue(12);
  prismaMock.dailyBrief.upsert.mockImplementation(async ({ create }) => ({
    id: "brief-1",
    ...create,
  }));
  prismaMock.dailyBrief.update.mockImplementation(async ({ where }) => ({
    id: where.id,
    title: "Daily Brief - 2026-11-28",
    summary: "Today's highlights:\n- Community update",
    sourceIds: where.id === "activity" ? ["post-1"] : ["evergreen:heritage-weekend"],
  }));
  prismaMock.announcement.create.mockImplementation(async ({ data }) => ({ id: "ann-1", ...data }));
  enqueueMock.mockResolvedValue({ recipientCount: 1, deviceCount: 1, skippedCount: 0 });
});

describe("daily brief evergreen fallback", () => {
  it("publishes curated value when nothing was posted in the last 24 hours", async () => {
    const brief = await runDailyBrief(NOW);
    const upsert = prismaMock.dailyBrief.upsert.mock.calls[0][0];
    const summary = upsert.create.summary as string;

    expect(brief.status).toBe("PUBLISHED");
    expect(upsert.create.sourceIds).toEqual([
      "evergreen:heritage-weekend",
      "evergreen:acc-driver",
      "evergreen:diaspora-nearby",
    ]);
    expect(summary).toContain(
      "3 hidden heritage spots in Nkonya Tepo, Cape Coast & Volta worth visiting this weekend",
    );
    expect(summary).toContain("Arriving at Kotoka (ACC) this week?");
    expect(summary).toContain("12 new diaspora members joined near Accra this week");
    expect(summary).not.toContain("No new content today");
    expect(summary).not.toContain("→");

    const items = curatedItemsFromBrief(upsert.create.sourceIds, summary, upsert.create.items);
    expect(upsert.create.items).toEqual(items);
    expect(items).toEqual([
      {
        id: "evergreen:heritage-weekend",
        title:
          "3 hidden heritage spots in Nkonya Tepo, Cape Coast & Volta worth visiting this weekend",
        body: "Open the directory/itinerary tab to plan a weekend route.",
        route: "/itinerary",
      },
      {
        id: "evergreen:acc-driver",
        title: "Arriving at Kotoka (ACC) this week? Here’s how to book a vetted driver safely.",
        body: "Compare verified transport options before you travel.",
        route: "/itinerary",
      },
      {
        id: "evergreen:diaspora-nearby",
        title:
          "12 new diaspora members joined near Accra this week—say hello or spark a casual date.",
        body: "Say hello or spark a casual date.",
        route: "/dating/discovery",
      },
    ]);
  });

  it("sends a daily push announcement even when there is no user activity", async () => {
    await runDailyBrief(NOW);

    expect(prismaMock.announcement.create).toHaveBeenCalledTimes(1);
    expect(prismaMock.announcement.create.mock.calls[0][0].data.category).toBe("DAILY_BRIEF");
    expect(prismaMock.announcement.create.mock.calls[0][0].data.route).toBe("/briefs/latest");
    expect(enqueueMock).toHaveBeenCalledWith("ann-1");
  });

  it("uses a rolling 24-hour window and announces real activity", async () => {
    prismaMock.contentPost.findMany.mockResolvedValue([
      { id: "post-1", title: "Community update", body: "Body" },
    ]);

    await runDailyBrief(NOW);

    const since = prismaMock.contentPost.findMany.mock.calls[0][0].where.publishedAt.gte;
    expect(since.toISOString()).toBe("2026-11-27T06:00:00.000Z");
    expect(prismaMock.dailyBrief.upsert.mock.calls[0][0].create.sourceIds).toEqual(["post-1"]);
    expect(prismaMock.announcement.create).toHaveBeenCalledTimes(1);
    expect(prismaMock.announcement.create.mock.calls[0][0].data.route).toBe("/briefs/latest");
    expect(enqueueMock).toHaveBeenCalledWith("ann-1");
  });

  it("treats an approved comment as real activity", async () => {
    prismaMock.comment.findMany.mockResolvedValue([{ id: "comment-1", body: "Great spot" }]);

    await runDailyBrief(NOW);

    expect(prismaMock.user.count).not.toHaveBeenCalled();
    expect(prismaMock.dailyBrief.upsert.mock.calls[0][0].create.sourceIds).toEqual(["comment-1"]);
    expect(prismaMock.announcement.create).toHaveBeenCalledTimes(1);
  });

  it("treats a newly published community video as real activity", async () => {
    prismaMock.communityVideo.findMany.mockResolvedValue([
      { id: "video-1", title: "Relocating to Ghana", description: "Tips from returnees" },
    ]);

    await runDailyBrief(NOW);

    const where = prismaMock.communityVideo.findMany.mock.calls[0][0].where;
    expect(where.isPublished).toBe(true);
    expect(where.publishedAt.gte.toISOString()).toBe("2026-11-27T06:00:00.000Z");
    expect(prismaMock.user.count).not.toHaveBeenCalled();
    expect(prismaMock.dailyBrief.upsert.mock.calls[0][0].create.sourceIds).toEqual(["video-1"]);
    expect(prismaMock.announcement.create).toHaveBeenCalledTimes(1);
    expect(enqueueMock).toHaveBeenCalledWith("ann-1");
  });

  it("only claims Accra members with a recently refreshed location", async () => {
    await runDailyBrief(NOW);

    const where = prismaMock.user.count.mock.calls[0][0].where;
    const location = where.discoveryPreference.is;
    expect(location.locationName).toEqual({ contains: "Accra", mode: "insensitive" });
    expect(location.locationUpdatedAt.gte.toISOString()).toBe("2026-10-29T06:00:00.000Z");
  });

  it("uses the brief date for backfilled titles, copy, and member counts", async () => {
    const sunday = new Date("2026-11-29T06:00:00.000Z");

    await runDailyBrief(sunday);

    const upsert = prismaMock.dailyBrief.upsert.mock.calls[0][0];
    expect(upsert.create.title).toBe("Daily Brief - 2026-11-29");
    expect(upsert.create.summary).toContain("worth visiting next weekend");
    expect(upsert.create.summary).toContain("Arriving at Kotoka (ACC) next week?");
    expect(upsert.create.summary).toContain("12 new diaspora members joined near Accra this week");

    const where = prismaMock.user.count.mock.calls[0][0].where;
    expect(where.discoveryPreference.is.locationUpdatedAt.gte.toISOString()).toBe(
      "2026-10-30T06:00:00.000Z",
    );
  });

  it("pushes when an admin publishes an evergreen-only brief", async () => {
    await publishBrief("curated");

    expect(prismaMock.announcement.create).toHaveBeenCalledTimes(1);
    expect(prismaMock.announcement.create.mock.calls[0][0].data.route).toBe("/briefs/latest");
    expect(enqueueMock).toHaveBeenCalledWith("ann-1");
  });

  it("deep-links an admin-published brief with real activity", async () => {
    await publishBrief("activity");

    expect(prismaMock.announcement.create).toHaveBeenCalledTimes(1);
    expect(prismaMock.announcement.create.mock.calls[0][0].data.route).toBe("/briefs/latest");
    expect(enqueueMock).toHaveBeenCalledWith("ann-1");
  });

  it("renders evergreen cards for legacy no-activity briefs with no source ids", () => {
    const items = curatedItemsFromBrief([], "No new content today.", undefined);

    expect(items).toHaveLength(3);
    expect(items.map((item) => item.route)).toEqual([
      "/itinerary",
      "/itinerary",
      "/dating/discovery",
    ]);
  });

  it("does not inject evergreen cards into a brief with real activity", () => {
    const items = curatedItemsFromBrief(["post-1"], "Today's highlights:\n- Community update");

    expect(items).toEqual([]);
  });
});
