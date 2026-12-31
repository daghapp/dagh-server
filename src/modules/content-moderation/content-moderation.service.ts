import { prisma } from "../../config/index.js";
import { ContentKind as CK, ModerationStatus as MS } from "../../../generated/prisma/client.js";
import axios from "axios";
import { classifyLegalContext } from "./legal-context.js";
import { resolveMediaForCreate, type MediaFieldsInput } from "../../helpers/media-fields.js";

export const AUTO_APPROVE_THRESHOLD = 0.3;
export const FLAG_THRESHOLD = 0.7;

const OPENAI_KEY = process.env.OPENAI_API_KEY;

/**
 * Real moderation when a provider is configured, heuristic otherwise.
 *
 * The heuristic is the fallback, not the product: it only catches literal
 * keywords. OpenAI's moderation endpoint is used when `OPENAI_API_KEY` is set,
 * and any failure (no key, timeout, provider error) degrades to the heuristic
 * rather than blocking a post from being screened at all.
 */
async function openAiScreen(
  text: string,
): Promise<{ score: number; labels: string[]; provider: string } | null> {
  if (!OPENAI_KEY) return null;
  try {
    const res = await axios.post(
      "https://api.openai.com/v1/moderations",
      { model: "omni-moderation-latest", input: text },
      {
        headers: { Authorization: `Bearer ${OPENAI_KEY}`, "Content-Type": "application/json" },
        timeout: 5000,
      },
    );
    const result = res.data?.results?.[0];
    if (!result) return null;
    const labels = Object.entries(result.categories ?? {})
      .filter(([, flagged]) => flagged === true)
      .map(([label]) => label);
    const score = Math.max(0, ...Object.values(result.category_scores ?? {}).map((v) => Number(v)));
    return { score: Number(score.toFixed(4)), labels, provider: "openai-moderation" };
  } catch {
    return null;
  }
}

function heuristicScreen(text: string): { score: number; labels: string[]; provider: string } {
  const lower = text.toLowerCase();
  const labels: string[] = [];
  let score = 0.05;
  if (/\b(spam|buy now|click here)\b/.test(lower)) {
    labels.push("spam");
    score = Math.max(score, 0.6);
  }
  if (/\b(hate|kill|idiot)\b/.test(lower)) {
    labels.push("hate");
    score = Math.max(score, 0.8);
  }
  return { score, labels, provider: "local-heuristic" };
}

export async function screenContent(
  text: string,
): Promise<{ score: number; labels: string[]; provider: string }> {
  return (await openAiScreen(text)) ?? heuristicScreen(text);
}

/**
 * Combines harm screening with legal-context screening.
 *
 * A legal claim that generic moderation is happy with is still routed to a
 * human when it is assertive: the OpenAI endpoint does not know what the Land
 * Act says, so a confident but wrong statement scores as harmless. The legal
 * layer only ever raises the outcome (APPROVED → FLAGGED); it never rejects.
 */
export function mergeScreening(
  text: string,
  result: { score: number; labels: string[]; provider: string },
): {
  score: number;
  labels: string[];
  provider: string;
  status: MS;
  legal: ReturnType<typeof classifyLegalContext>;
} {
  const legal = classifyLegalContext(text);
  const labels = [...new Set([...result.labels, ...legal.labels])];
  let status = statusForScore(result.score);
  if (legal.risk === "REVIEW" && status === MS.APPROVED) status = MS.FLAGGED;
  return { ...result, labels, status, legal };
}

async function notifyContentStatus(post: {
  id: string;
  authorId: string;
  status: string;
  rejectionReason?: string | null;
}) {
  try {
    await prisma.notificationOutbox.upsert({
      where: {
        eventType_aggregateId_recipientUserId: {
          eventType: "CONTENT_STATUS_CHANGED",
          aggregateId: `${post.id}:${post.status}`,
          recipientUserId: post.authorId,
        },
      },
      update: { status: "PENDING" },
      create: {
        eventType: "CONTENT_STATUS_CHANGED",
        aggregateId: `${post.id}:${post.status}`,
        recipientUserId: post.authorId,
        payload: {
          push: {
            type: "CONTENT_STATUS_CHANGED",
            contentId: post.id,
            status: post.status,
            reason: post.rejectionReason ?? "",
            route: `/content/posts/${post.id}`,
            schemaVersion: "1",
          },
        },
      },
    });
  } catch (error) {
    console.error("[content-moderation] failed to enqueue status notification", error);
  }
}

