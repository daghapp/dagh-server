import type { ItineraryResponse } from "../validator/itinerary-validator.js";

/**
 * iCalendar (.ics) export of a generated itinerary.
 *
 * Pure and dependency-free: one all-day VEVENT per itinerary day, dated from
 * the day's `date` when a start date was supplied, otherwise anchored at the
 * itinerary creation date. Output follows RFC 5545 (CRLF endings, escaped
 * text, folded lines) so it imports cleanly into Google/Apple Calendar.
 */

const CRLF = "\r\n";

function escapeIcsText(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r?\n/g, "\\n");
}

/** RFC 5545 line folding: max 75 octets per line, continuations start with a space. */
function foldLine(line: string): string {
  const maxOctets = 75;
  const parts: string[] = [];
  let current = "";

  for (const char of line) {
    const next = current + char;
    if (Buffer.byteLength(next, "utf8") > maxOctets) {
      parts.push(current);
      current = ` ${char}`;
    } else {
      current = next;
    }
  }
  parts.push(current);
  return parts.join(CRLF);
}

const pad = (value: number) => String(value).padStart(2, "0");

function utcDate(date: Date): string {
  return `${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}`;
}

function utcStamp(date: Date): string {
  return (
    `${utcDate(date).replace(/-/g, "")}T` +
    `${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}Z`
  );
}

/** Resolve a day to a UTC date, falling back to the creation date + offset. */
function dayDate(day: { date: string | null; dayNumber: number }, anchor: Date): Date {
  if (day.date) {
    const parsed = new Date(`${day.date}T00:00:00Z`);
    if (!Number.isNaN(parsed.getTime())) return parsed;
  }
  const base = new Date(
    Date.UTC(anchor.getUTCFullYear(), anchor.getUTCMonth(), anchor.getUTCDate()),
  );
  base.setUTCDate(base.getUTCDate() + (day.dayNumber - 1));
  return base;
}

function dayDescription(day: ItineraryResponse["days"][number]): string {
  const lines: string[] = [];
  if (day.region) lines.push(`Region: ${day.region}`);

  const siteNames = day.sites.map((s) => s.site.name);
  if (siteNames.length > 0) lines.push(`Sites: ${siteNames.join(", ")}`);

  if (day.localAccommodation?.name) lines.push(`Stay: ${day.localAccommodation.name}`);

  const transport = day.selectedTransport ?? day.localTransport;
  if (transport) {
    lines.push(`Transport: ${transport.vehicleMake} ${transport.vehicleModel} (${transport.name})`);
  }

  if (day.distanceKm > 0) {
    lines.push(
      `Travel: ${day.distanceKm} km` +
        (day.driveTimeMin != null ? `, ~${day.driveTimeMin} min` : ""),
    );
  }

  return lines.join("\n");
}

export interface CalendarExportOptions {
  /** Stable timestamp for DTSTAMP; injectable for tests. */
  now?: Date;
}

export function buildItineraryCalendar(
  itinerary: ItineraryResponse,
  options: CalendarExportOptions = {},
): string {
  const now = options.now ?? new Date();
  const lines: string[] = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//DAGH//Itinerary//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    `X-WR-CALNAME:${escapeIcsText(`DAGH itinerary ${itinerary.tourRequestId}`)}`,
  ];

  for (const day of itinerary.days) {
    const start = dayDate(day, itinerary.dateCreated);
    const end = new Date(start);
    end.setUTCDate(end.getUTCDate() + 1);
    const summary = day.title ?? `Day ${day.dayNumber}${day.region ? ` (${day.region})` : ""}`;

    lines.push(
      "BEGIN:VEVENT",
      `UID:${itinerary.id}-day-${day.dayNumber}@dagh`,
      `DTSTAMP:${utcStamp(now)}`,
      `DTSTART;VALUE=DATE:${utcDate(start)}`,
      `DTEND;VALUE=DATE:${utcDate(end)}`,
      `SUMMARY:${escapeIcsText(summary)}`,
      `DESCRIPTION:${escapeIcsText(dayDescription(day))}`,
    );
    if (day.region) lines.push(`LOCATION:${escapeIcsText(day.region)}`);
    lines.push("STATUS:CONFIRMED", "TRANSP:OPAQUE", "END:VEVENT");
  }

  lines.push("END:VCALENDAR");
  return lines.map(foldLine).join(CRLF) + CRLF;
}
