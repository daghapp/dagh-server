import crypto from "crypto";
import { prisma } from "../../config/index.js";
import sendEmail from "../../config/resend.config.js";
import { Prisma } from "../../../generated/prisma/client.js";

export type ServiceProduct = "RENTAL" | "LAND_PURCHASE" | "EVISA" | "LAND_TITLE_VERIFICATION";
export type ServiceIntakeStatusValue =
  "NEW" | "TRIAGED" | "FEE_SENT" | "ACTIVE" | "HANDED_OFF" | "COMPLETED" | "CLOSED";

type IntakeInput = {
  product: ServiceProduct;
  sourceType?: string | null;
  sourceRefId?: string | null;
  clientUserId?: string | null;
  payload: Record<string, unknown>;
};

const PRODUCT_LABEL: Record<ServiceProduct, string> = {
  RENTAL: "RENTALS",
  LAND_PURCHASE: "LAND PURCHASE",
  EVISA: "EVISA",
  LAND_TITLE_VERIFICATION: "LAND TITLE VERIFICATION",
};

const STATUS_FLOW: ServiceIntakeStatusValue[] = [
  "NEW",
  "TRIAGED",
  "FEE_SENT",
  "ACTIVE",
  "HANDED_OFF",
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
  // Common client contact
  const clientName = required(payload, "clientName");
  const clientEmail = required(payload, "clientEmail");
  const clientPhone = optional(payload, "clientPhone") ?? optional(payload, "phone");

  const cleaned: Record<string, unknown> = {
    ...payload,
    clientName,
    clientEmail,
    clientPhone,
  };

  if (product === "RENTAL") {
    cleaned.propertyListingId = required(payload, "propertyListingId");
    cleaned.preferredMoveInDate = required(payload, "preferredMoveInDate");
    cleaned.leaseDuration = required(payload, "leaseDuration");
    cleaned.budget = required(payload, "budget");
    cleaned.householdGuestCount = required(payload, "householdGuestCount");
    cleaned.petParkingAccessibilityNotes = optional(payload, "petParkingAccessibilityNotes");
  }

  if (product === "LAND_PURCHASE") {
    cleaned.plotListingId = required(payload, "plotListingId");
    cleaned.intendedUse = required(payload, "intendedUse");
    cleaned.plotSize = required(payload, "plotSize");
    cleaned.budgetRange = required(payload, "budgetRange");
    cleaned.preferredSiteVisitWindow = required(payload, "preferredSiteVisitWindow");
    cleaned.financingPaymentTimeline = required(payload, "financingPaymentTimeline");
  }

  if (product === "EVISA") {
    cleaned.applicantFullName = required(payload, "applicantFullName");
    cleaned.nationality = required(payload, "nationality");
    cleaned.passportNumber = required(payload, "passportNumber");
    cleaned.passportExpiry = required(payload, "passportExpiry");
    cleaned.purposeOfTravel = required(payload, "purposeOfTravel");
    cleaned.intendedArrivalDate = required(payload, "intendedArrivalDate");
    cleaned.intendedDepartureDate = required(payload, "intendedDepartureDate");
    cleaned.portOfEntry = required(payload, "portOfEntry");
    cleaned.hostHotelReference = optional(payload, "hostHotelReference");
  }

  if (product === "LAND_TITLE_VERIFICATION") {
    cleaned.propertyRegion = required(payload, "propertyRegion");
    cleaned.propertyDistrict = required(payload, "propertyDistrict");
    cleaned.propertyNeighborhood = required(payload, "propertyNeighborhood");
    cleaned.digitalAddressOrCoordinates =
      optional(payload, "digitalAddressOrCoordinates") ??
      optional(payload, "digitalAddress") ??
      optional(payload, "coordinates");
    if (!cleaned.digitalAddressOrCoordinates) {
      throw new Error("Missing required field: digitalAddressOrCoordinates");
    }
    cleaned.currentSellerOrAgentName = optional(payload, "currentSellerOrAgentName");
    cleaned.documentUpload = optional(payload, "documentUpload"); // url/ref
  }

  return { cleaned, clientName, clientEmail, clientPhone };
}

function makeTicketId(product: ServiceProduct): string {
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
  const product = PRODUCT_LABEL[input.product];
  const ref = sourceLabel(input, payload);
  const name = asString(payload.clientName) || asString(payload.applicantFullName) || "Client";
  const regionDate = regionOrDate(input.product, payload);
  return `[${product}] | ${ref} | ${name} | ${regionDate} | ${ticketId}`;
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
      const value = Array.isArray(v)
        ? v.join(", ")
        : typeof v === "object"
          ? JSON.stringify(v)
          : String(v);
      return `<tr><td style="padding:6px 8px;border:1px solid #ddd;font-weight:600">${escapeHtml(k)}</td><td style="padding:6px 8px;border:1px solid #ddd">${escapeHtml(value)}</td></tr>`;
    })
    .join("");

  const attachments = args.attachments.length
    ? `<ul>${args.attachments.map((a) => `<li><a href="${escapeHtml(a)}">${escapeHtml(a)}</a></li>`).join("")}</ul>`
    : "<p>None</p>";

  return `
    <div style="font-family:Arial,sans-serif;line-height:1.5;color:#111">
      <h2>SDR Global Service Intake</h2>
      <p><strong>Ticket ID:</strong> ${escapeHtml(args.ticketId)}</p>
      <p><strong>Timestamp:</strong> ${escapeHtml(args.createdAt.toISOString())}</p>
      <p><strong>Product:</strong> ${escapeHtml(PRODUCT_LABEL[args.product])}</p>
      <p><strong>Source:</strong> ${escapeHtml(args.sourceType || "Community Module")} (${escapeHtml(args.sourceRefId || "N/A")})</p>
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
  const { cleaned, clientName, clientEmail, clientPhone } = validatePayload(product, payloadRaw);

  const attachments = Array.isArray(payloadRaw.attachments)
    ? payloadRaw.attachments.filter(
        (v): v is string => typeof v === "string" && v.trim().length > 0,
      )
    : typeof payloadRaw.documentUpload === "string" && payloadRaw.documentUpload.trim()
      ? [payloadRaw.documentUpload.trim()]
      : [];

  const ticketId = makeTicketId(product);
  const maskedClientCode = makeMaskedClientCode();
  const sourceType = asOptionalString(input.sourceType) ?? "COMMUNITY_MODULE";
  const sourceRefId =
    asOptionalString(input.sourceRefId) ??
    sourceLabel({ product, sourceType, sourceRefId: null, payload: cleaned }, cleaned);

  const intake = await prisma.serviceIntake.create({
    data: {
      ticketId,
      product,
      status: "NEW",
      sourceType,
      sourceRefId: sourceRefId === "N/A" ? null : sourceRefId,
      clientUserId: asOptionalString(input.clientUserId),
      clientName,
      clientEmail,
      clientPhone,
      payload: cleaned as Prisma.InputJsonValue,
      attachments,
      maskedClientCode,
    },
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

  return toIntakeResponse(intake);
}

export async function listServiceIntakes(filters: {
  product?: unknown;
  status?: unknown;
  clientUserId?: string;
  limit?: number;
  offset?: number;
}) {
  const where: Prisma.ServiceIntakeWhereInput = {};
  if (filters.product) where.product = normalizeProduct(filters.product);
  if (filters.status) where.status = normalizeStatus(filters.status);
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
    status,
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
