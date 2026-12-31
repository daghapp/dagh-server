# Module 3 Frontend Integration Guide

What the app can call today across the Community / Central Intelligence Hub
surfaces, and how to render the answers. Admin-console calls are called out
separately; the normal app does not need them.

Detailed contracts:

- [`community-api.md`](./community-api.md) — the `/community` YouTube feed.
- [`verification-card-vault.md`](./verification-card-vault.md) — ID cards, membership gate, gender lock.
- [`verification-inventory.md`](./verification-inventory.md) — which verification each module uses and where it is enforced.
- [`property-due-diligence.md`](./property-due-diligence.md) — title-search workflow.
- [`frontend-forums-comments-guide.md`](./frontend-forums-comments-guide.md) — forums and comments.
- [`community-module-3-blueprint-map.md`](./community-module-3-blueprint-map.md) — what is built vs still missing.

---

## 1. Connection basics

| Item | Value |
| --- | --- |
| Auth | `Authorization: Bearer <accessToken>` on every user route |
| Content type | `application/json` |
| Community platform header | `X-Client-Platform: ios \| android \| web` on `/community/*` requests |
| Per-user caching | Never cache these responses in a shared cache; the server sends `private, no-store` |

Every JSON response uses one envelope:

```json
{ "success": true, "data": {}, "message": "optional" }
{ "success": false, "error": "string or { code, message, ... }" }
```

Paginated lists put rows in `data` and the rest in `pagination`:

```json
{
  "success": true,
  "data": [],
  "pagination": { "total": 0, "page": 1, "limit": 20, "totalPages": 0 },
  "meta": {}
}
```

Do not branch on `message`; branch on HTTP status and `error.code` / `error.reason`.

---

## 2. The two access decisions

### 2.1 Membership: may this user publish or transact?

`requireVerified` guards posting, commenting, hosting, fundraising, property
listing and title searches. It accepts either the identity pipeline or a card in
the vault.

`GET /verification/cards/membership` returns the same decision for the UI:

```json
{
  "success": true,
  "data": {
    "canPublish": false,
    "identityStatus": "PENDING_REVIEW",
    "card": {
      "id": "uuid",
      "cardCode": "CRD-000124",
      "status": "PENDING_REVIEW",
      "gender": null,
      "isGenderLocked": false,
      "expiryDate": "2030-05-01T00:00:00.000Z"
    },
    "reason": "CARD_PENDING"
  }
}
```

| `reason` | What to show |
| --- | --- |
| `VERIFIED` | Nothing; allow the action. |
| `NO_IDENTITY` | "Verify your identity" CTA → identity or card upload. |
| `NOT_APPROVED` | "Verification is being reviewed." |
| `CARD_PENDING` | "Your ID is being reviewed." |
| `CARD_EXPIRED` | "Your ID has expired. Upload a new one." |
| `CARD_REVOKED` | "This verification was revoked. Contact support or reconnect." |

A gated write that fails returns:

```json
{
  "success": false,
  "error": {
    "code": "VERIFICATION_REQUIRED",
    "message": "Identity verification required",
    "action": "post",
    "status": "PENDING_REVIEW",
    "reason": "CARD_PENDING",
    "card": { "cardCode": "CRD-000124", "status": "PENDING_REVIEW" }
  }
}
```

Never optimistically enable a publish button from local state. Read
`membership` (or handle this 403) and render the matching CTA.

### 2.2 Channel access: may this user watch community videos?

Every `/community/*` response carries the canonical `access` object:

```json
{
  "channelId": "UC_TARGET_CHANNEL",
  "status": "SUBSCRIBED",
  "hasChannelAccess": true,
  "verifiedAt": "2026-09-30T12:00:00Z",
  "accessExpiresAt": "2026-09-30T12:01:00Z",
  "accessVersion": 42,
  "requiresGoogleConnection": false,
  "reason": null
}
```

Rules:

- Branch on `access.hasChannelAccess` / `hasChannelAccess`, not on per-card
  `isUnlocked` (analytics) or `unlocks` history.
- Apply only the highest `accessVersion` per user/channel. A slow older response
  arriving last must be discarded.
- `status` may be `SUBSCRIBED`, `NOT_SUBSCRIBED`, `NOT_CONNECTED`,
  `REAUTH_REQUIRED` or `CHECK_FAILED`.
- `CHECK_FAILED` means "could not check", never "unsubscribed". Show Retry, not
  "subscribe again".
