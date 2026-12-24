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
import {
  isBriefTopic,
  rankItems,
  reasonForItem,
  recencyWeight,
  type BriefSignals,
  type BriefTopic,
} from "./brief-topics.js";
import {
  buildIntelligenceBriefItem,
  getIntelligenceFeed,
} from "../../services/intelligence-feed.service.js";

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

const BEHAVIOR_WINDOW_MS = 30 * DAY_MS;
const INTERACTION_WINDOW_MS = 90 * DAY_MS;
const LOCATION_FRESHNESS_MS = 30 * DAY_MS;

type BriefProfile = {
  signals: BriefSignals;
  maxPushItems: number;
  deliveryTime: string | null;
};

/**
 * Load everything used to curate one member's brief.
 *
 * Behaviour is read only for topics the brief actually contains, so an
 * evergreen brief with three travel cards does not run dating queries for
 * every recipient. All queries are indexed by user id and bounded by a 30-day
 * (product behaviour) or 90-day (brief interactions) window.
 */
async function loadBriefProfile(
  userId: string,
  itemTopics: Set<BriefTopic>,
): Promise<BriefProfile> {
  const now = Date.now();
  const since = new Date(now - BEHAVIOR_WINDOW_MS);
  const interactionSince = new Date(now - INTERACTION_WINDOW_MS);
  const wants = (topic: BriefTopic) => itemTopics.has(topic);

  const [preference, dating, discovery, tour, interactions] = await Promise.all([
    prisma.briefPreference.findUnique({
      where: { userId },
      select: { topics: true, mutedTopics: true, maxPushItems: true, deliveryTime: true },
    }),
    prisma.datingProfile.findUnique({ where: { userId }, select: { interests: true } }),
    prisma.discoveryPreference.findUnique({
      where: { userId },
      select: { locationName: true, locationUpdatedAt: true },
    }),
    prisma.tourRequest.findFirst({
      where: { userId },
      orderBy: { createdAt: "desc" },
      select: {
        relocationInterest: true,
        casualDatingInterest: true,
        companionInterest: true,
        selectedSites: { select: { tourSite: { select: { category: true } } } },
      },
    }),
    prisma.briefInteraction.findMany({
      where: { userId, createdAt: { gte: interactionSince } },
      select: { topic: true, action: true, createdAt: true },
      orderBy: { createdAt: "desc" },
      take: 200,
    }),
  ]);

  const behavior: Partial<Record<BriefTopic, number>> = {};
  const add = (topic: BriefTopic, amount: number) => {
    behavior[topic] = (behavior[topic] ?? 0) + amount;
  };

  // Feedback loop: opening or saving a card is positive evidence, dismissing
  // it is negative. Older interactions decay with a 30-day half-life.
  for (const row of interactions) {
    if (!row.topic || !isBriefTopic(row.topic)) continue;
    const weight = recencyWeight(now - row.createdAt.getTime());
    if (row.action === "DISMISS") add(row.topic, -weight);
    else if (row.action === "SAVE") add(row.topic, 2 * weight);
    else if (row.action === "OPEN") add(row.topic, weight);
  }

  // Product behaviour, gathered in parallel and only where it can matter.
  const activity: Promise<void>[] = [];

  if (wants("DATING")) {
    activity.push(
      (async () => {
        const [likes, matches] = await Promise.all([
          prisma.userSwipe.count({
            where: {
              swiperId: userId,
              direction: { in: ["LIKE", "SUPER_LIKE"] },
              createdAt: { gte: since },
            },
          }),
          prisma.userMatch.count({ where: { userId, createdAt: { gte: since } } }),
        ]);
        add("DATING", Math.min(likes, 6) * 0.5 + Math.min(matches, 3) * 0.5);
      })(),
    );
  }

  if (wants("COMMUNITY")) {
    activity.push(
      (async () => {
        const [videoActions, comments, posts] = await Promise.all([
          prisma.videoInteraction.groupBy({
            by: ["action"],
            where: {
              userId,
              createdAt: { gte: since },
              action: { in: ["WATCH_FULL_VIDEO", "UNLOCK", "PREVIEW_CLIP"] },
            },
            _count: true,
          }),
          prisma.comment.count({ where: { authorId: userId, createdAt: { gte: since } } }),
          prisma.contentPost.count({ where: { authorId: userId, createdAt: { gte: since } } }),
        ]);
        let videoScore = 0;
        for (const row of videoActions) {
          videoScore += row._count * (row.action === "PREVIEW_CLIP" ? 0.25 : 1);
        }
        add(
          "COMMUNITY",
          Math.min(videoScore, 6) + Math.min(comments, 4) * 0.5 + Math.min(posts, 2),
        );
      })(),
    );
  }

  if (wants("EVENTS")) {
    activity.push(
      (async () => {
        const [events, webinars] = await Promise.all([
          prisma.eventRegistration.count({ where: { userId, createdAt: { gte: since } } }),
          prisma.webinarRegistration.count({ where: { userId, createdAt: { gte: since } } }),
        ]);
        add("EVENTS", Math.min(events + webinars, 5));
      })(),
    );
  }

  if (wants("PROPERTY")) {
    activity.push(
      (async () => {
        const searches = await prisma.listingSearchRequest.count({
          where: { requesterId: userId, createdAt: { gte: since } },
        });
        add("PROPERTY", Math.min(searches, 4));
      })(),
    );
  }

  if (wants("TRAVEL") && tour?.selectedSites.length) {
    add("TRAVEL", Math.min(tour.selectedSites.length, 6) * 0.5);
  }

  await Promise.all(activity);

  const locationFresh =
    discovery?.locationName &&
    discovery.locationUpdatedAt &&
    now - discovery.locationUpdatedAt.getTime() <= LOCATION_FRESHNESS_MS;

  return {
    signals: {
      topics: (preference?.topics ?? []).filter(isBriefTopic),
      mutedTopics: (preference?.mutedTopics ?? []).filter(isBriefTopic),
      interests: (dating?.interests ?? []).map((interest) => interest.toLowerCase()),
      locationName: locationFresh ? (discovery?.locationName ?? null) : null,
      relocationInterest: tour?.relocationInterest ?? false,
      casualDatingInterest: tour?.casualDatingInterest ?? false,
      companionInterest: tour?.companionInterest ?? false,
      behavior,
    },
    maxPushItems: preference?.maxPushItems ?? 3,
    deliveryTime: preference?.deliveryTime ?? null,
  };
}

