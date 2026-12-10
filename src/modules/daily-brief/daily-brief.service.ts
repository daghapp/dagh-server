import { prisma } from "../../config/index.js";
import axios from "axios";
import { enqueueAnnouncement } from "../../services/announcement.service.js";
import { buildAnnouncementPayload, type PushPayload } from "../../helpers/pushPayload.js";
import {
  buildCuratedBriefItems,
  themeForDay,
  type BriefTheme,
  type CuratedBriefItem,
} from "./curated-content.js";
import { isBriefTopic, rankBySignals, type BriefSignals, type BriefTopic } from "./brief-topics.js";

const OPENAI_KEY = process.env.OPENAI_API_KEY;
const DAY_MS = 24 * 60 * 60 * 1000;
const DAILY_BRIEF_ROUTE = "/briefs/latest";

function themeTitle(date: Date, theme: BriefTheme) {
  return `${theme.label} — Daily Brief ${date.toISOString().slice(0, 10)}`;
}

type SourceKind = "post" | "thread" | "listing" | "comment" | "video";

type BriefSource = {
  id: string;
  title: string | null;
  body: string;
  kind: SourceKind;
};

const KIND_WEIGHT: Record<SourceKind, number> = {
  post: 5,
  video: 4,
  thread: 3,
  listing: 2,
  comment: 1,
};

const KIND_ROUTE: Record<SourceKind, (id: string) => string> = {
  post: (id) => `/content/posts/${id}`,
  thread: () => "/community",
  listing: (id) => `/listings/${id}`,
  comment: () => "/community",
  video: (id) => `/community/videos/${id}`,
};

/** Which brief topic each content kind feeds. */
const KIND_TOPIC: Record<SourceKind, BriefTopic> = {
  post: "COMMUNITY",
  video: "COMMUNITY",
  thread: "COMMUNITY",
  comment: "COMMUNITY",
  listing: "PROPERTY",
};

function truncate(value: string | null | undefined, max: number): string {
  const text = (value ?? "").replace(/\s+/g, " ").trim();
  if (text.length <= max) return text;
  return `${text.slice(0, max - 1).trimEnd()}…`;
}

export async function collectSourceIds(since: Date): Promise<BriefSource[]> {
  const [posts, threads, listings, comments, videos] = await Promise.all([
    prisma.contentPost.findMany({
      where: { status: "APPROVED", publishedAt: { gte: since } },
      select: { id: true, title: true, body: true },
      orderBy: { publishedAt: "desc" },
      take: 50,
    }),
    prisma.forumThread.findMany({
      where: { status: "APPROVED", createdAt: { gte: since } },
      select: { id: true, title: true, body: true },
      orderBy: { createdAt: "desc" },
      take: 25,
    }),
    prisma.propertyListing.findMany({
      where: { status: "VERIFIED", updatedAt: { gte: since } },
      select: { id: true, title: true, description: true },
      orderBy: { updatedAt: "desc" },
      take: 25,
    }),
    prisma.comment.findMany({
      where: { status: "APPROVED", createdAt: { gte: since } },
      select: { id: true, body: true },
      orderBy: { createdAt: "desc" },
      take: 25,
    }),
    prisma.communityVideo.findMany({
      where: { isPublished: true, publishedAt: { gte: since } },
      select: { id: true, title: true, description: true },
      orderBy: { publishedAt: "desc" },
      take: 25,
    }),
  ]);

  return [
    ...posts.map((post) => ({ ...post, kind: "post" as const })),
    ...threads.map((thread) => ({ ...thread, kind: "thread" as const })),
    ...listings.map((listing) => ({
      id: listing.id,
      title: listing.title,
      body: listing.description,
      kind: "listing" as const,
    })),
    ...comments.map((comment) => ({
      id: comment.id,
      title: null,
      body: comment.body,
      kind: "comment" as const,
    })),
    ...videos.map((video) => ({
      id: video.id,
      title: video.title,
      body: video.description,
      kind: "video" as const,
    })),
  ];
}

function sourceHeadline(source: BriefSource): string {
  return source.title?.trim() || truncate(source.body, 90) || "Community update";
}

function rankSources(sources: BriefSource[]): BriefSource[] {
  const seen = new Set<string>();
  const deduped: BriefSource[] = [];
  for (const source of sources) {
    const key = sourceHeadline(source).toLowerCase().slice(0, 80);
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(source);
  }
  // Stable sort keeps recency order within each kind while surfacing the
  // richer content types (posts and videos) first.
  return deduped
    .map((source, index) => ({ source, index }))
    .sort((a, b) => KIND_WEIGHT[b.source.kind] - KIND_WEIGHT[a.source.kind] || a.index - b.index)
    .map(({ source }) => source);
}

