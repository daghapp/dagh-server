import crypto from "crypto";
import { prisma } from "../../config/index.js";
import {
  BadgeType as BT,
  BusinessVerificationStatus as BVS,
  ListingStatus as LS,
  ListingType as LT,
  PropertyKind as PK,
} from "../../../generated/prisma/client.js";
import { logAdminActivity, AdminEntityType } from "../../helpers/admin-activity.js";
import { redactDlp, screenListingText } from "../../helpers/dlp-redaction.js";
import { detectParcelOverlap, parseParcelGeoJson } from "../../helpers/parcel-overlap.js";
import { BusinessError } from "./business.errors.js";

export const BUSINESS_ACCOUNT_ROLES = ["PROPERTY_OWNER", "BUSINESS"] as const;
export const RENT_ACT_ADVANCE_CAP_MONTHS = 6;

const VERIFICATION_STATUSES = [
  "PENDING",
  "SUBMITTED",
  "UNDER_REVIEW",
  "GELIS_REQUESTED",
  "GELIS_VERIFIED",
  "ENCUMBRANCE_FOUND",
  "REJECTED",
] as const;

function normalizeListingType(value: unknown): LT {
  if (typeof value !== "string") return LT.SALE;
  const key = value.trim().toUpperCase();
  if (key === "RENT" || key === "RENTAL") return LT.RENT;
  if (key === "LEASE") return LT.LEASE;
  return LT.SALE;
}

function normalizePropertyKind(value: unknown): PK {
  if (typeof value !== "string") return PK.OTHER;
  const key = value
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, "_");
  return (Object.values(PK) as string[]).includes(key) ? (key as PK) : PK.OTHER;
}

function normalizeVerificationStatus(value: unknown): (typeof VERIFICATION_STATUSES)[number] {
  if (typeof value !== "string") {
    throw new BusinessError("verification_status is required", 400, "INVALID_VERIFICATION_STATUS");
  }
  const key = value
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, "_");
  if (!(VERIFICATION_STATUSES as readonly string[]).includes(key)) {
    throw new BusinessError(
      `Unsupported verification_status: ${value}`,
      400,
      "INVALID_VERIFICATION_STATUS",
    );
  }
  return key as (typeof VERIFICATION_STATUSES)[number];
}

export function generatePublicAliasCode(): string {
  return `SDR-PROP-${crypto.randomInt(1000, 10000)}`;
}

/**
 * Add snake_case aliases for the Business App contract fields while keeping
 * the Prisma camelCase names. The DB stores snake_case columns; clients and
 * webhooks that follow the spec read snake_case.
 */
export function withListingFieldAliases<T extends Record<string, any>>(
  row: T,
): T & Record<string, unknown> {
  if (!row || typeof row !== "object") return row as T & Record<string, unknown>;
  const aliases: Record<string, unknown> = {};
  if (row.publicAliasCode !== undefined) aliases.public_alias_code = row.publicAliasCode;
  if (row.vettingFeePaid !== undefined) aliases.vetting_fee_paid = row.vettingFeePaid;
  if (row.vettingFeePaymentId !== undefined)
    aliases.vetting_fee_payment_id = row.vettingFeePaymentId;
  if (row.vettingFeePaidAt !== undefined) aliases.vetting_fee_paid_at = row.vettingFeePaidAt;
  if (row.verificationStatus !== undefined) aliases.verification_status = row.verificationStatus;
  if (row.searchReportPdfUrl !== undefined) aliases.search_report_pdf_url = row.searchReportPdfUrl;
  if (row.gelisFindings !== undefined) aliases.gelis_findings = row.gelisFindings;
  if (row.gelisRef !== undefined) aliases.gelis_ref = row.gelisRef;
  if (row.publishedToMainApp !== undefined) aliases.published_to_main_app = row.publishedToMainApp;
  if (row.publishedAt !== undefined) aliases.published_at = row.publishedAt;
  if (row.overlapDetected !== undefined) aliases.overlap_detected = row.overlapDetected;
  if (row.overlapDetails !== undefined) aliases.overlap_details = row.overlapDetails;
  if (row.nlpFlags !== undefined) aliases.nlp_flags = row.nlpFlags;
  return { ...row, ...aliases };
}

