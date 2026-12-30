# Diaspora Affairs Ghana (DAGH) — Backend API

REST API for the DAGH platform: tour management, visa-on-arrival processing, itinerary generation, membership plans & subscriptions, dating & matching, messaging, voice/video calling, payments via Hubtel (with an admin console for encrypted gateway credentials and a payment master switch), and a community video feed that gates full YouTube playback behind a subscribe prompt (a subscription is to the *channel*, so one verification unlocks the whole feed; unlock state, funnel analytics, and optional server-side subscription verification via OAuth).

---

## Tech Stack

| Layer        | Technology                                                                                                                                     |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| Runtime      | Node.js 20                                                                                                                                     |
| Framework    | Express 5 + Helmet                                                                                                                             |
| Language     | TypeScript 5.9 (strict)                                                                                                                        |
| Database     | PostgreSQL + Prisma 7.4 ORM (driver adapter: `@prisma/adapter-pg`, config in `prisma.config.ts`)                                               |
| Payments     | Hubtel (Mobile Money: MTN, Telecel, AT + Cards). Credentials encrypted at rest (AES-256-GCM) and configurable at runtime via the admin console |
| File Storage | Cloudinary                                                                                                                                     |
| Real-time    | Socket.IO 4.8                                                                                                                                  |
| Auth         | JWT (access + refresh tokens), Passport (Google, Facebook, Apple)                                                                              |
| Validation   | Zod 4                                                                                                                                          |
| Email        | Resend                                                                                                                                         |
| API Docs     | Swagger (swagger-jsdoc + swagger-ui-express) at `/api-docs`                                                                                    |
| Linting      | ESLint 10 + Prettier                                                                                                                           |

---

## Getting Started

```bash
# Install dependencies
npm ci

# Set up environment
cp .env.example .env   # then fill in values

# Run migrations (Prisma 7 reads DATABASE_URL from .env via prisma.config.ts)
npx prisma migrate dev

# Generate Prisma client (output: generated/prisma, importFileExtension = "js")
npx prisma generate

# Seed database (156 tour sites across all 16 regions + ledger accounts + 9 membership plans + demo users/tours)
npm run db:seed

# Build (runs `prisma generate && tsc`; the Prisma client is compiled into dist/generated)
npm run build

# Start
npm start              # production (port 5000, or $PORT)
npm run dev            # development (nodemon + tsx hot reload)
```

## Demo accounts

`npm run db:seed` populates the database with test data for frontend development.
All demo users are `ACTIVE` and ready to log in via `POST /auth/login`:

| Role                                          | Email                   | Password      |
| --------------------------------------------- | ----------------------- | ------------- |
| Admin                                         | `admin@dagh.app`        | `Admin@12345` |
| Demo user (bookings, visa, paid subscription) | `demo@dagh.app`         | `Demo@12345`  |
| Demo user 2                                   | `demotwo@dagh.app`      | `Demo@12345`  |
| Dating profile (Ama Serwaa)                   | `dating.demo@dagh.app`  | `Demo@12345`  |
| Dating profile (Kwame Boateng)                | `dating.demo2@dagh.app` | `Demo@12345`  |
| Dating profile (Nana Yaa)                     | `dating.demo3@dagh.app` | `Demo@12345`  |

The seed also adds 4 tour packages (with locations, itineraries and pricing),
2 sample bookings, dating matches/conversations/messages, 6 visa-on-arrival
requests across all statuses (with linked payments, approvals and admin
activity logs), an itinerary-tour-booking payment, and providers (hotels, a
tour guide, car rental). The seed is idempotent — re-running it never
duplicates existing rows.

**Docker:** the build does not require a live database — `prisma.config.ts` resolves
`DATABASE_URL` with a placeholder fallback so `prisma generate` succeeds without a
build arg. The running container still needs `DATABASE_URL` (and the other env vars)
set in its environment.

```bash
docker build -t dagh-server .
docker run -p 5000:5000 dagh-server
```


---

## Admin Panel (Console)

The DAGH admin console now supports:

- **Role-based access control**: Granular permissions mapped to admin roles (SUPER_ADMIN, OPERATIONS, FINANCE, SUPPORT, plus legacy roles).
- **Multi-factor authentication**: TOTP (Authenticator apps), SMS-based codes (where wired), and single-use backup codes.
- **Admin registration**: Self-service registration creates accounts as `PENDING` pending approval; includes department/role selection.
- **Departments & roles**: Public endpoint to fetch available admin departments and roles for registration.
- **Notifications**: Per-admin in-app notifications with read/unread state; Socket.IO `admin:notification` channel for real-time delivery.

Admin authentication endpoints include: `POST /admin/auth/register`, `GET /admin/departments`, and `POST /admin/auth/2fa/*` for 2FA lifecycle management.


## Environment Variables

See `.env.example` for the full template. Key categories (all read directly from `process.env`):

```env
# Server
PORT=5000
NODE_ENV=production
API_URL=https://api.diasporansync.com

# Database
# Note: the server pins DB connections to IPv4 to avoid hangs on hosts (e.g. Neon)
# whose IPv6 path is blackholed.
DATABASE_URL=postgresql://user:password@localhost:5432/dagh
DATABASE_POOL_MAX=10            # pg pool per instance (optional, default 10)

# Redis — REQUIRED for running more than one instance behind a load balancer.
# Enables a shared Socket.IO adapter (realtime fan-out across instances),
# cross-instance presence, a shared rate-limit store, and distributed locks so
# the cron jobs run on exactly one replica. Leave unset for single-instance mode.
REDIS_URL=redis://localhost:6379

# Auth
JWT_ACCESS_SECRET=
JWT_REFRESH_SECRET=
JWT_MFA_SECRET=           # REQUIRED (non-test): short-lived pre-2FA admin MFA token; must differ from JWT_ACCESS_SECRET
JWT_SECRET=            # call/token signaling (optional, has a default)            # call/token signaling (optional, has a default)
SESSIONSECRET=

# Call / WebRTC media (LiveKit preferred; see https://cloud.livekit.io)
LIVEKIT_URL=wss://your-project.livekit.cloud
LIVEKIT_API_KEY=
LIVEKIT_API_SECRET=
CALL_SERVICE_URL=      # fallback serviceUrl when LiveKit is not configured

# Firebase Cloud Messaging (required for push notifications)
FIREBASE_PROJECT_ID=
FIREBASE_PRIVATE_KEY=
FIREBASE_CLIENT_EMAIL=

# Hubtel
# Credentials may instead be managed at runtime from Admin > Settings > Payment
# Gateway, which encrypts them at rest. A saved gateway configuration takes
# precedence; these values are the fallback for deployments that never use the
# settings screen. HUBTEL_MERCHANT_NUMBER and HUBTEL_BASE_URL are deployment
# topology, not credentials, so they stay environment-only.
HUBTEL_CLIENT_ID=
HUBTEL_CLIENT_SECRET=
HUBTEL_MERCHANT_NUMBER=
HUBTEL_BASE_URL=
# Optional. Overrides the transaction-status host used for payment verification
# and the settings screen's connection probe. Defaults to Hubtel's public host.
HUBTEL_STATUS_API_BASE=

# Encrypts payment gateway credentials at rest (AES-256-GCM).
# REQUIRED in any non-test environment. Exactly 32 bytes, as 64 hex chars or
# base64. Generate with:
#   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
# Changing this makes stored secrets undecryptable — rotate credentials through
# the settings screen afterwards.
PAYMENT_GATEWAY_ENCRYPTION_KEY=

# Cloudinary
CLOUDINARY_CLOUD_NAME=
CLOUDINARY_API_KEY=
CLOUDINARY_API_SECRET=

# Email (Resend)
# EMAIL_FROM defaults to the line below. The domain must be verified in the
# Resend dashboard (DNS records) before production sends will succeed.
RESEND_API_KEY=
EMAIL_FROM=Diaspora Affairs Ghana <noreply@diasporaadvocacygh.org>

# CORS (comma-separated origins, required)
ALLOWED_ORIGINS=http://localhost:3000

# OAuth
CLIENTID=              # Google OAuth client ID
CLIENTSECRET=          # Google OAuth client secret
REDIRECTURI=           # Google OAuth callback URL
FACEBOOK_APP_ID=
FACEBOOK_APP_SECRET=
FACEBOOK_CALLBACK_URL=
APPLE_CLIENT_ID=
APPLE_TEAM_ID=
APPLE_KEY_ID=
# Supply the .p8 either inline (with \n escapes) or as a mounted file path.
APPLE_PRIVATE_KEY=
APPLE_PRIVATE_KEY_PATH=
APPLE_CALLBACK_URL=
# App Store 3.1.1 — leave false unless the build has Apple's external-purchase entitlement.
IOS_EXTERNAL_DIGITAL_PURCHASES=false
# StoreKit 2 In-App Purchase. Must match the iOS app's bundle identifier.
APPLE_APP_BUNDLE_ID=com.simplymark.diasporansync
# App Store Connect App ID (numeric); required for Production verification.
APPLE_APP_APPLE_ID=6828555692
# Optional root overrides; Apple Root CA - G3 is built in.
# APPLE_APP_STORE_ROOT_CA_PATH=
# APPLE_APP_STORE_ROOT_CA=
# Sandbox purchases are accepted outside production by default; opt in explicitly in production.
APPLE_IAP_ALLOW_SANDBOX=false
# App Store Server API key for reconciling missed notifications.
APPLE_IAP_ISSUER_ID=
APPLE_IAP_KEY_ID=
# APPLE_IAP_PRIVATE_KEY=          # inline PEM with \n escapes
APPLE_IAP_PRIVATE_KEY_PATH=
APPLE_IAP_ENVIRONMENT=Production

# Currency
USD_TO_GHS_RATE=15.5

# Visa pricing (optional, defaults shown)
VISA_STANDARD_FEE_GHS=464
VISA_EXPEDITED_FEE_GHS=1450
VISA_STATUTORY_FEE_USD=200
```

Apple deployment runbook (Services ID, callback URL, key mounting, and the 503
checklist): [`docs/oauth-deployment-config.md`](docs/oauth-deployment-config.md).

---

## Scaling

The app runs as a single Node process per instance. To run multiple replicas
behind a load balancer:

1. **Set `REDIS_URL`** on every instance. Without it, Socket.IO messages,
   presence, and call signaling only reach sockets on the same process,
   rate-limit counters are per-instance, and each replica runs the cron jobs
   (causing duplicate payment checks / emails).
2. **Session store** is Postgres-backed (`connect-pg-simple`, `session` table
   auto-created), so OAuth/passport sessions survive restarts and are shared
   across instances.
3. **Cron jobs** (`check-pending-payments`, `subscription-expiry`,
   `channel-grant-reverify`, `call-expiry`, `push-delivery`) run under a Redis
   distributed lock and per-item claims, so
   exactly one replica executes them and crashed runs can't double-credit the
   ledger.
4. **Presence** fan-out is scoped to conversation partners & matches instead of
   broadcasting to every connected client.
5. Keep the pg connection pool per instance proportional to replica count
   (`DATABASE_POOL_MAX`). Add a Postgres read replica when read-heavy endpoints
   (tours, discovery) become hot.

> Single instance, no `REDIS_URL`: everything still works — in-memory presence,
> default per-instance rate limiting, unlocked cron jobs.

