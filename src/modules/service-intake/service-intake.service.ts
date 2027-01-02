import crypto from "crypto";
import cloudinary from "../../config/cloudinary.js";
import { prisma } from "../../config/index.js";
import sendEmail from "../../config/resend.config.js";
import { Prisma } from "../../../generated/prisma/client.js";

export type ServiceProduct = "RENTAL" | "LAND_PURCHASE" | "EVISA" | "LAND_TITLE_VERIFICATION";
export type ServiceIntakeStatusValue =
  | "NEW"
  | "TRIAGED"
  | "DOCS_VERIFIED"
  | "FEE_SENT"
  | "ACTIVE"
  | "SUBMITTED"
  | "HANDED_OFF"
  | "APPROVED"
  | "ISSUED"
  | "COMPLETED"
  | "CLOSED";

type IntakeInput = {
  product: ServiceProduct;
  clientRequestId?: unknown;
  sourceType?: string | null;
  sourceRefId?: string | null;
  sourceModule?: string | null;
  sourceReference?: string | null;
  sourceTitle?: string | null;
  clientUserId?: string | null;
  payload: Record<string, unknown>;
};

const PRODUCT_LABEL: Record<ServiceProduct, string> = {
  RENTAL: "RENTALS",
  LAND_PURCHASE: "LAND PURCHASE",
  EVISA: "EVISA",
  LAND_TITLE_VERIFICATION: "LAND TITLE VERIFICATION",
};

const LAND_VERIFICATION_URL = "https://diasporaaffairsgh.org/land-search/";

const STATUS_FLOW: ServiceIntakeStatusValue[] = [
  "NEW",
  "TRIAGED",
  "DOCS_VERIFIED",
  "FEE_SENT",
  "ACTIVE",
  "SUBMITTED",
  "HANDED_OFF",
  "APPROVED",
  "ISSUED",
  "COMPLETED",
  "CLOSED",
];

function asString(v: unknown): string {
  return typeof v === "string" ? v.trim() : "";
}

function asOptionalString(v: unknown): string | null {
  const s = asString(v);
  return s || null;
}

function required(payload: Record<string, unknown>, key: string): string {
  const value = asString(payload[key]);
  if (!value) throw new Error(`Missing required field: ${key}`);
  return value;
}

function optional(payload: Record<string, unknown>, key: string): string | null {
  return asOptionalString(payload[key]);
}

function normalizeProduct(v: unknown): ServiceProduct {
  const raw = asString(v).toUpperCase();
  const map: Record<string, ServiceProduct> = {
    RENTAL: "RENTAL",
    RENTALS: "RENTAL",
    LAND_PURCHASE: "LAND_PURCHASE",
    "LAND PURCHASE": "LAND_PURCHASE",
    EVISA: "EVISA",
    E_VISA: "EVISA",
    LAND_TITLE_VERIFICATION: "LAND_TITLE_VERIFICATION",
    "LAND TITLE VERIFICATION": "LAND_TITLE_VERIFICATION",
    TITLE_VERIFICATION: "LAND_TITLE_VERIFICATION",
  };
  const product = map[raw];
  if (!product) throw new Error("Invalid product");
  return product;
}

function normalizeStatus(v: unknown): ServiceIntakeStatusValue {
  const raw = asString(v).toUpperCase() as ServiceIntakeStatusValue;
  if (!STATUS_FLOW.includes(raw)) throw new Error("Invalid status");
  return raw;
}

