import { prisma } from "../../config/index.js";
import { ContentKind as CK, ModerationStatus as MS } from "../../../generated/prisma/client.js";
import axios from "axios";
import { classifyLegalContext } from "./legal-context.js";
import { resolveMediaForCreate, type MediaFieldsInput } from "../../helpers/media-fields.js";
import { extractLinks, fetchLinkPreview } from "../../helpers/link-preview.js";
import { getAuthorSummaries, getAuthorSummary } from "../../services/author-summary.service.js";

export const AUTO_APPROVE_THRESHOLD = 0.3;
export const FLAG_THRESHOLD = 0.7;

/**
 * Real moderation when a provider is configured, heuristic otherwise.
 *
 * The heuristic catches literal abuse plus the categories generic moderation
 * endpoints do not cover well — promotional spam and health/financial
 * misinformation. OpenAI's moderation endpoint is layered on top when
 * `OPENAI_API_KEY` is set; the two signals are combined (union of labels, max
 * score) so a provider miss does not let obvious spam/misinformation through.
 */
async function openAiScreen(
  text: string,
): Promise<{ score: number; labels: string[]; provider: string } | null> {
  const key = process.env.OPENAI_API_KEY;
  if (!key) return null;
  try {
    const res = await axios.post(
      "https://api.openai.com/v1/moderations",
      { model: "omni-moderation-latest", input: text },
      {
        headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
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

const SPAM_PATTERNS: RegExp[] = [
  /\b(buy now|click here|act now|order now|shop now)\b/i,
  /\b(limited[- ]time (offer|deal)|only today|last chance)\b/i,
  /\b(dm me|inbox me|whatsapp me|message me on whatsapp|contact me on telegram)\b/i,
  /\b(make money fast|get rich quick|easy money|free money|cash giveaway|crypto giveaway)\b/i,
  /\b(work from home and earn|earn \$?\d+[k+]? (per|a) (day|week|month))\b/i,
  /\b(guaranteed (income|profits?|returns?)|risk[- ]free (investment|profit)|double your (money|investment))\b/i,
  /\b(use my (referral|affiliate) (code|link)|affiliate link in bio|subscribe to my channel)\b/i,
  /(https?:\/\/[^\s]+){4,}/i,
];

const HEALTH_MISINFO_PATTERNS: RegExp[] = [
  /\b(miracle cure|cures? (cancer|diabetes|hiv|aids|all diseases|everything))\b/i,
  /\b(vaccines? (cause|leads? to) autism|vaccines? are (poison|toxic|deadly))\b/i,
  /\b(drink(ing)? bleach|cures? (covid|coronavirus) with|hydroxychloroquine cures|ivermectin cures)\b/i,
  /\b(no need for doctors|doctors are hiding the cure|big pharma is hiding|natural remedy cures all)\b/i,
  /\b(cancer can be cured by|kills? cancer cells instantly|detox (cures|cleanses) (cancer|disease))\b/i,
];

const FINANCIAL_MISINFO_PATTERNS: RegExp[] = [
  /\b(guaranteed returns?|risk[- ]free investment|double your money|get rich quick)\b/i,
  /\b(government (is giving|will give|gives) (you )?free money|free government grant|claim your free money)\b/i,
  /\b(send (a )?fee to (claim|receive)|pay to unlock your (winnings|prize)|crypto investment guaranteed)\b/i,
  /\b(100% guaranteed|never lose money|guaranteed profit)\b/i,
];

const CONSPIRACY_MISINFO_PATTERNS: RegExp[] = [
  /\b(5g (causes|spreads) (covid|disease|cancer)|microchips? (in|from) vaccines?)\b/i,
  /\b(flat earth|fake moon landing|chemtrails|new world order)\b/i,
  /\b(covid[- ]19 is a hoax|pandemic is a hoax|vaccines? alter dna)\b/i,
];

const INACCURATE_CLAIM_PATTERNS: RegExp[] = [
  /\b(100%|completely|totally)\s+(safe|effective|proven|cures?)\b/i,
  /\b(proven to cure|the only (real )?cure|sole treatment|no side effects)\b/i,
  /\b(everyone knows|scientists (have )?confirmed that|studies prove that)\b/i,
  /\b(always works|never fails|guaranteed to work)\b/i,
];

function heuristicScreen(text: string): { score: number; labels: string[]; provider: string } {
  const labels = new Set<string>();
  let score = 0.05;

  if (SPAM_PATTERNS.some((pattern) => pattern.test(text))) {
    labels.add("spam");
    score = Math.max(score, 0.75);
  }
  if (HEALTH_MISINFO_PATTERNS.some((pattern) => pattern.test(text))) {
    labels.add("misinformation");
    labels.add("health_misinformation");
    score = Math.max(score, 0.9);
  }
  if (FINANCIAL_MISINFO_PATTERNS.some((pattern) => pattern.test(text))) {
    labels.add("misinformation");
    labels.add("financial_misinformation");
    score = Math.max(score, 0.82);
  }
  if (CONSPIRACY_MISINFO_PATTERNS.some((pattern) => pattern.test(text))) {
    labels.add("misinformation");
    score = Math.max(score, 0.8);
  }
  if (INACCURATE_CLAIM_PATTERNS.some((pattern) => pattern.test(text))) {
    labels.add("inaccurate_claim");
    score = Math.max(score, 0.65);
  }

  // Existing harm keywords remain as a fallback for explicit abuse.
  if (/\b(hate|kill|idiot)\b/i.test(text)) {
    labels.add("hate");
    score = Math.max(score, 0.8);
  }

  return {
    score: Number(score.toFixed(4)),
    labels: [...labels],
    provider: "local-heuristic",
  };
}

export async function screenContent(
  text: string,
): Promise<{ score: number; labels: string[]; provider: string }> {
  const [ai, local] = await Promise.all([
    openAiScreen(text),
    Promise.resolve(heuristicScreen(text)),
  ]);
  if (!ai) return local;
  if (local.labels.length === 0 && local.score <= 0.05) {
    return ai;
  }
  const labels = [...new Set([...ai.labels, ...local.labels])];
  return {
    score: Number(Math.max(ai.score, local.score).toFixed(4)),
    labels,
    provider: `${ai.provider}+${local.provider}`,
  };
}

const LABEL_FEEDBACK: Record<string, string> = {
  spam: "Remove promotional or repetitive spam and share genuine content.",
  misinformation: "Remove unsupported claims and cite a credible source.",
  health_misinformation:
    "Do not post health misinformation; consult a qualified medical professional and cite reliable sources.",
  financial_misinformation:
    "Do not promise guaranteed returns or risk-free profits; financial claims need credible sources.",
  inaccurate_claim: "Check your facts or soften unsupported absolute claims.",
  LEGAL_REVIEW_REQUIRED:
    "Legal claims are routed to a moderator; cite the exact law or avoid definitive legal advice.",
  LEGAL_CONTEXT: "Legal claims are reviewed against the applicable statute.",
};

export function moderationFeedback(labels: string[]): string {
  const messages = labels
    .map((label) => LABEL_FEEDBACK[label])
    .filter((value): value is string => Boolean(value));
  return messages.length ? [...new Set(messages)].join(" ") : "Follow the community guidelines.";
}

export function moderationSummary(labels: string[]): string {
  const categories = labels.filter((label) => !label.startsWith("LEGAL_"));
  if (categories.length === 0) return "content may violate community guidelines";
  const pretty = categories.map((label) => label.replace(/_/g, " "));
  return `content may contain ${pretty.join(", ")}`;
}

function rejectionReasonFor(status: MS, labels: string[]): string | null {
  if (status === MS.APPROVED) return null;
  const prefix = status === MS.REJECTED ? "Rejected by automated moderation" : "Flagged for review";
  return `${prefix}: ${moderationSummary(labels)}. ${moderationFeedback(labels)}`;
}

/**
 * Combines harm/misinformation screening with legal-context screening.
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

export type ModerationBlock = {
  code: "POST_BLOCKED" | "CONTENT_BLOCKED" | "CONTENT_REJECTED" | "MODERATION_REJECTED";
  message: string;
  moderation: { reason: "SPAM" | "MISINFORMATION" | "OTHER"; message?: string };
};

export function toModerationBlock(result: { labels: string[] }): ModerationBlock {
  const reason = result.labels.includes("spam")
    ? "SPAM"
    : result.labels.some((l) => /misinfo|inaccurate/i.test(l))
      ? "MISINFORMATION"
      : "OTHER";
  const message = moderationFeedback(result.labels) || "This post wasn't published.";
  return {
    code: "POST_BLOCKED",
    message: "This post wasn't published.",
    moderation: { reason, message },
  };
}

export async function createPost(
  authorId: string,
  data: { kind?: string; title?: string; body: string } & MediaFieldsInput,
) {
  const media = resolveMediaForCreate(data);
  const links = extractLinks(`${data.title ?? ""}\n${data.body}`);
  // Screen first (handoff: blocked + not saved => 422). Preview is best-effort.
  const [result, preview] = await Promise.all([
    screenContent(`${data.title ?? ""}\n${data.body}`).then((raw) =>
      mergeScreening(`${data.title ?? ""}\n${data.body}`, raw),
    ),
    links.length > 0 ? fetchLinkPreview(links[0]).catch(() => null) : Promise.resolve(null),
  ]);

  if (result.status === MS.REJECTED) {
    const err: any = new Error("POST_BLOCKED");
    err.moderationBlock = toModerationBlock(result);
    err.statusCode = 422;
    throw err;
  }

  const post = await prisma.contentPost.create({
    data: {
      authorId,
      kind: (data.kind as CK) ?? CK.POST,
      title: data.title ?? null,
      body: data.body,
      ...media,
      linkUrls: links,
      status: result.status,
      aiScore: result.score,
      aiLabels: result.labels,
      aiProvider: result.provider,
      screenedAt: new Date(),
      publishedAt: result.status === MS.APPROVED ? new Date() : null,
      rejectionReason: rejectionReasonFor(result.status, result.labels),
      ...(preview
        ? {
            previewUrl: preview.url,
            previewTitle: preview.title,
            previewDescription: preview.description,
            previewImage: preview.image,
            previewSiteName: preview.siteName,
            previewFetchedAt: new Date(),
          }
        : {}),
    },
  });
  await notifyContentStatus(post);
  return post;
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
    const text = `${post.title ?? ""}\n${post.body}`;
    const result = mergeScreening(text, await screenContent(text));
    const updated = await prisma.contentPost.update({
      where: { id: post.id },
      data: {
        aiScore: result.score,
        aiLabels: result.labels,
        aiProvider: result.provider,
        screenedAt: new Date(),
        status: result.status,
        publishedAt: result.status === MS.APPROVED ? new Date() : null,
        rejectionReason: rejectionReasonFor(result.status, result.labels),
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

export async function getPost(id: string, viewerId?: string) {
  const post = await prisma.contentPost.findUnique({
    where: { id },
  });
  if (!post) return null;
  const [summary, author] = await Promise.all([
    getPostReactions(id, viewerId).catch(() => emptyReactionSummary()),
    getAuthorSummary(viewerId, post.authorId).catch(() => null),
  ]);
  return { ...post, author, reactions: summary };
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

export async function listPostComments(postId: string, limit = 50, offset = 0, viewerId?: string) {
  await requirePublishedPost(postId);
  const where = { postId, status: MS.APPROVED };
  const [rows, total] = await Promise.all([
    prisma.comment.findMany({
      where,
      orderBy: { createdAt: "asc" },
      take: limit,
      skip: offset,
    }),
    prisma.comment.count({ where }),
  ]);
  const authors = await getAuthorSummaries(
    viewerId,
    rows.map((r: any) => r.authorId),
  ).catch(() => new Map());
  return { rows: rows.map((r: any) => ({ ...r, author: authors.get(r.authorId) ?? null })), total };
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
  if (result.status === MS.REJECTED) {
    const err: any = new Error("CONTENT_BLOCKED");
    err.moderationBlock = { ...toModerationBlock(result), code: "CONTENT_BLOCKED" };
    err.statusCode = 422;
    throw err;
  }
  const row = await prisma.comment.create({
    data: {
      postId,
      authorId,
      body,
      parentId: parentId ?? null,
      status: result.status,
    },
  });
  const author = await getAuthorSummary(authorId, authorId).catch(() => null);
  return { ...row, author };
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

export async function listApproved(limit = 50, offset = 0, viewerId?: string) {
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
  const authorIds = rows.map((row: { authorId: string }) => row.authorId);
  const [summaries, authors] = await Promise.all([
    getReactionSummaries(
      rows.map((row: { id: string }) => row.id),
      viewerId,
    ).catch(() => new Map()),
    getAuthorSummaries(viewerId, authorIds).catch(() => new Map()),
  ]);
  return {
    rows: rows.map((row: { id: string; authorId: string }) => ({
      ...row,
      author: authors.get(row.authorId) ?? null,
      reactions: summaries.get(row.id) ?? emptyReactionSummary(),
    })),
    total,
  };
}

// ── Reactions / likes / emoji reactions ────────────────────────────────────

export interface ReactionSummary {
  counts: Record<string, number>;
  total: number;
  likes: number;
  mine: string | null;
  myReaction: string | null;
}

const EMOJI_TO_REACTION: Record<string, string> = {
  "👍": "LIKE",
  "❤️": "LOVE",
  "❤": "LOVE",
  "😍": "LOVE",
  "😂": "HAHA",
  "😆": "HAHA",
  "😮": "WOW",
  "😲": "WOW",
  "😢": "SAD",
  "😭": "SAD",
  "😡": "ANGRY",
  "😠": "ANGRY",
};

export function normalizeReaction(value: unknown): string {
  if (value === undefined || value === null || value === "") return "LIKE";
  if (typeof value !== "string") throw new Error("reaction must be a string");
  const trimmed = value.trim();
  if (!trimmed) return "LIKE";
  if (trimmed.length > 32) throw new Error("reaction is too long");
  if (EMOJI_TO_REACTION[trimmed]) return EMOJI_TO_REACTION[trimmed];
  if (/^[a-zA-Z_]+$/.test(trimmed)) return trimmed.toUpperCase();
  return trimmed;
}

export function emptyReactionSummary(): ReactionSummary {
  return { counts: {}, total: 0, likes: 0, mine: null, myReaction: null };
}

type ReactionRow = { postId: string; userId: string; reaction: string };

function summarizeReactionRows(rows: ReactionRow[], viewerId?: string): ReactionSummary {
  const counts: Record<string, number> = {};
  let mine: string | null = null;
  for (const row of rows) {
    counts[row.reaction] = (counts[row.reaction] ?? 0) + 1;
    if (viewerId && row.userId === viewerId) mine = row.reaction;
  }
  const total = Object.values(counts).reduce((sum, count) => sum + count, 0);
  const likes = (counts.LIKE ?? 0) + (counts["👍"] ?? 0);
  return { counts, total, likes, mine, myReaction: mine };
}

async function requireReactablePost(postId: string) {
  const post = await prisma.contentPost.findUnique({
    where: { id: postId },
    select: { id: true, status: true },
  });
  if (!post) throw new Error("Post not found");
  if (post.status !== MS.APPROVED) throw new Error("Post is not published");
  return post;
}

export async function getPostReactions(
  postId: string,
  viewerId?: string,
): Promise<ReactionSummary> {
  const postReaction = (prisma as unknown as { postReaction?: typeof prisma.postReaction })
    .postReaction;
  if (!postReaction?.findMany) return emptyReactionSummary();
  const rows = (await postReaction.findMany({
    where: { postId },
    select: { postId: true, userId: true, reaction: true },
  })) as ReactionRow[];
  return summarizeReactionRows(rows, viewerId);
}

export async function getReactionSummaries(
  postIds: string[],
  viewerId?: string,
): Promise<Map<string, ReactionSummary>> {
  const map = new Map<string, ReactionSummary>();
  for (const id of postIds) map.set(id, emptyReactionSummary());
  if (postIds.length === 0) return map;
  const postReaction = (prisma as unknown as { postReaction?: typeof prisma.postReaction })
    .postReaction;
  if (!postReaction?.findMany) return map;
  const rows = (await postReaction.findMany({
    where: { postId: { in: postIds } },
    select: { postId: true, userId: true, reaction: true },
  })) as ReactionRow[];
  const grouped = new Map<string, ReactionRow[]>();
  for (const row of rows) {
    const list = grouped.get(row.postId) ?? [];
    list.push(row);
    grouped.set(row.postId, list);
  }
  for (const id of postIds) {
    map.set(id, summarizeReactionRows(grouped.get(id) ?? [], viewerId));
  }
  return map;
}

export async function setPostReaction(
  userId: string,
  postId: string,
  rawReaction: unknown = "LIKE",
) {
  await requireReactablePost(postId);
  const reactionValue = normalizeReaction(rawReaction);
  await prisma.postReaction.upsert({
    where: { postId_userId: { postId, userId } },
    update: { reaction: reactionValue },
    create: { postId, userId, reaction: reactionValue },
  });
  const summary = await getPostReactions(postId, userId);
  return { postId, userId, reaction: reactionValue, ...summary };
}

export async function removePostReaction(userId: string, postId: string) {
  await requireReactablePost(postId);
  const result = await prisma.postReaction.deleteMany({ where: { postId, userId } });
  const summary = await getPostReactions(postId, userId);
  return { postId, userId, removed: result.count > 0, ...summary };
}

export async function togglePostLike(userId: string, postId: string) {
  await requireReactablePost(postId);
  const existing = await prisma.postReaction.findUnique({
    where: { postId_userId: { postId, userId } },
  });
  if (existing && existing.reaction === "LIKE") {
    return removePostReaction(userId, postId);
  }
  return setPostReaction(userId, postId, "LIKE");
}
