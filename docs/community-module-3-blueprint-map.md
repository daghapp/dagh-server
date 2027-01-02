# Module 3 Blueprint → Implementation Map

Maps the **"Community Module & Central Intelligence Hub"** blueprint to what
actually exists in this repository, so frontend devs know what they can build
against today versus what is still planned.

> The YouTube video feed under `/community` is a separate, fully implemented
> slice of Module 3. It is documented in
> [`community-api.md`](./community-api.md). This document covers the rest of the
> blueprint.

## Status legend

| Status | Meaning |
| --- | --- |
| **Implemented** | Endpoints/models exist and behave as described (minor caveats noted). |
| **Partial** | The data model or a stub exists, but a material part is missing. |
| **Not built** | No code or model for it. |
| **Different shape** | Something exists, but not in the form the blueprint describes. |

Treat **Partial** and **Not built** as *not shippable as described*: do not build
UI that assumes the full behaviour.

## At a glance

| Blueprint pillar | Status |
| --- | --- |
| Identity-verified membership gating | **Implemented** (identity pipeline or reusable card vault) |
| AI pre-publish moderation | **Partial** (OpenAI Moderation when keyed, plus statutory-context routing) |
| Comments & engagement | **Implemented** |
| Educational/legal guide library | **Implemented** (content still to be authored) |
| Daily AI news brief | **Implemented** (AI optional) |
| Property/land marketplace | **Partial** |
| Rent Act compliance tooling | **Partial** (fields + cap check) |
| GELIS / Lands Commission title search | **Partial** (state machine, lawyer assignment and result recording; no external integration) |
| Verification badges | **Implemented** (manual issuance, plus `GELIS_CONFIRMED` on a clear search) |
| Crowdfunding campaigns | **Partial** (categories added; Hubtel only) |
| Webinar hosting & ticketing | **Implemented** |
| Webinar Q&A / polls | **Implemented** |
| Categorized forums | **Implemented** |
| Vetted provider directory | **Partial** (read + reviews; no onboarding) |
| Flagship events hub | **Implemented** |

---

## 1. Identity-linked membership & AI post verification

| Blueprint capability | Status | Where |
| --- | --- | --- |
| Verified-only posting, commenting, hosting, crowdfunding, property listing | **Implemented** | `src/middleware/require-verified.ts` (`requireVerified(action)`) |
| ID + selfie + OTP identity flow | **Implemented** | `/verification/identity/*`, `src/modules/identity-verification/`, `IdentityVerification` model |
| Unverified users browse read-only | **Implemented** | Forums/listings/campaigns/webinar/brief reads are public; writes are gated |
| AI screening for scams / misinformation / hate speech | **Partial** (real provider wired, key-dependent) | `src/modules/content-moderation/content-moderation.service.ts` |
| Admin moderation queue | **Implemented** | `/admin/moderation/*`, `/admin/forums/*` |
| Member comments/engagement on posts | **Implemented** | `Comment` model; `/threads/:id/comments` |

**The gate.** `requireVerified` returns `403 { code: "VERIFICATION_REQUIRED",
action, status, reason, card }` unless the caller has either an
`IdentityVerification.status === "APPROVED"` or an `APPROVED`, unexpired card in
the verification vault. `GET /verification/cards/membership` returns the same
decision for the UI. It currently guards:

- forum thread + comment creation (`post`)
- free-form content posts (`post`) — `POST /content/posts`
- property listing create/submit/verify-request/title-search (`list`,
  `title-search`)
- crowdfunding campaign create/publish (`fundraise`)
- webinar creation (`host`)
- provider review creation (`review`)

Reads are not gated: `GET /forums`, `/listings`, `/campaigns`, `/webinars`,
`/briefs`.

**The AI gap.** `screenContent()` calls OpenAI's moderation endpoint when
`OPENAI_API_KEY` is set, and falls back to a local keyword heuristic on any
failure. A second deterministic layer (`legal-context.ts`) labels posts that
invoke Ghanaian statutes (Land Act 1036, Rent Act 220, Data Protection Act 843,
citizenship, business registration) and routes assertive legal claims to
`/admin/moderation/legal-context` for a human check. The provider is still not
sent statutory text, so this is routing, not automated legal fact-checking.

---

## 2. Content & resource hub, and the daily brief