export function assertBusinessListingEligibility(user: {
  accountRole?: string | null;
  kycStatus?: string | null;
  businessProfile?: { accountRole?: string | null; kycStatus?: string | null } | null;
}): { accountRole: string; kycStatus: string } {
  const profileRole = user.businessProfile?.accountRole ?? null;
  const profileKyc = user.businessProfile?.kycStatus ?? null;
  const role =
    user.accountRole && (BUSINESS_ACCOUNT_ROLES as readonly string[]).includes(user.accountRole)
      ? user.accountRole
      : profileRole;
  const kyc =
    user.kycStatus === "VERIFIED" || profileKyc === "VERIFIED"
      ? "VERIFIED"
      : (user.kycStatus ?? profileKyc ?? "NOT_STARTED");

  if (kyc !== "VERIFIED") {
    throw new BusinessError(
      "KYC verification must be VERIFIED before creating a listing",
      403,
      "KYC_NOT_VERIFIED",
      { kycStatus: kyc },
    );
  }
  if (!role || !(BUSINESS_ACCOUNT_ROLES as readonly string[]).includes(role)) {
    throw new BusinessError(
      "Only PROPERTY_OWNER or BUSINESS accounts may create listings",
      403,
      "ACCOUNT_ROLE_NOT_ALLOWED",
      { accountRole: role ?? null },
    );
  }
  return { accountRole: role, kycStatus: kyc };
}

export interface RentAdvanceValidation {
  type: LT;
  rentAdvanceMonths: number | null;
  statutoryAdvanceCapMonths: number | null;
  flags: string[];
}

/**
 * Rent Act, 1963 (Act 220): residential landlords may not demand more than six
 * months' rent in advance. The check is applied to RENT/RENTAL listings and
 * returns explicit validation flags for the client.
 */
export function validateRentAdvance(input: {
  type?: unknown;
  rentAdvanceMonths?: unknown;
  rent_advance_months?: unknown;
  statutoryAdvanceCapMonths?: unknown;
  statutory_advance_cap_months?: unknown;
}): RentAdvanceValidation {
  const type = normalizeListingType(input.type);
  const rawAdvance = input.rentAdvanceMonths ?? input.rent_advance_months;
  const rawCap = input.statutoryAdvanceCapMonths ?? input.statutory_advance_cap_months;
  const rentAdvanceMonths =
    rawAdvance === undefined || rawAdvance === null || rawAdvance === ""
      ? null
      : Number(rawAdvance);
  const statutoryCap =
    rawCap === undefined || rawCap === null || rawCap === "" ? null : Number(rawCap);

  if (rentAdvanceMonths !== null && !Number.isFinite(rentAdvanceMonths)) {
    throw new BusinessError("rent_advance_months must be a number", 400, "INVALID_RENT_ADVANCE");
  }

  const flags: string[] = [];
  if (type === LT.RENT) {
    if (rentAdvanceMonths !== null && rentAdvanceMonths > RENT_ACT_ADVANCE_CAP_MONTHS) {
      flags.push("RENT_ADVANCE_EXCEEDS_6_MONTHS");
      throw new BusinessError(
        "rent_advance_months exceeds the 6-month statutory cap (Rent Act, 1963 [Act 220])",
        400,
        "RENT_ADVANCE_LIMIT_EXCEEDED",
        { flags, statutoryCapMonths: RENT_ACT_ADVANCE_CAP_MONTHS },
      );
    }
    if (statutoryCap !== null && rentAdvanceMonths !== null && rentAdvanceMonths > statutoryCap) {
      flags.push("RENT_ADVANCE_EXCEEDS_STATUTORY_CAP");
      throw new BusinessError(
        "rentAdvanceMonths exceeds the statutory advance cap (Rent Act, 1963 [Act 220])",
        400,
        "RENT_ADVANCE_LIMIT_EXCEEDED",
        { flags, statutoryCapMonths: statutoryCap },
      );
    }
  }

  return {
    type,
    rentAdvanceMonths,
    statutoryAdvanceCapMonths:
      type === LT.RENT ? (statutoryCap ?? RENT_ACT_ADVANCE_CAP_MONTHS) : statutoryCap,
    flags,
  };
}

