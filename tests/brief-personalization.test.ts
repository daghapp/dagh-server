import { beforeEach, describe, expect, it, vi } from "vitest";

const prismaMock = {
  user: { findUnique: vi.fn() },
  briefPreference: { findUnique: vi.fn(), upsert: vi.fn() },
  datingProfile: { findUnique: vi.fn() },
  discoveryPreference: { findUnique: vi.fn() },
  tourRequest: { findFirst: vi.fn() },
  tourBooking: { findFirst: vi.fn() },
  briefInteraction: { findMany: vi.fn(), upsert: vi.fn(), count: vi.fn() },
  userSwipe: { count: vi.fn() },
  userMatch: { count: vi.fn() },
  videoInteraction: { groupBy: vi.fn() },
  comment: { count: vi.fn() },
  contentPost: { count: vi.fn() },
  eventRegistration: { count: vi.fn(), findFirst: vi.fn() },
  webinarRegistration: { count: vi.fn() },
  listingSearchRequest: { count: vi.fn(), findFirst: vi.fn() },
  dailyBrief: { findUnique: vi.fn(), findMany: vi.fn() },
  userDailyBrief: {
    findMany: vi.fn(),
    findUnique: vi.fn(),
    upsert: vi.fn(),
    update: vi.fn(),
    findFirst: vi.fn(),
  },
};

vi.mock("../src/config/index.js", () => ({ prisma: prismaMock }));
vi.mock("../src/config/prisma.js", () => ({ prisma: prismaMock }));
vi.mock("../src/services/announcement.service.js", () => ({ enqueueAnnouncement: vi.fn() }));

const { personalizeBriefItems, recordBriefInteraction } =
  await import("../src/modules/daily-brief/daily-brief.service.js");

const ITEMS = [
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

beforeEach(() => {
  vi.clearAllMocks();
  prismaMock.user.findUnique.mockResolvedValue({
    id: "user-1",
    fullName: "Ama Mensah",
    firstName: "Ama",
  });
  prismaMock.briefPreference.findUnique.mockResolvedValue({
    topics: [],
    mutedTopics: [],
    maxPushItems: 3,
    deliveryTime: null,
  });
  prismaMock.datingProfile.findUnique.mockResolvedValue(null);
  prismaMock.discoveryPreference.findUnique.mockResolvedValue(null);
  prismaMock.tourRequest.findFirst.mockResolvedValue(null);
  prismaMock.tourBooking.findFirst.mockResolvedValue(null);
  prismaMock.briefInteraction.findMany.mockResolvedValue([]);
  prismaMock.userSwipe.count.mockResolvedValue(0);
  prismaMock.userMatch.count.mockResolvedValue(0);
  prismaMock.videoInteraction.groupBy.mockResolvedValue([]);
  prismaMock.comment.count.mockResolvedValue(0);
  prismaMock.contentPost.count.mockResolvedValue(0);
  prismaMock.eventRegistration.count.mockResolvedValue(0);
  prismaMock.eventRegistration.findFirst.mockResolvedValue(null);
  prismaMock.webinarRegistration.count.mockResolvedValue(0);
  prismaMock.listingSearchRequest.count.mockResolvedValue(0);
  prismaMock.listingSearchRequest.findFirst.mockResolvedValue(null);
});

describe("personalizeBriefItems", () => {
  it("hoists an explicitly followed topic and explains why", async () => {
    prismaMock.briefPreference.findUnique.mockResolvedValue({
      topics: ["DATING"],
      mutedTopics: [],
      maxPushItems: 3,
      deliveryTime: null,
    });

    const result = await personalizeBriefItems("user-1", ITEMS);

    expect(result.personalized).toBe(true);
    expect(result.items.map((item) => item.id)).toEqual(["dating-1", "travel-1"]);
    expect(result.items[0].reason).toBe("Because you follow Dating");
  });

  it("leaves the shared order alone for a member with no signals", async () => {
    const result = await personalizeBriefItems("user-1", ITEMS);

    expect(result.personalized).toBe(false);
    expect(result.items.map((item) => item.id)).toEqual(["travel-1", "dating-1"]);
    expect(result.items.every((item) => item.reason === undefined)).toBe(true);
  });

  it("returns an empty brief untouched without loading signals", async () => {
    const result = await personalizeBriefItems("user-1", []);

    expect(result).toEqual({
      items: [],
      personalized: false,
      topPickId: null,
      headline: "Your Daily Brief",
    });
    expect(prismaMock.briefPreference.findUnique).not.toHaveBeenCalled();
  });
});

describe("recordBriefInteraction", () => {
  it("records the topic of a real brief item", async () => {
    prismaMock.dailyBrief.findUnique.mockResolvedValue({ items: ITEMS });
    prismaMock.briefInteraction.upsert.mockResolvedValue({ id: "int-1" });

    const result = await recordBriefInteraction("user-1", "brief-1", "dating-1", "SAVE");

    expect(result).toMatchObject({
      briefId: "brief-1",
      itemId: "dating-1",
      action: "SAVE",
      topic: "DATING",
    });
    expect(prismaMock.briefInteraction.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          userId_briefId_itemId_action: {
            userId: "user-1",
            briefId: "brief-1",
            itemId: "dating-1",
            action: "SAVE",
          },
        },
        create: expect.objectContaining({ topic: "DATING", action: "SAVE" }),
      }),
    );
  });

  it("refuses an item that is not part of the brief", async () => {
    prismaMock.dailyBrief.findUnique.mockResolvedValue({ items: ITEMS });

    expect(await recordBriefInteraction("user-1", "brief-1", "missing", "OPEN")).toBeNull();
    expect(prismaMock.briefInteraction.upsert).not.toHaveBeenCalled();
  });

  it("refuses an unknown brief", async () => {
    prismaMock.dailyBrief.findUnique.mockResolvedValue(null);

    expect(await recordBriefInteraction("user-1", "nope", "dating-1", "OPEN")).toBeNull();
  });
});
