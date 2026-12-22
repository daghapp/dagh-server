import { beforeEach, describe, expect, it, vi } from "vitest";

const prismaMock = {
  tourSite: { findMany: vi.fn(), count: vi.fn() },
};

vi.mock("../src/config/index.js", () => ({ prisma: prismaMock }));
vi.mock("../src/config/prisma.js", () => ({ prisma: prismaMock }));

const { getAllTourSites, TOUR_SITE_PAGE_SIZE_MAX } =
  await import("../src/modules/itinerary/itinerary.service.js");

const ROWS = [
  {
    id: "site-1",
    name: "Wli Waterfalls",
    region: "Volta",
    description: "The highest waterfall in West Africa, set in the Agumatsa Range.",
    history: "A long-form history that list screens do not need.",
    imageUrl: "https://images.unsplash.com/photo-1",
    category: "NATURE",
    categories: ["Nature"],
    latitude: 7.0131,
    longitude: 0.5126,
    transit_profile: "RURAL",
  },
];

beforeEach(() => {
  vi.clearAllMocks();
  prismaMock.tourSite.findMany.mockResolvedValue(ROWS);
  prismaMock.tourSite.count.mockResolvedValue(42);
});

describe("getAllTourSites", () => {
  it("keeps the original unpaginated contract when no options are given", async () => {
    const result = await getAllTourSites();

    const call = prismaMock.tourSite.findMany.mock.calls[0][0];
    expect(call.where).toEqual({});
    expect(call.take).toBeUndefined();
    expect(call.select).toBeUndefined();
    expect(prismaMock.tourSite.count).not.toHaveBeenCalled();
    expect(result.total).toBeUndefined();
    expect(result.rows[0].imageUrl).toContain("w=800");
  });

  it("applies region, category, search, and paging to the query", async () => {
    const result = await getAllTourSites({
      region: "Volta",
      category: "NATURE",
      q: "falls",
      limit: 10,
      offset: 20,
    });

    const call = prismaMock.tourSite.findMany.mock.calls[0][0];
    expect(call.where.region).toEqual({ equals: "Volta", mode: "insensitive" });
    expect(call.where.OR).toEqual([{ categories: { has: "NATURE" } }, { category: "NATURE" }]);
    expect(call.where.AND).toEqual([
      {
        OR: [
          { name: { contains: "falls", mode: "insensitive" } },
          { description: { contains: "falls", mode: "insensitive" } },
          { region: { contains: "falls", mode: "insensitive" } },
        ],
      },
    ]);
    expect(call.take).toBe(10);
    expect(call.skip).toBe(20);
    expect(result.total).toBe(42);
  });

  it("caps an oversized page at the maximum", async () => {
    await getAllTourSites({ limit: 5000 });

    expect(prismaMock.tourSite.findMany.mock.calls[0][0].take).toBe(TOUR_SITE_PAGE_SIZE_MAX);
  });

  it("returns a slim card projection without history", async () => {
    const result = await getAllTourSites({ fields: "card" });

    const call = prismaMock.tourSite.findMany.mock.calls[0][0];
    expect(call.select).toBeDefined();
    expect(call.select.history).toBeUndefined();
    expect(result.rows[0].description.length).toBeLessThanOrEqual(180);
    expect(result.rows[0].imageUrl).toContain("w=400");
  });
});