---

## Project Structure

```
prisma.config.ts                # Prisma 7 config (datasource URL from env, migration path)
prisma/                         # schema.prisma + migrations
generated/prisma/               # Generated Prisma client (compiled into dist/generated on build)
src/
├── index.ts                    # Server start + graceful shutdown
├── server.ts                   # Express app setup, middleware, route mounting
├── seed.ts                     # Database seed (156 Ghana tour sites, all 16 regions + ledger accounts + 9 membership plans)
├── config/                     # Prisma, Passport, Hubtel, session, Swagger, pricing, Cloudinary, Resend
├── helpers/                    # OTP, JWT, client refs, ledger, payment, encryption, payment gateway logger, admin activity, haversine, response, safety, call state machine, call logger, push notifications, presence, livekit
├── jobs/                       # Cron jobs (pending payments, user cleanup, call expiry, push delivery)
├── middleware/                  # Auth, admin, admin permission scopes, request ID, validation, rate limiting, Cloudinary upload, audio upload, Hubtel callback
├── modules/
│   ├── admin/                  # Admin console (dashboard, visa console, payments console, payment gateway settings)
│   ├── authentication/         # Register, login, OAuth, password reset
│   ├── common/                 # Image upload
│   ├── community-connections/  # Non-dating connection graph (discovery, requests, chat/call gate)
│   ├── data-policy/            # CMS-managed data policy (public read + admin CRUD)
│   ├── dating/                 # Dating profiles, discovery, swiping, matches
│   ├── devices/                # Device registration + notification preferences
│   ├── faq/                    # FAQ CRUD (admin) + public read
│   ├── geo/                    # Jurisdiction / geo-IP check
│   ├── itinerary/              # Itinerary generation + payment
│   ├── membership/             # Membership plans, subscriptions, priority support
│   ├── messages/               # Messaging, voice notes, calls, block/report (REST + Socket.IO)
│   ├── payment-management/     # Payment processing
│   ├── profile-management/     # Profile CRUD, verification, ethnicity
│   ├── provider-management/    # Nearby hotels
│   ├── tour-management/        # Tour CRUD, booking, admin
│   └── visa-management/        # Visa-on-arrival requests + approval
├── routes/                     # Express route definitions (28 files)
├── services/                   # Business logic (membership, payment, matching, payment gateway config, Hubtel connection probe)
├── sockets/                    # Socket.IO handlers (auth, presence, call signaling)
├── types/                      # TypeScript type augmentations (Express.User)
├── validator/                  # Zod schemas (27 files)
└── views/                      # HTML/CSS for OAuth/payment callback pages
```

---

## API Endpoints

> **Detailed developer reference:** see `docs/api-reference.md` for every
> endpoint with payloads and examples, `docs/admin-console-api.md` for the admin
> console surface + frontend wiring patterns, `docs/admin-gateway-registration.md`
> for the Admin Gateway registration flow, `docs/verification-flow.md` for
> the identity-verification integration guide,
> `docs/verification-inventory.md` for which verification each module uses,
> `docs/call-integration-guide.md`
> for the voice/video calling frontend integration guide,
> `docs/payment-gateway-settings.md` for the Hubtel gateway settings console
> (encrypted credentials, connection test, master switch) and
> `docs/payment-gateway-frontend-guide.md` for the **frontend integration
> guide** (contracts, state machine, error cases, reference client),
> `docs/payment-control-system.md` for the payment enable/disable toggle
> (admin API + public status endpoint), and `docs/push-notifications.md` for
> the push notification architecture. See `docs/admin-broadcasts.md` for
> admin-authored service announcements and opt-in promotional push broadcasts
> (audience preview, scheduling, delivery lifecycle, and consent rules). See
> `docs/youtube-video-feed-setup.md` for the credentials and steps required to
> populate the community YouTube video feed, `docs/community-api.md` for the
> community feed API reference, `docs/community-module-3-blueprint-map.md` for
> the Module 3 blueprint-to-code map, `docs/module3-keys-for-project-manager.md`
> for the external keys the project needs, and
> `docs/access-grants.md` for **complimentary (comped) membership** — how an
> admin grants a specific user paid-tier access without a payment, including
> admin-controlled **lifetime free** accounts that waive every service fee, and
> `docs/app-store-review-remediation.md` for the **iOS App Store review
> checklist** (membership IAP gate, Sign in with Apple, account deletion,
> icon, and cold-start mitigation). See
> `docs/contact-discovery-and-start-region.md` for **app-wide contact
> discovery** (phone-format matching, email matching, invite links) and the
> **tour start-region inference** rules. See
> `docs/frontend-forums-comments-guide.md` for the **forums & comments**
> frontend integration reference and `docs/trust-compliance-infrastructure.md`
> for the trust/compliance implementation status and permission matrix.
> **App team:** `docs/frontend-integration-updates.md` collects the latest
> backend changes you need to act on (universal discovery & heritage, 18+
> enforcement, iOS community exemption, itinerary dates/pace/export).

All endpoints return responses in a standardized envelope:

**Success (single item):**

```json
{
  "success": true,
  "data": { ... },
  "message": "Optional success message"
}
```

**Success (paginated):**

```json
{
  "success": true,
  "data": [ ... ],
  "pagination": {
    "total": 42,
    "page": 1,
    "limit": 20,
    "totalPages": 3
  }
}
```

**Error:**

```json
{
  "success": false,
  "error": "Human-readable error message",
  "details": "Optional additional context (dev only)"
}
```

### Authentication

| Method | Endpoint                       | Auth   | Description                             |
| ------ | ------------------------------ | ------ | --------------------------------------- |
| POST   | `/auth/register`               | Public | Register with email/password            |
| POST   | `/auth/login`                  | Public | Login (returns access + refresh tokens) |
| POST   | `/auth/logout`                 | Bearer | Logout (revokes all refresh tokens)     |
| POST   | `/auth/verify-otp`             | Public | Verify email OTP                        |
| POST   | `/auth/resend-otp`             | Public | Resend verification OTP                 |
| POST   | `/auth/refresh-token`          | Public | New access token + the signed-in user (same shape as `/auth/login`, so one client session handler covers both) |
| POST   | `/auth/request-reset-password` | Public | Request password reset OTP              |
| POST   | `/auth/reset-password`         | Public | Reset password with OTP                 |
| GET    | `/auth/google`                 | Public | Google OAuth redirect                   |
| GET    | `/auth/google/callback`        | Public | Google OAuth callback                   |
| GET    | `/auth/google/failed`          | Public | Google OAuth failure page               |
| GET    | `/auth/google/success`         | Public | Google OAuth success page               |
| GET    | `/auth/facebook`               | Public | Facebook OAuth redirect                 |
| GET    | `/auth/facebook/callback`      | Public | Facebook OAuth callback                 |
| GET    | `/auth/facebook/failed`        | Public | Facebook OAuth failure page             |
| GET    | `/auth/facebook/success`       | Public | Facebook OAuth success page             |
| GET    | `/auth/apple`                  | Public | Apple Sign In redirect                  |
| POST   | `/auth/apple/callback`         | Public | Apple Sign In callback                  |
| GET    | `/auth/apple/failed`           | Public | Apple OAuth failure page                |
| GET    | `/auth/apple/success`          | Public | Apple OAuth success page                |

Apple accounts are keyed by Apple's stable `sub` claim (`User.appleId`), not by
email or provider alone. A first-time Apple user must supply an email (Apple can
hide it with a private relay address); existing linked accounts can sign in
without one. `/auth/apple` returns `503` when the Apple key/client configuration
is missing or unreadable.

### Profile Management

| Method | Endpoint             | Auth   | Description                                                 |
| ------ | -------------------- | ------ | ----------------------------------------------------------- |
| POST   | `/profile/init`      | Bearer | Initialize profile                                          |
| GET    | `/profile/account`   | Bearer | Get own login profile                                       |
| PATCH  | `/profile/account`   | Bearer | Update own username, name, or profile image                 |
| DELETE | `/profile/account`   | Bearer | Permanently delete the account and owned data               |
| PATCH  | `/profile`           | Bearer | Update own `fullName`, `gender`, `dateOfBirth`, `ethnicity` |
| PATCH  | `/profile/ethnicity` | Bearer | Set ethnicity                                               |

`DELETE /profile/account` requires the current `password` for email/password
accounts; OAuth-only accounts are deleted on authentication alone. Sign in with
Apple accounts also have their Apple grant revoked (best-effort) before deletion,
satisfying App Store account-deletion requirements.

### Profile Verification

| Method | Endpoint                               | Auth   | Description                                                               |
| ------ | -------------------------------------- | ------ | ------------------------------------------------------------------------- |
| POST   | `/verification/init`                   | Bearer | Initialize verification                                                   |
| POST   | `/verification/phone/send-otp`         | Bearer | Send phone verification OTP (returns `challengeId`)                       |
| POST   | `/verification/phone/verify-otp`       | Bearer | Verify phone OTP (requires `challengeId` + `code`)                        |
| POST   | `/verification/bio_profile_url`        | Bearer | Submit bio profile URL                                                    |
| POST   | `/verification/bio_document_urls`      | Bearer | Submit bio documents (hashed number/last4 + optional extracted metadata) |
| GET    | `/verification/status`                 | Bearer | Full verification status (per-step status, current step, completed steps) |
| GET    | `/verification/validation-step/status` | Bearer | Get current verification step                                             |

#### Phone OTP contract

The OTP flow uses a **challenge ID** pattern:

1. `POST /verification/phone/send-otp` — sends a 6-digit code and returns a `challengeId` (UUID), `expiresAt` (10 min), and `resendAvailableAt` (1 min). Resending invalidates all older active codes.
2. `POST /verification/phone/verify-otp` — requires `challengeId` and `code` (6 digits). Returns stable error codes: `OTP_INVALID`, `OTP_EXPIRED`, `OTP_CHALLENGE_NOT_FOUND`.

Phone numbers are normalized to digits-only before storage (strips `+`, spaces, dashes, parentheses). A code sent to `+233501234567` works with `233501234567`.

Rate limits: 10 OTP requests per 15 minutes per IP. Never logs raw OTP values.

#### Verification status response

`GET /verification/status` returns two existence flags to avoid routing confusion:

```json
{
  "success": true,
  "data": {
    "verificationProfileExists": true,
    "datingProfileExists": false,
    "isVerified": false,
    "currentStep": "DOCUMENT_VERIFICATION",
    "verificationMessage": null,
    "steps": {
      "PHONE_NUMBER_VERIFICATION": { "status": "VERIFIED", "verificationMessage": null },
      "PROFILE_IMAGE_VERIFICATION": { "status": "PENDING", "verificationMessage": null },
      "DOCUMENT_VERIFICATION": { "status": "PENDING", "verificationMessage": null }
    },
    "completedSteps": ["PHONE_NUMBER_VERIFICATION"]
  }
}
```

- `verificationProfileExists` — whether a `UserProfile` record exists (required for verification)
- `datingProfileExists` — whether a `DatingProfile` exists (separate from verification)
- `isVerified` — `true` **only** when all required steps are verified (derived, not stored)
- `currentStep` — the next actionable step; always agrees with individual step states
- Rejected steps include `verificationMessage` with the admin's rejection reason

`GET /verification/validation-step/status` returns the current step and its review state:

