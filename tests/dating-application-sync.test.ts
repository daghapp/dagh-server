import { beforeEach, describe, expect, it, vi } from "vitest";

const prismaMock = {
  datingProfile: { findMany: vi.fn(), findUnique: vi.fn(), create: vi.fn() },
  datingApplication: {
    findMany: vi.fn(),
    findUnique: vi.fn(),
    createMany: vi.fn(),
    upsert: vi.fn(),
    count: vi.fn(),
  },
  user: { findMany: vi.fn(), findUnique: vi.fn(), update: vi.fn() },
  profileVerification: { findFirst: vi.fn() },
  adminActivityLog: { create: vi.fn(), findMany: vi.fn() },
};

vi.mock("../src/config/index.js", () => ({ prisma: prismaMock }));
vi.mock("../src/config/prisma.js", () => ({ prisma: prismaMock }));
vi.mock("../src/helpers/admin-activity.js", () => ({
  AdminEntityType: { PROFILE_VERIFICATION: "PROFILE_VERIFICATION" },
  logAdminActivity: vi.fn().mockResolvedValue({ id: "log-1" }),
}));
vi.mock("../src/helpers/notify-admins.js", () => ({ notifyAdmins: vi.fn() }));
vi.mock("../src/services/dating-search.service.js", () => ({
  indexDatingProfile: vi.fn(),
  removeDatingProfileFromIndex: vi.fn(),
  searchDatingProfiles: vi.fn(),
}));

const { listProfiles, addNote } = await import("../src/modules/dating/admin-dating.controller.js");
const { initDatingProfile } = await import("../src/modules/dating/dating.controller.js");
const { buildDatingApplicationCreate } = await import("../src/helpers/dating-verification-sync.js");

const VERIFIED_USER = "user-verified";
const UNVERIFIED_USER = "user-unverified";

const verifiedState = {
  isVerified: true,
  phone_number_verified: true,
  bio_profile_verification: true,
  document_verification: true,
  bioDataStatus: "APPROVED",
  faceStatus: "APPROVED",
  documentStatus: "APPROVED",
  documentApprovedBy: "admin-1",
};

function makeRes() {
  return {
    statusCode: 200,
    body: null as unknown,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(payload: unknown) {
      this.body = payload;
      return this;
    },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  prismaMock.datingApplication.createMany.mockResolvedValue({ count: 0 });
  prismaMock.datingApplication.upsert.mockResolvedValue({});
  prismaMock.user.findMany.mockResolvedValue([
    { id: VERIFIED_USER, profile: { profileVerification: verifiedState } },
    { id: UNVERIFIED_USER, profile: { profileVerification: null } },
  ]);
  prismaMock.user.update.mockResolvedValue({});
  prismaMock.profileVerification.findFirst.mockResolvedValue(verifiedState);
  prismaMock.adminActivityLog.create.mockResolvedValue({ id: "log-1" });
});

describe("dating application / verification sync", () => {
  it("derives APPROVED for a fully verified user and PENDING otherwise", () => {
    expect(
      buildDatingApplicationCreate({ userId: VERIFIED_USER, verification: verifiedState }),
    ).toMatchObject({
      userId: VERIFIED_USER,
      status: "APPROVED",
      reviewerId: "admin-1",
    });
    expect(
      buildDatingApplicationCreate({ userId: UNVERIFIED_USER, verification: null }),
    ).toMatchObject({
      userId: UNVERIFIED_USER,
      status: "PENDING",
      reviewerId: null,
      reviewedAt: null,
    });
  });

  it("GET /admin/dating/profiles never creates a PENDING request for a verified user", async () => {
    prismaMock.datingProfile.findMany.mockResolvedValue([
      { userId: VERIFIED_USER },
      { userId: UNVERIFIED_USER },
    ]);
    prismaMock.datingApplication.findMany.mockResolvedValue([]);
    prismaMock.datingApplication.count.mockImplementation(({ where }: any = {}) =>
      Promise.resolve(where?.status === "APPROVED" ? 1 : 0),
    );

    const res = makeRes();
    await listProfiles({ query: { tab: "pending" } } as never, res as never);

    expect(res.statusCode).toBe(200);
    expect(prismaMock.datingApplication.createMany).toHaveBeenCalledTimes(1);
    const created = prismaMock.datingApplication.createMany.mock.calls[0][0].data;
    expect(created).toEqual([
      expect.objectContaining({ userId: VERIFIED_USER, status: "APPROVED" }),
      expect.objectContaining({ userId: UNVERIFIED_USER, status: "PENDING" }),
    ]);
  });

  it("addNote does not force PENDING for a verified user without an application", async () => {
    prismaMock.user.findUnique.mockResolvedValue({
      id: VERIFIED_USER,
      fullName: "Verified User",
      datingProfile: { userId: VERIFIED_USER },
    });

    const res = makeRes();
    await addNote(
      {
        params: { id: VERIFIED_USER },
        body: { note: "Looks good" },
        user: { id: "admin-1" },
      } as never,
      res as never,
    );

    expect(res.statusCode).toBe(200);
    expect(prismaMock.datingApplication.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId: VERIFIED_USER },
        create: expect.objectContaining({ status: "APPROVED", notes: "Looks good" }),
        update: { notes: "Looks good" },
      }),
    );
  });

  it("initDatingProfile ensures an APPROVED application for a verified user", async () => {
    prismaMock.datingProfile.findUnique.mockResolvedValue(null);
    prismaMock.datingProfile.create.mockResolvedValue({
      id: "dp-1",
      userId: VERIFIED_USER,
      user: { dateOfBirth: null },
    });
    prismaMock.datingApplication.findMany.mockResolvedValue([]);

    const res = makeRes();
    await initDatingProfile({ user: { id: VERIFIED_USER }, body: {} } as never, res as never);

    expect(res.statusCode).toBe(201);
    expect(prismaMock.datingApplication.createMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: [expect.objectContaining({ userId: VERIFIED_USER, status: "APPROVED" })],
        skipDuplicates: true,
      }),
    );
  });
});
