import { prisma } from "../../config/index.js";
import { getAuthorSummaries } from "../../services/author-summary.service.js";
import {
  screenContent,
  mergeScreening,
  toModerationBlock,
} from "../content-moderation/content-moderation.service.js";
import { ModerationStatus as MS } from "../../../generated/prisma/client.js";
import type { DiaryVisibility } from "../../../generated/prisma/client.js";
import {
  resolveMediaForCreate,
  resolveMediaForUpdate,
  type MediaFieldsInput,
} from "../../helpers/media-fields.js";

export const DIARY_VISIBILITIES: DiaryVisibility[] = [
  "PRIVATE",
  "CONNECTIONS",
  "PUBLIC",
  "REFERENCE",
];
export const DIARY_TOPICS = ["TRAVEL", "RELOCATION", "FAMILY", "MONEY", "HEALTH", "LIFE"] as const;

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

function cleanTopic(value: unknown): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null || value === "") return null;
  if (typeof value !== "string") throw new Error("topic must be a string");
  const t = value.trim().toUpperCase();
  if (!t) return null;
  if (!(DIARY_TOPICS as readonly string[]).includes(t)) {
    throw new Error(`topic must be one of ${DIARY_TOPICS.join(", ")}`);
  }
  return t;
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
  if (body.length > 5000) throw new Error("body must be 5000 characters or less");
  const title = cleanString(data.title) ?? null;
  if (title && title.length > 140) throw new Error("title must be 140 characters or less");
  const entryDate = parseDate(data.entryDate ?? data.date) ?? new Date();
  const tags = cleanTags(data.tags) ?? [];
  const visibility = (visibilityFrom(data) ?? "PRIVATE") as any;
  const topic = cleanTopic((data as any).topic) ?? null;
  const media = resolveMediaForCreate(data);

  if (visibility === "REFERENCE") {
    const result = mergeScreening(
      `${title ?? ""}\n${body}`,
      await screenContent(`${title ?? ""}\n${body}`),
    );
    if (result.status === MS.REJECTED) {
      const err: any = new Error("CONTENT_BLOCKED");
      err.moderationBlock = { ...toModerationBlock(result), code: "CONTENT_BLOCKED" };
      err.statusCode = 422;
      throw err;
    }
  }

  return prisma.memberDiaryEntry.create({
    data: {
      userId,
      title,
      body,
      topic,
      mood: cleanString(data.mood) ?? null,
      entryDate,
      location: cleanString(data.location) ?? null,
      tags,
      visibility,
      ...media,
    } as any,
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
  if (entry.visibility === "PUBLIC" || entry.visibility === "REFERENCE") return entry;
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
  if (data.title !== undefined) {
    const t = cleanString(data.title);
    if (t && t.length > 140) throw new Error("title must be 140 characters or less");
    patch.title = t ?? null;
  } else if (data.body !== undefined || data.content !== undefined) {
    // Handoff: full-note edit; if title missing, clear it.
    patch.title = null;
  }
  if (data.body !== undefined || data.content !== undefined) {
    const body = (data.body ?? data.content ?? "").toString().trim();
    if (!body) throw new Error("body must not be empty");
    if (body.length > 5000) throw new Error("body must be 5000 characters or less");
    patch.body = body;
  }
  if ((data as any).topic !== undefined) patch.topic = cleanTopic((data as any).topic) ?? null;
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

  const nextVisibility = (patch.visibility ?? existing.visibility) as any;
  if (nextVisibility === "REFERENCE") {
    const nextTitle = (patch.title !== undefined ? patch.title : existing.title) as string | null;
    const nextBody = (patch.body !== undefined ? patch.body : existing.body) as string;
    const result = mergeScreening(
      `${nextTitle ?? ""}\n${nextBody}`,
      await screenContent(`${nextTitle ?? ""}\n${nextBody}`),
    );
    if (result.status === MS.REJECTED) {
      const err: any = new Error("CONTENT_BLOCKED");
      err.moderationBlock = { ...toModerationBlock(result), code: "CONTENT_BLOCKED" };
      err.statusCode = 422;
      throw err;
    }
  }

  return prisma.memberDiaryEntry.update({ where: { id }, data: patch as never });
}

export async function deleteDiaryEntry(id: string, userId: string) {
  const existing = await prisma.memberDiaryEntry.findUnique({ where: { id } });
  if (!existing) throw new Error("NOT_FOUND");
  if (existing.userId !== userId) throw new Error("FORBIDDEN");
  await prisma.memberDiaryEntry.delete({ where: { id } });
  return { id };
}

export async function listDiaryReferences(
  opts: { limit?: number; offset?: number; topic?: string; q?: string } = {},
) {
  const limit = Math.min(Math.max(Math.trunc(Number(opts.limit ?? 20) || 20), 1), 100);
  const offset = Math.max(Math.trunc(Number(opts.offset ?? 0) || 0), 0);
  const where: any = { visibility: "REFERENCE" as any };
  if (opts.topic) {
    const t = cleanTopic(opts.topic);
    if (t) where.topic = t;
  }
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
      where,
      orderBy: [{ createdAt: "desc" }],
      take: limit,
      skip: offset,
      include: { user: { select: { id: true } } },
    }),
    prisma.memberDiaryEntry.count({ where }),
  ]);
  const authors = await getAuthorSummaries(
    undefined,
    rows.map((r: any) => r.userId),
  );
  return {
    rows: rows.map((r: any) => ({
      id: r.id,
      title: r.title,
      body: r.body,
      topic: r.topic ?? null,
      visibility: r.visibility,
      createdAt: r.createdAt,
      entryDate: r.entryDate,
      author: authors.get(r.userId) ?? null,
    })),
    total,
  };
}
