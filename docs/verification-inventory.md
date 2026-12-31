# Verification Inventory

Which verification each part of the system uses, and where it is enforced.

There is no single "verified" flag in this codebase. Four identity mechanisms
exist side by side, plus two gates that consume them and several unrelated
verification workflows (payments, YouTube subscriptions, property titles). This
document maps them so a change lands in the right place.

> Related docs: [`verification-flow.md`](./verification-flow.md),
> [`VERIFICATION_WORKFLOW.md`](./VERIFICATION_WORKFLOW.md),
> [`verification-card-vault.md`](./verification-card-vault.md),
> [`community-api.md`](./community-api.md),
> [`property-due-diligence.md`](./property-due-diligence.md).

## TL;DR

- **Publishing/transacting** (forums, posts, listings, crowdfunding, webinar
  hosting, provider reviews) is gated by `requireVerified`, which uses the
  shared member-verification predicate (`getMemberVerification()` in
  `src/services/member-verification.service.ts`). It accepts **profile KYC**
  (`ProfileVerification`, derived `isFullyVerified()`), the legacy **identity
  pipeline** (`IdentityVerification.status === "APPROVED"`), or an **APPROVED,
  unexpired vault card**.
- **Dating discovery** is gated by `requireKYCVerification`, which uses the same
  shared predicate (profile KYC, legacy identity APPROVED, or approved unexpired
  vault card). Dating and Community gates/status now agree.
- **Fraud signals override everything:** a linked card with status `REVOKED` or
  `FLAGGED_DUPLICATE` blocks verification in both modules, even if another
  record is verified.
- **Community video access** is gated by **YouTube channel-subscription
  verification** (OAuth + channel grants). It has nothing to do with identity
  verification.
- **Age** (18+) is a separate gate (`requireAdult`) on dating, chat and calls.
- The card vault has a `dating` context, but the gate does not filter by
  context: any approved, unexpired linked card counts.

## 1. Identity mechanisms

### 1.1 Account email verification

| | |
| --- | --- |
| Model | `otp` (`prisma/schema.prisma`) |
| Purpose values | `EMAIL_VERIFICATION`, `PASSWORD_RESET` |
| Endpoints | `POST /auth/verify-otp`, `POST /auth/resend-otp`, `POST /auth/request-reset-password`, `POST /auth/reset-password` |
| Code | `src/modules/authentication/password-auth.controller.ts` |
| Effect | `accountStatus` starts as `PENDING_VERIFICATION`; login returns `403 "Please verify your email before logging in"` until it is `ACTIVE` |

This is account activation, not identity proof. It shares the `otp` table with
password reset but not with phone verification (which lives on
`ProfileVerification`).

### 1.2 Profile KYC (`ProfileVerification`)

| | |
| --- | --- |
| Model | `ProfileVerification` (1:1 with `UserProfile`) |
| Steps | `PHONE_NUMBER_VERIFICATION`, `PROFILE_IMAGE_VERIFICATION`, `DOCUMENT_VERIFICATION` |
| User endpoints | `POST /verification/init`, `POST /verification/phone/send-otp`, `POST /verification/phone/verify-otp`, `POST /verification/bio_profile_url`, `POST /verification/bio_document_urls`, `GET /verification/status`, `GET /verification/validation-step/status` |
| Admin endpoints | `GET /admin/profile-verifications`, `PATCH /admin/profile-verifications/:id/bio-data`, `.../face`, `.../documents`, `POST /admin/profile-verifications/:id/verify` |
| Code | `src/modules/profile-management/`, `src/helpers/verification-status.ts`, `src/services/kyc-verification.service.ts` |

Step state is derived by `isFullyVerified()` from the boolean flags
(`phone_number_verified`, `bio_profile_verification`, `document_verification`)
and the review statuses (`faceStatus`, `documentStatus`, `bioDataStatus`). The
stored `isVerified` column is a separate admin-settable flag; `POST
/admin/profile-verifications/:id/verify` sets it and approves every step.

Document numbers are normalized and stored only as `bio_document_number_hash`
(unique) plus `bio_document_number_last4`; the plaintext column was removed.
Optional extracted card metadata (`bio_document_full_name`,
`bio_document_date_of_birth`, `bio_document_sex`, `bio_document_nationality`,
`bio_document_issuer`, `bio_document_issue_date`, `bio_document_expiry_date`,
`bio_document_address`) is stored from the client payload, and MRZ text is
hashed (`bio_document_mrz_hash`). There is no server-side OCR.

