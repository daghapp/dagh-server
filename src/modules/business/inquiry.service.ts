import crypto from "crypto";
import { prisma } from "../../config/index.js";
import { redactDlp } from "../../helpers/dlp-redaction.js";
import { getSocketIO, userRoom } from "../../sockets/io.js";
import { BusinessError } from "./business.errors.js";

/**
 * SDR-moderated property inquiries and the three-party restricted thread.
 *
 * Client alias <-> SDR staff <-> Owner. The owner receives a one-time access
 * code through the Business App; presenting it unlocks the thread. Every
 * message is DLP-redacted before storage and sensitive attempts are written to
 * the legal-handoff audit trail.
 */

export const INQUIRY_STATUSES = {
  PENDING_OWNER_ACCEPTANCE: "PENDING_OWNER_ACCEPTANCE",
  ACCEPTED: "ACCEPTED",
  DECLINED: "DECLINED",
  CLOSED: "CLOSED",
} as const;

export function generateClientAliasCode(): string {
  return `SDR-CLIENT-${crypto.randomInt(1000, 10000)}`;
}

export function generateOwnerAccessCode(): string {
  return crypto.randomInt(0, 1_000_000).toString().padStart(6, "0");
}

function ownerCodeTtlMs(): number {
  const hours = Number(process.env.OWNER_ACCESS_CODE_TTL_HOURS || 72);
  const safe = Number.isFinite(hours) && hours > 0 ? Math.min(hours, 24 * 14) : 72;
  return safe * 60 * 60 * 1000;
}

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  if (left.length !== right.length) return false;
  return crypto.timingSafeEqual(left, right);
}

async function assignSdrStaff(): Promise<string> {
  const configured = process.env.SDR_DEFAULT_STAFF_ID;
  if (configured) return configured;

  try {
    const staff = await prisma.user.findFirst({
      where: {
        accountRole: "SDR_STAFF",
        accountStatus: "ACTIVE",
        isDeleted: false,
      },
      orderBy: { createdAt: "asc" },
      select: { id: true },
    });
    if (staff?.id) return staff.id;
  } catch {
    // Fall through to admin fallback.
  }

  try {
    const admin = await prisma.user.findFirst({
      where: { accountType: "ADMIN", accountStatus: "ACTIVE", isDeleted: false },
      orderBy: { createdAt: "asc" },
      select: { id: true },
    });
    if (admin?.id) return admin.id;
  } catch {
    // No staff available.
  }

  throw new BusinessError(
    "No SDR staff handler is available to moderate this inquiry",
    503,
    "NO_SDR_STAFF_AVAILABLE",
  );
}

async function writeAudit(input: {
  inquiryId: string;
  actorId?: string | null;
  actorRole?: string | null;
  action: string;
  flags?: string[];
  metadata?: Record<string, unknown>;
}) {
  try {
    if (!prisma.inquiryAuditLog?.create) return;
    await prisma.inquiryAuditLog.create({
      data: {
        inquiryId: input.inquiryId,
        actorId: input.actorId ?? null,
        actorRole: input.actorRole ?? null,
        action: input.action,
        flags: input.flags ?? [],
        ...(input.metadata ? { metadata: input.metadata as object } : {}),
      },
    });
  } catch {
    // Audit writes are best-effort and must not break the thread action.
  }
}

