import { prisma } from "../../config/index.js";
import {
  ListingStatus as LS,
  ListingType as LT,
  PropertyKind as PK,
  BadgeType as BT,
} from "../../../generated/prisma/client.js";
import { logAdminActivity, AdminEntityType } from "../../helpers/admin-activity.js";

export const SEARCH_REQUEST_STATUSES = [
  "SUBMITTED",
  "UNDER_REVIEW",
  "LAWYER_ASSIGNED",
  "GELIS_REQUESTED",
  "GELIS_CLEAR",
  "ENCUMBRANCE_FOUND",
  "REJECTED",
  "COMPLETED",
] as const;
export type SearchRequestStatus = (typeof SEARCH_REQUEST_STATUSES)[number];

// PENDING is the legacy default on rows created before the workflow existed.
function normalizeStatus(status: string): SearchRequestStatus {
  return (status === "PENDING" ? "SUBMITTED" : status) as SearchRequestStatus;
}

const ALLOWED_TRANSITIONS: Record<SearchRequestStatus, SearchRequestStatus[]> = {
  SUBMITTED: ["UNDER_REVIEW", "LAWYER_ASSIGNED", "REJECTED"],
  UNDER_REVIEW: ["LAWYER_ASSIGNED", "REJECTED"],
  LAWYER_ASSIGNED: ["GELIS_REQUESTED", "REJECTED"],
  GELIS_REQUESTED: ["GELIS_CLEAR", "ENCUMBRANCE_FOUND", "REJECTED"],
  GELIS_CLEAR: ["COMPLETED"],
  ENCUMBRANCE_FOUND: ["COMPLETED", "REJECTED"],
  REJECTED: ["SUBMITTED"],
  COMPLETED: [],
};

const TERMINAL_STATUSES = new Set<SearchRequestStatus>(["COMPLETED", "REJECTED"]);

export function assertTransition(from: string, to: string): void {
  const current = normalizeStatus(from);
  const next = normalizeStatus(to);
  if (!ALLOWED_TRANSITIONS[current]?.includes(next)) {
    throw new Error(`Cannot move a search request from ${current} to ${next}`);
  }
}

export async function createListing(ownerId: string, data: any) {
  // Rent Act, 1963 (Act 220): a residential landlord may not take more than the
  // statutory advance. Rejecting an over-cap figure here means a listing cannot
  // advertise an unlawful demand and then discover it at the verification step.
  const rentAdvanceMonths = data.rentAdvanceMonths ?? null;
  const statutoryAdvanceCapMonths = data.statutoryAdvanceCapMonths ?? null;
  if (
    rentAdvanceMonths != null &&
    statutoryAdvanceCapMonths != null &&
    Number(rentAdvanceMonths) > Number(statutoryAdvanceCapMonths)
  ) {
    throw new Error(
      "rentAdvanceMonths exceeds the statutory advance cap (Rent Act, 1963 [Act 220])",
    );
  }

  return prisma.propertyListing.create({
    data: {
      ownerId,
      type: (data.type as LT) ?? LT.SALE,
      kind: (data.kind as PK) ?? PK.OTHER,
      title: data.title,
      description: data.description,
      priceGhs: data.priceGhs,
      currency: data.currency ?? "GHS",
      region: data.region,
      district: data.district ?? null,
      address: data.address ?? null,
      latitude: data.latitude ?? null,
      longitude: data.longitude ?? null,
      images: data.images ?? [],
      documents: data.documents ?? [],
      status: LS.DRAFT,
      // Rent Act disclosures
      rentAdvanceMonths,
      statutoryAdvanceCapMonths,
      tenancyAgreementUrl: data.tenancyAgreementUrl ?? null,
      utilityMetersSeparated: data.utilityMetersSeparated ?? null,
      landlordIdVerified: Boolean(data.landlordIdVerified),
      landlordIdDocUrl: data.landlordIdDocUrl ?? null,
      // Location / title due diligence
      ghanaPostGps: data.ghanaPostGps ?? null,
      ...(data.parcelGeoJson !== undefined ? { parcelGeoJson: data.parcelGeoJson } : {}),
    },
  });
}