function validatePayload(product: ServiceProduct, payload: Record<string, unknown>) {
  // Accept both legacy flat fields and handoff contract (contact/details).
  const clientName =
    asOptionalString(payload.clientName) ??
    asOptionalString(payload.name) ??
    asOptionalString(payload.applicantFullName);
  const clientEmail = asOptionalString(payload.clientEmail) ?? asOptionalString(payload.email);
  const clientPhone =
    asOptionalString(payload.clientPhone) ??
    asOptionalString(payload.phone) ??
    asOptionalString(payload.phoneWhatsApp);
  if (!clientName) throw new Error("Missing required field: clientName");
  if (!clientEmail) throw new Error("Missing required field: clientEmail");

  const cleaned: Record<string, unknown> = {
    ...payload,
    clientName,
    clientEmail,
    clientPhone,
  };

  if (product === "RENTAL") {
    cleaned.propertyListingId =
      optional(payload, "propertyListingId") ?? optional(payload, "listingReference");
    cleaned.preferredMoveInDate =
      optional(payload, "preferredMoveInDate") ?? required(payload, "moveInDate");
    cleaned.leaseDuration = required(payload, "leaseDuration");
    cleaned.budget = required(payload, "budget");
    if (payload.currency !== undefined) cleaned.currency = required(payload, "currency");
    cleaned.householdGuestCount =
      optional(payload, "householdGuestCount") ?? String(required(payload, "occupants"));
    cleaned.petParkingAccessibilityNotes =
      optional(payload, "petParkingAccessibilityNotes") ?? optional(payload, "notes");
    cleaned.area = optional(payload, "area");
  }

  if (product === "LAND_PURCHASE") {
    cleaned.plotListingId =
      optional(payload, "plotListingId") ?? optional(payload, "listingReference");
    cleaned.intendedUse = required(payload, "intendedUse");
    cleaned.plotSize = required(payload, "plotSize");
    const min = optional(payload, "budgetMin");
    const max = optional(payload, "budgetMax");
    cleaned.budgetRange =
      optional(payload, "budgetRange") ??
      (min && max ? `${min}-${max}` : min || max || required(payload, "budgetRange"));
    if (min) cleaned.budgetMin = min;
    if (max) cleaned.budgetMax = max;
    if (payload.currency !== undefined) cleaned.currency = required(payload, "currency");
    const visitFrom = optional(payload, "visitFrom");
    const visitTo = optional(payload, "visitTo");
    cleaned.preferredSiteVisitWindow =
      optional(payload, "preferredSiteVisitWindow") ??
      (visitFrom && visitTo
        ? `${visitFrom} to ${visitTo}`
        : visitFrom || visitTo || required(payload, "preferredSiteVisitWindow"));
    cleaned.financingPaymentTimeline =
      optional(payload, "financingPaymentTimeline") ?? required(payload, "paymentTimeline");
    cleaned.area = optional(payload, "area");
  }

  if (product === "EVISA") {
    cleaned.applicantFullName =
      optional(payload, "applicantFullName") ?? optional(payload, "clientName") ?? clientName;
    cleaned.nationality = required(payload, "nationality");
    cleaned.dateOfBirth = optional(payload, "dateOfBirth");
    cleaned.gender = optional(payload, "gender");
    cleaned.email = optional(payload, "email") ?? clientEmail;
    cleaned.phoneWhatsApp =
      optional(payload, "phoneWhatsApp") ?? clientPhone ?? optional(payload, "phone");

    cleaned.passportNumber = required(payload, "passportNumber");
    cleaned.passportIssueDate = optional(payload, "passportIssueDate");
    cleaned.passportExpiry = required(payload, "passportExpiry");
    cleaned.passportIssuingCountry = optional(payload, "passportIssuingCountry");

    cleaned.purposeOfTravel = optional(payload, "purposeOfTravel") ?? required(payload, "purpose");
    cleaned.intendedArrivalDate =
      optional(payload, "intendedArrivalDate") ?? required(payload, "arrivalDate");
    cleaned.intendedDepartureDate =
      optional(payload, "intendedDepartureDate") ?? required(payload, "departureDate");
    cleaned.portOfEntry = required(payload, "portOfEntry");
    cleaned.flightDetails = optional(payload, "flightDetails");

    cleaned.accommodationOrHost =
      optional(payload, "accommodationOrHost") ??
      optional(payload, "hostHotelReference") ??
      optional(payload, "host");
    cleaned.hotelName = optional(payload, "hotelName");
    cleaned.hotelAddress = optional(payload, "hotelAddress");
    cleaned.hostContactDetails = optional(payload, "hostContactDetails");

    cleaned.passportBioDataPageUrl =
      optional(payload, "passportBioDataPageUrl") ?? optional(payload, "passportBioDataPage");
    cleaned.passportPhotoUrl =
      optional(payload, "passportPhotoUrl") ?? optional(payload, "passportPhoto");
    cleaned.returnTicketOrItineraryUrl =
      optional(payload, "returnTicketOrItineraryUrl") ??
      optional(payload, "returnTicketOrItinerary");
    cleaned.invitationOrHostLetterUrl =
      optional(payload, "invitationOrHostLetterUrl") ?? optional(payload, "invitationOrHostLetter");
  }

  if (product === "LAND_TITLE_VERIFICATION") {
    cleaned.propertyRegion = optional(payload, "propertyRegion") ?? required(payload, "region");
    cleaned.propertyDistrict =
      optional(payload, "propertyDistrict") ?? required(payload, "district");
    cleaned.propertyNeighborhood =
      optional(payload, "propertyNeighborhood") ?? required(payload, "neighborhood");
    const digital =
      optional(payload, "digitalAddressOrCoordinates") ?? optional(payload, "digitalAddress");
    const coords =
      payload.latitude !== undefined && payload.longitude !== undefined
        ? `${payload.latitude},${payload.longitude}`
        : optional(payload, "coordinates");
    cleaned.digitalAddressOrCoordinates = digital ?? coords ?? null;
    cleaned.digitalAddress = optional(payload, "digitalAddress") ?? digital;
    if (payload.latitude !== undefined) cleaned.latitude = payload.latitude;
    if (payload.longitude !== undefined) cleaned.longitude = payload.longitude;
    cleaned.currentSellerOrAgentName =
      optional(payload, "currentSellerOrAgentName") ?? optional(payload, "sellerName");
    cleaned.documentUpload = optional(payload, "documentUpload");
  }

  return { cleaned, clientName, clientEmail, clientPhone };
}