```json
{
  "success": true,
  "data": {
    "current_step": "DOCUMENT_VERIFICATION",
    "status": "REJECTED",
    "verification_message": "Expired document"
  }
}
```

- `current_step` is one of `PHONE_NUMBER_VERIFICATION`, `PROFILE_IMAGE_VERIFICATION`, `DOCUMENT_VERIFICATION` (an optional `?step=` query overrides inference).
- `status` is `PENDING` (awaiting review), `VERIFIED` (step completed/approved), or `REJECTED` (an admin rejected the step). `verification_message` is included only when `status` is `REJECTED` and contains the admin's rejection reason.

Verification flows: phone OTP → `bio_profile_url` (face scan) → `bio_document_urls` (passport/Ghana card). The document submission accepts optional client-extracted card details; the backend does not run OCR, and document numbers/MRZ are stored as hashes only.

### Tour Management

| Method | Endpoint                               | Auth   | Description                        |
| ------ | -------------------------------------- | ------ | ---------------------------------- |
| GET    | `/tours`                               | Public | List tours (filterable, paginated) |
| GET    | `/tours/:tourId`                       | Public | Get tour details                   |
| POST   | `/tours`                               | Admin  | Create tour                        |
| PUT    | `/tours/:id`                           | Admin  | Update tour                        |
| DELETE | `/tours/:id`                           | Admin  | Delete tour                        |
| POST   | `/tours/:id/itinerary`                 | Admin  | Create tour itinerary              |
| PUT    | `/tours/itinerary/:id`                 | Admin  | Update tour itinerary              |
| DELETE | `/tours/itinerary/:id`                 | Admin  | Delete tour itinerary              |
| POST   | `/tours/bookings`                      | Bearer | Book a tour (Hubtel checkout)      |
| POST   | `/tours/initiate-booking-momo`         | Bearer | Book a tour (Mobile Money)         |
| POST   | `/tours/hubtel-callback`               | Hubtel | Hubtel payment callback            |
| GET    | `/tours/bookings/my`                   | Bearer | Get user's bookings                |
| PATCH  | `/tours/user-itineraries/:itineraryId` | Bearer | Update user itinerary              |
| DELETE | `/tours/bookings/:bookingId`           | Bearer | Cancel booking                     |

#### Albums

`GET /tours/albums` returns category and region albums (`key`, `title`, `coverImage`, `siteCount`, `packageCount`);
`GET /tours/albums/category/:tag` and `GET /tours/albums/region/:region` return `{ album, sites, tours, pagination }`.

#### Destination detail content

Every `TourSite` carries `history`, `imageUrl` and `imageCredit` for the frontend destination-detail page.
The seed fills all 156 sites across the 16 regions with a distinct hero image per site, so cards never
reuse the same photo. Sites without a suitable licensed photo use a unique Wikimedia Maps location image.
A moderated gallery sits alongside the hero image:

| Method | Endpoint                             | Auth   | Description                                                   |
| ------ | ------------------------------------ | ------ | ------------------------------------------------------------- |
| GET    | `/tour-sites/:siteId/photos`         | Public | List the site's approved experiences (text-only rows have `url: null`) |
| POST   | `/tour-sites/:siteId/photos`         | Bearer | Submit a `caption` and/or image (multipart or JSON); stored PENDING |
| PATCH  | `/tour-sites/:siteId/photos/:photoId` | Bearer (owner) | Edit the caption; resets the row to PENDING |
| DELETE | `/tour-sites/:siteId/photos/:photoId` | Bearer (owner/admin) | Delete the experience and its Cloudinary asset |
| GET    | `/tour-sites/admin/photos`           | Admin  | Moderation queue (`?status=`; defaults to `PENDING`)    |
| POST   | `/tour-sites/admin/photos/:photoId/approve` | Admin | Approve a pending experience                          |
| POST   | `/tour-sites/admin/photos/:photoId/reject`  | Admin | Reject an experience (body: `rejectReason`)           |

#### User-submitted and admin-created tour sites

| Method | Endpoint                            | Auth   | Description                                                                                          |
| ------ | ----------------------------------- | ------ | ---------------------------------------------------------------------------------------------------- |
| POST   | `/tour-sites/admin`                 | Admin  | Add a site directly to the live catalogue (`tours.edit`; same fields, `description` required)         |
| POST   | `/pending-sites`                    | Bearer | Submit a site (name, region, lat/lng, free-text category, `description`, `history`, `imageUrl`, `imageCredit`) |
| GET    | `/pending-sites/mine`               | Bearer | The caller's own submissions and their moderation status                                             |
| GET    | `/pending-sites/admin`              | Admin  | Moderation queue (`?status=pending&page=&limit=`)                                                    |
| POST   | `/pending-sites/admin/:siteId/approve` | Admin | Approve — migrates into `tour_sites`, carrying `history`/`imageCredit`, and emails the submitter  |
| POST   | `/pending-sites/admin/:siteId/reject`  | Admin | Reject with a reason and email the submitter                                                     |

### Itinerary Generation

| Method | Endpoint                                      | Auth   | Description                                                                                                                    |
| ------ | --------------------------------------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------ |
| GET    | `/itinerary/sites`                            | Public | List all Ghana tour sites                                                                                                      |
| POST   | `/itinerary/request`                          | Bearer | Submit tour request with site selections (`startDate`, `pace`, `casualDatingInterest=true` requires KYC)                      |
| GET    | `/itinerary/requests`                         | Bearer | Get user's tour requests                                                                                                       |
| GET    | `/itinerary/my-itineraries`                   | Bearer | Get user's generated itineraries                                                                                               |
| GET    | `/itinerary/:tourRequestId`                   | Bearer | Get generated itinerary by request ID (includes `datingSelections` + per-day `socialBlocks` when dating profiles are selected) |
| GET    | `/itinerary/:tourRequestId/export.ics`        | Bearer | Export the generated itinerary as an iCalendar (.ics) file                                                                     |
| POST   | `/itinerary/:tourRequestId/generate`          | Bearer | Authorise and start generation (iOS path; membership, free mode or prior purchase)                                            |
| POST   | `/itinerary/:tourRequestId/payment`           | Bearer | Initiate itinerary payment (returns top-level `checkoutUrl`; blocked on iOS)                                                    |
| POST   | `/itinerary/payment-callback`                 | Hubtel | Hubtel payment callback                                                                                                        |
| POST   | `/itinerary/:tourRequestId/dating-selections` | Bearer | Select recommended dating profiles to merge into the itinerary (KYC-gated)                                                     |
| GET    | `/itinerary/:tourRequestId/dating-selections` | Bearer | List dating profiles merged into a tour's itinerary                                                                            |

#### Planning options

`POST /itinerary/request` accepts two optional trip-shape fields:

- `startDate` (ISO date) — when set, every generated day carries its real date
  (`date: "YYYY-MM-DD"` on the day payload, day 1 = arrival).
- `pace` (`RELAXED | BALANCED | PACKED`, default `BALANCED`) — caps sites per
  touring day at 2 / 3 / 4.

When `ITINERARY_USE_ROAD_DISTANCE=true` (requires `GOOGLE_MAPS_API_KEY`), the
planner uses Google road distance instead of straight-line km; each day then
reports `distanceKm` and `driveTimeMin`. The road matrix is skipped above
`ITINERARY_ROAD_DISTANCE_MAX_SITES` (default 25) as a cost guard.

#### Payment response

`POST /itinerary/:tourRequestId/payment` returns the Hubtel checkout URL at the top level so the frontend can redirect immediately:

```json
{
  "success": true,
  "data": {
    "tourRequestId": "tour_request_id",
    "paymentId": "payment_id",
    "checkoutUrl": "https://checkout.hubtel.com/session/cs_123456",
    "checkoutId": "checkout_id",
    "clientReference": "ref",
    "paymentData": { "responseCode": "0000", "data": { "checkoutUrl": "https://..." } }
  },
  "message": "Payment initiated. Proceed to complete payment to view itinerary."
}
```

If the provider does not return a checkout URL, the endpoint fails with `502`.

#### iOS generation

On iOS, use `POST /itinerary/:tourRequestId/generate` instead of the Hubtel
checkout. It returns `{ "granted": true, "tourRequestId": "..." }` when the
account has an active membership, a still-valid paid period, free-mode access,
an admin grant or a prior purchase for the trip. A nonmember gets
`403 MEMBERSHIP_REQUIRED` and should be sent to the plan screen. Paid
`POST /itinerary/:tourRequestId/payment` is rejected on iOS with
`403 DIGITAL_PURCHASE_REQUIRES_IAP`; free-mode and fee-waived access still pass
because they create no checkout. Retrying `generate` is safe. While generation
runs, `GET /itinerary/:tourRequestId` keeps returning `403 PAYMENT_REQUIRED`
until the plan is ready.

#### Tour-to-dating integration

Setting `casualDatingInterest: true` on `POST /itinerary/request` opts the trip into casual-dating
recommendations. This is gated behind **full KYC verification** (phone + profile image + documents):

- Unverified users get `403` with an `action: "COMPLETE_VERIFICATION"` payload prompting them to verify.
- The dating module (`/dating/recommendations`, dating-profile selection) is gated by the same KYC check.

`GET /dating/recommendations?tourRequestId=<uuid>` filters ranked candidates by the trip's **geofence**
(centroid + spread of the selected tour sites) and **schedule overlap** (availability window vs. the trip
window). Candidates expose `scheduleOverlapDays` and `withinGeofence`, and those with non-overlapping
availability windows are filtered out.

Selected profiles are saved via `POST /itinerary/:tourRequestId/dating-selections` and merged into the
generated itinerary as `socialBlocks` on each touring day, plus a flat `datingSelections` list.

### Visa-on-Arrival

| Method | Endpoint                            | Auth   | Description                |
| ------ | ----------------------------------- | ------ | -------------------------- |
| POST   | `/visa-requests`                    | Bearer | Create visa request        |
| GET    | `/visa-requests`                    | Bearer | Get user's visa requests   |
| GET    | `/visa-requests/:requestId/status`  | Bearer | Get visa status            |
| POST   | `/visa-requests/:requestId/payment` | Bearer | Initiate visa payment      |
| POST   | `/visa-requests/payment-callback`   | Hubtel | Hubtel payment callback    |
| GET    | `/visa-requests/pricing/:visaType`  | Public | Get visa pricing breakdown |

### Payments

| Method | Endpoint                                  | Auth   | Description                                                                                             |
| ------ | ----------------------------------------- | ------ | ------------------------------------------------------------------------------------------------------- |
| GET    | `/payment/status`                         | Public | Check whether payments are currently enabled (frontend uses this to skip payment screens when disabled) |
| POST   | `/payment/initialize`                     | Bearer | Initialize a payment                                                                                    |
| GET    | `/payment/verify/:reference`              | Bearer | Verify payment status                                                                                   |
| GET    | `/payment/transaction-status/:posSalesId` | Bearer | Check transaction status                                                                                |
| GET    | `/payment/processing`                     | Public | Payment processing page                                                                                 |
| GET    | `/payment/p.js`                           | Public | Payment redirect script                                                                                 |

`POST /payment/initialize` applies the same iOS 3.1.1 gate when
`targetType=MEMBERSHIP_SUBSCRIPTION`: iOS clients get
`403 DIGITAL_PURCHASE_REQUIRES_IAP` before a payment row or Hubtel call is made.