export async function submitForVerification(id: string, ownerId: string) {
  const row = await prisma.propertyListing.findUnique({ where: { id } });
  if (!row || row.ownerId !== ownerId) throw new Error("Not found");
  // Business App listings must clear the vetting-fee and parcel-overlap gates
  // before they can enter the legal queue. Legacy listings without an alias
  // keep their original workflow.
  if (row.publicAliasCode && !row.vettingFeePaid) {
    throw new Error("Pay the vetting fee before entering the legal queue");
  }
  return prisma.propertyListing.update({
    where: { id },
    data: { status: LS.PENDING_VERIFICATION },
  });
}

export async function listListings(
  filters: { region?: string; type?: string; status?: string; kind?: string; q?: string },
  limit = 20,
  offset = 0,
) {
  const where: any = {};
  if (filters.region) where.region = { equals: filters.region, mode: "insensitive" };
  if (filters.type) where.type = filters.type as LT;
  if (filters.kind) where.kind = filters.kind as PK;
  if (filters.q?.trim()) {
    const q = filters.q.trim();
    where.OR = [
      { title: { contains: q, mode: "insensitive" } },
      { description: { contains: q, mode: "insensitive" } },
      { region: { contains: q, mode: "insensitive" } },
    ];
  }
  if (filters.status) where.status = filters.status as LS;
  else where.status = LS.VERIFIED;
  const [rows, total] = await Promise.all([
    prisma.propertyListing.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take: Math.min(Math.max(limit, 1), 100),
      skip: Math.max(offset, 0),
      include: { owner: { select: { id: true, fullName: true } } },
    }),
    prisma.propertyListing.count({ where }),
  ]);
  return { rows, total };
}

/**
 * The badges the app can render without inferring them: owner identity, site
 * plan/coordinates, GELIS clearance and lawyer review. Derived from what the
 * record actually holds rather than from a client-side guess.
 */
export function verificationStates(listing: {
  landlordIdVerified: boolean;
  ghanaPostGps: string | null;
  parcelGeoJson: unknown;
  badge: string | null;
  searchRequests?: Array<{ status: string; encumbranceFound: boolean | null }>;
}) {
  const latest = listing.searchRequests?.[0];
  const latestStatus = latest ? normalizeStatus(latest.status) : null;
  const gelisClear =
    listing.badge === BT.GELIS_CONFIRMED || latestStatus === "GELIS_CLEAR" || false;
  const encumbranceFound =
    latest?.encumbranceFound === true || latestStatus === "ENCUMBRANCE_FOUND";

  return {
    ownerIdVerified: listing.landlordIdVerified,
    sitePlanAndCoordinatesChecked: Boolean(listing.ghanaPostGps) && listing.parcelGeoJson != null,
    gelisSearchStatus: latestStatus,
    gelisSearchClear: gelisClear && !encumbranceFound,
    encumbranceFound,
    lawyerReviewed: listing.badge === BT.LAWYER_REVIEWED,
    badge: listing.badge,
  };
}

export async function getListing(id: string) {
  const row = await prisma.propertyListing.findUnique({
    where: { id },
    include: {
      owner: { select: { id: true, fullName: true } },
      searchRequests: {
        orderBy: { createdAt: "desc" },
        take: 1,
        select: { id: true, status: true, resultRef: true, encumbranceFound: true },
      },
    },
  });
  if (!row) return null;
  return { ...row, verificationStates: verificationStates(row) };
}

/**
 * Public community view of a listing. Only VERIFIED rows are visible, so a
 * draft or rejected listing cannot be read by guessing its id.
 */
export async function getVerifiedListing(id: string) {
  const row = await getListing(id);
  return row && row.status === LS.VERIFIED ? row : null;
}

export async function adminQueue(status = "PENDING_VERIFICATION", limit = 50, offset = 0) {
  const where = { status: status as LS };
  const [rows, total] = await Promise.all([
    prisma.propertyListing.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take: limit,
      skip: offset,
      include: { owner: { select: { id: true, fullName: true } } },
    }),
    prisma.propertyListing.count({ where }),
  ]);
  return { rows, total };
}

