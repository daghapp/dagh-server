import { beforeEach, describe, expect, it, vi } from "vitest";

const prismaMock = {
  user: { findUnique: vi.fn() },
  communityConnection: {
    findFirst: vi.fn(),
    findMany: vi.fn(),
    findUnique: vi.fn(),
    findUniqueOrThrow: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    deleteMany: vi.fn(),
  },
  communityEngagementStreak: {
    findMany: vi.fn(),
    findUnique: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
  },
  $executeRaw: vi.fn().mockResolvedValue(0),
  $transaction: vi.fn(async (arg: unknown) => {
    if (typeof arg === "function") return (arg as (tx: typeof prismaMock) => unknown)(prismaMock);
    return Promise.all(arg as Promise<unknown>[]);
  }),
};

const getContactMatchesMock = vi.fn();
const isUserBlockedMock = vi.fn(async () => false);

vi.mock("../src/config/index.js", () => ({ prisma: prismaMock }));
vi.mock("../src/config/prisma.js", () => ({ prisma: prismaMock }));
vi.mock("../src/helpers/safety.js", () => ({ isUserBlocked: isUserBlockedMock }));
vi.mock("../src/modules/contacts/contacts.service.js", () => ({
  getContactMatches: getContactMatchesMock,
}));

const { discoverContacts, requestConnection } =
  await import("../src/modules/community-connections/community-connection.service.js");

const PUBLIC_USER = {
  id: "u2",
  fullName: "Ama Mensah",
  username: "ama",
  profileImageUrl: null,
  profile: { bio_profile_image_url: null, profileUrl: null },
};

function connection(overrides: Record<string, unknown> = {}) {
  return {
    id: "c1",
    requesterId: "u1",
    addresseeId: "u2",
    status: "PENDING",
    relationship: "OTHER",
    requestedAt: new Date("2026-12-01T00:00:00Z"),
    respondedAt: null,
    updatedAt: new Date("2026-12-01T00:00:00Z"),
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  isUserBlockedMock.mockResolvedValue(false);
  prismaMock.user.findUnique.mockResolvedValue({
    id: "u2",
    isDeleted: false,
    accountStatus: "ACTIVE",
  });
  prismaMock.communityEngagementStreak.findMany.mockResolvedValue([]);
  prismaMock.communityEngagementStreak.findUnique.mockResolvedValue(null);
});

describe("discoverContacts", () => {
  it("returns contact matches without any dating fields", async () => {
    getContactMatchesMock.mockResolvedValue([
      {
        userId: "u2",
        name: "Ama Mensah",
        phoneNumber: "+233200000000",
        profileImageUrl: null,
        headline: "Looking for love",
        hasDatingProfile: true,
      },
    ]);
    prismaMock.communityConnection.findMany.mockResolvedValue([
      connection({ status: "ACCEPTED", relationship: "FRIEND" }),
    ]);

    const [contact] = await discoverContacts("u1");

    expect(contact).toEqual({
      userId: "u2",
      name: "Ama Mensah",
      phoneNumber: "+233200000000",
      avatarUrl: null,
      connectionId: "c1",
      status: "ACCEPTED",
      relationship: "FRIEND",
      direction: "OUTGOING",
      canChat: true,
    });
    expect(contact).not.toHaveProperty("headline");
    expect(contact).not.toHaveProperty("hasDatingProfile");
  });

  it("marks an unknown contact as connectable", async () => {
    getContactMatchesMock.mockResolvedValue([
      { userId: "u2", name: "Ama", phoneNumber: null, profileImageUrl: null },
    ]);
    prismaMock.communityConnection.findMany.mockResolvedValue([]);

    const [contact] = await discoverContacts("u1");

    expect(contact.status).toBeNull();
    expect(contact.canChat).toBe(false);
  });
});

describe("requestConnection", () => {
  it("accepts immediately when the other member already asked", async () => {
    prismaMock.communityConnection.findFirst.mockResolvedValue(
      connection({ requesterId: "u2", addresseeId: "u1" }),
    );
    prismaMock.communityConnection.update.mockResolvedValue(
      connection({ requesterId: "u2", addresseeId: "u1", status: "ACCEPTED" }),
    );
    prismaMock.communityConnection.findUniqueOrThrow.mockResolvedValue({
      ...connection({ requesterId: "u2", addresseeId: "u1", status: "ACCEPTED" }),
      requester: PUBLIC_USER,
      addressee: { ...PUBLIC_USER, id: "u1", fullName: "Kofi" },
    });

    const result = await requestConnection("u1", "u2", "FRIEND");

    expect(result.outcome).toBe("ACCEPTED");
    expect(prismaMock.communityConnection.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ status: "ACCEPTED" }) }),
    );
  });

  it("rejects connecting to yourself", async () => {
    await expect(requestConnection("u1", "u1")).rejects.toThrow("CANNOT_CONNECT_TO_SELF");
  });

  it("refuses a blocked pair", async () => {
    isUserBlockedMock.mockResolvedValue(true);
    await expect(requestConnection("u1", "u2")).rejects.toThrow("USER_BLOCKED");
  });
});
