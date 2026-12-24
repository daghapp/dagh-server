# Frontend reference: Daily Brief, tour sites, community chat & offline messaging

This is the consolidated guide to every API change made in this round. It covers
three areas:

1. **Daily Brief** — personalized reads, preferences, and engagement feedback.
2. **Tour sites** — filtered/paginated catalogue plus a detail endpoint.
3. **Community connections & chat** — a non-dating connection graph, a widened
   chat/call gate, and offline-first message reliability.

Nothing here requires a new auth flow: the same bearer access token is used
everywhere. Where an endpoint is public, a token is optional and only improves
the response.

---

## 0. Response conventions

Every JSON endpoint uses one of these envelopes.

**Success**

```json
{ "success": true, "data": {}, "message": "optional" }
```

**Error**

```json
{ "success": false, "error": "message or { code, message }", "details": "optional" }
```

**Paginated** (used by endpoints that explicitly page)

```json
{
  "success": true,
  "data": [],
  "pagination": { "total": 156, "page": 1, "limit": 30, "totalPages": 6 },
  "message": "optional"
}
```

`error` is sometimes a plain string and sometimes an object with `code` and
`message`. Always render the string if you have one, and branch on
`error.code` when it is an object. The codes your UI should care about are
listed per endpoint below.

All timestamps are ISO-8601 strings. All ids are UUID strings unless noted.

---

## 1. Daily Brief

### 1.1 What changed

- `GET /briefs`, `GET /briefs/latest`, and `GET /briefs/:date` are still
  **public**. With a bearer token they now re-rank the cards for that member and
  add a `reason` to each card.
- The Daily Brief **push** is per-member: the title is `"Your Daily Brief"` and
  the body lists that member's top items, capped by their preference.
- Members can now set **muted topics**, a **push item count**, and a preferred
  **delivery time**.
- A new endpoint records **engagement** (view/open/save/dismiss), which feeds
  back into future ranking.

### 1.2 Reading the brief

```
GET /briefs?limit=20&offset=0      → { rows: Brief[], total }
GET /briefs/latest                → Brief
GET /briefs/:date                 → Brief   (date = YYYY-MM-DD)
```

Auth: **optional** bearer.

A `Brief` looks like this (fields are additive on top of the old shape):

```json
{
  "id": "brief-1",
  "date": "2026-12-22T00:00:00.000Z",
  "title": "Travel Tuesday — Daily Brief 2026-12-22",
  "summary": "Travel Tuesday: get moving with a trip worth the journey.\n- ...",
  "sourceIds": ["tour:site-1", "members:accra"],
  "items": [
    {
      "id": "tour:site-1",
      "title": "Wli Waterfalls, Volta — Travel Tuesday pick",
      "body": "The highest fall in West Africa.",
      "route": "/itinerary",
      "imageUrl": "https://.../media/images?url=...&w=800",
      "topic": "TRAVEL",
      "reason": "Because you follow Travel"
    }
  ],
  "status": "PUBLISHED",
  "publishedAt": "2026-12-22T06:00:00.000Z",
  "createdAt": "...",
  "updatedAt": "...",
  "shareUrl": "https://api.example.com/share/brief/2026-12-22",
  "shareDeepLink": "diasporansync://share/brief/2026-12-22",
  "personalized": true
}
```

Notes:

- `items` is the array to render. Do **not** parse `summary` for destinations.
- `topic` is one of `TRAVEL`, `DATING`, `COMMUNITY`, `PROPERTY`, `EVENTS`, and
  may be missing on older rows.
- `reason` is optional and only appears when the request was authenticated and
  a meaningful explanation exists. Safe examples: `"Because you follow Travel"`,
  `"Based on your Travel activity"`, `"Matches your interest in property"`,
  `"Because you're exploring dating"`, `"Because you're planning a move"`,
  `"Popular near Accra"`.
- `personalized` is present only for authenticated requests that actually had
  items. It can be `false` when the member has no signals yet.
- The card order may differ from the anonymous brief for a signed-in member.
  That is expected.
- An invalid or expired token is treated as anonymous (no `401`). Do not build
  UI that assumes a 401 here.

