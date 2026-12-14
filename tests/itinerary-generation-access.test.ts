import { describe, expect, it, beforeAll, afterAll } from "vitest";
import { prisma } from "../src/config/prisma.js";
import {
  recordAccessGrant,
  requestItineraryAccess,
  resolveItineraryEntitlement,
} from "../src/modules/itinerary/itinerary-access.service.js";
import { setPaymentControlStatus, _resetPaymentControlCache } from "../src/config/payments.js";
import { _resetFreeModeCache } from "../src/helpers/membership.js";
import {
  AccountType,
  AuthProvider,
  SubscriptionStatus,
  TourType,
} from "../generated/prisma/client.js";
import type { MembershipTierCode } from "../generated/prisma/client.js";

/**
 * Access for POST /itinerary/:tourRequestId/generate.
 *
 * The route must decide from server state only: an active paid period (even
 * with auto-renew off), a still-paid cancelled period, free mode, an admin
 * grant or a prior purchase. Expired, revoked and pending subscriptions do not
 * qualify, and the recorded grant must be idempotent.
 */
describe("Itinerary generation access", () => {
  const stamp = Date.now();

  let userId: string;
  let requestId: string;
  let planId: string;
  let planCode: string;
  let siteId: string;

  async function setPayments(enabled: boolean) {
    await setPaymentControlStatus({
      enabled,
      reason: enabled ? null : "Itinerary generation access test",
    });
    _resetPaymentControlCache();
    _resetFreeModeCache();
  }

  async function setSubscription(data: {
    status: SubscriptionStatus;
    endDate: Date | null;
    paymentProvider?: string | null;
    appleOriginalTransactionId?: string | null;
  }) {
    await prisma.userSubscription.upsert({
      where: { userId },
      update: {
        planId,
        tierCode: planCode as MembershipTierCode,
        startDate: new Date(Date.now() - 24 * 60 * 60 * 1000),
        endDate: data.endDate,
        status: data.status,
        paymentProvider: data.paymentProvider ?? null,
        appleOriginalTransactionId: data.appleOriginalTransactionId ?? null,
        autoRenew: false,
      },
      create: {
        userId,
        planId,
        tierCode: planCode as MembershipTierCode,
        startDate: new Date(Date.now() - 24 * 60 * 60 * 1000),
        endDate: data.endDate,
        status: data.status,
        paymentProvider: data.paymentProvider ?? null,
        appleOriginalTransactionId: data.appleOriginalTransactionId ?? null,
        autoRenew: false,
      },
    });
  }

  beforeAll(async () => {
    await setPayments(true);

    const user = await prisma.user.create({
      data: {
        email: `itinerary-access-${stamp}@example.com`,
        fullName: "Itinerary Access Test",
        accountType: AccountType.USER,
        authProvider: AuthProvider.EMAIL,
      },
    });
    userId = user.id;

    const plan = await prisma.membershipPlan.findFirstOrThrow({
      where: { code: { not: "FREE" }, price: { gt: 0 }, isActive: true },
      select: { id: true, code: true },
    });
    planId = plan.id;
    planCode = plan.code;

    const site = await prisma.tourSite.findFirstOrThrow({ select: { id: true } });
    siteId = site.id;

    const request = await prisma.tourRequest.create({
      data: {
        userId,
        tourType: TourType.SINGLE,
        durationDays: 3,
        selectedSites: { create: [{ tourSiteId: siteId }] },
      },
    });
    requestId = request.id;
  });

  afterAll(async () => {
    await prisma.userSubscription.deleteMany({ where: { userId } });
    await prisma.appleIapTransaction.deleteMany({ where: { userId } });
    await prisma.itineraryAccessGrant.deleteMany({ where: { userId } });
    await prisma.tourRequest.deleteMany({ where: { id: requestId } });
    await prisma.user.deleteMany({ where: { id: userId } });
    await prisma.systemSetting.deleteMany({ where: { key: "PAYMENTS_ENABLED" } });
  });

  it("denies a nonmember and records nothing", async () => {
    await prisma.userSubscription.deleteMany({ where: { userId } });
    _resetFreeModeCache();

    const result = await requestItineraryAccess(requestId, userId);

    expect(result.status).toBe("MEMBERSHIP_REQUIRED");
    expect(await prisma.itineraryAccessGrant.count({ where: { tourRequestId: requestId } })).toBe(
      0,
    );
  });

  it("allows an active paid period even when auto-renew is off", async () => {
    await setSubscription({
      status: SubscriptionStatus.ACTIVE,
      endDate: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      paymentProvider: "HUBTEL",
    });

    await expect(resolveItineraryEntitlement(userId)).resolves.toEqual({
      allowed: true,
      source: "SUBSCRIPTION",
    });
  });

  it("records an App Store subscription as the Apple source", async () => {
    await setSubscription({
      status: SubscriptionStatus.ACTIVE,
      endDate: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      paymentProvider: "APPLE",
      appleOriginalTransactionId: "itinerary-access-original",
    });

    await expect(resolveItineraryEntitlement(userId)).resolves.toEqual({
      allowed: true,
      source: "APPLE_IAP",
    });
  });

  it("allows a cancelled subscription that is still inside its paid period", async () => {
    await setSubscription({
      status: SubscriptionStatus.CANCELLED,
      endDate: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      paymentProvider: "APPLE",
      appleOriginalTransactionId: "itinerary-access-cancelled",
    });

    await expect(resolveItineraryEntitlement(userId)).resolves.toEqual({
      allowed: true,
      source: "APPLE_IAP",
    });
  });

  it("does not let a refunded Apple purchase masquerade as paid-through", async () => {
    await setSubscription({
      status: SubscriptionStatus.CANCELLED,
      endDate: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      paymentProvider: "APPLE",
      appleOriginalTransactionId: "itinerary-access-refunded",
    });
    await prisma.appleIapTransaction.create({
      data: {
        transactionId: `itinerary-access-refund-${stamp}`,
        originalTransactionId: "itinerary-access-refunded",
        userId,
        productId: "app.test.membership",
        environment: "Sandbox",
        status: "REFUNDED",
        revocationDate: new Date(),
      },
    });

    const result = await resolveItineraryEntitlement(userId);
    expect(result.allowed).toBe(false);

    await prisma.appleIapTransaction.deleteMany({ where: { userId } });
  });

  it("denies an expired subscription", async () => {
    await setSubscription({
      status: SubscriptionStatus.ACTIVE,
      endDate: new Date(Date.now() - 60 * 1000),
      paymentProvider: "HUBTEL",
    });

    const result = await resolveItineraryEntitlement(userId);
    expect(result.allowed).toBe(false);
  });

  it("denies a pending subscription on its own", async () => {
    await setSubscription({
      status: SubscriptionStatus.PAYMENT_PENDING,
      endDate: null,
      paymentProvider: "HUBTEL",
    });

    const result = await resolveItineraryEntitlement(userId);
    expect(result.allowed).toBe(false);
  });

  it("allows server-authorised temporary access during free mode", async () => {
    await prisma.userSubscription.deleteMany({ where: { userId } });
    await setPayments(false);
    try {
      const result = await resolveItineraryEntitlement(userId);
      expect(result.allowed).toBe(true);
      expect(result.source).toBe("FREE_MODE");
    } finally {
      await setPayments(true);
    }
  });

  it("records one grant per request and keeps the first source under concurrency", async () => {
    const [first, second] = await Promise.all([
      recordAccessGrant(requestId, userId, "APPLE_IAP"),
      recordAccessGrant(requestId, userId, "SUBSCRIPTION"),
    ]);

    expect(first.id).toBe(second.id);

    const rows = await prisma.itineraryAccessGrant.findMany({
      where: { tourRequestId: requestId },
    });
    expect(rows).toHaveLength(1);
    expect(["APPLE_IAP", "SUBSCRIPTION"]).toContain(rows[0]!.entitlementSource);

    // A later different entitlement must not rewrite the recorded decision.
    const replay = await recordAccessGrant(requestId, userId, "FREE_MODE");
    expect(replay.id).toBe(rows[0]!.id);
    expect(replay.entitlementSource).toBe(rows[0]!.entitlementSource);
  });
});