`ip_address_verification` and the `IP_ADDRESS_CHECK` verification level exist in
the schema and are surfaced to admins, but nothing sets or enforces them.

**Consumers:**

- Dating swipe and recommendations: `requireKYCVerification` in
  `src/modules/dating/swipe.controller.ts` (`POST /dating/swipe`,
  `GET /dating/recommendations`).
- Itinerary casual dating: `POST /itinerary/request` when `casualDatingInterest` is set,
  and `POST /itinerary/:tourRequestId/dating-selections` in
  `src/modules/itinerary/itinerary.controller.ts`.

The failure shape is `403` with `code: "KYC_VERIFICATION_REQUIRED"`, the current
step, completed/required steps, and `action: "COMPLETE_VERIFICATION"`.

### 1.3 Identity verification pipeline (`IdentityVerification`)

| | |
| --- | --- |
| Models | `IdentityVerification`, `VerificationAppeal` |
| Statuses | `NOT_STARTED`, `IN_PROGRESS`, `PENDING_REVIEW`, `APPROVED`, `REJECTED`, `APPEALED` |
| User endpoints | `POST /verification/identity/start`, `GET .../status`, `POST .../id`, `.../selfie`, `.../otp/send`, `.../otp/verify`, `.../submit`, `.../appeal` |
| Admin endpoints | `GET /admin/verifications`, decide endpoints for verifications and appeals |
| Code | `src/modules/identity-verification/` |
| Background | `src/jobs/verification-processing.ts` (every 2 min) scores liveness/face match and moves submissions to `PENDING_REVIEW`; `src/jobs/data-retention.ts` honours `retentionUntil` |

The biometric scoring is a v1 placeholder (`0.9`/`0.9`); the queue contract is
real, the provider is not wired. The ID document step accepts optional extracted
metadata (`idFullName`, `idDateOfBirth`, `idSex`, `idNationality`, `idIssuer`,
`idIssueDate`, `idExpiryDate`, `idAddress`), stores `idNumberHash` (normalized)
+ `idNumberLast4`, and hashes the MRZ (`idMrzHash`). The retention job clears
these fields, document URLs and scores once `retentionUntil` passes.

**Consumer:** the membership gate (§1.5), when `status === "APPROVED"`.

### 1.4 Reusable card vault (`VerificationCard`)

| | |
| --- | --- |
| Models | `VerificationCard`, `UserCardLink`, `VerificationReview` |
| Card statuses | `PENDING_REVIEW`, `APPROVED`, `REJECTED`, `EXPIRED`, `REVOKED`, `FLAGGED_DUPLICATE` |
| Contexts | `dating`, `profile`, `membership` (`CARD_CONTEXTS`) |
| User endpoints | `POST /verification/cards`, `GET /verification/cards/membership`, `GET /verification/cards/me`, `POST /verification/cards/:cardId/link`, `POST /verification/cards/:cardId/gender/confirm` |
| Admin endpoints | `GET /admin/verification-cards`, `GET /admin/verification-cards/:cardId`, `POST /admin/verification-cards/:cardId/decide` |
| Code | `src/modules/verification-vault/` |

One canonical card per real document, matched by a SHA-256 fingerprint of
issuer + country + type + normalized number + expiry. A second account
submitting the same fingerprint produces `FLAGGED_DUPLICATE`; an admin decides.
Document numbers are stored only as a hash and last four, and the vault also
stores optional extracted metadata (`fullName`, `dateOfBirth`, `sex`,
`nationality`, `issueDate`, `address`) with the MRZ hashed. A confirmed card locks
the user's gender and a database trigger rejects later changes.

**Consumers:**

- The membership gate (§1.5): any approved, unexpired linked card satisfies it.
- The dating KYC gate (`requireKYCVerification`): an approved, unexpired linked
  card also satisfies dating discovery/swipe gating, alongside the legacy fully
  verified `ProfileVerification`. The `context` on `UserCardLink` is stored and
  returned, but neither gate filters by it.

### 1.5 Membership gate (`requireVerified`)