### 1.3 Brief preferences

Both require bearer auth.

```
GET   /devices/brief/preferences
PATCH /devices/brief/preferences
```

`GET` response:

```json
{
  "topics": ["TRAVEL", "DATING"],
  "mutedTopics": [],
  "maxPushItems": 3,
  "deliveryTime": null
}
```

- `topics` — favourite topics. `[]` means no explicit choice.
- `mutedTopics` — topics the member never wants in the brief or push.
- `maxPushItems` — how many items the push lists (1–5).
- `deliveryTime` — `"HH:mm"` in Africa/Accra (UTC+0), or `null` for the default
  06:00 batch. If the time has already passed today, the push is sent with the
  batch.

`PATCH` accepts **any subset** of those fields (arrays are replaced, not
merged):

```json
{ "topics": ["TRAVEL"], "mutedTopics": ["DATING"], "maxPushItems": 4, "deliveryTime": "18:30" }
```

- Allowed topic values: `TRAVEL`, `DATING`, `COMMUNITY`, `PROPERTY`, `EVENTS`.
- `topics: []` clears the explicit choice.
- `deliveryTime: null` clears the time.
- `400` with `"No brief preference fields to update"` if the body is empty.
- `400` for invalid topics, a non-integer/out-of-range `maxPushItems`, or a
  malformed `deliveryTime`.

Suggested UI: topic chips, a separate mute control, a 1–5 slider, and a time
picker.

### 1.4 Recording engagement

```
POST /briefs/:id/interactions
Authorization: Bearer <token>
```

`:id` is the brief `id` from the brief response (not the date).

```json
{ "itemId": "tour:site-1", "action": "OPEN" }
```

- `action` is `VIEW`, `OPEN`, `SAVE`, or `DISMISS`.
- Idempotent per `(user, brief, item, action)`; repeating refreshes the
  timestamp.
- `200` returns `{ id, briefId, itemId, action, topic }`.
- `400` for a missing `itemId` or unknown action.
- `404` when the brief or item does not exist.

Call this when a card is tapped (`OPEN`), bookmarked (`SAVE`), or swiped away
(`DISMISS`). It teaches the ranking what the member actually reads.

### 1.5 Push payload

The push shape is unchanged (`type: "ANNOUNCEMENT"` and the same flat fields).
Only the visible copy differs for briefs:

- `title`: `"Your Daily Brief"`.
- `body`: `Today's highlights:` followed by bullet lines. Each line is
  `- <title>` or `- <title> (<reason>)`.

Do not parse the title/body for routing. Use the `route` field
(`/briefs/latest`).

---

## 2. Tour sites

The catalogue endpoint used to return every site with every column, including
long-form `history`. It now supports filtering, paging, and a slim card view,
and there is a detail endpoint for when a card is opened.

### 2.1 List

```
GET /itinerary/sites
GET /itinerary/sites?region=Volta&category=NATURE&q=falls&fields=card&limit=30&offset=0
```

Auth: none. Query params are all optional:

| Param      | Meaning                                                                                     |
| ---------- | ------------------------------------------------------------------------------------------- |
| `region`   | Case-insensitive region filter.                                                             |
| `category` | Primary category or album tag.                                                              |
| `q`        | Case-insensitive search over name, description, and region.                                 |
| `fields`   | `full` (default) or `card`. `card` omits `history` and trims the description to ~180 chars. |
| `limit`    | Page size, 1–100. **Presence of `limit` switches the response to the paginated envelope.**  |
| `offset`   | Skip count; only used with `limit`.                                                         |

Without `limit`, the response is the legacy shape:

```json
{ "success": true, "data": [/* TourSite[] */], "message": "Tour sites retrieved successfully." }
```

With `limit`:

```json
{
  "success": true,
  "data": [/* TourSite[] */],
  "pagination": { "total": 156, "page": 1, "limit": 30, "totalPages": 6 },
  "message": "Tour sites retrieved successfully."
}
```

A card row contains `id`, `name`, `region`, `description`, `imageUrl`,
`category`, `categories`, `latitude`, `longitude`, and `transit_profile`. The
full row contains every `TourSite` column (including `history`, `imageCredit`,
and `createdAt`).