function makeTicketId(product: ServiceProduct): string {
  if (product === "EVISA") {
    const year = new Date().getUTCFullYear();
    const seq = String(crypto.randomInt(0, 10000)).padStart(4, "0");
    return `EV-${year}-${seq}`;
  }
  const prefix: Record<ServiceProduct, string> = {
    RENTAL: "RNT",
    LAND_PURCHASE: "LND",
    EVISA: "EVS",
    LAND_TITLE_VERIFICATION: "LTV",
  };
  const date = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  const rand = crypto.randomInt(100000, 999999);
  return `SDR-${prefix[product]}-${date}-${rand}`;
}

function makeMaskedClientCode(): string {
  return `Client #GH-${crypto.randomInt(1000, 10000)}`;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function sourceLabel(input: IntakeInput, payload: Record<string, unknown>): string {
  const ref =
    input.sourceRefId ||
    optional(payload, "propertyListingId") ||
    optional(payload, "plotListingId") ||
    optional(payload, "postId") ||
    optional(payload, "listingId");
  return ref || "N/A";
}

function regionOrDate(product: ServiceProduct, payload: Record<string, unknown>): string {
  if (product === "RENTAL")
    return asString(payload.preferredMoveInDate) || new Date().toISOString().slice(0, 10);
  if (product === "LAND_PURCHASE")
    return asString(payload.preferredSiteVisitWindow) || new Date().toISOString().slice(0, 10);
  if (product === "EVISA")
    return asString(payload.intendedArrivalDate) || new Date().toISOString().slice(0, 10);
  const region = [payload.propertyNeighborhood, payload.propertyDistrict, payload.propertyRegion]
    .map((v) => asString(v))
    .filter(Boolean)
    .join(", ");
  return region || new Date().toISOString().slice(0, 10);
}

function buildSubject(
  input: IntakeInput,
  payload: Record<string, unknown>,
  ticketId: string,
): string {
  if (input.product === "EVISA") {
    const name = asString(payload.applicantFullName) || asString(payload.clientName) || "Client";
    const arrivalDate =
      asString(payload.intendedArrivalDate) || new Date().toISOString().slice(0, 10);
    return `EVISA | ${ticketId} | ${name} | ${arrivalDate}`;
  }
  const product = PRODUCT_LABEL[input.product];
  const ref = sourceLabel(input, payload);
  const name = asString(payload.clientName) || asString(payload.applicantFullName) || "Client";
  const regionDate = regionOrDate(input.product, payload);
  return `[${product}] | ${ref} | ${name} | ${regionDate} | ${ticketId}`;
}

function redactForEmail(key: string, value: unknown): string {
  const raw = Array.isArray(value)
    ? value.join(", ")
    : typeof value === "object" && value !== null
      ? JSON.stringify(value)
      : String(value ?? "");
  if (/passport(number)?/i.test(key) && raw.trim()) {
    const compact = raw.replace(/\s+/g, "");
    const tail = compact.slice(-3);
    return tail ? `***${tail}` : "***";
  }
  return raw;
}

function buildEmailHtml(args: {
  ticketId: string;
  createdAt: Date;
  product: ServiceProduct;
  sourceType?: string | null;
  sourceRefId?: string | null;
  payload: Record<string, unknown>;
  attachments: string[];
}): string {
  const rows = Object.entries(args.payload)
    .filter(([, v]) => v !== null && v !== undefined && String(v).trim() !== "")
    .map(([k, v]) => {
      const value = redactForEmail(k, v);
      return `<tr><td style="padding:6px 8px;border:1px solid #ddd;font-weight:600">${escapeHtml(k)}</td><td style="padding:6px 8px;border:1px solid #ddd">${escapeHtml(value)}</td></tr>`;
    })
    .join("");

  const attachments = args.attachments.length
    ? `<ul>${args.attachments.map((a) => `<li><a href="${escapeHtml(a)}">${escapeHtml(a)}</a></li>`).join("")}</ul>`
    : "<p>None</p>";

  const sourceText =
    args.product === "EVISA"
      ? "App – e-Visa Module (formerly Visa on Arrival)"
      : `${args.sourceType || "Community Module"} (${args.sourceRefId || "N/A"})`;
  const landLink =
    args.product === "LAND_TITLE_VERIFICATION"
      ? `<p><strong>Land verification reference:</strong> <a href="${escapeHtml(LAND_VERIFICATION_URL)}">${escapeHtml(LAND_VERIFICATION_URL)}</a></p>`
      : "";

  return `
    <div style="font-family:Arial,sans-serif;line-height:1.5;color:#111">
      <h2>SDR Global Service Intake</h2>
      <p><strong>Ticket ID:</strong> ${escapeHtml(args.ticketId)}</p>
      <p><strong>Timestamp:</strong> ${escapeHtml(args.createdAt.toISOString())}</p>
      <p><strong>Product:</strong> ${escapeHtml(PRODUCT_LABEL[args.product])}</p>
      <p><strong>Source:</strong> ${escapeHtml(sourceText)}</p>
      ${landLink}
      <p><strong>Status:</strong> NEW – PENDING TRIAGE</p>
      <h3>Client / Request Details</h3>
      <table style="border-collapse:collapse;width:100%;max-width:900px">${rows}</table>
      <h3>Attachments</h3>
      ${attachments}
      <p style="margin-top:16px;color:#555">Internal SDR Global intake. Do not disclose client contact details to providers/Business App parties.</p>
    </div>
  `;
}

function toIntakeResponse(row: any) {
  return row;
}

export async function createServiceIntake(input: IntakeInput) {
  const product = normalizeProduct(input.product);
  const payloadRaw = (
    input.payload && typeof input.payload === "object" ? input.payload : {}
  ) as Record<string, unknown>;
  const clientRequestId = asOptionalString(input.clientRequestId ?? payloadRaw.clientRequestId);
  const clientUserId = asOptionalString(input.clientUserId);

  if (clientRequestId && clientUserId) {
    const existing = await prisma.serviceIntake.findFirst({
      where: { clientUserId, clientRequestId } as any,
    });
    if (existing) return { intake: toIntakeResponse(existing), created: false as const };
  }

  const { cleaned, clientName, clientEmail, clientPhone } = validatePayload(product, payloadRaw);

  const attachmentCandidates = [
    ...(Array.isArray(payloadRaw.attachments)
      ? payloadRaw.attachments.filter(
          (v): v is string => typeof v === "string" && v.trim().length > 0,
        )
      : []),
    ...(typeof payloadRaw.documentUpload === "string" && payloadRaw.documentUpload.trim()
      ? [payloadRaw.documentUpload.trim()]
      : []),
    ...[
      "passportBioDataPageUrl",
      "passportBioDataPage",
      "passportPhotoUrl",
      "passportPhoto",
      "returnTicketOrItineraryUrl",
      "returnTicketOrItinerary",
      "invitationOrHostLetterUrl",
      "invitationOrHostLetter",
    ]
      .map((k) => asOptionalString(payloadRaw[k]))
      .filter((v): v is string => Boolean(v)),
  ];
  const attachments = [...new Set(attachmentCandidates)];

  const ticketId = makeTicketId(product);
  const maskedClientCode = makeMaskedClientCode();
  const sourceType = asOptionalString(input.sourceType) ?? "COMMUNITY_MODULE";
  const sourceRefId =
    asOptionalString(input.sourceRefId) ??
    sourceLabel({ product, sourceType, sourceRefId: null, payload: cleaned }, cleaned);

  const intake = await prisma.serviceIntake.create({
    data: {
      ticketId,
      clientRequestId,
      product,
      status: "NEW",
      sourceType,
      sourceRefId: sourceRefId === "N/A" ? null : sourceRefId,
      sourceModule: asOptionalString(input.sourceModule),
      sourceReference: asOptionalString(input.sourceReference),
      sourceTitle: asOptionalString(input.sourceTitle),
      clientUserId,
      clientName,
      clientEmail,
      clientPhone,
      payload: cleaned as Prisma.InputJsonValue,
      attachments,
      maskedClientCode,
    } as any,
  });

  await prisma.serviceIntakeAudit.create({
    data: {
      intakeId: intake.id,
      actorId: asOptionalString(input.clientUserId),
      action: "INTAKE_CREATED",
      toStatus: "NEW",
      metadata: { product, ticketId, sourceType, sourceRefId },
    },
  });

  // Email routing to SDR Global staff inbox (never provider/business app directly).
  const inbox =
    process.env.SDR_INTAKE_EMAIL ||
    process.env.SDR_OPERATIONS_EMAIL ||
    process.env.ADMIN_ALERT_EMAIL;
  if (inbox) {
    try {
      await sendEmail({
        email: inbox,
        subject: buildSubject(
          { product, sourceType, sourceRefId, payload: cleaned },
          cleaned,
          ticketId,
        ),
        html: buildEmailHtml({
          ticketId,
          createdAt: intake.createdAt,
          product,
          sourceType,
          sourceRefId,
          payload: cleaned,
          attachments,
        }),
      });
      await prisma.serviceIntakeAudit.create({
        data: {
          intakeId: intake.id,
          actorId: null,
          action: "SDR_EMAIL_SENT",
          toStatus: "NEW",
          metadata: { inbox },
        },
      });
    } catch (error) {
      console.error("[service-intake] failed to send SDR email", {
        intakeId: intake.id,
        ticketId,
        error,
      });
      await prisma.serviceIntakeAudit.create({
        data: {
          intakeId: intake.id,
          actorId: null,
          action: "SDR_EMAIL_FAILED",
          toStatus: "NEW",
          metadata: { inbox, error: (error as Error)?.message || "unknown" },
        },
      });
      // Do not fail intake creation; ticket is stored for staff follow-up.
    }
  } else {
    console.warn(
      "[service-intake] SDR_INTAKE_EMAIL not configured; intake stored without email dispatch",
      { ticketId },
    );
  }

  return { intake: toIntakeResponse(intake), created: true as const };
}

export async function listServiceIntakes(filters: {
  product?: unknown;
  status?: unknown;
  clientUserId?: string;
  limit?: number;
  offset?: number;
}) {
  const where: Prisma.ServiceIntakeWhereInput = {};
  if (filters.product) where.product = normalizeProduct(filters.product) as any;
  if (filters.status) where.status = normalizeStatus(filters.status) as any;
  if (filters.clientUserId) where.clientUserId = filters.clientUserId;
  const limit = Math.min(Math.max(filters.limit ?? 50, 1), 100);
  const offset = Math.max(filters.offset ?? 0, 0);

  const [rows, total] = await Promise.all([
    prisma.serviceIntake.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take: limit,
      skip: offset,
    }),
    prisma.serviceIntake.count({ where }),
  ]);
  return { rows, total, limit, offset };
}