async function dispatchOwnerAccessCode(
  inquiry: {
    id: string;
    listingId: string;
    ownerId: string;
    clientAliasCode: string;
    ownerAccessCodeExpiresAt?: Date | null;
  },
  ownerAccessCode: string,
  listingAliasCode?: string | null,
) {
  const expiresAt = inquiry.ownerAccessCodeExpiresAt?.toISOString() ?? null;
  const payload = {
    type: "BUSINESS_INQUIRY_OWNER_ACCESS_CODE",
    inquiryId: inquiry.id,
    inquiry_id: inquiry.id,
    listingId: inquiry.listingId,
    listing_id: inquiry.listingId,
    publicAliasCode: listingAliasCode ?? null,
    public_alias_code: listingAliasCode ?? null,
    clientAliasCode: inquiry.clientAliasCode,
    client_alias_code: inquiry.clientAliasCode,
    ownerAccessCode,
    owner_access_code: ownerAccessCode,
    expiresAt,
    expires_at: expiresAt,
    route: "/business/inquiries",
  };

  try {
    const io = getSocketIO();
    if (io) {
      io.to(userRoom(inquiry.ownerId)).emit("business:inquiry_owner_access_code", payload);
    }
  } catch {
    // Realtime delivery is best-effort; the outbox row is durable.
  }

  try {
    if (prisma.notificationOutbox?.upsert) {
      await prisma.notificationOutbox.upsert({
        where: {
          eventType_aggregateId_recipientUserId: {
            eventType: "BUSINESS_INQUIRY_OWNER_ACCESS_CODE",
            aggregateId: inquiry.id,
            recipientUserId: inquiry.ownerId,
          },
        },
        update: { payload: payload as object, status: "PENDING" },
        create: {
          eventType: "BUSINESS_INQUIRY_OWNER_ACCESS_CODE",
          aggregateId: inquiry.id,
          recipientUserId: inquiry.ownerId,
          payload: payload as object,
        },
      });
    }
  } catch {
    // Outbox failure does not roll back the inquiry.
  }
}

export interface CreateInquiryInput {
  serviceFeeConfirmed?: unknown;
  clientServiceFeeConfirmed?: unknown;
  clientServiceFeePaid?: unknown;
  serviceFeePaid?: unknown;
  service_fee_confirmed?: unknown;
  client_service_fee_confirmed?: unknown;
  service_fee_paid?: unknown;
  serviceFeePaymentReference?: unknown;
  service_fee_payment_reference?: unknown;
  serviceFeePaymentId?: unknown;
  service_fee_payment_id?: unknown;
  paymentReference?: unknown;
  payment_reference?: unknown;
}

export async function createInquiry(
  clientId: string,
  listingId: string,
  input: CreateInquiryInput = {},
) {
  const listing = await prisma.propertyListing.findUnique({ where: { id: listingId } });
  const published =
    listing?.publishedToMainApp === true || (listing as any)?.published_to_main_app === true;
  if (!listing || !published) {
    throw new BusinessError("Listing not found", 404, "LISTING_NOT_FOUND");
  }
  const listingOwnerId = listing.ownerId ?? (listing as any).owner_id;
  if (listingOwnerId === clientId) {
    throw new BusinessError(
      "You cannot inquire about your own listing",
      400,
      "CANNOT_INQUIRE_OWN_LISTING",
    );
  }

  const confirmed =
    input.serviceFeeConfirmed === true ||
    input.clientServiceFeeConfirmed === true ||
    input.clientServiceFeePaid === true ||
    input.serviceFeePaid === true ||
    input.service_fee_confirmed === true ||
    input.client_service_fee_confirmed === true ||
    input.service_fee_paid === true;
  const rawReference =
    input.serviceFeePaymentReference ??
    input.service_fee_payment_reference ??
    input.paymentReference ??
    input.payment_reference;
  const rawPaymentId = input.serviceFeePaymentId ?? input.service_fee_payment_id;
  const reference =
    typeof rawReference === "string" && rawReference.trim() ? rawReference.trim() : null;
  const suppliedPaymentId =
    typeof rawPaymentId === "string" && rawPaymentId.trim() ? rawPaymentId.trim() : null;

  let paymentId: string | null = null;
  if (reference || suppliedPaymentId) {
    const payment = reference
      ? await prisma.payment.findUnique({ where: { reference } })
      : await prisma.payment.findUnique({ where: { id: suppliedPaymentId as string } });
    if (!payment || payment.status !== "SUCCESS") {
      throw new BusinessError(
        "Client service fee payment has not been confirmed",
        402,
        "SERVICE_FEE_NOT_CONFIRMED",
      );
    }
    if (payment.userId && payment.userId !== clientId) {
      throw new BusinessError("Payment belongs to another account", 403, "PAYMENT_FORBIDDEN");
    }
    paymentId = payment.id;
  } else if (!confirmed) {
    throw new BusinessError(
      "Confirm the client service fee before creating an inquiry",
      402,
      "SERVICE_FEE_CONFIRMATION_REQUIRED",
    );
  }

  const sdrStaffId = await assignSdrStaff();
  const ownerAccessCode = generateOwnerAccessCode();
  const ownerAccessCodeExpiresAt = new Date(Date.now() + ownerCodeTtlMs());
  const clientAliasCode = generateClientAliasCode();

  const inquiry = await prisma.businessInquiry.create({
    data: {
      listingId,
      clientId,
      ownerId: listingOwnerId,
      sdrStaffId,
      status: INQUIRY_STATUSES.PENDING_OWNER_ACCEPTANCE,
      serviceFeePaid: true,
      serviceFeePaymentId: paymentId,
      clientAliasCode,
      ownerAccessCode,
      ownerAccessCodeExpiresAt,
    },
  });

  await dispatchOwnerAccessCode(
    {
      id: inquiry.id,
      listingId,
      ownerId: listingOwnerId,
      clientAliasCode,
      ownerAccessCodeExpiresAt,
    },
    ownerAccessCode,
    listing.publicAliasCode ?? (listing as any).public_alias_code ?? null,
  );

  await writeAudit({
    inquiryId: inquiry.id,
    actorId: clientId,
    actorRole: "CLIENT_ALIAS",
    action: "INQUIRY_CREATED",
    metadata: {
      listingId,
      sdrStaffId,
      serviceFeePaid: true,
      ownerAccessCodeDispatched: true,
    },
  });

  // The one-time code travels only through the owner's Business App
  // notification/outbox row; the client who created the inquiry never sees it.
  return toSafeInquiry(inquiry as unknown as Record<string, unknown>) as typeof inquiry;
}