- A lease is short (default 60s). Poll `GET /community/youtube/status/:videoId`
  while the feed is visible, and listen for `community.access.changed` on the
  socket. The event is an optimization: honour the lease even if it never
  arrives.
- iOS clients are gate-exempt for App Store 3.2.2; `meta.gateExempt` is true and
  `hasChannelAccess` still reports the factual verdict.

---

## 3. Identity and the reusable card vault

| Method | Path | Purpose |
| --- | --- | --- |
| `POST` | `/verification/identity/start` | Start the legacy identity flow (consent recorded). |
| `GET` | `/verification/identity/status` | Current identity status. |
| `POST` | `/verification/identity/id` | `{ type, number, frontUrl, backUrl? }` plus optional extracted fields: `fullName`, `dateOfBirth`, `sex`, `nationality`, `issuer`, `issueDate`, `expiryDate`, `mrz`, `address`. |
| `POST` | `/verification/identity/selfie` | `{ selfieUrl }`. |
| `POST` | `/verification/identity/otp/send` | Send the SMS/email code. |
| `POST` | `/verification/identity/otp/verify` | `{ code }` (6 digits, 10 min, 5 attempts). |
| `POST` | `/verification/identity/submit` | Move to `PENDING_REVIEW`. |
| `POST` | `/verification/identity/appeal` | Appeal a rejection. |
| `GET` | `/verification/cards/membership` | Membership decision (above). |
| `GET` | `/verification/cards/me` | The caller's linked cards and contexts. |
| `POST` | `/verification/cards` | Submit/reuse a card. |
| `POST` | `/verification/cards/:cardId/link` | `{ context: "dating" \| "profile" \| "membership" }`. |
| `POST` | `/verification/cards/:cardId/gender/confirm` | `{ gender }`; locks permanently. |

Submitting a card:

```json
{
  "docType": "PASSPORT",
  "issuer": "Ghana Immigration",
  "country": "GH",
  "docNumber": "G-1234567",
  "expiryDate": "2030-05-01",
  "storageKeyFront": "private/id/front.jpg",
  "storageKeyBack": "private/id/back.jpg",
  "selfieStorageKey": "private/id/selfie.jpg",
  "fullName": "Ama Mensah",
  "dateOfBirth": "1995-04-12",
  "sex": "F",
  "nationality": "Ghanaian",
  "issueDate": "2022-01-01",
  "mrz": "P<GHA...",
  "address": "Accra, Ghana",
  "gender": "FEMALE",
  "confirmGender": true,
  "context": "profile"
}
```

Optional extracted fields (`fullName`, `dateOfBirth`, `sex`, `nationality`,
`issuer`, `issueDate`, `expiryDate`, `mrz`, `address`) are stored for admin
review. The backend does not run OCR; send the client-extracted values in the
same request. `docNumber` is stored only as a normalized SHA-256 hash plus
`docNumberLast4` (the list/detail responses expose last four only), and `mrz` is
stored only as a hash.

Response:

```json
{
  "card": {
    "id": "uuid",
    "cardCode": "CRD-000124",
    "status": "PENDING_REVIEW",
    "gender": "FEMALE",
    "isGenderLocked": true
  },
  "reused": false,
  "flaggedDuplicate": false,
  "link": { "id": "uuid", "context": "profile", "isPrimary": true }
}
```

- `reused: true` means this user already had the same document; nothing was
  uploaded twice.
- `flaggedDuplicate: true` means **another account** submitted the same
  fingerprint. The card is `FLAGGED_DUPLICATE`, gender is not locked, and an
  admin must resolve it. Show "under review", not "verified".
- The gender confirmation screen must state that the value becomes permanent.
  A later attempt to change it returns `409`:

```json
{
  "success": false,
  "error": {
    "code": "GENDER_LOCKED",
    "message": "Gender is locked to FEMALE by your verified identification card.",
    "lockedGender": "FEMALE"
  }
}
```

The same 409 is returned by `PATCH /profile` and the dating profile create/update
endpoints. Render the gender field disabled with a Locked badge once
`isGenderLocked` is true.

---

## 4. Member posts, comments and moderation

