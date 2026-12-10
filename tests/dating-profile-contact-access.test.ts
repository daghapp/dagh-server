import { beforeEach, describe, expect, it, vi } from "vitest";

const prismaMock = {
  userBlock: { findFirst: vi.fn() },
  user: { findUnique: vi.fn() },
  datingProfile: { findUnique: vi.fn() },
  contactMatch: { findUnique: vi.fn() },
};

vi.mock("../src/config/index.js", () => ({ prisma: prismaMock }));
vi.mock("../src/services/dating-search.service.js", () => ({
  indexDatingProfile: vi.fn(),
  removeDatingProfileFromIndex: vi.fn(),
  searchDatingProfiles: vi.fn(),
}));

const { getDatingProfileById } = await import("../src/modules/dating/dating.controller.js");

const FALLBACK_USER = {
  id: "target",
  fullName: "Same Gender Contact",
  username: "same",
  dateOfBirth: new Date("1995-01-01T00:00:00.000Z"),
  gender: "MALE",
  ethnicity: null,
  profileImageUrl: "https://images.example.com/direct.jpg",
  profile: {
    bio_profile_image_url: "https://images.example.com/bio.jpg",
    profileUrl: "https://images.example.com/profile.jpg",
  },
  createdAt: new Date("2026-01-01T00:00:00.000Z"),
};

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

function makeReq() {
  return { user: { id: "viewer" }, params: { userId: "target" } } as never;
}

function datingProfile(targetGender: string) {
  return {
    id: "dating-profile",
    userId: "target",
    headline: "Hello",
    photos: ["https://images.example.com/photo.jpg"],
    user: { id: "target", fullName: "Target", gender: targetGender },
  };
}

describe("GET /dating/profile/:userId contact access", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    prismaMock.userBlock.findFirst.mockResolvedValue(null);
    prismaMock.contactMatch.findUnique.mockResolvedValue(null);
    prismaMock.user.findUnique.mockImplementation(async ({ where }: { where: { id: string } }) =>
      where.id === "viewer" ? { gender: "MALE" } : FALLBACK_USER,
    );
  });

  it("returns an opposite-gender dating profile without a contact lookup", async () => {
    prismaMock.datingProfile.findUnique.mockResolvedValue(datingProfile("FEMALE"));

    const res = makeRes();
    await getDatingProfileById(makeReq(), res as never);

    expect(res.statusCode).toBe(200);
    expect(prismaMock.contactMatch.findUnique).not.toHaveBeenCalled();
  });

  it("rejects a same-gender dating profile even when the target is a synced contact", async () => {
    prismaMock.datingProfile.findUnique.mockResolvedValue(datingProfile("MALE"));
    prismaMock.contactMatch.findUnique.mockResolvedValue({ id: "match" });

    const res = makeRes();
    await getDatingProfileById(makeReq(), res as never);

    expect(res.statusCode).toBe(403);
    const body = res.body as { success: boolean; error: string; details?: { code: string } };
    expect(body.success).toBe(false);
    expect(body.error).toContain("different gender");
    expect(body.error).toContain("also male");
    expect(body.details?.code).toBe("DATING_GENDER_MISMATCH");
  });

  it("rejects a same-gender profile that is not a synced contact", async () => {
    prismaMock.datingProfile.findUnique.mockResolvedValue(datingProfile("MALE"));

    const res = makeRes();
    await getDatingProfileById(makeReq(), res as never);

    expect(res.statusCode).toBe(403);
    const body = res.body as { error: string; details?: { code: string } };
    expect(body.error).toContain("different gender");
    expect(body.details?.code).toBe("DATING_GENDER_MISMATCH");
  });

  it("keeps the block case generic so it never reveals a block", async () => {
    prismaMock.userBlock.findFirst.mockResolvedValue({ id: "block" });
    prismaMock.datingProfile.findUnique.mockResolvedValue(datingProfile("FEMALE"));

    const res = makeRes();
    await getDatingProfileById(makeReq(), res as never);

    expect(res.statusCode).toBe(403);
    const body = res.body as { error: string; details?: { code: string } };
    expect(body.error).toBe("Couldn't load profile.");
    expect(body.details?.code).toBe("PROFILE_UNAVAILABLE");
  });

  it("returns a basic fallback card for a contact without a dating profile", async () => {
    prismaMock.datingProfile.findUnique.mockResolvedValue(null);
    prismaMock.contactMatch.findUnique.mockResolvedValue({ id: "match" });

    const res = makeRes();
    await getDatingProfileById(makeReq(), res as never);

    expect(res.statusCode).toBe(200);
    const body = res.body as { data: Record<string, unknown>; message?: string };
    expect(body.message).toBe("This contact is not on the dating platform yet.");
    expect(body.data.userId).toBe("target");
    expect(body.data.hasDatingProfile).toBe(false);
    expect(body.data.isContactFallback).toBe(true);
    expect(body.data.notOnDatingPlatform).toBe(true);
    expect(body.data.profileStatus).toBe("NOT_ON_DATING_PLATFORM");
    expect(body.data.photos).toEqual([
      "https://images.example.com/bio.jpg",
      "https://images.example.com/direct.jpg",
      "https://images.example.com/profile.jpg",
    ]);
  });

  it("keeps the 404 for non-contacts without a dating profile", async () => {
    prismaMock.datingProfile.findUnique.mockResolvedValue(null);

    const res = makeRes();
    await getDatingProfileById(makeReq(), res as never);

    expect(res.statusCode).toBe(404);
  });
});