async function loadEligibleBusinessUser(ownerId: string) {
  const user = await prisma.user.findUnique({
    where: { id: ownerId },
    select: {
      id: true,
      accountRole: true,
      kycStatus: true,
      businessProfile: { select: { accountRole: true, kycStatus: true } },
    },
  });
  if (!user) throw new BusinessError("Account not found", 404, "ACCOUNT_NOT_FOUND");
  assertBusinessListingEligibility(user);
  return user;
}

async function createWithAliasRetry(data: Record<string, unknown>) {
  let lastError: unknown;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      return await prisma.propertyListing.create({
        data: {
          ...data,
          publicAliasCode: generatePublicAliasCode(),
        } as never,
      });
    } catch (error) {
      lastError = error;
      const code = (error as { code?: string })?.code;
      const target = String((error as { meta?: { target?: unknown } })?.meta?.target ?? "");
      if (code === "P2002" && target.includes("public_alias_code")) continue;
      throw error;
    }
  }
  throw lastError;
}

export async function createBusinessListing(ownerId: string, data: any) {
  await loadEligibleBusinessUser(ownerId);

  const title = typeof data.title === "string" ? data.title.trim() : "";
  const description = typeof data.description === "string" ? data.description.trim() : "";
  if (!title || !description || data.priceGhs == null || !data.region) {
    throw new BusinessError(
      "title, description, priceGhs, region required",
      400,
      "VALIDATION_ERROR",
    );
  }

  const rent = validateRentAdvance({
    type: data.type,
    rentAdvanceMonths: data.rentAdvanceMonths ?? data.rent_advance_months,
    statutoryAdvanceCapMonths: data.statutoryAdvanceCapMonths ?? data.statutory_advance_cap_months,
  });

  const screened = screenListingText(title, description);
  const nlpFlags = new Set<string>(screened.flags);

  let parcelGeoJson: unknown = undefined;
  let overlapDetected = false;
  let overlapDetails: unknown = null;
  if (data.parcelGeoJson !== undefined && data.parcelGeoJson !== null) {
    const parsed = parseParcelGeoJson(data.parcelGeoJson);
    if (!parsed) {
      throw new BusinessError(
        "parcelGeoJson must be a valid GeoJSON Polygon or MultiPolygon",
        400,
        "INVALID_PARCEL_POLYGON",
      );
    }
    parcelGeoJson = parsed;
    const overlap = await detectParcelOverlap(prisma as never, parsed);
    overlapDetected = overlap.overlapDetected;
    overlapDetails = overlap.overlapDetected
      ? { matches: overlap.matches, method: overlap.method }
      : null;
    if (overlapDetected) nlpFlags.add("OVERLAP_DETECTED");
  }

  const created = await createWithAliasRetry({
    ownerId,
    type: rent.type,
    kind: normalizePropertyKind(data.kind),
    title: screened.title,
    description: screened.description,
    sanitizedTitle: screened.title,
    sanitizedDescription: screened.description,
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
    rentAdvanceMonths: rent.rentAdvanceMonths,
    statutoryAdvanceCapMonths: rent.statutoryAdvanceCapMonths,
    tenancyAgreementUrl: data.tenancyAgreementUrl ?? data.tenancy_agreement_url ?? null,
    utilityMetersSeparated: data.utilityMetersSeparated ?? data.utility_meters_separated ?? null,
    landlordIdVerified: Boolean(data.landlordIdVerified ?? data.landlord_id_verified),
    landlordIdDocUrl: data.landlordIdDocUrl ?? data.landlord_id_doc_url ?? null,
    ghanaPostGps: data.ghanaPostGps ?? data.ghana_post_gps ?? null,
    ...(parcelGeoJson !== undefined ? { parcelGeoJson } : {}),
    vettingFeePaid: false,
    verificationStatus: BVS.PENDING,
    publishedToMainApp: false,
    overlapDetected,
    overlapDetails,
    nlpFlags: [...nlpFlags],
    nlpScreenedAt: new Date(),
  });

  return withListingFieldAliases(created as Record<string, any>);
}

