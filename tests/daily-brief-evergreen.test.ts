import { describe, it, expect, beforeEach, vi } from "vitest";

delete process.env.OPENAI_API_KEY;

const SITES = [
  {
    id: "site-beach-1",
    name: "Labadi Beach",
    region: "Greater Accra",
    description: "Sunset walks by the sea.",
    imageUrl: "https://img/1.jpg",
    category: "BEACH",
  },
  {
    id: "site-beach-2",
    name: "Ada Foah",
    region: "Greater Accra",
    description: "Estuary boat rides.",
    imageUrl: null,
    category: "BEACH",
  },
  {
    id: "site-beach-3",
    name: "Kokrobite",
    region: "Central",
    description: "Live drumming on the sand.",
    imageUrl: null,
    category: "BEACH",
  },
  {
    id: "site-cult-1",
    name: "Cape Coast Castle",
    region: "Central",
    description: "A moving history tour.",
    imageUrl: null,
    category: "CULTURAL",
  },
  {
    id: "site-cult-2",
    name: "Elmina Castle",
    region: "Central",
    description: "The oldest European building.",
    imageUrl: null,
    category: "CULTURAL",
  },
  {
    id: "site-cult-3",
    name: "Bonwire Kente",
    region: "Ashanti",
    description: "Watch kente being woven.",
    imageUrl: null,
    category: "CULTURAL",
  },
  {
    id: "site-urban-1",
    name: "Jamestown",
    region: "Greater Accra",
    description: "Colourful streets and art.",
    imageUrl: null,
    category: "URBAN",
  },
  {
    id: "site-urban-2",
    name: "Makola Market",
    region: "Greater Accra",
    description: "The city's beating heart.",
    imageUrl: null,
    category: "URBAN",
  },
  {
    id: "site-urban-3",
    name: "Osu",
    region: "Greater Accra",
    description: "Food, music and nightlife.",
    imageUrl: null,
    category: "URBAN",
  },
  {
    id: "site-nature-1",
    name: "Wli Waterfalls",
    region: "Volta",
    description: "The highest fall in West Africa.",
    imageUrl: null,
    category: "NATURE",
  },
];

const prismaMock = {
  contentPost: { findMany: vi.fn() },
  forumThread: { findMany: vi.fn() },
  propertyListing: { findMany: vi.fn() },
  comment: { findMany: vi.fn() },
  communityVideo: { findMany: vi.fn() },
  user: { count: vi.fn() },
  tourSite: { findMany: vi.fn() },
  webinar: { findFirst: vi.fn() },
  dailyBrief: { upsert: vi.fn(), update: vi.fn() },
  announcement: { create: vi.fn() },
};

const enqueueMock = vi.fn();

vi.mock("../src/config/index.js", () => ({ prisma: prismaMock }));
vi.mock("../src/config/prisma.js", () => ({ prisma: prismaMock }));
vi.mock("../src/services/announcement.service.js", () => ({ enqueueAnnouncement: enqueueMock }));

const { runDailyBrief, publishBrief } =
  await import("../src/modules/daily-brief/daily-brief.service.js");
const { curatedItemsFromBrief, themeForDay } =
  await import("../src/modules/daily-brief/curated-content.js");

// 2026-11-28 is a Saturday.
const SATURDAY = new Date("2026-11-28T06:00:00.000Z");
const SUNDAY = new Date("2026-11-29T06:00:00.000Z");
const MONDAY = new Date("2026-11-30T06:00:00.000Z");

beforeEach(() => {
  vi.clearAllMocks();
  prismaMock.contentPost.findMany.mockResolvedValue([]);
  prismaMock.forumThread.findMany.mockResolvedValue([]);
  prismaMock.propertyListing.findMany.mockResolvedValue([]);
  prismaMock.comment.findMany.mockResolvedValue([]);
  prismaMock.communityVideo.findMany.mockResolvedValue([]);
  prismaMock.user.count.mockResolvedValue(12);
  prismaMock.tourSite.findMany.mockResolvedValue(SITES);
  prismaMock.webinar.findFirst.mockResolvedValue(null);
  prismaMock.dailyBrief.upsert.mockImplementation(async ({ create }) => ({
    id: "brief-1",
    ...create,
  }));
  prismaMock.dailyBrief.update.mockImplementation(async ({ where }) => ({
    id: where.id,
    title: "Daily Brief",
    summary: "Today's highlights:\n- Community update",
    sourceIds: where.id === "activity" ? ["post-1"] : ["tour:site-beach-1"],
  }));
  prismaMock.announcement.create.mockImplementation(async ({ data }) => ({ id: "ann-1", ...data }));
  enqueueMock.mockResolvedValue({ recipientCount: 1, deviceCount: 1, skippedCount: 0 });
});