export interface AcceptInquiryInput {
  ownerAccessCode?: unknown;
  owner_access_code?: unknown;
  accessCode?: unknown;
  access_code?: unknown;
  code?: unknown;
}

function buildThread(inquiry: {
  id: string;
  status: string;
  clientAliasCode: string;
  listing?: { publicAliasCode?: string | null } | null;
}) {
  return {
    inquiryId: inquiry.id,
    status: inquiry.status,
    restricted: true,
    participants: [
      { role: "CLIENT_ALIAS", alias: inquiry.clientAliasCode },
      { role: "SDR_STAFF", alias: "SDR Support" },
      {
        role: "OWNER",
        alias: inquiry.listing?.publicAliasCode ?? "SDR-OWNER",
      },
    ],
  };
}

export async function acceptInquiry(ownerId: string, inquiryId: string, input: AcceptInquiryInput) {
  const rawCode =
    input.ownerAccessCode ??
    input.owner_access_code ??
    input.accessCode ??
    input.access_code ??
    input.code;
  if (typeof rawCode !== "string" || !rawCode.trim()) {
    throw new BusinessError("owner_access_code is required", 400, "OWNER_ACCESS_CODE_REQUIRED");
  }
  const code = rawCode.trim();

  const inquiry = await prisma.businessInquiry.findUnique({
    where: { id: inquiryId },
    include: { listing: { select: { publicAliasCode: true } } },
  });
  if (!inquiry) throw new BusinessError("Inquiry not found", 404, "INQUIRY_NOT_FOUND");
  if (inquiry.ownerId !== ownerId) {
    throw new BusinessError(
      "Only the listing owner can accept this inquiry",
      403,
      "INQUIRY_FORBIDDEN",
    );
  }

  if (inquiry.status === INQUIRY_STATUSES.ACCEPTED) {
    return {
      ...(toSafeInquiry(inquiry as unknown as Record<string, unknown>) as typeof inquiry),
      thread: buildThread(inquiry),
    };
  }
  if (inquiry.status !== INQUIRY_STATUSES.PENDING_OWNER_ACCEPTANCE) {
    throw new BusinessError(
      `Inquiry cannot be accepted from status ${inquiry.status}`,
      409,
      "INVALID_INQUIRY_STATUS",
    );
  }
  if (inquiry.ownerAccessCodeConsumedAt) {
    throw new BusinessError(
      "Owner access code has already been used",
      409,
      "OWNER_ACCESS_CODE_USED",
    );
  }
  if (
    inquiry.ownerAccessCodeExpiresAt &&
    inquiry.ownerAccessCodeExpiresAt.getTime() <= Date.now()
  ) {
    throw new BusinessError("Owner access code has expired", 410, "OWNER_ACCESS_CODE_EXPIRED");
  }
  if (!inquiry.ownerAccessCode || !safeEqual(code, inquiry.ownerAccessCode)) {
    await writeAudit({
      inquiryId,
      actorId: ownerId,
      actorRole: "OWNER",
      action: "OWNER_ACCESS_CODE_FAILED",
      metadata: { reason: "CODE_MISMATCH" },
    });
    throw new BusinessError("Invalid owner access code", 403, "INVALID_OWNER_ACCESS_CODE");
  }

  const now = new Date();
  let conversationId: string | null = inquiry.conversationId ?? null;
  if (!conversationId) {
    try {
      const participants = [inquiry.clientId, inquiry.sdrStaffId, inquiry.ownerId].filter(
        (id): id is string => Boolean(id),
      );
      const conversation = await prisma.conversation.create({
        data: { participants },
      });
      conversationId = conversation.id;
    } catch {
      conversationId = null;
    }
  }

  const updated = await prisma.businessInquiry.update({
    where: { id: inquiryId },
    data: {
      status: INQUIRY_STATUSES.ACCEPTED,
      acceptedAt: now,
      ownerAccessCodeConsumedAt: now,
      ownerAccessCode: null,
      conversationId,
    },
    include: { listing: { select: { publicAliasCode: true } } },
  });

  await writeAudit({
    inquiryId,
    actorId: ownerId,
    actorRole: "OWNER",
    action: "OWNER_ACCEPTED",
    metadata: { conversationId, threadUnlocked: true },
  });

  return {
    ...(toSafeInquiry(updated as unknown as Record<string, unknown>) as typeof updated),
    thread: buildThread(updated),
  };
}