export async function updateBusinessListing(ownerId: string, listingId: string, data: any) {
  const existing = await prisma.propertyListing.findUnique({ where: { id: listingId } });
  if (!existing) throw new BusinessError("Listing not found", 404, "LISTING_NOT_FOUND");
  if (existing.ownerId !== ownerId) {
    throw new BusinessError("Not your listing", 403, "LISTING_FORBIDDEN");
  }

  const update: Record<string, unknown> = {};
  const flags = new Set<string>(Array.isArray(existing.nlpFlags) ? existing.nlpFlags : []);

  if (data.title !== undefined || data.description !== undefined) {
    const screened = screenListingText(
      data.title !== undefined ? data.title : existing.title,
      data.description !== undefined ? data.description : existing.description,
    );
    update.title = screened.title;
    update.description = screened.description;
    update.sanitizedTitle = screened.title;
    update.sanitizedDescription = screened.description;
    for (const flag of screened.flags) flags.add(flag);
    update.nlpScreenedAt = new Date();
  }

  if (
    data.type !== undefined ||
    data.rentAdvanceMonths !== undefined ||
    data.rent_advance_months !== undefined ||
    data.statutoryAdvanceCapMonths !== undefined ||
    data.statutory_advance_cap_months !== undefined
  ) {
    const rent = validateRentAdvance({
      type: data.type ?? existing.type,
      rentAdvanceMonths:
        data.rentAdvanceMonths ?? data.rent_advance_months ?? existing.rentAdvanceMonths,
      statutoryAdvanceCapMonths:
        data.statutoryAdvanceCapMonths ??
        data.statutory_advance_cap_months ??
        existing.statutoryAdvanceCapMonths,
    });
    update.type = rent.type;
    update.rentAdvanceMonths = rent.rentAdvanceMonths;
    update.statutoryAdvanceCapMonths = rent.statutoryAdvanceCapMonths;
  }

  if (data.kind !== undefined) update.kind = normalizePropertyKind(data.kind);
  if (data.priceGhs !== undefined) update.priceGhs = data.priceGhs;
  if (data.currency !== undefined) update.currency = data.currency;
  if (data.region !== undefined) update.region = data.region;
  if (data.district !== undefined) update.district = data.district;
  if (data.address !== undefined) update.address = data.address;
  if (data.latitude !== undefined) update.latitude = data.latitude;
  if (data.longitude !== undefined) update.longitude = data.longitude;
  if (data.images !== undefined) update.images = data.images;
  if (data.documents !== undefined) update.documents = data.documents;
  if (data.ghanaPostGps !== undefined) update.ghanaPostGps = data.ghanaPostGps;
  if (data.tenancyAgreementUrl !== undefined) update.tenancyAgreementUrl = data.tenancyAgreementUrl;
  if (data.utilityMetersSeparated !== undefined) {
    update.utilityMetersSeparated = data.utilityMetersSeparated;
  }
  if (data.landlordIdVerified !== undefined) update.landlordIdVerified = data.landlordIdVerified;
  if (data.landlordIdDocUrl !== undefined) update.landlordIdDocUrl = data.landlordIdDocUrl;

  if (data.parcelGeoJson !== undefined) {
    if (data.parcelGeoJson === null) {
      update.parcelGeoJson = null;
      update.overlapDetected = false;
      update.overlapDetails = null;
      flags.delete("OVERLAP_DETECTED");
    } else {
      const parsed = parseParcelGeoJson(data.parcelGeoJson);
      if (!parsed) {
        throw new BusinessError(
          "parcelGeoJson must be a valid GeoJSON Polygon or MultiPolygon",
          400,
          "INVALID_PARCEL_POLYGON",
        );
      }
      const overlap = await detectParcelOverlap(prisma as never, parsed, {
        excludeListingId: listingId,
      });
      update.parcelGeoJson = parsed;
      update.overlapDetected = overlap.overlapDetected;
      update.overlapDetails = overlap.overlapDetected
        ? { matches: overlap.matches, method: overlap.method }
        : null;
      if (overlap.overlapDetected) {
        flags.add("OVERLAP_DETECTED");
        update.publishedToMainApp = false;
        update.publishedAt = null;
      } else {
        flags.delete("OVERLAP_DETECTED");
      }
    }
  }

  update.nlpFlags = [...flags];
  const updated = await prisma.propertyListing.update({
    where: { id: listingId },
    data: update as never,
  });
  return withListingFieldAliases(updated as Record<string, any>);
}