export async function createPost(
  authorId: string,
  data: { kind?: string; title?: string; body: string } & MediaFieldsInput,
) {
  const media = resolveMediaForCreate(data);
  const post = await prisma.contentPost.create({
    data: {
      authorId,
      kind: (data.kind as CK) ?? CK.POST,
      title: data.title ?? null,
      body: data.body,
      ...media,
      status: "PENDING",
    },
  });
  // Screen synchronously for v1; move to job for scale.
  const result = mergeScreening(
    `${data.title ?? ""}\n${data.body}`,
    await screenContent(data.body),
  );
  const updated = await prisma.contentPost.update({
    where: { id: post.id },
    data: {
      aiScore: result.score,
      aiLabels: result.labels,
      aiProvider: result.provider,
      screenedAt: new Date(),
      status: result.status,
      publishedAt: result.status === MS.APPROVED ? new Date() : null,
      rejectionReason: result.status === MS.REJECTED ? "Rejected by automated screening" : null,
    },
  });
  await notifyContentStatus(updated);
  return updated;
}

function statusForScore(score: number): MS {
  if (score < AUTO_APPROVE_THRESHOLD) return MS.APPROVED;
  if (score < FLAG_THRESHOLD) return MS.FLAGGED;
  return MS.REJECTED;
}

/**
 * Re-screens PENDING posts (e.g. resubmitted through an appeal). Returns the
 * number of posts that were processed.
 */
export async function screenPendingPosts(batchSize = 25): Promise<number> {
  const posts = await prisma.contentPost.findMany({
    where: { status: MS.PENDING },
    orderBy: { createdAt: "asc" },
    take: batchSize,
  });
  let processed = 0;
  for (const post of posts) {
    const result = mergeScreening(
      `${post.title ?? ""}\n${post.body}`,
      await screenContent(post.body),
    );
    const updated = await prisma.contentPost.update({
      where: { id: post.id },
      data: {
        aiScore: result.score,
        aiLabels: result.labels,
        aiProvider: result.provider,
        screenedAt: new Date(),
        status: result.status,
        publishedAt: result.status === MS.APPROVED ? new Date() : null,
        rejectionReason: result.status === MS.REJECTED ? "Rejected by automated screening" : null,
      },
    });
    await notifyContentStatus(updated);
    processed += 1;
  }
  return processed;
}

export async function listQueue(status: string, limit = 50, offset = 0) {
  const where = status && status !== "ALL" ? { status: status as MS } : {};
  const [rows, total] = await Promise.all([
    prisma.contentPost.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take: limit,
      skip: offset,
      include: { author: { select: { id: true, email: true, fullName: true } } },
    }),
    prisma.contentPost.count({ where }),
  ]);
  return { rows, total };
}

/**
 * Posts that invoke a statutory framework, newest first. `reviewOnly` narrows to
 * the ones carrying an assertive claim. This is the queue a lawyer/moderator
 * works from; the labels name the Act so the check does not start from zero.
 */
export async function listLegalContextQueue(limit = 50, offset = 0, reviewOnly = false) {
  const where = {
    aiLabels: { has: reviewOnly ? "LEGAL_REVIEW_REQUIRED" : "LEGAL_CONTEXT" },
  };
  const [rows, total] = await Promise.all([
    prisma.contentPost.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take: limit,
      skip: offset,
      include: { author: { select: { id: true, email: true, fullName: true } } },
    }),
    prisma.contentPost.count({ where }),
  ]);
  return { rows, total };
}

export async function decidePost(
  postId: string,
  adminId: string,
  approve: boolean,
  reason?: string,
) {
  const updated = await prisma.contentPost.update({
    where: { id: postId },
    data: {
      status: approve ? "APPROVED" : "REJECTED",
      reviewedBy: adminId,
      reviewedAt: new Date(),
      rejectionReason: approve ? null : (reason ?? "Rejected by moderator"),
      publishedAt: approve ? new Date() : null,
    },
  });
  await notifyContentStatus(updated);
  return updated;
}

export async function createAppeal(postId: string, userId: string, reason: string) {
  const post = await prisma.contentPost.findUnique({ where: { id: postId } });
  if (!post) throw new Error("Post not found");
  if (post.authorId !== userId) throw new Error("Not your post");
  if (post.status !== "REJECTED" && post.status !== "FLAGGED")
    throw new Error("Appeals only for rejected/flagged posts");
  const appeal = await prisma.contentAppeal.create({ data: { postId, userId, reason } });
  const updated = await prisma.contentPost.update({
    where: { id: postId },
    data: { status: "PENDING" },
  });
  await notifyContentStatus(updated);
  return appeal;
}

