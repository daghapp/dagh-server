import { prisma } from "../../config/index.js";
import { PaymentStatus, PaymentTargetType } from "../../../generated/prisma/client.js";

/**
 * Events are admin-published only. Members may read published events and
 * register, and the API never exposes who registered — only aggregate counts.
 */

function slugify(value: string): string {
  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
}

async function uniqueSlug(base: string): Promise<string> {
  const root = slugify(base) || "event";
  for (let i = 0; i < 20; i += 1) {
    const candidate = i === 0 ? root : `${root}-${i + 1}`;
    const exists = await prisma.event.findUnique({
      where: { slug: candidate },
      select: { id: true },
    });
    if (!exists) return candidate;
  }
  return `${root}-${Date.now().toString(36)}`;
}

function countMap(rows: Array<{ eventId: string; _count: { _all: number } }>): Map<string, number> {
  return new Map(rows.map((r) => [r.eventId, r._count._all]));
}

export async function listPublicEvents(limit = 20, offset = 0, upcomingOnly = false) {
  const where = {
    isPublished: true,
    ...(upcomingOnly ? { startsAt: { gte: new Date() } } : {}),
  };
  const [rows, total] = await Promise.all([
    prisma.event.findMany({
      where,
      orderBy: { startsAt: "asc" },
      take: limit,
      skip: offset,
    }),
    prisma.event.count({ where }),
  ]);

  const counts = countMap(
    await prisma.eventRegistration.groupBy({
      by: ["eventId"],
      where: { eventId: { in: rows.map((r) => r.id) } },
      _count: { _all: true },
    }),
  );

  return {
    rows: rows.map((r) => ({
      id: r.id,
      slug: r.slug,
      title: r.title,
      description: r.description,
      startsAt: r.startsAt,
      endsAt: r.endsAt,
      location: r.location,
      imageUrl: r.imageUrl,
      isPaid: r.isPaid,
      price: r.price,
      currency: r.currency,
      capacity: r.capacity,
      registeredCount: counts.get(r.id) ?? 0,
    })),
    total,
  };
}

export async function getPublicEvent(idOrSlug: string, userId?: string) {
  const event = await prisma.event.findFirst({
    where: { isPublished: true, OR: [{ id: idOrSlug }, { slug: idOrSlug }] },
  });
  if (!event) return null;

  const [registeredCount, registration] = await Promise.all([
    prisma.eventRegistration.count({ where: { eventId: event.id } }),
    userId
      ? prisma.eventRegistration.findUnique({
          where: { eventId_userId: { eventId: event.id, userId } },
        })
      : null,
  ]);

  return {
    id: event.id,
    slug: event.slug,
    title: event.title,
    description: event.description,
    startsAt: event.startsAt,
    endsAt: event.endsAt,
    location: event.location,
    imageUrl: event.imageUrl,
    isPaid: event.isPaid,
    price: event.price,
    currency: event.currency,
    capacity: event.capacity,
    // Counter only. Registrant identities are never returned.
    registeredCount,
    isRegistered: Boolean(registration),
    full: event.capacity != null && registeredCount >= event.capacity,
  };
}

export async function registerForEvent(eventId: string, userId: string, paymentRef?: string) {
  return prisma.$transaction(async (tx) => {
    const event = await tx.event.findFirst({ where: { id: eventId, isPublished: true } });
    if (!event) throw new Error("Event not found");

    if (event.isPaid) {
      if (!paymentRef) throw new Error("paymentRef is required for a paid event");
      const payment = await tx.payment.findFirst({
        where: {
          OR: [{ reference: paymentRef }, { providerReference: paymentRef }],
          targetType: PaymentTargetType.EVENT_TICKET,
          targetId: eventId,
          status: PaymentStatus.SUCCESS,
        },
      });
      if (!payment) throw new Error("Payment not confirmed for this event");
    }

    const existing = await tx.eventRegistration.findUnique({
      where: { eventId_userId: { eventId, userId } },
    });
    if (existing) {
      const registeredCount = await tx.eventRegistration.count({ where: { eventId } });
      return { registered: true, alreadyRegistered: true, registeredCount };
    }

    if (event.capacity != null) {
      const count = await tx.eventRegistration.count({ where: { eventId } });
      if (count >= event.capacity) throw new Error("Event is full");
    }

    await tx.eventRegistration.create({ data: { eventId, userId } });
    const registeredCount = await tx.eventRegistration.count({ where: { eventId } });
    return { registered: true, alreadyRegistered: false, registeredCount };
  });
}