| Blueprint capability | Status | Where |
| --- | --- | --- |
| Educational/legal guides (dual citizenship, land, rent, business reg.) | **Implemented** | `ContentGuide`, `/guides`, `/admin/guides` (content still to be authored) |
| Daily AI-generated news article | **Implemented** | `src/modules/daily-brief/`, `DailyBrief` model |
| Distribute via in-app feed | **Implemented** | `GET /briefs`, `/briefs/latest`, `/briefs/:date` |
| Distribute via push | **Implemented** | `enqueueAnnouncement` on publish |
| Structured sections (headline → highlights → context → steps) | **Partial** | `title`, `summary`, `items` JSON; structure is curated/theme-based, not a fixed four-part template |

**How the brief works.** `generateSummary()` gathers recent sources
(`post`, `thread`, `listing`, `comment`, `video`), ranks them by topic signals,
and writes a summary. If `OPENAI_API_KEY` is set it calls
`gpt-4o-mini`; otherwise (or on failure) it falls back to curated bullet
content. Admins generate with `POST /admin/briefs/generate` and publish with
`PATCH /admin/briefs/:id/publish` (both require `CONTENT.MODERATE`).

**Caveats for the UI:** the AI is optional and the fallback is template-based,
so do not label every brief "AI-verified". The blueprint's "fact-checked"
guarantee is not enforced anywhere in code.

---

## 3. Verified housing, land search & title verification

| Blueprint capability | Status | Where |
| --- | --- | --- |
| Direct-to-owner property/land marketplace | **Partial** | `PropertyListing`, `src/modules/listings/` |
| No-escrow (discovery only, no payments) | **Implemented by omission** | Listings have no payment/escrow endpoints |
| Rent Act displays (6-month cap, tenancy template, meter separation, landlord ID proof) | **Partial** | Fields on `PropertyListing` + over-cap rejection in `listings.service.ts`; no automatic verification |
| Ghana Post GPS + GIS polygon / site plan | **Partial** | `ghanaPostGps`, `parcelGeoJson`, `latitude`, `longitude`, `address`, `documents[]`; no polygon UI yet |
| GELIS / Lands Commission search | **Partial** | `ListingSearchRequest` state machine (`SUBMITTED` → … → `GELIS_CLEAR`/`ENCUMBRANCE_FOUND` → `COMPLETED`), lawyer assignment and result recording; **no external GELIS integration** |
| Vetted lawyers | **Partial** | `assignedLawyerId` on a search request plus the existing provider directory; no lawyer-specific role or licence check |
| Verification badges | **Implemented** (manual + search-driven) | `BadgeType` (`VERIFIED_DATE_STAMPED`, `GELIS_CONFIRMED`, `LAWYER_REVIEWED`); admin `issueBadge`, and `GELIS_CONFIRMED` is issued on a clear recorded search |

**What exists.** Members can create a listing (`title`, `description`,
`priceGhs`, `region`, optional `district`, `address`, `lat/lng`, `images`,
`documents`), submit it for verification, and request verification. Admins
review the queue (`PENDING_VERIFICATION` → `VERIFIED`/`REJECTED`) and can stamp a
badge.

Title due diligence is now a real workflow. A verified member submits a search
request (`POST /listings/search-requests`), reads their own requests
(`GET /listings/search-requests[/:id]`), and an admin works it through
`/admin/listings/search-requests`: assign a lawyer, record the GELIS reference
and outcome, and close it. A clear search issues `GELIS_CONFIRMED` when the
listing has no badge. `GET /listings/:id` returns a derived
`verificationStates` object (owner ID, site plan + coordinates, GELIS status,
encumbrance, lawyer review). See
[`property-due-diligence.md`](./property-due-diligence.md).

**What does not.** There is no GELIS/Lands Commission call and no parcel polygon
UI. The GELIS reference and outcome are recorded by an admin or lawyer after the
official search, not fetched. The Rent Act fields exist and an advance above the
declared cap is rejected, but the values are self-reported: nothing verifies the
meter separation or the landlord's ID.

---

## 4. Crowdfunding

