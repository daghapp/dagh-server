import { beforeEach, describe, expect, it, vi } from "vitest";

const prismaMock = {
  datingProfile: {
    findUnique: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
  },
  datingApplication: {
    findMany: vi.fn().mockResolvedValue([]),
    createMany: vi.fn().mockResolvedValue({ count: 0 }),
  },
  user: { update: vi.fn(), findMany: vi.fn().mockResolvedValue([]) },
};

vi.mock("../src/config/index.js", () => ({ prisma: prismaMock }));
vi.mock("../src/services/dating-search.service.js", () => ({
  indexDatingProfile: vi.fn(),
  removeDatingProfileFromIndex: vi.fn(),
  searchDatingProfiles: vi.fn(),
}));

const { getMyDatingProfile, initDatingProfile, updateDatingProfile, getDatingProfileStatus } =
  await import("../src/modules/dating/dating.controller.js");

const DATE_OF_BIRTH = new Date("1995-06-15T00:00:00.000Z");

function makeRes() {
  const res = {
    statusCode: 200,
    body: null as unknown,
    status(code: number) {
      res.statusCode = code;
      return res;
    },
    json(payload: unknown) {
      res.body = payload;
      return res;
    },
  };
  return res;
}

function makeReq(body: Record<string, unknown> = {}) {
  return { user: { id: "user-1" }, params: {}, body } as never;
}

function storedProfile() {
  return {
    id: "profile-1",
    userId: "user-1",
    photos: ["https://images.example.com/photo.jpg"],
    user: { id: "user-1", dateOfBirth: DATE_OF_BIRTH },
  };
}

function dataOf(res: ReturnType<typeof makeRes>) {
  return (res.body as { data: Record<string, unknown> }).data;
}

describe("dating profile responses carry account dateOfBirth", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    prismaMock.user.update.mockResolvedValue({});
  });

  it("GET /dating/profile returns dateOfBirth at the top level", async () => {
    prismaMock.datingProfile.findUnique.mockResolvedValue(storedProfile());

    const res = makeRes();
    await getMyDatingProfile(makeReq(), res as never);

    expect(res.statusCode).toBe(200);
    expect(dataOf(res).dateOfBirth).toEqual(DATE_OF_BIRTH);
  });

  it("POST /dating/profile/init echoes the saved dateOfBirth", async () => {
    prismaMock.datingProfile.findUnique.mockResolvedValue(null);
    prismaMock.datingProfile.create.mockResolvedValue(storedProfile());

    const res = makeRes();
    await initDatingProfile(makeReq({ dateOfBirth: "1995-06-15T00:00:00.000Z" }), res as never);

    expect(res.statusCode).toBe(201);
    expect(dataOf(res).dateOfBirth).toEqual(DATE_OF_BIRTH);
    expect(prismaMock.user.update).toHaveBeenCalledWith({
      where: { id: "user-1" },
      data: { dateOfBirth: DATE_OF_BIRTH },
    });
  });

  it("PATCH /dating/profile echoes the saved dateOfBirth", async () => {
    prismaMock.datingProfile.findUnique.mockResolvedValue({ userId: "user-1" });
    prismaMock.datingProfile.update.mockResolvedValue(storedProfile());

    const res = makeRes();
    await updateDatingProfile(makeReq({ dateOfBirth: "1995-06-15T00:00:00.000Z" }), res as never);

    expect(res.statusCode).toBe(200);
    expect(dataOf(res).dateOfBirth).toEqual(DATE_OF_BIRTH);
  });

  it("GET /dating/profile/status returns dateOfBirth top-level and on the profile", async () => {
    prismaMock.datingProfile.findUnique.mockResolvedValue({
      ...storedProfile(),
      discoveryPreference: null,
    });

    const res = makeRes();
    await getDatingProfileStatus(makeReq(), res as never);

    expect(res.statusCode).toBe(200);
    expect(dataOf(res).dateOfBirth).toEqual(DATE_OF_BIRTH);
    expect((dataOf(res).profile as { dateOfBirth: Date }).dateOfBirth).toEqual(DATE_OF_BIRTH);
  });
});
