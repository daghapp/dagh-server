import { prisma } from "../../config/index.js";
import { getAuthorSummaries } from "../../services/author-summary.service.js";
import { ModerationStatus as MS } from "../../../generated/prisma/client.js";
import { getRedisClient } from "../../config/redis.js";
import {
  screenContent,
  mergeScreening,
  toModerationBlock,
} from "../content-moderation/content-moderation.service.js";
import {
  resolveMediaForCreate,
  resolveMediaForUpdate,
  type MediaFieldsInput,
} from "../../helpers/media-fields.js";

const AUTO_APPROVE = 0.3;
const FLAG = 0.7;

async function cacheGet(key: string): Promise<any> {
  const r = getRedisClient();
  if (!r) return null;
  try {
    const v = await r.get(key);
    return v ? JSON.parse(v) : null;
  } catch {
    return null;
  }
}

async function cacheSet(key: string, val: any, ttl = 60): Promise<void> {
  const r = getRedisClient();
  if (!r) return;
  try {
    await r.set(key, JSON.stringify(val), { EX: ttl });
  } catch {
    // ignore
  }
}

async function cacheDelPattern(pattern: string): Promise<void> {
  const r = getRedisClient();
  if (!r) return;
  try {
    const keys = await r.keys(pattern);
    for (const key of keys) {
      await r.del(key);
    }
  } catch {
    // ignore
  }
}

export async function listForums() {
  return prisma.forum.findMany({ orderBy: { name: "asc" } });
}

export async function createForum(data: { slug: string; name: string; description?: string }) {
  return prisma.forum.create({ data });
}

export async function listThreads(forumSlug: string, limit = 20, offset = 0, viewerId?: string) {
  const key = `forum:threads:${forumSlug}:${limit}:${offset}`;
  const cached = await cacheGet(key);
  const forum = cached?.forum ?? (await prisma.forum.findUnique({ where: { slug: forumSlug } }));
  if (!forum) throw new Error("Forum not found");
  const rowsRaw = cached?.rows;
  const totalRaw = cached?.total;
  let rows: any[];
  let total: number;
  if (cached && Array.isArray(rowsRaw)) {
    rows = rowsRaw;
    total = Number(totalRaw ?? rowsRaw.length);
  } else {
    const where = { forumId: forum.id, status: MS.APPROVED };
    const [r, t] = await Promise.all([
      prisma.forumThread.findMany({
        where,
        orderBy: [{ pinned: "desc" }, { lastActivityAt: "desc" }],
        take: limit,
        skip: offset,
      }),
      prisma.forumThread.count({ where }),
    ]);
    rows = r as any[];
    total = t;
    await cacheSet(key, { forum, rows, total }, 60);
  }
  const authors = await getAuthorSummaries(
    viewerId,
    rows.map((r: any) => r.authorId),
  ).catch(() => new Map());
  return {
    forum,
    rows: rows.map((r: any) => ({
      ...r,
      author: authors.get(r.authorId) ?? { id: r.authorId, fullName: null },
    })),
    total,
  };
}

export async function createThread(
  authorId: string,
  forumSlug: string,
  data: { title: string; body: string } & MediaFieldsInput,
) {
  const forum = await prisma.forum.findUnique({ where: { slug: forumSlug } });
  if (!forum) throw new Error("Forum not found");
  const media = resolveMediaForCreate(data);
  const res = await screenContent(data.body + " " + data.title);
  const status = (
    res.score < AUTO_APPROVE ? MS.APPROVED : res.score < FLAG ? MS.FLAGGED : MS.REJECTED
  ) as MS;
  if (status === MS.REJECTED) {
    const err: any = new Error("CONTENT_BLOCKED");
    err.moderationBlock = { ...toModerationBlock(res), code: "CONTENT_BLOCKED" };
    err.statusCode = 422;
    throw err;
  }
  const thread = await prisma.forumThread.create({
    data: {
      forumId: forum.id,
      authorId,
      title: data.title,
      body: data.body,
      ...media,
      status,
    },
  });
  await cacheDelPattern(`forum:threads:${forumSlug}:*`);
  return thread;
}

export async function getThread(id: string, viewerId?: string) {
  const row = await prisma.forumThread.findUnique({
    where: { id },
    include: {
      comments: {
        where: { status: MS.APPROVED },
        orderBy: { createdAt: "asc" },
      },
    },
  });
  if (!row) return null;
  const authorIds = [row.authorId, ...((row as any).comments ?? []).map((c: any) => c.authorId)];
  const authors = await getAuthorSummaries(viewerId, authorIds).catch(() => new Map());
  return {
    ...row,
    author: authors.get(row.authorId) ?? { id: row.authorId },
    comments: ((row as any).comments ?? []).map((c: any) => ({
      ...c,
      author: authors.get(c.authorId) ?? { id: c.authorId },
    })),
  };
}