`imageUrl` is already optimized for the requested view: ~400px wide for cards,
~800px otherwise.

Cache headers are `Cache-Control: public, max-age=300,
stale-while-revalidate=600`, so the client may reuse a response for a few
minutes. Responses are also gzip-compressed by the server.

**Recommended list pattern:** request `fields=card&limit=30`, then increment
`offset` on `onEndReached`. Do not download the whole catalogue to render a
list.

### 2.2 Detail

```
GET /itinerary/sites/:siteId
```

Auth: none. Returns the full site plus approved photos:

```json
{
  "id": "site-1",
  "name": "Wli Waterfalls",
  "region": "Volta",
  "description": "...",
  "history": "Long-form background...",
  "imageUrl": "https://.../media/images?url=...&w=1280",
  "category": "NATURE",
  "categories": ["Nature", "Adventure"],
  "latitude": 7.0131,
  "longitude": 0.5126,
  "transit_profile": "RURAL",
  "photos": [
    {
      "id": "photo-1",
      "caption": "Upper falls",
      "url": "https://.../media/images?url=...&w=1280",
      "thumbUrl": "https://.../media/images?url=...&w=400",
      "width": 1600,
      "height": 1200,
      "createdAt": "..."
    }
  ]
}
```

- `404` when the site does not exist.
- Cache headers: `public, max-age=3600, stale-while-revalidate=86400`.

---

## 3. Community connections, chat & calls

### 3.1 Concepts

The community module has its own social graph, separate from dating.

- A **connection** is between two members and has a `relationship` label:
  `FRIEND`, `FAMILY`, `BUSINESS`, or `OTHER`. It carries no romantic meaning.
- Connection `status` is `PENDING`, `ACCEPTED`, `DECLINED`, or `BLOCKED`.
- Chat and calls are allowed when the pair has **either** a mutual dating match
  **or** an `ACCEPTED` community connection.
- Contact discovery never creates a connection. One member requests, the other
  accepts.

### 3.2 Discovery (People You Know, community edition)

```
GET /community/connections/discover
Authorization: Bearer <token>
```

Returns phonebook contacts who are on the app, **without any dating fields**:

```json
{
  "userId": "u2",
  "name": "Ama Mensah",
  "phoneNumber": "+233200000000",
  "avatarUrl": null,
  "connectionId": null,
  "status": null,
  "relationship": null,
  "direction": null,
  "canChat": false
}
```

- `status` / `relation` / `direction` are `null` when there is no connection.
- `direction` is `OUTGOING` or `INCOMING` when one exists.
- `canChat` is `true` only for `ACCEPTED`.
- There is intentionally no `headline`, `hasDatingProfile`, or dating photo.
  Do not add one in the UI.
- Requires contact-sync consent; without it the list is empty.

Suggested button per row:

| State                                              | Button                   |
| -------------------------------------------------- | ------------------------ |
| `canChat`                                          | **Start Chat**           |
| `status === "PENDING" && direction === "OUTGOING"` | **Requested** (disabled) |
| `status === "PENDING" && direction === "INCOMING"` | **Accept**               |
| no connection                                      | **Connect**              |
| `status === "DECLINED"`                            | **Connect** again        |

### 3.3 Connection lifecycle

All require bearer auth.

```
GET    /community/connections?status=ACCEPTED
POST   /community/connections/request
POST   /community/connections/:id/respond
DELETE /community/connections/:id
```

**Request**

```json
{ "targetId": "u2", "relationship": "FRIEND" }
```

`relationship` is optional (default `OTHER`). Response `201`:

```json
{
  "id": "c1",
  "status": "ACCEPTED",
  "relationship": "FRIEND",
  "direction": "OUTGOING",
  "requestedAt": "...",
  "respondedAt": "...",
  "user": { "userId": "u2", "name": "Ama Mensah", "username": "ama", "avatarUrl": null },
  "outcome": "ACCEPTED"
}
```

`outcome` is one of:

- `REQUESTED` — new pending request.
- `ACCEPTED` — the other member had already requested you, so it merged.
- `ALREADY_REQUESTED` — you already asked; idempotent.
- `ALREADY_CONNECTED` — already accepted.