### Messaging & Chat

| Method | Endpoint                                  | Auth   | Description                                                                                      |
| ------ | ----------------------------------------- | ------ | ------------------------------------------------------------------------------------------------ |
| POST   | `/messages`                               | Bearer | Send a text or media message (`receiverId`, `content`, `type`, `mediaUrl`, `mediaDuration`, optional `clientId` for idempotent retries); optional E2E fields `ciphertext`, `nonce`, `aad`, `encryptionVersion` |
| POST   | `/messages/voice-note`                    | Bearer | Upload and send a voice note (multipart: `audio` file, `receiverId`, `mediaDuration`, optional `clientId`). Max 15MB. |
| POST   | `/messages/batch`                         | Bearer | Flush up to 50 queued messages in one request; returns per-item `CREATED`/`DUPLICATE`/`SKIPPED`/`FAILED` results and counts |
| GET    | `/messages/sync`                          | Bearer | Pull sent and received messages after `since` (cursor), for reconnecting after being offline |
| GET    | `/messages/matches`                       | Bearer | Get active user matches ("New Matches" carousel)                                                 |
| GET    | `/messages/conversations`                 | Bearer | List conversations with unread counts, partner profiles, and `lastActiveAt` (includes group conversations with `isGroup`/`memberCount`) |
| GET    | `/messages/conversations/:conversationId` | Bearer | Get messages in a conversation (marks unread as read)                                            |
| POST   | `/messages/groups`                        | Bearer | Create a group chat (`name`, `memberIds[]`; creator becomes OWNER; members must be communicable/not blocked) |
| GET    | `/messages/groups/:conversationId`        | Bearer | Get group details and active members |
| POST   | `/messages/groups/:conversationId/members` | Bearer | Add members to a group (`memberIds[]`; OWNER/ADMIN) |
| DELETE | `/messages/groups/:conversationId/members/:userId` | Bearer | Remove a member (OWNER/ADMIN) or leave group (self) |
| POST   | `/messages/groups/:conversationId/messages` | Bearer | Send a group message (`content`, `type`, `mediaUrl`, optional `clientId`) |
| PATCH  | `/messages/:messageId/read`               | Bearer | Mark a specific message as read                                                                  |
| PATCH  | `/messages/:messageId/delivered`          | Bearer | Mark a received message as delivered (device receipt; read state is separate)                    |

Text messages, voice notes, and calls are allowed when the pair has a mutual
dating match **or** an accepted community connection. A denied send returns
`403` with `{ "code": "NOT_MATCHED" }` (the code is kept for compatibility and
means "no chat access"); blocking is checked separately and always wins.

Group chat MVP: group messages are stored with `receiverId=null` and fan out to active group members (socket + push outbox). Group E2EE and per-user group read receipts are not fully implemented yet.

### Safety (Block & Report)

| Method | Endpoint                     | Auth   | Description                                          |
| ------ | ---------------------------- | ------ | ---------------------------------------------------- |
| POST   | `/messages/block`            | Bearer | Block a user — prevents messages and calls both ways |
| DELETE | `/messages/block/:blockedId` | Bearer | Unblock a user                                       |
| POST   | `/messages/report`           | Bearer | Report a user (`targetId`, `reason`, `details`)      |

### Devices

| Method | Endpoint                             | Auth   | Description                                                                                                                                               |
| ------ | ------------------------------------ | ------ | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| POST   | `/devices/register`                  | Bearer | Register or update a device for push notifications (upsert on `userId` + `deviceId`; stores Expo/FCM/APNs/VoIP tokens, optional E2E `publicKey`/`keyVersion`, updates `lastSeenAt` every launch) |
| GET    | `/devices/users/:userId/encryption-keys` | Bearer | List a user's device public keys for E2E key agreement |
| DELETE | `/devices/:deviceId`                 | Bearer | Unregister a device (also disabled server-side on logout)                                                                                                 |
| GET    | `/devices/notifications/preferences` | Bearer | Get notification preferences (e.g. `messagesEnabled`)                                                                                                     |
| PATCH  | `/devices/notifications/preferences` | Bearer | Update notification preferences (`{ "messagesEnabled": boolean }`)                                                                                        |
| GET    | `/devices/brief/preferences`         | Bearer | Daily Brief preferences: `topics`, `mutedTopics`, `maxPushItems` (1–5), `deliveryTime` (`HH:mm`, Africa/Accra)                                              |
| PATCH  | `/devices/brief/preferences`         | Bearer | Update any subset of the Brief preferences (arrays are replaced; `topics: []` clears the explicit choice)                                                   |

#### Message push notifications

`POST /messages` and `POST /messages/voice-note` persist the message
**and** write a durable `MessagePushDelivery` outbox record for the recipient in
the **same database transaction**. The API returns the created message
immediately (with a non-blocking `notification: { status: "QUEUED" }` field) and
a worker delivers the push in the background:

- Every **enabled** device belonging to the recipient is targeted; the sender's
  devices are never targeted.
- Each delivery carries a canonical `NEW_MESSAGE` data payload with
  `messageId`, `conversationId`, `senderId`, `senderName`, `senderAvatarUrl`,
  `messageType`, `route`, and `schemaVersion` so tapping the notification opens
  the exact chat.
- The visible body is built server-side per type: `TEXT` (sanitized/truncated
  ~120 chars), `Sent a voice message`, `Sent a photo`, `Sent a video`, or
  `New message`.
- Android uses a dedicated `messages` notification channel (default sound, not
  the call ringtone).
- Deliveries retry transient provider failures with bounded exponential backoff
  (max 5 attempts), fetch Expo receipts to confirm delivery, and automatically
  disable + clear tokens the provider rejects (`DeviceNotRegistered`).
- Recipients can opt out globally via `PATCH /devices/notifications/preferences`.

### Dating

| Method | Endpoint                              | Auth   | Description                                                                                                                                                 |
| ------ | ------------------------------------- | ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/dating/profile`                     | Bearer | Get your dating profile + discovery preferences                                                                                                             |
| POST   | `/dating/profile/init`                | Bearer | Initialize your dating profile (accepts the full creation payload)                                                                                          |
| PATCH  | `/dating/profile`                     | Bearer | Update profile settings (basic info, education & career, cultural background, interests, goals, photos) + account fields                                    |
| GET    | `/dating/profile/status`              | Bearer | Profile existence + completion status (skip onboarding for returning users)                                                                                 |
| GET    | `/dating/profile/:userId`             | Bearer | View another user's public dating profile (blocked and same-gender users excluded)                                                                          |
| GET    | `/dating/preferences`                 | Bearer | Get your discovery preferences                                                                                                                              |
| PUT    | `/dating/preferences`                 | Bearer | Set discovery preferences (age/distance/visibility; `genderPreference` is accepted but ignored by the compliance rule)                                      |
| GET    | `/dating/recommendations`             | Bearer | Ranked discovery candidates with `relationshipStatus` and `canSendInterest` (KYC-gated; `?tourRequestId=` restricts to a tour's geofence + schedule window) |
| POST   | `/dating/swipe`                       | Bearer | Swipe LIKE / SUPER_LIKE / PASS. Mutual LIKE creates a match + conversation.                                                                                 |
| GET    | `/dating/matches`                     | Bearer | List

`GET /dating/contacts/matches` returns phonebook contacts who are on the app.
It now applies the opposite-gender dating rule by default; pass `scope=people`
(or `allGenders=true`) for the full contact book. Once a dating application is
`APPROVED`, gender is immutable: gender writes from `PATCH /profile` and the
dating profile endpoints return `409` with the locked gender (re-saving the same
value is allowed).

### Safety & Moderation

| Endpoint | Description |
|---|---|
| `POST /dating/block/{targetId}` | Block a user — prevents them from appearing in recommendations and blocks all future interaction. Audit logged. |
| `POST /dating/report/{targetId}` | Report a user for moderation with a reason. Audit logged. |

### Recommendation Enhancements (`GET /dating/recommendations`)

| Field | Description |
|---|---|
| `isPrimary: boolean` | Marks the candidate's first photo as the primary/main image |
| `photoCount: number` | How many photos the candidate has |
| `photoRatio: number` | Profile photo completeness ratio (0-100%) |
| `reasons: String[]` (top 3) | e.g., `"Shared 3 interests"`, `"Complete profile"`, `"Nearby (5km)"`, `"Great match"` |
| `isLuckyToday: boolean` | 30% daily chance — candidate marked as "surprise me" to encourage exploration |
| `stackType: String` | `"MOST_COMPATIBLE"` (first 3 candidates), `"NEW_PROFILES"` (last 1-2), `"NONE"` (rest) |

### Manual Profile Discovery

| Endpoint | Description |
|---|---|
| `GET /dating/profile/search?name=` | Find a user's public dating profile by name (no ID needed) |
| `GET /dating/profile/share` | Generate a shareable profile link: `{ shareUrl, url, primaryImage, note }` |

### Sharing Profile with Images

When sharing a profile URL on social media, the following OG metadata is included:
- `ogTitle`: `"<Name>'s Dating Profile"`
- `ogDescription`: Profile headline + about text
- `ogImage`: User's primary photo URL (or fallback)
- `ogUrl`: The profile search URL

The frontend profile search page must render these Open Graph tags for social media previews to include the user's photo.

### Existing Endpoints ( unchanged )

 your active matches                                                                                                                                    |
| GET    | `/dating/likes-received`              | Bearer | List users who liked you                                                                                                                                    |
| GET    | `/dating/likes-sent`                  | Bearer | List outgoing interests you sent (cursor-paginated, newest first)                                                                                           |
| GET    | `/dating/relationship-status/:userId` | Bearer | Get relationship status with a specific user                                                                                                                |
| DELETE | `/dating/matches/:matchId`            | Bearer | Unmatch a user                                                                                                                                              |

#### Recommendations with relationship state

Each recommendation includes `relationshipStatus` and `canSendInterest`:

```json
{
  "userId": "user_id",
  "profile": {},
  "relationshipStatus": "INTEREST_SENT",
  "canSendInterest": false
}
```

Stable relationship states: `NONE`, `INTEREST_SENT`, `INTEREST_RECEIVED`, `MATCHED`, `PASSED`, `BLOCKED`.

- `canSendInterest` is `true` only for `NONE` and `INTEREST_RECEIVED`
- Blocked users are excluded from recommendations
- Matched profiles are never presented as available to Like

#### Outgoing interests (likes sent)

`GET /dating/likes-sent` returns a cursor-paginated list of outgoing interests with target user profiles:

```json
{
  "success": true,
  "data": {
    "items": [
      {
        "id": "interest_id",
        "targetUserId": "user_id",
        "direction": "LIKE",
        "status": "PENDING",
        "createdAt": "2026-08-18T12:00:00.000Z",
        "targetUser": {
          "id": "user_id",
          "profile": { "fullName": "Example User", "photos": ["..."] }
        }
      }
    ],
    "nextCursor": null
  }
}
```

Status enum: `PENDING`, `MATCHED`. A mutual Like transitions from `PENDING` to `MATCHED` atomically.

#### Single-profile relationship status

`GET /dating/relationship-status/:userId` returns the relationship with a specific user, including `interestId` and `sentAt` when an outgoing interest exists.

Dating real-time events via Socket.IO: `match:mutual` (both users on mutual like), `match:incoming` (target received a like), plus existing `presence:status` / `presence:info`.

Swipe endpoints are rate-limited (200 swipes / 15 min per IP) to prevent abuse.
Dating discovery and profile selection are gated behind full KYC verification (see
[Tour-to-dating integration](#itinerary-generation)).

> **Opposite-gender rule (legal compliance):** MALE viewers see only FEMALE
> profiles and FEMALE viewers see only MALE profiles across recommendations,
> swipes/likes/matches, profile lookup/search, dating contacts, tour dating
> selections, and proximity alerts. `genderPreference` is accepted but ignored.
> Users with `OTHER`, `NON_BINARY`, `PREFER_NOT_TO_SAY`, `null`, or an unknown
> gender see no dating candidates. Stored genders are normalized on write; the
> migration cleans legacy values and adds a database `CHECK` constraint.

### Calls

| Method | Endpoint                 | Auth   | Description                                                                   |
| ------ | ------------------------ | ------ | ----------------------------------------------------------------------------- |
| POST   | `/calls`                 | Bearer | Initiate a 1:1 voice/video call (rate-limited: 5/recipient/10min, 20/caller/hour) |
| POST   | `/calls/group`           | Bearer | Start a group call for a group conversation (`conversationId`, `callType`) (MVP signaling/data) |
| GET    | `/calls/history`         | Bearer | Get call history (cursor-paginated, last 50)                                  |
| GET    | `/calls/:callId`         | Bearer | Get current call state                                                        |
| POST   | `/calls/:callId/answer`  | Bearer | Answer an incoming 1:1 call (returns LiveKit token) — receiver only           |
| POST   | `/calls/:callId/decline` | Bearer | Decline an incoming 1:1 call — receiver only                                 |
| POST   | `/calls/:callId/cancel`  | Bearer | Cancel an outgoing 1:1 call — caller only                                    |
| POST   | `/calls/:callId/end`     | Bearer | End an active call — either participant                                       |
| POST   | `/calls/:callId/join`    | Bearer | Join a group call (participant) |
| POST   | `/calls/:callId/leave`   | Bearer | Leave a group call (ends when no active participants remain) |
| GET    | `/calls/:callId/participants` | Bearer | Get group call participants/state |
| POST   | `/calls/:callId/token`   | Bearer | Generate a short-lived LiveKit token (120s TTL)                               |
| POST   | `/calls/token`           | Bearer | **[DEPRECATED]** Legacy token generation                                      |

Group calls are a backend MVP (signaling/data + participant state). Real multi-party media requires an SFU/media provider and client integration.

**Call state machine:**

```
INITIATING → RINGING → ANSWERED → ENDED
                      ↘ DECLINED
                      ↘ CANCELLED
                      ↘ MISSED (auto-expired, cron)
                      ↘ FAILED