function toActivityItem(source: BriefSource): CuratedBriefItem {
  const title = sourceHeadline(source);
  return {
    id: source.id,
    title,
    body: truncate(source.body, 160),
    route: KIND_ROUTE[source.kind](source.id),
    topic: KIND_TOPIC[source.kind],
  };
}

function renderCuratedSummary(theme: BriefTheme, items: CuratedBriefItem[]): string {
  const bullets = items.map((item) => `- ${item.title}`).join("\n");
  return `${theme.label}: ${theme.angle}.\n${bullets}`;
}

function fallbackActivitySummary(items: CuratedBriefItem[]): string {
  return `Today's highlights:\n${items.map((item) => `- ${item.title}`).join("\n")}`;
}

async function renderActivitySummary(items: CuratedBriefItem[]): Promise<string> {
  const fallback = fallbackActivitySummary(items);
  if (!OPENAI_KEY || items.length === 0) return fallback;

  const text = items.map((item) => (item.title ? `${item.title}: ` : "") + item.body).join("\n");
  try {
    const res = await axios.post(
      "https://api.openai.com/v1/chat/completions",
      {
        model: "gpt-4o-mini",
        messages: [
          {
            role: "system",
            content:
              "You are an editor. Turn these community headlines into a concise 3-5 bullet daily brief. Return only bullet lines, each starting with '- '. No title, no preamble.",
          },
          { role: "user", content: text.slice(0, 8000) },
        ],
        temperature: 0.4,
      },
      { headers: { Authorization: `Bearer ${OPENAI_KEY}`, "Content-Type": "application/json" } },
    );
    const content: string = String(res.data.choices?.[0]?.message?.content ?? "").trim();
    const bullets = content
      .split("\n")
      .map((line: string) => line.trim())
      .filter(Boolean)
      .map((line: string) => (line.startsWith("- ") ? line : `- ${line.replace(/^[-*•]\s*/, "")}`));
    return bullets.length > 0 ? `Today's highlights:\n${bullets.join("\n")}` : fallback;
  } catch {
    return fallback;
  }
}

export async function generateSummary(
  sources: BriefSource[],
  curated = false,
  date = new Date(),
  curatedItems: CuratedBriefItem[] = [],
): Promise<{ title: string; summary: string; items: CuratedBriefItem[] }> {
  const theme = themeForDay(date);

  if (curated || sources.length === 0) {
    const items = curatedItems.length ? curatedItems : await buildCuratedBriefItems(date, theme);
    return {
      title: themeTitle(date, theme),
      summary: renderCuratedSummary(theme, items),
      items,
    };
  }

  const items = rankSources(sources).slice(0, 5).map(toActivityItem);
  const summary = await renderActivitySummary(items);
  return { title: themeTitle(date, theme), summary, items };
}

function itemTopic(item: CuratedBriefItem): BriefTopic {
  return item.topic && isBriefTopic(item.topic) ? item.topic : "COMMUNITY";
}

/** Collapse a ranked item list into the bullet summary shown in the push. */
function personalizedSummary(items: CuratedBriefItem[], fallback: string): string {
  if (items.length === 0) return fallback;
  return `Today's highlights:\n${items.map((item) => `- ${item.title}`).join("\n")}`;
}

/**
 * Build one member's Daily Brief push payload: re-rank the shared items by
 * their explicit topics and implicit signals, then keep the top few.
 */
function buildPersonalizedPayload(
  announcement: { id: string; category: string; route: string | null },
  items: CuratedBriefItem[],
  fallbackBody: string,
  signals: BriefSignals,
): PushPayload {
  const ranked = rankBySignals(
    items.map((item) => ({ item, topic: itemTopic(item) })),
    signals,
  )
    .slice(0, 3)
    .map((entry) => entry.item);

  return buildAnnouncementPayload({
    id: announcement.id,
    title: "Your Daily Brief",
    body: personalizedSummary(ranked, fallbackBody),
    category: announcement.category,
    route: announcement.route,
  });
}