export async function decideAppeal(
  appealId: string,
  adminId: string,
  approve: boolean,
  note?: string,
) {
  const appeal = await prisma.contentAppeal.findUnique({ where: { id: appealId } });
  if (!appeal) throw new Error("Appeal not found");
  const updated = await prisma.contentAppeal.update({
    where: { id: appealId },
    data: {
      status: approve ? "APPROVED" : "REJECTED",
      reviewedBy: adminId,
      reviewedAt: new Date(),
      decisionNote: note ?? null,
    },
  });
  const post = await prisma.contentPost.update({
    where: { id: appeal.postId },
    data: { status: approve ? "APPROVED" : "REJECTED", publishedAt: approve ? new Date() : null },
  });
  await notifyContentStatus(post);
  return updated;
}

export async function getPost(id: string) {
  return prisma.contentPost.findUnique({
    where: { id },
    include: { author: { select: { id: true, email: true, fullName: true } } },
  });
}

export async function deletePost(id: string, userId: string, isAdmin: boolean) {
  const post = await prisma.contentPost.findUnique({ where: { id } });
  if (!post) throw new Error("Post not found");
  if (!isAdmin && post.authorId !== userId) throw new Error("Not allowed");

  const comments = await prisma.comment.findMany({
    where: { postId: id },
    select: { id: true },
  });
  const commentIds = comments.map((c) => c.id);

  await prisma.$transaction(async (tx) => {
    if (commentIds.length > 0) {
      // Remove replies first to satisfy the self-referential parent FK.
      await tx.comment.deleteMany({ where: { parentId: { in: commentIds } } });
      await tx.comment.deleteMany({ where: { postId: id } });
    }
    // ContentAppeal rows cascade via FK; the post itself is deleted last.
    await tx.contentPost.delete({ where: { id } });
  });

  return { id };
}

// ── Member comments on published posts ──────────────────────────────────────
// Reuses the Comment model (postId, parentId) and the same screening pipeline as
// forum comments. Only approved comments are returned; pending ones wait in the
// shared /admin/forums/pending-comments queue.

async function requirePublishedPost(postId: string) {
  const post = await prisma.contentPost.findUnique({
    where: { id: postId },
    select: { id: true, status: true },
  });
  if (!post) throw new Error("Post not found");
  if (post.status !== MS.APPROVED) throw new Error("Post is not published");
  return post;
}

export async function listPostComments(postId: string, limit = 50, offset = 0) {
  await requirePublishedPost(postId);
  const where = { postId, status: MS.APPROVED };
  const [rows, total] = await Promise.all([
    prisma.comment.findMany({
      where,
      orderBy: { createdAt: "asc" },
      take: limit,
      skip: offset,
      include: { author: { select: { id: true, fullName: true, username: true } } },
    }),
    prisma.comment.count({ where }),
  ]);
  return { rows, total };
}

export async function createPostComment(
  authorId: string,
  postId: string,
  body: string,
  parentId?: string | null,
) {
  await requirePublishedPost(postId);
  if (parentId) {
    const parent = await prisma.comment.findUnique({
      where: { id: parentId },
      select: { postId: true },
    });
    if (!parent || parent.postId !== postId) throw new Error("Parent comment not found");
  }

  const result = mergeScreening(body, await screenContent(body));
  return prisma.comment.create({
    data: {
      postId,
      authorId,
      body,
      parentId: parentId ?? null,
      status: result.status,
    },
    include: { author: { select: { id: true, fullName: true, username: true } } },
  });
}

export async function updatePostComment(
  id: string,
  userId: string,
  isAdmin: boolean,
  body: string,
) {
  const comment = await prisma.comment.findUnique({ where: { id } });
  if (!comment || !comment.postId) throw new Error("Comment not found");
  if (!isAdmin && comment.authorId !== userId) throw new Error("Not allowed");

  const result = mergeScreening(body, await screenContent(body));
  return prisma.comment.update({
    where: { id },
    data: { body, status: result.status },
  });
}

export async function deletePostComment(id: string, userId: string, isAdmin: boolean) {
  const comment = await prisma.comment.findUnique({ where: { id } });
  if (!comment || !comment.postId) throw new Error("Comment not found");
  if (!isAdmin && comment.authorId !== userId) throw new Error("Not allowed");

  await prisma.$transaction([
    prisma.comment.deleteMany({ where: { parentId: id } }),
    prisma.comment.delete({ where: { id } }),
  ]);
  return { id };
}

export async function listApproved(limit = 50, offset = 0) {
  const where = { status: MS.APPROVED };
  const [rows, total] = await Promise.all([
    prisma.contentPost.findMany({
      where,
      orderBy: { publishedAt: "desc" },
      take: limit,
      skip: offset,
    }),
    prisma.contentPost.count({ where }),
  ]);
  return { rows, total };
}