| Method | Path | Auth | Purpose |
| --- | --- | --- | --- |
| `POST` | `/content/posts` | Verified | Create `{ kind?, title?, body, images?, videos?, mediaUrls? }`. |
| `GET` | `/content/posts` | Bearer | Approved posts. |
| `GET` | `/content/posts/:id` | Bearer | One post. |
| `POST` | `/content/posts/:id/appeal` | Bearer | Appeal a rejected/flagged post. |
| `GET` | `/content/posts/:id/comments` | Bearer | Approved comments (flat, ordered). |
| `POST` | `/content/posts/:id/comments` | Verified | `{ body, parentId? }`. |
| `PATCH` | `/content/comments/:id` | Owner/admin | `{ body }`. |
| `DELETE` | `/content/comments/:id` | Owner/admin | Deletes the comment and its direct replies. |

A newly created post or comment is screened synchronously. Its returned
`status` may be `APPROVED`, `FLAGGED` or `REJECTED`. Only approved comments are
returned by the list endpoint, so after a create with a non-approved status show
"pending review" instead of inserting it into the visible thread.

Statutory claims (Land Act 1036, Rent Act 220, Act 843, citizenship, business
registration) may be flagged for human review even when they are not harmful.
That is expected: show the normal pending state, not an error.

Admin console only:

- `GET /admin/moderation/queue?status=FLAGGED`
- `GET /admin/moderation/legal-context?reviewOnly=true`
- `PATCH /admin/moderation/posts/:id/decide` `{ approve, reason? }`
- `PATCH /admin/moderation/appeals/:appealId/decide` `{ approve, note? }`

---

## 5. Forums

Full payloads and tree-building rules are in
[`frontend-forums-comments-guide.md`](./frontend-forums-comments-guide.md).

- Reads: `GET /forums`, `GET /forums/:slug/threads`, `GET /threads/:id`.
- Writes (verified): `POST /forums/:slug/threads` (accepts `images` and `videos` URL arrays), `POST /threads/:id/comments`.
- Owner/admin: `PATCH/DELETE /threads/:id` (including `images`/`videos`), `PATCH/DELETE /comments/:id`.
- Comments are returned flat and ordered; build the reply tree from `parentId`.
- Thread detail returns approved comments only; `replyCount` counts approved
  replies.

---

## 6. Guides and the daily brief

- `GET /guides`, `GET /guides/:id` — published educational/legal guides.
- `GET /briefs`, `GET /briefs/latest`, `GET /briefs/:date` (`YYYY-MM-DD`).
- `GET /briefs/pending` (Bearer) returns every unseen brief after offline time;
  `POST /briefs/:id/seen` marks one seen.
- A brief has `title`, `summary`, `items` and `publishedAt`. Treat the summary as
  editorial, not as verified legal advice; do not label it "fact-checked".
- Push notifications for a new brief arrive through the normal notification
  payload; the brief itself is read from these endpoints.

Admin console only: `POST /admin/briefs/generate`, `PATCH /admin/briefs/:id/publish`.

---

## 7. Property, land and title due diligence

### Member listing calls

- `GET /listings?region=&type=&status=&limit=&offset=` · `GET /listings/:id`
- `POST /listings` (verified) · `POST /listings/:id/submit`
- `POST /listings/:id/verify-request`

`GET /listings/:id` adds `verificationStates`:

```json
{
  "ownerIdVerified": true,
  "sitePlanAndCoordinatesChecked": true,
  "gelisSearchStatus": "GELIS_CLEAR",
  "gelisSearchClear": true,
  "encumbranceFound": false,
  "lawyerReviewed": false,
  "badge": "GELIS_CONFIRMED"
}
```

Render each as its own badge; do not collapse them into one "verified" tick.
`gelisSearchClear` is false whenever an encumbrance was reported.

### Title search requests

- `POST /listings/search-requests` (verified) `{ listingId?, query, searchType }`
- `GET /listings/search-requests?limit=&offset=` — the caller's own
- `GET /listings/search-requests/:id` — the caller's own; `404` otherwise

Statuses are `SUBMITTED`, `UNDER_REVIEW`, `LAWYER_ASSIGNED`, `GELIS_REQUESTED`,
`GELIS_CLEAR`, `ENCUMBRANCE_FOUND`, `REJECTED`, `COMPLETED` (legacy rows may say
`PENDING`, which means `SUBMITTED`). Show the status as a timeline, and show
`assignedLawyer`, `resultRef`, `resultSummary` and `encumbranceFound` when set.

The GELIS result is recorded by a lawyer/admin after the official search. There
is **no live GELIS call from the app**, so never promise an instant result.

