import { prisma } from "../../config/index.js";
import axios from "axios";
import { enqueueAnnouncement } from "../../services/announcement.service.js";
import { buildAnnouncementPayload, type PushPayload } from "../../helpers/pushPayload.js";
import { getSettingTab } from "../../helpers/settings.js";
import {
  buildCuratedBriefItems,
  curatedItemsFromBrief,
  generalBriefCandidates,
  isCuratedBriefItem,
  themeForDay,
  type BriefTheme,
  type CuratedBriefItem,
} from "./curated-content.js";
import {
  BRIEF_TOPICS,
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
const DEFAULT_BRIEF_TIMEZONE = "Africa/Accra";
const DAILY_BRIEF_COLLAPSE_KEY = "daily-brief";
const DAILY_BRIEF_TTL_SECONDS = 7 * 24 * 60 * 60;
const EMPTY_BRIEF_BODY = "No updates match your brief preferences today.";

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
): Promise<{
  title: string;
  summary: string;
  items: CuratedBriefItem[];
  pool: CuratedBriefItem[];
}> {
  const theme = themeForDay(date);

  if (curated || sources.length === 0) {
    const items = curatedItems.length ? curatedItems : await buildCuratedBriefItems(date, theme);
    return {
      title: themeTitle(date, theme),
      summary: renderCuratedSummary(theme, items),
      items,
      pool: [...items, ...generalBriefCandidates(date)],
    };
  }

  const ranked = rankSources(sources).map(toActivityItem);
  const items = ranked.slice(0, 5);
  const summary = await renderActivitySummary(items);
  return {
    title: themeTitle(date, theme),
    summary,
    items,
    pool: [...ranked, ...generalBriefCandidates(date)],
  };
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
  userName: string | null;
};

function firstNameFrom(value: string | null | undefined): string | null {
  const name = (value ?? "").trim();
  if (!name) return null;
  return name.split(/\s+/)[0] ?? null;
}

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

  const [preference, dating, discovery, tour, interactions, user] = await Promise.all([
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
    prisma.user.findUnique({
      where: { id: userId },
      select: { fullName: true },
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
    userName: firstNameFrom(user?.fullName),
  };
}

type ZonedParts = {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
};

function zonedParts(date: Date, timeZone: string): ZonedParts {
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  const parts = formatter.formatToParts(date);
  const value = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((part) => part.type === type)?.value ?? 0);
  return {
    year: value("year"),
    month: value("month"),
    day: value("day"),
    hour: value("hour"),
    minute: value("minute"),
    second: value("second"),
  };
}

function timeZoneOffsetMs(date: Date, timeZone: string): number {
  const parts = zonedParts(date, timeZone);
  const asUtc = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second,
  );
  const truncated = Math.floor(date.getTime() / 1000) * 1000;
  return asUtc - truncated;
}

function zonedTimeToUtc(
  parts: Pick<ZonedParts, "year" | "month" | "day" | "hour" | "minute">,
  timeZone: string,
): Date {
  const localAsUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute);
  const offset = timeZoneOffsetMs(new Date(localAsUtc), timeZone);
  let target = localAsUtc - offset;
  const secondOffset = timeZoneOffsetMs(new Date(target), timeZone);
  if (secondOffset !== offset) target = localAsUtc - secondOffset;
  return new Date(target);
}

/**
 * The next occurrence of a preferred delivery time in the global platform
 * timezone. Returns undefined when no valid time is set or it has already
 * passed today, which means "send with the 06:00 batch".
 */
export function deliveryDateFor(
  time: string | null,
  timeZone = DEFAULT_BRIEF_TIMEZONE,
  now = new Date(),
): Date | undefined {
  const match = time?.match(/^([01]\d|2[0-3]):([0-5]\d)$/);
  if (!match) return undefined;

  let tz = timeZone;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
  } catch {
    tz = DEFAULT_BRIEF_TIMEZONE;
  }

  const today = zonedParts(now, tz);
  const target = zonedTimeToUtc(
    {
      year: today.year,
      month: today.month,
      day: today.day,
      hour: Number(match[1]),
      minute: Number(match[2]),
    },
    tz,
  );
  return target.getTime() > now.getTime() ? target : undefined;
}

async function getBriefTimezone(): Promise<string> {
  try {
    const general = await getSettingTab<{ timezone?: string }>("general");
    const timezone = general.timezone;
    if (typeof timezone === "string" && timezone.trim()) {
      new Intl.DateTimeFormat("en-US", { timeZone: timezone });
      return timezone;
    }
  } catch {
    // Fall through to the platform default below.
  }
  return DEFAULT_BRIEF_TIMEZONE;
}

