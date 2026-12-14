// ─────────────────────────────────────────────────────────────────────────────
// Itinerary access decisions
// ─────────────────────────────────────────────────────────────────────────────
// The POST /itinerary/:tourRequestId/generate route is the single place that
// decides whether a signed-in owner may generate a plan. It records that
// decision in itinerary_access_grants, and every read of the generated content
// checks the recorded row (or a real payment) instead of trusting client flags
// such as `unlocked`, `freeMode`, `isPremium` or `amount`.
//
// Generation itself stays on the existing itinerary pipeline. The grant row
// doubles as the job record: claiming it is atomic, so concurrent POST retries
// (or a GET confirmation poll) cannot start two generations for one request.

import { prisma } from "../../config/index.js";
import { isPaymentsEnabled } from "../../config/payments.js";
import { getEffectiveAccess } from "../../helpers/membership.js";
import { getItineraryByRequestId } from "./itinerary.service.js";

const GENERATION_LEASE_MS = 5 * 60 * 1000;

export type EntitlementSource =
  | "TOUR_REQUEST_PAYMENT"
  | "FEE_WAIVER"
  | "APPLE_IAP"
  | "SUBSCRIPTION"
  | "ADMIN_GRANT"
  | "FREE_MODE";

export type ItineraryAccessOutcome =
  | { status: "GRANTED"; tourRequestId: string; grantId: string; source: string }
  | { status: "MEMBERSHIP_REQUIRED" }
  | { status: "NOT_FOUND" }
  | { status: "INVALID"; message: string };

interface AccessRequestRow {
  id: string;
  userId: string;
  durationDays: number;
  status: string;
  paymentStatus: string;
  feeWaived: boolean;
  selectedSites: Array<{ id: string }>;
  itinerary: { id: string; isFeasible: boolean } | null;
  accessGrant: {
    id: string;
    entitlementSource: string;
    status: string;
    lastError: string | null;
  } | null;
}

function isUniqueConstraintError(error: unknown): boolean {
  return (error as { code?: unknown } | null)?.code === "P2002";
}

/**
 * Loads a tour request scoped to its owner. A request that exists but belongs
 * to somebody else is reported as missing on purpose: the caller must not be
 * able to probe which request IDs exist.
 */
export async function loadOwnedTourRequest(
  tourRequestId: string,
  userId: string,
): Promise<AccessRequestRow | null> {
  const row = await prisma.tourRequest.findUnique({
    where: { id: tourRequestId },
    select: {
      id: true,
      userId: true,
      durationDays: true,
      status: true,
      paymentStatus: true,
      feeWaived: true,
      selectedSites: { select: { id: true } },
      itinerary: { select: { id: true, isFeasible: true } },
      accessGrant: {
        select: { id: true, entitlementSource: true, status: true, lastError: true },
      },
    },
  });

  if (!row || row.userId !== userId) return null;
  return row;
}

/**
 * Resolves the server-side entitlement for itinerary generation. This only
 * answers "is there an entitlement right now" — it never lets a request header,
 * a client-supplied price or a platform declaration authorise a grant.
 */
export async function resolveItineraryEntitlement(
  userId: string,
): Promise<{ allowed: boolean; source: EntitlementSource | null }> {
  const now = new Date();
  const [access, paymentsEnabled, subscription] = await Promise.all([
    getEffectiveAccess(userId),
    isPaymentsEnabled(),
    prisma.userSubscription.findUnique({
      where: { userId },
      select: {
        tierCode: true,
        status: true,
        endDate: true,
        paymentProvider: true,
        appleOriginalTransactionId: true,
        appleLatestTransactionId: true,
      },
    }),
  ]);

  const subscriptionSource: EntitlementSource =
    subscription?.paymentProvider === "APPLE" || subscription?.appleOriginalTransactionId
      ? "APPLE_IAP"
      : "SUBSCRIPTION";

  // A paid tier (including a still-valid paid period with auto-renew off) is
  // the primary entitlement. Distinguish an App Store purchase from a Hubtel
  // subscription so the grant records the actual source.
  if (access.tierCode !== "FREE") {
    if (access.source === "GRANT") {
      return { allowed: true, source: "ADMIN_GRANT" };
    }
    if (access.source === "FREE_MODE") {
      return { allowed: true, source: "FREE_MODE" };
    }
    return { allowed: true, source: subscriptionSource };
  }

  // Cancelled but still inside the paid period: the resolver treats CANCELLED
  // as inactive, yet the user has already paid through endDate. A refund or
  // revocation also lands on CANCELLED, so exclude those explicitly rather
  // than handing back access to a reversed purchase.
  if (
    subscription &&
    subscription.tierCode !== "FREE" &&
    subscription.status === "CANCELLED" &&
    subscription.endDate &&
    subscription.endDate > now
  ) {
    const revoked = subscription.appleOriginalTransactionId
      ? await prisma.appleIapTransaction.findFirst({
          where: {
            userId,
            OR: [{ status: { in: ["REFUNDED", "REVOKED"] } }, { revocationDate: { not: null } }],
          },
          select: { id: true },
        })
      : null;

    if (!revoked) {
      return { allowed: true, source: subscriptionSource };
    }
  }

  // An admin fee waiver authorises access even when the tier itself is FREE.
  if (access.waiveServiceFees) {
    return { allowed: true, source: "FEE_WAIVER" };
  }

  // During a payment outage nobody can buy access, so free mode is the
  // server-authorised temporary access described by the release policy.
  if (!paymentsEnabled) {
    return { allowed: true, source: "FREE_MODE" };
  }

  // Expired, revoked and PAYMENT_PENDING subscriptions resolve to FREE here and
  // deliberately do not qualify on their own.
  return { allowed: false, source: null };
}