| | |
| --- | --- |
| Middleware | `requireVerified(action)` in `src/middleware/require-verified.ts` |
| Decision | `getMembershipStatus(userId)` in `src/services/membership-access.service.ts` (backed by `getMemberVerification()` in `src/services/member-verification.service.ts`) |
| Satisfied by | Profile KYC fully verified (`ProfileVerification`, derived `isFullyVerified()`), **or** `IdentityVerification.status === "APPROVED"`, **or** a linked `VerificationCard` with `status === "APPROVED"` and no expiry in the past |
| Fraud override | A linked card that is `REVOKED` or `FLAGGED_DUPLICATE` blocks verification (`CARD_REVOKED` / `FLAGGED_DUPLICATE`) even if another record is verified |
| UI endpoint | `GET /verification/cards/membership` |
| Failure | `403 { code: "VERIFICATION_REQUIRED", action, status, reason, card }` |

Guarded routes:

| Route | Action |
| --- | --- |
| `POST /forums/:slug/threads`, `POST /threads/:id/comments` | `post` |
| `POST /content/posts`, `POST /content/posts/:id/comments` | `post` / `comment` |
| `POST /listings`, `POST /listings/:id/submit`, `POST /listings/:id/verify-request` | `list` |
| `POST /listings/search-requests` | `title-search` |
| `POST /campaigns`, `POST /campaigns/:id/publish` | `fundraise` |
| `POST /webinars` | `host` |
| `POST /providers/:id/reviews` | `review` |

This gate uses the same shared predicate as the dating gate and
`GET /verification/status`, so a member verified in one module is treated as
verified everywhere (subject to fraud-signal overrides).

### 1.6 Age gate (`requireAdult`)

| | |
| --- | --- |
| Middleware | `requireAdult(action)` in `src/middleware/require-adult.ts` |
| Rule | 18+ from the stored `dateOfBirth`; a missing date of birth is rejected |
| Failure | `403 DATE_OF_BIRTH_REQUIRED` or `403 AGE_RESTRICTED` |

Applied to:

- All dating routes except `POST /dating/profile/init` and `PATCH /dating/profile`
  (those run it after validation with `allowDateOfBirthFromBody`).
- All message routes (`chat`).
- All call routes (`calls`).
- Itinerary dating-selection reads (`GET /itinerary/:tourRequestId/dating-selections`).

This is an age check, not identity verification. It runs after
`protectedRoute`, which loads the user from the database.

### 1.7 Gender lock

`assertGenderMutable()` (`src/modules/verification-vault/verification-vault.service.ts`)
is called by `PATCH /profile` and by dating profile create/update. If a confirmed
card locks the gender, a different value returns `409 GENDER_LOCKED`.

### 1.8 Admin MFA

Admins use TOTP plus single-use backup codes:
`POST /admin/auth/2fa/verify`, `.../totp/verify`, `.../backup-codes/verify`
(`src/modules/authentication/admin-mfa.controller.ts`,
`src/services/totp.service.ts`). This is authentication for the admin console,
separate from user identity verification. Admin actions additionally require
role permissions (`src/middleware/permissions.ts`).

## 2. Module-by-module matrix

| Surface | Identity/access gate | Age gate | Other checks |
| --- | --- | --- | --- |
| `/auth/*` | Email OTP (`otp`, `EMAIL_VERIFICATION`) | - | Password reset OTP; OAuth state (Google/Facebook/Apple) |
| `/profile/*` | Auth | - | Gender lock on gender writes |
| `/verification/*` | Auth | - | Profile KYC steps + admin review |
| `/verification/identity/*` | Auth | - | ID + selfie + OTP; admin review; appeal |
| `/verification/cards/*` | Auth | - | Card fingerprint, duplicate flag, gender confirm; admin review |
| `/dating/profile/*` | Auth | Yes | Gender lock; dating application review is admin-side |
| `/dating/swipe`, `/dating/recommendations` | **Profile KYC** | Yes | Block checks, matching, paid super-like limits |
| Other `/dating/*` (matches, likes, contacts, preferences) | Auth | Yes | - |
| `/itinerary/*` casual dating | **Profile KYC** (create with interest, select profiles) | Yes | Dating-selection read is age-only |
| `/messages/*` | Auth | Yes | - |
| `/calls/*` | Auth | Yes | - |
| `/community/*` video feed | Auth | - | **YouTube channel subscription** (channel grant lease) |
| `/forums/*` writes | **Membership** (`requireVerified`) | - | Content moderation |
| `/content/posts*` writes | **Membership** | - | AI/heuristic moderation, admin queue |
| `/listings/*` writes | **Membership** | - | Admin listing review, GELIS title workflow, badges |
| `/campaigns/*` create/publish | **Membership** | - | Admin compliance review; Hubtel-only contributions |
| `/webinars` create | **Membership** | - | Registration/capacity/payment checks for join |
| `/providers/:id/reviews` | **Membership** | - | Aggregate recomputation |
| `/events/*` register | Auth | - | Admin-only publishing |
| `/guides/*`, `/briefs/*` | Public/auth reads | - | Admin-only authoring/publishing |
| `/membership/*`, `/subscriptions/*` | Auth | - | Hubtel callback verification, Apple StoreKit verification |
| `/payment/*` | Auth (except webhooks) | - | Hubtel transaction verification |
| `/admin/*` | Admin JWT + MFA | - | Role permissions; three separate verification queues |