| Blueprint capability | Status | Where |
| --- | --- | --- |
| Campaigns with progress | **Implemented** | `Campaign` (`goalAmount`, `raisedAmount`), `/campaigns`, `/campaigns/:id` |
| Verified members create campaigns | **Implemented** | `requireVerified("fundraise")` |
| Advocacy/charity vs personal distinction | **Implemented** | `CampaignCategory` (`GENERAL`, `ADVOCACY`, `CHARITY`, `PERSONAL`, `COMMUNITY`) |
| Admin compliance review | **Implemented** | `/admin/crowdfunding/*` status updates |
| MoMo, Stripe, PayPal, cards | **Partial** | `PaymentProviderExt` enum has all three, but `initiateContribution` **only accepts `HUBTEL_MOMO`** |
| Contributions + webhook | **Implemented** | `/campaigns/:id/contribute`, `POST /payment/webhooks/crowdfunding` |

The schema anticipates Stripe/PayPal; the service rejects them today
("Only Hubtel is supported"). Build the payment UI around Hubtel unless that
changes.

---

## 5. Webinars

| Blueprint capability | Status | Where |
| --- | --- | --- |
| In-app live hosting/streaming | **Implemented** | `Webinar`, `WebinarRegistration`; `/webinars/:id/join` returns a LiveKit `token` + `serviceUrl` + `room` |
| Free vs paid/ticketed | **Implemented** | `isPaid`, `price`; `/register` vs `/paid-register` |
| Capacity + registration count | **Implemented** | Transactional capacity check in `webinars.service.ts` |
| Recording archive | **Implemented** | `/webinars/:id/recording` (upload by host, fetch gated by host/registration) |
| Live Q&A, polling | **Implemented** | `WebinarQuestion`, `WebinarPoll`/`Option`/`Vote`; `/webinars/:id/questions`, `/webinars/:id/polls` |

`POST /webinars` requires identity verification (`host`). Registration and join
only require auth; join refuses unregistered users and unpaid users on paid
webinars.

---

## 6. Community building, networking & events

| Blueprint capability | Status | Where |
| --- | --- | --- |
| Categorized discussion forums | **Implemented** | `Forum`/`ForumThread`; seeds in `src/seed-data/forums.ts` |
| Vetted provider directory | **Partial** | `Provider` (+ `TourGuide`, `Hotel`, `CarRental`), `/providers/*` |
| Provider ratings/reviews | **Implemented** | `ProviderReview`; `GET/POST/DELETE /providers/:id/reviews`; aggregates recomputed |
| Flagship events hub (admin-only publishing) | **Implemented** | `Event`; `/events`, `/admin/events` (`CONTENT.MODERATE`) |
| Privacy-preserving registration counter | **Implemented** | Aggregate count only — no endpoint returns registrant identities |
| Tour guides as staff | **Different shape** | `TourGuide` provider profile + admin assignment in `tour-management`; see `virtual-tour-guide.md` |

**Forums.** Seeded categories are `general`, `introductions`,
`diaspora-living`, `travel`, `dating`, plus the blueprint's
`relocating-to-ghana`, `property-and-construction`, `business-and-taxes` and
`diaspora-life`. Admins can add more via `POST /forums`. Threads and comments are
moderated (`status: PENDING` by default).

**Provider directory.** `GET /providers/nearby-hotels`,
`/providers/nearby-rentals`, `/providers/:id` require auth. Ratings come from
stored columns (or Google Places for external ids). Verified members can leave
reviews through `POST /providers/:id/reviews`; the aggregates are recomputed.

**Events.** `Event` / `EventRegistration` exist. Members can list and read
events and register (`/events`, `/events/:id`, `/events/:id/register`); all
create/update/publish routes live under `/admin/events` and require
`CONTENT.MODERATE`, so members cannot publish flyers. Responses expose only a
`registeredCount`, never registrant identities.

---

## Endpoint index (frontend quick reference)

All user routes are Bearer-authenticated unless marked public. Admin routes live
under `/admin` and are permission-gated as noted.

**User / author summary**

- `GET /users/:userId/summary` (alias: `GET /api/users/:userId/summary`) — lightweight author/profile summary for post header/bottom sheet (avatar, verification, headline, bio excerpt, viewer-relative connection state, mutual connection count). No private fields.

**Identity, membership and the card vault**