export async function getServiceIntake(id: string) {
  return prisma.serviceIntake.findUnique({
    where: { id },
    include: { audits: { orderBy: { createdAt: "desc" } } },
  });
}

export async function getServiceIntakeByTicket(ticketId: string) {
  return prisma.serviceIntake.findUnique({
    where: { ticketId },
    include: { audits: { orderBy: { createdAt: "desc" } } },
  });
}

export async function addServiceIntakeDocument(input: {
  intakeId: string;
  userId: string;
  file: { buffer: Buffer; originalname: string; mimetype: string; size: number };
}) {
  const intake = await prisma.serviceIntake.findUnique({ where: { id: input.intakeId } });
  if (!intake) throw new Error("Intake not found");
  if (intake.clientUserId !== input.userId) throw new Error("Forbidden");

  const existing = Array.isArray(intake.attachments) ? intake.attachments : [];
  if (existing.length >= 5) throw new Error("Maximum of 5 documents allowed");

  const allowed = new Set([
    "application/pdf",
    "image/jpeg",
    "image/png",
    "image/webp",
    "image/heic",
    "image/heif",
  ]);
  if (!allowed.has(input.file.mimetype)) throw new Error("Only PDF or image files are allowed");
  if (input.file.size > 10 * 1024 * 1024) throw new Error("File too large");

  const uploadResult = await new Promise<any>((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      {
        folder: "sdr-intake-docs",
        resource_type: "auto",
        type: "authenticated",
        use_filename: true,
        unique_filename: true,
      },
      (error, result) => (error ? reject(error) : resolve(result)),
    );
    stream.end(input.file.buffer);
  });

  const url = String(uploadResult?.secure_url || uploadResult?.url || "");
  if (!url) throw new Error("Upload failed");
  const stored = JSON.stringify({
    url,
    publicId: uploadResult?.public_id ?? null,
    resourceType: uploadResult?.resource_type ?? "image",
    format: uploadResult?.format ?? null,
    originalName: input.file.originalname,
  });

  const updated = await prisma.serviceIntake.update({
    where: { id: intake.id },
    data: { attachments: [...existing, stored] },
  });
  await prisma.serviceIntakeAudit.create({
    data: {
      intakeId: intake.id,
      actorId: input.userId,
      action: "DOCUMENT_UPLOADED",
      toStatus: intake.status,
      metadata: { count: updated.attachments.length, publicId: uploadResult?.public_id ?? null },
    },
  });
  return {
    id: updated.id,
    attachments: updated.attachments,
    document: { url, originalName: input.file.originalname },
  };
}

