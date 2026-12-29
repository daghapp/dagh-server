# DAGH Identity Verification — API Guide (Frontend)

Everything a frontend needs to implement the **Identity Verification** flow
(phone → face/liveness → documents → admin review) against the DAGH backend.

> This covers one of several verification mechanisms. For which gate each module
> uses (profile KYC, identity pipeline, card vault, YouTube channel access, age),
> see [`verification-inventory.md`](./verification-inventory.md).

Base URL (dev): `http://localhost:5000`
Base URL (prod): `https://api.diasporansync.com`

---

## 1. Conventions

### Authentication

Every verification endpoint requires a Bearer token:

```
Authorization: Bearer <accessToken>
```

If the token is missing/expired you get:

```json
{ "success": false, "error": "Unauthorized" }
```

(401). Refresh the token with `POST /auth/refresh-token` and retry.

### Response envelope

All endpoints use a single envelope.

**Success:**

```json
{
  "success": true,
  "data": {/* payload — varies per endpoint */},
  "message": "Optional human-readable message"
}
```

**Error (standard):**

```json
{
  "success": false,
  "error": "Human-readable error message",
  "details": "Optional extra context (dev only)"
}
```

**Error (validation) — returned when a Zod schema rejects the body:**

```json
{
  "success": false,
  "errors": [
    { "path": "bio_document_urls.0", "message": "Each bio document URL must be a valid URL" },
    { "path": "code", "message": "OTP must be 6 digits" }
  ]
}
```

Two error shapes exist on purpose — the `errors` array one only comes from the
request-body validators (`/verification/phone/*` and `/verification/bio_document_urls`).

### End-to-end flow at a glance

```
 1. POST /verification/init                 ← "Begin Verification" button
 2. POST /verification/phone/send-otp       ← phone number
  3. POST /verification/phone/verify-otp     ← 6-digit code  (OTP arrives by SMS)
 4. POST /upload                            ← face image  (multipart)
 5. POST /verification/bio_profile_url      ← face image URL
 6. POST /upload                            ← document front  (multipart)
 7. POST /upload                            ← document back   (multipart)
 8. POST /verification/bio_document_urls    ← both document URLs + type + card number
 9. GET  /verification/validation-step/status   ← poll until VERIFIED / REJECTED
```

> **One ID card per account.** The `bio_document_number` (Ghana Card / passport
> number) submitted at step 8 is **globally unique** across the platform once
> normalized (case and separators ignored). The backend stores only a SHA-256
> hash + last four, never the plaintext number, and rejects (HTTP 409) any
> account that tries to verify with a document number already used to verify
> **another** account. So one physical ID card can be used to verify only **one**
> account.
>
> The backend does **not** perform OCR on the uploaded images. The frontend sends
> the extracted card details alongside the image URLs in optional
> `bio_document_*` fields (see 2.6) and the backend stores them for admin review.
> `bio_document_mrz` is accepted but stored only as a hash because an MRZ repeats
> the document number.

Steps 2–3 happen only if the user's phone is not already verified.

---

## 2. Endpoints

### 2.1 Initialize verification

`POST /verification/init` — Bearer

Creates the user's `UserProfile` + a `ProfileVerification` row if they don't
exist yet. Idempotent — safe to call every time the user enters the flow.

**Request body:** none.

**Response 200:**

```json
{
  "success": true,
  "data": {
    "id": "…",
    "userId": "…",
    "profileUrl": null,
    "phoneNumber": null,
    "profileVerification": {
      "id": "…",
      "phone_number_verified": false,
      "validationStep": "PHONE_NUMBER_VERIFICATION"
    }
  },
  "message": "Profile initialized successfully."
}
```

**Errors:** 401.

> Frontend: call once when the user taps **Begin Verification** (the initial
> "Body" screen) before any other call in this guide.

---

### 2.2 Send phone OTP

`POST /verification/phone/send-otp` — Bearer

Triggers delivery of a 6-digit OTP for phone verification.

**Request body** (JSON):

```json
{
  "phoneNumber": "+233240000000"
}
```

`phoneNumber` is optional. If omitted, the number already saved on the profile
is used.

**Behavior / notes:**

- The number is normalized before saving: whitespace and a leading `+` are
  stripped (so `+233240000000` → `233240000000`). It must match
  `/^\d{10,15}$/` after normalization.
- **Important:** the OTP is delivered by **SMS (Hubtel)** to the normalized phone
  number. It expires after **10 minutes**. If Hubtel SMS credentials are not
  configured, delivery is unavailable and the code is only written to the server
  log in development; production must configure `HUBTEL_CLIENT_ID` (or
  `HUBTEL_CLIENTID`) and `HUBTEL_CLIENT_SECRET` (or `HUBTEL_CLIENTSECRET`).

