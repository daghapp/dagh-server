# Frontend guide: Daily Brief personalization & dating profile errors

This covers two backend changes. The Daily Brief change needs **no frontend work**
to keep working; the dating change needs **one small change** to show a useful
message.

---

## 1. Daily Brief is now curated per member

### What changed on the backend

When the Daily Brief push is sent, each member now gets their own shortlist
instead of the same list for everyone. Ranking uses what the backend already
knows about them: explicit and muted topics, dating interests, location, tour
intent, real product behaviour (swipes, videos, events, property searches,
posts and comments), and how they engaged with earlier briefs.

### Push notification

The push payload shape is unchanged (same `type: "ANNOUNCEMENT"` and fields).
Only the visible copy differs for briefs:

- `title` is now `"Your Daily Brief"`.
- `body` lists that member's top brief items (3 by default), each with a short
  reason such as `(Because you follow Travel)`.
- Members who set `mutedTopics` never see those topics; `maxPushItems` caps the
  list at 1–5.
- Members who set `deliveryTime` get the push deferred to that local time
  instead of the 06:00 batch.

If your notification UI parses the old title/summary text, stop doing that and
read the payload fields directly.

### New endpoint (optional): brief preferences

Only needed if you want users to tune their brief. Without it, automatic
curation still works.

Both routes require the usual bearer auth.

#### `GET /devices/brief/preferences`

Response (200):

```json
{
  "success": true,
  "data": {
    "topics": ["TRAVEL", "DATING"],
    "mutedTopics": [],
    "maxPushItems": 3,
    "deliveryTime": null
  }
}
```

- `topics` is `[]` when the member has made no explicit choice.
- `mutedTopics` excludes those topics entirely.
- `maxPushItems` is how many items the push lists (1–5).
- `deliveryTime` is `"HH:mm"` in Africa/Accra, or `null` for the 06:00 batch.

#### `PATCH /devices/brief/preferences`

Every field is optional; send only what changed. Arrays are replaced, not
merged.

Request:

```json
{
  "topics": ["TRAVEL", "PROPERTY"],
  "mutedTopics": ["DATING"],
  "maxPushItems": 4,
  "deliveryTime": "18:30"
}
```

- Allowed topic values: `TRAVEL`, `DATING`, `COMMUNITY`, `PROPERTY`, `EVENTS`.
- Send `topics: []` to clear the choice and fall back to automatic ranking.
- `deliveryTime: null` clears the preferred time.
- Duplicates are ignored.

Response (200) returns the same shape as `GET` with a
`"Brief preferences updated"` message.

Errors:

- `400` `{ "success": false, "error": "No brief preference fields to update" }`
  when the body has none of the fields.
- `400` `{ "success": false, "error": "Unknown brief topic(s): SALE" }` for invalid values.
- `400` for a non-integer or out-of-range `maxPushItems`, or a malformed
  `deliveryTime`.
- `401` when unauthenticated.

### Brief content API

`GET /briefs/latest`, `/briefs/:date`, and `/briefs` remain **public**. Without
a token the response is exactly the shared brief. When a valid bearer token is
sent, the same endpoints re-rank `items` for that member and add:

- `personalized: true` on the brief (omitted or `false` when no signals applied),
- an optional `reason` on each item, e.g. `"Based on your Travel activity"`.

Each item may include an optional `topic` field:

```json
{
  "id": "post-123",
  "title": "Community update",
  "body": "...",
  "route": "/content/posts/post-123",
  "topic": "COMMUNITY",
  "reason": "Because you follow Community"
}
```

`topic` and `reason` are optional. Treat a missing value as unknown and ignore
it if you don't need it. An invalid or expired token is treated as anonymous
rather than returning `401`.

### Recording engagement (optional)

To let the brief learn from behaviour, tell the backend when a member opens,
saves, or dismisses a card.

#### `POST /briefs/:id/interactions`

Bearer auth. `:id` is the brief `id` from the brief response.

```json
{
  "itemId": "post-123",
  "action": "OPEN"
}
```

- `action` is one of `VIEW`, `OPEN`, `SAVE`, `DISMISS`.
- Repeated calls for the same item/action are idempotent (the timestamp
  refreshes).
- Responses: `200` with the recorded row, `400` for a bad `itemId`/`action`,
  `404` when the brief or item does not exist, `401` when unauthenticated.

### Suggested UI

- A multi-select in settings (chips or checkboxes) for the five topics, plus a
  separate "mute" control, a 1–5 item slider, and a time picker.
- A "clear" action that sends `topics: []`.
- Call the interaction endpoint when an item is tapped (`OPEN`), bookmarked
  (`SAVE`), or swiped away (`DISMISS`).

---

## 2. Dating profile view errors are now specific

### What changed

When a member taps someone in "People You May Know" (or opens a profile by id or
name) and the view is refused, the backend used to return one generic message
for every case. It now distinguishes them.

### Responses

The envelope is unchanged: `{ "success": false, "error": ..., "details": ... }`.

**Gender mismatch** (`403`):

```json
{
  "success": false,
  "error": "You can only view dating profiles of people of a different gender. This member is also male.",
  "details": {
    "code": "DATING_GENDER_MISMATCH",
    "viewerGender": "MALE",
    "targetGender": "MALE"
  }
}
```

The `error` text is already user-friendly and varies with the cause, for
example:

- same gender: "…This member is also female."
- target gender unavailable: "This member's gender isn't available, so their dating profile can't be shown."
- target gender not matchable: "This member's gender isn't one that can be matched on dating, so their profile can't be shown."
- viewer gender unset: "Set your gender in your profile to view dating profiles."

**Blocked** (`403`):

```json
{
  "success": false,
  "error": "Couldn't load profile.",
  "details": { "code": "PROFILE_UNAVAILABLE" }
}
```

This stays generic on purpose so the API never tells someone they were blocked.

### What to change in the app

1. Replace the hardcoded "couldn't load profile, try again" copy with the
   server's `error` string.
2. Optionally branch on `details.code`:
   - `DATING_GENDER_MISMATCH` → show the explanation (and, for the "set your
     gender" case, link to profile settings).
   - `PROFILE_UNAVAILABLE` → keep a neutral message; do not suggest blocking as
     the cause.
3. Keep the existing handling for `404` ("Profile not found or not created yet.")
   and `500`.

Affected endpoints: `GET /dating/profile/:userId` and
`GET /dating/profile/search?username=...`.