export function hasPersonalizationSignals(signals: BriefSignals): boolean {
  return (
    signals.topics.length > 0 ||
    signals.mutedTopics.length > 0 ||
    signals.interests.length > 0 ||
    Boolean(signals.locationName) ||
    signals.relocationInterest ||
    signals.casualDatingInterest ||
    signals.companionInterest ||
    Object.values(signals.behavior).some((value) => (value ?? 0) !== 0)
  );
}

function candidatePoolForBrief(
  brief: { date?: unknown; candidates?: unknown },
  baseItems: CuratedBriefItem[],
): CuratedBriefItem[] {
  const stored = Array.isArray(brief.candidates) ? brief.candidates.filter(isCuratedBriefItem) : [];
  const candidateDate = brief.date instanceof Date ? brief.date : new Date();
  const combined = [...baseItems, ...stored, ...generalBriefCandidates(candidateDate)];
  const seen = new Set<string>();
  const pool: CuratedBriefItem[] = [];
  for (const item of combined) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    pool.push(item);
  }
  return pool;
}

function assemblePersonalizedItems(
  pool: CuratedBriefItem[],
  signals: BriefSignals,
  limit?: number,
): PersonalizedBriefItem[] {
  const entries = pool.map((item) => ({ item, topic: itemTopic(item) }));
  return rankItems(entries, signals, limit).map(({ item }, index) => ({
    ...item,
    reason: reasonForItem(itemTopic(item), signals) ?? undefined,
    isTopPick: index === 0,
  }));
}

