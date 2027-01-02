# DAGH Backend — Complete API Reference

Full listing of every endpoint in the `dagh-server` API, grouped by module, with
what each one does, its request payload, and key response/error details.

- Base URL (dev): `http://localhost:5000`
- Base URL (prod): `https://api.diasporansync.com`
- Interactive docs: `GET /api-docs` (Swagger UI)
- Health check: `GET /health`

**Auth column legend**

| Value    | Meaning                                                                                                                                                                        |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Public   | No authentication required                                                                                                                                                     |
| Bearer   | Requires `Authorization: Bearer <accessToken>`                                                                                                                                 |
| Admin    | Bearer token **plus** an `ADMIN` (or `MODERATOR`) account type                                                                                                                 |
| Verified | Bearer token **plus** member verification (shared predicate: profile KYC, legacy IdentityVerification APPROVED, or approved unexpired vault card; fraud-card signals override) |
| Hubtel   | Called by Hubtel's payment server (validated signature)                                                                                                                        |

**Response envelope**

```json
{ "success": true, "data": { ... }, "message": "Optional message" }   // success
{ "success": false, "error": "Human-readable error" }                // error
{ "success": false, "errors": [{ "path": "field", "message": "..." }] } // validation (Zod)
```

Paginated lists wrap data as `{ success, data: [...], pagination: { total, page, limit, totalPages } }`.

---

## Authentication

| Method | Endpoint                       | Auth   | What it does                                                                                                   |
| ------ | ------------------------------ | ------ | -------------------------------------------------------------------------------------------------------------- |
| POST   | `/auth/register`               | Public | Create a new account; returns the user.                                                                        |
| POST   | `/auth/login`                  | Public | Log in; returns `accessToken` + `refreshToken`.                                                                |
| POST   | `/auth/verify-otp`             | Public | Verify an email OTP (email verification or password reset).                                                    |
| POST   | `/auth/resend-otp`             | Public | Resend the email-verification OTP (rate-limited, 1/min). Returns `502` when the OTP email cannot be delivered. |
| POST   | `/auth/refresh-token`          | Public | Exchange a refresh token for a new access token + the signed-in user (same shape as login).                    |
| POST   | `/auth/request-reset-password` | Public | Send a password-reset OTP to an email.                                                                         |
| POST   | `/auth/reset-password`         | Bearer | Verify OTP + old password, then set a new password.                                                            |
| POST   | `/auth/logout`                 | Bearer | Log out; invalidates all of the user's refresh tokens.                                                         |
| GET    | `/auth/google`                 | Public | Redirect to Google OAuth consent.                                                                              |
| GET    | `/auth/google/callback`        | Public | Google OAuth callback (302 → success/failure page).                                                            |
| GET    | `/auth/google/failed`          | Public | Renders "auth failed" page (401).                                                                              |
| GET    | `/auth/google/success`         | Public | Renders "auth success" page.                                                                                   |
| GET    | `/auth/facebook`               | Public | Redirect to Facebook OAuth consent.                                                                            |
| GET    | `/auth/facebook/callback`      | Public | Facebook OAuth callback.                                                                                       |
| GET    | `/auth/facebook/failed`        | Public | Renders "auth failed" page (401).                                                                              |
| GET    | `/auth/facebook/success`       | Public | Renders "auth success" page.                                                                                   |
| GET    | `/auth/apple`                  | Public | Redirect to Apple Sign In.                                                                                     |
| POST   | `/auth/apple/callback`         | Public | Apple Sign In callback (body includes `user` JSON on first login).                                             |
| GET    | `/auth/apple/failed`           | Public | Renders "auth failed" page (401).                                                                              |
| GET    | `/auth/apple/success`          | Public | Renders "auth success" page.                                                                                   |

Apple accounts are linked by Apple's stable `sub` claim (`User.appleId`). A new
Apple user must provide an email; existing linked accounts may sign in without
one. Hiding the email still works via Apple's `@privaterelay.appleid.com` relay
address. `/auth/apple` redirects to Apple with the backend HTTPS callback
(`redirect_uri=https://api.diasporansync.com/auth/apple/callback`) and
`response_mode=form_post`; the app return destination is allowlisted via
`APP_OAUTH_REDIRECTS`. Successful Apple login redirects to
`diasporansync:///oauth#accessToken=...&refreshToken=...&provider=apple`.
`/auth/apple` returns `503` when `APPLE_CLIENT_ID`, the team/key IDs, or the
private key (inline `APPLE_PRIVATE_KEY` or `APPLE_PRIVATE_KEY_PATH`) are missing
or unreadable.

### POST /auth/register

```json
{
  "fullName": "John Doe",
  "phoneNumber": "+233201234567",
  "gender": "MALE",
  "dateOfBirth": "1990-01-01",
  "email": "user@example.com",
  "password": "Password123!",
  "ethnicity": "African"
}
```

- `phoneNumber` must be E.164 (`^\+[1-9]\d{1,14}$`).
- `password` needs ≥ 1 uppercase, lowercase, number, and special character.
- Returns `201` with the user (no `passwordHash`). 400 if the email is taken or validation fails.

### POST /auth/login

```json
{ "email": "user@example.com", "password": "Password123!" }
```

Returns `data: { id, email, fullName, firstName, lastName, username, accountType, ethnicity, accessToken, refreshToken }`.
`403` if the email is not yet verified.

`ethnicity` is `null` until the user chooses one — the column is nullable and
nothing in the auth flow requires it, so treat `null` as "not answered yet"
rather than invalid.

### POST /auth/refresh-token

```json
{ "refreshToken": "..." }
```

Returns `data: { id, email, fullName, firstName, lastName, username, accountType, ethnicity, accessToken }` — the
**same user shape as `POST /auth/login`**, minus `refreshToken` (the caller
already holds it; the token is not rotated).

This matters more than it looks. Clients call this whenever the access token
expires mid-session, so it is the response most often used to rebuild in-memory
session state. It used to return the access token alone, which meant a client
rehydrating from it lost every profile field the login response had supplied —
most visibly `ethnicity`, which then read as unset and re-prompted the user on
every resume. **Clients should treat login and refresh as the same payload and
keep one session handler for both.**

`401` if the refresh token is missing, invalid, expired, or no longer in the
device store; `403` if the account is no longer active; `404` if the user is gone.

---

## Image Upload

| Method | Endpoint            | Auth   | What it does                                                                                       |
| ------ | ------------------- | ------ | -------------------------------------------------------------------------------------------------- |
| POST   | `/upload`           | Bearer | Upload one image/PDF to Cloudinary; returns its URL and public ID.                                 |
| POST   | `/upload/video`     | Bearer | Upload one video (MP4/MOV/M4V/WEBM/MKV/AVI/3GP, max 100 MB) to Cloudinary; field name **`video`**. |
| POST   | `/upload/signature` | Bearer | Signed params for a direct Cloudinary upload (pass `type: "video"` for videos) (see below).        |

`/upload` is `multipart/form-data`, field name **`image`**. Limits: **10 MB**;
JPEG/JPG/PNG/WEBP/HEIC/HEIF/GIF/BMP/TIFF/PDF.

```json
// 201
{
  "success": true,
  "data": { "url": "https://res.cloudinary.com/...", "publicId": "dagh/uploads/..." },
  "message": "Upload successful."
}
```

`413` = file too large; `400` = no file / wrong type. Used by verification (face + documents) and anywhere else an image URL is needed.

`/upload/signature` returns `{ cloudName, apiKey, uploadUrl, params, signature, expiresAt, maxFileSizeBytes }`. Post the file straight to `uploadUrl` with `api_key`, every entry of `params` unchanged, and `signature`. Prefer it for multi-file flows (verification selfie + document sides) so the app can upload in parallel without routing bytes through the API server. The same signature is reusable until `expiresAt`.

### Image proxy (CDN/cache)

| Method | Endpoint                    | Auth   | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ------ | --------------------------- | ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/media/images`             | Public | Caching proxy for supported upstream sources (Wikimedia Commons/Maps, Unsplash, Google Places, Cloudinary). Query: `url` (source URL), `w` (target width, default 800). Returns image bytes with long-lived cache headers; falls back to a placeholder SVG on upstream failure or disallowed host. Wikimedia Maps URLs require the proxy's upstream `User-Agent` and `Referer` headers, so call the proxy rather than the map host directly. |
| GET    | `/media/images/placeholder` | Public | Placeholder SVG for missing/broken images.                                                                                                                                                                                                                                                                                                                                                                                                   |

---

## Profile Management

| Method | Endpoint             | Auth   | What it does                                                                                                                               |
| ------ | -------------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------------ |
| POST   | `/profile/init`      | Bearer | Create the user's `UserProfile` + empty `ProfileVerification` row (idempotent).                                                            |
| GET    | `/profile/account`   | Bearer | Get the authenticated user's login profile: `username`, `firstName`, `lastName`, `fullName`, `profileImageUrl`, plus account fields.       |
| PATCH  | `/profile/account`   | Bearer | Update own login profile: `username`, `firstName`, `lastName`, `profileImageUrl` (send `null` on `profileImageUrl` to remove the picture). |
| DELETE | `/profile/account`   | Bearer | Permanently delete the account and all owned data.                                                                                         |
| PATCH  | `/profile`           | Bearer | Update own account fields: `fullName`, `gender`, `dateOfBirth`, `ethnicity`.                                                               |
| PATCH  | `/profile/ethnicity` | Bearer | Set the user's ethnicity (used for itinerary personalization).                                                                             |

### DELETE /profile/account

Self-service account deletion. Email/password accounts must send the current
password; OAuth-only accounts (no password hash) are deleted after
authentication alone.

```json
{ "password": "current-password" }
```

- `400` when a password is required but missing, or is incorrect.
- `401` unauthenticated; `404` user not found.
- Sign in with Apple grants are revoked best-effort before the user row is
  deleted, so an Apple outage never blocks account deletion.
- Success: `200` with `data: null` and `"Account deleted successfully"`.

### PATCH /profile

Updates the authenticated user's own account-level fields (used by the Profile
Settings "Basic Info" and "Cultural Background" steps). All fields optional.

```json
{
  "fullName": "Ama Mensah",
  "gender": "FEMALE",
  "dateOfBirth": "1995-06-15",
  "ethnicity": "African"
}
```

- `gender` ∈ `MALE | FEMALE | OTHER | NON_BINARY | PREFER_NOT_TO_SAY`; values
  are trimmed/case-normalized (for example `woman` → `FEMALE`), and unknown
  values are rejected.
- `dateOfBirth` must be a valid, **past** date.
- `ethnicity` enum: `African, Asian, Black_African_American, Caribbean, Caucassian_White, Hispanic_Latino, Middle_Eastern, Mixed, Native_American_Indigenous, Pacific_Islander, Other`.

`400` = validation error; `401` = unauthorized.

### PATCH /profile/ethnicity

```json
{ "ethnicity": "African" }
```

`ethnicity` enum: `African, Asian, Black_African_American, Caribbean, Caucassian_White, Hispanic_Latino, Middle_Eastern, Mixed, Native_American_Indigenous, Pacific_Islander, Other`.

---

## Identity Verification

| Method | Endpoint                               | Auth   | What it does                                                                                                |
| ------ | -------------------------------------- | ------ | ----------------------------------------------------------------------------------------------------------- |
| POST   | `/verification/init`                   | Bearer | Initialize the verification profile (idempotent).                                                           |
| POST   | `/verification/phone/send-otp`         | Bearer | Save/normalize the phone number and SMS a 6-digit OTP via Hubtel.                                           |
| POST   | `/verification/phone/verify-otp`       | Bearer | Validate `challengeId` + `code` (or legacy `phoneNumber` + `code`).                                         |
| POST   | `/verification/bio_profile_url`        | Bearer | Save the face-scan image URL; face approval still requires admin review.                                    |
| POST   | `/verification/bio_document_urls`      | Bearer | Save document images + type + hashed number/last4 + optional extracted card metadata; enter pending review. |
| GET    | `/verification/status`                 | Bearer | Full verification status (per-step `PENDING / VERIFIED / REJECTED`, current step, completed steps).         |
| GET    | `/verification/validation-step/status` | Bearer | Poll current step and its `PENDING / VERIFIED / REJECTED` status.                                           |

The OTP arrives **by SMS via Hubtel** (10-minute expiry). Phone numbers are
normalized (whitespace + leading `+` stripped).

```json
// POST /verification/bio_document_urls
{
  "bio_document_urls": ["https://...front.jpg", "https://...back.jpg"],
  "bio_document_type": "PASSPORT",
  "bio_document_number": "G12345678",
  "bio_document_full_name": "Ama Mensah",
  "bio_document_date_of_birth": "1995-04-12",
  "bio_document_expiry_date": "2032-01-01"
}
// Response returns bio_document_number_last4, never the raw number.
// PDF/document extraction is client-side; there is no server-side OCR.

// GET /verification/validation-step/status
{ "success": true, "data": { "current_step": "DOCUMENT_VERIFICATION", "status": "REJECTED", "verification_message": "Expired document" } }