function roleForSender(
  inquiry: { clientId: string; ownerId: string; sdrStaffId: string | null },
  senderId: string,
): "CLIENT_ALIAS" | "OWNER" | "SDR_STAFF" | null {
  if (senderId === inquiry.clientId) return "CLIENT_ALIAS";
  if (senderId === inquiry.ownerId) return "OWNER";
  if (inquiry.sdrStaffId && senderId === inquiry.sdrStaffId) return "SDR_STAFF";
  return null;
}

function senderAliasFor(
  inquiry: { clientAliasCode: string; listing?: { publicAliasCode?: string | null } | null },
  role: string,
): string {
  if (role === "CLIENT_ALIAS") return inquiry.clientAliasCode;
  if (role === "OWNER") return inquiry.listing?.publicAliasCode ?? "SDR-OWNER";
  return "SDR Support";
}

export async function postInquiryMessage(inquiryId: string, senderId: string, rawBody: unknown) {
  if (typeof rawBody !== "string" || !rawBody.trim()) {
    throw new BusinessError("Message body is required", 400, "MESSAGE_BODY_REQUIRED");
  }
  if (rawBody.length > 4000) {
    throw new BusinessError("Message is too long", 400, "MESSAGE_TOO_LONG");
  }

  const inquiry = await prisma.businessInquiry.findUnique({
    where: { id: inquiryId },
    include: { listing: { select: { publicAliasCode: true } } },
  });
  if (!inquiry) throw new BusinessError("Inquiry not found", 404, "INQUIRY_NOT_FOUND");
  if (inquiry.status !== INQUIRY_STATUSES.ACCEPTED) {
    throw new BusinessError(
      "The restricted thread is locked until the owner accepts the inquiry",
      403,
      "INQUIRY_NOT_ACCEPTED",
    );
  }
  const senderRole = roleForSender(inquiry, senderId);
  if (!senderRole) {
    throw new BusinessError(
      "Only the client alias, SDR staff and owner may post in this thread",
      403,
      "NOT_A_THREAD_PARTICIPANT",
    );
  }

  const screened = redactDlp(rawBody);
  const message = await prisma.businessInquiryMessage.create({
    data: {
      inquiryId,
      senderId,
      senderRole,
      body: screened.text,
      dlpFlags: screened.flags,
      dlpRedacted: screened.changed,
    },
  });

  await writeAudit({
    inquiryId,
    actorId: senderId,
    actorRole: senderRole,
    action: "MESSAGE_SENT",
    flags: screened.flags,
    metadata: { messageId: message.id, redacted: screened.changed },
  });

  if (screened.flags.length > 0) {
    await writeAudit({
      inquiryId,
      actorId: senderId,
      actorRole: senderRole,
      action: "DLP_REDACTED",
      flags: screened.flags,
      metadata: { messageId: message.id, flagCount: screened.flags.length },
    });
  }

  // Any phone, email, social handle, payment link or scam phrase is an
  // attempt to move the conversation or payment outside app checkout. The raw
  // content is never written to the audit row; only the flag names/count are.
  const legalHandoffFlags = screened.flags;
  if (legalHandoffFlags.length > 0) {
    await writeAudit({
      inquiryId,
      actorId: senderId,
      actorRole: senderRole,
      action: "LEGAL_HANDOFF_FLAGGED",
      flags: legalHandoffFlags,
      metadata: {
        messageId: message.id,
        reason: "OFF_PLATFORM_PAYMENT_OR_CONTACT_ATTEMPT",
        flagCount: legalHandoffFlags.length,
      },
    });
  }

  try {
    const io = getSocketIO();
    if (io) {
      const recipients = [inquiry.clientId, inquiry.ownerId, inquiry.sdrStaffId].filter(
        (id): id is string => Boolean(id) && id !== senderId,
      );
      for (const recipientId of recipients) {
        io.to(userRoom(recipientId)).emit("business:inquiry_message", {
          inquiryId,
          messageId: message.id,
          senderRole,
          body: screened.text,
          flags: screened.flags,
          createdAt: message.createdAt,
        });
      }
    }
  } catch {
    // Realtime fan-out is best-effort.
  }

  return {
    ...message,
    senderAlias: senderAliasFor(inquiry, senderRole),
    flags: screened.flags,
  };
}

