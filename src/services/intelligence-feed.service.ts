import { prisma } from "../config/index.js";

/**
 * Anonymized property-market intelligence for the EOD AI news brief.
 *
 * Every figure is an aggregate (turnaround time and rental price bands) built
 * from published listings. No owner identity, listing id, address or exact
 * coordinates ever leave this module, so the feed can be embedded in the
 * public daily brief safely.
 */

export interface RentalPriceAggregate {
  region: string;
  type: "RENT" | "LEASE";
  currency: string;
  sampleSize: number;
  averagePriceGhs: number;
  medianPriceGhs: number;
  minPriceGhs: number;
  maxPriceGhs: number;
}

export interface LegalTurnaroundAggregate {
  sampleSize: number;
  /** Median days from listing creation to publication on the Main App. */
  medianDays: number | null;
  averageDays: number | null;
  /** Slowest decile (90th percentile) in days. */
  p90Days: number | null;
}

export interface IntelligenceFeed {
  generatedAt: string;
  anonymized: true;
  publishedListings: number;
  regionsCovered: number;
  legalTurnaround: LegalTurnaroundAggregate;
  rentalPrices: RentalPriceAggregate[];
}

type FeedListingRow = {
  [key: string]: unknown;
  type?: string | null;
  region?: string | null;
  currency?: string | null;
  priceGhs?: unknown;
  status?: string | null;
  publishedToMainApp?: boolean | null;
  createdAt?: Date | string | null;
  publishedAt?: Date | string | null;
  verificationUpdatedAt?: Date | string | null;
};

function toNumber(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  if (value && typeof value === "object" && "toNumber" in value) {
    try {
      const parsed = Number((value as { toNumber: () => number }).toNumber());
      return Number.isFinite(parsed) ? parsed : null;
    } catch {
      return null;
    }
  }
  return null;
}

function toDate(value: unknown): Date | null {
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? value : null;
  if (typeof value === "string" && value.trim()) {
    const parsed = new Date(value);
    return Number.isFinite(parsed.getTime()) ? parsed : null;
  }
  return null;
}

function round(value: number, places = 2): number {
  const factor = 10 ** places;
  return Math.round(value * factor) / factor;
}

function percentile(sorted: number[], p: number): number | null {
  if (sorted.length === 0) return null;
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[index] ?? null;
}

function median(sorted: number[]): number | null {
  if (sorted.length === 0) return null;
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid] ?? null;
  return ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
}

function isPublishedRow(row: FeedListingRow): boolean {
  return (
    row.publishedToMainApp === true ||
    (row as Record<string, unknown>).published_to_main_app === true
  );
}