---

## 8. Crowdfunding

- `GET /campaigns`, `GET /campaigns/:id`
- `POST /campaigns` (verified), `POST /campaigns/:id/publish` (verified)
- `POST /campaigns/:id/contribute`
- `GET /campaigns/:id/contributions`

Categories include `GENERAL`, `ADVOCACY`, `CHARITY`, `PERSONAL`, `COMMUNITY`.
Only Hubtel Mobile Money checkout is accepted today; the UI should not offer
Stripe/PayPal until the backend does.

---

## 9. Webinars

- `GET /webinars`, `GET /webinars/:id`
- `POST /webinars` (verified host)
- `POST /webinars/:id/register` (free) · `POST /webinars/:id/paid-register`
- `POST /webinars/:id/join` → LiveKit `token`, `serviceUrl`, `room`
- `POST /webinars/:id/recording` (host) · `GET /webinars/:id/recording`
- Q&A: `GET/POST /webinars/:id/questions`,
  `POST /webinars/:id/questions/:questionId/answer`
- Polls: `GET/POST /webinars/:id/polls`,
  `POST /webinars/:id/polls/:pollId/vote`, `PATCH /webinars/:id/polls/:pollId/close`

Paid webinars refuse registration/join until payment is recorded. The host sets
`isPaid`/`price` when creating the webinar; there is no public toggle endpoint.

---

## 10. Events and the flagship hub

- `GET /events`, `GET /events/:id`, `POST /events/:id/register`
- Responses include `registeredCount` and never registrant identities. Display
  "142 registered" from the count only.
- Admin console (`CONTENT.MODERATE`): `GET/POST /admin/events`,
  `GET/PATCH /admin/events/:id`, `PATCH /admin/events/:id/publish`. Members have
  no event-creation route, so do not render a "create flyer" action in the app.

---

## 11. Provider directory

- `GET /providers/nearby-hotels`, `GET /providers/nearby-rentals`
- `GET /providers/:id`, `GET /providers/:id/reviews`
- `POST /providers/:id/reviews` (verified member)
- `DELETE /providers/:id/reviews`

Ratings come from stored aggregates. The directory is read + reviews; there is
no provider self-onboarding screen yet.

---

## 12. Community YouTube feed

All under `/community`; see [`community-api.md`](./community-api.md):

- Feed/detail/status: `GET /community/videos`,
  `GET /community/videos/:videoId`,
  `GET /community/youtube/status/:videoId`
- Launch rehydrate: `GET /community/my-unlocks`
- Subscribe flow: `POST /community/videos/:videoId/subscribe-intent`
  → open `authUrl` → browser callback → re-read status (callback params are hints)
- Explicit re-check after subscribing: `POST /community/youtube/verify`
- Confirm/report an unlock: `POST /community/videos/:videoId/unlock`
- Realtime: `community.access.changed` with
  `{ channelId, hasChannelAccess, status, accessVersion, ... }`

---

## 13. Error handling cheat sheet

| Status / code | Meaning | UI |
| --- | --- | --- |
| `401` | Missing/expired token | Refresh, then retry; otherwise sign in. |
| `403 VERIFICATION_REQUIRED` | Membership gate | Use `reason`/`card` to show verify, pending, expired or reconnect. |
| `403 SUBSCRIPTION_REQUIRED` | Community gate | Use `reason`; reconnect Google vs subscribe vs retry. |
| `409 GENDER_LOCKED` | Gender is permanent | Disable the field, show the locked value. |
| `409 CARD_NOT_REVIEWABLE` | Card is flagged/rejected/expired | Explain and route to review/support. |
| `400` on a search-request transition | Invalid lifecycle move | Refresh the request before retrying. |
| `429 RATE_LIMITED` | Too many explicit checks | Back off using `recheckAfterSeconds`. |
| `503 YOUTUBE_VERIFICATION_NOT_CONFIGURED` | Server cannot verify YouTube | Show channel links; do not unlock locally. |

---

## 14. Do not build yet

- A live GELIS/Lands Commission search: results are recorded after an official search.
- Stripe/PayPal checkout for crowdfunding.
- Comments on daily-brief items (brief content is JSON, not a commentable entity).
- Any client-side unlock based on returning from YouTube, a button tap, or a
  deep-link query parameter.
- A gender edit field for a user whose card reports `isGenderLocked: true`.
