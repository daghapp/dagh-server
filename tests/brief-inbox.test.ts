import { beforeEach, describe, expect, it, vi } from "vitest";

const prismaMock = {
  user: { findUnique: vi.fn() },
  briefPreference: { findUnique: vi.fn() },
  datingProfile: { findUnique: vi.fn() },
  discoveryPreference: { findUnique: vi.fn() },
  tourRequest: { findFirst: vi.fn() },
  briefInteraction: { findMany: vi.fn() },
  userSwipe: { count: vi.fn() },
  userMatch: { count: vi.fn() },
  videoInteraction: { groupBy: vi.fn() },
  comment: { count: vi.fn() },
  contentPost: { count: vi.fn() },
  eventRegistration: { count: vi.fn() },
  webinarRegistration: { count: vi.fn() },
  listingSearchRequest: { count: vi.fn() },
  dailyBrief: {
    findUnique: vi.fn(),
    findMany: vi.fn(),
    findFirst: vi.fn(),
  },
  userDailyBrief: {
    findUnique: vi.fn(),
    findMany: vi.fn(),
    findFirst: vi.fn(),
    upsert: vi.fn(),
    update: vi.fn(),
  },
};

vi.mock("../src/config/index.js", () => ({ prisma: prismaMock }));
vi.mock("../src/config/prisma.js", () => ({ prisma: prismaMock }));
vi.mock("../src/services/announcement.service.js", () => ({ enqueueAnnouncement: vi.fn() }));

const { deliveryDateFor, getOrCreateUserBrief, getPendingBrief, markUserBriefSeen } =
  await import("../src/modules/daily-brief/daily-brief.service.js");

const BASE_ITEMS = [
  {
    id: "travel-1",
    title: "Beach day",
    body: "Sunset walks",
    route: "/itinerary",
    topic: "TRAVEL" as const,
  },
  {
    id: "dating-1",
    title: "Meet nearby members",
    body: "Say hello",
    route: "/dating/discovery",
    topic: "DATING" as const,
  },
];

function brief(overrides: Record<string, unknown> = {}) {
  return {
    id: "brief-1",
    date: new Date("2026-12-29T00:00:00.000Z"),
    title: "Reset Sunday — Daily Brief 2026-12-29",
    summary: "Shared summary",
    sourceIds: BASE_ITEMS.map((item) => item.id),
    items: BASE_ITEMS,
    candidates: BASE_ITEMS,
    status: "PUBLISHED",
    publishedAt: new Date("2026-12-29T06:00:00.000Z"),
    updatedAt: new Date("2026-12-29T06:00:00.000Z"),
    createdAt: new Date("2026-12-29T06:00:00.000Z"),
    ...overrides,
  };
}

function snapshot(overrides: Record<string, unknown> = {}) {
  return {
    id: "snap-1",
    userId: "user-1",
    briefId: "brief-1",
    date: new Date("2026-12-29T00:00:00.000Z"),
    title: "Reset Sunday — Daily Brief 2026-12-29",
    summary: "Your Daily Brief:\n- Meet nearby members",
    items: [BASE_ITEMS[1]],
    generatedAt: new Date("2026-12-29T06:00:01.000Z"),
    seenAt: null,
    createdAt: new Date("2026-12-29T06:00:01.000Z"),
    updatedAt: new Date("2026-12-29T06:00:01.000Z"),
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  prismaMock.briefPreference.findUnique.mockResolvedValue({
    topics: [],
    mutedTopics: [],
    maxPushItems: 3,
    deliveryTime: null,
  });
  prismaMock.datingProfile.findUnique.mockResolvedValue(null);
  prismaMock.discoveryPreference.findUnique.mockResolvedValue(null);
  prismaMock.tourRequest.findFirst.mockResolvedValue(null);
  prismaMock.briefInteraction.findMany.mockResolvedValue([]);
  prismaMock.userSwipe.count.mockResolvedValue(0);
  prismaMock.userMatch.count.mockResolvedValue(0);
  prismaMock.videoInteraction.groupBy.mockResolvedValue([]);
  prismaMock.comment.count.mockResolvedValue(0);
  prismaMock.contentPost.count.mockResolvedValue(0);
  prismaMock.eventRegistration.count.mockResolvedValue(0);
  prismaMock.webinarRegistration.count.mockResolvedValue(0);
  prismaMock.listingSearchRequest.count.mockResolvedValue(0);
});

describe("getOrCreateUserBrief", () => {
  it("materializes a snapshot with muted topics excluded and a derived summary", async () => {
    prismaMock.briefPreference.findUnique.mockResolvedValue({
      topics: [],
      mutedTopics: ["TRAVEL"],
      maxPushItems: 3,
      deliveryTime: null,
    });
    prismaMock.userDailyBrief.findUnique.mockResolvedValue(null);
    prismaMock.userDailyBrief.upsert.mockImplementation(async ({ create }) => ({
      ...snapshot(),
      ...create,
      seenAt: null,
    }));

    const result = await getOrCreateUserBrief("user-1", brief() as never);

    const upsert = prismaMock.userDailyBrief.upsert.mock.calls[0][0];
    const items = upsert.create.items as Array<{ id: string; topic: string }>;
    expect(items.some((item) => item.topic === "TRAVEL")).toBe(false);
    expect(items[0].id).toBe("dating-1");
    expect(items.length).toBeGreaterThanOrEqual(2);
    expect(upsert.create.summary).toContain("Your Daily Brief");
    expect(upsert.create.summary).toContain("Meet nearby members");
    expect(result.seenAt).toBeNull();
  });

  it("reuses a fresh snapshot without reloading profile signals", async () => {
    prismaMock.userDailyBrief.findUnique.mockResolvedValue(snapshot());

    const result = await getOrCreateUserBrief("user-1", brief() as never);

    expect(result.id).toBe("snap-1");
    expect(prismaMock.briefPreference.findUnique).not.toHaveBeenCalled();
    expect(prismaMock.userDailyBrief.upsert).not.toHaveBeenCalled();
  });
});

