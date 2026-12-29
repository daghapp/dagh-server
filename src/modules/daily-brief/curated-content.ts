import { prisma } from "../../config/index.js";
import { isBriefTopic, type BriefTopic } from "./brief-topics.js";

const DAY_MS = 24 * 60 * 60 * 1000;
const WEEK_MS = 7 * DAY_MS;
const LOCATION_FRESHNESS_MS = 30 * DAY_MS;

export type CuratedBriefItem = {
  id: string;
  title: string;
  body: string;
  route: string;
  imageUrl?: string;
  /** Which brief topic this card belongs to. Used for per-user re-ranking. */
  topic?: BriefTopic;
};

/**
 * Weekday rhythm for the brief. Each day has its own angle and a set of site
 * categories to draw the "destination of the day" from, so the no-activity
 * brief feels different Monday through Sunday instead of repeating one set of
 * evergreen cards.
 */
export type BriefTheme = {
  key: string;
  label: string;
  angle: string;
  categories: string[];
};

const WEEKDAY_THEMES: Record<number, BriefTheme> = {
  0: {
    key: "reset-sunday",
    label: "Reset Sunday",
    angle: "ease into the week with somewhere calm",
    categories: ["HERITAGE", "CULTURAL", "RELIGIOUS"],
  },
  1: {
    key: "discover-monday",
    label: "Discover Monday",
    angle: "kick off the week with somewhere new",
    categories: ["NATURE", "SCENIC", "WILDLIFE"],
  },
  2: {
    key: "travel-tuesday",
    label: "Travel Tuesday",
    angle: "get moving with a trip worth the journey",
    categories: ["SCENIC", "ADVENTURE", "NATURE"],
  },
  3: {
    key: "community-wednesday",
    label: "Community Wednesday",
    angle: "connect with the people around you",
    categories: ["CULTURAL", "URBAN"],
  },
  4: {
    key: "throwback-thursday",
    label: "Throwback Thursday",
    angle: "go back in time at a heritage site",
    categories: ["HISTORICAL", "HERITAGE"],
  },
  5: {
    key: "weekend-friday",
    label: "Weekend Friday",
    angle: "plan your weekend escape",
    categories: ["BEACH", "ADVENTURE", "SCENIC"],
  },
  6: {
    key: "spotlight-saturday",
    label: "Spotlight Saturday",
    angle: "make the most of your Saturday",
    categories: ["CULTURAL", "BEACH", "URBAN"],
  },
};

export function themeForDay(now: Date): BriefTheme {
  return WEEKDAY_THEMES[now.getUTCDay()] ?? WEEKDAY_THEMES[1];
}

function dayNumber(now: Date): number {
  return Math.floor(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) / DAY_MS);
}

function positiveMod(value: number, mod: number): number {
  if (mod <= 0) return 0;
  return ((value % mod) + mod) % mod;
}

function truncate(value: string | null | undefined, max: number): string {
  const text = (value ?? "").replace(/\s+/g, " ").trim();
  if (text.length <= max) return text;
  return `${text.slice(0, max - 1).trimEnd()}…`;
}

type SiteRow = {
  id: string;
  name: string;
  region: string;
  description: string;
  imageUrl: string | null;
  category: string;
};

async function pickDestination(now: Date, theme: BriefTheme): Promise<SiteRow | null> {
  const sites = (await prisma.tourSite.findMany({
    select: {
      id: true,
      name: true,
      region: true,
      description: true,
      imageUrl: true,
      category: true,
    },
    orderBy: { name: "asc" },
  })) as SiteRow[];

  if (sites.length === 0) return null;

  const themed = sites.filter((site) => theme.categories.includes(site.category));
  // Only prefer the themed pool when it has enough options to keep rotating.
  const pool = themed.length >= 3 ? themed : sites;
  return pool[positiveMod(dayNumber(now), pool.length)];
}

async function countNearbyMembers(now: Date): Promise<number> {
  return prisma.user.count({
    where: {
      createdAt: { gte: new Date(now.getTime() - WEEK_MS) },
      accountStatus: "ACTIVE",
      isDeleted: false,
      discoveryPreference: {
        is: {
          locationName: { contains: "Accra", mode: "insensitive" },
          locationUpdatedAt: { gte: new Date(now.getTime() - LOCATION_FRESHNESS_MS) },
        },
      },
    },
  });
}