// GET /verification/status
{
  "success": true,
  "data": {
    "profileExists": true,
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

`current_step` ∈ `PHONE_NUMBER_VERIFICATION | PROFILE_IMAGE_VERIFICATION | DOCUMENT_VERIFICATION`.
`verification_message` is only present when `status` is `REJECTED`.
`GET /verification/status` returns `profileExists: false` (instead of 404) when the user has no profile yet.

See `docs/verification-flow.md` for the full frontend integration guide.

### Trust & compliance identity pipeline

Separate from the legacy profile-KYC step flow above. This pipeline writes
`IdentityVerification` records. Member verification for posting/listing/hosting/
fundraising (and dating) is decided by the shared predicate
(`getMemberVerification()`): profile KYC (`ProfileVerification`, derived
`isFullyVerified()`), legacy `IdentityVerification.status === "APPROVED"`, or an
approved unexpired vault card. Revoked/flagged-duplicate cards override.

| Method | Endpoint                            | Auth   | What it does                                                                              |
| ------ | ----------------------------------- | ------ | ----------------------------------------------------------------------------------------- |
| POST   | `/verification/identity/start`      | Bearer | Start the flow and record DPA consent.                                                    |
| GET    | `/verification/identity/status`     | Bearer | Current status plus recent appeals.                                                       |
| POST   | `/verification/identity/id`         | Bearer | Save encrypted ID number hash + document URLs (`type`, `number`, `frontUrl`, `backUrl?`). |
| POST   | `/verification/identity/selfie`     | Bearer | Save selfie URL (`selfieUrl`).                                                            |
| POST   | `/verification/identity/otp/send`   | Bearer | Send a 6-digit code by Hubtel SMS (or email when no phone). 60s resend cooldown.          |
| POST   | `/verification/identity/otp/verify` | Bearer | Verify `{ code }`; one-time use, 10-minute expiry, 5 attempts.                            |
| POST   | `/verification/identity/submit`     | Bearer | Move the submission to `PENDING_REVIEW` for a human decision.                             |
| POST   | `/verification/identity/appeal`     | Bearer | Appeal a rejected verification with a reason/evidence.                                    |

Admin endpoints are permission-gated: `GET /admin/verifications` (`IDENTITY.VIEW`),
`PATCH /admin/verifications/:userId/decide` (`IDENTITY.REVIEW`), and
`PATCH /admin/verifications/appeals/:appealId/decide` (`IDENTITY.APPEAL`).
Biometric URLs are redacted unless the admin also holds `IDENTITY.VIEW_BIOMETRIC`.

---

## Tours

| Method | Endpoint                               | Auth   | What it does                                                            |
| ------ | -------------------------------------- | ------ | ----------------------------------------------------------------------- |
| GET    | `/tours`                               | Public | List tours (filterable + paginated).                                    |
| GET    | `/tours/:tourId`                       | Public | Full tour detail (itineraries, activities, locations, media, pricing).  |
| POST   | `/tours`                               | Admin  | Create a tour package.                                                  |
| PUT    | `/tours/:id`                           | Admin  | Update a tour.                                                          |
| DELETE | `/tours/:id`                           | Admin  | Delete a tour.                                                          |
| POST   | `/tours/:id/itinerary`                 | Admin  | Add an itinerary day to a tour.                                         |
| PUT    | `/tours/itinerary/:id`                 | Admin  | Update a tour itinerary day.                                            |
| DELETE | `/tours/itinerary/:id`                 | Admin  | Delete a tour itinerary day.                                            |
| POST   | `/tours/bookings`                      | Bearer | Book a tour (Hubtel checkout flow).                                     |
| POST   | `/tours/initiate-booking-momo`         | Bearer | Book a tour (direct Mobile Money via Hubtel).                           |
| POST   | `/tours/hubtel-callback`               | Hubtel | Hubtel payment callback (confirms booking).                             |
| GET    | `/tours/bookings/my`                   | Bearer | List the current user's bookings.                                       |
| PATCH  | `/tours/user-itineraries/:itineraryId` | Bearer | Edit the user's personalized tour itinerary.                            |
| DELETE | `/tours/bookings/:bookingId`           | Bearer | Cancel a booking.                                                       |
| GET    | `/tours/albums`                        | Public | Album index — category and region bundles (cover, site/package counts). |
| GET    | `/tours/albums/category/:tag`          | Public | Paginated album: sites + packages carrying a category tag.              |
| GET    | `/tours/albums/region/:region`         | Public | Paginated album for one region.                                         |

### GET /tours — query filters

`category`, `subcategory`, `status` (`draft|published|archived|pending_review`), `featured`, `trending`, `durationDays`, `minPrice`, `maxPrice`, `search`, `page`, `limit` (max 100).

### Albums (§5)

Albums bundle tour sites and tour packages for browsing. `GET /tours/albums` returns
two lists — `categories` (SiteCategory values plus supplementary tags found on
sites/packages) and `regions` — each entry carrying `key`, `title`, `coverImage`,
`siteCount`, `packageCount`. The category/region detail endpoints return
`{ album, sites, tours, pagination }` (tours capped at 20; enum matching is
case-sensitive, so tags must be upper-cased for SiteCategory values).

Album `sites[]` entries include the destination-detail fields `history`,
`imageUrl` and `imageCredit` alongside the site's `transitProfile`.

### POST /tours/bookings

```json
{
  "tourId": "uuid",
  "numberOfPeople": 2,
  "bookingDate": "2026-05-25",
  "tourStartDate": "2026-06-01",
  "specialRequests": "Vegetarian meals"
}
```

Returns `201` with `data: { paymentData, booking }` (Hubtel checkout data + created booking).

### POST /tours/initiate-booking-momo

```json
{
  "tourId": "uuid",
  "numberOfPeople": 2,
  "bookingDate": "2026-05-25T10:00:00Z",
  "tourStartDate": "2026-06-01T08:00:00Z",
  "paymentMethod": "MTN_MOMO",
  "phoneNumber": "233501234567",
  "specialRequests": "..."
}
```

`paymentMethod` ∈ `MTN_MOMO | TELECEL_MOMO | AT_MOMO`; `phoneNumber` must match `^233\d{9}$`.
Returns `bookingId`, `paymentId`, and the raw `hubtelResponse`. Final status arrives via callback.

---

## Tour Sites — Community Pipeline

User-generated content around tour sites: community experience uploads (§4) and
user-submitted tour sites with admin approval (§3).

### Destination detail fields

Every tour site row exposes `history`, `imageUrl` and `imageCredit` for the
destination-detail page. The seed populates all 156 sites across the 16 regions
with a distinct hero image per site; sites without a suitable licensed photo use
a unique Wikimedia Maps static location image. It also inserts one APPROVED
gallery photo per site (idempotency marker `publicId=seed-gallery:<name>`), so
`GET /tour-sites/:siteId/photos` is never empty out of the box.

### Community experiences (§4)

| Method | Endpoint                                    | Auth                 | What it does                                                                                                                                                                                                                            |
| ------ | ------------------------------------------- | -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| POST   | `/tour-sites/:siteId/photos`                | Bearer               | Submit an experience with `caption` and/or `image`. Multipart for files (JPEG/PNG, max 10 MB, min 800×600) or JSON `{ "caption": "…" }` for text-only posts (max 2000 chars). Stored PENDING; a WebP thumbnail is generated for images. |
| PATCH  | `/tour-sites/:siteId/photos/:photoId`       | Bearer (owner)       | Edit the caption (body: `caption`). Resets the row to PENDING for re-moderation.                                                                                                                                                        |
| DELETE | `/tour-sites/:siteId/photos/:photoId`       | Bearer (owner/admin) | Delete the experience and its Cloudinary asset.                                                                                                                                                                                         |
| GET    | `/tour-sites/:siteId/photos`                | Public               | List the site's approved experiences (text-only rows have `url: null`).                                                                                                                                                                 |
| GET    | `/tour-sites/admin/photos`                  | Admin                | Moderation queue (`?status=PENDING&page=&limit=`; defaults to `PENDING`).                                                                                                                                                               |
| POST   | `/tour-sites/admin/photos/:photoId/approve` | Admin                | Approve an experience — it becomes visible on the site.                                                                                                                                                                                 |
| POST   | `/tour-sites/admin/photos/:photoId/reject`  | Admin                | Reject an experience (body: `rejectReason`).                                                                                                                                                                                            |

### User-submitted tour sites (§3)

| Method | Endpoint                               | Auth   | What it does                                                                                                                                                                                                                                    |
| ------ | -------------------------------------- | ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| POST   | `/tour-sites/admin`                    | Admin  | Add a site directly to the live catalogue (requires `tours.edit`; same fields as a submission but `description` is required). Normalizes the category, merges album tags, derives the transit profile from the region.                          |
| POST   | `/pending-sites`                       | Bearer | Submit a new tour site for moderation (name, region, lat/lng, free-text category, `description`, `history`, optional `imageUrl` + `imageCredit`).                                                                                               |
| GET    | `/pending-sites/mine`                  | Bearer | The caller's own submissions and their status (includes `imageUrl`/`imageCredit`).                                                                                                                                                              |
| GET    | `/pending-sites/admin`                 | Admin  | Moderation queue of pending submissions (full rows, including `history`/`imageCredit`).                                                                                                                                                         |
| POST   | `/pending-sites/admin/:siteId/approve` | Admin  | Approve — migrates the submission into a production `tour_sites` row (normalizes the category, derives the transit profile from the region, preserves album tags, carries `history`/`imageCredit` through) and notifies the submitter by email. |
| POST   | `/pending-sites/admin/:siteId/reject`  | Admin  | Reject with a reason (body: `reason`) — the submitter is notified by email.                                                                                                                                                                     |

---

## Itinerary Generation

| Method | Endpoint                                      | Auth   | What it does                                                                                                                                                                                                                           |
| ------ | --------------------------------------------- | ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/itinerary/sites`                            | Public | List all Ghana tour sites (for the site picker) — full rows including `history`, `imageUrl`, `imageCredit`; every seeded site has a distinct image.                                                                                    |
| GET    | `/itinerary/sites/:siteId/mobility`           | Public | Mobility options for one site (§2): ride-hailing availability by transit profile, STC/VIP intercity coaches, trotro corridors, nearest airport, verified car rentals. Query: `transportType` (optional) prefers a car-rental category. |
| POST   | `/itinerary/request`                          | Bearer | Create a custom tour request (site + preferences; `casualDatingInterest` opts into dating recommendations and requires KYC).                                                                                                           |
| GET    | `/itinerary/my-itineraries`                   | Bearer | List the user's generated itineraries. Provider catalogues and dating selections load once per request, with bounded DB concurrency.                                                                                                   |
| GET    | `/itinerary/requests`                         | Bearer | List the user's tour requests, newest first. Query: `page` (default 1), `limit` (default 50, max 100). `selectedSites[].tourSite` omits long-form `history`.                                                                           |
| GET    | `/itinerary/:tourRequestId`                   | Bearer | Fetch a generated itinerary (requires payment or a recorded access grant; includes `datingSelections` + per-day `socialBlocks` when dating profiles are selected).                                                                     |
| POST   | `/itinerary/:tourRequestId/generate`          | Bearer | Authorise and start generation. iOS uses this instead of checkout; membership, paid period, free mode, admin grant or prior purchase qualifies. Safe to retry.                                                                         |
| POST   | `/itinerary/:tourRequestId/payment`           | Bearer | Initiate Hubtel payment for a tour request; returns top-level `checkoutUrl`. iOS returns `403 DIGITAL_PURCHASE_REQUIRES_IAP`.                                                                                                          |
| POST   | `/itinerary/payment-callback`                 | Hubtel | Hubtel callback; marks the request paid.                                                                                                                                                                                               |
| POST   | `/itinerary/:tourRequestId/dating-selections` | Bearer | Select recommended dating profiles to merge into the itinerary (KYC-gated).                                                                                                                                                            |
| GET    | `/itinerary/:tourRequestId/dating-selections` | Bearer | List dating profiles merged into a tour's itinerary.                                                                                                                                                                                   |

### POST /itinerary/request

```json
{
  "tourSiteIds": ["uuid", "uuid"],
  "tourType": "SINGLE",
  "durationDays": 7,
  "relocationInterest": false,
  "apartmentType": "HOTEL",
  "transportType": "UBER",
  "companionInterest": false,
  "casualDatingInterest": true
}
```

`201` = request created; **`422`** = created but not feasible (an itinerary can't be generated — show the feasibility error).

`casualDatingInterest` (optional, default `false`) opts the trip into casual-dating
recommendations and is gated behind **full KYC verification**. If the user has not completed
all verification steps, the request returns **`403`** with:

```json
{
  "success": false,
  "error": "KYC verification required",
  "details": { "action": "COMPLETE_VERIFICATION", "redirect": "/verification" }
}
```

### POST /itinerary/:tourRequestId/generate

No body. Authenticates the caller, loads the request scoped to its owner, and
reuses an existing authorised result. Otherwise it checks the server-side
effective membership (including a still-valid paid period with auto-renew off)
or server-authorised temporary access during free mode. Expired, revoked and
pending subscriptions alone do not qualify. The access decision is recorded once
per request and generation runs idempotently, so a retry after a lost response
resumes the same job.

```json
{ "success": true, "data": { "granted": true, "tourRequestId": "uuid" } }
```

A member is not required to have paid the per-itinerary facilitation fee.

| Status | Meaning                                                         |
| ------ | --------------------------------------------------------------- |
| `403`  | `MEMBERSHIP_REQUIRED` (top-level `code`) — open the plan screen |
| `404`  | Request missing or not owned by the caller                      |
| `422`  | Invalid trip data (no sites, bad duration, infeasible)          |
| `503`  | Entitlement or generation service unavailable                   |

After a `200`, confirm with `GET /itinerary/:tourRequestId`. It returns
`403 PAYMENT_REQUIRED` while generation is pending; keep polling (the iOS client
does up to eight reads, 2.5 seconds apart) and retry `generate` if it outlasts
that window.

### POST /itinerary/:tourRequestId/payment

Returns the Hubtel checkout URL at the top level so the frontend can redirect immediately.
On iOS this endpoint returns `403 DIGITAL_PURCHASE_REQUIRES_IAP` for a paid
itinerary; use `/generate` with a StoreKit membership instead. Free-mode and
fee-waived requests still return without a checkout.

```json
{
  "success": true,
  "data": {
    "tourRequestId": "uuid",
    "paymentId": "uuid",
    "checkoutUrl": "https://checkout.hubtel.com/session/cs_123456",
    "checkoutId": "checkout_id",
    "clientReference": "ref",
    "paymentData": { "responseCode": "0000", "data": { "checkoutUrl": "https://..." } }
  },
  "message": "Payment initiated. Proceed to complete payment to view itinerary."
}
```

If the provider does not return a checkout URL, the endpoint fails with `502`.

### POST /itinerary/:tourRequestId/dating-selections

Body:

```json
{ "datingProfileIds": ["uuid", "uuid"] }
```

Persists the selected dating profiles against the tour request (KYC-gated) and returns the updated selection list. Only opposite-gender profiles are accepted.

### GET /itinerary/:tourRequestId

Returns the generated itinerary + price. **`403` with `PAYMENT_REQUIRED`** until the request is paid or authorised by a recorded access grant, and while generation is still pending after a successful `/generate`.
When dating profiles are selected, the response includes a flat `datingSelections` array and,
per touring day, `socialBlocks`. See the dating module for recommendation filtering via
`GET /dating/recommendations?tourRequestId=<uuid>`.

**Accommodation & mobility (§1 + §2).** Each day-site carries:

- `site.transitProfile` — `URBAN_CENTER | PERI_URBAN | RURAL` (drives the mobility layer).
- `accommodationOptions` — tiered lodging within 5 km of that site: verified supply
  first (category-preferred), then external Google Places discoveries tagged
  `"Suggested Alternative Accommodation"` with `source: "external"`.
- `publicTransportOptions` — the same tiered, accommodation-shaped list for transport:
  STC/VIP intercity coaches, domestic air, and trotro corridors merged into one
  distance-ordered list per site, in-radius boarding points (`source: "primary"`)
  ahead of national fallbacks (`source: "fallback"`, tagged
  `"Suggested Alternative Transport"`).
- `mobility` — the site's full mobility profile: `rideHailing` (urban corridors only),
  `localTransit`, `intercityBus` (STC/VIP from the nearest boarding point, tagged
  `"Suggested Alternative Transport"` when escalated nationally), `trotro`, `air`,
  `carRentals`, and flat `hints`. `null` when the request opted out with
  `transportType: "NONE"`.

Day-level `transportHints` are derived from each day's sites' transit profiles.

The top-level `available_transports` list is a discriminated union: verified car
rentals (`kind: "car_rental"`) come first, followed by the tiered public-transport
suggestions collected across every site (`kind: "public_transport"`).

---

## Visa-on-Arrival

| Method | Endpoint                            | Auth   | What it does                                     |
| ------ | ----------------------------------- | ------ | ------------------------------------------------ |
| POST   | `/visa-requests`                    | Bearer | Create a visa request with passport data.        |
| GET    | `/visa-requests`                    | Bearer | List the user's visa requests.                   |
| GET    | `/visa-requests/:requestId/status`  | Bearer | Get one request's status.                        |
| POST   | `/visa-requests/:requestId/payment` | Bearer | Initiate payment (STANDARD or EXPEDITED).        |
| POST   | `/visa-requests/payment-callback`   | Hubtel | Hubtel callback; marks visa request paid.        |
| GET    | `/visa-requests/pricing/:visaType`  | Public | Pricing breakdown for `STANDARD` or `EXPEDITED`. |

### POST /visa-requests

```json
{
  "passport_image_url": "https://...",
  "bio_page_image_url": "https://...",
  "flight_itinerary_image_url": "https://...",
  "passport_number": "G1234567",
  "purpose_of_trip": "Tourism",
  "date_of_departure": "2026-09-01T00:00:00Z",
  "date_of_arrival": "2026-08-15T00:00:00Z",
  "primary_place_of_stay": "Hotel X, Accra"
}
```

Image fields should be URLs from `POST /upload`.

`requestId` status values: `PENDING | APPROVED | REJECTED | READY_FOR_GIS_SUBMISSION | EXPEDITED_AIRPORT_PAYMENT_PENDING | PAYMENT_FAILED`.

---

## Payments

| Method | Endpoint                                  | Auth   | What it does                                            |
| ------ | ----------------------------------------- | ------ | ------------------------------------------------------- |
| POST   | `/payment/initialize`                     | Bearer | Initiate a generic Hubtel payment; returns a reference. |
| GET    | `/payment/verify/:reference`              | Bearer | Verify a payment by reference and update its record.    |
| GET    | `/payment/transaction-status/:posSalesId` | Bearer | Check transaction status via Hubtel's status API.       |
| GET    | `/payment/processing`                     | Public | Serves the "processing…" HTML page.                     |
| GET    | `/payment/p.js`                           | Public | Serves the payment redirect script.                     |

### POST /payment/initialize

```json
{
  "totalAmount": 150.0,
  "description": "Payment for visa application",
  "returnUrl": "https://example.com/success",
  "callbackUrl": "https://example.com/callback",
  "cancellationUrl": "https://example.com/cancelled"
}
```

Returns `data: { paymentReference }`. Payment routes are rate-limited (50 req/15 min).

When `targetType` is `MEMBERSHIP_SUBSCRIPTION`, the same iOS 3.1.1 gate as
`/membership/subscribe` applies: an iOS client receives
`403 DIGITAL_PURCHASE_REQUIRES_IAP` before a payment row or Hubtel checkout is
created.

---

## Providers

| Method | Endpoint                   | Auth   | What it does                                     |
| ------ | -------------------------- | ------ | ------------------------------------------------ |
| GET    | `/providers/nearby-hotels` | Bearer | Find hotels near a tour site (§1 tiered lookup). |

Query: `tourSiteId` (required), `radiusKm` (optional; when omitted the primary tier is
the whole verified catalogue sorted by distance), `propertyType`
(`HOTEL | GUESTHOUSE | AIRBNB | APARTMENTS | MOTEL` — matching rows are ordered ahead),
`limit` (default 10).

Tier 1 is verified internal supply; when fewer than 2 verified matches remain, an
external Google Places fallback is injected with `source: "external"` and the tag
`"Suggested Alternative Accommodation"` (no-op when `GOOGLE_PLACES_API_KEY` is unset).

---

## Membership Plans & Tiers

| Method | Endpoint                       | Auth   | What it does                                                                                                          |
| ------ | ------------------------------ | ------ | --------------------------------------------------------------------------------------------------------------------- |
| GET    | `/membership/plans`            | Public | List active plans with pricing, intervals, features.                                                                  |
| POST   | `/membership/subscribe`        | Bearer | Subscribe to a plan (free = instant, paid = Hubtel checkout).                                                         |
| GET    | `/membership/my-subscription`  | Bearer | Current user's subscription + plan + member code, plus `waiveServiceFees` when an admin granted lifetime free access. |
| POST   | `/membership/support`          | Bearer | Open a priority support ticket (paid tiers only).                                                                     |
| POST   | `/membership/payment-callback` | Hubtel | Hubtel callback; activates the subscription.                                                                          |

### POST /membership/subscribe

```json
{
  "planId": "uuid",
  "returnUrl": "https://...",
  "callbackUrl": "https://...",
  "cancellationUrl": "https://..."
}
```

iOS clients must identify themselves with `X-Client-Platform: ios`; a body
`platform` field is the fallback, then the User-Agent. A paid digital plan on
iOS returns `403`:

```json
{
  "success": false,
  "error": {
    "code": "DIGITAL_PURCHASE_REQUIRES_IAP",
    "message": "Digital memberships on iOS must be purchased through Apple In-App Purchase."
  }
}
```

This is App Store Guideline 3.1.1. Free plans and non-iOS clients are unaffected.
Set `IOS_EXTERNAL_DIGITAL_PURCHASES=true` only when the iOS build holds Apple's
external-purchase entitlement. On iOS, hide paid-plan checkout and route users
to StoreKit (or hide the purchase entirely); never present the Hubtel URL.

### POST /membership/support

```json
{ "subject": "Billing question", "message": "I was charged twice..." }
```

`400` for free-tier users (paid subscription required).

---

## Community (YouTube Video Feed)

Gated video cards that drive app members to the YouTube channel. A clipped
preview is freely viewable; full-length playback is unlocked per user once the
server confirms a subscription to the channel. Locked cards withhold the
YouTube video id and the full watch URL, so the link cannot be scraped from the
feed, and every card carries server-resolved `channel` subscribe links so the
app never hardcodes the channel. Every action is logged server-side as an
analytics event so you can measure the funnel (card view → subscribe intent →
unlock).

| Method | Endpoint                                         | Auth   | What it does                                                                                                                                                                                                                                                                                                                            |
| ------ | ------------------------------------------------ | ------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/community/videos`                              | Bearer | List published cards (`?page=&limit=`), gated as a page by the single decision in `meta.access`. Apply it to every card; never re-decide per card.                                                                                                                                                                                      |
| GET    | `/community/videos/:videoId`                     | Bearer | Single card plus the same `access` snapshot every other surface returns.                                                                                                                                                                                                                                                                |
| GET    | `/community/my-unlocks`                          | Bearer | The current `access` decision plus per-video unlock history (analytics only) — call on app launch.                                                                                                                                                                                                                                      |
| POST   | `/community/videos/:videoId/interact`            | Bearer | Log one analytics event: `PREVIEW_CLIP`, `WATCH_FULL_VIDEO`, `UNLOCK`. `SUBSCRIBE_INTENT` is still accepted for older clients, but new clients should use [`/subscribe-intent`](#post-communityvideovidsubscribe-intent) — which logs it as a side effect — and not send it here, or the conversion-rate denominator is double-counted. |
| POST   | `/community/videos/:videoId/subscribe-intent`    | Bearer | The locked card's subscribe button, in one call: logs `SUBSCRIBE_INTENT` and returns `{ videoId, authUrl, channel }`.                                                                                                                                                                                                                   |
| POST   | `/community/videos/:videoId/unlock`              | Bearer | Confirm and report the decision; grants nothing by itself. `403 SUBSCRIPTION_REQUIRED` with a `reason` when there is no positive verdict.                                                                                                                                                                                               |
| GET    | `/community/youtube/start/:videoId`              | Bearer | Begin OAuth verification; returns `{ authUrl, expiresIn, channel }`. Superseded by `subscribe-intent` for the tap — kept for re-running the flow without recording a new intent.                                                                                                                                                        |
| GET    | `/community/youtube/callback`                    | Public | Google redirect target: checks the subscription, stores the verdict with a lease, redirects to the app deep link.                                                                                                                                                                                                                       |
| GET    | `/community/youtube/status/:videoId`             | Bearer | The current `access` decision, re-checking if the lease has lapsed.                                                                                                                                                                                                                                                                     |
| GET    | `/community/videos/:videoId/analytics`           | Admin  | Interaction counts + conversion rate, plus the YouTube counters the feed sorts use.                                                                                                                                                                                                                                                     |
| POST   | `/community/admin/videos`                        | Admin  | Create a video card.                                                                                                                                                                                                                                                                                                                    |
| PUT    | `/community/admin/videos/:videoId`               | Admin  | Update title, description, URLs, preview bounds, `isPublished`.                                                                                                                                                                                                                                                                         |
| DELETE | `/community/admin/videos/:videoId`               | Admin  | Soft-delete (sets `isPublished = false`).                                                                                                                                                                                                                                                                                               |
| POST   | `/community/admin/sync-youtube`                  | Admin  | Pull the channel's latest uploads from the YouTube Data API, add missing cards, and refresh the view/like counters on existing ones.                                                                                                                                                                                                    |
| GET    | `/community/admin/youtube-grants`                | Admin  | List channel grants with a table-wide health summary. Never returns a refresh token.                                                                                                                                                                                                                                                    |
| POST   | `/community/admin/youtube-grants/:userId/revoke` | Admin  | Close a grant without consulting YouTube (reason `MANUAL`).                                                                                                                                                                                                                                                                             |
| POST   | `/community/admin/youtube-grants/re-encrypt`     | Admin  | Re-seal any refresh token still stored in the clear. Idempotent.                                                                                                                                                                                                                                                                        |

### POST /community/admin/sync-youtube (Admin)

Auto-populates the feed from the configured YouTube channel. This also runs automatically on server startup and periodically (default every 6h, `YOUTUBE_AUTO_SYNC_INTERVAL_MS`) when `YOUTUBE_API_KEY` + channel ID/handle are configured. Resolves the channel
via `YOUTUBE_CHANNEL_ID` or `YOUTUBE_CHANNEL_HANDLE` (e.g. `@diasporaaffairsgh`),
or an explicit `channelId` / `handle` in the request body, then fetches the latest
uploads from the channel's uploads playlist (paginated, default 50, max 500 per run).

Only **new** uploads are inserted. On an existing card the sync rewrites the
YouTube view/like counters and nothing else, so admin edits to
title/description and soft-deletes (`isPublished = false`) survive a sync while
the engagement rankings still move. Teasers are derived from the video's own
embed URL bounded to the first 30 seconds (`?start=0&end=30&rel=0`), so a freshly
synced card can only serve a preview until the viewer subscribes. The
full-length URL is never stored.

`playlistItems` cannot return view/like counts, so the counters come from one
extra `videos?part=statistics` call covering the whole batch (1 quota point).
That call is allowed to fail: the uploads are still synced, just carrying their
previous counts, because losing the ranking signal should not cost us the upload
list we already paid for.

Repeated syncs for the same channel are returned from a Redis-backed cooldown
cache (`YOUTUBE_SYNC_COOLDOWN_MS`, default 1 hour) instead of re-hitting the
YouTube API, protecting quota. The cooldown is consulted after the channel id is
resolved and before the uploads are fetched, so a sync inside the window spends
no quota at all. The cooldown is Redis-backed only — without `REDIS_URL` there is
none, and every call reaches YouTube.

Body (all optional):

```json
{
  "channelId": "UC...",
  "handle": "@diasporaaffairsgh",
  "maxResults": 6
}
```

Response:

```json
{
  "success": true,
  "data": {
    "channelId": "UC...",
    "fetched": 6,
    "created": 4,
    "updated": 2,
    "alreadyPresent": 2,
    "syncedAt": "2026-10-01T00:00:00.000Z",
    "cached": false
  }
}
```

`updated` counts existing cards whose counters were refreshed; `alreadyPresent` is
a deprecated alias of it, kept so older clients keep parsing.

`503` if `YOUTUBE_API_KEY` is not configured; `502` if the YouTube API call fails.

### GET /community/videos

Paginated list of published cards. Each card includes the caller's unlock state
so the client can render the correct button color/behavior without extra calls.
`videoId` is an alias of `id` — both are stable identifiers you can use as the
`:videoId` path/query param on the other endpoints. `:videoId` also accepts the
YouTube video id directly (`youtubeVideoId`).

**Query params**

| Param   | Values                                 | Default  | Notes                                                                                                                                    |
| ------- | -------------------------------------- | -------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `page`  | integer ≥ 1                            | `1`      |                                                                                                                                          |
| `limit` | 1–50                                   | `20`     |                                                                                                                                          |
| `sort`  | `newest`, `most_watched`, `most_liked` | `newest` | Case-insensitive. An unrecognised value falls back to `newest` rather than erroring; the order actually applied is echoed in `meta.sort` |

A **locked** card:

```json
{
  "success": true,
  "data": [
    {
      "id": "uuid",
      "videoId": "uuid",
      "title": "Two-line bold title",
      "description": "One-sentence value proposition for the full discussion.",
      "teaserUrl": "https://www.youtube.com/embed/dQw4w9WgXcQ?start=0&end=30&rel=0",
      "previewStartSeconds": 0,
      "previewDurationSeconds": 30,
      "thumbnailUrl": "https://img.youtube.com/vi/dQw4w9WgXcQ/hqdefault.jpg",
      "viewCount": 12480,
      "likeCount": 932,
      "isUnlocked": false,
      "requiresSubscription": true,
      "unlockedAt": null,
      "channel": {
        "channelId": "UC...",
        "handle": "@diasporaaffairsgh",
        "subscribeUrl": "https://www.youtube.com/@diasporaaffairsgh",
        "appUrl": "vnd.youtube://channel/UC..."
      },
      "publishedAt": "2026-10-01T00:00:00.000Z"
    }
  ],
  "pagination": { "total": 12, "page": 1, "limit": 20, "totalPages": 1 },
  "meta": { "hasChannelAccess": false, "channelAccess": null, "sort": "NEWEST" }
}
```

An **unlocked** card additionally carries `youtubeVideoId`, `watchUrl`, `watchAppUrl` and `watchWebUrl`:

```json
{
  "isUnlocked": true,
  "requiresSubscription": false,
  "unlockedAt": "2026-10-01T00:00:00.000Z",
  "youtubeVideoId": "dQw4w9WgXcQ",
  "watchUrl": "https://www.youtube.com/embed/dQw4w9WgXcQ",
  "watchAppUrl": "vnd.youtube://watch?v=dQw4w9WgXcQ",
  "watchWebUrl": "https://www.youtube.com/watch?v=dQw4w9WgXcQ"
}
```

All four are **absent** (not `null`) while locked — the server withholds them
rather than gating only playback, because the full link is just a string any
client could read. `watchAppUrl` and `watchWebUrl` are the same link in two
shapes, so sending one while withholding the other would gate nothing. All are
derived from `youtubeVideoId` on demand and never stored.

Use `watchAppUrl` for the "Watch Full Video on YouTube" call-to-action and fall
back to `watchWebUrl` when the deep link cannot be opened (no YouTube app
installed). Do not assemble either from `youtubeVideoId` — the same rule as
`channel` below. `watchUrl` is the _embed_ address for the full video, for an
in-app web player; it is not a YouTube-app or mobile-site destination.

Non-nullable string fields (`title`, `description`, `thumbnailUrl`, `teaserUrl`)
are never `null` in the DB (defaulting to `"Untitled"` / `""` and derived YouTube
URLs respectively), so the client does not need null-guards on them. `unlockedAt`
is the only nullable field (`null` until unlocked). Timestamps serialize as ISO-8601 strings.

#### `sort` — ranking the feed by engagement

`?sort=most_watched` and `?sort=most_liked` reorder the feed by YouTube's public
view and like counts, which lets the app offer "Most Liked" / "Most Watched" tabs
alongside the default chronological feed.

| Sort               | Ordering                                  |
| ------------------ | ----------------------------------------- |
| `newest` (default) | `publishedAt` desc                        |
| `most_watched`     | `viewCount` desc, then `publishedAt` desc |
| `most_liked`       | `likeCount` desc, then `publishedAt` desc |

The counts come from the channel sync (`POST /community/admin/sync-youtube`), not
from this server's own interaction log — those rows only see activity inside this
app, so they cannot report what happened on the channel. They are refreshed each
sync run, so a long-standing popular video can legitimately outrank a newer one,
and a video that goes viral climbs the ranking over time rather than staying
where it was first published.

Every ordering ends in the same deterministic tie-break chain, so paging through
a sorted feed (`?sort=most_liked&page=2`) cannot repeat or drop a card the way an
unordered tie would.

`viewCount` / `likeCount` ride on **every** card, locked included — they describe
the video rather than granting access to it, so there is no reason to withhold
them. Read them straight off the response to label a tab; no extra request needed.
A `0` means either genuinely unwatched or never synced, so treat it as "no signal
yet" rather than "nobody watched this".

`meta.sort` echoes the applied order in upper case (`NEWEST`, `MOST_WATCHED`,
`MOST_LIKED`) so a client can confirm what the server did with its request.

#### `meta.hasChannelAccess` — the feed-level unlock flag

A YouTube subscription is to the **channel**, not to an individual video, so one
successful verification unlocks the whole feed — including videos published
later. `meta` describes the page as a whole. The per-card `isUnlocked` is
derived from the same decision, so do not use it as the gate; branch on
`meta.hasChannelAccess` or `meta.access`.

```json
{
  "success": true,
  "data": [/* …cards… */],
  "pagination": { "total": 12, "page": 1, "limit": 20, "totalPages": 1 },
  "meta": {
    "hasChannelAccess": true,
    "gateExempt": false,
    "sort": "NEWEST",
    "access": {
      "channelId": "UC...",
      "status": "SUBSCRIBED",
      "hasChannelAccess": true,
      "verifiedAt": "2026-10-01T00:00:00.000Z",
      "accessExpiresAt": "2026-10-01T00:01:00.000Z",
      "accessVersion": 7,
      "requiresGoogleConnection": false,
      "reason": null
    }
  }
}
```

`hasChannelAccess` is the combined open flag for the page: a live subscription
lease **or** the iOS platform exemption. `access` is the full decision it was
derived from, and `gateExempt` distinguishes "open by policy" (iOS) from
"subscribed". Use it to hide every "Subscribe to Unlock Preview" call to action
at once instead of deriving the state card by card. `access.hasChannelAccess` is
the factual subscription verdict and stays `false` on an exempt iOS client.
`verifiedAt` is when the subscription was last confirmed. YouTube publishes no
event for an unsubscribe, so the grant is re-checked on read and at login (see
[YouTube channel unlocks](youtube-video-feed-setup.md#locking-on-read--why-the-sweep-is-not-the-whole-answer)):

- **On read.** The first feed / card / `my-unlocks` / `status` / `unlock` call
  after the lease lapses (`COMMUNITY_ACCESS_LEASE_SECONDS`, default 60s)
  re-checks live, and _that response_ is already correct. A subscriber who
  cancelled is locked within a lease's worth of their next read.
- **Login.** A session boundary forces a check even when the lease is still live,
  so signing in never presents yesterday's verdict.
- **Nightly sweep.** Catches the accounts the read path never sees, bounded by
  `COMMUNITY_REVERIFY_BUDGET_MS` per pass rather than by a fixed interval.

So the state is current for anyone using the app and up to a day stale for anyone
who has not opened it recently — and permanently stale for a grant with no usable
refresh token, which is never re-checkable and shows up in the admin listing as
`unverifiable`. Treat `hasChannelAccess` as current-enough for UI, not as a
guarantee.

#### `channel` — where to send the user to subscribe

Present on every card (identical each time, so a card stays self-contained for
the app's per-card action bar) and on the single-card response. Resolved
server-side from `YOUTUBE_CHANNEL_ID` / `YOUTUBE_CHANNEL_HANDLE` — **do not
hardcode the channel in the app**, or changing the env silently leaves the
client's subscribe button pointing at a different channel than the one the
server verifies against, and users get told they are not subscribed after
subscribing.

| Field          | Notes                                                                                                                                                       |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `channelId`    | Stable `UC…` id, or `null`                                                                                                                                  |
| `handle`       | Normalised to include the leading `@`, or `null`                                                                                                            |
| `subscribeUrl` | Web URL for the channel page. Prefers the handle (survives the channel being recreated under a new id), falls back to `/channel/UC…`                        |
| `appUrl`       | `vnd.youtube://channel/UC…` for the native app. **`null` when only a handle is configured** — the scheme has no handle form, so fall back to `subscribeUrl` |

All four are `null` when neither env var is set, so the app should degrade
gracefully rather than assume a link exists.

Two things these links deliberately do **not** do: they open the channel page but
do not complete the subscription (YouTube exposes no link that subscribes on the
user's behalf — the user still taps Subscribe), and they are resolved from env
without an API call, so a handle-only setup costs nothing per feed load.

#### `watchAppUrl` / `watchWebUrl` — where to send an unlocked viewer

Present only on unlocked cards, and the destination for the end-of-preview
"Watch Full Video on YouTube" call-to-action. Resolved server-side for the same
reason as `channel`: the app should not be assembling YouTube URL schemes itself.

| Field         | Notes                                                                              |
| ------------- | ---------------------------------------------------------------------------------- |
| `watchAppUrl` | `vnd.youtube://watch?v=<id>` deep link — opens the native app on the full video    |
| `watchWebUrl` | `https://www.youtube.com/watch?v=<id>` — fallback for a device with no YouTube app |

Both are always present together and never `null` on an unlocked card. Open
`watchAppUrl`, and fall back to `watchWebUrl` when the deep link cannot be
opened — on some platforms a `vnd.youtube://` URL aimed at a missing app fails
silently rather than erroring.

`watchUrl` is a third, separate field: the _embed_ address
(`https://www.youtube.com/embed/<id>`), for an in-app web player. It is not a
substitute for either link above.

The full client-side contract for the end-of-preview overlay — trigger, copy,
per-state behaviour and the analytics to log — is in
[App integration](youtube-video-feed-setup.md#2-preview-modal--the-teaser-then-the-end-of-preview-cta-overlay).

### GET /community/my-unlocks

Rehydrates local `isSubscribed`/unlock state on app launch (avoid per-card
lookups). Returns the durable channel grant alongside the per-video rows.

```json
{
  "success": true,
  "data": {
    "hasChannelAccess": true,
    "channelAccess": {
      "channelId": "UC...",
      "unlockedAt": "2026-10-01T00:00:00.000Z",
      "verifiedAt": "2026-10-01T00:00:00.000Z"
    },
    "unlocks": [{ "videoId": "uuid", "unlockedAt": "2026-10-01T00:00:00.000Z" }]
  }
}
```

`channelAccess` is `null` and `hasChannelAccess` is `false` for a user with no
grant; `unlocks` is then `[]` for a user who has never unlocked anything.

`unlocks` is deliberately **not** expanded to every video id when a channel
grant exists. A subscriber has access to the whole feed, so materialising one row
per video would grow without bound as the channel keeps publishing, and the app
only needs to know "this user has everything". Branch on `hasChannelAccess` and
treat the feed as fully unlocked; otherwise use `unlocks`.

### POST /community/videos/:videoId/interact

Append-only analytics event. Safe to fire for every user action (client-side
fire-and-forget). `action` must be one of:

- `SUBSCRIBE_INTENT` — user tapped "Subscribe to Unlock Preview" (logged by the client,
  before the OAuth round-trip)
- `PREVIEW_CLIP` — user played the clipped preview on a locked card
- `WATCH_FULL_VIDEO` — user opened the full video (unlocked users only)
- `UNLOCK` — server confirmed a subscription and granted the unlock

```json
{ "action": "SUBSCRIBE_INTENT", "durationMs": 18400 }
```

`durationMs` is optional — client-reported watch time in milliseconds (e.g. how far
the user got into the preview clip before leaving it or tapping subscribe).
It must be a non-negative integer. It is **client-reported and unverified** —
YouTube exposes no per-user watch API, so treat it as a hint, not evidence.

`400` for an unknown action or an invalid `durationMs`; `404` if the video doesn't exist.

### POST /community/videos/:videoId/subscribe-intent

The locked card's **"Subscribe to Unlock Preview"** button, in one round-trip. Records
the `SUBSCRIBE_INTENT` event and returns the Google authorization URL plus the
channel subscribe links.

```json
{
  "success": true,
  "data": {
    "videoId": "uuid",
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

`videoId` in the response is the canonical internal card id, even when the
request passed a YouTube video id.

| Field     | Notes                                                                                                                                                 |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `authUrl` | Open in a browser to let the user grant read-only YouTube access. **`null`** when `YOUTUBE_OAUTH_CLIENT_ID` / `YOUTUBE_OAUTH_CLIENT_SECRET` are unset |
| `channel` | Same object as on every feed card. Send the user to `appUrl` (falling back to `subscribeUrl`) so they can subscribe                                   |

**`authUrl` is null, not a 503.** `GET /community/youtube/start/:videoId` returns
`503` without OAuth because the authorization URL is the only thing it produces.
This endpoint also carries the funnel event and the subscribe links, and both
remain useful without OAuth — so when `authUrl` is `null`, send the user to
`channel.appUrl` to subscribe and then call
`POST /community/videos/:videoId/unlock` directly. That client-trusted unlock path
only exists when OAuth is unconfigured; with OAuth configured it returns
`403 SUBSCRIPTION_REQUIRED`.

#### Why this endpoint exists

The tap used to be two calls the app had to keep in step — `POST /interact` with
`SUBSCRIBE_INTENT`, then `GET /youtube/start/:videoId`. Nothing forced the app to
make both, and the analytics half was the one that got dropped.

That failure is invisible. A missing `SUBSCRIBE_INTENT` shrinks the denominator
that `conversionRate` is computed against (`totalUnlocks / SUBSCRIBE_INTENT`), so
the funnel reports a _better_ number than it earned — the metric that exists to
tell you whether the gate is working is the one most likely to be quietly wrong.
Folding the event into the endpoint the app already has to call makes it
un-skippable.

The intent is written before the OAuth URL is built, and is not conditional on
it: the tap is the event being measured, and it happened whether or not the
server can go on to verify anything. A funnel that only counts taps we could
verify is not a funnel.

`GET /community/youtube/start/:videoId` still exists and still works — use it to
re-run the flow without recording a new intent (e.g. a retry after a cancelled
consent screen, which should not inflate the tap count).

### POST /community/videos/:videoId/unlock

Confirms and reports the decision. It does **not** grant anything: a tap is not
evidence, so there is no request body or flag that can open a video. The
subscription is channel-scoped, so a positive verdict opens the whole feed and
this endpoint is the cheapest place to learn that.

Because it consults the same decision a read would, a normal tap inside a live
lease costs no quota; a lapsed one re-checks Google.

```json
{
  "success": true,
  "data": {
    "isUnlocked": true,
    "unlockedAt": "2026-10-01T00:00:00.000Z",
    "hasChannelAccess": true,
    "access": { "...": "the same ChannelAccess snapshot every other endpoint returns" }
  },
  "message": "Video unlocked"
}
```

`isUnlocked` / `unlockedAt` are analytics — which card this user converted on.
They are **not** the gate. Branch on `hasChannelAccess` / `access`; a non-empty
unlock history does not mean the feed is open, and an `isUnlocked: true` from an
older response must not reopen a feed the server has since closed.

There is no `channelGranted` field. It existed only to distinguish "this call
granted the channel" from "the channel was already granted", which is no longer a
distinction any client needs — `access` says what is true now.

Errors:

- `404 VIDEO_NOT_FOUND` — no published card for that id.
- `403 SUBSCRIPTION_REQUIRED` — no positive, unexpired verdict on record:

```json
{
  "success": false,
  "data": {
    "code": "SUBSCRIPTION_REQUIRED",
    "message": "Subscribe to the channel to unlock this video",
    "verifiedAt": null
  }
}
```

A lapsed lease or an absent verdict resolves to **no access**, so the gate fails
closed — and it says so in `reason`, so the app can tell "resubscribe" apart from
"we could not check" rather than showing the same dead end for both. Re-run
`GET /community/youtube/start/:videoId` rather than retrying the unlock.

This endpoint confirms and reports the decision; it never creates one. A tap
alone grants nothing, and a `VideoUnlock` row is analytics rather than a grant.

### Subscription verification (the gate's key issuer)

The gate rests on `GET /community/youtube/start/:videoId` → Google consent →
`GET /community/youtube/callback`, which checks
`subscriptions?mine=true&forChannelId=<channel>` and stores the verdict against
the user with a lease (`COMMUNITY_ACCESS_LEASE_SECONDS`, default 60s). Costs 1
quota unit per check.

Only a definite negative is treated as one. A timeout, a `429` or a `5xx` is
transient and never becomes an unsubscribe — that is what stops a Google outage
from locking out paying subscribers. Failures are cached only as _failures_, and
only for `COMMUNITY_ACTIVE_RECHECK_SECONDS`, so they do not cost a token request
per read.

The callback redirects to the app deep link with
`?subscribed=&videoId=&unlocked=&channelGranted=&hasChannelAccess=`. On success
`channelGranted=true` and `hasChannelAccess=true`, which is the app's signal that
the **whole feed** is now open — not just the card that was tapped. A subscriber
who taps unlock on a later video hits the grant immediately, with no second
round-trip.

Two things it is worth being explicit about:

- It proves an **explicit subscription on the authorized Google account** — the
  only thing YouTube exposes. It cannot verify a watch, and it is blind to a
  subscription made on a different account.
- It is **not** content protection. The video is public on YouTube, so this gates
  a link inside our app, not the content itself.

When `YOUTUBE_OAUTH_CLIENT_ID` / `YOUTUBE_OAUTH_CLIENT_SECRET` are unset there is
no way to verify anything, so every check resolves to **no access** and the feed
stays locked. The server fails closed: it will never grant on a client claim. The
cost of misconfiguration is a locked product, not an open one, but it does mean
the community section is unusable until these are set — configure them before
launch. The server also logs a loud banner at boot when they are missing in
production.

### Cross-origin / network notes

- **Native mobile requests** (no `Origin` header) are always allowed — CORS only
  applies to browsers/webviews.
- **Web views / web clients** must have their origin in the `ALLOWED_ORIGINS`
  env var (`server.ts`). Requests with an unknown origin get `403`
  `Origin not allowed by CORS`. Add e.g. `http://localhost:3000` (comma-separated).
- The API never proxies thumbnails or video assets — cards point straight at
  `i.ytimg.com` / `youtube.com`, which are loaded client-side and are not subject
  to the API's CORS policy.

### Persisted state (unlock / engagement)

Per-user unlock state and analytics live in dedicated tables (see `community_videos`,
`video_unlocks`, `video_interactions` in the schema):

- `VideoUnlock(userId, videoId, unlockedAt)` — one row per user+video
  (`@@unique([userId, videoId])`), written idempotently by `POST .../unlock` once
  the gate passes. Read back via `GET /community/my-unlocks` or the
  `isUnlocked`/`unlockedAt` fields on the feed.
- `VideoInteraction(userId, videoId, action, durationMs, createdAt)` — append-only
  event log written by `POST .../interact` and the OAuth callback, aggregated by
  the admin analytics endpoint.

No client-side state migration is needed; the app rehydrates from
`GET /community/my-unlocks` on launch.

### Server logging

Every feed endpoint emits a single structured JSON line (event prefixed
`community.*`) with `timestamp`, `status`, `userId`, `videoId`, and `durationMs`.
Happy paths log at `info`, expected client errors (404/400) at `warn`, and
server failures (500) at `error`, so feed breakage is greppable, e.g.:

```
{"timestamp":"2026-10-01T00:00:00.000Z","event":"community.feed.get.not_found","status":404,"userId":"...","videoId":"..."}
{"timestamp":"2026-10-01T00:00:00.000Z","event":"community.feed.list.error","status":500,"userId":"...","error":"...","durationMs":12}
```

### GET /community/videos/:videoId/analytics (Admin)

Funnel metrics for one card. Conversion rate = `totalUnlocks / SUBSCRIBE_INTENT`
(0 when no intents yet).

```json
{
  "success": true,
  "data": {
    "videoId": "uuid",
    "title": "Two-line bold title",
    "youtubeVideoId": "dQw4w9WgXcQ",
    "interactions": {
      "SUBSCRIBE_INTENT": 40,
      "PREVIEW_CLIP": 300,
      "WATCH_FULL_VIDEO": 22,
      "UNLOCK": 18
    },
    "totalUnlocks": 18,
    "youtube": {
      "viewCount": 12480,
      "likeCount": 932,
      "statsSyncedAt": "2026-10-01T00:00:00.000Z"
    },
    "conversionRate": 0.45,
    "totalWatchTimeMs": 5420000,
    "avgWatchTimeMs": 28942
  }
}
```

`totalWatchTimeMs` / `avgWatchTimeMs` aggregate the client-reported `durationMs`
(milliseconds) across interactions; they are `null` until clients start sending
`durationMs` with `POST /community/videos/:videoId/interact`.

`youtube` reports the channel-wide counters the feed's `most_watched` /
`most_liked` sorts are built on. They are deliberately kept apart from
`interactions`: the latter only covers activity inside this app, so a high
`likeCount` alongside a low `PREVIEW_CLIP` count says the audience already cares
about a video the feed is not surfacing. `statsSyncedAt` is `null` when the card
predates the counters or the last sync could not read them, which distinguishes a
stale ranking from a genuinely unwatched video.

### POST /community/admin/videos (Admin)

```json
{
  "title": "Two-line bold title",
  "description": "One-sentence value proposition.",
  "teaserUrl": "https://www.youtube.com/embed/dQw4w9WgXcQ?start=0&end=30&rel=0",
  "thumbnailUrl": "https://img.youtube.com/vi/dQw4w9WgXcQ/hqdefault.jpg",
  "youtubeVideoId": "dQw4w9WgXcQ",
  "previewStartSeconds": 0,
  "previewDurationSeconds": 30,
  "isPublished": true,
  "viewCount": 0,
  "likeCount": 0
}
```

`teaserUrl` must be a **clipped** preview, not the full-length video URL —
storing the full URL there defeats the gate for every locked viewer.
`previewStartSeconds` (default 0) and `previewDurationSeconds` (default 45) bound
the clip.

`viewCount` / `likeCount` are optional (default 0) and only worth setting for a
hand-made card that would otherwise sit at the bottom of the engagement-sorted
feeds until the next channel sync sees it. Any later sync overwrites both.

`409` if a card with that `youtubeVideoId` already exists.

### PUT /community/admin/videos/:videoId (Admin)

Accepts any subset of `title`, `description`, `teaserUrl`, `thumbnailUrl`,
`previewStartSeconds`, `previewDurationSeconds`, `isPublished`.

### DELETE /community/admin/videos/:videoId (Admin)

Soft-delete — sets `isPublished = false`. The card and its analytics/ unlock
rows are preserved.

### GET /community/admin/youtube-grants (Admin)

The grant table is otherwise unreachable: the only reads on it are the per-user
lookups behind the feed gate, and the only writer besides the OAuth callback is
the nightly sweep. Use this to answer "does this account still have feed access,
and can we still prove it?" without going to the database.

Query: `status` (`active` default / `revoked` / `all`), `page`, `limit`
(default 25, max 100), `q` (case-insensitive match on the user's email or name).

```json
{
  "success": true,
  "data": [
    {
      "id": "…",
      "userId": "…",
      "user": { "id": "…", "email": "…", "fullName": "…" },
      "channelId": "UC…",
      "unlockedAt": "2026-09-01T00:00:00.000Z",
      "verifiedAt": "2026-09-01T00:00:00.000Z",
      "lastVerifiedAt": "2026-09-20T03:17:00.000Z",
      "revokedAt": null,
      "revokedReason": null,
      "hasRefreshToken": true,
      "tokenEncrypted": true,
      "unverifiable": false,
      "dueForReverify": false
    }
  ],
  "pagination": { "total": 1, "page": 1, "limit": 25, "totalPages": 1 },
  "meta": {
    "summary": {
      "active": 1,
      "revoked": 0,
      "unverifiable": 0,
      "unencrypted": 0,
      "due": 0
    }
  }
}
```

- **Refresh tokens are never returned.** `hasRefreshToken` and `tokenEncrypted`
  report only whether a credential is present and sealed.
- `unverifiable` — the grant works but can no longer be re-checked, so an
  unsubscribe would not be caught. Either no credential was ever stored, or the
  stored one cannot be decrypted (e.g. the encryption key was rotated). The user
  re-running the OAuth flow repairs it.
- `unencrypted` — active grants still holding a **plaintext** refresh token. This
  should be `0`; anything else means a grant was written before sealing landed
  and has not been re-checked since. Run
  `POST /community/admin/youtube-grants/re-encrypt` to clear it.
- `due` — active grants past its lease and waiting
  for the next sweep. Persistently non-zero means the subscriber base has
  outgrown one pass; check the sweep log for "Ran out of budget".
- The `summary` counts are table-wide, not page-scoped.

### POST /community/admin/youtube-grants/:userId/revoke (Admin)

Closes the user's active grant with reason `MANUAL` and deletes their per-video
unlock rows, without consulting YouTube. This is the escape hatch for a support
request, a refund, or an account that must not keep feed access while its
subscription check is stuck. `404` when the user has no active grant.

Recoverable — if the user re-runs the OAuth flow, the same row is revived in
place.

### POST /community/admin/youtube-grants/re-encrypt (Admin)

Re-seals any refresh token still stored in the clear, returning
`{ scanned, sealed }`. New grants are sealed on write and the sweep re-seals a row
the first time it successfully re-checks it, so this is normally a no-op. It
exists so the backfill does not need shell access to the database. Idempotent.

---

## Dating

| Method | Endpoint                            | Auth   | What it does                                                                                                                                                                                                                                                                  |
| ------ | ----------------------------------- | ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/dating/profile`                   | Bearer | Get own dating profile + discovery preferences.                                                                                                                                                                                                                               |
| POST   | `/dating/profile/init`              | Bearer | Initialize own dating profile (idempotent; accepts the full creation payload).                                                                                                                                                                                                |
| PATCH  | `/dating/profile`                   | Bearer | Update profile settings (basic info, education & career, cultural background, photos, interests, goals) + account fields.                                                                                                                                                     |
| GET    | `/dating/profile/status`            | Bearer | Profile existence + completion status (bypass onboarding for returning users).                                                                                                                                                                                                |
| GET    | `/dating/profile/:userId`           | Bearer | View another user's public profile. Same-gender profiles are always rejected (403), including for synced contacts; contacts without a dating profile get a basic fallback card marked `notOnDatingPlatform` / `profileStatus: "NOT_ON_DATING_PLATFORM"`. Blocked users → 403. |
| GET    | `/dating/profile/search?name=`      | Bearer | Find an opposite-gender public dating profile by name (returns OG metadata).                                                                                                                                                                                                  |
| GET    | `/dating/profile/suggestions?name=` | Bearer | Typeahead suggestions limited to opposite-gender users.                                                                                                                                                                                                                       |
| GET    | `/dating/profile/share`             | Bearer | Generate a shareable profile link with primary image.                                                                                                                                                                                                                         |
| GET    | `/dating/preferences`               | Bearer | Get own discovery preferences.                                                                                                                                                                                                                                                |
| PUT    | `/dating/preferences`               | Bearer | Set discovery preferences.                                                                                                                                                                                                                                                    |
| PUT    | `/dating/location`                  | Bearer | Refresh dating coordinates for proximity alerts.                                                                                                                                                                                                                              |
| GET    | `/dating/contacts/status`           | Bearer | Contact-sync consent + last sync/match counts.                                                                                                                                                                                                                                |
| POST   | `/dating/contacts/sync`             | Bearer | Sync phone contacts (`consent: true` on first call); returns public matches.                                                                                                                                                                                                  |
| GET    | `/dating/contacts/matches`          | Bearer | List contacts on the platform (dating fields where present). Returns every matched contact by default; `?scope=dating` / `?allGenders=false` applies the opposite-gender dating filter.                                                                                       |
| DELETE | `/dating/contacts`                  | Bearer | Revoke contact consent, delete derived matches, and clear stored lookup hashes.                                                                                                                                                                                               |
| POST   | `/dating/swipe`                     | Bearer | Swipe LIKE / SUPER_LIKE / PASS; mutual LIKE creates a match + conversation.                                                                                                                                                                                                   |
| GET    | `/dating/recommendations`           | Bearer | Ranked candidates (excludes passed/blocked/hidden; likes stay in the queue). KYC-gated; `?tourRequestId=<uuid>` restricts to a tour's geofence + schedule window; `?contactsOnly=true` limits results to synced contacts.                                                     |
| GET    | `/dating/matches`                   | Bearer | List active matches.                                                                                                                                                                                                                                                          |
| GET    | `/dating/likes-received`            | Bearer | List users who liked you.                                                                                                                                                                                                                                                     |
| DELETE | `/dating/matches/:matchId`          | Bearer | Unmatch (soft-remove).                                                                                                                                                                                                                                                        |

### POST /dating/swipe

```json
{ "targetId": "uuid", "direction": "LIKE" }
```

`direction` ∈ `LIKE | SUPER_LIKE | PASS`. Responses: `201` (swipe recorded; match data when mutual), `400` self-swipe, `403` blocked or same-gender target, `404` no dating profile, `409` already swiped. **Rate-limited to 200 swipes / 15 min.**

### PUT /dating/preferences

```json
{
  "lookingFor": "LONG_TERM_PARTNER",
  "genderPreference": ["FEMALE"],
  "minAge": 25,
  "maxAge": 40,
  "maxDistanceKm": 50,
  "globalDiscovery": true,
  "locationLat": 5.6,
  "locationLng": -0.2,
  "locationName": "Accra",
  "showProfile": true,
  "showOnlineStatus": true
}
```

`showProfile`/`showOnlineStatus` toggle visibility. `globalDiscovery` (default `true`) makes discovery worldwide and ignores `maxDistanceKm`/location; set to `false` to rank by proximity. `genderPreference` is validated and stored for client use but **ignored** by the server-side opposite-gender compliance rule.

`locationLat`, `locationLng`, and `locationName` are nullable. Send `null` to
clear a saved location; omitting a field leaves the stored value unchanged.
Sending `null` is valid and will not fail validation ("expected number/string,
received null").

Supports the multi-step "Profile Settings" flow (Basic Info, Education & Career,
Cultural Background, Relationship Goals, Photos). All fields optional, so the
frontend can save each step independently.

```json
// Basic Info
{ "heightCm": 178, "location": "Accra, Ghana" }

// Education & Career
{ "degree": "BSc Computer Science", "university": "University of Ghana", "profession": "Software Engineer", "industry": "Technology", "workLocation": "Accra" }

// Cultural Background
{ "languages": ["English", "Twi"], "religion": "Christianity", "hometown": "Kumasi" }

// Relationship Goals & Interests
{ "lookingFor": "LONG_TERM_PARTNER", "interests": ["Cooking", "Photography", "Tech"] }

// Photos (URLs from POST /upload)
{ "photos": ["https://res.cloudinary.com/...", "https://res.cloudinary.com/..."] }
```

Full field list: `headline`, `about`, `photos` (max 9), `heightCm` (120–250),
`interests` (max 20), `lookingFor` (`LONG_TERM_PARTNER | SHORT_TERM | FRIENDSHIP | NOT_SURE`),
`location`, `degree`, `university`, `profession`, `industry`, `workLocation`,
`languages` (max 20), `religion`, `hometown`.

Account-level fields (`fullName`, `gender`, `dateOfBirth`, `ethnicity`) are also
accepted and saved on the user's account — so a single `PATCH /dating/profile`
(and `POST /dating/profile/init`) captures every value from the profile forms.

`404` if the dating profile hasn't been initialized (`POST /dating/profile/init` first).

### PUT /dating/location

Refreshes only the stored dating coordinates. Proximity alerts use locations
refreshed within the last 12 hours.

```json
{ "locationLat": 5.6037, "locationLng": -0.187, "locationName": "Accra" }
```

`latitude` / `longitude` are accepted aliases. Response is the updated
`DiscoveryPreference` (including `locationUpdatedAt`). `404` when the dating
profile does not exist.

### POST /dating/contacts/sync

Opt-in contact matching for dating discovery. The client must obtain OS contact
permission and send `consent: true` on the first sync. Raw values are hashed in
memory; only SHA-256 hashes and public matches are stored.

```json
{
  "consent": true,
  "contacts": ["+233201234567", { "name": "Ama", "phone": "0244000000" }]
}
```

Aliases accepted: `phoneNumbers`, `phones`, `hashes`. Returns
`matchedCount`, `totalContacts`, `matches[]` (`userId`, `fullName`, `headline`,
`photos`, `profileImageUrl`), and a display-ready `banner`. `403` when consent
has never been granted and `consent` is not `true`.

### GET /dating/contacts/matches

Refreshes matches from the stored phone lookup hashes, then returns persisted
contact matches (`matchedCount`, `contactsOnAppCount`, `filteredByGenderCount`,
`emptyStateCode`, `totalContacts`, `unmatchedCount`, `banner`, `matches[]`,
`invite`). By default the opposite-gender dating rule is applied, so the
“From your contacts” dating list never shows profiles the viewer cannot date.
When contacts are on the platform but excluded by gender, `matchedCount` is 0
while `contactsOnAppCount` > 0, `filteredByGenderCount` > 0,
`emptyStateCode` is `ALL_CONTACTS_FILTERED_BY_GENDER`, and `banner` says so —
do not render “No contacts found on Diaspora Sync yet” in that case; offer a
**See in People** action instead. Pass `scope=people` (or `allGenders=true`)
for the full contact book (including same-gender contacts and contacts whose
gender is unset, matching `GET /contacts/suggestions`). Blocks are excluded and
dating-specific fields may be empty. Invite generation is best-effort, so
`invite` may be `null` without failing the request.

### GET /dating/contacts/status

Returns `{ granted, grantedAt, lastSyncedAt, contactCount, matchedCount }`.

### DELETE /dating/contacts

Clears the consent record, all contact-derived matches, and stored lookup
hashes. Returns `{ granted: false }`.

### Contact fields in recommendations

Each candidate may include `isContactMatch` and the `familiar` alias (both
booleans). Familiar candidates receive a ranking bonus and an
`"In your contacts"` entry in `reasons`. Pass `?contactsOnly=true` to return only
familiar candidates. Full frontend guide:
[`docs/dating-contacts-and-proximity.md`](./dating-contacts-and-proximity.md).

### DATING_NEARBY push

Eligible dating users receive a non-identifying push at most once per 24 hours
when another user is within `min(10 km, maxDistanceKm)`. Payload:

```json
{ "type": "DATING_NEARBY", "distanceKm": "4", "route": "/dating/discovery" }
```

### GET /dating/profile/status

Returns `hasProfile`, a computed `profileStatus` (`INCOMPLETE` / `COMPLETE`), and
the profile (with discovery preferences) when present. Returning users who already
have a profile can use this to skip the initial profile creation/skip screen:

```json
{
  "success": true,
  "data": {
    "hasProfile": true,
    "profileStatus": "COMPLETE",
    "profile": { "id": "…", "headline": "…", "photos": ["…"] }
  }
}
```

### GET /dating/profile

Returns the dating profile **plus the related `user` object** (`fullName`,
`dateOfBirth`, `gender`, `ethnicity`, and profile image), so the Profile Preview
can show the name and compute age from `dateOfBirth`.

> **Opposite-gender rule (legal compliance):** MALE viewers see only FEMALE
> profiles and FEMALE viewers see only MALE profiles. The rule is enforced in
> discovery and for swipes, likes/matches, direct profile lookup/search,
> suggestions, tour dating selections, and proximity alerts. It overrides any
> `genderPreference` saved via `PUT /dating/preferences`. Contact discovery is
> exempt for the contact-book surface: general `/contacts/*` and
> `GET /dating/contacts/matches?scope=people` (or `allGenders=true`) list every
> matched contact so “People You May Know” matches `contactsOnAppCount`. The
> default `/dating/contacts/matches` stays opposite-gender and reports
> `emptyStateCode: "ALL_CONTACTS_FILTERED_BY_GENDER"` when only same-gender
> contacts are on the app. `OTHER`, `NON_BINARY`, `PREFER_NOT_TO_SAY`, `null`, and
> unknown genders get an empty dating queue. Incompatible swipe targets return
> `403`; protected profile and like/match views are hidden.

---

## Devices

| Method | Endpoint                                 | Auth   | What it does                                                                                |
| ------ | ---------------------------------------- | ------ | ------------------------------------------------------------------------------------------- |
| POST   | `/devices/register`                      | Bearer | Register or update a device for push notifications (optional E2E `publicKey`/`keyVersion`). |
| GET    | `/devices/users/:userId/encryption-keys` | Bearer | List a user's device public keys for E2E key agreement.                                     |
| DELETE | `/devices/:deviceId`                     | Bearer | Unregister a device (own device only).                                                      |
| GET    | `/devices/notifications/preferences`     | Bearer | Get the user's notification preferences.                                                    |
| PATCH  | `/devices/notifications/preferences`     | Bearer | Update the user's notification preferences.                                                 |

### POST /devices/register

Upserts on `(userId, deviceId)` — the owner comes from the authenticated access
token, never from the body. Tokens rotate, so every registration replaces the
old token values and sets `enabled = true` and `lastSeenAt = now()`.

```json
{
  "deviceId": "installation-uuid",
  "platform": "ANDROID",
  "expoPushToken": "ExponentPushToken[...]",
  "fcmToken": "native-fcm-token",
  "apnsToken": null,
  "voipPushToken": null
}
```

`200` → the registered device.

### DELETE /devices/:deviceId

Only the authenticated owner can disable/delete their own installation. `404` if
the `(userId, deviceId)` pair doesn't exist. Logout should call this; the server
also disables every device on `POST /auth/logout` and auto-disables tokens that a
push provider later rejects.

### GET /devices/notifications/preferences

```json
{ "success": true, "data": { "messagesEnabled": true } }
```

### PATCH /devices/notifications/preferences

```json
{ "messagesEnabled": false }
```

`messagesEnabled: false` opts the user out of all chat message push
notifications (`NEW_MESSAGE`). `200` → `{ success, data: { messagesEnabled } }`.

---

## Messages & Safety

| Method | Endpoint                                  | Auth   | What it does                                                                                          |
| ------ | ----------------------------------------- | ------ | ----------------------------------------------------------------------------------------------------- |
| POST   | `/messages`                               | Bearer | Send a text or media message (optional E2E fields `ciphertext`, `nonce`, `aad`, `encryptionVersion`). |
| POST   | `/messages/voice-note`                    | Bearer | Upload + send a voice note (multipart `audio`, 15 MB max).                                            |
| GET    | `/messages/matches`                       | Bearer | Active matches ("New Matches" carousel).                                                              |
| GET    | `/messages/conversations`                 | Bearer | Conversations with unread counts, partner profiles, online status.                                    |
| GET    | `/messages/conversations/:conversationId` | Bearer | Messages in a conversation (marks unread as read).                                                    |
| PATCH  | `/messages/:messageId/read`               | Bearer | Mark one message as read.                                                                             |
| POST   | `/messages/block`                         | Bearer | Block a user (blocks messages + calls both ways).                                                     |
| DELETE | `/messages/block/:blockedId`              | Bearer | Unblock a user.                                                                                       |
| POST   | `/messages/report`                        | Bearer | Report a user.                                                                                        |

### POST /messages

```json
{
  "receiverId": "uuid",
  "content": "Hi there",
  "type": "TEXT",
  "mediaUrl": "https://...",
  "mediaDuration": 12
}
```

- `type` ∈ `TEXT | VOICE_NOTE | IMAGE | VIDEO`.
- `content` required for plaintext `TEXT` (max 2000); `mediaUrl` required for `IMAGE`/`VIDEO`.
- Optional E2E fields: `ciphertext`, `nonce`, `aad`, `encryptionVersion`. If `encryptionVersion` is set, `ciphertext` and `nonce` are required and `content` is omitted; the server stores ciphertext only.
- `403` if the users are blocked from each other (`USER_BLOCKED`-style error) or are not mutually matched (`NOT_MATCHED`). Only matched users can chat.

**Responses:** the message is saved, the conversation's last-message fields are
updated, and the recipient's push notification is scheduled — all in one database
transaction. `201` returns the created message plus a non-blocking notification
state:

```json
{
  "success": true,
  "data": {
    "id": "message-uuid",
    "conversationId": "conversation-uuid",
    "senderId": "sender-uuid",
    "receiverId": "recipient-uuid",
    "type": "TEXT",
    "content": "Hi there",
    "createdAt": "2026-09-02T12:00:00.000Z",
    "notification": { "status": "QUEUED" }
  }
}
```

A push provider outage never rolls back the saved message — the delivery outbox
record is stored and retried by a background worker. The same applies to
`POST /messages/voice-note`.

### Message push notifications

Sending a message triggers a durable `NEW_MESSAGE` push to every enabled device
of the **recipient** (the sender's devices are never targeted). The provider is
chosen per device: native FCM on Android, otherwise the Expo token. A visible
notification plus a `data` payload is sent so it displays even when the app is
terminated:

```json
{
  "type": "NEW_MESSAGE",
  "messageId": "message-uuid",
  "conversationId": "conversation-uuid",
  "senderId": "sender-uuid",
  "senderName": "Simply Mark",
  "senderAvatarUrl": "https://example.com/public-profile-image.jpg",
  "senderImageUrl": "https://example.com/public-profile-image.jpg",
  "messageType": "TEXT",
  "route": "/(connect)/chat/[id]",
  "schemaVersion": "1"
}
```

The visible body is built server-side per type: `TEXT` (sanitized, whitespace
collapsed, truncated ~120 chars, markup stripped), `Sent a voice message`,
`Sent a photo`, `Sent a video`, or `New message`. Android uses a dedicated
`messages` channel (default sound). Deliveries retry transient failures with
bounded exponential backoff (max 5 attempts), fetch Expo receipts to confirm
delivery, and auto-disable + clear tokens the provider rejects
(`DeviceNotRegistered`). Recipients can disable messages pushes via
`PATCH /devices/notifications/preferences`.

### POST /messages/voice-note

`multipart/form-data`: `receiverId`, `mediaDuration` (seconds), `audio` (file). MIME types: MP3, M4A, WAV, AAC, OGG, WEBM. `413` over 15 MB.

### POST /messages/report

```json
{ "targetId": "uuid", "reason": "Harassment", "details": "..." }
```

`reason` 3–255 chars, `details` max 1000.

---

## Calls

| Method | Endpoint         | Auth   | What it does                                                                  |
| ------ | ---------------- | ------ | ----------------------------------------------------------------------------- |
| GET    | `/calls/history` | Bearer | Last 50 incoming/outgoing call logs.                                          |
| POST   | `/calls/token`   | Bearer | Generate a LiveKit AccessToken for a call room + `serviceUrl` (valid 1 hour). |

### POST /calls/token

```json
{ "roomId": "room-123", "callType": "VOICE" }
```

`callType` ∈ `VOICE | VIDEO` (default `VOICE`). Pair with Socket.IO signaling events (`call:initiate`, `call:accept`, etc.).

When LiveKit is configured (`LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`), the response contains a real room-scoped LiveKit token and `serviceUrl` is the `LIVEKIT_URL` the client connects to for media. Without LiveKit env vars, a placeholder HMAC token is returned (dev only).

---

## Admin — User Management

| Method | Endpoint                          | Auth  | What it does                    |
| ------ | --------------------------------- | ----- | ------------------------------- |
| GET    | `/admin/users`                    | Admin | List all users.                 |
| PATCH  | `/admin/users/:userId/promote`    | Admin | Promote a user to admin.        |
| PATCH  | `/admin/users/:userId/demote`     | Admin | Demote an admin to user.        |
| PATCH  | `/admin/users/:userId/suspend`    | Admin | Suspend an account.             |
| PATCH  | `/admin/users/:userId/reactivate` | Admin | Reactivate a suspended account. |
| DELETE | `/admin/users/:userId`            | Admin | Permanently delete a user.      |

All are idempotent-safe: each returns `400` if the target is already in that state and `404` if the user doesn't exist.

---

## Admin — Profile Verification

| Method | Endpoint                                     | Auth  | What it does                                                   |
| ------ | -------------------------------------------- | ----- | -------------------------------------------------------------- |
| GET    | `/admin/profile-verifications`               | Admin | List all verifications with per-section status and image URLs. |
| PATCH  | `/admin/profile-verifications/:id/bio-data`  | Admin | Approve/reject bio data.                                       |
| PATCH  | `/admin/profile-verifications/:id/face`      | Admin | Approve/reject the face scan.                                  |
| PATCH  | `/admin/profile-verifications/:id/documents` | Admin | Approve/reject documents (Passport / Ghana Card).              |
| POST   | `/admin/profile-verifications/:id/verify`    | Admin | Approve every section at once.                                 |

### PATCH .../bio-data | .../face | .../documents

```json
{ "action": "APPROVED", "reason": "Looks genuine" }
```

`action` ∈ `APPROVED | REJECTED`; `reason` is required on rejection (surfaces to the user as `verification_message`).

**Side effects:** approving face/documents flips `bio_profile_verification` / `document_verification` so the user's status reports `VERIFIED`; rejecting clears `isVerified` and reports `REJECTED` to the user. `POST .../verify` sets every flag and `isVerified: true`.

---

## Admin — Visa

| Method | Endpoint                       | Auth  | What it does                             |
| ------ | ------------------------------ | ----- | ---------------------------------------- |
| GET    | `/admin/visa-requests/paid`    | Admin | Paid visa requests ready for processing. |
| POST   | `/admin/visa-requests/approve` | Admin | Approve a visa request.                  |

```json
// POST /admin/visa-requests/approve
{ "requestId": "uuid" }
```

---

## Admin — Moderation

| Method | Endpoint                                    | Auth  | What it does                                                                                      |
| ------ | ------------------------------------------- | ----- | ------------------------------------------------------------------------------------------------- |
| GET    | `/admin/reports`                            | Admin | List user reports (`?status=`, `?page=`, `?limit=`).                                              |
| PATCH  | `/admin/reports/:reportId`                  | Admin | Set a report's status + optional note.                                                            |
| POST   | `/admin/reports/:reportId/suspend`          | Admin | Suspend the reported user and resolve the report.                                                 |
| POST   | `/tour-sites/admin`                         | Admin | Add a live tour site (`tours.edit`); same fields as a pending submission, `description` required. |
| GET    | `/pending-sites/admin`                      | Admin | Queue of user-submitted tour sites (§3).                                                          |
| POST   | `/pending-sites/admin/:siteId/approve`      | Admin | Approve a submission into a production tour site.                                                 |
| POST   | `/pending-sites/admin/:siteId/reject`       | Admin | Reject a submission with a reason (notifies the submitter).                                       |
| GET    | `/tour-sites/admin/photos`                  | Admin | Community experience moderation queue (§4); defaults to `PENDING`.                                |
| POST   | `/tour-sites/admin/photos/:photoId/approve` | Admin | Approve an experience — it becomes visible on the site.                                           |
| POST   | `/tour-sites/admin/photos/:photoId/reject`  | Admin | Reject an experience (body: `rejectReason`).                                                      |

### PATCH /admin/reports/:reportId

```json
{ "status": "RESOLVED", "resolutionNote": "Warned the user" }
```

`status` ∈ `REVIEWING | RESOLVED | DISMISSED`.

---

## Forums & Comments (Module 3)

User-generated threads and comments are screened before they become visible.
`GET` routes are public but only return `APPROVED` threads/comments; the owner
(or a moderator) may edit/delete their own content, which re-screens it.
For a complete frontend integration guide, see
`docs/frontend-forums-comments-guide.md`.

| Method | Endpoint                | Auth                 | What it does                                                                                    |
| ------ | ----------------------- | -------------------- | ----------------------------------------------------------------------------------------------- |
| GET    | `/forums`               | Public               | List forums.                                                                                    |
| POST   | `/forums`               | Admin                | Create a forum (`slug`, `name`, `description?`).                                                |
| GET    | `/forums/:slug/threads` | Public               | Approved threads (`?limit=&offset=`).                                                           |
| POST   | `/forums/:slug/threads` | Verified             | Create a thread (`title`, `body`, optional `images`, `videos`, `mediaUrls`); enters moderation. |
| GET    | `/threads/:id`          | Public               | Thread detail with approved comments only.                                                      |
| PATCH  | `/threads/:id`          | Bearer (owner/Admin) | Edit title/body/media; resets to pending review.                                                |
| DELETE | `/threads/:id`          | Bearer (owner/Admin) | Delete thread and its comments.                                                                 |
| POST   | `/threads/:id/comments` | Verified             | Comment or reply (`body`, `parentId?`).                                                         |
| PATCH  | `/comments/:id`         | Bearer (owner/Admin) | Edit body; resets to pending review.                                                            |
| DELETE | `/comments/:id`         | Bearer (owner/Admin) | Delete comment and direct replies.                                                              |

| Method | Endpoint                            | Permission         | What it does                        |
| ------ | ----------------------------------- | ------------------ | ----------------------------------- |
| GET    | `/admin/forums/pending-threads`     | `CONTENT.VIEW`     | Queue (`?status=PENDING\|FLAGGED`). |
| GET    | `/admin/forums/pending-comments`    | `CONTENT.VIEW`     | Queue (`?status=PENDING\|FLAGGED`). |
| PATCH  | `/admin/forums/threads/:id/decide`  | `CONTENT.MODERATE` | Approve/flag a thread.              |
| PATCH  | `/admin/forums/comments/:id/decide` | `CONTENT.MODERATE` | Approve/flag a comment.             |

---

## Trust Modules (Modules 4–7)

### Property & land listings

| Method | Endpoint                       | Auth     | What it does                                                                             |
| ------ | ------------------------------ | -------- | ---------------------------------------------------------------------------------------- |
| GET    | `/listings`                    | Public   | Listings (`?region=&type=&kind=&q=&limit=&offset=`), defaults to verified.               |
| GET    | `/listings/:id`                | Public   | Listing detail.                                                                          |
| POST   | `/listings`                    | Verified | Create a draft listing (accepts `kind`).                                                 |
| POST   | `/listings/:id/submit`         | Verified | Submit for review.                                                                       |
| POST   | `/listings/:id/verify-request` | Verified | Request ownership/legal verification.                                                    |
| POST   | `/listings/search-requests`    | Bearer   | Request a GELIS/lawyer search.                                                           |
| GET    | `/community/listings`          | Public   | Verified listings in the community surface (`type=RENT` for rent, `kind=LAND` for land). |
| GET    | `/community/listings/:id`      | Public   | One verified listing with verification states.                                           |

`type` is the transaction (`SALE`, `RENT`, `LEASE`) and `kind` is the asset
(`LAND`, `RESIDENTIAL`, `COMMERCIAL`, `INDUSTRIAL`, `MIXED_USE`, `OTHER`). The
community detail endpoint returns `404` for anything not verified.

Admin: `GET /admin/listings/queue` (`LISTINGS.VIEW`),
`PATCH /admin/listings/:id/decide` (`LISTINGS.VERIFY`),
`PATCH /admin/listings/:id/badge` (`LISTINGS.VERIFY`, audited),
`GET /admin/listings/search-requests` (`LISTINGS.VIEW`), and
`PATCH /admin/listings/search-requests/:id` (`LISTINGS.MANAGE`).

### Crowdfunding & payments

| Method | Endpoint                                               | Auth     | What it does                                             |
| ------ | ------------------------------------------------------ | -------- | -------------------------------------------------------- |
| GET    | `/campaigns`                                           | Public (optional auth) | List approved (`LIVE`) campaigns. Signed-in callers receive collection account details; public callers do not. |
| GET    | `/campaigns/:id`                                       | Public (optional auth) | Campaign detail (non-owner sees only available campaigns). Includes `collection` + `raisedAmount`. |
| POST   | `/campaigns`                                           | Verified | Create a campaign. Accepts `collection` (`MOBILE_MONEY`/`BANK_TRANSFER`/`ONLINE`) and validates required fields. |
| POST   | `/campaigns/:id/publish`                               | Verified | Publish a campaign.                                      |
| PATCH  | `/campaigns/:id`                                       | Verified | Update campaign details (creator). Payment/collection details cannot change after approval. |
| POST   | `/campaigns/:id/contribute`                            | Bearer   | Start a contribution (Hubtel/Stripe/PayPal/manual).      |
| POST   | `/campaigns/:id/contributions/:contributionId/confirm` | Bearer   | Confirm a manual bank/cash contribution (creator/admin). |
| GET    | `/campaigns/:id/contributions`                         | Public   | Contribution feed.                                       |
| POST   | `/payment/webhooks/crowdfunding`                       | Public   | Legacy provider webhook (idempotent; 404 if unknown).    |
| POST   | `/payment/webhooks/stripe`                             | Public   | Stripe webhook; signature checked against raw body.      |
| POST   | `/payment/webhooks/paypal`                             | Public   | PayPal webhook; verified via PayPal API when configured. |

Admin: `GET /admin/crowdfunding/campaigns`, `GET /admin/crowdfunding/campaigns/:id`,
`GET /admin/crowdfunding/contributions` (`FUNDRAISING.VIEW`), `PATCH /admin/crowdfunding/campaigns/:id/status`,
and `POST /admin/crowdfunding/campaigns/:id/contributions/:contributionId/confirm` (`FUNDRAISING.MANAGE`).
Collection modes: `HUBTEL_MOMO`, `STRIPE`, `PAYPAL`, `BANK_TRANSFER`, `CASH` (aliases accepted). Campaign responses include `shareUrl`.
Successful contributions record a ledger entry (`PLATFORM_COMMISSION_RATE`,
`Account_DAGh_Revenue`) and create/update the `Payment` row. Fraud signals create
`PaymentRisk` and `TransactionFlag` rows.

### SDR Global service intake (Community)

| Method | Endpoint | Auth | What it does |
| ------ | -------- | ---- | ------------ |
| POST | `/intake/requests` (alias: `/intakes`) | Bearer | Create an SDR service request (`RENTAL`, `LAND_PURCHASE`, `EVISA`, `LAND_TITLE_VERIFICATION`/`TITLE_VERIFICATION`). Accepts handoff shape (`clientRequestId`, `source`, `contact`, `details`); idempotent by `clientRequestId` per user. |
| GET | `/intake/requests` (alias: `/intakes/mine`) | Bearer | List the caller's own intake requests. |
| POST | `/intake/requests/:id/documents` | Bearer | Upload a supporting document (PDF/image, 10MB, max 5 per request, owner only). |
| GET | `/admin/intakes` | Admin/SDR staff | List intake requests. |
| GET | `/admin/intakes/:id` | Admin/SDR staff | Intake detail (includes staff fields). |
| GET | `/admin/intakes/:id/documents/:index` | Admin/SDR staff | Short-lived signed access URL for an uploaded document. |
| PATCH | `/admin/intakes/:id/status` | Admin/SDR staff | Update intake status/workflow fields. |

Notes: staff intake email includes `https://diasporaaffairsgh.org/land-search/` for land title verification. Set `INTAKE_DOC_RETENTION_DAYS` to enable attachment cleanup job (disabled by default).

### Member Diary

| Method | Endpoint | Auth | What it does |
| ------ | -------- | ---- | ------------ |
| GET | `/diary/entries` | Bearer | List the caller's own diary entries (private/shared). |
| GET | `/diary/references` | Bearer | List member-shared reference diary entries (`visibility=REFERENCE`). |
| POST | `/diary/entries` | Bearer | Create diary entry (`topic`, `visibility` incl. `REFERENCE`, title/body limits enforced). |
| PATCH | `/diary/entries/:id` | Bearer | Update own entry (full-note edit clears missing title). |
| DELETE | `/diary/entries/:id` | Bearer | Delete own entry. |

### Webinars

| Method | Endpoint                      | Auth                     | What it does                                           |
| ------ | ----------------------------- | ------------------------ | ------------------------------------------------------ |
| GET    | `/webinars`                   | Public                   | List webinars.                                         |
| GET    | `/webinars/:id`               | Public                   | Detail; attendee identities are never exposed.         |
| POST   | `/webinars`                   | Verified (host)          | Create webinar with optional paid ticket and capacity. |
| POST   | `/webinars/:id/register`      | Bearer                   | Free registration; capacity checked atomically.        |
| POST   | `/webinars/:id/paid-register` | Bearer                   | Register with a settled `WEBINAR_TICKET` payment.      |
| POST   | `/webinars/:id/join`          | Bearer                   | LiveKit token (or placeholder when unconfigured).      |
| POST   | `/webinars/:id/recording`     | Bearer (host)            | Store recording URL.                                   |
| GET    | `/webinars/:id/recording`     | Bearer (host/registrant) | Retrieve recording.                                    |

### Daily brief

| Method | Endpoint                    | Auth                     | What it does                                                               |
| ------ | --------------------------- | ------------------------ | -------------------------------------------------------------------------- |
| GET    | `/briefs`                   | Public (optional bearer) | Published briefs (`?limit=&offset=`), re-ranked per member when signed in. |
| GET    | `/briefs/latest`            | Public (optional bearer) | Latest published brief, personal snapshot when signed in.                  |
| GET    | `/briefs/:date`             | Public (optional bearer) | Brief for a `YYYY-MM-DD` date, personal snapshot when signed in.           |
| GET    | `/briefs/pending`           | Bearer                   | All published briefs the member has not marked seen yet (newest first).    |
| POST   | `/briefs/:id/seen`          | Bearer                   | Mark one brief snapshot seen (idempotent).                                 |
| POST   | `/briefs/:id/interactions`  | Bearer                   | Record `{ itemId, action }` engagement (VIEW/OPEN/SAVE/DISMISS).           |
| POST   | `/admin/briefs/generate`    | `CONTENT.MODERATE`       | Generate from approved posts, threads, comments, and verified listings.    |
| PATCH  | `/admin/briefs/:id/publish` | `CONTENT.MODERATE`       | Publish and fan out to active users.                                       |

`src/jobs/daily-brief.ts` runs at 06:00 Africa/Accra. `runDailyBrief()` collects
approved posts/threads/comments, verified listings, and published community
videos from the **rolling 24 hours** (not the previous UTC day). When there is
activity, the brief uses an OpenAI summary (or a local heuristic). When there is
no activity, the brief is still published with curated evergreen cards and
stable `sourceIds`. **Every brief is announced to active users daily** with a
`/briefs/latest` deep link, including evergreen fallback days. Weekend/week copy
is derived from the brief date, so backfills and Sunday runs do not show stale
wording.

Reads stay public but are personalized when a bearer token is present. Each
member gets a materialized snapshot stored in `user_daily_briefs`, assembled
from the brief's candidate pool using explicit and muted topics, profile
interests, location, tour intent, product behaviour (swipes, videos, events,
property searches, authored posts/comments), and past brief interactions. Muted
topics are never backfilled, each pick may carry a `reason`, and the stored
`summary` is derived from that member's selected items. Personal responses add
`personalized`, `seen`, `seenAt`, and `generatedAt`. Push fan-out materializes
the same snapshot, honours `maxPushItems` and `mutedTopics`, and defers to
`deliveryTime` in the global platform timezone (`general.timezone`, default
`Africa/Accra`).
`POST /briefs/:id/interactions` records `VIEW`/`OPEN`/`SAVE`/`DISMISS` so the
ranking learns from what members actually read.

Daily Brief pushes carry a 7-day provider TTL and the `daily-brief` collapse key
so queued notifications collapse to the latest brief. Because pushes are
best-effort, `GET /briefs/pending` materializes and returns **every** published
brief the member has not marked seen since their account was created, no matter
how long the device was offline (`{ briefs, unseenCount, lastSeenAt }`).
`POST /briefs/:id/seen` marks one snapshot seen idempotently.

Every brief response includes an `items` array persisted on the brief so clients
never parse `summary` to find a destination (older rows fall back to the
summary-derived shape):

```json
{
  "success": true,
  "data": {
    "id": "brief-1",
    "title": "Daily Brief - 2026-11-28",
    "summary": "Today's guide:\n- ...",
    "sourceIds": ["evergreen:heritage-weekend"],
    "items": [
      {
        "id": "evergreen:heritage-weekend",
        "title": "3 hidden heritage spots in Nkonya Tepo, Cape Coast & Volta worth visiting this weekend",
        "body": "Open the directory/itinerary tab to plan a weekend route.",
        "route": "/itinerary"
      }
    ]
  }
}
```

Curated routes: `evergreen:heritage-weekend` and `evergreen:acc-driver` →
`/itinerary`; `evergreen:diaspora-nearby` → `/dating/discovery`. The member count
comes from active users created in the last 7 days whose Accra
`DiscoveryPreference.locationName` was refreshed in the last 30 days; it is
never fabricated. Manually publishing a brief also announces it; both evergreen
and real-activity announcements deep-link to `/briefs/latest`.

---

## System

| Method | Endpoint    | Auth   | What it does              |
| ------ | ----------- | ------ | ------------------------- |
| GET    | `/health`   | Public | Uptime + timestamp.       |
| GET    | `/api-docs` | Public | Swagger UI.               |
| GET    | `/`         | Public | API name/version + links. |

---

## Rate limits & global behavior

- Auth routes: 20 req / 15 min.
- Payment routes: 50 req / 15 min.
- Swipes: 200 req / 15 min.
- Uploads: 5 MB (images/documents) or 15 MB (voice notes); auth required.
- Unknown paths return `404` via a catch-all middleware.
- `passwordHash` is never serialized in responses.

---

## Shareable Preview Links

Public, unauthenticated HTML preview pages for sharing a profile, group event
(tour package), community event, webinar, or a community post via WhatsApp,
Facebook, SMS, etc. Each page carries Open Graph / Twitter metadata for rich
previews and attempts to open the app via the configured deep-link scheme,
falling back to the Play Store / App Store URLs configured in the environment.

| Method   | Endpoint                     | Auth   | What it does                                                                                                                                                                                                                                                                                                                                                |
| -------- | ---------------------------- | ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET      | `/share/profile/:id`         | Public | Preview page for a user profile.                                                                                                                                                                                                                                                                                                                            |
| GET      | `/share/event/:id`           | Public | Preview page for a group event (tour package).                                                                                                                                                                                                                                                                                                              |
| GET      | `/share/community-event/:id` | Public | Preview page for a community event (published `Event`, by id or slug). Redirects into the app (Events tab landing; no single-event screen yet).                                                                                                                                                                                                             |
| GET      | `/share/webinar/:id`         | Public | Preview page for a webinar. Redirects into the app (Events tab landing; no single-webinar screen yet).                                                                                                                                                                                                                                                      |
| GET      | `/share/post/:id`            | Public | Preview page for a post (`ContentPost` with preview metadata) or legacy community video card.                                                                                                                                                                                                                                                               |
| GET      | `/share/campaign/:id`        | Public | Preview page for a crowdfunding campaign.                                                                                                                                                                                                                                                                                                                   |
| GET      | `/share/brief/:id`           | Public | Public readable page for a published daily brief (by date `YYYY-MM-DD` or id).                                                                                                                                                                                                                                                                              |
| GET      | `/share/app`                 | Public | Legacy preview page for an app invite; `?inviter=Name` sets the inviter. New invites use direct Play Store / App Store links.                                                                                                                                                                                                                               |
| GET      | `/download`                  | Public | Legacy device-aware app download redirect (Android → Play Store, iOS → App Store). Preserves an invite `?token=` for attribution. Also available at `/share/download`.                                                                                                                                                                                      |
| POST     | `/share/links`               | Bearer | Generate a share URL + title + image for a given `{ type, id }` (`type`: `profile`, `event`, `post`, `community-event`, `webinar`, `campaign`, `brief`, or `app`). For `type: "app"` `shareUrl` is the direct store listing for the caller's platform. Also returns `token`, `deepLink`, `deferredDeepLink`, `storeUrl`, `playStoreUrl`, and `appStoreUrl`. |
| POST     | `/share/smart-links`         | Bearer | Alias of `/share/links`.                                                                                                                                                                                                                                                                                                                                    |
| GET/POST | `/share/resolve`             | Public | Resolve a deferred deep-link token (`?token=` or `{ token }`) to its `{ type, id }` target.                                                                                                                                                                                                                                                                 |
| GET      | `/share/resolve/:token`      | Public | Resolve a deferred deep-link token to its target.                                                                                                                                                                                                                                                                                                           |

### Smart Deep Links

Device-aware smart link creation and resolution for contextual onboarding.

| Method   | Endpoint                     | Auth   | What it does                                                                                                                                                                                                                                                                                                                      |
| -------- | ---------------------------- | ------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| POST     | `/deep-links/links`          | Bearer | Create a smart link (`{ type, id }`; type: `profile`, `event`, `post`, `app`, `community-event`, `webinar`). For `type: "app"` `shareUrl` is the direct Play Store / App Store link for the caller's platform; other types return their preview page. Also returns `token`, `deepLink`, `deferredDeepLink`, `storeUrl`, `target`. |
| GET/POST | `/deep-links/resolve`        | Public | Resolve a token (`?token=` or `{ token }`) to its target.                                                                                                                                                                                                                                                                         |
| GET      | `/deep-links/resolve/:token` | Public | Resolve a token to its target.                                                                                                                                                                                                                                                                                                    |
| POST     | `/deep-links/claim`          | Public | Alias of resolve (install-lifecycle claim).                                                                                                                                                                                                                                                                                       |
| GET      | `/deep-links/go/:type/:id`   | Public | Device-aware redirect page that tries the deep link then falls back to the store.                                                                                                                                                                                                                                                 |

### Contact Book & Social Graph Matching

Securely match a user's hashed device contacts against existing users.

- General `/contacts/*` covers **all active accounts**, regardless of gender.
  `GET /dating/contacts/matches` also returns every match by default; pass
  `?scope=dating` (or `?allGenders=false`) to apply the opposite-gender dating
  rule. Every match is persisted either way, so the contact book stays complete.
  Check `hasDatingProfile` to decide whether to show dating-specific UI.
- Phone numbers are compared across local (`0244000000`), E.164 (`+233244000000`),
  country-code-only, raw formatted (`+233 24 400 0000`), national-suffix and
  pre-hashed forms, so formatting differences no longer hide matches.
- Contacts may include an `email`; this lets social/Apple/Google sign-ups (which
  have no phone hash) be discovered. Raw emails/phones are never persisted;
  SHA-256 phone lookup hashes are stored so suggestions refresh for new users.
  If that column is not deployed yet, sync still succeeds without it.
- `contactsOnAppCount` / `appUserCount` / `matchedContactsCount` explicitly report
  how many synced contacts are already using the app.
- `unmatchedCount` + the `invite` link let the client offer "Invite to Diaspora
  Sync" for contacts who are not on the platform yet.

| Method | Endpoint                | Auth   | What it does                                                                                                                                                                                                                                                                                          |
| ------ | ----------------------- | ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| POST   | `/contacts/sync`        | Bearer | Sync hashed contacts (`contacts`/`phoneNumbers`/`phones`/`hashes`); matches every active account regardless of dating profile and returns `matchedCount`, `contactsOnAppCount`, `appUserCount`, `matchedContactsCount`, `unmatchedCount`, `matches`, `totalContacts`, `banner`, and an `invite` link. |
| POST   | `/contacts/match`       | Bearer | Alias of `/contacts/sync`.                                                                                                                                                                                                                                                                            |
| GET    | `/contacts/matches`     | Bearer | Persisted contact matches across the whole app + banner + invite link.                                                                                                                                                                                                                                |
| GET    | `/contacts/suggestions` | Bearer | Alias of `/contacts/matches` ("people you may know").                                                                                                                                                                                                                                                 |
| GET    | `/contacts/invite-link` | Bearer | Shareable app invite link direct to the store listing (Play Store for Android, App Store for iOS) with attribution token.                                                                                                                                                                             |
| GET    | `/contacts/invite`      | Bearer | Alias of `/contacts/invite-link`.                                                                                                                                                                                                                                                                     |
| DELETE | `/contacts/matches`     | Bearer | Clear persisted contact matches, revoke sync consent, and clear stored lookup hashes.                                                                                                                                                                                                                 |

### Environment

- `PLAY_STORE_URL` — Play Store app listing shared with Android invitees. Defaults to `https://play.google.com/store/apps/details?id=com.simplymark.diasporansync`; legacy Play Store search URLs are ignored.
- `APP_STORE_URL` — App Store listing shared with iOS invitees. Defaults to `https://apps.apple.com/app/id<APPLE_APP_APPLE_ID>` when unset (the app ID defaults to `6828555692`).
- `APP_DEEP_LINK_SCHEME` — app scheme used for deep links (default `diasporansync`).
- `API_URL` — base URL used to build profile/event/post preview share URLs.
- `SHARE_DOWNLOAD_URL` — no longer used for generated invite links; legacy `/download` links still redirect to the store.
