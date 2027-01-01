import { beforeEach, describe, expect, it, vi } from "vitest";

const prismaMock = {
  memberDiaryEntry: {
    create: vi.fn(),
    findMany: vi.fn(),
    count: vi.fn(),
    findUnique: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
  },
  communityConnection: { findFirst: vi.fn() },
};

vi.mock("../src/config/index.js", () => ({ prisma: prismaMock }));

const {
  createDiaryEntry,
  listDiaryEntries,
  getDiaryEntry,
  updateDiaryEntry,
  deleteDiaryEntry,
} = await import("../src/modules/member-diary/member-diary.service.js");

const ENTRY = {
  id: "diary-1",
  userId: "u1",
  title: "First entry",
  body: "Went to the market.",
  mood: "happy",
  entryDate: new Date("2026-12-30T10:00:00.000Z"),
  location: "Accra",
  tags: ["travel", "travel", "food"],
  images: ["https://cdn.example/1.jpg"],
  videos: [],
  mediaUrls: ["https://cdn.example/1.jpg"],
  visibility: "PRIVATE",
};

beforeEach(() => {
  vi.clearAllMocks();
  prismaMock.memberDiaryEntry.create.mockImplementation(async ({ data }: { data: object }) => ({
    id: "diary-1",
    ...data,
  }));
  prismaMock.memberDiaryEntry.update.mockImplementation(
    async ({ data }: { data: object }) => ({ ...ENTRY, ...data }),
  );
  prismaMock.memberDiaryEntry.findMany.mockResolvedValue([ENTRY]);
  prismaMock.memberDiaryEntry.count.mockResolvedValue(1);
});

describe("member diary service", () => {
  it("creates a private entry by default and normalizes tags/media", async () => {
    const created = await createDiaryEntry("u1", {
      title: " First entry ",
      content: "  Went to the market.  ",
      mood: "happy",
      location: "Accra",
      tags: ["travel", "travel", "food"],
      images: ["https://cdn.example/1.jpg", "https://cdn.example/1.jpg"],
      date: "2026-12-30T10:00:00.000Z",
    });

    expect(created.visibility).toBe("PRIVATE");
    const data = prismaMock.memberDiaryEntry.create.mock.calls[0][0].data;
    expect(data.userId).toBe("u1");
    expect(data.title).toBe("First entry");
    expect(data.body).toBe("Went to the market.");
    expect(data.tags).toEqual(["travel", "food"]);
    expect(data.images).toEqual(["https://cdn.example/1.jpg"]);
    expect(data.mediaUrls).toEqual(["https://cdn.example/1.jpg"]);
    expect(data.entryDate.toISOString()).toBe("2026-12-30T10:00:00.000Z");
  });

  it("rejects an empty body and invalid visibility", async () => {
    await expect(createDiaryEntry("u1", { body: "   " })).rejects.toThrow("body is required");
    await expect(
      createDiaryEntry("u1", { body: "Hello", visibility: "FRIENDS" }),
    ).rejects.toThrow(/visibility must be one of/);
  });

  it("lists entries with filters and clamps bad pagination values", async () => {
    const result = await listDiaryEntries("u1", {
      limit: Number.NaN,
      offset: Number.NaN,
      from: "2026-12-01",
      to: "2026-12-31",
      mood: "happy",
      visibility: "public",
      tag: "travel",
      q: "market",
    });

    expect(result).toEqual({ rows: [ENTRY], total: 1 });
    const args = prismaMock.memberDiaryEntry.findMany.mock.calls[0][0];
    expect(args.take).toBe(20);
    expect(args.skip).toBe(0);
    expect(args.where.userId).toBe("u1");
    expect(args.where.visibility).toBe("PUBLIC");
    expect(args.where.mood).toEqual({ equals: "happy", mode: "insensitive" });
    expect(args.where.tags).toEqual({ has: "travel" });
    expect(args.where.entryDate.gte).toBeInstanceOf(Date);
    expect(args.where.entryDate.lte).toBeInstanceOf(Date);
    expect(args.where.OR).toHaveLength(3);
  });

  it("only shows PUBLIC or CONNECTIONS entries to non-owners", async () => {
    prismaMock.memberDiaryEntry.findUnique.mockResolvedValue({
      ...ENTRY,
      visibility: "PRIVATE",
    });
    await expect(getDiaryEntry("diary-1", "u2")).rejects.toThrow("NOT_FOUND");

    prismaMock.memberDiaryEntry.findUnique.mockResolvedValue({
      ...ENTRY,
      visibility: "PUBLIC",
    });
    expect((await getDiaryEntry("diary-1", "u2"))?.id).toBe("diary-1");

    prismaMock.memberDiaryEntry.findUnique.mockResolvedValue({
      ...ENTRY,
      visibility: "CONNECTIONS",
    });
    prismaMock.communityConnection.findFirst.mockResolvedValue({ id: "conn-1" });
    expect((await getDiaryEntry("diary-1", "u2"))?.id).toBe("diary-1");
    expect(prismaMock.communityConnection.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ status: "ACCEPTED" }) }),
    );
  });

  it("publishes connection-only entries when connected", async () => {
    prismaMock.memberDiaryEntry.findUnique.mockResolvedValue({
      ...ENTRY,
      visibility: "CONNECTIONS",
    });
    prismaMock.communityConnection.findFirst.mockResolvedValue(null);
    await expect(getDiaryEntry("diary-1", "u2")).rejects.toThrow("NOT_FOUND");
    expect(prismaMock.communityConnection.findFirst).toHaveBeenCalledTimes(1);
  });

  it("updates only the owner's entry and rebuilds mediaUrls", async () => {
    prismaMock.memberDiaryEntry.findUnique.mockResolvedValue(ENTRY);

    await updateDiaryEntry("diary-1", "u1", { visibility: "connections", mood: null });

    const patch = prismaMock.memberDiaryEntry.update.mock.calls[0][0].data;
    expect(patch.visibility).toBe("CONNECTIONS");
    expect(patch.mood).toBeNull();
    expect(patch).not.toHaveProperty("images");

    prismaMock.memberDiaryEntry.findUnique.mockResolvedValue({ ...ENTRY, userId: "u2" });
    await expect(updateDiaryEntry("diary-1", "u1", { body: "Nope" })).rejects.toThrow("FORBIDDEN");
  });

  it("deletes only the owner's entry", async () => {
    prismaMock.memberDiaryEntry.findUnique.mockResolvedValue(ENTRY);
    prismaMock.memberDiaryEntry.delete.mockResolvedValue(ENTRY);

    await expect(deleteDiaryEntry("diary-1", "u1")).resolves.toEqual({ id: "diary-1" });
    expect(prismaMock.memberDiaryEntry.delete).toHaveBeenCalledWith({ where: { id: "diary-1" } });

    prismaMock.memberDiaryEntry.findUnique.mockResolvedValue({ ...ENTRY, userId: "u2" });
    await expect(deleteDiaryEntry("diary-1", "u1")).rejects.toThrow("FORBIDDEN");
  });
});