**Response 200:**

```json
{
  "success": true,
  "data": {
    "challengeId": "uuid-from-this-response",
    "phoneNumber": "233240000000",
    "expiresAt": "2026-11-21T20:00:00.000Z",
    "resendAvailableAt": "2026-11-21T19:51:00.000Z"
  },
  "message": "OTP sent successfully"
}
```

**Errors:**

| Status | Error                                                                    |
| ------ | ------------------------------------------------------------------------ |
| 400    | `Phone number is required` / `Phone number must be a valid phone number` |
| 401    | `Unauthorized`                                                           |
| 500    | `Failed to send OTP`                                                     |

> Frontend: after a 200, navigate to the code-entry screen. Keep the returned
> `phoneNumber` to display back to the user if you want.

---

### 2.3 Verify phone OTP

`POST /verification/phone/verify-otp` — Bearer

Confirms the 6-digit code and marks the phone step verified.

**Request body** (JSON):

```json
{
  "challengeId": "uuid-from-step-2.2",
  "code": "123456"
}
```

`challengeId` is the preferred identifier from step 2.2. For older clients,
`phoneNumber` is also accepted; the backend then uses the newest active challenge
for that phone. `code` is required and must be exactly 6 digits.

**Response 200:**

```json
{
  "success": true,
  "data": {
    "id": "…",
    "phone_number_verified": true,
    "isVerified": false,
    "validationStep": "PROFILE_IMAGE_VERIFICATION"
  },
  "message": "Phone number verified successfully"
}
```

`isVerified` in this response only reflects the phone step. The stored account
flag stays `false` until phone, face and documents are all approved.

**Errors:**

| Status           | Error                                                                                                                                              |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| 400              | `Invalid OTP code` / `OTP expired. Please request a new one.` / `OTP expired or not found. Please request a new one.` / `Phone number is required` |
| 400 (validation) | `OTP must be 6 digits`                                                                                                                             |
| 404              | `Profile not found`                                                                                                                                |
| 401              | `Unauthorized`                                                                                                                                     |

> Frontend: on 200 show the **"Phone Verified"** success screen. "Proceed"
> moves to the camera step. If `Invalid OTP code`, show an inline error under
> the input and let the user retry; a `Resend code` button calls 2.2 again.
> Once the OTP is used it is deleted server-side, so a repeated submit of the
> same code returns `OTP expired or not found`.

---

### 2.4 Upload an image

`POST /upload` — Bearer, `multipart/form-data`

Uploads a file to Cloudinary and returns its URL. Used for the face image and
for document front/back images (three separate calls).

**Request** — multipart/form-data, single file under the field name **`image`**.

**Upload constraints** (enforced by the server):

| Constraint    | Value                                                 |
| ------------- | ----------------------------------------------------- |
| Max size      | **10 MB**                                             |
| Allowed types | JPEG, JPG, PNG, WEBP, HEIC, HEIF, GIF, BMP, TIFF, PDF |

**Response 201:**

```json
{
  "success": true,
  "data": {
    "url": "https://res.cloudinary.com/demo/image/upload/v123/dagh/uploads/…",
    "publicId": "dagh/uploads/…"
  },
  "message": "Upload successful."
}
```

**Errors:**

| Status | Error                                                                    |
| ------ | ------------------------------------------------------------------------ |
| 400    | `No file uploaded`                                                       |
| 400    | `Only image files (JPG, PNG, HEIC, WEBP) and PDFs are allowed`           |
| 413    | `File too large. Maximum size is 10MB.`                                  |
| 400    | `Upload failed. Please provide a valid image or PDF.` (Cloudinary error) |

> Send the returned `url` (not the `publicId`) to 2.5 / 2.7.

#### Making the uploads fast

The flow uploads three files (face, document front, document back) one after
another, which is the slowest part of verification on mobile data. In order of
impact:

1. **Compress before uploading.** Resize the longest edge to ~1600px and encode
   JPEG/WebP at quality ~80. A 5 MB camera photo typically drops to 200–500 KB
   with no loss for review.
2. **Upload the three files in parallel**, not sequentially:
   ```ts
   const [selfie, front, back] = await Promise.all([
     upload(fileSelfie),
     upload(fileFront),
     upload(fileBack),
   ]);
   ```