function memberPulse(count: number): CuratedBriefItem {
  return {
    id: "members:accra",
    title:
      count > 0
        ? `${count} new diaspora members joined near Accra this week — say hello or spark a casual date.`
        : "New diaspora members are joining near Accra — say hello or spark a casual date.",
    body: "Say hello or spark a casual date.",
    route: "/dating/discovery",
    topic: "DATING",
  };
}

const SITE_CATEGORY_TOPIC: Record<string, BriefTopic> = {
  BEACH: "TRAVEL",
  NATURE: "TRAVEL",
  SCENIC: "TRAVEL",
  ADVENTURE: "TRAVEL",
  WILDLIFE: "TRAVEL",
  HISTORICAL: "TRAVEL",
  HERITAGE: "TRAVEL",
  CULTURAL: "COMMUNITY",
  URBAN: "COMMUNITY",
  RELIGIOUS: "COMMUNITY",
};

async function pickSpotlight(now: Date): Promise<CuratedBriefItem | null> {
  const webinar = await prisma.webinar.findFirst({
    where: { status: { in: ["SCHEDULED", "LIVE"] }, startTime: { gte: now } },
    orderBy: { startTime: "asc" },
    select: { id: true, title: true, description: true },
  });
  if (webinar) {
    return {
      id: `spotlight:webinar:${webinar.id}`,
      title: `Upcoming webinar: ${webinar.title}`,
      body: truncate(webinar.description, 160) || "Reserve your spot for this week's live session.",
      route: `/webinars/${webinar.id}`,
      topic: "EVENTS",
    };
  }

  const videos = await prisma.communityVideo.findMany({
    where: { isPublished: true },
    orderBy: { publishedAt: "desc" },
    take: 10,
    select: { id: true, title: true, description: true, thumbnailUrl: true },
  });
  if (videos.length > 0) {
    const video = videos[positiveMod(dayNumber(now), videos.length)];
    return {
      id: `spotlight:video:${video.id}`,
      title: `Watch: ${video.title}`,
      body: truncate(video.description, 160),
      route: `/community/videos/${video.id}`,
      topic: "COMMUNITY",
      ...(video.thumbnailUrl ? { imageUrl: video.thumbnailUrl } : {}),
    };
  }

  const listings = await prisma.propertyListing.findMany({
    where: { status: "VERIFIED" },
    orderBy: { updatedAt: "desc" },
    take: 10,
    select: { id: true, title: true, description: true, region: true, type: true },
  });
  if (listings.length > 0) {
    const listing = listings[positiveMod(dayNumber(now), listings.length)];
    const typeLabel =
      listing.type === "RENT" ? "rental" : listing.type === "LEASE" ? "lease" : "property";
    return {
      id: `spotlight:listing:${listing.id}`,
      title: `New ${typeLabel} in ${listing.region}: ${listing.title}`,
      body: truncate(listing.description, 160),
      route: `/listings/${listing.id}`,
      topic: "PROPERTY",
    };
  }

  return null;
}

const TRAVEL_TIPS: Array<Omit<CuratedBriefItem, "id"> & { id: string }> = [
  {
    id: "tip:acc-driver",
    title: "Arriving at Kotoka (ACC) this week? Here's how to book a vetted driver safely.",
    body: "Compare verified transport options before you travel.",
    route: "/itinerary",
    topic: "TRAVEL",
  },
  {
    id: "tip:packing",
    title: "Packing for Ghana this week? Build a smarter itinerary with vetted stops.",
    body: "Open the itinerary planner to map your route.",
    route: "/itinerary",
    topic: "TRAVEL",
  },
  {
    id: "tip:diaspora",
    title: "New to the diaspora? Meet members near you and settle in faster.",
    body: "Browse members near you and say hello.",
    route: "/dating/discovery",
    topic: "DATING",
  },
];

export function travelTip(now: Date): CuratedBriefItem {
  return TRAVEL_TIPS[positiveMod(dayNumber(now), TRAVEL_TIPS.length)];
}

/**
 * Evergreen fillers used only when a member's brief needs more eligible cards
 * than the shared brief provides (for example after muting the shared topics).
 * They are appended after the shared items, so a member with no signals still
 * sees the shared order first.
 */
