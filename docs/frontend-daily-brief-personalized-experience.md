# Frontend Guide: Daily Brief Personalized Experience (Backend)

This document describes the backend behavior/endpoints the app should use to make the Daily Brief feel personal ("my brief") so users come back daily.

It extends `docs/frontend-daily-brief-and-dating-updates.md`.

## Goal (what "personal" means)

The backend now personalizes:
- **What** items are selected/ranked for the user.
- **Why** each item was picked (reason text).
- **How** the brief is framed (personal greeting/headline/top pick in summary).
- **When** the push is delivered (user delivery time).
- **Continuity** (pending/unseen briefs, seen state, streak, saved items).

The brief content is still grounded in the day's real brief/candidate items (no invented facts). Personalization reorders/selects/explains those items per user.

---

## 1) Read endpoints (personalized when authenticated)

These endpoints remain under `/briefs` and are **public-readable**. Send a bearer token when available.

- `GET /briefs/latest`
- `GET /briefs/:date` (`YYYY-MM-DD`)
- `GET /briefs?limit=20&offset=0`

### Auth behavior
- **No token / invalid anonymous context:** returns the shared brief (unchanged behavior).
- **Valid bearer token:** returns a per-user materialized snapshot (created lazily if missing/stale), with personalized ordering/summary/items.

### Personalized response fields (when token is present)
The response includes the normal brief fields plus:

```json
{
  "success": true,
  "data": {
    "id": "brief-id",
    "date": "2026-12-30T00:00:00.000Z",
    "title": "Discover Monday — Daily Brief 2026-12-30",
    "summary": "Good morning, Ama — your brief for Accra\nToday’s focus: ...\n- Top pick: ... (Because you follow Travel)\n- ...",
    "items": [
      {
        "id": "post-123",
        "title": "Cape Coast day trip ideas",
        "body": "...",
        "route": "/content/posts/post-123",
        "topic": "TRAVEL",
        "reason": "Because you follow Travel",
        "isTopPick": true
      }
    ],
    "topPickId": "post-123",
    "personalized": true,
    "seen": false,
    "seenAt": null,
    "isCaughtUp": false,
    "generatedAt": "2026-12-30T06:00:05.000Z",
    "shareUrl": "https://.../share/brief/2026-12-30",
    "shareDeepLink": "diasporansync://share/brief/2026-12-30"
  }
}
```

### Field notes
- `personalized`:
  - `true` when a per-user snapshot was used (normal authenticated path).
  - may be `false` on the fallback personalization path when the user has no signals (shared order preserved).
- `summary`: personalized, human-readable summary. May start with a greeting and include "Today’s focus" + "Top pick".
- `items[].reason`: short explanation (may be missing). Examples:
  - `Because you follow Dating`
  - `Based on your recent travel activity`
  - `Because you've been active in community lately`
  - `Matches your interest in property`
  - `Because you're planning a move around Accra`
  - `Picked for you near Accra`
- `items[].isTopPick`: `true` for the first/top item.
- `topPickId`: convenience id for the hero card.
- `seen` / `seenAt` / `isCaughtUp`: whether this user has marked this brief seen.
- `generatedAt`: when the user's snapshot was materialized.
- Anonymous/shared responses do **not** include personal snapshot fields and keep shared order.

### Frontend rendering suggestions
- Show `topPickId` as a hero card ("Your top pick today").
- Show `reason` as a small subtitle/chip on each card ("Why this is for you").
- Use `summary` as the header/intro text; it is already personalized.
- When `isCaughtUp` is true, show a calm completion state ("You're all caught up for today").

---

## 2) Pending / catch-up (return habit)

### `GET /briefs/pending` (auth required)

Returns published briefs the user has not seen yet (newest first). This is the offline/catch-up path.

```json
{
  "success": true,
  "data": {
    "briefs": [ /* personalized brief objects, same shape as above */ ],
    "unseenCount": 2,
    "lastSeenAt": "2026-12-29T07:10:00.000Z"
  }
}
```