3. **Prefer a direct Cloudinary upload.** `POST /upload/signature` returns
   `{ cloudName, apiKey, uploadUrl, params, signature }`. Send the file plus
   `api_key`, every entry of `params` unchanged, and `signature` straight to
   `uploadUrl`. This removes the API server from the byte path:
   ```ts
   const { data } = await api("/upload/signature", { method: "POST" });
   const form = new FormData();
   form.append("file", file);
   form.append("api_key", data.apiKey);
   for (const [key, value] of Object.entries(data.params)) form.append(key, String(value));
   form.append("signature", data.signature);
   const uploaded = await fetch(data.uploadUrl, { method: "POST", body: form }).then((r) =>
     r.json(),
   );
   // uploaded.secure_url is the URL to submit
   ```
   Do not set `Content-Type` manually; the runtime adds the multipart boundary.
4. **Retry only the file that failed**, and show per-file progress instead of a
   single blocking spinner.

---

### 2.5 Submit face (bio profile) image URL

`POST /verification/bio_profile_url` — Bearer

Saves the face-scan image URL and advances the flow to the document step.

**Request body** (JSON):

```json
{
  "bio_profile_url": "https://res.cloudinary.com/…/face.jpg"
}
```

**Response 200:**

```json
{
  "success": true,
  "data": {
    "bio_profile_image_url": "https://res.cloudinary.com/…/face.jpg",
    "bio_profile_image_uploaded_at": "2026-08-08T12:00:00.000Z"
  },
  "message": "Bio profile URL updated successfully."
}
```

**Errors:**

| Status | Error                                                      |
| ------ | ---------------------------------------------------------- |
| 400    | `bio_profile_url is required`                              |
| 404    | `Profile not found. Please initialize your profile first.` |
| 401    | `Unauthorized`                                             |
| 500    | `Failed to update bio profile URL.`                        |

> Frontend: fire this immediately after the face upload succeeds. Show the
> "Processing…" state. A 200 means the biometric data is captured — show
> **"Biometrics Confirmed"** and enable the document step. A non-200 shows
> **"Biometrics Confirmation Failed"** with the error message.

---

### 2.6 Submit document images (passport / Ghana card)

`POST /verification/bio_document_urls` — Bearer

Saves the document images and type, and moves the profile to the pending-review
state.

**Request body** (JSON):

```json
{
  "bio_document_urls": [
    "https://res.cloudinary.com/…/passport-front.jpg",
    "https://res.cloudinary.com/…/passport-back.jpg"
  ],
  "bio_document_type": "PASSPORT",
  "bio_document_number": "G12345678",
  "bio_document_full_name": "Ama Mensah",
  "bio_document_date_of_birth": "1995-04-12",
  "bio_document_sex": "F",
  "bio_document_nationality": "Ghanaian",
  "bio_document_issuer": "Ghana Immigration Service",
  "bio_document_issue_date": "2022-01-01",
  "bio_document_expiry_date": "2032-01-01",
  "bio_document_mrz": "P<GHA...",
  "bio_document_address": "Accra, Ghana"
}
```

`bio_document_urls` — array of at least 1 valid URL (send front + back).
`bio_document_type` — optional, `PASSPORT` or `GHANA_CARD`.
`bio_document_number` — **required**. The unique ID number printed on the card
(Ghana Card number or passport number). Must be 1–50 characters. It is normalized
(case and separators ignored), hashed for uniqueness/storage, and only the last
four are ever returned. The normalized number is **globally unique** — no other
account may use the same document.
`bio_document_full_name`, `bio_document_date_of_birth`, `bio_document_sex`,
`bio_document_nationality`, `bio_document_issuer`, `bio_document_issue_date`,
`bio_document_expiry_date`, `bio_document_address` — optional extracted card
details persisted for admin review. Omitting a field keeps its stored value;
sending `null` clears it.
`bio_document_mrz` — optional extracted MRZ; stored only as a SHA-256 hash.

**Response 200:**

```json
{
  "success": true,
  "data": {
    "bio_document_urls": [
      "https://res.cloudinary.com/…/passport-front.jpg",
      "https://res.cloudinary.com/…/passport-back.jpg"
    ],
    "bio_document_type": "PASSPORT",
    "bio_document_number_last4": "5678",
    "bio_document_uploaded_at": "2026-08-08T12:00:00.000Z",
    "bio_document_full_name": "Ama Mensah",
    "bio_document_date_of_birth": "1995-04-12T00:00:00.000Z",
    "bio_document_sex": "F",
    "bio_document_nationality": "Ghanaian",
    "bio_document_issuer": "Ghana Immigration Service",
    "bio_document_issue_date": "2022-01-01T00:00:00.000Z",
    "bio_document_expiry_date": "2032-01-01T00:00:00.000Z",
    "bio_document_mrz_provided": true,
    "bio_document_address": "Accra, Ghana"
  },
  "message": "Bio documents updated successfully."
}
```