Errors: `400` self-connection, `403 USER_BLOCKED`, `404 TARGET_NOT_FOUND`.

**Respond**

```json
{ "action": "ACCEPT", "relationship": "FAMILY" }
```

`action` is `ACCEPT` or `DECLINE`; `relationship` is optional and relabels the
connection. `200` returns the connection view. Errors: `404
CONNECTION_NOT_FOUND`, `409 CONNECTION_NOT_PENDING`.

**List**

`GET /community/connections` returns an array of connection views (same shape
as above without `outcome`), newest first. `?status=` filters.

**Remove**

`DELETE /community/connections/:id` removes it for either side. `404` if it is
not yours.

### 3.4 Chat and call access

No new endpoint: the existing `/messages` and `/calls` routes now accept
community connections.

- Text: `POST /messages`
- Voice note: `POST /messages/voice-note`
- Calls: `POST /calls` and the existing signaling/token routes

When access is denied, the response is `403`:

```json
{
  "success": false,
  "error": {
    "code": "NOT_MATCHED",
    "message": "You must be matched or connected to chat with this user"
  }
}
```

> **Important:** the error code is still `NOT_MATCHED` for backward
> compatibility, even though the reason may be "no community connection". Treat
> the code as "no communication access" and show the message; do not tell the
> user they need a dating match.

Blocking returns `403` with a plain string error (`"Cannot send message.
Communication is blocked between users."` / `"Cannot send voice note. User is
blocked."`).

Calls require an adult account, same as before.

---

## 4. Offline-first messaging

The backend now supports a client-side queue. The queue itself lives on the
device; these endpoints make retries safe and reconnection cheap.

### 4.1 Idempotent send with `clientId`

`POST /messages` and `POST /messages/voice-note` accept an optional
`clientId` (string, 1–64 chars):

```json
{ "receiverId": "u2", "content": "Hello", "clientId": "9f1c-queue-001" }
```

- Generate a UUID per queued message and keep it forever.
- First send: `201` with `notification.status: "QUEUED"` (push queued).
- Retry with the same `clientId`: `200` with the original message and
  `notification.status: "DUPLICATE"`.
- If two retries race, the loser also gets the winner back.

`clientId` is unique per sender, so it can never collide across users.

### 4.2 Batch flush

```
POST /messages/batch
Authorization: Bearer <token>
```

```json
{
  "messages": [
    { "receiverId": "u2", "content": "one", "clientId": "q1" },
    { "receiverId": "u2", "type": "IMAGE", "mediaUrl": "https://...", "clientId": "q2" }
  ]
}
```

- Max 50 entries; each entry has the same shape as a normal send plus
  `clientId`.
- The server processes them in order and returns per-item results:

```json
{
  "results": [
    { "clientId": "q1", "status": "CREATED", "messageId": "m1", "message": {} },
    { "clientId": "q2", "status": "DUPLICATE", "messageId": "m2", "message": {} },
    { "clientId": "q3", "status": "SKIPPED", "error": { "code": "NOT_MATCHED", "message": "..." } }
  ],
  "counts": { "CREATED": 1, "DUPLICATE": 1, "SKIPPED": 1 }
}
```

- `CREATED` / `DUPLICATE` → delete from the local queue.
- `SKIPPED` → keep or surface (blocked / no access). Retrying will not help.
- `FAILED` → transient; keep and retry later with backoff.

### 4.3 Reconnect sync

```
GET /messages/sync?since=2026-12-22T09:00:00.000Z&limit=200
Authorization: Bearer <token>
```

Returns sent **and** received messages after `since`, oldest first:

```json
{ "messages": [], "nextSince": "2026-12-22T10:00:00.000Z", "hasMore": false }
```

- Store `nextSince` and call again while `hasMore` is `true`.
- `limit` is 1–500 (default 200).
- `400` when `since` is not a valid date.
- Merge into the local store by message `id`; messages you sent from the queue
  come back here too, so reconcile by `clientId` as well.

### 4.4 Delivery and read receipts

```
PATCH /messages/:messageId/delivered
PATCH /messages/:messageId/read
```