export async function ingestParcelPolygon(
  ownerId: string,
  listingId: string,
  parcelGeoJson: unknown,
) {
  return updateBusinessListing(ownerId, listingId, { parcelGeoJson });
}

export async function payVettingFee(
  ownerId: string,
  listingId: string,
  input: {
    paymentReference?: string;
    payment_reference?: string;
    reference?: string;
    paymentId?: string;
    payment_id?: string;
  } = {},
) {
  const listing = await prisma.propertyListing.findUnique({ where: { id: listingId } });
  if (!listing) throw new BusinessError("Listing not found", 404, "LISTING_NOT_FOUND");
  if (listing.ownerId !== ownerId) {
    throw new BusinessError("Not your listing", 403, "LISTING_FORBIDDEN");
  }
  const alreadyPaid = listing.vettingFeePaid === true || (listing as any).vetting_fee_paid === true;
  if (alreadyPaid) return withListingFieldAliases(listing as Record<string, any>);

  const reference = input.paymentReference ?? input.payment_reference ?? input.reference;
  const paymentId = input.paymentId ?? input.payment_id;
  let payment: { id: string; status?: string; userId?: string } | null = null;

  if (reference || paymentId) {
    payment = reference
      ? await prisma.payment.findUnique({ where: { reference } })
      : await prisma.payment.findUnique({ where: { id: paymentId as string } });
    if (!payment) {
      throw new BusinessError("Payment not found", 402, "PAYMENT_NOT_FOUND");
    }
    if (payment.status !== "SUCCESS") {
      throw new BusinessError(
        "Vetting fee payment has not been confirmed",
        402,
        "PAYMENT_NOT_SUCCESS",
      );
    }
    if (payment.userId && payment.userId !== ownerId) {
      throw new BusinessError("Payment belongs to another account", 403, "PAYMENT_FORBIDDEN");
    }
  }

  const updated = await prisma.propertyListing.update({
    where: { id: listingId },
    data: {
      vettingFeePaid: true,
      vettingFeePaidAt: new Date(),
      vettingFeePaymentId: payment?.id ?? paymentId ?? reference ?? null,
    },
  });
  return withListingFieldAliases(updated as Record<string, any>);
}

export async function submitListingForLegalQueue(ownerId: string, listingId: string) {
  const listing = await prisma.propertyListing.findUnique({ where: { id: listingId } });
  if (!listing) throw new BusinessError("Listing not found", 404, "LISTING_NOT_FOUND");
  if (listing.ownerId !== ownerId) {
    throw new BusinessError("Not your listing", 403, "LISTING_FORBIDDEN");
  }
  const vettingFeePaid =
    listing.vettingFeePaid === true || (listing as any).vetting_fee_paid === true;
  if (!vettingFeePaid) {
    throw new BusinessError(
      "Pay the vetting fee before entering the legal queue",
      403,
      "VETTING_FEE_UNPAID",
    );
  }
  const updated = await prisma.propertyListing.update({
    where: { id: listingId },
    data: {
      status: LS.PENDING_VERIFICATION,
      verificationStatus: BVS.SUBMITTED,
      verificationUpdatedAt: new Date(),
    },
  });

  try {
    if (prisma.listingSearchRequest?.create) {
      await prisma.listingSearchRequest.create({
        data: {
          requesterId: ownerId,
          listingId,
          query: `Business listing verification for ${listing.publicAliasCode ?? (listing as any).public_alias_code ?? listing.title}`,
          searchType: "GELIS",
          status: "SUBMITTED",
        },
      });
    }
  } catch {
    // The listing state is authoritative; the legacy search-request row is best effort.
  }
  return withListingFieldAliases(updated as Record<string, any>);
}