The response no longer contains the raw `bio_document_number`; use
`bio_document_number_last4` for display.

**Errors:**

| Status           | Error                                                                                                                             |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| 400 (validation) | `bio_document_urls must contain at least 1 url` / `Each bio document URL must be a valid URL` / `bio_document_number is required` |
| **409**          | `This document number has already been used to verify another account.`                                                           |
| 404              | `Profile not found. Please initialize your profile first.`                                                                        |
| 401              | `Unauthorized`                                                                                                                    |
| 500              | `Failed to update bio documents.`                                                                                                 |

> **409 — duplicate ID:** When this is returned, the submitted
> `bio_document_number` is already linked to a **different** user account. The
> upload is rejected and the same ID card cannot be used to verify a second
> account. Tell the user their ID has already been used.

> Frontend: on 200 navigate to the **"Verifying Your Profile"** screen and start
> polling 2.7.

---

### 2.7 Get verification status

`GET /verification/validation-step/status` — Bearer

Returns the current verification step and its review state.

**Query params (optional):** `?step=PHONE_NUMBER_VERIFICATION`
| `?step=PROFILE_IMAGE_VERIFICATION` | `?step=DOCUMENT_VERIFICATION`.
If omitted, the current step is inferred from stored progress.

**Response 200:**

```json
{
  "success": true,
  "data": {
    "current_step": "DOCUMENT_VERIFICATION",
    "status": "PENDING",
    "verification_message": null
  },
  "message": "Current validation step retrieved successfully."
}
```

**`status` values and screen mapping:**

| `status`   | Meaning                          | UI                                                              |
| ---------- | -------------------------------- | --------------------------------------------------------------- |
| `PENDING`  | Submitted, awaiting admin review | **"Verifying Your Profile"** (spinner)                          |
| `VERIFIED` | Step completed / admin-approved  | `current_step == "DOCUMENT_VERIFICATION"` → **"You are done"**  |
| `REJECTED` | Admin rejected the step          | **"Profile Verification failed"** (show `verification_message`) |

`verification_message` is only present (non-null) when `status` is `REJECTED`
and contains the admin's rejection reason (e.g. _"Expired document"_).

**Errors:**

| Status | Error                                         |
| ------ | --------------------------------------------- |
| 404    | `Profile not found`                           |
| 401    | `Unauthorized`                                |
| 500    | `Failed to retrieve current validation step.` |

> Frontend: after 2.6 succeeds, poll every 5–10 seconds. Stop polling when
> `status` is `VERIFIED` or `REJECTED`.
>
> `current_step` values: `PHONE_NUMBER_VERIFICATION`,
> `PROFILE_IMAGE_VERIFICATION`, `DOCUMENT_VERIFICATION`.
> "You are done" is shown when `status == "VERIFIED"` and
> `current_step == "DOCUMENT_VERIFICATION"` (the last step).

---

### 2.8 Get full verification status

`GET /verification/status` — Bearer

Returns the state of every verification step in one call (phone, profile image,
documents), the current/inferred step, and whether the user's profile exists.
Use it on app load to decide whether to start the verification flow or skip it
for returning users.

**Response 200:**