describe("daily brief rotating fallback", () => {
  it("publishes a data-driven guide when nothing was posted in the last 24 hours", async () => {
    const brief = await runDailyBrief(SATURDAY);
    const upsert = prismaMock.dailyBrief.upsert.mock.calls[0][0];

    expect(brief.status).toBe("PUBLISHED");
    expect(upsert.create.title).toContain("Spotlight Saturday");
    expect(upsert.create.summary).toContain("Spotlight Saturday");
    expect(upsert.create.summary).toContain("make the most of your Saturday");

    const sourceIds = upsert.create.sourceIds as string[];
    expect(sourceIds[0]).toMatch(/^tour:site-/);
    expect(sourceIds).toContain("members:accra");

    // Saturday draws the destination from beach/cultural/urban sites.
    const theme = themeForDay(SATURDAY);
    const chosen = SITES.find((site) => `tour:${site.id}` === sourceIds[0]);
    expect(chosen).toBeDefined();
    expect(theme.categories).toContain(chosen!.category);

    const items = upsert.create.items as Array<{ id: string; route: string }>;
    expect(items.length).toBeGreaterThanOrEqual(3);
    expect(items.find((item) => item.id === "members:accra")?.route).toBe("/dating/discovery");

    // Round-trips through the resolver without losing structure.
    expect(curatedItemsFromBrief(sourceIds, upsert.create.summary, upsert.create.items)).toEqual(
      items,
    );
  });

  it("rotates the destination to a different site on the same weekday a week later", async () => {
    const nextSaturday = new Date("2026-12-05T06:00:00.000Z");
    await runDailyBrief(SATURDAY);
    await runDailyBrief(nextSaturday);

    const first = prismaMock.dailyBrief.upsert.mock.calls[0][0].create.sourceIds[0];
    const second = prismaMock.dailyBrief.upsert.mock.calls[1][0].create.sourceIds[0];
    expect(first).toMatch(/^tour:/);
    expect(second).toMatch(/^tour:/);
    expect(second).not.toBe(first);
  });

  it("uses a different weekday theme each day", async () => {
    await runDailyBrief(SUNDAY);
    await runDailyBrief(MONDAY);

    expect(prismaMock.dailyBrief.upsert.mock.calls[0][0].create.title).toContain("Reset Sunday");
    expect(prismaMock.dailyBrief.upsert.mock.calls[1][0].create.title).toContain("Discover Monday");
  });

  it("spotlights an upcoming webinar when one exists", async () => {
    prismaMock.webinar.findFirst.mockResolvedValue({
      id: "web-1",
      title: "Relocating to Ghana",
      description: "Live Q&A with returnees.",
    });

    await runDailyBrief(SATURDAY);
    const sourceIds = prismaMock.dailyBrief.upsert.mock.calls[0][0].create.sourceIds as string[];

    expect(sourceIds).toContain("spotlight:webinar:web-1");
    const items = prismaMock.dailyBrief.upsert.mock.calls[0][0].create.items as Array<{
      id: string;
      route: string;
    }>;
    expect(items.find((item) => item.id === "spotlight:webinar:web-1")?.route).toBe(
      "/webinars/web-1",
    );
  });

  it("sends a daily push announcement even when there is no user activity", async () => {
    await runDailyBrief(SATURDAY);

    expect(prismaMock.announcement.create).toHaveBeenCalledTimes(1);
    expect(prismaMock.announcement.create.mock.calls[0][0].data.category).toBe("DAILY_BRIEF");
    expect(prismaMock.announcement.create.mock.calls[0][0].data.route).toBe("/briefs/latest");
    expect(enqueueMock.mock.calls[0][0]).toBe("ann-1");
    // Structured items enable per-member curation, so a payload builder is passed.
    expect(typeof enqueueMock.mock.calls[0][1]).toBe("function");
  });

  it("only claims Accra members with a recently refreshed location", async () => {
    await runDailyBrief(SATURDAY);

    const where = prismaMock.user.count.mock.calls[0][0].where;
    const location = where.discoveryPreference.is;
    expect(location.locationName).toEqual({ contains: "Accra", mode: "insensitive" });
    expect(location.locationUpdatedAt.gte.toISOString()).toBe("2026-10-29T06:00:00.000Z");
  });

  it("uses the brief date for backfilled titles, copy, and member counts", async () => {
    await runDailyBrief(SUNDAY);

    const upsert = prismaMock.dailyBrief.upsert.mock.calls[0][0];
    expect(upsert.create.title).toBe("Reset Sunday — Daily Brief 2026-11-29");
    expect(upsert.create.summary).toContain("Reset Sunday");
    expect(upsert.create.summary).toContain("12 new diaspora members joined near Accra this week");

    const where = prismaMock.user.count.mock.calls[0][0].where;
    expect(where.discoveryPreference.is.locationUpdatedAt.gte.toISOString()).toBe(
      "2026-10-30T06:00:00.000Z",
    );
  });
});