function actorCanUseLegalPortal(actor: {
  accountType?: string | null;
  accountRole?: string | null;
}): boolean {
  if (actor.accountType === "ADMIN") return true;
  return ["LEGAL_CLERK", "LAWYER", "ADMIN"].includes(String(actor.accountRole ?? ""));
}

export interface LegalVerificationInput {
  verificationStatus?: unknown;
  verification_status?: unknown;
  status?: unknown;
  searchReportPdfUrl?: unknown;
  search_report_pdf_url?: unknown;
  gelisFindings?: unknown;
  gelis_findings?: unknown;
  findings?: unknown;
  gelisRef?: unknown;
  gelis_ref?: unknown;
  encumbranceFound?: unknown;
  encumbrance_found?: unknown;
}

export async function recordLegalVerification(
  listingId: string,
  actorId: string,
  input: LegalVerificationInput,
  actor?: { accountType?: string | null; accountRole?: string | null },
) {
  const actingUser =
    actor ??
    (await prisma.user.findUnique({
      where: { id: actorId },
      select: { accountType: true, accountRole: true },
    }));
  if (!actingUser || !actorCanUseLegalPortal(actingUser)) {
    throw new BusinessError(
      "Legal portal access requires a legal clerk, lawyer or admin account",
      403,
      "LEGAL_PORTAL_ACCESS_REQUIRED",
    );
  }

  let listing = await prisma.propertyListing.findUnique({ where: { id: listingId } });
  if (!listing) {
    // The route names the resource "verifications/{id}". In the unified model
    // that is the listing being verified, but a legacy due-diligence request
    // id may also be supplied; resolve it to its listing.
    try {
      const request = await prisma.listingSearchRequest?.findUnique?.({
        where: { id: listingId },
      });
      if (request?.listingId) {
        listing = await prisma.propertyListing.findUnique({ where: { id: request.listingId } });
      }
    } catch {
      // Fall through to 404 below.
    }
  }
  if (!listing) throw new BusinessError("Verification not found", 404, "VERIFICATION_NOT_FOUND");

  const existingStatus =
    listing.verificationStatus ?? (listing as any).verification_status ?? "PENDING";
  const rawStatus =
    input.verificationStatus ?? input.verification_status ?? input.status ?? undefined;
  const nextStatus = rawStatus
    ? normalizeVerificationStatus(rawStatus)
    : (existingStatus as (typeof VERIFICATION_STATUSES)[number]);

  const searchReportPdfUrl =
    input.searchReportPdfUrl !== undefined
      ? input.searchReportPdfUrl
      : input.search_report_pdf_url !== undefined
        ? input.search_report_pdf_url
        : (listing.searchReportPdfUrl ?? (listing as any).search_report_pdf_url);
  const gelisFindings =
    input.gelisFindings !== undefined
      ? input.gelisFindings
      : input.gelis_findings !== undefined
        ? input.gelis_findings
        : input.findings !== undefined
          ? input.findings
          : (listing.gelisFindings ?? (listing as any).gelis_findings);
  const gelisRef =
    input.gelisRef !== undefined
      ? input.gelisRef
      : input.gelis_ref !== undefined
        ? input.gelis_ref
        : (listing.gelisRef ?? (listing as any).gelis_ref);

  const vettingFeePaid =
    listing.vettingFeePaid === true || (listing as any).vetting_fee_paid === true;
  const overlapDetected =
    listing.overlapDetected === true || (listing as any).overlap_detected === true;
  const shouldPublish =
    nextStatus === "GELIS_VERIFIED" && vettingFeePaid === true && overlapDetected === false;

  const now = new Date();
  const priorPublishedAt =
    (listing.publishedAt as Date | null) ?? ((listing as any).published_at as Date | null) ?? null;
  const update: Record<string, unknown> = {
    verificationStatus: nextStatus as BVS,
    searchReportPdfUrl: (searchReportPdfUrl as string | null) ?? null,
    gelisFindings: (gelisFindings as string | null) ?? null,
    gelisRef: (gelisRef as string | null) ?? null,
    verificationUpdatedAt: now,
    publishedToMainApp: shouldPublish,
    publishedAt: shouldPublish ? (priorPublishedAt ?? now) : null,
  };

  if (shouldPublish) {
    update.status = LS.VERIFIED;
    update.verifiedAt = listing.verifiedAt ?? now;
    update.verifiedBy = actorId;
    if (!listing.badge) {
      update.badge = BT.GELIS_CONFIRMED;
      update.badgeIssuedAt = now;
    }
  }

  const updated = await prisma.propertyListing.update({
    where: { id: listingId },
    data: update as never,
  });

  try {
    await logAdminActivity({
      actorId,
      entityType: AdminEntityType.LISTING,
      entityId: listingId,
      action: `LEGAL_VERIFICATION_${nextStatus}`,
      note: (gelisFindings as string | null) ?? (gelisRef as string | null) ?? undefined,
      metadata: {
        verificationStatus: nextStatus,
        searchReportPdfUrl: searchReportPdfUrl ?? null,
        vettingFeePaid,
        overlapDetected,
        publishedToMainApp: shouldPublish,
      },
    });
  } catch {
    // Audit logging must not block the legal portal response.
  }

  let publicationBlocked: string | null = null;
  if (nextStatus === "GELIS_VERIFIED" && !shouldPublish) {
    publicationBlocked = !vettingFeePaid ? "VETTING_FEE_UNPAID" : "OVERLAP_DETECTED";
  }

  return Object.assign(withListingFieldAliases(updated as Record<string, any>), {
    publicationBlocked,
  });
}