/**
 * Records the access decision exactly once. The unique tourRequestId makes the
 * insert the idempotency key: a concurrent retry loses the race and receives
 * the row the winner wrote, so the first recorded source is never overwritten.
 */
export async function recordAccessGrant(
  tourRequestId: string,
  userId: string,
  source: string,
): Promise<{ id: string; entitlementSource: string; status: string }> {
  try {
    return await prisma.itineraryAccessGrant.upsert({
      where: { tourRequestId },
      // Keep the first decision: a later membership change must not rewrite
      // why this trip was authorised.
      update: {},
      create: { tourRequestId, userId, entitlementSource: source },
      select: { id: true, entitlementSource: true, status: true },
    });
  } catch (error) {
    if (!isUniqueConstraintError(error)) throw error;
    return prisma.itineraryAccessGrant.findUniqueOrThrow({
      where: { tourRequestId },
      select: { id: true, entitlementSource: true, status: true },
    });
  }
}

/**
 * Claims the generation job. A row is claimable when it has not run yet, failed
 * (safe retry), or has been stuck in GENERATING past the lease (crashed
 * worker). The conditional update is atomic, so only one caller wins.
 */
async function claimGeneration(grantId: string): Promise<boolean> {
  const staleBefore = new Date(Date.now() - GENERATION_LEASE_MS);
  const claimed = await prisma.itineraryAccessGrant.updateMany({
    where: {
      id: grantId,
      OR: [
        { status: { in: ["PENDING", "FAILED"] } },
        { status: "GENERATING", generationStartedAt: { lt: staleBefore } },
      ],
    },
    data: {
      status: "GENERATING",
      attempts: { increment: 1 },
      generationStartedAt: new Date(),
      lastError: null,
    },
  });
  return claimed.count > 0;
}

/**
 * Runs (or resumes) generation for one grant. Safe to call from POST retries
 * and from the GET confirmation poll: only the claim winner generates.
 */
export async function processAccessGrant(grantId: string): Promise<void> {
  const grant = await prisma.itineraryAccessGrant.findUnique({
    where: { id: grantId },
    select: { id: true, tourRequestId: true, userId: true, status: true },
  });
  if (!grant || grant.status === "COMPLETED") return;
  if (!(await claimGeneration(grantId))) return;

  try {
    await getItineraryByRequestId(grant.tourRequestId, grant.userId, { accessGranted: true });
    await prisma.itineraryAccessGrant.update({
      where: { id: grantId },
      data: {
        status: "COMPLETED",
        generationCompletedAt: new Date(),
        lastError: null,
      },
    });
  } catch (error) {
    const code = error instanceof Error ? error.message : "UNKNOWN_ERROR";
    console.error("[ITINERARY_GENERATION_FAILED]", {
      grantId,
      tourRequestId: grant.tourRequestId,
      userId: grant.userId,
      code,
    });
    await prisma.itineraryAccessGrant.update({
      where: { id: grantId },
      data: { status: "FAILED", lastError: code },
    });
  }
}

/** Fire-and-forget continuation used by request handlers. */
export function startGeneration(grantId: string): void {
  void processAccessGrant(grantId).catch((error) => {
    console.error("[ITINERARY_GENERATION_WORKER]", { grantId, error });
  });
}

/**
 * The POST /generate decision. Order matters:
 *   1. owner-scoped request and valid selections,
 *   2. an already authorised result (payment or recorded grant) is reused,
 *   3. otherwise resolve the server-side entitlement and record it once,
 *   4. hand generation to the idempotent worker.
 */
export async function requestItineraryAccess(
  tourRequestId: string,
  userId: string,
): Promise<ItineraryAccessOutcome> {
  const request = await loadOwnedTourRequest(tourRequestId, userId);
  if (!request) return { status: "NOT_FOUND" };

  if (!request.selectedSites.length || request.durationDays < 1) {
    return {
      status: "INVALID",
      message: "This tour request has no selected sites or a valid duration.",
    };
  }

  if (request.status === "FAILED") {
    return {
      status: "INVALID",
      message: "This tour request is not feasible. Adjust the trip and try again.",
    };
  }

  if (request.itinerary && !request.itinerary.isFeasible) {
    return {
      status: "INVALID",
      message: "The itinerary for this tour request could not be built.",
    };
  }

  // Honour a previously recorded decision, including a verified purchase or
  // membership that has since lapsed: the trip was authorised when it counted.
  if (request.accessGrant) {
    startGeneration(request.accessGrant.id);
    return {
      status: "GRANTED",
      tourRequestId: request.id,
      grantId: request.accessGrant.id,
      source: request.accessGrant.entitlementSource,
    };
  }

  // A settled tour-request payment (Hubtel or waived) is an earlier verified
  // purchase for this exact trip and needs no membership re-check.
  if (request.paymentStatus === "SUCCESS") {
    const source = request.feeWaived ? "FEE_WAIVER" : "TOUR_REQUEST_PAYMENT";
    const grant = await recordAccessGrant(request.id, userId, source);
    startGeneration(grant.id);
    return {
      status: "GRANTED",
      tourRequestId: request.id,
      grantId: grant.id,
      source: grant.entitlementSource,
    };
  }

  const entitlement = await resolveItineraryEntitlement(userId);
  if (!entitlement.allowed || !entitlement.source) {
    return { status: "MEMBERSHIP_REQUIRED" };
  }

  const grant = await recordAccessGrant(request.id, userId, entitlement.source);
  startGeneration(grant.id);
  return {
    status: "GRANTED",
    tourRequestId: request.id,
    grantId: grant.id,
    source: grant.entitlementSource,
  };
}