export async function listInquiryMessages(inquiryId: string, userId: string) {
  const inquiry = await prisma.businessInquiry.findUnique({
    where: { id: inquiryId },
    include: { listing: { select: { publicAliasCode: true } } },
  });
  if (!inquiry) throw new BusinessError("Inquiry not found", 404, "INQUIRY_NOT_FOUND");
  const role = roleForSender(inquiry, userId);
  if (!role) {
    throw new BusinessError("Not a participant in this inquiry", 403, "NOT_A_THREAD_PARTICIPANT");
  }
  if (inquiry.status !== INQUIRY_STATUSES.ACCEPTED) {
    throw new BusinessError(
      "The restricted thread is locked until the owner accepts the inquiry",
      403,
      "INQUIRY_NOT_ACCEPTED",
    );
  }

  const rows = await prisma.businessInquiryMessage.findMany({
    where: { inquiryId },
    orderBy: { createdAt: "asc" },
  });
  return {
    inquiryId,
    thread: buildThread(inquiry),
    rows: rows.map((row) => ({
      id: row.id,
      senderRole: row.senderRole,
      senderAlias: senderAliasFor(inquiry, row.senderRole),
      body: row.body,
      flags: row.dlpFlags,
      redacted: row.dlpRedacted,
      createdAt: row.createdAt,
    })),
  };
}

/** Strip the one-time owner access code from client-facing inquiry payloads. */
export function toSafeInquiry<T extends Record<string, unknown>>(
  inquiry: T,
): Omit<T, "ownerAccessCode"> {
  const {
    ownerAccessCode: _ownerAccessCode,
    owner_access_code: _ownerAccessCodeSnake,
    ...safe
  } = inquiry as Record<string, unknown>;
  return safe as Omit<T, "ownerAccessCode">;
}
