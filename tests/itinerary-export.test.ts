import { describe, expect, it } from "vitest";
import { buildItineraryCalendar } from "../src/helpers/itinerary-export.js";
import type {
  ItineraryDayResponse,
  ItineraryResponse,
} from "../src/validator/itinerary-validator.js";

function day(overrides: Partial<ItineraryDayResponse> = {}): ItineraryDayResponse {
  return {
    dayNumber: 1,
    date: "2026-10-01",
    distanceKm: 0,
    driveTimeMin: null,
    dayType: "PREPARATION",
    title: "Day 1: Arrival & Orientation (Central Region)",
    region: "Central",
    sites: [],
    localAccommodation: null,
    localTransport: null,
    selectedTransport: null,
    transportHints: [],
    socialBlocks: [],
    ...overrides,
  } as ItineraryDayResponse;
}

function itinerary(overrides: Partial<ItineraryResponse> = {}): ItineraryResponse {
  return {
    id: "itn_123",
    tourRequestId: "req_123",
    isFeasible: true,
    feasibilityError: null,
    totalDays: 3,
    dateCreated: new Date("2026-03-30T10:00:00Z"),
    routeRegions: ["Central"],
    accraNights: 0,
    warnings: [],
    days: [day(), day({ dayNumber: 2, date: "2026-10-02", dayType: "TOURING" })],
    available_hotels: [],
    available_transports: [],
    transportHints: [],
    datingSelections: [],
    ...overrides,
  } as ItineraryResponse;
}

const physicalLines = (ics: string) => ics.split("\r\n").filter(Boolean);

describe("iCalendar itinerary export", () => {
  it("wraps the days in a VCALENDAR with one VEVENT per day", () => {
    const ics = buildItineraryCalendar(itinerary(), {
      now: new Date("2026-01-02T03:04:05Z"),
    });

    expect(ics.startsWith("BEGIN:VCALENDAR\r\n")).toBe(true);
    expect(ics.trimEnd().endsWith("END:VCALENDAR")).toBe(true);
    expect(ics.match(/BEGIN:VEVENT/g)).toHaveLength(2);
    expect(ics.match(/END:VEVENT/g)).toHaveLength(2);
    expect(ics).toContain("DTSTAMP:20260102T030405Z");
  });

  it("uses the day date for DTSTART and the next day as the exclusive DTEND", () => {
    const ics = buildItineraryCalendar(itinerary());

    expect(ics).toContain("DTSTART;VALUE=DATE:20261001");
    expect(ics).toContain("DTEND;VALUE=DATE:20261002");
    expect(ics).toContain("DTSTART;VALUE=DATE:20261002");
    expect(ics).toContain("DTEND;VALUE=DATE:20261003");
  });

  it("anchors undated days at the creation date", () => {
    const ics = buildItineraryCalendar(
      itinerary({
        days: [day({ dayNumber: 1, date: null }), day({ dayNumber: 2, date: null })],
      }),
    );

    // dateCreated = 2026-03-30, so day 1 = 30th and day 2 = 31st.
    expect(ics).toContain("DTSTART;VALUE=DATE:20260330");
    expect(ics).toContain("DTSTART;VALUE=DATE:20260331");
  });

  it("escapes commas, semicolons and newlines in text fields", () => {
    const ics = buildItineraryCalendar(
      itinerary({ days: [day({ title: "Day 1: Accra, Kumasi; north\ncoast" })] }),
    );

    expect(ics).toContain("SUMMARY:Day 1: Accra\\, Kumasi\\; north\\ncoast");
  });

  it("folds long lines at 75 octets with space-prefixed continuations", () => {
    const ics = buildItineraryCalendar(
      itinerary({ days: [day({ title: `Day 1: ${"Very long title ".repeat(20)}` })] }),
    );

    for (const line of physicalLines(ics)) {
      expect(Buffer.byteLength(line, "utf8")).toBeLessThanOrEqual(75);
    }
    // The folded remainder must be a continuation line.
    expect(ics).toContain("\r\n ");
  });
});