function parseStoredAttachment(value: string): {
  url: string;
  publicId?: string | null;
  resourceType?: string | null;
  format?: string | null;
  originalName?: string | null;
} {
  try {
    const parsed = JSON.parse(value);
    if (parsed && typeof parsed === "object" && typeof parsed.url === "string") {
      return {
        url: parsed.url,
        publicId: parsed.publicId ?? null,
        resourceType: parsed.resourceType ?? null,
        format: parsed.format ?? null,
        originalName: parsed.originalName ?? null,
      };
    }
  } catch {
    // legacy plain URL
  }
  return { url: value };
}

export async function getServiceIntakeDocumentAccess(input: { intakeId: string; index: number }) {
  const intake = await prisma.serviceIntake.findUnique({ where: { id: input.intakeId } });
  if (!intake) throw new Error("Intake not found");
  const attachments = Array.isArray(intake.attachments) ? intake.attachments : [];
  const raw = attachments[input.index];
  if (!raw) throw new Error("Document not found");
  const doc = parseStoredAttachment(raw);
  // Staff-only endpoint. Return signed URL when we have a publicId; otherwise return stored URL.
  if (doc.publicId) {
    const signed = cloudinary.url(doc.publicId, {
      secure: true,
      sign_url: true,
      type: "authenticated",
      resource_type: (doc.resourceType as any) || "image",
      format: doc.format || undefined,
      expires_at: Math.floor(Date.now() / 1000) + 5 * 60,
    });
    return { ...doc, signedUrl: signed, expiresInSeconds: 300 };
  }
  return { ...doc, signedUrl: doc.url, expiresInSeconds: null };
}

