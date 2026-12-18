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
| Identity-verified membership gating | **Implemented** |
| AI pre-publish moderation | **Partial** (OpenAI Moderation when keyed, heuristic fallback) |
| Comments & engagement | **Implemented** |
| Educational/legal guide library | **Implemented** (content still to be authored) |
| Daily AI news brief | **Implemented** (AI optional) |
| Property/land marketplace | **Partial** |
| Rent Act compliance tooling | **Partial** (fields + cap check) |
| GELIS / Lands Commission title search | **Partial** (workflow only, no integration) |
| Verification badges | **Implemented** (manual issuance) |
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
action, status }` unless the caller's `IdentityVerification.status ===
"APPROVED"`. It currently guards:

- forum thread + comment creation (`post`)
- free-form content posts (`post`) — `POST /content/posts`
- property listing create/submit/verify-request (`list`)
- crowdfunding campaign create/publish (`fundraise`)
- webinar creation (`host`)

Reads are not gated: `GET /forums`, `/listings`, `/campaigns`, `/webinars`,
`/briefs`.

**The AI gap.** `screenContent()` now calls OpenAI's moderation endpoint when
`OPENAI_API_KEY` is set, and falls back to a local keyword heuristic on any
failure (no key, timeout, provider error). It does **not** cross-reference
Ghanaian statutes as the blueprint describes — that context is not sent to the
provider. New posts default to `PENDING` and wait for admin action regardless of
score, so the queue stays authoritative.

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
| GELIS / Lands Commission search | **Partial** | `ListingSearchRequest` queue + `gelisRef` field; **no external GELIS integration** |
| Vetted lawyers | **Partial** | `lawyerId` column only; no lawyer model or workflow |
| Verification badges | **Implemented** (manual) | `BadgeType` (`VERIFIED_DATE_STAMPED`, `GELIS_CONFIRMED`, `LAWYER_REVIEWED`); admin `issueBadge` |

**What exists.** Members can create a listing (`title`, `description`,
`priceGhs`, `region`, optional `district`, `address`, `lat/lng`, `images`,
`documents`), submit it for verification, and request verification. Admins
review the queue (`PENDING_VERIFICATION` → `VERIFIED`/`REJECTED`) and can stamp a
badge. Search requests are stored (`query`, `searchType`, `status`,
`resultRef`) and an admin can update them.

**What does not.** There is no GELIS/Lands Commission call, no parcel polygon
UI, and no `GELIS_CONFIRMED` badge produced by an actual search — a badge is
whatever an admin sets. The Rent Act fields now exist and an advance above the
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
`/providers/nearby-rentals`, `/providers/:id` are read-only and require auth.
Ratings come from stored columns (or Google Places for external ids); members
cannot leave a review through the API.

**Events.** There is no events table, no admin-exclusive event publishing, and
no registration counter. Announcements (`Announcement`) and tour packages
(`tour_packages`) are the closest existing primitives, but neither implements
the blueprint's events hub.

---

## What is still missing

The internal pieces are built. What remains falls into two buckets.

**Blocked on external credentials / integrations**

1. **GELIS / Lands Commission integration.** The app-side workflow (structured
   search request, status lifecycle, result reference, badge) exists, but there
   is no call to GELIS. That needs API access/agreement from the Lands
   Commission, and a lawful basis for sending member title documents.
2. **Stripe/PayPal checkout.** `initiateContribution` still accepts only
   `HUBTEL_MOMO`; the payment service has no Stripe/PayPal checkout to call.
   The schema and webhook already model the providers, so this is a payment
   integration, not a crowdfunding change.
3. **Real AI moderation quality.** OpenAI Moderation is wired behind
   `OPENAI_API_KEY`; without a key the heuristic runs. Statute cross-referencing
   is not sent to the provider.

**Known gaps that are ours**

4. Listing disclosures are self-reported. The cap is validated, but meter
   separation and landlord ID are not independently verified.
5. Parcel polygons are stored (`parcelGeoJson`) but no endpoint or map UI
   renders them yet.
6. The provider directory is read + reviews only; there is no provider
   self-onboarding or admin curation endpoint.
7. Guide content has to be authored (the model and endpoints are ready).

## Related docs

- [`community-api.md`](./community-api.md) — the `/community` YouTube feed API.
- [`youtube-video-feed-setup.md`](./youtube-video-feed-setup.md) — channel setup and app UX.
- [`frontend-forums-comments-guide.md`](./frontend-forums-comments-guide.md) — forums and comments.
- [`virtual-tour-guide.md`](./virtual-tour-guide.md) / [`frontend-tour-sites-guide.md`](./frontend-tour-sites-guide.md) — tours.
- [`payment-gateway-frontend-guide.md`](./payment-gateway-frontend-guide.md) — payments.
- [`push-notifications.md`](./push-notifications.md) — push delivery used by the daily brief.
