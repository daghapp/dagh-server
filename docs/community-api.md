# Community Module — Frontend API Reference

Reference for the **Community** feature: the gated YouTube video feed, the
"Subscribe to Unlock" flow, and the access model every screen shares.

Everything here is served under the `/community` prefix. The backend code lives
in `src/routes/community.routes.ts`, `src/modules/community/`,
`src/services/community.service.ts` and `src/services/channel-access.service.ts`.

> For credential/channel setup and the app UX design, see
> [`youtube-video-feed-setup.md`](./youtube-video-feed-setup.md). This document is
> the **wire contract**: endpoints, payload shapes, fields, error codes and the
> access rules.
>
> For the wider Module 3 integration (membership, card vault, posts, property,
> webinars, events), see
> [`frontend-module3-guide.md`](./frontend-module3-guide.md). For which
> verification gates apply where, see
> [`verification-inventory.md`](./verification-inventory.md).

---

## Contents

1. [Base URL, auth and headers](#1-base-url-auth-and-headers)
2. [Response envelope](#2-response-envelope)
3. [The access model (read this first)](#3-the-access-model-read-this-first)
4. [The video card payload](#4-the-video-card-payload)
5. [Endpoint reference](#5-endpoint-reference)
6. [Error codes](#6-error-codes)
7. [Realtime: `community.access.changed`](#7-realtime-communityaccesschanged)
8. [Recommended integration flows](#8-recommended-integration-flows)
9. [Analytics rules](#9-analytics-rules)
10. [iOS exemption](#10-ios-exemption)
11. [Admin endpoints](#11-admin-endpoints)
12. [Gotchas](#12-gotchas)

---

## 1. Base URL, auth and headers

| Item | Value |
| --- | --- |
| Base path | `/community` (e.g. `https://<api>/community`) |
| Auth | `Authorization: Bearer <access token>` on every user and admin route |
| Content type | `application/json` |

The one route that is **public** is `GET /community/youtube/callback` (the
Google OAuth redirect target). It is opened by a browser, not the app, and
redirects back to the app's deep link.

### `X-Client-Platform` header

Send the client platform on every Community request:

```
X-Client-Platform: ios | android | web
```

The server also accepts a body `platform` field and falls back to the
`User-Agent`. This header decides whether the subscription gate applies:

- **`ios`** → exempt from the gate (App Store guideline 3.2.2). Content is
  served without a YouTube subscription; see [section 10](#10-ios-exemption).
- **`android`, `web`, `unknown`** → the gate applies.

Omitting the header does **not** opt a client out of the gate — an unknown
platform keeps it.

---

## 2. Response envelope

Every JSON response uses one envelope (`src/helpers/response.ts`).

**Success**

```json
{ "success": true, "data": { }, "message": "optional" }
```

**Error**

```json
{ "success": false, "error": "string or { code, message, ... }" }
```

**Paginated** (the feed, and admin lists)

```json
{
  "success": true,
  "data": [ ],
  "pagination": { "total": 0, "page": 1, "limit": 20, "totalPages": 0 },
  "meta": { },
  "message": "optional"
}
```

`error` is sometimes a plain string and sometimes an object such as
`{ "code": "...", "message": "..." }`. Branch on `error.code` when it is present,
otherwise on the HTTP status.

Community responses that vary by user are marked
`Cache-Control: private, no-store, max-age=0`. Do not cache them in a shared
cache; the app may keep its own copy.

---

## 3. The access model (read this first)

Access is decided **once, per channel, per user** by the server. The app never
derives it from individual videos.

A YouTube subscription is to a **channel**, so:

- one decision opens (or locks) **every** card in the feed, including videos
  published after the user subscribed;
- the same decision object is returned by the feed, the single-card read,
  `my-unlocks`, `unlock` and `status` — they cannot disagree with each other;
- **per-video unlock rows are analytics only.** A non-empty `unlocks` list, or
  `isUnlocked: true` on one card, does **not** mean the feed is open. Branch on
  `hasChannelAccess` / `access`.

### The `access` snapshot

The canonical decision object (`ChannelAccessSnapshot`):

| Field | Type | Meaning |
| --- | --- | --- |
| `channelId` | string | The channel checked. `""` when none is configured or the platform is exempt. |
| `status` | enum | See [status values](#status-values). |
| `hasChannelAccess` | boolean | `true` only for `SUBSCRIBED` with a live lease. **Does not include the iOS exemption.** |
| `verifiedAt` | ISO string \| null | Last completed check (positive or negative). Also the `unlockedAt` a card reports. |
| `accessExpiresAt` | ISO string \| null | Expiry of the current positive lease. |
| `accessVersion` | number | Monotonic. Order two responses/events by this; apply only the newest. |
| `requiresGoogleConnection` | boolean | User must (re)connect Google before anything can unlock. |
| `reason` | enum \| null | Why access is not open, for copy. `null` when open. See [reasons](#reasons). |
| `gateExempt` | boolean? | Present/true when platform policy means the gate does not apply at all (iOS). This is **not** a subscription verdict. |

#### Status values

| `status` | Meaning | What the user should do |
| --- | --- | --- |
| `SUBSCRIBED` | Confirmed subscription. Access only while the lease is live (`hasChannelAccess: true`). | Nothing. |
| `NOT_SUBSCRIBED` | A completed check said no. | Subscribe, then re-check. |
| `NOT_CONNECTED` | No Google link yet, or never checked. | Connect Google. |
| `REAUTH_REQUIRED` | A link exists but cannot answer (revoked, missing scope, unreadable credential). | Reconnect Google. |
| `CHECK_FAILED` | The check could not complete. **Not** an unsubscribe. | Retry. Do not tell the user they unsubscribed. |

#### Reasons

| `reason` | Copy hint |
| --- | --- |
| `GOOGLE_NOT_CONNECTED` | "Connect your Google account to unlock." |
| `REAUTHORIZATION_REQUIRED` | "Reconnect Google." |
| `VERIFICATION_UNAVAILABLE` | "We couldn't check right now. Try again." |
| `NOT_SUBSCRIBED` | "Subscribe to the channel to unlock." |
| `LEASE_EXPIRED` | Stale positive; a retry will re-check. |
| `VERIFICATION_NOT_CONFIGURED` | "This feature isn't set up on this server." (not the user's fault) |

### How to branch (summary)

```
content is open  =  access.gateExempt === true  OR  access.hasChannelAccess === true
```

Several responses already give you that combined boolean at the top level as
`hasChannelAccess` (feed `meta`, `my-unlocks`, `unlock`, `status`). On those,
use it directly. `access.hasChannelAccess` is always the **factual**
subscription verdict and stays `false` on an exempt iOS client.

Use `accessVersion` to ignore stale responses/events:

```
if (incoming.accessVersion >= current.accessVersion) apply(incoming)
```

The server re-checks a lapsed lease before answering, so a user who
unsubscribed is locked on the next request rather than later. A live lease is
reused and costs no YouTube quota.

---

## 4. The video card payload

Returned by `GET /community/videos`, `GET /community/videos/:videoId`, and (with
access fields) by the other user endpoints.

| Field | Type | Locked | Unlocked | Notes |
| --- | --- | --- | --- | --- |
| `id` | string | ✓ | ✓ | The internal card id (same value as `videoId`). |
| `videoId` | string | ✓ | ✓ | **The internal card id.** Alias of `id`; use as `:videoId` in paths. |
| `title` | string | ✓ | ✓ | |
| `description` | string | ✓ | ✓ | |
| `teaserUrl` | string | ✓ | ✓ | Clipped preview embed URL (bounded by `start`/`end`). Never the full video. |
| `previewStartSeconds` | int | ✓ | ✓ | Offset the preview starts at. |
| `previewDurationSeconds` | int | ✓ | ✓ | Preview length (default 30). |
| `thumbnailUrl` | string | ✓ | ✓ | |
| `viewCount` | int | ✓ | ✓ | YouTube public views (0 = unwatched or never synced). |
| `likeCount` | int | ✓ | ✓ | YouTube public likes. |
| `channel` | object | ✓ | ✓ | Subscribe links (see below). |
| `publishedAt` | ISO string | ✓ | ✓ | Publication date (also the default sort key). |
| `isUnlocked` | boolean | `false` | `true` | Reflects the page-level decision. |
| `requiresSubscription` | boolean | `true` | `false` | `!isUnlocked`. |
| `unlockedAt` | ISO \| null | `null` | ISO | The subscription confirmation time (or null for exempt). |
| `youtubeVideoId` | string | **omitted** | ✓ | Withheld until unlocked. |
| `watchUrl` | string | **omitted** | ✓ | Full-length **embed** URL. |
| `watchAppUrl` | string | **omitted** | ✓ | `vnd.youtube://` deep link for "Watch on YouTube". |
| `watchWebUrl` | string | **omitted** | ✓ | Web fallback for `watchAppUrl`. |

**The full-length fields are omitted, not null,** while locked. Do not assume
they exist: guard on `isUnlocked` (or on the field itself) before opening a
video. `teaserUrl` + `thumbnailUrl` are always there so a locked card can still
be sampled.

### `channel` object

Where to send the user to subscribe. Identical on every card; resolve it from
the server, never hardcode a handle.

```json
{
  "channelId": "UC...",
  "handle": "@diasporaaffairsgh",
  "subscribeUrl": "https://www.youtube.com/@diasporaaffairsgh",
  "appUrl": "vnd.youtube://channel/UC..."
}
```

- `handle` includes the leading `@`.
- `appUrl` can be `null` (e.g. handle-only config, since the deep-link scheme
  has no handle form) → fall back to `subscribeUrl`.
- All four can be `null` when no channel is configured. Handle that state; do
  not assume a link exists.
- These links open the channel page. The user still taps Subscribe; YouTube has
  no link that subscribes for them.

### Preferred deep links

- **Subscribe** → `channel.appUrl`, else `channel.subscribeUrl`.
- **Watch full video** → `watchAppUrl`, falling back to `watchWebUrl` if the
  deep link cannot be opened.

Do not assemble `vnd.youtube://...` from `youtubeVideoId` yourself. The server
builds them so the scheme knowledge is not duplicated in the client.

---

## 5. Endpoint reference

Every route is mounted under `/community` (`src/server.ts`). All user and admin
routes require `Authorization: Bearer <access token>`; the only public one is
the OAuth callback.

| Method | Path | Auth | Purpose | Details |
| --- | --- | --- | --- | --- |
| `GET` | `/videos` | Bearer | Paginated feed cards, gated by one access snapshot | [5.1](#51-feed) |
| `GET` | `/videos/:videoId` | Bearer | One card with the same access decision | [5.2](#52-single-video) |
| `GET` | `/my-unlocks` | Bearer | Channel access + per-video analytics on launch | [5.3](#53-my-unlocks-rehydrate-on-launch) |
| `POST` | `/videos/:videoId/interact` | Bearer | Append-only analytics event | [5.4](#54-log-an-interaction) |
| `POST` | `/videos/:videoId/unlock` | Bearer | Report/confirm the current verdict; `403` if not subscribed | [5.5](#55-unlock-confirmreport-a-decision) |
| `POST` | `/videos/:videoId/subscribe-intent` | Bearer | Record intent, return Google + channel links | [5.6](#56-subscribe-intent-the-subscribe-to-unlock-button) |
| `POST` | `/youtube/verify` | Bearer | Explicit re-check without a consent screen | [5.10](#510-explicit-re-check-i-have-subscribed-connect-again) |
| `GET` | `/youtube/status/:videoId` | Bearer | Access snapshot + per-card analytics | [5.9](#59-status-for-one-card-poll) |
| `GET` | `/youtube/start/:videoId` | Bearer | Legacy OAuth start (no intent event) | [5.7](#57-start-verification-legacy--re-run) |
| `GET` | `/youtube/callback` | Public | Google redirect target; commits the verdict | [5.8](#58-oauth-callback-public) |
| `GET` | `/videos/:videoId/analytics` | Admin | Interaction and YouTube counters | [11](#11-admin-endpoints) |
| `POST` | `/admin/videos` | Admin | Create a card | [11](#11-admin-endpoints) |
| `PUT` | `/admin/videos/:videoId` | Admin | Edit a card | [11](#11-admin-endpoints) |
| `DELETE` | `/admin/videos/:videoId` | Admin | Soft-delete (unpublish) | [11](#11-admin-endpoints) |
| `POST` | `/admin/sync-youtube` | Admin | Pull latest uploads and counters | [11](#11-admin-endpoints) |
| `GET` | `/admin/youtube-grants` | Admin | List channel access records | [11](#11-admin-endpoints) |
| `POST` | `/admin/youtube-grants/:userId/revoke` | Admin | Manually revoke a user's access | [11](#11-admin-endpoints) |
| `POST` | `/admin/youtube-grants/re-encrypt` | Admin | Re-seal legacy refresh tokens | [11](#11-admin-endpoints) |

Session bootstrap is outside this router: `POST /auth/login` and
`POST /auth/refresh-token` return `user.communityAccess` with the same snapshot.

### 5.1 Feed

```http
GET /community/videos?page=1&limit=20&sort=newest
```

Auth: Bearer.

| Query | Type | Default | Notes |
| --- | --- | --- | --- |
| `page` | int | `1` | |
| `limit` | int | `20` | Max `50`. |
| `sort` | `newest` \| `most_watched` \| `most_liked` | `newest` | Case-insensitive. Unknown values fall back to `newest` (no error). |

Response (`data` = cards, `pagination` and `meta` at the top level):

```json
{
  "success": true,
  "data": [ { "videoId": "...", "isUnlocked": false, "...": "..." } ],
  "pagination": { "total": 42, "page": 1, "limit": 20, "totalPages": 3 },
  "meta": {
    "hasChannelAccess": false,
    "gateExempt": false,
    "access": { "status": "NOT_SUBSCRIBED", "hasChannelAccess": false, "...": "..." },
    "sort": "NEWEST"
  },
  "message": "Community videos retrieved"
}
```

`meta`:

- `hasChannelAccess` — the combined open flag for this page (subscription **or**
  platform exemption). Hide every "Subscribe" CTA at once when `true`.
- `gateExempt` — `true` on iOS. Distinguishes "open by policy" from "subscribed".
- `access` — the full snapshot the page was built from. Apply it to the whole
  page; do not re-decide per card.
- `sort` — the ordering actually applied (`NEWEST`, `MOST_WATCHED`,
  `MOST_LIKED`), reflecting any fallback.

The counts behind `most_watched` / `most_liked` are on every card
(`viewCount` / `likeCount`), so sort tabs need no extra request. Ties break by
publication date then id, so paging a sorted feed never repeats or drops a card.

### 5.2 Single video

```http
GET /community/videos/:videoId
```

`:videoId` accepts the **internal card id** or the **YouTube video id**.

Response: `data` is one card with an `access` snapshot spread alongside its
fields:

```json
{
  "success": true,
  "data": {
    "videoId": "...",
    "isUnlocked": true,
    "channel": { "...": "..." },
    "access": { "status": "SUBSCRIBED", "hasChannelAccess": true, "...": "..." }
  }
}
```

`404` if the video is unknown or unpublished.

### 5.3 My unlocks (rehydrate on launch)

```http
GET /community/my-unlocks
```

Response:

```json
{
  "success": true,
  "data": {
    "hasChannelAccess": true,
    "gateExempt": false,
    "access": { "...": "..." },
    "unlocks": [
      { "videoId": "...", "unlockedAt": "2026-11-02T09:14:00.000Z" }
    ]
  }
}
```

- `unlocks` is **analytics** (which cards this user converted on). It is not
  what decides access; a non-empty list does not mean the feed is open.
- Branch on `access` / `hasChannelAccess`. When `hasChannelAccess` is `true`,
  treat the whole feed as open and ignore the per-video list for gating.

### 5.4 Log an interaction

```http
POST /community/videos/:videoId/interact
Content-Type: application/json

{ "action": "PREVIEW_CLIP", "durationMs": 12400 }
```

| Field | Required | Notes |
| --- | --- | --- |
| `action` | yes | `SUBSCRIBE_INTENT` \| `PREVIEW_CLIP` \| `WATCH_FULL_VIDEO` \| `UNLOCK` |
| `durationMs` | no | Non-negative integer (ms). Client-reported watch time. |

Response: `{ "success": true, "data": { "logged": true, "durationMs": 12400 } }`.

Fire-and-forget is fine. See [section 9](#9-analytics-rules) for what **not** to
log.

### 5.5 Unlock (confirm/report a decision)

```http
POST /community/videos/:videoId/unlock
```

Idempotent. This does **not** grant on a tap: it re-checks the subscription
(same gate as a read) and reports the result. Call it after the OAuth round-trip
to observe the decision.

Success:

```json
{
  "success": true,
  "data": {
    "isUnlocked": true,
    "unlockedAt": "2026-11-02T09:14:00.000Z",
    "hasChannelAccess": true,
    "gateExempt": false,
    "access": { "...": "..." }
  }
}
```

No positive verdict → `403`:

```json
{
  "success": false,
  "error": {
    "code": "SUBSCRIPTION_REQUIRED",
    "message": "Subscribe to the channel to unlock this video",
    "reason": "NOT_SUBSCRIBED",
    "access": { "...": "..." }
  }
}
```

Do not treat a `200` as the only way to become unlocked, and do not loop on the
`403`: re-run the subscribe/OAuth flow instead.

### 5.6 Subscribe intent (the "Subscribe to Unlock" button)

```http
POST /community/videos/:videoId/subscribe-intent
```

The single call behind the locked card's subscribe button. It records the
`SUBSCRIBE_INTENT` funnel event **and** returns everything needed to continue in
one round-trip.

Success:

```json
{
  "success": true,
  "data": {
    "videoId": "canonical-card-uuid",
    "authUrl": "https://accounts.google.com/o/oauth2/v2/auth?...",
    "channel": {
      "channelId": "UC...",
      "handle": "@diasporaaffairsgh",
      "subscribeUrl": "https://www.youtube.com/@diasporaaffairsgh",
      "appUrl": "vnd.youtube://channel/UC..."
    }
  }
}
```

- `videoId` is the canonical internal id (even if you sent a YouTube id).
- `authUrl` is a Google authorization URL. Open it in a browser/web view so the
  user can grant read-only YouTube access.
- `503 YOUTUBE_VERIFICATION_NOT_CONFIGURED` when the server cannot check
  subscriptions (no OAuth client or no channel). It unlocks nothing. Show the
  channel links (if you cached them from the feed card) and do not pretend it
  succeeded.

Do **not** also call `/interact` with `SUBSCRIBE_INTENT`; this endpoint already
logged it. Double-counting shrinks the conversion rate.

### 5.7 Start verification (legacy / re-run)

```http
GET /community/youtube/start/:videoId
```

Same as subscribe intent **minus** the funnel event. Use it only to re-run the
OAuth flow without recording a new intent (e.g. after a cancelled consent
screen). Response: `{ authUrl, expiresIn: 900, channel }`. `503` if
unconfigured.

### 5.8 OAuth callback (public)

```http
GET /community/youtube/callback?code=...&state=...
```

Google's redirect target; opened in the browser, not by the app. On completion
it redirects to `YOUTUBE_VERIFY_RETURN_URL` (the app deep link; default
`diasporansync://youtube/verify`, configurable).

Success redirect query:

```
subscribed=true
videoId=<card id>
sessionId=<session that started the flow>
status=SUBSCRIBED
accessVersion=<n>
hasChannelAccess=true
```

Failure redirect query (always `subscribed=false`):

```
code=CONSENT_DENIED | INVALID_STATE | GOOGLE_ACCOUNT_MISMATCH
   | GOOGLE_EMAIL_UNVERIFIED | YOUTUBE_VERIFICATION_NOT_CONFIGURED
   | VERIFICATION_UNAVAILABLE | IDENTITY_NOT_VERIFIED | VERIFICATION_FAILED
videoId=...     (when known)
sessionId=...   (when known)
```

> **Every query param is a hint.** The deep link can be replayed, edited, or
> opened cold. After returning, fetch authenticated status
> (`GET /community/youtube/status/:videoId` or `GET /community/my-unlocks`)
> before unlocking anything. `subscribed=true` in a URL bar is not evidence.

### 5.9 Status for one card (poll)

```http
GET /community/youtube/status/:videoId
```

`:videoId` accepts either id. Call on launch, on resume, and while Community is
visible.

```json
{
  "success": true,
  "data": {
    "videoId": "canonical-card-uuid",
    "isUnlocked": true,
    "unlockedAt": "2026-11-02T09:14:00.000Z",
    "via": "CHANNEL",
    "hasChannelAccess": true,
    "gateExempt": false,
    "access": { "...": "..." },
    "recheckAfterSeconds": 60
  }
}
```

- `isUnlocked` / `unlockedAt` / `via` (`CHANNEL` | `PLATFORM` | `null`) are
  informational. **Do not gate playback on `isUnlocked`**; use
  `hasChannelAccess` or `access`.
- `hasChannelAccess` here is the combined flag (includes exemption).
  `access.hasChannelAccess` is the factual verdict.
- `recheckAfterSeconds` is the suggested poll interval while active (default
  60).
- Re-checks a lapsed lease in this same response, so a cancelled subscriber is
  locked here.

### 5.10 Explicit re-check ("I have subscribed, connect again")

```http
POST /community/youtube/verify
```

No body. Re-asks YouTube whether the calling user is subscribed, using the
Google link already stored for their account. This is the cheapest way for a
non-subscriber who has just subscribed to get a new verdict: it needs no consent
screen, because the refresh token is already theirs.

It always answers `200` for a completed check, even when the answer is "no" or
"could not find out":

```json
{
  "success": true,
  "data": {
    "channelId": "UC...",
    "status": "SUBSCRIBED",
    "hasChannelAccess": true,
    "verifiedAt": "2026-11-02T09:14:00.000Z",
    "accessExpiresAt": "2026-11-02T09:15:00.000Z",
    "accessVersion": 42,
    "requiresGoogleConnection": false,
    "reason": null,
    "recheckAfterSeconds": 60
  }
}
```

- `status` may be `SUBSCRIBED`, `NOT_SUBSCRIBED`, `NOT_CONNECTED`,
  `REAUTH_REQUIRED` or `CHECK_FAILED`. Only `SUBSCRIBED` with an unexpired
  `accessExpiresAt` means access.
- Compare `accessVersion` before applying: a slower, older response must not
  overwrite a newer revocation.
- `429 RATE_LIMITED` (per user, 60 requests / 15 minutes) means back off; the
  server's `recheckAfterSeconds` is the intended cadence.
- `503 YOUTUBE_VERIFICATION_NOT_CONFIGURED` means the deployment cannot check
  subscriptions at all.

---

## 6. Error codes

HTTP status is always meaningful; `error.code` is present on some routes.

| Status | `error.code` | Where | Meaning / what to do |
| --- | --- | --- | --- |
| `400` | `INVALID_ACTION` | `/interact` | `action` is not one of the four values. |
| `400` | `INVALID_DURATION` | `/interact` | `durationMs` is not a non-negative integer. |
| `401` | — | all protected | Missing/expired token. Refresh or re-auth. |
| `403` | `SUBSCRIPTION_REQUIRED` | `/unlock` | No positive verdict. Read `error.reason`; re-run the subscribe flow. |
| `403` | — | admin routes | Not an admin / missing permission. |
| `404` | `VIDEO_NOT_FOUND` | `/interact`, `/unlock` | Unknown or unpublished video. |
| `404` | — | card/status/analytics | Video not found. |
| `409` | `DUPLICATE_VIDEO_ID` | admin create | This YouTube id already exists. |
| `503` | `YOUTUBE_VERIFICATION_NOT_CONFIGURED` | `subscribe-intent`, `youtube/start` | Server cannot verify. Unlocks nothing. |
| `503` | `YOUTUBE_NOT_CONFIGURED` | admin sync | `YOUTUBE_API_KEY` missing. |
| `502` | `YOUTUBE_API_ERROR` | admin sync | YouTube API rejected the call. |
| `500` | — | any | Server error. Retry with backoff. |

---

## 7. Realtime: `community.access.changed`

When a re-check changes a user's access, the server emits
`community.access.changed` to **that user's other connected sessions** (Socket.IO
room `user:<id>`). The session that caused the check already has the answer in
its HTTP response.

Payload:

```json
{
  "type": "community.access.changed",
  "channelId": "UC...",
  "hasChannelAccess": false,
  "status": "NOT_SUBSCRIBED",
  "accessVersion": 12,
  "verifiedAt": "2026-11-02T09:14:00.000Z",
  "accessExpiresAt": null,
  "requiresGoogleConnection": false,
  "reason": "NOT_SUBSCRIBED"
}
```

Rules:

- Apply it only if `accessVersion` is **newer** than what you already hold.
  Arrival order is not freshness; a request started before a revocation can
  finish after it.
- Use it to update UI (hide/show CTAs, lock an open player) and to fill copy
  from `reason`.
- **It is an optimization, not a guarantee.** It cannot reach an offline or
  backgrounded client. Keep polling status / honouring the lease; a client that
  only listens for this event is not correct.

---

## 8. Recommended integration flows

### App launch / resume

1. `GET /community/my-unlocks` → persist `access`, `hasChannelAccess`.
   If `true`, render the feed as open and skip per-video gating.
2. Optionally `GET /community/youtube/status/:videoId` for the card in focus.
3. Subscribe to `community.access.changed`; on receipt, compare
   `accessVersion` before applying.

### Feed

1. `GET /community/videos?sort=...`.
2. Apply `meta.access` to the whole page.
3. Locked card → "Subscribe to Unlock" + "Preview Clip".
   Unlocked card → "Watch Full Video on YouTube" (`watchAppUrl` →
   `watchWebUrl`).

### Preview → end-of-preview CTA

1. Play `teaserUrl`; stop locally at
   `previewStartSeconds + previewDurationSeconds` (belt-and-braces with the
   embed's `end`).
2. Log `PREVIEW_CLIP` (optionally with `durationMs` on dismiss).
3. Show the CTA on the player's `ended` event (not a timer), persistent, with
   re-entry guarded:
   - `isUnlocked` → log `WATCH_FULL_VIDEO`, open `watchAppUrl`/`watchWebUrl`.
   - locked → run the subscribe flow below.

### Subscribe / unlock

1. `POST /community/videos/:videoId/subscribe-intent`
   → `{ authUrl, channel }`.
2. Open `channel.appUrl` (fallback `subscribeUrl`) so the user can subscribe,
   and open `authUrl` to connect Google. On `503`, show the channel links and
   stop (the server cannot verify).
3. Browser → Google consent → `/community/youtube/callback` → redirect to the
   app deep link.
4. Back in the app, **re-read** `GET /community/youtube/status/:videoId` (or
   `/my-unlocks`) and ignore the deep-link query as evidence. If the user
   subscribed after the last check and you need a guaranteed fresh answer, call
   `POST /community/youtube/verify` instead (no consent screen; rate limited).
5. Optionally `POST /community/videos/:videoId/unlock` to observe the decision.
   On `403 SUBSCRIPTION_REQUIRED`, read `reason` and offer retry / reconnect /
   subscribe accordingly.

---

## 9. Analytics rules

Valid `/interact` actions: `PREVIEW_CLIP`, `WATCH_FULL_VIDEO`, `UNLOCK`,
`SUBSCRIBE_INTENT`.

- **`SUBSCRIBE_INTENT` is logged by `subscribe-intent`.** Do not also send it to
  `/interact`. It is the denominator of `conversionRate`; double-counting makes
  the rate look worse than it is.
- **`UNLOCK` is logged server-side** by the OAuth callback on a positive
  verdict. Do not log it from the app.
- Log `PREVIEW_CLIP` once when the preview opens; send `durationMs` on dismiss
  to measure drop-off.
- Log `WATCH_FULL_VIDEO` when the user taps through to YouTube.
- Log at the tap, not at the end of the video.

Admin analytics (`GET /community/videos/:videoId/analytics`) report in-app
interaction counts, `totalUnlocks`, `conversionRate`, watch-time totals, and the
channel-wide YouTube `viewCount`/`likeCount`/`statsSyncedAt` separately.

---

## 10. iOS exemption

App Store guideline 3.2.2 forbids requiring an action outside the app (like
subscribing on YouTube) before content is accessible, so **iOS clients are not
gated**.

When the request is identified as iOS:

- the feed returns full video fields (`youtubeVideoId`, `watch*Url`, …) with
  `meta.gateExempt: true` and `meta.hasChannelAccess: true`;
- `meta.access.hasChannelAccess` stays `false` and `status` stays
  `NOT_CONNECTED` — no subscription is claimed or recorded;
- `/unlock` succeeds without writing a conversion row.

So on iOS: `hasChannelAccess` (top level) is `true` but
`access.hasChannelAccess` is `false`. That is expected. If you need one flag,
use the top-level `hasChannelAccess` or
`access.gateExempt || access.hasChannelAccess`.

The platform comes from `X-Client-Platform` (body `platform`, then
`User-Agent` fallback). Unknown platforms keep the gate.

---

## 11. Admin endpoints

All require a Bearer admin token with `SETTINGS.FULL` permission. Not needed for
the normal app; included for the console.

### 11.1 Analytics for one video

```http
GET /community/videos/:videoId/analytics
```

`:videoId` is the internal card UUID (not the YouTube id). Response `data`:

| Field | Meaning |
| --- | --- |
| `videoId`, `title` | The card. |
| `interactions` | Counts keyed by `SUBSCRIBE_INTENT`, `PREVIEW_CLIP`, `WATCH_FULL_VIDEO`, `UNLOCK`. |
| `totalUnlocks` | Per-video unlock rows (analytics attribution). |
| `youtube` | `{ viewCount, likeCount, statsSyncedAt }` from the last channel sync. |
| `conversionRate` | `totalUnlocks / SUBSCRIBE_INTENT` (`0` when there were no intents). |
| `totalWatchTimeMs`, `avgWatchTimeMs` | Sum/average of client-reported `durationMs`; `null` when none was reported. |

Errors: `404` unknown card, `403` non-admin.

### 11.2 Create a card

```http
POST /community/admin/videos
```

```json
{
  "title": "string",
  "description": "string",
  "teaserUrl": "https://www.youtube.com/embed/ID?start=0&end=30",
  "thumbnailUrl": "string",
  "youtubeVideoId": "string",
  "previewStartSeconds": 0,
  "previewDurationSeconds": 30,
  "isPublished": true,
  "viewCount": 0,
  "likeCount": 0
}
```

`teaserUrl` must be the **clipped** preview, never the full-length video.
Returns `201` with the created card. `409 DUPLICATE_VIDEO_ID` when the YouTube id
already exists; `422` for other rejected input.

### 11.3 Update a card

```http
PUT /community/admin/videos/:videoId
```

Accepts any subset of `title`, `description`, `teaserUrl`, `thumbnailUrl`,
`previewStartSeconds`, `previewDurationSeconds`, `isPublished`. Returns `200`
with the updated card, or `404 VIDEO_NOT_FOUND`.

### 11.4 Unpublish a card

```http
DELETE /community/admin/videos/:videoId
```

Soft delete: sets `isPublished = false`. The card, its interactions and unlock
rows are kept. Returns `200` with `data: null`; `404` if unknown.

### 11.5 Sync the YouTube channel

```http
POST /community/admin/sync-youtube
```

Body (all optional): `{ channelId?, handle?, maxResults? }` with `maxResults`
1–20. Defaults come from `YOUTUBE_CHANNEL_ID` / `YOUTUBE_CHANNEL_HANDLE`.

Response `data`:

```json
{
  "channelId": "UC...",
  "fetched": 6,
  "created": 2,
  "updated": 4,
  "alreadyPresent": 4,
  "syncedAt": "2026-11-02T09:14:00.000Z",
  "cached": false
}
```

`alreadyPresent` is a deprecated alias of `updated`. Existing cards keep their
admin-edited content and soft-delete; only the YouTube counters refresh. A
Redis-backed cooldown (`YOUTUBE_SYNC_COOLDOWN_MS`, default 1 hour) makes repeat
calls return the cached summary (`cached: true`) without spending quota.

Errors: `400` invalid body, `502` YouTube API error, `503` YouTube API key or
channel not configured.

### 11.6 List channel access records

```http
GET /community/admin/youtube-grants?status=active&page=1&limit=25&q=user
```

| Query | Values | Default |
| --- | --- | --- |
| `status` | `active` (SUBSCRIBED with a live lease), `revoked`, `all` | `active` |
| `page` | int | `1` |
| `limit` | int, max `100` | `25` |
| `q` | case-insensitive email/name match | — |

Paginated `data`. Each row exposes `status`, `accessVersion`, `verifiedAt`,
`accessExpiresAt`, `revokedAt`, `revokedReason`, `googleSubject`, `googleEmail`,
`grantedScopes`, `hasRefreshToken`, `tokenEncrypted`, `unverifiable` and
`dueForRecheck`. Refresh tokens themselves are never returned.
`meta.summary` aggregates `active`, `revoked`, `unverifiable`, `unencrypted`,
`due` and `checkFailed`.

### 11.7 Manually revoke a user's access

```http
POST /community/admin/youtube-grants/:userId/revoke
```

Closes the record without asking YouTube (reason `MANUAL`), bumps
`accessVersion`, emits the access-change event and deletes that user's per-video
unlock rows. Returns `{ userId, revoked: true }`; `404` when the user has no
active record. Recoverable: a later OAuth connection revives the same row.

### 11.8 Re-seal legacy refresh tokens

```http
POST /community/admin/youtube-grants/re-encrypt
```

Idempotent backfill that encrypts any refresh token still stored in plaintext.
Returns a summary (`scanned`, `sealed`, …). Normally a no-op, since new writes
and successful re-checks already seal the token.

---

## 12. Gotchas

- **Omitted vs null.** Locked cards **omit** `youtubeVideoId`, `watchUrl`,
  `watchAppUrl`, `watchWebUrl`. Guard before use.
- **`id` and `videoId` are the same value.** Either works as the `:videoId`
  path param; prefer `videoId` in new code. `publishedAt` is the YouTube
  publication date and is also the default sort key.
- **Two `hasChannelAccess` values can differ on iOS** (top-level combined flag
  vs `access.hasChannelAccess` factual verdict). See section 10.
- **`unlocks` and per-card `isUnlocked` are analytics.** They never open the
  feed on their own; a confirmed unsubscribe deletes the per-video rows.
- **Order by `accessVersion`.** Ignore any response or event older than one you
  already applied.
- **`CHECK_FAILED` ≠ unsubscribed.** Show "retry", not "subscribe again".
- **`:videoId` accepts both ids**, so deep links from YouTube do not 404.
- **Do not cache** per-user responses in shared caches (server sets
  `private, no-store`).