export async function requestVerification(id: string, requesterId: string) {
  const row = await prisma.propertyListing.findUnique({ where: { id } });
  if (!row) throw new Error("Not found");
  if (row.ownerId !== requesterId) throw new Error("Not your listing");
  if (row.status === LS.VERIFIED) return row;
  if (row.publicAliasCode && !row.vettingFeePaid) {
    throw new Error("Pay the vetting fee before entering the legal queue");
  }

  const updated = await prisma.propertyListing.update({
    where: { id },
    data: { status: LS.PENDING_VERIFICATION },
  });
  await prisma.listingSearchRequest.create({
    data: {
      requesterId,
      listingId: id,
      query: `Verification requested for ${row.title}`,
      searchType: "VERIFICATION",
      status: "PENDING",
    },
  });
  return updated;
}

export async function adminDecide(id: string, adminId: string, approve: boolean, reason?: string) {
  const updated = await prisma.propertyListing.update({
    where: { id },
    data: {
      status: approve ? LS.VERIFIED : LS.REJECTED,
      verifiedAt: approve ? new Date() : null,
      verifiedBy: approve ? adminId : null,
    },
  });
  await logAdminActivity({
    actorId: adminId,
    entityType: AdminEntityType.LISTING,
    entityId: id,
    action: approve ? "APPROVED" : "REJECTED",
    note: reason,
  });
  return updated;
}

export async function issueBadge(id: string, adminId: string, badge: string) {
  const issuedAt = new Date();
  const updated = await prisma.propertyListing.update({
    where: { id },
    data: {
      badge: badge as BT,
      badgeIssuedAt: issuedAt,
      verifiedBy: adminId,
      verifiedAt: issuedAt,
      status: LS.VERIFIED,
    },
  });
  await logAdminActivity({
    actorId: adminId,
    entityType: AdminEntityType.LISTING,
    entityId: id,
    action: "BADGE_ISSUED",
    note: badge,
    metadata: { badge, badgeIssuedAt: issuedAt.toISOString() },
  });
  return updated;
}

const searchRequestInclude = {
  listing: { select: { id: true, title: true, region: true, badge: true, status: true } },
  assignedLawyer: { select: { id: true, fullName: true, email: true } },
} as const;

export async function createSearchRequest(
  requesterId: string,
  data: { listingId?: string; query: string; searchType: string },
) {
  if (data.listingId) {
    const listing = await prisma.propertyListing.findUnique({
      where: { id: data.listingId },
      select: { ownerId: true, status: true },
    });
    // A member may run due diligence on their own listing or on a published
    // one, but must not learn about another user's draft by id.
    if (!listing || (listing.ownerId !== requesterId && listing.status !== LS.VERIFIED)) {
      throw new Error("Listing not found");
    }
  }

  return prisma.listingSearchRequest.create({
    data: {
      requesterId,
      listingId: data.listingId ?? null,
      query: data.query,
      searchType: data.searchType,
      status: "SUBMITTED",
    },
    include: searchRequestInclude,
  });
}

export async function listMySearchRequests(userId: string, limit = 20, offset = 0) {
  const where = { requesterId: userId };
  const [rows, total] = await Promise.all([
    prisma.listingSearchRequest.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take: limit,
      skip: offset,
      include: searchRequestInclude,
    }),
    prisma.listingSearchRequest.count({ where }),
  ]);
  return { rows, total };
}

export async function getMySearchRequest(userId: string, id: string) {
  return prisma.listingSearchRequest.findFirst({
    where: { id, requesterId: userId },
    include: searchRequestInclude,
  });
}

export async function adminListSearchRequests(options: {
  status?: string;
  q?: string;
  limit?: number;
  offset?: number;
}) {
  const limit = Math.min(100, Math.max(1, options.limit ?? 50));
  const offset = Math.max(0, options.offset ?? 0);
  const q = options.q?.trim();
  const where = {
    ...(options.status && options.status !== "ALL"
      ? {
          status:
            options.status === "SUBMITTED" ? { in: ["SUBMITTED", "PENDING"] } : options.status,
        }
      : {}),
    ...(q
      ? {
          OR: [
            { query: { contains: q, mode: "insensitive" as const } },
            { resultRef: { contains: q, mode: "insensitive" as const } },
            { requester: { email: { contains: q, mode: "insensitive" as const } } },
            { requester: { fullName: { contains: q, mode: "insensitive" as const } } },
          ],
        }
      : {}),
  };

  const [rows, total] = await Promise.all([
    prisma.listingSearchRequest.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take: limit,
      skip: offset,
      include: {
        ...searchRequestInclude,
        requester: { select: { id: true, fullName: true, email: true } },
      },
    }),
    prisma.listingSearchRequest.count({ where }),
  ]);
  return { rows, total };
}