describe("daily brief activity summary", () => {
  it("uses a rolling 24-hour window and announces real activity", async () => {
    prismaMock.contentPost.findMany.mockResolvedValue([
      { id: "post-1", title: "Community update", body: "Body" },
    ]);

    await runDailyBrief(SATURDAY);

    const since = prismaMock.contentPost.findMany.mock.calls[0][0].where.publishedAt.gte;
    expect(since.toISOString()).toBe("2026-11-27T06:00:00.000Z");
    expect(prismaMock.dailyBrief.upsert.mock.calls[0][0].create.sourceIds).toEqual(["post-1"]);
    expect(prismaMock.announcement.create).toHaveBeenCalledTimes(1);
    expect(prismaMock.announcement.create.mock.calls[0][0].data.route).toBe("/briefs/latest");
    expect(enqueueMock.mock.calls[0][0]).toBe("ann-1");
  });

  it("ranks richer content types first and links each item", async () => {
    prismaMock.comment.findMany.mockResolvedValue([{ id: "comment-1", body: "Great spot" }]);
    prismaMock.contentPost.findMany.mockResolvedValue([
      { id: "post-1", title: "Community update", body: "Body" },
    ]);

    await runDailyBrief(SATURDAY);

    const items = prismaMock.dailyBrief.upsert.mock.calls[0][0].create.items as Array<{
      id: string;
      route: string;
    }>;
    expect(items.map((item) => item.id)).toEqual(["post-1", "comment-1"]);
    expect(items[0].route).toBe("/content/posts/post-1");
    expect(items[1].route).toBe("/community");
    expect(prismaMock.user.count).not.toHaveBeenCalled();
    expect(prismaMock.dailyBrief.upsert.mock.calls[0][0].create.sourceIds).toEqual([
      "post-1",
      "comment-1",
    ]);
  });

  it("dedupes duplicate headlines before ranking", async () => {
    prismaMock.contentPost.findMany.mockResolvedValue([
      { id: "post-1", title: "Same", body: "Body" },
      { id: "post-2", title: "Same", body: "Other body" },
    ]);

    await runDailyBrief(SATURDAY);

    const items = prismaMock.dailyBrief.upsert.mock.calls[0][0].create.items as Array<{
      id: string;
    }>;
    expect(items.map((item) => item.id)).toEqual(["post-1"]);
  });

  it("treats a newly published community video as real activity with a video route", async () => {
    prismaMock.communityVideo.findMany.mockResolvedValue([
      { id: "video-1", title: "Relocating to Ghana", description: "Tips from returnees" },
    ]);

    await runDailyBrief(SATURDAY);

    const where = prismaMock.communityVideo.findMany.mock.calls[0][0].where;
    expect(where.isPublished).toBe(true);
    expect(where.publishedAt.gte.toISOString()).toBe("2026-11-27T06:00:00.000Z");
    expect(prismaMock.user.count).not.toHaveBeenCalled();
    expect(prismaMock.dailyBrief.upsert.mock.calls[0][0].create.sourceIds).toEqual(["video-1"]);

    const items = prismaMock.dailyBrief.upsert.mock.calls[0][0].create.items as Array<{
      id: string;
      route: string;
    }>;
    expect(items[0]).toMatchObject({ id: "video-1", route: "/community/videos/video-1" });
  });
});

describe("daily brief publishing", () => {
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
});

describe("daily brief item resolution", () => {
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

  it("returns stored structured cards for a synthetic brief", () => {
    const stored = [
      { id: "tour:abc", title: "A site", body: "Body", route: "/itinerary" },
      { id: "members:accra", title: "Members", body: "Body", route: "/dating/discovery" },
    ];

    expect(curatedItemsFromBrief(["tour:abc", "members:accra"], "Reset Sunday", stored)).toEqual(
      stored,
    );
  });
});