function buildGoalCandidates(signals: BriefSignals): CuratedBriefItem[] {
  const items: CuratedBriefItem[] = [];
  if (signals.relocationInterest) {
    items.push({
      id: "goal:move-plan",
      title: signals.locationName
        ? `Keep planning your move around ${signals.locationName}`
        : "Keep planning your move",
      body: "Pick up where you left off and review the next steps for your relocation plan.",
      route: "/tours",
      topic: "TRAVEL",
    });
  }
  if (
    signals.casualDatingInterest ||
    signals.companionInterest ||
    (signals.behavior.DATING ?? 0) >= 1
  ) {
    items.push({
      id: "goal:dating-next",
      title: "Your dating picks are waiting",
      body: "A few new connections could be a good match for you today.",
      route: "/dating/discovery",
      topic: "DATING",
    });
  }
  if ((signals.behavior.PROPERTY ?? 0) >= 1) {
    items.push({
      id: "goal:property-search",
      title: "Continue your property search",
      body: "New listings and saved searches may be worth another look.",
      route: "/listings",
      topic: "PROPERTY",
    });
  }
  if ((signals.behavior.EVENTS ?? 0) >= 1) {
    items.push({
      id: "goal:events",
      title: "See what’s happening next",
      body: "Check upcoming events and webinars that match your interests.",
      route: "/events",
      topic: "EVENTS",
    });
  }
  if (signals.locationName) {
    items.push({
      id: `goal:nearby:${signals.locationName.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
      title: `Explore experiences near ${signals.locationName}`,
      body: `Find travel and community picks around ${signals.locationName}.`,
      route: "/tours",
      topic: "TRAVEL",
    });
  }
  return items;
}

function personalizedHeadline(profile: BriefProfile): string {
  const name = profile.userName;
  const { signals } = profile;
  if (name && signals.locationName)
    return `Good morning, ${name} — your brief for ${signals.locationName}`;
  if (name && signals.relocationInterest)
    return `Good morning, ${name} — your move plan, made for you`;
  if (name && (signals.casualDatingInterest || signals.companionInterest))
    return `Good morning, ${name} — your daily picks are ready`;
  if (name) return `Good morning, ${name} — your Daily Brief`;
  if (signals.locationName) return `Your Daily Brief for ${signals.locationName}`;
  return "Your Daily Brief";
}

function personalizedSummary(items: PersonalizedBriefItem[], profile: BriefProfile): string {
  if (items.length === 0) return EMPTY_BRIEF_BODY;
  const headline = personalizedHeadline(profile);
  const top = items[0];
  const lines = items.map((item, index) => {
    const prefix = index === 0 ? "Top pick: " : "";
    return item.reason ? `- ${prefix}${item.title} (${item.reason})` : `- ${prefix}${item.title}`;
  });
  const topLine = top?.reason
    ? `Today’s focus: ${top.title}. ${top.reason}.`
    : `Today’s focus: ${top?.title ?? "your top picks"}.`;
  return `${headline}\n${topLine}\n${lines.join("\n")}`;
}

type BriefAnnouncementSource = {
  id: string;
  date?: unknown;
  title: string;
  summary: string;
  sourceIds?: string[];
  items?: unknown;
  candidates?: unknown;
  updatedAt?: Date;
};

type UserBriefSnapshot = {
  id: string;
  userId: string;
  briefId: string;
  date: Date;
  title: string;
  summary: string;
  items: unknown;
  generatedAt: Date;
  seenAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

type DailyBriefRecord = NonNullable<Awaited<ReturnType<typeof prisma.dailyBrief.findFirst>>>;

async function buildAndSaveUserBrief(
  userId: string,
  brief: BriefAnnouncementSource,
  baseItems: CuratedBriefItem[],
  profileOverride?: BriefProfile,
): Promise<{ snapshot: UserBriefSnapshot; profile: BriefProfile }> {
  const basePool = candidatePoolForBrief(brief, baseItems);
  const profile =
    profileOverride ?? (await loadBriefProfile(userId, new Set(basePool.map(itemTopic))));
  const goalCandidates = buildGoalCandidates(profile.signals);
  const pool = candidatePoolForBrief(brief, [...baseItems, ...goalCandidates]);
  const limit = Math.max(baseItems.length, 3);
  const items = assemblePersonalizedItems(pool, profile.signals, limit);
  const summary = personalizedSummary(items, profile);
  const parsedDate = brief.date instanceof Date ? brief.date : new Date(String(brief.date ?? ""));
  const date = Number.isNaN(parsedDate.getTime()) ? new Date() : parsedDate;

  const snapshot = await prisma.userDailyBrief.upsert({
    where: { userId_briefId: { userId, briefId: brief.id } },
    update: {
      date,
      title: brief.title,
      summary,
      items,
      generatedAt: new Date(),
    },
    create: {
      userId,
      briefId: brief.id,
      date,
      title: brief.title,
      summary,
      items,
    },
  });
  return { snapshot: snapshot as UserBriefSnapshot, profile };
}

/**
 * Return one member's materialized copy of a brief, building it lazily when it
 * does not exist yet or the underlying brief changed since it was generated.
 */
export async function getOrCreateUserBrief(
  userId: string,
  brief: BriefAnnouncementSource,
  baseItemsOverride?: CuratedBriefItem[],
): Promise<UserBriefSnapshot> {
  const existing = await prisma.userDailyBrief.findUnique({
    where: { userId_briefId: { userId, briefId: brief.id } },
  });
  if (
    existing &&
    (!brief.updatedAt || existing.generatedAt.getTime() >= brief.updatedAt.getTime())
  ) {
    return existing as UserBriefSnapshot;
  }

  const baseItems =
    baseItemsOverride ?? curatedItemsFromBrief(brief.sourceIds ?? [], brief.summary, brief.items);
  const { snapshot } = await buildAndSaveUserBrief(userId, brief, baseItems);
  return snapshot;
}

/**
 * Materialize and return every published brief the member has not marked seen
 * since their account was created, newest first. This is the offline catch-up
 * path: it works regardless of how long the device was off or whether pushes
 * expired.
 */
export async function getPendingBrief(userId: string): Promise<{
  briefs: Array<{ brief: DailyBriefRecord; snapshot: UserBriefSnapshot }>;
  unseenCount: number;
  lastSeenAt: Date | null;
} | null> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { createdAt: true },
  });
  if (!user) return null;

  const accountDay = new Date(user.createdAt);
  accountDay.setUTCHours(0, 0, 0, 0);

  const published = await prisma.dailyBrief.findMany({
    where: { status: "PUBLISHED", date: { gte: accountDay } },
    orderBy: { date: "desc" },
  });

  const existing = await prisma.userDailyBrief.findMany({
    where: { userId, briefId: { in: published.map((brief) => brief.id) } },
  });
  const existingByBrief = new Map(
    existing.map((snapshot) => [snapshot.briefId, snapshot as UserBriefSnapshot]),
  );

  const stale = published.filter((brief) => {
    const snapshot = existingByBrief.get(brief.id);
    return (
      !snapshot || (brief.updatedAt && snapshot.generatedAt.getTime() < brief.updatedAt.getTime())
    );
  });
  const sharedProfile = stale.length
    ? await loadBriefProfile(userId, new Set<BriefTopic>(BRIEF_TOPICS))
    : undefined;

  const pending: Array<{ brief: DailyBriefRecord; snapshot: UserBriefSnapshot }> = [];
  for (const brief of published) {
    let snapshot = existingByBrief.get(brief.id);
    if (!snapshot || stale.includes(brief)) {
      const baseItems = curatedItemsFromBrief(brief.sourceIds, brief.summary, brief.items);
      snapshot = (await buildAndSaveUserBrief(userId, brief, baseItems, sharedProfile)).snapshot;
    }
    if (!snapshot.seenAt) {
      pending.push({ brief, snapshot });
    }
  }

  const lastSeen = await prisma.userDailyBrief.findFirst({
    where: { userId, seenAt: { not: null } },
    orderBy: { date: "desc" },
    select: { seenAt: true },
  });

  return {
    briefs: pending,
    unseenCount: pending.length,
    lastSeenAt: lastSeen?.seenAt ?? null,
  };
}

/** Idempotently mark one member's brief snapshot as seen. */
export async function markUserBriefSeen(
  userId: string,
  briefId: string,
): Promise<UserBriefSnapshot | null> {
  const brief = await prisma.dailyBrief.findUnique({ where: { id: briefId } });
  if (!brief) return null;
  const snapshot = await getOrCreateUserBrief(userId, brief);
  if (snapshot.seenAt) return snapshot;
  const updated = await prisma.userDailyBrief.update({
    where: { id: snapshot.id },
    data: { seenAt: new Date() },
  });
  return updated as UserBriefSnapshot;
}

/**
 * Build one member's Daily Brief push payload from their already-assembled
 * snapshot items: keep the top few, explain the leading picks, and defer to the
 * member's preferred delivery time.
 */
function buildPersonalizedPayload(
  announcement: { id: string; category: string; route: string | null },
  items: PersonalizedBriefItem[],
  profile: BriefProfile,
  timeZone: string,
): { payload: PushPayload; availableAt?: Date } {
  const { signals, maxPushItems, deliveryTime } = profile;
  const ranked = items.slice(0, Math.min(Math.max(maxPushItems, 1), 5));

  const lines = ranked.map((item, index) => {
    const reason = item.reason ?? reasonForItem(itemTopic(item), signals) ?? undefined;
    const prefix = index === 0 ? "Top pick: " : "";
    return reason ? `- ${prefix}${item.title} (${reason})` : `- ${prefix}${item.title}`;
  });
  const name = profile.userName;
  const greeting = name ? `Good morning, ${name}.` : "Good morning.";
  const body =
    lines.length > 0
      ? `${greeting}\nToday's picks for you:\n${lines.join("\n")}`
      : EMPTY_BRIEF_BODY;

  return {
    payload: buildAnnouncementPayload({
      id: announcement.id,
      title: name ? `${name}, your Daily Brief is ready` : "Your Daily Brief is ready",
      body,
      category: announcement.category,
      route: announcement.route,
      collapseKey: DAILY_BRIEF_COLLAPSE_KEY,
      ttlSeconds: DAILY_BRIEF_TTL_SECONDS,
    }),
    availableAt: deliveryDateFor(deliveryTime, timeZone),
  };
}

async function announceBrief(brief: BriefAnnouncementSource, items: CuratedBriefItem[] = []) {
  const ann = await prisma.announcement.create({
    data: {
      title: brief.title,
      body: brief.summary,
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

  const timeZone = await getBriefTimezone();

  await enqueueAnnouncement(ann.id, async (userId) => {
    try {
      const { snapshot, profile } = await buildAndSaveUserBrief(userId, brief, items);
      const snapshotItems = Array.isArray(snapshot.items)
        ? (snapshot.items as PersonalizedBriefItem[])
        : [];
      return buildPersonalizedPayload(ann, snapshotItems, profile, timeZone);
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
  const generated = await generateSummary(briefSources, !hasUserActivity, d, curatedItems);
  const title = generated.title;
  let summary = generated.summary;
  let items = generated.items;
  let pool = generated.pool;

  // Anonymized property-market aggregates (GELIS/legal turnaround and rental
  // price bands) are folded into every EOD brief when there is published data.
  // The item carries no owner, listing id, address or exact coordinates.
  try {
    const intelligenceFeed = await getIntelligenceFeed(d);
    const intelligenceItem = buildIntelligenceBriefItem(intelligenceFeed, d);
    if (intelligenceItem) {
      items = [...items, intelligenceItem];
      pool = [...pool, intelligenceItem];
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
      candidates: pool,
      status: "PUBLISHED",
      publishedAt: new Date(),
    },
    create: {
      date: dayStart,
      title,
      summary,
      sourceIds,
      items,
      candidates: pool,
      status: "PUBLISHED",
      publishedAt: new Date(),
    },
  });
  try {
    await announceBrief(brief, items);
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
    await announceBrief(brief, items);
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

export type PersonalizedBriefItem = CuratedBriefItem & { reason?: string; isTopPick?: boolean };

/**
 * Re-rank a brief's cards for one member and explain each pick. Used by the
 * read endpoints when a bearer token is present; anonymous readers keep the
 * shared order, so the public response is unchanged.
 */
export async function personalizeBriefItems(
  userId: string,
  items: CuratedBriefItem[],
): Promise<{
  items: PersonalizedBriefItem[];
  personalized: boolean;
  topPickId: string | null;
  headline: string;
}> {
  if (items.length === 0)
    return { items, personalized: false, topPickId: null, headline: "Your Daily Brief" };

  const profile = await loadBriefProfile(userId, new Set(items.map(itemTopic)));
  const pool = [...items, ...buildGoalCandidates(profile.signals)];
  const ranked = assemblePersonalizedItems(pool, profile.signals, Math.max(items.length, 3));
  return {
    items: ranked,
    personalized: hasPersonalizationSignals(profile.signals),
    topPickId: ranked[0]?.id ?? null,
    headline: personalizedHeadline(profile),
  };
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
    select: { items: true, candidates: true },
  });
  if (!brief) return null;

  const items = [
    ...(Array.isArray(brief.items) ? (brief.items as CuratedBriefItem[]) : []),
    ...(Array.isArray(brief.candidates) ? (brief.candidates as CuratedBriefItem[]) : []),
    ...generalBriefCandidates(new Date()),
  ];
  const item = items.find(
    (entry) => entry && typeof entry === "object" && (entry as { id?: unknown }).id === itemId,
  );
  if (!item) return null;

  const topic = item.topic && isBriefTopic(item.topic) ? item.topic : null;
  const row = await prisma.briefInteraction.upsert({
    where: { userId_briefId_itemId_action: { userId, briefId, itemId, action } },
    update: { createdAt: new Date(), topic },
    create: { userId, briefId, itemId, topic, action },
  });

  return { id: row.id, briefId, itemId, action, topic };
}

export type BriefPreferencesInput = {
  topics?: unknown;
  mutedTopics?: unknown;
  maxPushItems?: unknown;
  deliveryTime?: unknown;
};

function normalizeTopics(value: unknown): BriefTopic[] {
  if (!Array.isArray(value)) return [];
  const out: BriefTopic[] = [];
  for (const item of value) {
    if (isBriefTopic(item) && !out.includes(item)) out.push(item);
  }
  return out;
}

function normalizeDeliveryTime(value: unknown): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null || value === "") return null;
  if (typeof value !== "string") return undefined;
  const match = value.match(/^([01]\d|2[0-3]):([0-5]\d)$/);
  return match ? `${match[1]}:${match[2]}` : undefined;
}

export async function getBriefPreferences(userId: string) {
  const pref = await prisma.briefPreference.findUnique({ where: { userId } });
  return {
    topics: (pref?.topics ?? []).filter(isBriefTopic),
    mutedTopics: (pref?.mutedTopics ?? []).filter(isBriefTopic),
    maxPushItems: pref?.maxPushItems ?? 3,
    deliveryTime: pref?.deliveryTime ?? null,
    hasDeliveryTime: Boolean(pref?.deliveryTime),
  };
}

export async function updateBriefPreferences(userId: string, input: BriefPreferencesInput) {
  const topics = input.topics === undefined ? undefined : normalizeTopics(input.topics);
  const mutedTopics =
    input.mutedTopics === undefined ? undefined : normalizeTopics(input.mutedTopics);

  let maxPushItems: number | undefined;
  if (input.maxPushItems !== undefined) {
    const n = Number(input.maxPushItems);
    if (!Number.isFinite(n) || n < 1 || n > 5)
      throw new Error("maxPushItems must be between 1 and 5");
    maxPushItems = Math.round(n);
  }

  const deliveryTime = normalizeDeliveryTime(input.deliveryTime);
  if (input.deliveryTime !== undefined && deliveryTime === undefined) {
    throw new Error("deliveryTime must be HH:mm or null");
  }

  const data = {
    ...(topics !== undefined ? { topics } : {}),
    ...(mutedTopics !== undefined ? { mutedTopics } : {}),
    ...(maxPushItems !== undefined ? { maxPushItems } : {}),
    ...(deliveryTime !== undefined ? { deliveryTime } : {}),
  };

  const pref = await prisma.briefPreference.upsert({
    where: { userId },
    update: data,
    create: {
      userId,
      topics: topics ?? [],
      mutedTopics: mutedTopics ?? [],
      maxPushItems: maxPushItems ?? 3,
      deliveryTime: deliveryTime ?? null,
    },
  });

  return {
    topics: (pref.topics ?? []).filter(isBriefTopic),
    mutedTopics: (pref.mutedTopics ?? []).filter(isBriefTopic),
    maxPushItems: pref.maxPushItems,
    deliveryTime: pref.deliveryTime ?? null,
    hasDeliveryTime: Boolean(pref.deliveryTime),
  };
}

export async function getBriefStreak(
  userId: string,
): Promise<{ streakDays: number; lastSeenDate: string | null }> {
  const seen = await prisma.userDailyBrief.findMany({
    where: { userId, seenAt: { not: null } },
    orderBy: { date: "desc" },
    select: { date: true },
    take: 60,
  });
  if (seen.length === 0) return { streakDays: 0, lastSeenDate: null };

  const dates = Array.from(new Set(seen.map((row) => row.date.toISOString().slice(0, 10)))).sort(
    (a, b) => (a > b ? -1 : 1),
  );
  const lastSeenDate = dates[0] ?? null;

  // Streak counts consecutive calendar days ending at the most recent seen day.
  let streakDays = 0;
  let cursor = lastSeenDate ? new Date(`${lastSeenDate}T00:00:00.000Z`) : null;
  for (const dateStr of dates) {
    if (!cursor) break;
    const expected = cursor.toISOString().slice(0, 10);
    if (dateStr !== expected) break;
    streakDays += 1;
    cursor = new Date(cursor.getTime() - DAY_MS);
  }
  return { streakDays, lastSeenDate };
}

export async function getBriefState(userId: string) {
  const [preferences, streak, savedCount, lastSeen, interactionCount] = await Promise.all([
    getBriefPreferences(userId),
    getBriefStreak(userId),
    prisma.briefInteraction.count({ where: { userId, action: "SAVE" } }),
    prisma.userDailyBrief.findFirst({
      where: { userId, seenAt: { not: null } },
      orderBy: { date: "desc" },
      select: { seenAt: true, date: true },
    }),
    prisma.briefInteraction.count({ where: { userId } }),
  ]);

  const needsPersonalizationSetup =
    preferences.topics.length === 0 &&
    preferences.mutedTopics.length === 0 &&
    !preferences.hasDeliveryTime &&
    interactionCount === 0;

  return {
    preferences,
    streakDays: streak.streakDays,
    lastSeenDate: streak.lastSeenDate,
    lastSeenAt: lastSeen?.seenAt ?? null,
    savedCount,
    needsPersonalizationSetup,
  };
}

export async function listSavedBriefItems(userId: string, limit = 20) {
  const saves = await prisma.briefInteraction.findMany({
    where: { userId, action: "SAVE" },
    orderBy: { createdAt: "desc" },
    take: Math.min(Math.max(limit, 1), 100),
    include: {
      brief: { select: { id: true, date: true, title: true, items: true, candidates: true } },
    },
  });

  const items = saves.map((row) => {
    const briefItems = [
      ...(Array.isArray(row.brief.items) ? (row.brief.items as CuratedBriefItem[]) : []),
      ...(Array.isArray(row.brief.candidates) ? (row.brief.candidates as CuratedBriefItem[]) : []),
    ];
    const match = briefItems.find((entry) => (entry as any)?.id === row.itemId) as any;
    return {
      interactionId: row.id,
      briefId: row.briefId,
      briefDate: row.brief.date.toISOString().slice(0, 10),
      briefTitle: row.brief.title,
      itemId: row.itemId,
      topic: row.topic,
      savedAt: row.createdAt,
      item: match
        ? {
            id: match.id,
            title: match.title,
            body: match.body,
            route: match.route,
            imageUrl: match.imageUrl ?? null,
            topic: match.topic ?? row.topic ?? null,
          }
        : null,
    };
  });

  return { items, total: items.length };
}
