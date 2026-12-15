import { beforeEach, describe, expect, it } from "vitest";
import { SiteCategory } from "../generated/prisma/client.js";
import { haversineDistance, type Coordinate } from "../src/helpers/haversine.js";
import { buildRoadMetrics, clearRoadDistanceCache } from "../src/helpers/road-distance.js";
import type { RoutableSite } from "../src/helpers/itinerary-routing.js";
import { planItinerary } from "../src/modules/itinerary/itinerary.service.js";

const A: Coordinate = { latitude: 5.1, longitude: -1.2 };
const B: Coordinate = { latitude: 5.2, longitude: -1.3 };
const C: Coordinate = { latitude: 5.3, longitude: -1.4 };

/**
 * Fake Google Distance Matrix: every element is "OK" with a distance/duration
 * derived from its (origin index + destination index), so assertions can check
 * exactly which matrix cell was read.
 */
function fakeFetch(calls: string[]): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    const url = String(input);
    calls.push(url);
    const parsed = new URL(url);
    const origins = (parsed.searchParams.get("origins") ?? "").split("|").filter(Boolean);
    const destinations = (parsed.searchParams.get("destinations") ?? "").split("|").filter(Boolean);

    const rows = origins.map((_origin, i) => ({
      elements: destinations.map((_destination, j) => ({
        status: "OK",
        distance: { value: 1000 * (i + j + 1) },
        duration: { value: 60 * (i + j + 1) },
      })),
    }));

    return new Response(JSON.stringify({ status: "OK", rows }), { status: 200 });
  }) as typeof fetch;
}

describe("road distance metrics", () => {
  beforeEach(() => clearRoadDistanceCache());

  it("uses road distance and drive time from the matrix", async () => {
    const calls: string[] = [];
    const metrics = await buildRoadMetrics([A, B, C], {
      apiKey: "test-key",
      fetchImpl: fakeFetch(calls),
      chunkSize: 2,
    });

    expect(metrics.source).toBe("road");
    // A is origin index 0, B destination index 1 -> 2 km / 2 min.
    expect(metrics.distanceKm(A, B)).toBeCloseTo(2);
    expect(metrics.durationMin(A, B)).toBe(2);
    // The reverse leg reuses the cached forward leg.
    expect(metrics.distanceKm(B, A)).toBeCloseTo(2);

    // 2 origin chunks x 2 destination chunks, minus the C->C chunk whose legs
    // were already cached in reverse from the earlier A/B chunks.
    expect(calls).toHaveLength(3);
  });

  it("falls back to haversine for legs the matrix did not cover", async () => {
    const metrics = await buildRoadMetrics([A, B], {
      apiKey: "test-key",
      fetchImpl: fakeFetch([]),
    });

    const far = { latitude: 9, longitude: 9 };
    expect(metrics.distanceKm(A, far)).toBeCloseTo(haversineDistance(A, far));
    expect(metrics.durationMin(A, far)).toBeNull();
  });

  it("never throws when the distance service is unreachable", async () => {
    const metrics = await buildRoadMetrics([A, B], {
      apiKey: "test-key",
      fetchImpl: (async () => {
        throw new Error("network down");
      }) as typeof fetch,
    });

    expect(metrics.source).toBe("straight_line");
    expect(metrics.distanceKm(A, B)).toBeCloseTo(haversineDistance(A, B));
  });

  it("caches legs across calls", async () => {
    const calls: string[] = [];
    const opts = { apiKey: "test-key", fetchImpl: fakeFetch(calls) };

    await buildRoadMetrics([A, B], opts);
    expect(calls).toHaveLength(1);

    await buildRoadMetrics([A, B], opts);
    expect(calls).toHaveLength(1); // fully cached, no second request
  });

  it("skips the matrix above the configured site cap", async () => {
    const calls: string[] = [];
    const metrics = await buildRoadMetrics([A, B, C], {
      apiKey: "test-key",
      fetchImpl: fakeFetch(calls),
      maxSites: 2,
    });

    expect(metrics.source).toBe("straight_line");
    expect(calls).toHaveLength(0);
  });
});

describe("planner with an injected distance metric", () => {
  function site(name: string): RoutableSite {
    return {
      id: name,
      name,
      region: "Central",
      latitude: 5.1,
      longitude: -1.2,
      category: SiteCategory.CULTURAL,
    };
  }

  it("splits sites into separate days when the road distance exceeds the daily cap", () => {
    const sites = [site("A"), site("B"), site("C")];

    const straight = planItinerary(sites, "Central", 3, false);
    expect(straight.dayGroups).toHaveLength(1);

    // Same points, but 300 km by road between any pair (> 250 km cap).
    const road = planItinerary(sites, "Central", 3, false, 3, () => 300);
    expect(road.dayGroups).toHaveLength(3);
  });
});