### Frontend use
- On app open / briefs screen load, call this to restore missed briefs.
- Show "Since your last brief" when `unseenCount > 0`.
- Show "You're caught up" when empty.
- Use `lastSeenAt` for continuity copy.

---

## 3) Mark seen (finish state)

### `POST /briefs/:id/seen` (auth required)

Marks a user's brief snapshot as seen (idempotent).

Response:
```json
{
  "success": true,
  "data": { "briefId": "...", "seenAt": "2026-12-30T08:00:00.000Z" },
  "message": "Brief marked as seen"
}
```

### Frontend use
- Call when the user opens/finishes reading the brief (or when they scroll through all items, depending on product choice).
- After success, treat the brief as `isCaughtUp=true`.

---

## 4) Preferences (bootstrap + control)

Use preferences to let users shape "my brief". This is important for low-signal/new users.

### Get preferences
`GET /briefs/preferences` (auth required)

Also available as `GET /devices/brief/preferences` (legacy/existing).

Response:
```json
{
  "success": true,
  "data": {
    "topics": ["TRAVEL", "PROPERTY"],
    "mutedTopics": ["DATING"],
    "maxPushItems": 3,
    "deliveryTime": "07:30",
    "hasDeliveryTime": true
  }
}
```

### Update preferences
`PUT /briefs/preferences` (auth required)

Also available as `PATCH /devices/brief/preferences` (existing).

Body (all fields optional; arrays are replaced):
```json
{
  "topics": ["TRAVEL", "PROPERTY"],
  "mutedTopics": ["DATING"],
  "maxPushItems": 4,
  "deliveryTime": "18:30"
}
```

Rules:
- Allowed topics: `TRAVEL`, `DATING`, `COMMUNITY`, `PROPERTY`, `EVENTS`.
- `topics: []` clears explicit follows (falls back to automatic ranking).
- `mutedTopics` excludes topics completely.
- `maxPushItems` integer 1-5.
- `deliveryTime` is `"HH:mm"` (24h) in the platform timezone (`Africa/Accra` by default), or `null`/`""` to clear.
- Invalid values return `400`.

Response: same shape as GET.

### Frontend use
- On first brief visit (or when `needsPersonalizationSetup` is true), show a quick setup: "What do you want in your brief?" (topic chips) + optional delivery time.
- Add "Mute this topic" / "Follow this topic" controls (calls preferences update).
- Add "Brief time" setting.

---

## 5) Personalization state (streak/setup/saved)

### `GET /briefs/state` (auth required)

```json
{
  "success": true,
  "data": {
    "preferences": {
      "topics": ["TRAVEL"],
      "mutedTopics": [],
      "maxPushItems": 3,
      "deliveryTime": "07:30",
      "hasDeliveryTime": true
    },
    "streakDays": 3,
    "lastSeenDate": "2026-12-30",
    "lastSeenAt": "2026-12-30T07:12:00.000Z",
    "savedCount": 5,
    "needsPersonalizationSetup": false
  }
}
```

### Field notes
- `streakDays`: consecutive calendar days (UTC day boundaries) ending at the most recent seen brief day.
- `needsPersonalizationSetup`: true when user has no explicit topic choices, no delivery time, and no brief interactions yet. Use this to prompt setup gently.
- `savedCount`: number of SAVE interactions.

### Frontend use
- Show streak subtly ("3-day streak") as a habit cue.
- Show setup CTA when `needsPersonalizationSetup` is true.
- Show "Saved (n)" entry point.

---

## 6) Feedback loop (make it learn visibly)

### Record interaction
`POST /briefs/:id/interactions` (auth required)

Body:
```json
{ "itemId": "post-123", "action": "SAVE" }
```

Actions: `VIEW`, `OPEN`, `SAVE`, `DISMISS`.