```

`RINGING` and `ANSWERED` may also transition to `FAILED`. All transitions are enforced server-side with a compare-and-set update; terminal states are final.

**Behavior:**

- Atomic creation: `POST /calls` locks both user rows, rejects duplicate active calls for either user, and commits a single `RINGING` call (`CallAuditLog` transition records answer/decline/cancel/end/expire)
- Atomic transitions via `SELECT FOR UPDATE` row locking + audit trail (`CallAuditLog`)
- Busy check: prevents calls if either party is already in an active call (checked inside the creation transaction, so Answer cannot race Cancel/Decline/timeout)
- Ringing timeout: unanswered calls auto-expire after `expiresAt` (durable cron every 10s, `SELECT ... FOR UPDATE`)
- Rate limiting: 5 calls per recipient per 10min, 20 per caller per hour
- Idempotency: `idempotencyKey` in request body prevents duplicate call creation (5min TTL)
- **Push delivery:** `POST /calls` enqueues a durable outbox row per enabled receiver device and responds immediately. A worker (every 10s) delivers them — FCM high-priority data-only message on Android, Expo Push elsewhere — fetches Expo receipts, stores accepted/rejected status, retries transient failures with bounded exponential backoff, and disables + removes tokens the provider rejects (`DeviceNotRegistered`). No incoming-call push is ever sent to the caller's devices.
- **State-change pushes:** `DECLINED`, `CANCELLED`, `MISSED`, `ENDED`, and `FAILED` push a `CALL_STATE_CHANGED` notification to both participants so obsolete incoming-call screens are dismissed
- LiveKit: short-lived tokens (120s) for media server access, generated backend-only for the same room
- Blocking: blocked users cannot initiate calls to each other

### Membership Plans & Tiers

| Method | Endpoint                       | Auth   | Description                                                                 |
| ------ | ------------------------------ | ------ | --------------------------------------------------------------------------- |
| GET    | `/membership/plans`            | Public | List all active membership plans with pricing, intervals, and features      |
| POST   | `/membership/subscribe`        | Bearer | Subscribe to a plan (free activates immediately, paid returns checkout URL) |
| GET    | `/membership/my-subscription`  | Bearer | Get current user's subscription with plan details and status                |
| POST   | `/membership/support`          | Bearer | Create a priority support ticket (paid tiers only)                          |
| POST   | `/membership/payment-callback` | Hubtel | Hubtel payment callback for subscription payments (idempotent)              |
| POST   | `/membership/apple/verify`     | Bearer | Verify a StoreKit 2 transaction and activate/renew the membership            |
| POST   | `/membership/apple/restore`    | Bearer | Restore access from StoreKit currentEntitlements (legacy alias)             |
| POST   | `/membership/apple/notifications` | Apple | App Store Server Notifications V2 webhook (renewals, refunds, expiries)   |
| GET    | `/subscriptions/status`        | Bearer | Current premium entitlement, auto-renew status and `appAccountToken`        |
| POST   | `/subscriptions/apple/verify`  | Bearer | Verify a StoreKit 2 transaction and update entitlement                      |
| POST   | `/subscriptions/apple/restore` | Bearer | Restore access from signed currentEntitlements transactions                 |
| POST   | `/subscriptions/apple/reconcile` | Bearer | Reconcile entitlement with Apple's server state                           |
| POST   | `/subscriptions/apple/notifications` | Apple | App Store Server Notifications V2 webhook (idempotent by UUID)        |
| GET    | `/membership/payment/return`   | Public | HTTPS redirect bridge for mobile deep links (return)                        |
| GET    | `/membership/payment/cancel`   | Public | HTTPS redirect bridge for mobile deep links (cancel)                        |

Paid memberships on iOS are sold through Apple In-App Purchase (StoreKit 2):
`POST /subscriptions/apple/verify` activates a verified transaction,
`POST /subscriptions/apple/restore` restores `currentEntitlements`,
`GET /subscriptions/status` is the entitlement source of truth, and
`POST /subscriptions/apple/notifications` handles renewals, refunds and
expiries. See [`docs/apple-iap.md`](docs/apple-iap.md) and the
[`Apple IAP credentials guide`](docs/apple-iap-credentials.md).

#### Complimentary access (admin)

An admin can comp a specific user into a paid tier without a payment. Grants live
in their own table, so a comp and a real subscription coexist instead of
overwriting each other, and revoking a comp is distinct from a cancellation.
`includePaidPerks` controls whether the comp also confers matching boost and
priority support, so a fee waiver never outranks paying members. See
[`docs/access-grants.md`](docs/access-grants.md).

`waiveServiceFees` is separate: when true, the user is exempt from **every**
service charge — itinerary fees, tour bookings, and paid membership checkout.
Combine it with `endDate: null` for a lifetime free account. The grantee can be
identified by `email` (matched case-insensitively) or `userId`. Selecting a paid
plan then returns no checkout and writes no subscription row; the grant's
`tierCode` is the tier, so only an admin can change it.

```http
POST /admin/access-grants
{
  "email": "person@example.com",
  "tierCode": "BASELINE",
  "waiveServiceFees": true,
  "reason": "Lifetime free access — approved by board",
  "endDate": null
}
```

| Method | Endpoint                        | Auth   | Description                                              |
| ------ | ------------------------------- | ------ | -------------------------------------------------------- |
| GET    | `/admin/access-grants`          | Admin  | List grants; filter by `userId`, `email`, `tierCode`, `status` |
| POST   | `/admin/access-grants`          | Admin  | Comp a user by `userId`/`email` (`reason` required)      |
| PATCH  | `/admin/access-grants/{id}`     | Admin  | Amend tier, perks/waiver flags, reason, or dates         |
| POST   | `/admin/access-grants/{id}/revoke` | Admin | Soft revoke; the record is kept for the audit trail    |
| GET    | `/admin/users/{userId}/access`  | Admin  | Effective access now, plus grant history                  |

#### Subscribe response

Free plans activate immediately:

```json
{
  "success": true,
  "data": {
    "subscriptionId": "subscription_id",
    "status": "ACTIVE",
    "checkoutUrl": null
  },
  "message": "Free membership activated successfully."
}
```

Paid plans return a validated HTTPS checkout URL:

```json
{
  "success": true,
  "data": {
    "subscriptionId": "subscription_id",
    "paymentReference": "provider_reference",
    "status": "PAYMENT_PENDING",
    "checkoutUrl": "https://checkout.hubtel.com/session/cs_123456",
    "expiresAt": "2026-08-18T13:00:00.000Z"
  },
  "message": "Membership checkout initialized successfully."
}
```

The `checkoutUrl` is validated before returning: must be absolute, HTTPS in production, valid hostname, no backticks/quotes/spaces. Mobile deep links are bridged through HTTPS redirect endpoints (`/membership/payment/return?appUrl=...`).

**iOS App Store 3.1.1:** clients must send `X-Client-Platform: ios` (a body
`platform` field and a User-Agent fallback are also accepted). A paid digital
plan on iOS returns `403 DIGITAL_PURCHASE_REQUIRES_IAP` instead of a Hubtel
checkout, because the app must use Apple In-App Purchase or hide the purchase.
Free plans and non-iOS clients are unaffected. Set
`IOS_EXTERNAL_DIGITAL_PURCHASES=true` only when the build is entitled to link
out for external purchases.

#### Subscription status lifecycle

```
PAYMENT_PENDING → ACTIVE       (verified payment callback)
PAYMENT_PENDING → PAYMENT_FAILED
PAYMENT_PENDING → CANCELLED
ACTIVE → EXPIRED
```

#### Stable error codes

| HTTP | Code                             | Meaning                                         |
| ---- | -------------------------------- | ----------------------------------------------- |
| 400  | `INVALID_PLAN_ID`                | Plan does not exist or is inactive              |
| 400  | `INVALID_RETURN_URL`             | Supplied return/cancellation URL is unsupported |
| 403  | `DIGITAL_PURCHASE_REQUIRES_IAP`  | Paid digital plan blocked on iOS (use StoreKit) |
| 409  | `SUBSCRIPTION_ALREADY_ACTIVE`    | User already has the requested active plan      |
| 422  | `CHECKOUT_INITIALIZATION_FAILED` | Provider could not create checkout              |
| 502  | `PAYMENT_PROVIDER_ERROR`         | Provider returned an invalid or failed response |

Paid subscriptions initialize a Hubtel checkout and are activated on payment callback
(idempotent — already-processed callbacks are skipped). Generated Hubtel client
references are capped at 36 characters to satisfy Hubtel's validation.

### Image Upload

| Method | Endpoint  | Auth   | Description                |
| ------ | --------- | ------ | -------------------------- |
| POST   | `/upload` | Bearer | Upload one file to Cloudinary (multipart `image`, max 10MB) |
| POST   | `/upload/signature` | Bearer | Signed params for a direct Cloudinary upload — lets the app upload several files in parallel without the API hop |
| GET    | `/media/images` | Public | Caching image proxy for Wikimedia Commons/Maps, Unsplash, Google Places and Cloudinary (`url`, `w`); falls back to a placeholder SVG |
| GET    | `/media/images/placeholder` | Public | Placeholder SVG for missing/broken images |

### Providers

| Method | Endpoint                   | Auth   | Description                      |
| ------ | -------------------------- | ------ | -------------------------------- |
| GET    | `/providers/nearby-hotels` | Bearer | Find nearby hotels for itinerary |

### Data Policy

| Method | Endpoint                    | Auth   | Description                                              |
| ------ | --------------------------- | ------ | -------------------------------------------------------- |
| GET    | `/data-policy`              | Public | Get the current published data policy                    |
| GET    | `/data-policy/admin/policy` | Admin  | Get the full data policy record for editing              |
| PUT    | `/data-policy/admin/policy` | Admin  | Update the data policy content (auto-increments version) |

### FAQ

| Method | Endpoint         | Auth   | Description                             |
| ------ | ---------------- | ------ | --------------------------------------- |
| GET    | `/faq`           | Public | Get all published FAQ items             |
| GET    | `/faq/admin`     | Admin  | Get all FAQ items including unpublished |
| POST   | `/faq/admin`     | Admin  | Create a new FAQ item                   |
| PUT    | `/faq/admin/:id` | Admin  | Update an FAQ item                      |
| DELETE | `/faq/admin/:id` | Admin  | Delete an FAQ item                      |

### Community (YouTube Video Feed)

Gated video cards that drive app members to the YouTube channel. Locked cards
expose only a clipped preview — the YouTube video id and the full watch URL are
withheld until the server confirms a subscription, so the link cannot be read off
the feed. Every card also carries server-resolved `channel` subscribe links, so
the app never hardcodes the channel. Every action is logged as an analytics event
for funnel conversion.

| Method | Endpoint                               | Auth   | Description                                                                                                                                                                                              |
| ------ | -------------------------------------- | ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/community/videos`                    | Bearer | List published video cards (paginated; each card includes `isUnlocked`, `requiresSubscription`, `channel` and the YouTube `viewCount`/`likeCount`; locked cards omit `youtubeVideoId`/`watchUrl`/`watchAppUrl`/`watchWebUrl`, unlocked cards carry `watchAppUrl`/`watchWebUrl` for the end-of-preview "Watch Full Video" CTA; `meta.hasChannelAccess` reports the feed-level grant). `?sort=newest\|most_watched\|most_liked` reorders the feed, `meta.sort` echoes the applied order |
| GET    | `/community/videos/:videoId`           | Bearer | Get a single video card with the caller's unlock status (same gating and `channel` as the feed)                                                                                                          |
| GET    | `/community/my-unlocks`                | Bearer | Durable channel grant (`hasChannelAccess`) + individually unlocked video IDs for the caller — call on app launch to rehydrate state                                                                              |
| POST   | `/community/videos/:videoId/interact`  | Bearer | Log an interaction event (`PREVIEW_CLIP`, `WATCH_FULL_VIDEO`, `UNLOCK`) — `SUBSCRIBE_INTENT` is written by `subscribe-intent` instead |
| POST   | `/community/videos/:videoId/subscribe-intent` | Bearer | The locked card's subscribe button in one call: logs `SUBSCRIBE_INTENT` and returns `{ videoId, authUrl, channel }` (`authUrl` is `null` when OAuth is unconfigured) |                                                                                                              |
| POST   | `/community/videos/:videoId/unlock`    | Bearer | Grant full access (idempotent; `channelGranted` is set when the channel-wide grant was recorded). Requires a positive subscription verdict, else `403 SUBSCRIPTION_REQUIRED`; falls open to client-trust when `YOUTUBE_OAUTH_*` is unset |
| GET    | `/community/youtube/start/:videoId`    | Bearer | Start server-side subscription verification — returns `{ authUrl, expiresIn, channel }` (requires `YOUTUBE_OAUTH_CLIENT_ID`/`YOUTUBE_OAUTH_CLIENT_SECRET`)                                                   |
| GET    | `/community/youtube/callback`          | Public | Google OAuth callback — checks the subscription against the configured channel, grants the **channel** on success, caches the verdict, redirects back to `YOUTUBE_VERIFY_RETURN_URL`                  |
| GET    | `/community/youtube/status/:videoId`   | Bearer | Durable unlock state (`via: CHANNEL`\|`VIDEO`, `hasChannelAccess`) + the last cached subscription verdict (poll on feed load; never hits the API)                                                       |
| GET    | `/community/videos/:videoId/analytics` | Admin  | Interaction counts + conversion rate (`unlocks / subscribe_intents`), plus the YouTube view/like counters the feed sorts use                                                                              |
| POST   | `/community/admin/videos`              | Admin  | Create a video card (`title`, `description`, `teaserUrl` = **clipped** preview, `thumbnailUrl`, `youtubeVideoId`, optional `previewStartSeconds`/`previewDurationSeconds`)                              |
| PUT    | `/community/admin/videos/:videoId`     | Admin  | Update title, description, URLs, preview bounds, `isPublished`                                                                                                                                           |
| DELETE | `/community/admin/videos/:videoId`     | Admin  | Unpublish (soft-delete, sets `isPublished = false`)                                                                                                                                                      |
| POST   | `/community/admin/sync-youtube`        | Admin  | Pull the latest uploads from the configured YouTube channel (`YOUTUBE_CHANNEL_ID` / `YOUTUBE_CHANNEL_HANDLE`) and add missing cards, refreshing the view/like counters on existing ones (teaser is a clipped first-30s embed; the Redis cooldown is checked before the fetch, so a sync inside the window costs no quota) |
| GET    | `/community/admin/youtube-grants`      | Admin  | List channel grants (`status`, `page`, `limit`, `q`) with a table-wide health summary in `meta.summary` (`active`, `revoked`, `unverifiable`, `unencrypted`, `due`). Never returns a refresh token — only `hasRefreshToken` / `tokenEncrypted` |
| POST   | `/community/admin/youtube-grants/:userId/revoke` | Admin | Close a grant without consulting YouTube (reason `MANUAL`), deleting the user's per-video unlock rows. Recoverable — re-running OAuth revives the same row |
| POST   | `/community/admin/youtube-grants/re-encrypt` | Admin | Re-seal any refresh token still stored in the clear (`{ scanned, sealed }`). Idempotent; normally a no-op |