export function generalBriefCandidates(now: Date): CuratedBriefItem[] {
  return [
    travelTip(now),
    {
      id: "general:events",
      title: "See upcoming community events and live webinars",
      body: "Browse what's happening next and reserve a spot.",
      route: "/events",
      topic: "EVENTS",
    },
    {
      id: "general:property",
      title: "Browse verified homes and land listed by the diaspora",
      body: "Compare verified listings before you move.",
      route: "/listings",
      topic: "PROPERTY",
    },
    {
      id: "general:community",
      title: "Catch up with the community feed",
      body: "Read posts, watch videos and join discussions.",
      route: "/community",
      topic: "COMMUNITY",
    },
  ];
}

const SYNTHETIC_PREFIXES = [
  "tour:",
  "members:",
  "spotlight:",
  "tip:",
  "theme:",
  "evergreen:",
  "intelligence:",
];

export function isSyntheticSourceId(id: string): boolean {
  return SYNTHETIC_PREFIXES.some((prefix) => id.startsWith(prefix));
}

export function isCuratedBriefItem(value: unknown): value is CuratedBriefItem {
  if (!value || typeof value !== "object") return false;
  const item = value as Record<string, unknown>;
  return (
    typeof item.id === "string" &&
    typeof item.title === "string" &&
    typeof item.body === "string" &&
    typeof item.route === "string" &&
    (typeof item.imageUrl === "undefined" || typeof item.imageUrl === "string") &&
    (typeof item.topic === "undefined" || isBriefTopic(item.topic))
  );
}

/**
 * Build the rotating, data-driven brief used when nobody posted in the last 24
 * hours. The "destination of the day" rotates through the tour-site catalogue,
 * the spotlight rotates through live webinars / recent videos / verified
 * listings, and the member pulse reflects real nearby joins — so the copy is
 * different every day rather than three fixed evergreen cards.
 */
export async function buildCuratedBriefItems(
  now: Date,
  theme: BriefTheme = themeForDay(now),
): Promise<CuratedBriefItem[]> {
  const [destination, nearbyNewMembers, spotlight] = await Promise.all([
    pickDestination(now, theme),
    countNearbyMembers(now),
    pickSpotlight(now),
  ]);

  const items: CuratedBriefItem[] = [];

  if (destination) {
    items.push({
      id: `tour:${destination.id}`,
      title: `${destination.name}, ${destination.region} — ${theme.label} pick`,
      body: truncate(destination.description, 160),
      route: "/itinerary",
      topic: SITE_CATEGORY_TOPIC[destination.category] ?? "TRAVEL",
      ...(destination.imageUrl ? { imageUrl: destination.imageUrl } : {}),
    });
  }

  if (spotlight) items.push(spotlight);
  items.push(memberPulse(nearbyNewMembers));

  // Always give people a third actionable idea, even on sparse catalogues.
  if (items.length < 3) items.push(travelTip(now));

  return items;
}

function legacyFallback(): CuratedBriefItem[] {
  return [
    {
      id: "evergreen:heritage-weekend",
      title: "3 hidden heritage spots in Nkonya Tepo, Cape Coast & Volta worth a weekend trip",
      body: "Open the directory/itinerary tab to plan a weekend route.",
      route: "/itinerary",
      topic: "TRAVEL",
    },
    {
      id: "evergreen:acc-driver",
      title: "Arriving at Kotoka (ACC)? Here's how to book a vetted driver safely.",
      body: "Compare verified transport options before you travel.",
      route: "/itinerary",
      topic: "TRAVEL",
    },
    {
      id: "evergreen:diaspora-nearby",
      title: "New diaspora members joined near Accra this week — say hello or spark a casual date.",
      body: "Say hello or spark a casual date.",
      route: "/dating/discovery",
      topic: "DATING",
    },
  ];
}

/**
 * Resolve the structured cards for a stored brief. Activity briefs carry their
 * own ranked items; synthetic briefs carry the rotating curated items. Legacy
 * rows with no stored items still render a sensible static fallback.
 */
export function curatedItemsFromBrief(
  sourceIds: string[],
  summary: string,
  stored?: unknown,
): CuratedBriefItem[] {
  const validStored =
    Array.isArray(stored) && stored.length > 0 && stored.every(isCuratedBriefItem) ? stored : null;

  const syntheticOnly = sourceIds.length === 0 || sourceIds.every((id) => isSyntheticSourceId(id));

  if (!syntheticOnly) {
    return validStored ?? [];
  }

  if (validStored) {
    if (sourceIds.length === 0) return validStored;
    return validStored.filter((item) => sourceIds.includes(item.id));
  }

  // Legacy no-activity brief: nothing stored to render from, so keep showing the
  // original three evergreen cards rather than an empty brief.
  void summary;
  return legacyFallback();
}