// ── Main App public feed serializers ────────────────────────────────────────

function roundCoord(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  return Math.round(value * 100) / 100;
}

/**
 * Public Main App serializer. Owner identity, PII, exact coordinates, address,
 * parcel polygon, legal findings and uploaded documents are stripped.
 */
export function toMainAppListing(row: any) {
  const approxLat = roundCoord(row.latitude);
  const approxLng = roundCoord(row.longitude);
  const alias = row.publicAliasCode ?? row.public_alias_code ?? null;
  const title = row.sanitizedTitle ?? row.sanitized_title ?? row.title ?? null;
  const description =
    row.sanitizedDescription ?? row.sanitized_description ?? row.description ?? null;
  const priceGhs = row.priceGhs ?? row.price_ghs ?? null;
  const publishedAt = row.publishedAt ?? row.published_at ?? null;
  const createdAt = row.createdAt ?? row.created_at ?? null;
  const verificationStatus = row.verificationStatus ?? row.verification_status ?? null;
  return {
    id: row.id,
    publicAliasCode: alias,
    public_alias_code: alias,
    title,
    description,
    priceGhs,
    price_ghs: priceGhs,
    currency: row.currency ?? "GHS",
    type: row.type,
    kind: row.kind,
    region: row.region,
    district: row.district ?? null,
    approximateLocation:
      approxLat !== null && approxLng !== null
        ? { latitude: approxLat, longitude: approxLng }
        : null,
    images: Array.isArray(row.images) ? row.images : [],
    badge: row.badge ?? null,
    verificationStatus,
    verification_status: verificationStatus,
    publishedAt,
    published_at: publishedAt,
    createdAt,
    created_at: createdAt,
  };
}

export async function listBusinessListings(
  ownerId: string,
  filters: { status?: string; published?: string | boolean } = {},
  limit = 20,
  offset = 0,
) {
  const where: Record<string, unknown> = { ownerId };
  if (filters.status) {
    const status = String(filters.status).trim().toUpperCase();
    if ((Object.values(LS) as string[]).includes(status)) where.status = status;
  }
  if (filters.published === true || filters.published === "true") {
    where.publishedToMainApp = true;
  } else if (filters.published === false || filters.published === "false") {
    where.publishedToMainApp = false;
  }
  const take = Math.min(Math.max(Number.isFinite(limit) ? limit : 20, 1), 100);
  const skip = Math.max(Number.isFinite(offset) ? offset : 0, 0);
  const [rows, total] = await Promise.all([
    prisma.propertyListing.findMany({
      where: where as never,
      orderBy: { createdAt: "desc" },
      take,
      skip,
    }),
    prisma.propertyListing.count({ where: where as never }),
  ]);
  return { rows, total };
}

