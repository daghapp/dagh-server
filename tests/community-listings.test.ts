import { beforeEach, describe, expect, it, vi } from "vitest";

const prismaMock = {
  propertyListing: { findMany: vi.fn(), count: vi.fn(), findUnique: vi.fn() },
};

vi.mock("../src/config/index.js", () => ({ prisma: prismaMock }));
vi.mock("../src/config/prisma.js", () => ({ prisma: prismaMock }));

const { listListings, getVerifiedListing } =
  await import("../src/modules/listings/listings.service.js");

beforeEach(() => {
  vi.clearAllMocks();
  prismaMock.propertyListing.findMany.mockResolvedValue([]);
  prismaMock.propertyListing.count.mockResolvedValue(0);
});

describe("listListings", () => {
  it("filters the verified catalogue by transaction and asset kind", async () => {
    await listListings({ type: "RENT", kind: "LAND" }, 20, 0);

    const call = prismaMock.propertyListing.findMany.mock.calls[0][0];
    expect(call.where).toEqual({ type: "RENT", kind: "LAND", status: "VERIFIED" });
  });

  it("searches title, description, and region", async () => {
    await listListings({ q: "kumasi" });

    const call = prismaMock.propertyListing.findMany.mock.calls[0][0];
    expect(call.where.OR).toEqual([
      { title: { contains: "kumasi", mode: "insensitive" } },
      { description: { contains: "kumasi", mode: "insensitive" } },
      { region: { contains: "kumasi", mode: "insensitive" } },
    ]);
  });

  it("caps an oversized page", async () => {
    await listListings({}, 5000);

    expect(prismaMock.propertyListing.findMany.mock.calls[0][0].take).toBe(100);
  });
});

describe("getVerifiedListing", () => {
  const base = {
    landlordIdVerified: false,
    ghanaPostGps: null,
    parcelGeoJson: null,
    badge: null,
    searchRequests: [],
  };

  it("hides listings that are not verified", async () => {
    prismaMock.propertyListing.findUnique.mockResolvedValue({
      ...base,
      id: "l1",
      status: "DRAFT",
    });

    await expect(getVerifiedListing("l1")).resolves.toBeNull();
  });

  it("returns verified listings with their verification states", async () => {
    prismaMock.propertyListing.findUnique.mockResolvedValue({
      ...base,
      id: "l1",
      status: "VERIFIED",
    });

    const row = await getVerifiedListing("l1");

    expect(row?.verificationStates.ownerIdVerified).toBe(false);
    expect(row?.verificationStates.gelisSearchClear).toBe(false);
  });
});