- `delivered`: the device received it (`deliveredAt`). Idempotent.
- `read`: the member opened it (`isRead` / `readAt`).
- Both require the caller to be the receiver: `403` otherwise, `404` for an
  unknown message.

### 4.5 Media upload order

Media is uploaded **before** the message is queued:

1. Images/PDF: `POST /upload` (multipart `image`, max 10MB) → `{ url, publicId, ... }`.
2. Voice notes: `POST /messages/voice-note` (multipart `audio`, plus
   `receiverId`, `mediaDuration`, optional `clientId`).
3. Then send or batch the message with `mediaUrl` where needed.

For a queued media message, upload when connectivity returns, then flush the
message with the resulting URL.

### 4.6 What stays on the client

These are app responsibilities; the server does not enforce them:

- Persisting the queue and cached messages/media.
- Optimistic "Queued / Sending / Sent / Delivered / Read" states.
- Exponential backoff and retry limits.
- Compressing images/audio before upload to save data.
- Audio-first call fallback (start `callType: "VOICE"` on weak networks),
  Opus/low bitrate, jitter buffering.
- A Green/Amber/Red network indicator.
- Reconnecting to a call after a drop (the server tolerates reconnects to the
  same call room).

---

## 5. Error quick reference

| Status | Where                                                     | Meaning                                                                           |
| ------ | --------------------------------------------------------- | --------------------------------------------------------------------------------- |
| 400    | brief preferences, interactions, sync, batch, connections | Validation (bad topic, bad action, bad date, empty body).                         |
| 401    | protected routes                                          | Missing/expired token. Public brief and tour endpoints never 401 for a bad token. |
| 403    | messages/calls                                            | Blocked, or no dating match / community connection (`NOT_MATCHED`).               |
| 403    | connections                                               | `USER_BLOCKED`.                                                                   |
| 404    | briefs, tour detail, connections, messages                | Unknown id, or the item is not part of the brief.                                 |
| 409    | connections respond                                       | The request is no longer pending.                                                 |
| 413    | uploads                                                   | File too large (10MB image limit, 15MB voice note).                               |
| 500    | anywhere                                                  | Server error; safe to retry reads and idempotent sends.                           |

---

## 6. Backward-compatibility notes

- `GET /briefs*` keeps its shape; new fields are additive. Item order can change
  for signed-in members.
- `GET /itinerary/sites` is unchanged **unless** `limit` is sent, in which case
  the response gains `pagination`. Branch on whether you sent `limit`.
- `PATCH /devices/brief/preferences` no longer requires `topics`; it accepts any
  subset. An empty body is a `400`.
- The chat/call gate is wider (community connections now pass). The
  `NOT_MATCHED` code is unchanged, so old handling keeps working, but the
  message text may mention "connected".
- A repeated `POST /messages` with the same `clientId` can return `200`
  instead of `201`. Treat both as success.
- Message objects now include `clientId` (may be `null`) and `deliveredAt`
  (may be `null`).

---

## 7. Integration checklist

- [ ] Render the brief from `items`, show `reason` when present, and ignore
      `summary` for navigation.
- [ ] Add brief preference controls (topics, mutes, push count, delivery time).
- [ ] Send `POST /briefs/:id/interactions` on open/save/dismiss.
- [ ] Switch the tour list to `fields=card` + `limit`/`offset` infinite scroll,
      and load `GET /itinerary/sites/:siteId` on tap.
- [ ] Show the community discovery list without dating badges; wire
      Connect/Requested/Accept/Start Chat from the row state.
- [ ] Generate a `clientId` for every outgoing message and persist it.
- [ ] Flush the queue with `POST /messages/batch` on reconnect; retry `FAILED`
      with backoff and drop `CREATED`/`DUPLICATE`.
- [ ] Store the `nextSince` cursor and run `GET /messages/sync` after
      reconnecting, merging by `id` and `clientId`.
- [ ] Acknowledge `delivered` on receipt and `read` on open.
- [ ] Keep media compression, call fallback, and network indicators on the
      client side.

---

## 8. Dating "People You May Know" gender rule