export async function updateServiceIntakeStatus(input: {
  id: string;
  status: unknown;
  actorId?: string | null;
  staffNotes?: unknown;
  feeAmount?: unknown;
  feeCurrency?: unknown;
  businessInquiryId?: unknown;
  assignedToId?: unknown;
}) {
  const existing = await prisma.serviceIntake.findUnique({ where: { id: input.id } });
  if (!existing) throw new Error("Intake not found");

  const status = normalizeStatus(input.status);
  const now = new Date();
  const data: Prisma.ServiceIntakeUpdateInput = {
    status: status as any,
    ...(asOptionalString(input.staffNotes) !== null
      ? { staffNotes: asString(input.staffNotes) }
      : {}),
    ...(asOptionalString(input.assignedToId) ? { assignedToId: asString(input.assignedToId) } : {}),
    ...(asOptionalString(input.businessInquiryId)
      ? { businessInquiryId: asString(input.businessInquiryId) }
      : {}),
  };

  if (input.feeAmount !== undefined && input.feeAmount !== null && input.feeAmount !== "") {
    const amount = Number(input.feeAmount);
    if (!Number.isFinite(amount) || amount < 0) throw new Error("Invalid feeAmount");
    data.feeAmount = amount;
    data.feeCurrency = asOptionalString(input.feeCurrency) ?? existing.feeCurrency ?? "GHS";
  }
  if (status === "FEE_SENT") data.feeSentAt = existing.feeSentAt ?? now;
  if (status === "HANDED_OFF") data.handedOffAt = existing.handedOffAt ?? now;
  if (status === "COMPLETED") data.completedAt = existing.completedAt ?? now;
  if (status === "CLOSED") data.closedAt = existing.closedAt ?? now;

  const updated = await prisma.serviceIntake.update({ where: { id: input.id }, data });
  await prisma.serviceIntakeAudit.create({
    data: {
      intakeId: updated.id,
      actorId: asOptionalString(input.actorId),
      action: "STATUS_UPDATED",
      fromStatus: existing.status,
      toStatus: status,
      metadata: {
        feeAmount: updated.feeAmount?.toString() ?? null,
        feeCurrency: updated.feeCurrency ?? null,
        businessInquiryId: updated.businessInquiryId ?? null,
      },
    },
  });

  return updated;
}