```json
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

`profileExists` is `false` (HTTP 200, not 404) when the user has no profile yet.
The per-step `status` values and their screen mapping are the same as in 2.7.

---

## 3. Status semantics (how a record moves through the flow)

| Step (`current_step`)        | Verified when                                             | Rejected when                       |
| ---------------------------- | --------------------------------------------------------- | ----------------------------------- |
| `PHONE_NUMBER_VERIFICATION`  | `phone_number_verified` (set by 2.3)                      | — (no admin review)                 |
| `PROFILE_IMAGE_VERIFICATION` | face image submitted AND admin approves face              | admin rejects face                  |
| `DOCUMENT_VERIFICATION`      | documents submitted AND admin approves documents/bio data | admin rejects documents or bio data |

Admin endpoints (for reference — used by the admin app, not the user app):
`GET /admin/profile-verifications`, `PATCH .../bio-data`,
`PATCH .../face`, `PATCH .../documents`, `POST .../verify`.

---

## 4. Suggested request helper (TypeScript sketch)

```ts
const api = async <T>(path: string, options: RequestInit = {}) => {
  const token = getAccessToken(); // from your auth store
  const res = await fetch(`${BASE_URL}${path}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(options.body instanceof FormData ? {} : { "Content-Type": "application/json" }),
      ...options.headers,
    },
  });
  return res.json() as Promise<T>;
};
```

Multipart uploads must NOT set `Content-Type` — the browser sets the boundary:

```ts
const form = new FormData();
form.append("image", file);
const { data } = await api<{ url: string }>("/upload", { method: "POST", body: form });
```

---

## Identity Verification (Phase 1 — trust & compliance)

New endpoints for the full identity pipeline (ID upload, selfie, OTP, admin review, appeals). All require Bearer token.

- `POST /verification/identity/start` — begin flow, records consent (Ghana DPA).
- `GET /verification/identity/status` — current status.
- `POST /verification/identity/id` — submit ID document (type, number, frontUrl, backUrl) plus optional extracted metadata (`fullName`, `dateOfBirth`, `sex`, `nationality`, `issuer`, `issueDate`, `expiryDate`, `mrz`, `address`). The number is stored as a normalized SHA-256 hash + last4 and the MRZ as a hash only.
- `POST /verification/identity/selfie` — submit selfie URL.
- `POST /verification/identity/otp/send` — send a 6-digit code by Hubtel SMS (email fallback when no phone); 60-second resend cooldown.
- `POST /verification/identity/otp/verify` — verify `{ code }`; one-time use, 10-minute expiry, 5 attempts.
- `POST /verification/identity/submit` — always moves the submission to `PENDING_REVIEW` for human review.
- `POST /verification/identity/appeal` — appeal a rejection.

Admin (permission-gated):

- `GET /admin/verifications?status=` — review queue (`IDENTITY.VIEW`).
- `PATCH /admin/verifications/{userId}/decide` — approve/reject (`IDENTITY.REVIEW`).
- `PATCH /admin/verifications/appeals/{appealId}/decide` — decide appeal (`IDENTITY.APPEAL`).

Biometric URLs returned by the admin queue are redacted unless the admin also
holds `IDENTITY.VIEW_BIOMETRIC`. Status changes are pushed via
`NotificationOutbox` (`IDENTITY_STATUS_CHANGED`), and a retention clock is reset
on every review/appeal decision.

Capability gating: `requireVerified` middleware (src/middleware/require-verified.ts) blocks unverified users from posting/listing/hosting/fundraising. It uses the shared member-verification predicate (`getMemberVerification()`), which accepts profile KYC (derived `isFullyVerified()`), legacy `IdentityVerification` APPROVED, or an approved unexpired vault card. Revoked/flagged-duplicate cards override other sources. The dating gate (`requireKYCVerification`) and `GET /verification/status` use the same predicate.

### Reusable card vault and gender lock

The ID vault stores one card per real document and links it into modules
instead of asking for the same upload again. See
[`verification-card-vault.md`](./verification-card-vault.md) for the data model
and rules.

User endpoints (Bearer):

- `POST /verification/cards` — submit a document; matching documents owned by
  the same user are reused, another account's match is flagged
  `FLAGGED_DUPLICATE`.
- `GET /verification/cards/me` — the caller's linked cards and contexts.
- `GET /verification/cards/membership` — `{ canPublish, identityStatus, card,
reason }`, the same decision the write gate makes; use it to choose between
  "verified", "pending review", "expired" and "reconnect" UI.
- `POST /verification/cards/{cardId}/link` — reuse an owned card in another
  context (`dating`, `profile`, `membership`).
- `POST /verification/cards/{cardId}/gender/confirm` — confirm and permanently
  lock gender against the card.

Publishing and transaction routes accept a fully verified profile KYC, the
legacy approved identity verification, or an approved, unexpired vault card
(same shared predicate as dating/`GET /verification/status`). Revoked or
flagged-duplicate cards override other sources. Once gender is confirmed it
cannot be changed by `PATCH /profile` or the dating profile endpoints: they
return `409 GENDER_LOCKED` with the locked value. The database enforces the same
rule with triggers. A mismatch found during review is handled by rejecting or
requesting resubmission, never by editing the field.

Admin endpoints (`IDENTITY.VIEW` / `IDENTITY.REVIEW`):

- `GET /admin/verification-cards?status=&q=&page=&limit=`
- `GET /admin/verification-cards/{cardId}` (storage keys require
  `IDENTITY.VIEW_BIOMETRIC`)
- `POST /admin/verification-cards/{cardId}/decide` with
  `{ decision: "APPROVE" | "REJECT" | "REQUEST_RESUBMISSION", reasonCode?, notes? }`.