- `POST /verification/identity/start` · `GET /verification/identity/status`
- `POST /verification/identity/id` · `POST /verification/identity/selfie`
- `POST /verification/identity/otp/send` · `POST /verification/identity/otp/verify`
- `POST /verification/identity/submit` · `POST /verification/identity/appeal`
- `GET /verification/cards/membership` · `GET /verification/cards/me`
- `POST /verification/cards` · `POST /verification/cards/:cardId/link`
- `POST /verification/cards/:cardId/gender/confirm`
- Admin: `GET /admin/verifications` · `PATCH /admin/verifications/:userId/decide`
  · `PATCH /admin/verifications/appeals/:appealId/decide`
  · `GET /admin/verification-cards` · `GET /admin/verification-cards/:cardId`
  · `POST /admin/verification-cards/:cardId/decide`

**Posts, comments and moderation**

- `POST /content/posts` · `GET /content/posts` · `GET /content/posts/:id`
  - Alias: `GET /api/community/posts` · `GET /api/community/posts/:id` (same feed payload)
  - Feed/detail post payload includes normalized `author` (`id`, `displayName`, `avatarUrl`, `avatarVersion`, `avatarFallbackInitials`, `isVerified`, `headline`, `bioExcerpt`, `connection { status, requestId, canConnect }`); connection state is batched for feed renders.
- `POST /content/posts/:id/appeal`
- `GET /content/posts/:id/comments` · `POST /content/posts/:id/comments`
- `PATCH /content/comments/:id` · `DELETE /content/comments/:id`
- Admin: `GET /admin/moderation/queue`
  · `GET /admin/moderation/legal-context?reviewOnly=true`
  · `PATCH /admin/moderation/posts/:id/decide`
  · `PATCH /admin/moderation/appeals/:appealId/decide`

**Forums**

- `GET /forums` · `POST /forums` · `GET /forums/:slug/threads`
- `POST /forums/:slug/threads` · `GET /threads/:id`
- `PATCH /threads/:id` · `DELETE /threads/:id`
- `POST /threads/:id/comments` · `PATCH /comments/:id` · `DELETE /comments/:id`
- Admin: `GET /admin/forums/pending-threads`
  · `GET /admin/forums/pending-comments`
  · `PATCH /admin/forums/threads/:id/decide`
  · `PATCH /admin/forums/comments/:id/decide`

**Guides and daily brief**

- `GET /guides` · `GET /guides/:id`
- Admin: `GET /admin/guides` · `POST /admin/guides` · `PATCH /admin/guides/:id`
  · `DELETE /admin/guides/:id`
- `GET /briefs` · `GET /briefs/latest` · `GET /briefs/:date`
- Admin: `POST /admin/briefs/generate` · `PATCH /admin/briefs/:id/publish`

**Service intake (Community CTA -> SDR Global)**

- `POST /intakes` · `GET /intakes/mine` · `GET /intakes/:id` (auth client)
- `GET /admin/intakes` · `GET /admin/intakes/:id` · `PATCH /admin/intakes/:id/status` (admin/SDR)
- Products: `RENTAL`, `LAND_PURCHASE`, `EVISA`, `LAND_TITLE_VERIFICATION`
- Stores ticketed intake, emails structured request to SDR inbox (`SDR_INTAKE_EMAIL`), tracks lifecycle `NEW -> TRIAGED -> FEE_SENT -> ACTIVE -> HANDED_OFF -> COMPLETED/CLOSED`. See `docs/service-intake-workflow.md`.

**Property, land and title due diligence**

- `GET /listings` · `GET /listings/:id`
- `POST /listings` · `POST /listings/:id/submit` · `POST /listings/:id/verify-request`
- `POST /listings/search-requests` (verified) · `GET /listings/search-requests`
  · `GET /listings/search-requests/:id`
- Admin: `GET /admin/listings/queue` · `PATCH /admin/listings/:id/decide`
  · `PATCH /admin/listings/:id/badge`
  · `GET /admin/listings/search-requests`
  · `GET /admin/listings/search-requests/:id`
  · `PATCH /admin/listings/search-requests/:id/assign`
  · `PATCH /admin/listings/search-requests/:id`

**Crowdfunding**