## 3. Other verification workflows

These are called "verification" but do not prove identity.

### 3.1 Payments

- **Hubtel callbacks** (`src/middleware/hubtel-callback.ts`): a callback is
  treated as a notification only; the stored transaction is independently
  checked with Hubtel before it is trusted.
- **`GET /payment/verify/:reference`** and **`POST /admin/payments/:id/verify-gateway`**:
  live transaction-status checks.
- **Apple IAP** (`/membership/apple/verify`, `/subscriptions/apple/verify`):
  StoreKit 2 signed transactions verified against Apple's JWS chain
  (`src/services/apple-iap.service.ts`).
- **Payment gateway credentials** (`/admin/settings/payment-gateway/*`): stored
  credentials are verified against the provider before being marked connected.

### 3.2 Community YouTube subscription

`src/services/channel-access.service.ts` is the single access decision for the
video feed. It stores a Google refresh token (encrypted), checks the user's
subscription to the configured channel, and grants a time-limited lease.
Statuses distinguish `SUBSCRIBED`, `NOT_SUBSCRIBED`, `REAUTH_REQUIRED` and
`CHECK_FAILED` (a failed check never counts as an unsubscribe). A daily job
(`src/jobs/channel-grant-reverify.ts`) re-confirms dormant grants, and reads
re-check after `YOUTUBE_READ_REVERIFY_FLOOR_MS`. iOS clients are gate-exempt for
App Store 3.2.2 (`meta.gateExempt`). See [`community-api.md`](./community-api.md).

### 3.3 Property, land and title due diligence

Listing verification is an admin workflow (`PENDING_VERIFICATION` ->
`VERIFIED`/`REJECTED`) plus a GELIS/Lands Commission search-request state machine
and badges (`VERIFIED_DATE_STAMPED`, `GELIS_CONFIRMED`, `LAWYER_REVIEWED`).
There is no external GELIS integration; a lawyer or admin records the reference
and outcome. Rent Act fields are self-reported. See
[`property-due-diligence.md`](./property-due-diligence.md).

### 3.4 Provider directory

`Provider.verification_status` marks curated supply. It is read by nearby
hotel/rental and detail endpoints and seeded by `src/seed.ts`; there is no
provider self-onboarding or admin curation endpoint.

### 3.5 Tokens, links and OAuth state

- Deep-link tokens are signed JWTs verified in
  `src/modules/deep-links/deep-link.service.ts`.
- OAuth `state` is verified for Google/Facebook/Apple flows
  (`oauth-state.ts`, `apple-oauth-state.ts`).
- Socket connections verify the access JWT
  (`src/sockets/socketHandlers.ts`).

### 3.6 Geo jurisdiction / country access blocking

`POST /geo/verify-jurisdiction` checks a client IP against the `allowed_countries`
allow-list (`src/modules/geo/`, `geoip-lite`). It is a location check, not identity.