// ── Admin ────────────────────────────────────────────────────────────────────

export interface EventInput {
  title?: string;
  description?: string;
  startsAt?: string | Date;
  endsAt?: string | Date | null;
  location?: string | null;
  imageUrl?: string | null;
  isPaid?: boolean;
  price?: number | null;
  currency?: string;
  capacity?: number | null;
  slug?: string;
}

export async function adminCreateEvent(adminId: string, data: EventInput) {
  if (!data.title || !data.description || !data.startsAt) {
    throw new Error("title, description and startsAt are required");
  }
  const slug = data.slug ? slugify(data.slug) : await uniqueSlug(data.title);

  return prisma.event.create({
    data: {
      slug,
      title: data.title,
      description: data.description,
      startsAt: new Date(data.startsAt),
      endsAt: data.endsAt ? new Date(data.endsAt) : null,
      location: data.location ?? null,
      imageUrl: data.imageUrl ?? null,
      isPaid: Boolean(data.isPaid),
      price: data.price ?? null,
      currency: data.currency ?? "GHS",
      capacity: data.capacity ?? null,
      createdById: adminId,
    },
  });
}

export async function adminUpdateEvent(id: string, data: EventInput) {
  const existing = await prisma.event.findUnique({ where: { id }, select: { id: true } });
  if (!existing) throw new Error("Event not found");

  return prisma.event.update({
    where: { id },
    data: {
      ...(data.title !== undefined ? { title: data.title } : {}),
      ...(data.description !== undefined ? { description: data.description } : {}),
      ...(data.startsAt !== undefined ? { startsAt: new Date(data.startsAt) } : {}),
      ...(data.endsAt !== undefined ? { endsAt: data.endsAt ? new Date(data.endsAt) : null } : {}),
      ...(data.location !== undefined ? { location: data.location } : {}),
      ...(data.imageUrl !== undefined ? { imageUrl: data.imageUrl } : {}),
      ...(data.isPaid !== undefined ? { isPaid: data.isPaid } : {}),
      ...(data.price !== undefined ? { price: data.price } : {}),
      ...(data.currency !== undefined ? { currency: data.currency } : {}),
      ...(data.capacity !== undefined ? { capacity: data.capacity } : {}),
    },
  });
}

export async function adminSetPublished(id: string, isPublished: boolean) {
  const existing = await prisma.event.findUnique({ where: { id }, select: { id: true } });
  if (!existing) throw new Error("Event not found");
  return prisma.event.update({ where: { id }, data: { isPublished } });
}

export async function adminListEvents(limit = 50, offset = 0) {
  const [rows, total] = await Promise.all([
    prisma.event.findMany({ orderBy: { createdAt: "desc" }, take: limit, skip: offset }),
    prisma.event.count(),
  ]);
  const counts = countMap(
    await prisma.eventRegistration.groupBy({
      by: ["eventId"],
      where: { eventId: { in: rows.map((r) => r.id) } },
      _count: { _all: true },
    }),
  );
  return {
    rows: rows.map((r) => ({ ...r, registeredCount: counts.get(r.id) ?? 0 })),
    total,
  };
}

export async function adminGetEvent(id: string) {
  const event = await prisma.event.findUnique({ where: { id } });
  if (!event) return null;
  // Aggregate only: the privacy rule applies to admins too, so there is no
  // endpoint that returns who registered.
  const registeredCount = await prisma.eventRegistration.count({ where: { eventId: id } });
  return { ...event, registeredCount };
}
