import { prisma } from "../../config/index.js";
import type { DiaryVisibility } from "../../../generated/prisma/client.js";
import {
  resolveMediaForCreate,
  resolveMediaForUpdate,
  type MediaFieldsInput,
} from "../../helpers/media-fields.js";

export const DIARY_VISIBILITIES: DiaryVisibility[] = ["PRIVATE", "CONNECTIONS", "PUBLIC"];

export function isDiaryVisibility(value: unknown): value is DiaryVisibility {
  return (
    typeof value === "string" && (DIARY_VISIBILITIES as string[]).includes(value.toUpperCase())
  );
}

function parseDate(value: unknown, field = "entryDate"): Date | null {
  if (value === undefined || value === null || value === "") return null;
  const date = value instanceof Date ? value : new Date(String(value));
  if (Number.isNaN(date.getTime())) throw new Error(`${field} must be a valid date`);
  return date;
}

function cleanTags(value: unknown): string[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) throw new Error("tags must be an array of strings");
  return Array.from(
    new Set(
      value
        .filter((tag): tag is string => typeof tag === "string")
        .map((tag) => tag.trim())
        .filter(Boolean),
    ),
  );
}

function cleanString(value: unknown): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value !== "string") throw new Error("Expected a string value");
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

export interface DiaryEntryInput extends MediaFieldsInput {
  title?: string | null;
  body?: string;
  content?: string;
  mood?: string | null;
  entryDate?: string | Date;
  date?: string | Date;
  location?: string | null;
  tags?: string[];
  visibility?: string;
  privacy?: string;
}

function visibilityFrom(input: DiaryEntryInput): DiaryVisibility | undefined {
  const raw = input.visibility ?? input.privacy;
  if (raw === undefined) return undefined;
  if (!isDiaryVisibility(raw)) {
    throw new Error(`visibility must be one of ${DIARY_VISIBILITIES.join(", ")}`);
  }
  return raw.toUpperCase() as DiaryVisibility;
}

export async function createDiaryEntry(userId: string, data: DiaryEntryInput) {
  const body = (data.body ?? data.content ?? "").toString().trim();
  if (!body) throw new Error("body is required");
  const entryDate = parseDate(data.entryDate ?? data.date) ?? new Date();
  const tags = cleanTags(data.tags) ?? [];
  const visibility = visibilityFrom(data) ?? "PRIVATE";
  const media = resolveMediaForCreate(data);

  return prisma.memberDiaryEntry.create({
    data: {
      userId,
      title: cleanString(data.title) ?? null,
      body,
      mood: cleanString(data.mood) ?? null,
      entryDate,
      location: cleanString(data.location) ?? null,
      tags,
      visibility,
      ...media,
    },
  });
}

export async function listDiaryEntries(
  userId: string,
  opts: {
    limit?: number;
    offset?: number;
    from?: string | Date;
    to?: string | Date;
    mood?: string;
    visibility?: string;
    tag?: string;
    q?: string;
  } = {},
) {
  const requestedLimit = Number(opts.limit ?? 20);
  const limit = Number.isFinite(requestedLimit)
    ? Math.min(Math.max(Math.trunc(requestedLimit), 1), 100)
    : 20;
  const requestedOffset = Number(opts.offset ?? 0);
  const offset = Number.isFinite(requestedOffset) ? Math.max(Math.trunc(requestedOffset), 0) : 0;
  const where: Record<string, unknown> = { userId };
  const from = parseDate(opts.from, "from");
  const to = parseDate(opts.to, "to");
  if (from || to) {
    where.entryDate = {
      ...(from ? { gte: from } : {}),
      ...(to ? { lte: to } : {}),
    };
  }
  if (opts.mood) where.mood = { equals: opts.mood, mode: "insensitive" };
  if (opts.visibility) {
    if (!isDiaryVisibility(opts.visibility)) {
      throw new Error(`visibility must be one of ${DIARY_VISIBILITIES.join(", ")}`);
    }
    where.visibility = opts.visibility.toUpperCase();
  }
  if (opts.tag) where.tags = { has: opts.tag };
  if (opts.q?.trim()) {
    const q = opts.q.trim();
    where.OR = [
      { title: { contains: q, mode: "insensitive" } },
      { body: { contains: q, mode: "insensitive" } },
      { location: { contains: q, mode: "insensitive" } },
    ];
  }

  const [rows, total] = await Promise.all([
    prisma.memberDiaryEntry.findMany({
      where: where as never,
      orderBy: [{ entryDate: "desc" }, { createdAt: "desc" }],
      take: limit,
      skip: offset,
    }),
    prisma.memberDiaryEntry.count({ where: where as never }),
  ]);
  return { rows, total };
}

async function canViewConnections(userId: string, ownerId: string): Promise<boolean> {
  const connection = await prisma.communityConnection.findFirst({
    where: {
      status: "ACCEPTED",
      OR: [
        { requesterId: userId, addresseeId: ownerId },
        { requesterId: ownerId, addresseeId: userId },
      ],
    },
    select: { id: true },
  });
  return Boolean(connection);
}

export async function getDiaryEntry(id: string, viewerId?: string) {
  const entry = await prisma.memberDiaryEntry.findUnique({
    where: { id },
    include: {
      user: { select: { id: true, fullName: true, username: true, profileImageUrl: true } },
    },
  });
  if (!entry) return null;
  if (!viewerId || entry.userId === viewerId) return entry;
  if (entry.visibility === "PUBLIC") return entry;
  if (entry.visibility === "CONNECTIONS" && (await canViewConnections(viewerId, entry.userId))) {
    return entry;
  }
  throw new Error("NOT_FOUND");
}

export async function updateDiaryEntry(
  id: string,
  userId: string,
  data: DiaryEntryInput & { existing?: never },
) {
  const existing = await prisma.memberDiaryEntry.findUnique({ where: { id } });
  if (!existing) throw new Error("NOT_FOUND");
  if (existing.userId !== userId) throw new Error("FORBIDDEN");

  const patch: Record<string, unknown> = {};
  if (data.title !== undefined) patch.title = cleanString(data.title);
  if (data.body !== undefined || data.content !== undefined) {
    const body = (data.body ?? data.content ?? "").toString().trim();
    if (!body) throw new Error("body must not be empty");
    patch.body = body;
  }
  if (data.mood !== undefined) patch.mood = cleanString(data.mood);
  if (data.location !== undefined) patch.location = cleanString(data.location);
  if (data.entryDate !== undefined || data.date !== undefined) {
    patch.entryDate = parseDate(data.entryDate ?? data.date);
  }
  if (data.tags !== undefined) patch.tags = cleanTags(data.tags) ?? [];
  const visibility = visibilityFrom(data);
  if (visibility) patch.visibility = visibility;

  const media = resolveMediaForUpdate({ images: existing.images, videos: existing.videos }, data);
  Object.assign(patch, media);

  return prisma.memberDiaryEntry.update({ where: { id }, data: patch as never });
}

export async function deleteDiaryEntry(id: string, userId: string) {
  const existing = await prisma.memberDiaryEntry.findUnique({ where: { id } });
  if (!existing) throw new Error("NOT_FOUND");
  if (existing.userId !== userId) throw new Error("FORBIDDEN");
  await prisma.memberDiaryEntry.delete({ where: { id } });
  return { id };
}