export async function getBusinessListing(ownerId: string, listingId: string) {
  const listing = await prisma.propertyListing.findUnique({ where: { id: listingId } });
  if (!listing) throw new BusinessError("Listing not found", 404, "LISTING_NOT_FOUND");
  if (listing.ownerId !== ownerId) {
    throw new BusinessError("Not your listing", 403, "LISTING_FORBIDDEN");
  }
  return listing;
}

export async function listPublishedMainApp(
  filters: { region?: string; type?: string; kind?: string; q?: string },
  limit = 20,
  offset = 0,
) {
  const where: Record<string, unknown> = { publishedToMainApp: true };
  if (filters.region) where.region = { equals: filters.region, mode: "insensitive" };
  if (filters.type) where.type = normalizeListingType(filters.type);
  if (filters.kind) where.kind = normalizePropertyKind(filters.kind);
  if (filters.q?.trim()) {
    const q = filters.q.trim();
    where.OR = [
      { title: { contains: q, mode: "insensitive" } },
      { sanitizedTitle: { contains: q, mode: "insensitive" } },
      { description: { contains: q, mode: "insensitive" } },
      { sanitizedDescription: { contains: q, mode: "insensitive" } },
      { region: { contains: q, mode: "insensitive" } },
      { publicAliasCode: { contains: q, mode: "insensitive" } },
    ];
  }
  const take = Math.min(Math.max(Number.isFinite(limit) ? limit : 20, 1), 100);
  const skip = Math.max(Number.isFinite(offset) ? offset : 0, 0);
  const [rows, total] = await Promise.all([
    prisma.propertyListing.findMany({
      where: where as never,
      orderBy: { publishedAt: "desc" },
      take,
      skip,
    }),
    prisma.propertyListing.count({ where: where as never }),
  ]);
  return { rows: rows.map(toMainAppListing), total };
}

export async function getPublishedMainAppListing(id: string) {
  const row = await prisma.propertyListing.findUnique({ where: { id } });
  const published =
    row?.publishedToMainApp === true || (row as any)?.published_to_main_app === true;
  if (!row || !published) return null;
  return toMainAppListing(row);
}

// ── Listing reviews screened before indexing ────────────────────────────────

export async function createListingReview(
  authorId: string,
  listingId: string,
  input: { rating?: unknown; body?: unknown },
) {
  const rating = Number(input.rating);
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
    throw new BusinessError("rating must be an integer between 1 and 5", 400, "INVALID_RATING");
  }
  const listing = await prisma.propertyListing.findUnique({ where: { id: listingId } });
  const published =
    listing?.publishedToMainApp === true || (listing as any)?.published_to_main_app === true;
  if (!listing || !published) {
    throw new BusinessError("Listing not found", 404, "LISTING_NOT_FOUND");
  }
  const rawBody = typeof input.body === "string" ? input.body : "";
  const screened = redactDlp(rawBody);
  const review = await prisma.listingReview.upsert({
    where: { listingId_authorId: { listingId, authorId } },
    update: {
      rating,
      body: screened.text,
      sanitizedBody: screened.text,
      nlpFlags: screened.flags,
    },
    create: {
      listingId,
      authorId,
      rating,
      body: screened.text,
      sanitizedBody: screened.text,
      nlpFlags: screened.flags,
    },
  });
  return review;
}

export async function listListingReviews(listingId: string, limit = 20, offset = 0) {
  const take = Math.min(Math.max(Number.isFinite(limit) ? limit : 20, 1), 100);
  const skip = Math.max(Number.isFinite(offset) ? offset : 0, 0);
  const where = { listingId, status: "PUBLISHED" };
  const [rows, total] = await Promise.all([
    prisma.listingReview.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take,
      skip,
      include: { author: { select: { id: true, fullName: true } } },
    }),
    prisma.listingReview.count({ where }),
  ]);
  return {
    rows: rows.map((row) => ({
      ...row,
      body: row.sanitizedBody ?? row.body,
    })),
    total,
  };
}