describe("getPendingBrief", () => {
  it("returns every unseen brief regardless of how long the user was offline", async () => {
    prismaMock.user.findUnique.mockResolvedValue({
      createdAt: new Date("2025-01-01T10:00:00.000Z"),
    });
    const newer = brief({ id: "brief-new", date: new Date("2026-12-29T00:00:00.000Z") });
    const older = brief({ id: "brief-old", date: new Date("2025-06-01T00:00:00.000Z") });
    prismaMock.dailyBrief.findMany.mockResolvedValue([newer, older]);
    prismaMock.userDailyBrief.findMany.mockResolvedValue([
      snapshot({ id: "snap-new", briefId: "brief-new", date: newer.date }),
      snapshot({ id: "snap-old", briefId: "brief-old", date: older.date }),
    ]);
    prismaMock.userDailyBrief.findFirst.mockResolvedValue(null);

    const result = await getPendingBrief("user-1");

    expect(result?.briefs.map((entry) => entry.brief.id)).toEqual(["brief-new", "brief-old"]);
    expect(result?.unseenCount).toBe(2);
    expect(result?.lastSeenAt).toBeNull();
    const where = prismaMock.dailyBrief.findMany.mock.calls[0][0].where;
    expect(where.date.gte.toISOString()).toBe("2025-01-01T00:00:00.000Z");
  });

  it("still returns older unseen briefs after a newer one was marked seen", async () => {
    prismaMock.user.findUnique.mockResolvedValue({
      createdAt: new Date("2025-01-01T10:00:00.000Z"),
    });
    const newer = brief({ id: "brief-new", date: new Date("2026-12-29T00:00:00.000Z") });
    const older = brief({ id: "brief-old", date: new Date("2025-06-01T00:00:00.000Z") });
    prismaMock.dailyBrief.findMany.mockResolvedValue([newer, older]);
    prismaMock.userDailyBrief.findMany.mockResolvedValue([
      snapshot({ id: "snap-new", briefId: "brief-new", seenAt: new Date() }),
      snapshot({ id: "snap-old", briefId: "brief-old", date: older.date }),
    ]);
    prismaMock.userDailyBrief.findFirst.mockResolvedValue({
      seenAt: new Date("2026-12-29T07:00:00.000Z"),
    });

    const result = await getPendingBrief("user-1");

    expect(result?.briefs.map((entry) => entry.brief.id)).toEqual(["brief-old"]);
    expect(result?.unseenCount).toBe(1);
  });
});

describe("markUserBriefSeen", () => {
  it("marks a snapshot seen once and is idempotent", async () => {
    prismaMock.dailyBrief.findUnique.mockResolvedValue(brief());
    const existing = snapshot();
    prismaMock.userDailyBrief.findUnique.mockResolvedValue(existing);
    prismaMock.userDailyBrief.update.mockResolvedValue({
      ...existing,
      seenAt: new Date("2026-12-29T08:00:00.000Z"),
    });

    const first = await markUserBriefSeen("user-1", "brief-1");
    expect(first?.seenAt).toBeInstanceOf(Date);
    expect(prismaMock.userDailyBrief.update).toHaveBeenCalledTimes(1);

    prismaMock.userDailyBrief.findUnique.mockResolvedValue({
      ...existing,
      seenAt: new Date("2026-12-29T08:00:00.000Z"),
    });
    const second = await markUserBriefSeen("user-1", "brief-1");
    expect(second?.seenAt).toBeInstanceOf(Date);
    expect(prismaMock.userDailyBrief.update).toHaveBeenCalledTimes(1);
  });

  it("returns null for an unknown brief", async () => {
    prismaMock.dailyBrief.findUnique.mockResolvedValue(null);
    expect(await markUserBriefSeen("user-1", "missing")).toBeNull();
  });
});

describe("deliveryDateFor", () => {
  it("schedules in the global timezone", () => {
    const now = new Date("2026-12-29T06:00:00.000Z");
    expect(deliveryDateFor("18:30", "Africa/Accra", now)?.toISOString()).toBe(
      "2026-12-29T18:30:00.000Z",
    );
    expect(deliveryDateFor("09:00", "America/New_York", now)?.toISOString()).toBe(
      "2026-12-29T14:00:00.000Z",
    );
  });

  it("handles daylight-saving offsets", () => {
    const summer = new Date("2026-07-01T06:00:00.000Z");
    expect(deliveryDateFor("18:30", "Europe/London", summer)?.toISOString()).toBe(
      "2026-07-01T17:30:00.000Z",
    );
  });

  it("returns undefined when the preferred time already passed today", () => {
    const now = new Date("2026-12-29T06:00:00.000Z");
    expect(deliveryDateFor("05:00", "Africa/Accra", now)).toBeUndefined();
    expect(deliveryDateFor(null, "Africa/Accra", now)).toBeUndefined();
  });
});
