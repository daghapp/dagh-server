import { haversineDistance, type Coordinate, type CoordinateDistanceFn } from "./haversine.js";

export type { CoordinateDistanceFn } from "./haversine.js";

/**
 * Road-distance layer.
 *
 * The planner is synchronous and pure, so it takes a plain distance function.
 * When road data is available we hand it a lookup backed by a Google Distance
 * Matrix fetch (cached in-process); otherwise it gets straight-line haversine.
 * Every consumer falls back to haversine for legs the road service could not
 * resolve, so planning never fails because of a network problem.
 */

export interface RouteMetrics {
  /** Road distance in km when known, otherwise straight-line. */
  distanceKm: CoordinateDistanceFn;
  /** Road drive time in minutes, or null when only straight-line is known. */
  durationMin: (a: Coordinate, b: Coordinate) => number | null;
  /** True when at least one leg came from a road matrix. */
  source: "road" | "straight_line";
}

interface CachedLeg {
  distanceKm: number;
  durationMin: number | null;
}

const coordinateKey = (c: Coordinate) => `${c.latitude.toFixed(5)},${c.longitude.toFixed(5)}`;
const legKey = (a: Coordinate, b: Coordinate) => `${coordinateKey(a)}|${coordinateKey(b)}`;

/** Process-wide leg cache: the same site pairs recur across requests. */
const legCache = new Map<string, CachedLeg>();

export function clearRoadDistanceCache(): void {
  legCache.clear();
}

export function straightLineMetrics(): RouteMetrics {
  return {
    distanceKm: haversineDistance,
    durationMin: () => null,
    source: "straight_line",
  };
}

function cachedLeg(a: Coordinate, b: Coordinate): CachedLeg | undefined {
  return legCache.get(legKey(a, b)) ?? legCache.get(legKey(b, a));
}

function uniquePoints(points: Coordinate[]): Coordinate[] {
  const seen = new Set<string>();
  const out: Coordinate[] = [];
  for (const p of points) {
    const key = coordinateKey(p);
    if (!seen.has(key)) {
      seen.add(key);
      out.push(p);
    }
  }
  return out;
}

function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

export interface RoadMatrixOptions {
  apiKey: string;
  /** Injectable for tests; defaults to global fetch. */
  fetchImpl?: typeof fetch;
  /** Above this many distinct points we skip the road lookup entirely. */
  maxSites?: number;
  /** Google allows at most 25 origins x 25 destinations per request. */
  chunkSize?: number;
  timeoutMs?: number;
}

interface DistanceMatrixElement {
  status?: string;
  distance?: { value?: number };
  duration?: { value?: number };
}

interface DistanceMatrixRow {
  elements?: DistanceMatrixElement[];
}

interface DistanceMatrixResponse {
  status?: string;
  rows?: DistanceMatrixRow[];
}

async function fetchChunk(
  origins: Coordinate[],
  destinations: Coordinate[],
  opts: RoadMatrixOptions,
): Promise<boolean> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const format = (points: Coordinate[]) =>
    points.map((p) => `${p.latitude},${p.longitude}`).join("|");

  const url =
    "https://maps.googleapis.com/maps/api/distancematrix/json" +
    `?origins=${encodeURIComponent(format(origins))}` +
    `&destinations=${encodeURIComponent(format(destinations))}` +
    `&mode=driving&units=metric&key=${encodeURIComponent(opts.apiKey)}`;

  const response = await fetchImpl(url, {
    signal: AbortSignal.timeout(opts.timeoutMs ?? 6000),
  });
  if (!response.ok) return false;

  const body = (await response.json()) as DistanceMatrixResponse;
  if (body.status !== "OK" || !body.rows) return false;

  let found = false;
  origins.forEach((origin, i) => {
    const row = body.rows?.[i];
    destinations.forEach((destination, j) => {
      const element = row?.elements?.[j];
      if (element?.status !== "OK" || element.distance?.value == null) return;
      legCache.set(legKey(origin, destination), {
        distanceKm: element.distance.value / 1000,
        durationMin:
          element.duration?.value != null ? Math.round(element.duration.value / 60) : null,
      });
      found = true;
    });
  });
  return found;
}

/**
 * Fetch a road matrix for `points` and return a metrics lookup. Never throws:
 * failed chunks simply leave those legs on the haversine fallback.
 */
export async function buildRoadMetrics(
  points: Coordinate[],
  opts: RoadMatrixOptions,
): Promise<RouteMetrics> {
  const unique = uniquePoints(points);
  const maxSites = opts.maxSites ?? 25;
  if (unique.length < 2 || unique.length > maxSites) return straightLineMetrics();

  const size = Math.min(opts.chunkSize ?? 25, 25);
  const originChunks = chunk(unique, size);
  const destinationChunks = chunk(unique, size);

  let roadLegs = 0;
  for (const origins of originChunks) {
    for (const destinations of destinationChunks) {
      // Skip a chunk that is already fully cached.
      const fullyCached = origins.every((o) => destinations.every((d) => cachedLeg(o, d)));
      if (fullyCached) {
        roadLegs += origins.length * destinations.length;
        continue;
      }
      try {
        if (await fetchChunk(origins, destinations, opts)) roadLegs += 1;
      } catch (error) {
        console.error("[road-distance] distance matrix chunk failed:", error);
      }
    }
  }

  return {
    distanceKm: (a, b) => {
      if (a.latitude === b.latitude && a.longitude === b.longitude) return 0;
      return cachedLeg(a, b)?.distanceKm ?? haversineDistance(a, b);
    },
    durationMin: (a, b) => cachedLeg(a, b)?.durationMin ?? null,
    source: roadLegs > 0 ? "road" : "straight_line",
  };
}