/**
 * The next occurrence of a preferred local delivery time. Africa/Accra is
 * UTC+0 all year (no DST), so the "HH:mm" preference maps directly onto UTC.
 * Returns undefined when no valid time is set or it has already passed today,
 * which means "send with the 06:00 batch".
 */
function deliveryDateFor(time: string | null): Date | undefined {
  const match = time?.match(/^([01]\d|2[0-3]):([0-5]\d)$/);
  if (!match) return undefined;
  const target = new Date();
  target.setUTCHours(Number(match[1]), Number(match[2]), 0, 0);
  return target.getTime() > Date.now() ? target : undefined;
}

/**
 * Build one member's Daily Brief push payload: re-rank the shared items by
 * their explicit topics and implicit/behavioural signals, keep the top few,
 * and explain the leading picks.
 */
function buildPersonalizedPayload(
  announcement: { id: string; category: string; route: string | null },
  items: CuratedBriefItem[],
  fallbackBody: string,
  profile: BriefProfile,
): { payload: PushPayload; availableAt?: Date } {
  const { signals, maxPushItems, deliveryTime } = profile;
  const ranked = rankItems(
    items.map((item) => ({ item, topic: itemTopic(item) })),
    signals,
    Math.min(Math.max(maxPushItems, 1), 5),
  ).map((entry) => entry.item);

  const lines = ranked.map((item) => {
    const reason = reasonForItem(itemTopic(item), signals);
    return reason ? `- ${item.title} (${reason})` : `- ${item.title}`;
  });
  const body = lines.length > 0 ? `Today's highlights:\n${lines.join("\n")}` : fallbackBody;

  return {
    payload: buildAnnouncementPayload({
      id: announcement.id,
      title: "Your Daily Brief",
      body,
      category: announcement.category,
      route: announcement.route,
    }),
    availableAt: deliveryDateFor(deliveryTime),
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

  const itemTopics = new Set(items.map(itemTopic));

  await enqueueAnnouncement(ann.id, async (userId) => {
    try {
      const profile = await loadBriefProfile(userId, itemTopics);
      return buildPersonalizedPayload(ann, items, summary, profile);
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
  const generated = await generateSummary(
    briefSources,
    !hasUserActivity,
    d,
    curatedItems,
  );
  const title = generated.title;
  let summary = generated.summary;
  let items = generated.items;

  // Anonymized property-market aggregates (GELIS/legal turnaround and rental
  // price bands) are folded into every EOD brief when there is published data.
  // The item carries no owner, listing id, address or exact coordinates.
  try {
    const intelligenceFeed = await getIntelligenceFeed(d);
    const intelligenceItem = buildIntelligenceBriefItem(intelligenceFeed, d);
    if (intelligenceItem) {
      items = [...items, intelligenceItem];
      sourceIds.push(intelligenceItem.id);
      summary = `${summary}\n- ${intelligenceItem.title}: ${intelligenceItem.body}`;
    }
  } catch {
    // Market intelligence is additive; a failure must not block the brief.
  }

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

export type PersonalizedBriefItem = CuratedBriefItem & { reason?: string };

/**
 * Re-rank a brief's cards for one member and explain each pick. Used by the
 * read endpoints when a bearer token is present; anonymous readers keep the
 * shared order, so the public response is unchanged.
 */
export async function personalizeBriefItems(
  userId: string,
  items: CuratedBriefItem[],
): Promise<{ items: PersonalizedBriefItem[]; personalized: boolean }> {
  if (items.length === 0) return { items, personalized: false };

  const profile = await loadBriefProfile(userId, new Set(items.map(itemTopic)));
  const ranked = rankItems(
    items.map((item) => ({ item, topic: itemTopic(item) })),
    profile.signals,
  ).map(({ item }) => ({
    ...item,
    reason: reasonForItem(itemTopic(item), profile.signals) ?? undefined,
  }));

  const { signals } = profile;
  const personalized =
    signals.topics.length > 0 ||
    signals.mutedTopics.length > 0 ||
    signals.interests.length > 0 ||
    Object.values(signals.behavior).some((value) => (value ?? 0) !== 0);

  return { items: ranked, personalized };
}

export const BRIEF_INTERACTION_ACTIONS = ["VIEW", "OPEN", "SAVE", "DISMISS"] as const;
export type BriefInteractionAction = (typeof BRIEF_INTERACTION_ACTIONS)[number];

export function isBriefInteractionAction(value: unknown): value is BriefInteractionAction {
  return (
    typeof value === "string" && (BRIEF_INTERACTION_ACTIONS as readonly string[]).includes(value)
  );
}

/**
 * Record how a member engaged with one brief card. Idempotent per
 * (user, brief, item, action); repeating an action refreshes its timestamp so
 * recency decay reflects the latest engagement. Returns null when the brief or
 * item does not exist.
 */
export async function recordBriefInteraction(
  userId: string,
  briefId: string,
  itemId: string,
  action: BriefInteractionAction,
): Promise<{
  id: string;
  briefId: string;
  itemId: string;
  action: string;
  topic: string | null;
} | null> {
  const brief = await prisma.dailyBrief.findUnique({
    where: { id: briefId },
    select: { items: true },
  });
  if (!brief) return null;

  const items = Array.isArray(brief.items) ? (brief.items as CuratedBriefItem[]) : [];
  const item = items.find((entry) => entry.id === itemId);
  if (!item) return null;

  const topic = item.topic && isBriefTopic(item.topic) ? item.topic : null;
  const row = await prisma.briefInteraction.upsert({
    where: { userId_briefId_itemId_action: { userId, briefId, itemId, action } },
    update: { createdAt: new Date(), topic },
    create: { userId, briefId, itemId, topic, action },
  });

  return { id: row.id, briefId, itemId, action, topic };
}
