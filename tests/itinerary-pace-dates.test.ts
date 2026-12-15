import { describe, expect, it } from "vitest";
import { SiteCategory } from "../generated/prisma/client.js";
import {
  itineraryDayDate,
  maxSitesPerDayForPace,
  type RoutableSite,
} from "../src/helpers/itinerary-routing.js";
import { planItinerary } from "../src/modules/itinerary/itinerary.service.js";

function site(region: string, latitude: number, longitude: number, name: string): RoutableSite {
  return {
    id: `${name}-${latitude}-${longitude}`,
    name,
    region,
    latitude,
    longitude,
    category: SiteCategory.CULTURAL,
  };
}

describe("travel pace", () => {
  it("maps each pace to its per-day site cap with a BALANCED default", () => {
    expect(maxSitesPerDayForPace("RELAXED")).toBe(2);
    expect(maxSitesPerDayForPace("BALANCED")).toBe(3);
    expect(maxSitesPerDayForPace("PACKED")).toBe(4);
    expect(maxSitesPerDayForPace(undefined)).toBe(3);
    expect(maxSitesPerDayForPace(null)).toBe(3);
    expect(maxSitesPerDayForPace("UNKNOWN")).toBe(3);
  });

  it("rejects a selection above the relaxed cap", () => {
    const sites = Array.from({ length: 5 }, (_, i) =>
      site("Central", 5.1 + i * 0.01, -1.2, `Central ${i}`),
    );

    const plan = planItinerary(sites, "Central", 2, false, maxSitesPerDayForPace("RELAXED"));

    expect(plan.feasible).toBe(false);
    expect(plan.error).toContain("maximum of 2 sites");
  });

  it("fits the same selection when the pace is packed", () => {
    const sites = Array.from({ length: 5 }, (_, i) =>
      site("Central", 5.1 + i * 0.01, -1.2, `Central ${i}`),
    );

    const plan = planItinerary(sites, "Central", 2, false, maxSitesPerDayForPace("PACKED"));

    expect(plan.feasible).toBe(true);
    expect(plan.dayGroups.every((group) => group.sites.length <= 4)).toBe(true);
  });

  it("defaults to the balanced cap when no pace is given", () => {
    const sites = Array.from({ length: 4 }, (_, i) =>
      site("Central", 5.1 + i * 0.01, -1.2, `Central ${i}`),
    );

    // 4 sites in 1 day exceeds the default cap of 3.
    expect(planItinerary(sites, "Central", 1, false).feasible).toBe(false);
  });
});

describe("itinerary day dates", () => {
  it("returns null when no start date was supplied", () => {
    expect(itineraryDayDate(null, 1)).toBeNull();
    expect(itineraryDayDate(undefined, 3)).toBeNull();
  });

  it("treats day 1 as the start date", () => {
    expect(itineraryDayDate(new Date("2026-10-01T00:00:00Z"), 1)).toBe("2026-10-01");
    expect(itineraryDayDate(new Date("2026-10-01T00:00:00Z"), 4)).toBe("2026-10-04");
  });

  it("rolls across month and year boundaries", () => {
    const start = new Date("2026-12-30T18:45:00Z");
    expect(itineraryDayDate(start, 1)).toBe("2026-12-30");
    expect(itineraryDayDate(start, 3)).toBe("2027-01-01");
  });

  it("ignores the time component and accepts ISO strings", () => {
    expect(itineraryDayDate("2026-03-14T23:59:00Z", 1)).toBe("2026-03-14");
    expect(itineraryDayDate("2026-03-14T23:59:00Z", 2)).toBe("2026-03-15");
  });

  it("returns null for an invalid date", () => {
    expect(itineraryDayDate("not-a-date", 1)).toBeNull();
  });
});