- `GET /campaigns` · `GET /campaigns/:id`
- `POST /campaigns` (verified) · `POST /campaigns/:id/publish` (verified)
- `POST /campaigns/:id/contribute` · `GET /campaigns/:id/contributions`
- `POST /payment/webhooks/crowdfunding` (provider webhook)
- Admin: `GET /admin/crowdfunding/campaigns`
  · `GET /admin/crowdfunding/campaigns/:id`
  · `PATCH /admin/crowdfunding/campaigns/:id/status`
  · `GET /admin/crowdfunding/contributions`

**Webinars**

- `GET /webinars` · `GET /webinars/:id`
- `POST /webinars` (verified host) · `POST /webinars/:id/register`
- `POST /webinars/:id/paid-register` · `POST /webinars/:id/join`
- `POST /webinars/:id/recording` · `GET /webinars/:id/recording`
- `GET /webinars/:id/questions` · `POST /webinars/:id/questions`
  · `POST /webinars/:id/questions/:questionId/answer`
- `GET /webinars/:id/polls` · `POST /webinars/:id/polls`
  · `POST /webinars/:id/polls/:pollId/vote`
  · `PATCH /webinars/:id/polls/:pollId/close`

**Events and the flagship hub**

- `GET /events` · `GET /events/:id` · `POST /events/:id/register`
- Admin (`CONTENT.MODERATE`): `GET /admin/events` · `POST /admin/events`
  · `GET /admin/events/:id` · `PATCH /admin/events/:id`
  · `PATCH /admin/events/:id/publish`

**Provider directory**

- `GET /providers/nearby-hotels` · `GET /providers/nearby-rentals`
- `GET /providers/:id` · `GET /providers/:id/reviews`
- `POST /providers/:id/reviews` (verified) · `DELETE /providers/:id/reviews`

**Community YouTube feed**

See [`community-api.md`](./community-api.md) for the full `/community/*`
contract (`videos`, `my-unlocks`, `subscribe-intent`, `youtube/verify`,
`youtube/status`, callback, admin sync and grants).

## What is still missing

The internal pieces are built. What remains falls into two buckets.

**Blocked on external credentials / integrations**

1. **GELIS / Lands Commission integration.** The app-side workflow (structured
   search request, state machine, lawyer assignment, result reference, badge)
   exists, but there is no call to GELIS. That needs API access/agreement from
   the Lands Commission, and a lawful basis for sending member title documents.
2. **Stripe/PayPal checkout.** `initiateContribution` still accepts only
   `HUBTEL_MOMO`; the payment service has no Stripe/PayPal checkout to call.
   The schema and webhook already model the providers, so this is a payment
   integration, not a crowdfunding change.
3. **Real AI moderation quality.** OpenAI Moderation is wired behind
   `OPENAI_API_KEY`; without a key the heuristic runs. Statutory-context routing
   exists locally, but statutory text is not sent to the provider for reasoning,
   and a lawyer still has to make the final call.

**Known gaps that are ours**

4. Listing disclosures are self-reported. The cap is validated, but meter
   separation and landlord ID are not independently verified.
5. Parcel polygons are stored (`parcelGeoJson`) but no endpoint or map UI
   renders them yet.
6. The provider directory is read + reviews only; there is no provider
   self-onboarding or admin curation endpoint.
7. Guide content has to be authored (the model and endpoints are ready).

## Related docs

- [`frontend-module3-guide.md`](./frontend-module3-guide.md) — consolidated frontend integration guide for every Module 3 surface.
- [`community-api.md`](./community-api.md) — the `/community` YouTube feed API.
- [`verification-card-vault.md`](./verification-card-vault.md) — reusable ID cards, membership gate and gender lock.
- [`verification-inventory.md`](./verification-inventory.md) — every verification mechanism mapped to the modules and gates that use it.
- [`property-due-diligence.md`](./property-due-diligence.md) — title search requests, lawyer assignment and GELIS outcome recording.
- [`youtube-video-feed-setup.md`](./youtube-video-feed-setup.md) — channel setup and app UX.
- [`frontend-forums-comments-guide.md`](./frontend-forums-comments-guide.md) — forums and comments.
- [`virtual-tour-guide.md`](./virtual-tour-guide.md) / [`frontend-tour-sites-guide.md`](./frontend-tour-sites-guide.md) — tours.
- [`payment-gateway-frontend-guide.md`](./payment-gateway-frontend-guide.md) — payments.
- [`push-notifications.md`](./push-notifications.md) — push delivery used by the daily brief.