/** Pure aggregation so it can be unit-tested without a database. */
export function buildIntelligenceFeed(
  rows: FeedListingRow[],
  now: Date = new Date(),
): IntelligenceFeed {
  const published = rows.filter((row) => row && isPublishedRow(row));

  const turnaroundDays: number[] = [];
  const rentalBuckets = new Map<
    string,
    { region: string; type: "RENT" | "LEASE"; currency: string; prices: number[] }
  >();
  const regions = new Set<string>();

  for (const row of published) {
    const raw = row as Record<string, unknown>;
    const region = String(row.region ?? raw.region_name ?? "").trim();
    if (region) regions.add(region);

    const created = toDate(row.createdAt ?? raw.created_at);
    const finished =
      toDate(row.publishedAt ?? raw.published_at) ??
      toDate(row.verificationUpdatedAt ?? raw.verification_updated_at) ??
      null;
    if (created && finished && finished.getTime() >= created.getTime()) {
      turnaroundDays.push((finished.getTime() - created.getTime()) / (24 * 60 * 60 * 1000));
    }

    const type = String(row.type ?? "").toUpperCase();
    if ((type === "RENT" || type === "LEASE") && region) {
      const price = toNumber(row.priceGhs ?? raw.price_ghs);
      if (price !== null && price >= 0) {
        const currency = (row.currency ?? "GHS").toUpperCase();
        const key = `${region.toLowerCase()}::${type}::${currency}`;
        const bucket = rentalBuckets.get(key) ?? {
          region,
          type,
          currency,
          prices: [],
        };
        bucket.prices.push(price);
        rentalBuckets.set(key, bucket);
      }
    }
  }

  turnaroundDays.sort((a, b) => a - b);
  const turnaroundAvg =
    turnaroundDays.length > 0
      ? turnaroundDays.reduce((sum, value) => sum + value, 0) / turnaroundDays.length
      : null;

  const rentalPrices: RentalPriceAggregate[] = [...rentalBuckets.values()]
    .map((bucket) => {
      const prices = [...bucket.prices].sort((a, b) => a - b);
      const sum = prices.reduce((acc, value) => acc + value, 0);
      return {
        region: bucket.region,
        type: bucket.type,
        currency: bucket.currency,
        sampleSize: prices.length,
        averagePriceGhs: round(sum / prices.length),
        medianPriceGhs: round(median(prices) ?? 0),
        minPriceGhs: round(prices[0] ?? 0),
        maxPriceGhs: round(prices[prices.length - 1] ?? 0),
      };
    })
    .sort((a, b) => a.region.localeCompare(b.region) || a.type.localeCompare(b.type));

  return {
    generatedAt: now.toISOString(),
    anonymized: true,
    publishedListings: published.length,
    regionsCovered: regions.size,
    legalTurnaround: {
      sampleSize: turnaroundDays.length,
      medianDays:
        median(turnaroundDays) !== null ? round(median(turnaroundDays) as number, 1) : null,
      averageDays: turnaroundAvg !== null ? round(turnaroundAvg, 1) : null,
      p90Days:
        percentile(turnaroundDays, 90) !== null
          ? round(percentile(turnaroundDays, 90) as number, 1)
          : null,
    },
    rentalPrices,
  };
}

export async function getIntelligenceFeed(now: Date = new Date()): Promise<IntelligenceFeed> {
  try {
    if (!prisma.propertyListing?.findMany) {
      return buildIntelligenceFeed([], now);
    }
    const rows = (await prisma.propertyListing.findMany({
      where: { publishedToMainApp: true },
      select: {
        type: true,
        region: true,
        currency: true,
        priceGhs: true,
        status: true,
        publishedToMainApp: true,
        createdAt: true,
        publishedAt: true,
        verificationUpdatedAt: true,
      },
      orderBy: { publishedAt: "desc" },
      take: 5000,
    })) as FeedListingRow[];
    return buildIntelligenceFeed(Array.isArray(rows) ? rows : [], now);
  } catch {
    return buildIntelligenceFeed([], now);
  }
}

export interface IntelligenceBriefItem {
  id: string;
  title: string;
  body: string;
  route: string;
  topic: "PROPERTY";
}

/**
 * Turn the aggregate into a daily-brief card. Returns null when there is no
 * published activity yet so the brief never emits an empty market card.
 */
export function buildIntelligenceBriefItem(
  feed: IntelligenceFeed,
  now: Date = new Date(),
): IntelligenceBriefItem | null {
  if (feed.publishedListings === 0) return null;

  const parts: string[] = [];
  const turnaround = feed.legalTurnaround;
  if (turnaround.sampleSize > 0 && turnaround.medianDays !== null) {
    parts.push(
      `Median GELIS/legal turnaround ${turnaround.medianDays} day${turnaround.medianDays === 1 ? "" : "s"} across ${turnaround.sampleSize} publication${turnaround.sampleSize === 1 ? "" : "s"}.`,
    );
  }
  if (feed.rentalPrices.length > 0) {
    const top = feed.rentalPrices[0];
    parts.push(
      `${top.region} ${top.type.toLowerCase()} median GH₵${top.medianPriceGhs.toLocaleString("en-GH")} (${top.sampleSize} listing${top.sampleSize === 1 ? "" : "s"}).`,
    );
  }
  if (parts.length === 0) {
    parts.push(
      `${feed.publishedListings} verified propert${feed.publishedListings === 1 ? "y" : "ies"} published across ${feed.regionsCovered} region${feed.regionsCovered === 1 ? "" : "s"}.`,
    );
  }

  return {
    id: `intelligence:property:${now.toISOString().slice(0, 10)}`,
    title: "Property market pulse: verified listings and rental bands",
    body: parts.join(" "),
    route: "/intelligence/feed",
    topic: "PROPERTY",
  };
}
