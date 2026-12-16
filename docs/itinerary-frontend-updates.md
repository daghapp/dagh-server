# Itinerary API updates — frontend integration notes

The backend now supports **trip start dates**, **travel pace**, **road-based
travel estimates** and a **calendar export**. Everything is additive and
backward compatible: old clients keep working exactly as before.

This document lists what the frontend has to do to surface the changes.
Full API reference: [`itinerary-workflow.md`](./itinerary-workflow.md).

---

## 1. Why nothing changed in the app yet

The backend only returns the new data when the client asks for it or when the
request carries the new fields:

- `startDate` and `pace` are **optional request fields** — omitted means the old
  behaviour (`pace` defaults to `BALANCED`, no calendar dates).
- `date`, `distanceKm` and `driveTimeMin` are **new response fields** the UI has
  to render.
- The calendar export is a **new endpoint** nobody calls yet.

Also note: itineraries are generated once and persisted. A tour request created
before `startDate` existed has no start date, so its days will always render
`date: null`. Create a new request to see dates.

---

## 2. Request changes

### `POST /itinerary/request`

```json
{
  "tourSiteIds": ["0f2f6a4e-…", "1a2b3c4d-…"],
  "tourType": "SINGLE",
  "durationDays": 5,
  "startDate": "2026-10-01",
  "pace": "BALANCED",
  "allowAccraOvernight": false,
  "relocationInterest": false,
  "apartmentType": "HOTEL",
  "transportType": "UBER"
}
```

| Field       | Type                                  | Required | Default    | Notes                                                       |
| ----------- | ------------------------------------- | -------- | ---------- | ----------------------------------------------------------- |
| `startDate` | ISO-8601 date string                  | ❌       | `null`     | Day 1 of the itinerary is this date.                         |
| `pace`      | `"RELAXED" \| "BALANCED" \| "PACKED"` | ❌       | `BALANCED` | Max sites per touring day: **2 / 3 / 4**.                    |

### Client-side capacity check

The 422 capacity rule now depends on pace. Keep the pre-submit check in sync:

```ts
const PACE_CAP = { RELAXED: 2, BALANCED: 3, PACKED: 4 } as const;
const cap = PACE_CAP[pace ?? "BALANCED"];

if (selectedSites.length > durationDays * cap) {
  // Ask the user to add days or remove sites before submitting.
}
```

The 422 message also changed to “…A maximum of **N** sites can be visited per
day **at your chosen pace**…”, so show `error` verbatim rather than matching on
the old wording.

---

## 3. Response changes

### `GET /itinerary/:tourRequestId` → `data.itinerary.days[]`

```json
{
  "dayNumber": 3,
  "date": "2026-10-03",
  "distanceKm": 42.6,
  "driveTimeMin": 68,
  "dayType": "TOURING",
  "title": "Day 3: Canopy Walk & Coastal Heritage (Central Region)",
  "region": "Central"
}
```

| Field          | Type            | Rendering notes                                                                 |
| -------------- | --------------- | -------------------------------------------------------------------------------- |
| `date`         | string \| null  | `YYYY-MM-DD`. `null` when the request had no `startDate` — hide the date badge.   |
| `distanceKm`   | number          | Travel within the day in visit order. Road km when road distance is enabled.     |
| `driveTimeMin` | number \| null  | Driving minutes. `null` when only straight-line distance is known — hide it.      |

Suggested UI: a date chip on each day header, and a “~42.6 km · ~68 min” line
under the day title. Style the arrival day as day 1 and the last day as
departure as before.

### TypeScript types

```ts
interface ItineraryDay {
  dayNumber: number;
  date: string | null;
  distanceKm: number;
  driveTimeMin: number | null;
  dayType: "PREPARATION" | "TOURING" | "DEPARTURE";
  title: string | null;
  region: string | null;
  // …unchanged fields…
}
```

---

## 4. Calendar export

### `GET /itinerary/:tourRequestId/export.ics`

- Auth: `Authorization: Bearer <token>` (same access rules as the JSON read).
- Response: `text/calendar; charset=utf-8`, an `.ics` attachment.
- One all-day event per itinerary day.

Because it needs the auth header, fetch it as a blob instead of using a plain
`<a href>`:

```ts
async function downloadItineraryCalendar(tourRequestId: string, token: string) {
  const res = await fetch(
    `${API_URL}/itinerary/${tourRequestId}/export.ics`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  if (!res.ok) throw new Error(`Calendar export failed (${res.status})`);

  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `dagh-itinerary-${tourRequestId}.ics`;
  link.click();
  URL.revokeObjectURL(url);
}
```

On native iOS, share the blob through the system share sheet (or write it to a
temporary file and open it with `UIDocumentInteractionController`) so the user
can add it to Calendar.

Error handling mirrors the JSON read: `403 PAYMENT_REQUIRED`,
`404 TOUR_REQUEST_NOT_FOUND`, `400 ITINERARY_NOT_FEASIBLE`.

---

## 5. Backend prerequisites

Before testing, confirm the deployed backend has:

1. **The migration applied**:
   ```bash
   npm run db:migrate:deploy
   ```
   Without it, queries on `tour_requests.startDate` / `pace` fail.
2. **The new code deployed** (commit `6a0a1b5` or later).
3. Optional road estimates enabled:
   ```dotenv
   ITINERARY_USE_ROAD_DISTANCE=true      # requires GOOGLE_MAPS_API_KEY
   ITINERARY_ROAD_DISTANCE_MAX_SITES=25  # cost guard
   ```
   Without this, `distanceKm` is straight-line and `driveTimeMin` is `null`.

---

## 6. QA checklist

- [ ] Request form shows a date picker and a pace selector; both are optional.
- [ ] Submitting without them behaves exactly as before.
- [ ] With `startDate`, every day shows the correct consecutive date.
- [ ] Without `startDate`, no date badges are rendered.
- [ ] Pace selector changes the maximum selectable sites before submit.
- [ ] A 422 message from the server is displayed verbatim.
- [ ] Day cards show distance, and drive time only when non-null.
- [ ] “Add to calendar” downloads a file that imports into Google/Apple Calendar.
- [ ] Export before payment shows the normal “payment required” state.
- [ ] Old itineraries still render (no dates, distance still shown).
