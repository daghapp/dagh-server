import { prisma } from "../../config/index.js";

const DAY_MS = 24 * 60 * 60 * 1000;
const WEEK_MS = 7 * DAY_MS;
const LOCATION_FRESHNESS_MS = 30 * DAY_MS;

export type CuratedBriefItem = {
  id: string;
  title: string;
  body: string;
  route: string;
};

function weekendLabel(now: Date) {
  return now.getUTCDay() === 0 ? "next weekend" : "this weekend";
}

function arrivalWeekLabel(now: Date) {
  return now.getUTCDay() === 0 ? "next week" : "this week";
}

function curatedBase(now: Date): Record<string, { title: string; body: string; route: string }> {
  return {
    "evergreen:heritage-weekend": {
      title: `3 hidden heritage spots in Nkonya Tepo, Cape Coast & Volta worth visiting ${weekendLabel(now)}`,
      body: "Open the directory/itinerary tab to plan a weekend route.",
      route: "/itinerary",
    },
    "evergreen:acc-driver": {
      title: `Arriving at Kotoka (ACC) ${arrivalWeekLabel(now)}? Here’s how to book a vetted driver safely.`,
      body: "Compare verified transport options before you travel.",
      route: "/itinerary",
    },
    "evergreen:diaspora-nearby": {
      title: "New diaspora members joined near Accra this week—say hello or spark a casual date.",
      body: "Say hello or spark a casual date.",
      route: "/dating/discovery",
    },
  };
}

function isCuratedItem(value: unknown): value is CuratedBriefItem {
  if (!value || typeof value !== "object") return false;
  const item = value as Record<string, unknown>;
  return (
    typeof item.id === "string" &&
    typeof item.title === "string" &&
    typeof item.body === "string" &&
    typeof item.route === "string"
  );
}

export async function buildCuratedBriefItems(now: Date): Promise<CuratedBriefItem[]> {
  const nearbyNewMembers = await prisma.user.count({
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
  const base = curatedBase(now);
  const memberTitle =
    nearbyNewMembers > 0
      ? `${nearbyNewMembers} new diaspora members joined near Accra this week—say hello or spark a casual date.`
      : base["evergreen:diaspora-nearby"].title;

  return Object.entries(base).map(([id, item]) => ({
    id,
    title: id === "evergreen:diaspora-nearby" ? memberTitle : item.title,
    body: item.body,
    route: item.route,
  }));
}

export function curatedItemsFromBrief(
  sourceIds: string[],
  summary: string,
  stored?: unknown,
): CuratedBriefItem[] {
  const base = curatedBase(new Date());
  const isEvergreenOnly =
    sourceIds.length === 0 || sourceIds.every((id) => id.startsWith("evergreen:"));

  if (!isEvergreenOnly) {
    return Array.isArray(stored) && stored.every(isCuratedItem) ? stored : [];
  }

  const ids = sourceIds.length > 0 ? sourceIds : Object.keys(base);

  if (Array.isArray(stored) && stored.length > 0 && stored.every(isCuratedItem)) {
    return stored.filter((item) => ids.includes(item.id));
  }

  const headlines = summary
    .split("\n")
    .filter((line) => line.startsWith("- "))
    .map((line) => line.slice(2).trim());

  return ids.flatMap((id, index) => {
    const item = base[id];
    if (!item) return [];
    return [{ id, title: headlines[index] ?? item.title, body: item.body, route: item.route }];
  });
}