#### Community connections (non-dating)

| Method | Endpoint | Auth | Description |
| ------ | -------- | ---- | ----------- |
| GET | `/community/connections/discover` | Bearer | Phonebook contacts on the app, with connection state and `canChat`. No dating fields. |
| GET | `/community/connections` | Bearer | List your connections (`?status=PENDING\|ACCEPTED\|DECLINED\|BLOCKED`). Includes `streak` for accepted connections. |
| GET | `/community/connections/:id/streak` | Bearer | Get mutual engagement streak for an accepted connection. |
| POST | `/community/connections/request` | Bearer | Request a connection (`targetId`, optional `relationship`). Auto-accepts mutual intent. |
| POST | `/community/connections/:id/respond` | Bearer | Accept or decline (`action: ACCEPT\|DECLINE`, optional `relationship`). |
| DELETE | `/community/connections/:id` | Bearer | Remove a connection (either side). |

Relationship labels are `FRIEND`, `FAMILY`, `BUSINESS`, and `OTHER`; they carry
no dating meaning. An accepted connection unlocks chat and calls.

Connection streaks (MVP): a UTC day counts when both users have a qualifying engagement (1:1 message or answered call). Streak payload includes `currentStreakDays`, `longestStreakDays`, `lastMutualDate`, `isAtRisk`, `myActionToday`, `otherActionToday`.

#### Community property (rent & land)

| Method | Endpoint | Auth | Description |
| ------ | -------- | ---- | ----------- |
| GET | `/community/listings` | Public | Verified listings (`type=RENT\|LEASE` for rent, `kind=LAND` for land, plus `region`, `q`, `limit`, `offset`). |
| GET | `/community/listings/:id` | Public | One verified listing with `verificationStates`; `404` when not verified. |

`type` is the transaction and `kind` is the asset (`LAND`, `RESIDENTIAL`,
`COMMERCIAL`, `INDUSTRIAL`, `MIXED_USE`, `OTHER`).

### Daily Brief

Personalized daily brief (per-user snapshot when bearer token is provided). See `docs/frontend-daily-brief-personalized-experience.md`.

| Method | Endpoint | Auth | Description |
| ------ | -------- | ---- | ----------- |
| GET | `/briefs/latest` | Optional Bearer | Latest brief (personalized when authenticated) |
| GET | `/briefs/:date` | Optional Bearer | Brief by date (`YYYY-MM-DD`) |
| GET | `/briefs` | Optional Bearer | List briefs (`limit`, `offset`) |
| GET | `/briefs/pending` | Bearer | Unseen briefs for catch-up (`unseenCount`, `lastSeenAt`) |
| GET | `/briefs/preferences` | Bearer | Get brief preferences |
| PUT | `/briefs/preferences` | Bearer | Update brief preferences (`topics`, `mutedTopics`, `maxPushItems`, `deliveryTime`) |
| GET | `/briefs/state` | Bearer | Personalization state (streak, setup needed, saved count) |
| GET | `/briefs/saved` | Bearer | Saved brief items |
| POST | `/briefs/:id/seen` | Bearer | Mark brief as seen |
| POST | `/briefs/:id/interactions` | Bearer | Record `VIEW`/`OPEN`/`SAVE`/`DISMISS` feedback (returns `effect`) |

### Content Posts

| Method | Endpoint | Auth | Description |
| ------ | -------- | ---- | ----------- |
| POST | `/content/posts` | Bearer | Create post (`body` required; supports `images`, `videos`, `mediaUrls`) |
| GET | `/content/posts` | Bearer | List approved posts |
| GET | `/content/posts/:id` | Bearer | Get post |
| DELETE | `/content/posts/:id` | Bearer | Delete own post (admin can delete any) |
| POST | `/content/posts/:id/appeal` | Bearer | Appeal moderation decision |
| GET | `/content/posts/:id/comments` | Bearer | List approved comments |
| POST | `/content/posts/:id/comments` | Bearer | Create comment |
| PATCH | `/content/comments/:id` | Bearer | Update own comment (admin allowed) |
| DELETE | `/content/comments/:id` | Bearer | Delete own comment (admin allowed) |

### Admin — Dashboard