Country access is also enforced globally:
- `src/middleware/blocked-country.ts` applies to all API requests (except `/health`, `/`, `/api-docs`, `/webhooks/*`) and blocks blocked countries (`NG`, `BD`, `IN`) plus GeoIP anonymous-proxy codes (`A1`/`A2`).
- `src/services/ip-reputation.service.ts` optionally blocks VPN/proxy/Tor/hosting IPs via ProxyCheck (`PROXYCHECK_API_KEY`) or IPQualityScore (`IPQS_API_KEY`), with Redis caching; lookups fail open on provider errors/timeouts.
- `src/seed-data/allowed-countries.ts` + `scripts/sync-allowed-countries.ts` keep the `allowed_countries` table in sync (blocked codes removed). Run `npm run db:sync-allowed-countries` after policy changes.
- Registration/phone verification rejects blocked-country E.164 numbers (`+234`, `+880`, `+91`) in the auth/profile validators.

Edge/WAF country and bot/proxy blocking is still recommended in front of the API for stronger VPN resistance.

### 3.7 Content moderation

`screenContent()` (`src/modules/content-moderation/`) calls OpenAI moderation
when `OPENAI_API_KEY` is set, falling back to a local heuristic, plus
statutory-context routing to a human queue. This is trust and safety, not
verification.

### 3.8 Operational configuration

Not enforced by code but required for the above to work: the email sender domain
must be verified with the mail provider, Apple associated domains / App Store
credentials must be configured, and the payment gateway must be verified for the
current environment before payment processing can be enabled.

## 4. Gaps and caveats

1. **Multiple identity sources, one shared predicate.** `getMemberVerification()`
   (`src/services/member-verification.service.ts`) is the single source of truth
   for member verification. Dating (`requireKYCVerification`), Community
   (`requireVerified` / `getMembershipStatus()`), `GET /verification/status`, and
   `GET /verification/cards/membership` all use it. It accepts profile KYC
   (derived `isFullyVerified()`), legacy `IdentityVerification` APPROVED, or an
   approved unexpired vault card. Card fraud signals (`REVOKED`,
   `FLAGGED_DUPLICATE`) override all sources.
2. **Context is not enforced by gates.** The card vault stores a `UserCardLink`
   `context` (`dating`, `profile`, `membership`), but the shared predicate does
   not filter by context: any approved, unexpired linked card counts.
3. **Stored vs derived verification.** `ProfileVerification.isVerified` is a
   stored admin-settable flag, while gating uses the derived `isFullyVerified()`.
   They can disagree if flags and statuses drift; the backfill script
   `scripts/backfill-dating-verification-sync.ts` exists to reconcile completed
   KYC with dating applications.
4. **Legacy model.** `UserVerification` + `VerificationLevel` are still read by
   admin user lists but are not written by the current verification flows.
5. **Duplicate helpers.** `src/helpers/profileVerification.ts` and
   `src/helpers/profile-verification.ts` are identical; only the latter is
   imported today.
6. **Biometrics are placeholders.** The identity pipeline scores liveness and
   face match with fixed values until a provider is wired.
7. **Three admin queues, three models.** `/admin/profile-verifications`
   (`ProfileVerification`), `/admin/verifications` (`IdentityVerification`) and
   `/admin/verification-cards` (`VerificationCard`) are distinct. Profile KYC
   admin approval is enough to unlock both modules via the shared predicate, but
   approving in one queue does not update the other records.
8. **Dating application approval is separate.** `DatingApplication` is an admin
   screening queue and is not the same as KYC; the swipe gate checks KYC only.
9. **`ip_address_verification` is dead.** The column and enum value exist but no
   flow sets or consumes them.
10. **YouTube access is per channel, not per video.** One verified channel
    subscription unlocks the whole feed; it is unrelated to identity.

## 5. Where to make a change

| Goal | Change |
| --- | --- |
| Gate a new publishing/transacting route | Add `requireVerified("action")` (`src/middleware/require-verified.ts`) |
| Gate a feature on member verification (dating/community) | Call `requireKYCVerification()` or `requireVerified()` as appropriate; both use the shared predicate |
| Change what counts as verified (all gates/status) | `getMemberVerification()` (`src/services/member-verification.service.ts`) |
| Change what counts as fully KYC verified (KYC step derivation) | `src/helpers/verification-status.ts` (`isFullyVerified`) |
| Change card fraud precedence / reasons | `getMemberVerification()` (`src/services/member-verification.service.ts`) |
| Gate an adult surface | Add `requireAdult("action")` |
| Change card-vault review or gender lock | `src/modules/verification-vault/` |
| Change identity-pipeline review | `src/modules/identity-verification/` |
| Change community video access | `src/services/channel-access.service.ts` (do not add a second decision path) |