> Full frontend implementation guide with copy-paste code and QA checklist:
> [`frontend-from-your-contacts.md`](./frontend-from-your-contacts.md).

`GET /dating/contacts/matches` now applies the **opposite-gender dating rule by
default**. Previously the full contact book was the default and callers had to
opt into the dating filter.

| Request                              | Result                                                                         |
| ------------------------------------ | ------------------------------------------------------------------------------ |
| no query                             | Opposite-gender matches only (dating list).                                    |
| `scope=dating` or `allGenders=false` | Opposite-gender matches only.                                                  |
| `scope=people` or `allGenders=true`  | Full contact book, including same-gender contacts and contacts with no gender. |

The response now also includes `filteredByGenderCount` and `emptyStateCode`
alongside (`matches`, `matchedCount`, `contactsOnAppCount`, `totalContacts`,
`unmatchedCount`, `banner`, and `invite` when available). The same fields are
returned by `POST /dating/contacts/sync`.

- **`emptyStateCode` is the source of truth for the "From Your Contacts" empty
  state** — never show "No contacts found on Diaspora Sync yet" just because
  `matchedCount === 0`:
  - `CONTACTS_FOUND`: render `matches` and `banner`.
  - `ALL_CONTACTS_FILTERED_BY_GENDER`: contacts **are** on Diaspora Sync, but
    they are the same gender as the viewer (or have no gender set), so the
    dating rule hides them. Render `banner` plus a **See in People** action
    calling `GET /dating/contacts/matches?scope=people` (or
    `GET /contacts/suggestions`).
  - `NO_CONTACTS_ON_APP`: render "No contacts found on Diaspora Sync yet.
    Invite them to join." with `invite`.
- `contactsOnAppCount` still counts **every** synced contact on the platform,
  regardless of gender, and `filteredByGenderCount` is the number hidden by the
  dating gender rule (`contactsOnAppCount - matchedCount` in the dating view).
- Contacts whose gender is unset are hidden from the dating list but appear in
  the `people` view.
- The community discovery endpoint
  (`GET /community/connections/discover`) is **not** gender-restricted: it is
  for friends, family, and business contacts and returns no dating fields.
- If the viewer's gender is unset, the dating list returns no matches.

If your app has a "People" tab that should still show everyone, pass
`scope=people` explicitly. Otherwise no client change is needed beyond
expecting fewer rows.

---

## 9. Gender is frozen once the dating application is approved

After `DatingApplication.status` becomes `APPROVED`, the member's gender can no
longer change. This applies to:

- `PATCH /profile/account`
- `POST /dating/profile/init`
- `PATCH /dating/profile`
- ID-card gender confirmation

Details:

- Re-saving the **same** value is allowed (mirror sync); a **different** value is
  refused.
- While the application is `PENDING`, `NEEDS_INFO`, `REJECTED`, or `FLAGGED`,
  gender stays editable.
- A confirmed ID card locks gender independently of dating approval.
- If gender was unset at approval, the member may set it once; it locks after
  that.

The refusal is `409`:

```json
{
  "success": false,
  "error": {
    "code": "GENDER_LOCKED",
    "message": "Gender is locked and cannot be changed.",
    "lockedGender": "MALE"
  }
}
```

Render `error.message` and, if useful, show `lockedGender`. Do not offer an edit
control once a `409` is returned.

---

## 10. Verification uploads (selfie + documents)

Submitting a verification card is a fast DB write; the long wait is the file
transfer. The flow uploads the face image and both document sides as three
separate, sequential `POST /upload` calls.

### Existing upload endpoint

```
POST /upload    Authorization: Bearer <token>    multipart/form-data
```

- Field name: `image` (one file per request).
- Max 10 MB; JPEG/JPG/PNG/WEBP/HEIC/HEIF/GIF/BMP/TIFF/PDF.
- Returns `{ url, publicId, format, size }`.

### New: direct Cloudinary upload (faster)

```
POST /upload/signature    Authorization: Bearer <token>
```