export async function createComment(
  authorId: string,
  threadId: string,
  body: string,
  parentId?: string,
) {
  const thread = await prisma.forumThread.findUnique({
    where: { id: threadId },
    include: { forum: { select: { slug: true } } },
  });
  if (!thread) throw new Error("Thread not found");
  if (thread.locked) throw new Error("Thread locked");
  const res = await screenContent(body);
  const status = (
    res.score < AUTO_APPROVE ? MS.APPROVED : res.score < FLAG ? MS.FLAGGED : MS.REJECTED
  ) as MS;
  if (status === MS.REJECTED) {
    const err: any = new Error("CONTENT_BLOCKED");
    err.moderationBlock = { ...toModerationBlock(res), code: "CONTENT_BLOCKED" };
    err.statusCode = 422;
    throw err;
  }
  const comment = await prisma.comment.create({
    data: { threadId, authorId, body, parentId: parentId ?? null, status },
  });
  if (status === MS.APPROVED) {
    await prisma.forumThread.update({
      where: { id: threadId },
      data: { replyCount: { increment: 1 }, lastActivityAt: new Date() },
    });
  }
  await cacheDelPattern(`forum:threads:${thread.forum.slug}:*`);
  return comment;
}

export async function updateThread(
  id: string,
  userId: string,
  isAdmin: boolean,
  data: { title?: string; body?: string } & MediaFieldsInput,
) {
  const thread = await prisma.forumThread.findUnique({
    where: { id },
    include: { forum: { select: { slug: true } } },
  });
  if (!thread) throw new Error("Thread not found");
  if (!isAdmin && thread.authorId !== userId) throw new Error("Not allowed");
  if (thread.locked && !isAdmin) throw new Error("Thread locked");

  const update: Record<string, unknown> = {};
  if (data.title !== undefined) update.title = data.title;
  if (data.body !== undefined) {
    update.body = data.body;
    const res = await screenContent(`${data.title ?? thread.title} ${data.body}`);
    update.status = (
      res.score < AUTO_APPROVE ? MS.APPROVED : res.score < FLAG ? MS.FLAGGED : MS.REJECTED
    ) as MS;
  }
  Object.assign(update, resolveMediaForUpdate(thread, data));
  if (Object.keys(update).length === 0) throw new Error("Nothing to update");
  const updated = await prisma.forumThread.update({ where: { id }, data: update });
  await cacheDelPattern(`forum:threads:${thread.forum.slug}:*`);
  return updated;
}

export async function deleteThread(id: string, userId: string, isAdmin: boolean) {
  const thread = await prisma.forumThread.findUnique({
    where: { id },
    include: { forum: { select: { slug: true } } },
  });
  if (!thread) throw new Error("Thread not found");
  if (!isAdmin && thread.authorId !== userId) throw new Error("Not allowed");
  await prisma.$transaction([
    prisma.comment.deleteMany({ where: { threadId: id } }),
    prisma.forumThread.delete({ where: { id } }),
  ]);
  await cacheDelPattern(`forum:threads:${thread.forum.slug}:*`);
  return { id };
}

export async function updateComment(id: string, userId: string, isAdmin: boolean, body: string) {
  const comment = await prisma.comment.findUnique({
    where: { id },
    include: { thread: { include: { forum: { select: { slug: true } } } } },
  });
  if (!comment) throw new Error("Comment not found");
  if (!isAdmin && comment.authorId !== userId) throw new Error("Not allowed");
  const res = await screenContent(body);
  const status = (
    res.score < AUTO_APPROVE ? MS.APPROVED : res.score < FLAG ? MS.FLAGGED : MS.REJECTED
  ) as MS;
  const updated = await prisma.comment.update({
    where: { id },
    data: { body, status },
  });
  if (comment.thread) {
    await cacheDelPattern(`forum:threads:${comment.thread.forum.slug}:*`);
  }
  return updated;
}

export async function deleteComment(id: string, userId: string, isAdmin: boolean) {
  const comment = await prisma.comment.findUnique({
    where: { id },
    include: { thread: { include: { forum: { select: { slug: true } } } } },
  });
  if (!comment) throw new Error("Comment not found");
  if (!isAdmin && comment.authorId !== userId) throw new Error("Not allowed");
  await prisma.$transaction([
    prisma.comment.deleteMany({ where: { parentId: id } }),
    prisma.comment.delete({ where: { id } }),
  ]);
  if (comment.thread) {
    await cacheDelPattern(`forum:threads:${comment.thread.forum.slug}:*`);
  }
  return { id };
}

export async function moderateThread(
  id: string,
  adminId: string,
  approve: boolean,
  reason?: string,
) {
  return prisma.forumThread.update({
    where: { id },
    data: { status: approve ? MS.APPROVED : MS.REJECTED },
  });
}

export async function moderateComment(
  id: string,
  adminId: string,
  approve: boolean,
  reason?: string,
) {
  return prisma.comment.update({
    where: { id },
    data: { status: approve ? MS.APPROVED : MS.REJECTED },
  });
}

export async function listPendingThreads(status = "PENDING", limit = 50, offset = 0) {
  const where = { status: status as MS };
  const [rows, total] = await Promise.all([
    prisma.forumThread.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take: limit,
      skip: offset,
      include: { author: { select: { id: true, fullName: true } } },
    }),
    prisma.forumThread.count({ where }),
  ]);
  return { rows, total };
}

export async function listPendingComments(status = "PENDING", limit = 50, offset = 0) {
  const where = { status: status as MS };
  const [rows, total] = await Promise.all([
    prisma.comment.findMany({ where, orderBy: { createdAt: "desc" }, take: limit, skip: offset }),
    prisma.comment.count({ where }),
  ]);
  return { rows, total };
}
