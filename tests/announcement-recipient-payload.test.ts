import { beforeEach, describe, expect, it, vi } from "vitest";

const announcement = {
  id: "ann-1",
  title: "Daily Brief",
  body: "Shared fallback body",
  category: "DAILY_BRIEF",
  audience: "ACTIVE",
  route: "/briefs/latest",
  status: "DRAFT",
};

const devices = [
  {
    id: "dev-1",
    userId: "user-1",
    enabled: true,
    platform: "IOS",
    expoPushToken: "ExponentPushToken[1]",
    fcmToken: null,
    voipPushToken: null,
    user: { id: "user-1", notificationPreferences: null },
  },
  {
    id: "dev-2",
    userId: "user-2",
    enabled: true,
    platform: "IOS",
    expoPushToken: "ExponentPushToken[2]",
    fcmToken: null,
    voipPushToken: null,
    user: { id: "user-2", notificationPreferences: null },
  },
];

const prismaMock = {
  announcement: { findUnique: vi.fn(), update: vi.fn() },
  userDevice: { findMany: vi.fn() },
  announcementDelivery: { createMany: vi.fn() },
  userNotificationPreference: { findUnique: vi.fn() },
};

vi.mock("../src/config/index.js", () => ({ prisma: prismaMock }));
vi.mock("../src/config/prisma.js", () => ({ prisma: prismaMock }));
vi.mock("../src/config/firebase.js", () => ({ getFirebaseMessaging: () => null }));
vi.mock("expo-server-sdk", () => ({ Expo: class {} }));

const { enqueueAnnouncement } = await import("../src/services/announcement.service.js");

beforeEach(() => {
  vi.clearAllMocks();
  prismaMock.announcement.findUnique.mockResolvedValue(announcement);
  prismaMock.announcement.update.mockResolvedValue({ ...announcement, status: "SENDING" });
  let page = 0;
  prismaMock.userDevice.findMany.mockImplementation(async () => (page++ === 0 ? devices : []));
  prismaMock.announcementDelivery.createMany.mockResolvedValue({ count: 2 });
});

describe("enqueueAnnouncement per-recipient payloads", () => {
  it("stores a tailored payload per user and computes it once per user", async () => {
    const build = vi.fn(async (userId: string) => ({
      type: "ANNOUNCEMENT",
      body: `brief for ${userId}`,
    }));

    await enqueueAnnouncement("ann-1", build);

    expect(build).toHaveBeenCalledTimes(2);
    const deliveries = prismaMock.announcementDelivery.createMany.mock.calls[0][0].data;
    expect(deliveries).toEqual([
      expect.objectContaining({
        deviceId: "dev-1",
        payload: { type: "ANNOUNCEMENT", body: "brief for user-1" },
      }),
      expect.objectContaining({
        deviceId: "dev-2",
        payload: { type: "ANNOUNCEMENT", body: "brief for user-2" },
      }),
    ]);
  });

  it("omits the override when the builder returns null", async () => {
    await enqueueAnnouncement("ann-1", async () => null);

    const deliveries = prismaMock.announcementDelivery.createMany.mock.calls[0][0].data;
    expect(deliveries.every((row: { payload?: unknown }) => row.payload === undefined)).toBe(true);
  });

  it("keeps the shared payload when no builder is provided", async () => {
    await enqueueAnnouncement("ann-1");

    const deliveries = prismaMock.announcementDelivery.createMany.mock.calls[0][0].data;
    expect(deliveries.every((row: { payload?: unknown }) => row.payload === undefined)).toBe(true);
  });

  it("stores a deferred send time when the builder returns one", async () => {
    const availableAt = new Date("2026-12-22T18:30:00.000Z");
    await enqueueAnnouncement("ann-1", async (userId: string) => ({
      payload: { type: "ANNOUNCEMENT", body: `brief for ${userId}` },
      availableAt,
    }));

    const deliveries = prismaMock.announcementDelivery.createMany.mock.calls[0][0].data;
    expect(deliveries[0]).toEqual(
      expect.objectContaining({
        deviceId: "dev-1",
        payload: { type: "ANNOUNCEMENT", body: "brief for user-1" },
        availableAt,
      }),
    );
  });
});