export async function adminGetSearchRequest(id: string) {
  return prisma.listingSearchRequest.findUnique({
    where: { id },
    include: {
      ...searchRequestInclude,
      requester: { select: { id: true, fullName: true, email: true } },
    },
  });
}

export async function assignSearchLawyer(id: string, adminId: string, lawyerId: string) {
  const [request, lawyer] = await Promise.all([
    prisma.listingSearchRequest.findUnique({ where: { id } }),
    prisma.user.findUnique({ where: { id: lawyerId }, select: { id: true, fullName: true } }),
  ]);
  if (!request) throw new Error("Search request not found");
  if (!lawyer) throw new Error("Lawyer user not found");

  const current = normalizeStatus(request.status);
  if (!["SUBMITTED", "UNDER_REVIEW", "LAWYER_ASSIGNED"].includes(current)) {
    throw new Error(`Cannot assign a lawyer to a ${current} request`);
  }

  const updated = await prisma.listingSearchRequest.update({
    where: { id },
    data: { assignedLawyerId: lawyerId, assignedAt: new Date(), status: "LAWYER_ASSIGNED" },
    include: searchRequestInclude,
  });

  await logAdminActivity({
    actorId: adminId,
    entityType: AdminEntityType.LISTING,
    entityId: id,
    action: "SEARCH_LAWYER_ASSIGNED",
    note: lawyer.fullName ?? lawyerId,
    metadata: { lawyerId, previousStatus: current },
  });
  return updated;
}

export interface SearchRequestUpdate {
  status: string;
  resultRef?: string | null;
  resultSummary?: string | null;
  encumbranceFound?: boolean | null;
}

export async function updateSearchRequest(id: string, adminId: string, input: SearchRequestUpdate) {
  const request = await prisma.listingSearchRequest.findUnique({ where: { id } });
  if (!request) throw new Error("Search request not found");

  const previous = normalizeStatus(request.status);
  assertTransition(previous, input.status);
  const next = normalizeStatus(input.status);

  const updated = await prisma.$transaction(async (tx) => {
    const row = await tx.listingSearchRequest.update({
      where: { id },
      data: {
        status: next,
        ...(input.resultRef !== undefined ? { resultRef: input.resultRef } : {}),
        ...(input.resultSummary !== undefined ? { resultSummary: input.resultSummary } : {}),
        ...(input.encumbranceFound !== undefined
          ? { encumbranceFound: input.encumbranceFound }
          : {}),
        ...(TERMINAL_STATUSES.has(next) ? { completedAt: new Date() } : {}),
      },
      include: searchRequestInclude,
    });

    // A clear GELIS search is the event the badge represents. Issue it only
    // when the listing has no badge yet, so a later search cannot overwrite an
    // admin's LAWYER_REVIEWED or DATE_STAMPED decision.
    if (next === "GELIS_CLEAR" && request.listingId) {
      const listing = await tx.propertyListing.findUnique({
        where: { id: request.listingId },
        select: { badge: true },
      });
      if (listing && listing.badge === null) {
        await tx.propertyListing.update({
          where: { id: request.listingId },
          data: { badge: BT.GELIS_CONFIRMED, badgeIssuedAt: new Date() },
        });
      }
    }

    return row;
  });

  await logAdminActivity({
    actorId: adminId,
    entityType: AdminEntityType.LISTING,
    entityId: id,
    action: `SEARCH_REQUEST_${next}`,
    note: input.resultSummary ?? input.resultRef ?? undefined,
    metadata: {
      previousStatus: previous,
      status: next,
      resultRef: input.resultRef ?? null,
      encumbranceFound: input.encumbranceFound ?? null,
    },
  });
  return updated;
}