/** Load the signals used to curate one member's brief. */
async function loadBriefSignals(userId: string): Promise<BriefSignals> {
  const [preference, dating, discovery, tour, subscription] = await Promise.all([
    prisma.briefPreference.findUnique({ where: { userId }, select: { topics: true } }),
    prisma.datingProfile.findUnique({ where: { userId }, select: { interests: true } }),
    prisma.discoveryPreference.findUnique({
      where: { userId },
      select: { locationName: true, locationUpdatedAt: true },
    }),
    prisma.tourRequest.findFirst({
      where: { userId },
      orderBy: { createdAt: "desc" },
      select: { relocationInterest: true, casualDatingInterest: true, companionInterest: true },
    }),
    prisma.userSubscription.findUnique({ where: { userId }, select: { tierCode: true } }),
  ]);

  const locationFresh =
    discovery?.locationName &&
    discovery.locationUpdatedAt &&
    Date.now() - discovery.locationUpdatedAt.getTime() <= 30 * 24 * 60 * 60 * 1000;

  return {
    topics: (preference?.topics ?? []).filter(isBriefTopic),
    interests: (dating?.interests ?? []).map((interest) => interest.toLowerCase()),
    locationName: locationFresh ? discovery!.locationName : null,
    relocationInterest: tour?.relocationInterest ?? false,
    casualDatingInterest: tour?.casualDatingInterest ?? false,
    companionInterest: tour?.companionInterest ?? false,
    tierCode: subscription?.tierCode ?? "FREE",
  };
}

async function announceBrief(title: string, summary: string, items: CuratedBriefItem[] = []) {
  const ann = await prisma.announcement.create({
    data: {
      title,
      body: summary,
      category: "DAILY_BRIEF",
      audience: "ACTIVE",
      status: "DRAFT",
      createdBy: "system",
      route: DAILY_BRIEF_ROUTE,
    },
  });

  // Without structured items there is nothing to curate per member, so fall
  // back to the single shared brief.
  if (items.length === 0) {
    await enqueueAnnouncement(ann.id);
    return;
  }

  await enqueueAnnouncement(ann.id, async (userId) => {
    try {
      const signals = await loadBriefSignals(userId);
      return buildPersonalizedPayload(ann, items, summary, signals);
    } catch (error) {
      console.error(`[daily-brief] personalization failed for ${userId}:`, error);
      return null;
    }
  });
}

export async function runDailyBrief(date?: Date) {
  const d = date ?? new Date();
  const dayStart = new Date(d);
  dayStart.setUTCHours(0, 0, 0, 0);
  const since = new Date(d.getTime() - DAY_MS);
  const sources = await collectSourceIds(since);
  const hasUserActivity = sources.length > 0;
  const theme = themeForDay(d);
  const curatedItems = hasUserActivity ? [] : await buildCuratedBriefItems(d, theme);
  const briefSources = hasUserActivity ? sources : [];
  const sourceIds = hasUserActivity
    ? sources.map((source) => source.id)
    : curatedItems.map((item) => item.id);
  const { title, summary, items } = await generateSummary(
    briefSources,
    !hasUserActivity,
    d,
    curatedItems,
  );
  const brief = await prisma.dailyBrief.upsert({
    where: { date: dayStart },
    update: {
      title,
      summary,
      sourceIds,
      items,
      status: "PUBLISHED",
      publishedAt: new Date(),
    },
    create: {
      date: dayStart,
      title,
      summary,
      sourceIds,
      items,
      status: "PUBLISHED",
      publishedAt: new Date(),
    },
  });
  try {
    await announceBrief(title, summary, items);
  } catch {
    return brief;
  }
  return brief;
}

export async function publishBrief(id: string) {
  const brief = await prisma.dailyBrief.update({
    where: { id },
    data: { status: "PUBLISHED", publishedAt: new Date() },
  });
  try {
    const items = Array.isArray(brief.items) ? (brief.items as CuratedBriefItem[]) : [];
    await announceBrief(brief.title, brief.summary, items);
  } catch {
    return brief;
  }
  return brief;
}

export async function getLatest() {
  return prisma.dailyBrief.findFirst({ orderBy: { date: "desc" } });
}

export async function getByDate(date: string) {
  return prisma.dailyBrief.findUnique({ where: { date: new Date(date) } });
}

export async function listBriefs(limit = 20, offset = 0) {
  const [rows, total] = await Promise.all([
    prisma.dailyBrief.findMany({ orderBy: { date: "desc" }, take: limit, skip: offset }),
    prisma.dailyBrief.count(),
  ]);
  return { rows, total };
}
