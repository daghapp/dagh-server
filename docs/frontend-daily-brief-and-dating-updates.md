# Frontend guide: Daily Brief personalization & dating profile errors

This covers two backend changes. The Daily Brief change needs **no frontend work**
to keep working; the dating change needs **one small change** to show a useful
message.

---

## 1. Daily Brief is now curated per member

### What changed on the backend

When the Daily Brief push is sent, each member now gets their own shortlist
instead of the same list for everyone. Ranking uses what the backend already
knows about them: explicit topic choices, dating interests, location, tour
intent, and membership tier.

### Push notification

The push payload shape is unchanged (same `type: "ANNOUNCEMENT"` and fields).
Only the visible copy differs for briefs:

- `title` is now `"Your Daily Brief"`.
- `body` lists that member's top 3 brief items.

If your notification UI parses the old title/summary text, stop doing that and
read the payload fields directly.

### New endpoint (optional): topic preferences

Only needed if you want users to explicitly choose topics. Without it, the
automatic curation still works.

Both routes require the usual bearer auth.

#### `GET /devices/brief/preferences`

Response (200):

```json
{
  "success": true,
  "data": {
    "topics": ["TRAVEL", "DATING"]
  }
}
```

`topics` is `[]` when the member has made no explicit choice.

#### `PATCH /devices/brief/preferences`

Replaces the full set of topics (this is not a merge).

Request:

```json
{
  "topics": ["TRAVEL", "PROPERTY"]
}
```

- Allowed values: `TRAVEL`, `DATING`, `COMMUNITY`, `PROPERTY`, `EVENTS`.
- Send `[]` to clear the choice and fall back to automatic ranking.
- Duplicates are ignored.

Response (200):

```json
{
  "success": true,
  "data": {
    "topics": ["TRAVEL", "PROPERTY"]
  },
  "message": "Brief preferences updated"
}
```

Errors:

- `400` `{ "success": false, "error": "topics must be an array" }` when `topics` is missing or not an array.
- `400` `{ "success": false, "error": "Unknown brief topic(s): SALE" }` for invalid values.
- `401` when unauthenticated.

### Brief content API

`GET /briefs/latest`, `/briefs/:date`, and `/briefs` are unchanged. Each item in
`items` may now include an optional `topic` field:

```json
{
  "id": "post-123",
  "title": "Community update",
  "body": "...",
  "route": "/content/posts/post-123",
  "topic": "COMMUNITY"
}
```

`topic` is optional. Treat a missing value as unknown and ignore it if you don't
need it.

### Suggested UI

A multi-select in settings (chips or checkboxes) bound to the five topics, with a
"clear" action that sends `[]`.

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