```json
{
  "cloudName": "your-cloud",
  "apiKey": "1234567890",
  "uploadUrl": "https://api.cloudinary.com/v1_1/your-cloud/auto/upload",
  "params": {
    "timestamp": 1766400000,
    "folder": "dagh/uploads",
    "allowed_formats": "jpg,jpeg,png,webp,heic,heif,pdf"
  },
  "signature": "..."
}
```

Post the file directly to `uploadUrl` with `file`, `api_key`, every entry of
`params` **unchanged**, and `signature`. This skips the API server in the byte
path and lets several files upload at once. Use the returned `secure_url` as
`storageKeyFront` / `storageKeyBack` / `selfieStorageKey`.

The response also includes `expiresAt` and `maxFileSizeBytes`. The same
signature can be reused for several files until it expires, so request it once
and upload all three verification files in parallel.

### Recommended upload strategy

1. **Compress first:** longest edge ~1600px, JPEG/WebP quality ~80. This is the
   single biggest win (a 5 MB photo becomes a few hundred KB).
2. **Upload in parallel**, not one after another:
   ```ts
   const [selfie, front, back] = await Promise.all([upload(a), upload(b), upload(c)]);
   ```
3. **Retry per file** and show per-file progress instead of one blocking
   spinner.
4. Do not set `Content-Type` on multipart requests; the runtime adds the
   boundary.

`POST /verification/cards` (or the older `/verification/bio_profile_url` +
`/verification/bio_document_urls`) only needs the resulting URLs, so these
changes need no server-side flow change. Both endpoints also accept optional
client-extracted card metadata in the same submission (see
[`verification-flow.md`](./verification-flow.md) and
[`verification-card-vault.md`](./verification-card-vault.md)); there is no
separate OCR call, and document numbers/MRZ are stored as hashes only.

---

## 11. Community property: rent & land

Rent and land are now reachable from the community surface. They are the same
verified listings as `/listings`, just grouped under community.

```
GET /community/listings?type=RENT&region=Greater%20Accra
GET /community/listings?kind=LAND
GET /community/listings?type=LEASE&kind=LAND
GET /community/listings/:id
```

Auth: none.

### Two different dimensions

| Field  | Meaning         | Values                                                                  |
| ------ | --------------- | ----------------------------------------------------------------------- |
| `type` | The transaction | `SALE`, `RENT`, `LEASE`                                                 |
| `kind` | The asset       | `LAND`, `RESIDENTIAL`, `COMMERCIAL`, `INDUSTRIAL`, `MIXED_USE`, `OTHER` |

So a rental is `type=RENT` (or `LEASE`), a land parcel is `kind=LAND`, and land
for rent is both. `kind` defaults to `OTHER` for older rows.

### List

Query params: `type`, `kind`, `region`, `q` (title/description/region), `limit`
(1–100, default 20), `offset`.

```json
{
  "success": true,
  "data": {
    "rows": [
      {
        "id": "listing-1",
        "type": "RENT",
        "kind": "RESIDENTIAL",
        "title": "2-bedroom in Osu",
        "priceGhs": "4500.00",
        "currency": "GHS",
        "region": "Greater Accra",
        "status": "VERIFIED",
        "rentAdvanceMonths": 6,
        "statutoryAdvanceCapMonths": 6,
        "utilityMetersSeparated": true,
        "landlordIdVerified": true,
        "ghanaPostGps": "GA-123-4567",
        "badge": "LAWYER_REVIEWED",
        "owner": { "id": "u1", "fullName": "Ama Mensah" }
      }
    ],
    "total": 1
  }
}
```

Only `VERIFIED` rows are returned, and `status` cannot be overridden on this
surface.

### Detail

`GET /community/listings/:id` adds `verificationStates`:

```json
{
  "ownerIdVerified": true,
  "sitePlanAndCoordinatesChecked": true,
  "gelisSearchStatus": "GELIS_CLEAR",
  "gelisSearchClear": true,
  "encumbranceFound": false,
  "lawyerReviewed": true,
  "badge": "LAWYER_REVIEWED"
}
```

Anything not verified returns `404`. Use these flags for the badges described in
the Module 3 blueprint (owner ID, site plan/coordinates, GELIS clearance, lawyer
review).

Creating, submitting, and requesting due diligence still use the existing
`/listings` endpoints (verified members only).