| Method | Endpoint                   | Auth  | Description                                                                                                                                   |
| ------ | -------------------------- | ----- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/admin/dashboard/summary` | Admin | KPI summary: tours (bulk/custom), pending visa queue, successful payments + MoM %, alerts (pending reports / verifications / failed payments) |

### Admin — User Management

| Method | Endpoint                          | Auth  | Description                |
| ------ | --------------------------------- | ----- | -------------------------- |
| GET    | `/admin/users`                    | Admin | List all users (paginated) |
| PATCH  | `/admin/users/:userId/promote`    | Admin | Promote to admin           |
| PATCH  | `/admin/users/:userId/demote`     | Admin | Demote to user             |
| PATCH  | `/admin/users/:userId/suspend`    | Admin | Suspend user               |
| PATCH  | `/admin/users/:userId/reactivate` | Admin | Reactivate user            |
| DELETE | `/admin/users/:userId`            | Admin | Delete user                |

### Admin — Visa Console

| Method | Endpoint                           | Auth  | Description                                                                             |
| ------ | ---------------------------------- | ----- | --------------------------------------------------------------------------------------- |
| GET    | `/admin/visa-requests`             | Admin | Visa queue (paginated; filters: `status`, `q` passport/purpose/name/email, `from`/`to`) |
| GET    | `/admin/visa-requests/stats`       | Admin | Visa KPIs (total, pending review, rejected, approved today, rejection rate)             |
| GET    | `/admin/visa-requests/:id`         | Admin | Visa detail with user, documents, payment, approval + activity log                      |
| POST   | `/admin/visa-requests/:id/approve` | Admin | Approve visa (idempotent; optional `note`) — writes approval + activity log             |
| POST   | `/admin/visa-requests/:id/reject`  | Admin | Reject visa (idempotent; optional `note`)                                               |
| GET    | `/admin/visa-requests/paid`        | Admin | List paid visa requests (legacy)                                                        |
| POST   | `/admin/visa-requests/approve`     | Admin | Approve visa request (legacy, body `{ requestId }`)                                     |

### Admin — Payments

| Method | Endpoint                 | Auth  | Description                                                                                             |
| ------ | ------------------------ | ----- | ------------------------------------------------------------------------------------------------------- |
| GET    | `/admin/payments`        | Admin | Transaction list (paginated; filters: `status`, `targetType`, `q` reference/user, `from`/`to`)          |
| GET    | `/admin/payments/stats`  | Admin | Payment KPIs (total revenue, success/pending/failed counts + amounts, success rate)                     |
| GET    | `/admin/payments/status` | Admin | Current payment control state (`enabled`, `reason`, `updatedAt`, `updatedBy`)                           |
| PATCH  | `/admin/payments/status` | Admin | Enable/disable the payment system (`{ enabled: boolean, reason?: string }`) — writes an audit log entry |

Payment availability is a **database-persisted runtime toggle** (see
`docs/payment-control-system.md`): admins flip it via `PATCH /admin/payments/status`
without redeploying, it takes effect within ~10s, and new checkouts/MOMO/subscription
initializations are blocked with `503` while disabled. Callbacks and status
verification for already-initiated payments keep working. The frontend can poll
the public `GET /payment/status` to skip payment screens when the toggle is off.

### Admin — Payment Gateway Settings

Encrypted, DB-backed Hubtel credential management. Credentials are stored
AES-256-GCM encrypted and are **write-only** — the API returns only
`hasClientSecret` and never the value. **All five endpoints require
`SUPER_ADMIN`** (enforced by scope, not by the UI).

| Method | Endpoint                                     | Auth        | Description                                                                                               |
| ------ | -------------------------------------------- | ----------- | --------------------------------------------------------------------------------------------------------- |
| GET    | `/admin/settings/payment-gateway`            | Super Admin | Sanitized config (`credentialSource` is `database` or `environment`)                                      |
| PUT    | `/admin/settings/payment-gateway`            | Super Admin | Update credentials / `environment`. Blank or omitted = no change; removal needs `clearClientSecret: true` |
| POST   | `/admin/settings/payment-gateway/test`       | Super Admin | Non-mutating credential check. Empty body tests the stored credentials; `503` = retryable                 |
| POST   | `/admin/settings/payment-gateway/connect`    | Super Admin | Verify **and** mark connected for the current environment                                                 |
| PATCH  | `/admin/settings/payment-gateway/processing` | Super Admin | Master switch. `409` when enabling while unconnected; disabling always allowed                            |

See `docs/payment-gateway-settings.md` for the implementation reference and
`docs/payment-gateway-frontend-guide.md` for the **frontend integration guide**
(contracts, state machine, error cases, reference client, testing checklist).

**Safety rules:** payment processing cannot be enabled for an environment whose
connection is unverified (`409`), and changing either the credentials or the
environment auto-disables it. Hubtel clients read credentials from the database
(10s cache) and fall back to `HUBTEL_*`, so rotating a secret no longer
requires a restart. Requires `PAYMENT_GATEWAY_ENCRYPTION_KEY`.

### Admin — Profile Verification

| Method | Endpoint                                     | Auth  | Description                      |
| ------ | -------------------------------------------- | ----- | -------------------------------- |
| GET    | `/admin/profile-verifications`               | Admin | List verification requests       |
| PATCH  | `/admin/profile-verifications/:id/bio-data`  | Admin | Approve/reject bio data          |
| PATCH  | `/admin/profile-verifications/:id/face`      | Admin | Approve/reject face verification |
| PATCH  | `/admin/profile-verifications/:id/documents` | Admin | Approve/reject documents         |
| POST   | `/admin/profile-verifications/:id/verify`    | Admin | Fully verify user                |

Admin decisions drive the user-facing status endpoint: approving face or documents
also flips the corresponding `bio_profile_verification`/`document_verification`
flag (making the step report `VERIFIED`), rejecting a step clears `isVerified` and
surfaces `REJECTED` with the supplied reason in `verification_message`.
`POST .../verify` marks every step approved and sets `isVerified` to `true`.

### Admin — Moderation

| Method | Endpoint                           | Auth  | Description                                                                      |
| ------ | ---------------------------------- | ----- | -------------------------------------------------------------------------------- |
| GET    | `/admin/reports`                   | Admin | List user reports (filter by `?status=PENDING\|REVIEWING\|RESOLVED\|DISMISSED`)  |
| PATCH  | `/admin/reports/:reportId`         | Admin | Update report status (`REVIEWING` / `RESOLVED` / `DISMISSED`) with optional note |
| POST   | `/admin/reports/:reportId/suspend` | Admin | Suspend the reported user and resolve the report                                 |

### System

| Method | Endpoint    | Auth   | Description                      |
| ------ | ----------- | ------ | -------------------------------- |
| GET    | `/health`   | Public | Health check (uptime, timestamp) |
| GET    | `/api-docs` | Public | Swagger UI                       |

The root path `/` returns API information (name, version, health and docs links).
Any unmatched endpoint returns a 404 via the catch-all middleware in `server.ts`.

---

## Database Schema (Summary)

| Model                                             | Purpose                                                                                                                                                                                                            |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `User`                                            | Core user account (auth, status, type)                                                                                                                                                                             |
| `UserProfile`                                     | Profile URL, phone, bio images, documents (hashed document number + last4, extracted card metadata)                                                                                                               |
| `UserVerification`                                | Verification level tracking                                                                                                                                                                                        |
| `ProfileVerification`                             | Step-by-step verification with admin approval                                                                                                                                                                      |
| `IdentityVerification`                            | ID + selfie + OTP identity pipeline with normalized number hash/last4, extracted metadata, review and appeals                                                                                                       |
| `VerificationCard` / `UserCardLink`               | Reusable identification-card vault with fingerprint duplicate detection, gender lock and extracted metadata                                                                                                          |
| `otp`                                             | Hashed OTP codes for email/phone verification                                                                                                                                                                      |
| `DeviceToken`                                     | Refresh tokens + device info                                                                                                                                                                                       |
| `UserSubscription`                                | Subscription status                                                                                                                                                                                                |
| `BillingHistory`                                  | Subscription payment records                                                                                                                                                                                       |
| `tour_packages`                                   | Tour catalog                                                                                                                                                                                                       |
| `tour_itineraries`                                | Default tour itineraries                                                                                                                                                                                           |
| `itinerary_activities`                            | Activities per itinerary day                                                                                                                                                                                       |
| `tour_locations`                                  | Tour locations                                                                                                                                                                                                     |
| `tour_media`                                      | Tour images/videos                                                                                                                                                                                                 |
| `tour_bookings`                                   | User tour bookings                                                                                                                                                                                                 |
| `user_tour_itineraries`                           | User-customized itineraries                                                                                                                                                                                        |
| `TourRequest`                                     | Custom itinerary requests (`casualDatingInterest` opts into dating recommendations)                                                                                                                                |
| `TourRequestSite`                                 | Selected sites per request                                                                                                                                                                                         |
| `TourRequestDatingSelection`                      | Dating profiles merged into a tour's itinerary                                                                                                                                                                     |
| `Itinerary` / `ItineraryDay` / `ItineraryDaySite` | Generated itineraries                                                                                                                                                                                              |
| `TourSite`                                        | Ghana tourism sites (seeded: 156 sites across all 16 regions), each with `history`, `imageUrl`, `imageCredit` for the destination detail page                                                                                                               |
| `PendingSite`                                     | User-submitted tour sites awaiting moderation (`status`), carrying `description`, `history`, `imageUrl`, `imageCredit` through to approval                                                                                                              |
| `SitePhoto`                                       | Moderated community experience gallery per tour site (caption + optional image, PENDING → APPROVED/REJECTED); seeded with one approved photo per site                                                                                                                    |
| `PublicTransportService`                          | Intercity bus / trotro / domestic-air catalog used by the mobility engine                                                                                                                                          |
| `MembershipPlan`                                  | Membership tier definitions (seeded: 9 plans from Free to Elite Ambassador)                                                                                                                                        |
| `PrioritySupportRequest`                          | Priority support tickets from paid-tier members                                                                                                                                                                    |
| `VisaOnArrivalRequest`                            | Visa-on-arrival applications                                                                                                                                                                                       |
| `VisaOnArrivalData`                               | Visa applicant data                                                                                                                                                                                                |
| `VisaApproval`                                    | Admin visa approval                                                                                                                                                                                                |
| `AdminActivityLog`                                | Admin console audit trail (who did what, on what entity), with optional structured `metadata` JSON                                                                                                                 |
| `Payment`                                         | Polymorphic payment records (tour, visa, itinerary)                                                                                                                                                                |
| `HubtelDirectReceiveLog`                          | Hubtel API response logs                                                                                                                                                                                           |
| `LedgerAccount` / `LedgerTransaction`             | Double-entry ledger                                                                                                                                                                                                |
| `Message` / `Conversation`                        | Direct messaging (text, voice notes, images, videos, call logs)                                                                                                                                                    |
| `DatingProfile`                                   | 1:1 dating profile (headline, bio, photos, height, interests, looking-for, location, education/career, cultural background)                                                                                        |
| `UserSwipe`                                       | Dating swipes (LIKE / SUPER_LIKE / PASS)                                                                                                                                                                           |
| `DiscoveryPreference`                             | Dating discovery filters + profile/online visibility                                                                                                                                                               |
| `UserMatch`                                       | User matching/swiping                                                                                                                                                                                              |
| `UserBlock`                                       | User blocking (prevents messaging and calls)                                                                                                                                                                       |
| `UserReport`                                      | User safety reports                                                                                                                                                                                                |
| `Call`                                            | Voice/video call records with state machine (INITIATING → RINGING → ANSWERED → ENDED / DECLINED / CANCELLED / MISSED / FAILED)                                                                                     |
| `CallAuditLog`                                    | Audit trail for all call state transitions                                                                                                                                                                         |
| `CallPushDelivery`                                | Durable push outbox + delivery records: per (call, device, provider) status (PENDING → SENT → DELIVERED/FAILED), provider message/ticket ID, error code, attempt count, receipt timestamp                          |
| `MessagePushDelivery`                             | Durable push outbox + delivery records for chat messages: per (message, device) status (PENDING → SENT → DELIVERED/FAILED), provider message/ticket ID, error code, attempt count, receipt timestamp               |
| `UserNotificationPreference`                      | Per-user global notification preferences (e.g. `messagesEnabled`)                                                                                                                                                  |
| `UserDevice`                                      | Device push notification tokens (FCM, Expo, APNs, VoIP), upserted per installation with `lastSeenAt`, `enabled`                                                                                                    |
| `DailyBrief`                                      | Daily brief keyed by `date`: title, summary, `sourceIds`, structured `items` JSON, and publish state — curated evergreen cards when there is no activity, and the brief is announced to active users every day                       |
| `CommunityConnection`                            | Non-dating social edge (`FRIEND`/`FAMILY`/`BUSINESS`/`OTHER`) that unlocks community chat and calls once `ACCEPTED`                                                                                                  |
| `BriefPreference`                                 | Per-member brief settings: favourite `topics`, `mutedTopics`, `maxPushItems`, and a preferred `deliveryTime` (Africa/Accra)                                                                                          |
| `BriefInteraction`                                | Append-only log of a member's engagement with brief cards (`VIEW`/`OPEN`/`SAVE`/`DISMISS`, with topic) that feeds back into ranking                                                                                  |
| `Announcement` / `AnnouncementDelivery`           | Admin/system broadcast audience and per-device delivery state, including daily-brief pushes with a deep-link `route`                                                                                                |
| `Provider` / `TourGuide` / `CarRental` / `Hotel`  | Service providers                                                                                                                                                                                                  |
| `ServiceRequest` / `AuditLog`                     | Provider service tracking                                                                                                                                                                                          |
| `DataPolicy`                                      | CMS-managed data policy document (keyed, versioned)                                                                                                                                                                |
| `FaqItem`                                         | FAQ entries with optional category and sort order                                                                                                                                                                  |
| `SystemSetting`                                   | Key-value feature flags (`system_settings` table) — legacy `PAYMENTS_ENABLED` payment toggle, consulted only when no `PaymentGatewayConfig` row exists                                                             |
| `PaymentGatewayConfig`                            | Payment gateway settings (one row per provider): AES-256-GCM encrypted client id/secret, `environment`, server-derived `connectionStatus`/`connectedEnvironment`, and the `paymentProcessingEnabled` master switch |
| `CommunityVideo`                                  | Admin-managed YouTube video cards (title, description, teaser/thumbnail URLs, `youtubeVideoId`, and the YouTube `viewCount`/`likeCount`/`statsSyncedAt` behind the feed's engagement sorts)                                                                                                                    |
| `VideoInteraction`                                | Append-only analytics log of community actions (`SUBSCRIBE_INTENT`, `PREVIEW_CLIP`, `WATCH_FULL_VIDEO`, `UNLOCK`)                                                                                                  |
| `ChannelUnlock`                                   | Per-user durable grant for the whole YouTube channel (`@@unique([userId, channelId])`) — the record that actually opens the feed, written by the OAuth callback. Holds the sealed Google refresh token that both the nightly sweep and the on-read re-check use to notice an unsubscribe, plus `revokedAt`/`revokedReason` (`UNSUBSCRIBED` or `MANUAL`) |
| `VideoUnlock`                                     | Per-user unlocked state for a video (`@@unique([userId, videoId])`) — keeps per-video analytics; not the access authority                                                                                     |

See `prisma/schema.prisma` for the full schema with all fields and relations.

---

## Cron Jobs

| Job                     | Schedule         | Description                                                                                                                                                         |
| ----------------------- | ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Pending payments check  | Every 5 minutes  | Verifies stale PENDING payments with Hubtel API, updates status, processes ledger entries                                                                           |
| Subscription lifecycle  | Every 10 minutes | Renews auto-renewing memberships and expires lapsed ones                                                                                                             |
| Call expiry             | Every 10 seconds | Expires RINGING calls past `expiresAt`, emits `call.missed`, pushes `CALL_STATE_CHANGED` to both participants                                                       |
| Push delivery           | Every 10 seconds | Sends PENDING `CallPushDelivery` and `MessagePushDelivery` outbox rows (bounded exponential backoff), fetches Expo push receipts, invalidates rejected/stale tokens |
| Channel grant re-verify | Daily (03:17 server-local) | Backstop for dormant accounts: re-confirms YouTube channel grants past `YOUTUBE_CHANNEL_REVERIFY_INTERVAL_MS` and revokes those whose subscription was cancelled. Fails open — only a definite negative verdict revokes, so a YouTube outage never locks out subscribers. A pass drains the due queue in batches of 200 until it is empty or `YOUTUBE_REVERIFY_BUDGET_MS` runs out; the job logs "Ran out of budget" when grants are still due |
| Grant re-check on read | On demand | YouTube publishes no unsubscribe event, so the grant is re-checked live on the first read after `YOUTUBE_READ_REVERIFY_FLOOR_MS` (default 5 min) — a cancelled user is locked on their next app open, not at the next nightly run. A dedup window rather than a polling interval: cost is 1 quota unit per window per *active* user, so spend tracks usage instead of the subscriber base |
| Daily brief            | Daily (06:00 Africa/Accra) | Builds the 06:00 brief from rolling 24-hour approved posts/threads/comments, verified listings, and published community videos; with no activity it publishes curated evergreen `items` and still sends the daily push. Each member's push and in-app brief are re-ranked by their topics, mutes, profile, behaviour, and past interactions; pushes honour `maxPushItems` and can be deferred to `deliveryTime`. All pushes deep-link to `/briefs/latest` |

> Every schedule except the daily brief is `node-cron` in **server-local** time;
> the daily brief explicitly passes `Africa/Accra`. The other times above hold
> only because the server runs UTC. A log line reading
> `SKIPPED — YouTube OAuth is not configured` means the sweep could
> not run at all (and therefore no grant is being revoked), not that there was
> nothing to do.

---

## Development

```bash
npm run dev            # Start dev server with hot reload
npm run lint           # Check for lint errors
npm run lint:fix       # Auto-fix lint errors
npm run format         # Format code with Prettier
npm run format:check   # Check formatting without writing
npm run db:studio      # Open Prisma Studio GUI
npm test               # Run unit tests once (Vitest, 424 tests)
npm run test:watch     # Run tests in watch mode
```

Tests run against a real local PostgreSQL and a real local HTTP stub where
applicable, rather than mocked modules. Test files execute sequentially
(`fileParallelism: false` in `vitest.config.ts`) because they share one
database and several assert on global singleton rows.

---

## API Documentation

Swagger UI available at `/api-docs` when the server is running. 170+ documented
operations across 28 route files (source of truth: JSDoc annotations in
`src/routes/*.ts` — update the annotation, not the spec).

Frontend integration guide for the tour catalogue, destination detail pages,
galleries and user-submitted sites: [`docs/frontend-tour-sites-guide.md`](docs/frontend-tour-sites-guide.md).

---

## Security Features

- Rate limiting on auth routes (20 req/15 min), payment routes (50 req/15 min), and call routes (5/recipient/10min, 20/caller/hour)
- OTP codes hashed with bcrypt before storage
- Password minimum 8 characters with complexity requirements
- Hubtel callback verification middleware (validates transaction with Hubtel API)
- Admin routes protected with `requireAdmin` middleware (chained after `protectedRoute`)
- CORS restricted to `ALLOWED_ORIGINS` (no wildcard fallback)
- OAuth tokens delivered via HTTP-only cookies (web) or app deep links (mobile)
- File uploads require authentication
- Audio uploads restricted to specific MIME types, 15MB max size
- `passwordHash` never returned in API responses
- Payment gateway credentials encrypted at rest with AES-256-GCM, bound to a per-field AAD context so a swapped column fails loudly instead of returning garbage
- `PAYMENT_GATEWAY_ENCRYPTION_KEY` required in non-test environments (fails closed — a missing key throws rather than falling back to a public constant)
- Client secret is write-only: never returned, logged, audited, or included in error messages; provider response bodies are deliberately not surfaced
- Payment gateway endpoints gated by six permission scopes (currently `SUPER_ADMIN` only), enforced server-side; an admin with no role row is denied rather than defaulted
- Payment processing cannot be enabled for an unverified environment, and auto-disables when credentials or environment change
- Connection testing is a read-only `GET` against a non-existent transaction reference — it cannot move money
- Hubtel credentials are read from the database at runtime, so a rotation takes effect without a restart
- Payment flows wrapped in Prisma transactions (atomic write + API call)
- Visa pricing driven by env vars (not hardcoded)
- User blocking prevents messaging and calling both directions
- Blocked users filtered from conversation lists
- Socket.IO authenticated via JWT handshake

---

## Deployment

The app is containerized with a multi-stage Docker build (Node 20 Alpine). The build
stage runs `prisma generate && tsc` and compiles the Prisma client into
`dist/generated`; the runner stage keeps only production dependencies and `dist`.
The build does not require `DATABASE_URL` (see [Getting Started](#getting-started)).

```bash
docker build -t dagh-server .
docker run -p 5000:5000 dagh-server
```

Production runs on a Hostinger VPS at <https://api.diasporansync.com>
(`/health` for a status check, `/api-docs` for Swagger):

- **nginx** terminates TLS (Let's Encrypt, auto-renewed by certbot) and proxies
  to the container on `127.0.0.1:5000`.
- **Docker Compose** runs the app from `/docker/dagh-server`, with secrets in
  `/docker/dagh-server/.env` (root-only). The container's `CMD` runs
  `prisma migrate deploy` before starting the server.
- **Deploys** come from the `deploy` job in `.github/workflows/ci.yml` on every
  push to `main`, after a reviewer approves the `Production – dagh-server`
  environment. The job SSHes in as the restricted `deploy` user, which may only
  run `/usr/local/sbin/deploy-dagh-server`. That script fast-forwards to the
  approved commit, builds the image, checks `prisma migrate status`, swaps the
  container, and rolls back to the previous image if health checks fail.
- **CI** (`.github/workflows/ci.yml`) pulls its Postgres service from
  `public.ecr.aws/docker/library/postgres:16`, AWS's public mirror of the
  official Docker Hub image. Anonymous Docker Hub pulls hit `429 Too Many
  Requests` on shared runners, and stale runner credentials fail with
  "authentication required"; ECR Public serves the same image without Docker
  Hub authentication.

**Staging** runs on the same VPS at <https://staging-api.diasporansync.com>, as a
second Compose stack (`/docker/dagh-server-staging`, port 5001) on a Neon branch
of the production database. Pushes to the `staging` branch deploy it through the
`deploy-staging` job. See [docs/staging-environment.md](docs/staging-environment.md)
for setup, resetting the data, and running tests against a Neon `test` branch.

Migrations are written to be **re-runnable** — DDL is guarded with
`IF NOT EXISTS`, so a partially-applied previous attempt can be recovered by
re-running `migrate deploy`.

---

## License

Proprietary — Diaspora Affairs Ghana