Response:
```json
{
  "success": true,
  "data": {
    "id": "interaction-id",
    "briefId": "brief-id",
    "itemId": "post-123",
    "action": "SAVE",
    "topic": "TRAVEL",
    "effect": "Saved. We'll show you more like this."
  },
  "message": "Interaction recorded"
}
```

### Effect messages (backend-provided)
- `SAVE`: "Saved. We'll show you more like this."
- `DISMISS`: "Got it. We'll show less like this."
- `OPEN`: "Thanks. We'll use this to personalize your brief."
- `VIEW`: "Interaction recorded."

### Frontend use
- Send `VIEW` when a card is meaningfully seen (optional, avoid noisy spam).
- Send `OPEN` when user taps a card.
- Send `SAVE` on bookmark/save action.
- Send `DISMISS` on "less like this" / hide.
- Show the returned `effect` as a small toast/snackbar.
- After `DISMISS`, also offer "Mute <topic>" (calls preferences update) for a stronger explicit control.

---

## 7) Saved brief items

### `GET /briefs/saved?limit=20` (auth required)

```json
{
  "success": true,
  "data": {
    "items": [
      {
        "interactionId": "...",
        "briefId": "...",
        "briefDate": "2026-12-30",
        "briefTitle": "Discover Monday — Daily Brief 2026-12-30",
        "itemId": "post-123",
        "topic": "TRAVEL",
        "savedAt": "2026-12-30T08:10:00.000Z",
        "item": {
          "id": "post-123",
          "title": "Cape Coast day trip ideas",
          "body": "...",
          "route": "/content/posts/post-123",
          "imageUrl": null,
          "topic": "TRAVEL"
        }
      }
    ],
    "total": 1
  }
}
```

### Frontend use
- Add a "Saved" tab/section in briefs.
- Tapping opens `item.route`.

---

## 8) Push behavior (personalized)

Push payload shape remains the same, but copy is now personalized per user:
- title: `"<Name>, your Daily Brief is ready"` (or fallback).
- body: greeting + top picks with reasons.
- deep link/route: `/briefs/latest`.
- collapse key: `daily-brief` (latest wins).
- TTL: 7 days.
- delivery may be deferred to the user's `deliveryTime` (platform timezone).

Frontend should not parse title/body text; use payload fields/route.

---

## 9) How personalization is decided (backend)

Signals used:
- explicit topic follows / muted topics
- `maxPushItems`, `deliveryTime`
- dating interests
- fresh location (last 30 days)
- tour intent (relocation/companion/casual dating) and selected tour sites
- recent behavior (30 days): dating likes/matches, community video/comments/posts, event/webinar registrations, property searches
- brief interaction feedback (90 days, recency-decayed): SAVE/OPEN positive, DISMISS negative

Rules:
- muted topics are excluded.
- followed topics are strongly boosted.
- no-signal users keep the shared order.
- results are diversified (no single-topic wall) and capped.
- goal-aware cards may be added (e.g. continue move plan / dating / property search / events / near location) when signals indicate.

---

## 10) Recommended frontend flow

1. **App open / Brief tab**: call `GET /briefs/state` and `GET /briefs/pending` (parallel).
2. If `needsPersonalizationSetup`, show a small setup card (topics + brief time).
3. Show pending/unseen briefs first ("Since your last brief"), else show `GET /briefs/latest`.
4. Render hero = `topPickId`, list items with `reason` chips.
5. On card tap: POST `OPEN` interaction, then navigate to `route`.
6. On save: POST `SAVE`; show toast from `effect`.
7. On dismiss: POST `DISMISS`; show toast; optionally offer "Mute topic".
8. When user finishes: POST `/briefs/:id/seen`; show "You're all caught up".
9. Show streak/saved count from state.

---

## 11) Notes / compatibility

- Existing clients that only read `summary/items` continue to work.
- New fields are additive.
- `GET /devices/brief/preferences` and `PATCH /devices/brief/preferences` still exist; `/briefs/preferences` is the briefs-native equivalent.
- Personalization is best-effort: if it fails, backend falls back to shared brief.
