# Admin Verification Workflow — API & UI Specification

This document defines the unified admin verification surface for profile/KYC
review: queue states, the risk/completeness strip, verification packet payloads,
section-level decisions, structured rejection codes, audit records, media
protection, and reviewer permissions.

Base path: `/admin` (no `/api/v1` prefix for the existing admin console routes).

---

## 1. Queue states

`GET /admin/profile-verifications` returns a filterable, paginated queue object.
Each row has a derived `queueStatus`:

| `queueStatus` | UI label | Derivation |
|---|---|---|
| `PENDING_REVIEW` | **Pending Review** | No section is rejected and not all sections are approved. |
| `NEEDS_REUPLOAD` | **Needs Re-upload** | At least one rejected section has a re-upload reason code (`BLURRY_ID`, `EXPIRED_CARD`, `DOCUMENT_INCOMPLETE`, `DUPLICATE_DOCUMENT`). |
| `APPROVED` | **Approved** | `isVerified === true` or Bio Data + Face + Document are all `APPROVED`. |
| `REJECTED` | **Rejected** | At least one section is rejected without a re-upload code. |

Query parameters:

| Param | Values | Description |
|---|---|---|
| `status` | `PENDING_REVIEW` \| `NEEDS_REUPLOAD` \| `APPROVED` \| `REJECTED` \| `ALL` | Filter queue rows by derived state. |
| `search` (or `q`) | string | Case-insensitive match on user full name, email, or phone. |
| `limit` | 1–100 (default 50) | Page size. |
| `offset` | integer ≥ 0 | Offset pagination. |

Response shape:

```jsonc
{
  "success": true,
  "data": {
    "rows": [ /* verification rows, see §3 */ ],
    "items": [ /* alias of rows */ ],
    "total": 12,
    "limit": 50,
    "offset": 0,
    "statusFilter": "NEEDS_REUPLOAD",
    "counts": {
      "pending_review": 4,
      "needs_reupload": 2,
      "approved": 5,
      "rejected": 1,
      "total": 12,
      "pendingReview": 4,
      "needsReupload": 2
    }
  }
}
```

### Badge counts endpoint

`GET /admin/profile-verifications/summary` (requires `dating.view`) returns the
same counts without loading rows:

```json
{
  "success": true,
  "data": {
    "counts": {
      "pending_review": 4,
      "needs_reupload": 2,
      "approved": 5,
      "rejected": 1,
      "total": 12,
      "pendingReview": 4,
      "needsReupload": 2
    }
  }
}
```

### Detail endpoints

| Method | Path | Permission | Description |
|---|---|---|---|
| `GET` | `/admin/profile-verifications/:id` | `dating.view` | Full verification packet for a verification row. |
| `GET` | `/admin/profile-verifications/user/:userId` | `dating.view` | Full verification packet by user id. |
| `GET` | `/admin/users/:userId` | `users.view` | User detail with `verificationPacket` attached (and sanitized profile media URLs). |

---

## 2. Risk & Completeness Strip

Every queue row, packet, and user detail packet includes
`riskAndCompleteness` (alias `completeness`):

```jsonc
{
  "phoneVerified": true,
  "selfiePresent": true,
  "cardFrontPresent": true,
  "cardBackPresent": true,
  "frontPresent": true,
  "backPresent": true,
  "ocrConfidence": 0.94,          // normalized 0..1, or null when provider gave no score
  "faceMatchScore": 0.91,         // normalized 0..1, or null
  "livenessStatus": "PASSED",     // PASSED | FAILED | PENDING_REVIEW | UNAVAILABLE
  "documentExpiryDate": "2032-01-01",
  "documentExpired": false,
  "manualOverride": false,
  "missing": [],                  // PHONE | SELFIE | DOCUMENT_FRONT | DOCUMENT_BACK
  "blockingChecks": [],           // PHONE_NOT_VERIFIED | SELFIE_MISSING | DOCUMENT_FRONT_MISSING | DOCUMENT_BACK_MISSING | DOCUMENT_EXPIRED | LIVENESS_FAILED
  "complete": true,
  "checksPassed": true
}
```

UI rendering guidance:

- Show four evidence chips: Phone, Selfie, Card Front, Card Back (green when
  present/verified, amber when missing).
- Show OCR confidence and face-match score as percentages
  (`Math.round(score * 100)%`); show `—` + "Manual review" when null.
- Show liveness badge from `livenessStatus`.
- Enable **Batch Approve All** only when `batchApprovalEligible === true`
  (`riskAndCompleteness.checksPassed`). The server independently enforces the
  same check and returns `409` if bypassed.

---

## 3. Verification packet

Verification rows and detail responses expose these fields alongside the legacy
flattened fields:

```jsonc
{
  "id": "verification-uuid",
  "isVerified": false,
  "validationStep": "DOCUMENT_VERIFICATION",
  "queueStatus": "PENDING_REVIEW",

  "riskAndCompleteness": { /* §2 */ },

  "extractedDocumentData": {
    "documentType": "GHANA_CARD",          // GHANA_CARD | PASSPORT | null
    "documentNumber": "•••• 7890",         // masked display value; raw number is never returned
    "documentNumberLast4": "7890",
    "fullName": "Ama Mensah",
    "dateOfBirth": "1995-04-12",
    "expiryDate": "2032-01-01",
    "dateOfExpiry": "2032-01-01",
    "sex": "F",
    "nationality": "Ghanaian",
    "issuer": "National Identification Authority",
    "issueDate": "2022-01-01",
    "address": "Accra, Ghana",
    "mrzProvided": true,                   // MRZ text is stored hashed only
    "ocrConfidence": 0.94,
    "uploadedAt": "2026-12-01T10:05:00.000Z",
    "selfieUploadedAt": "2026-12-01T10:00:00.000Z"
  },

  "biometricCheck": {
    "selfieUrl": "https://api.example.com/admin/profile-verifications/:id/media/selfie?token=…",
    "cardPortraitUrl": null,               // reserved for a provider-supplied cropped portrait
    "cardFrontUrl": "https://api.example.com/admin/profile-verifications/:id/media/front?token=…",
    "cardBackUrl": "https://api.example.com/admin/profile-verifications/:id/media/back?token=…",
    "matchScore": 0.91,
    "faceMatchScore": 0.91,
    "livenessStatus": "PASSED",
    "livenessScore": 0.96,
    "manualOverride": false,
    "manualOverrideBy": null,
    "manualOverrideAt": null,
    "manualOverrideNote": null,
    "faceStatus": "PENDING"
  },

  "profileBio": {
    "fullName": "Ama Mensah",
    "dateOfBirth": "1995-04-12",
    "sex": "FEMALE",
    "email": "ama@example.com",
    "phoneNumber": "+233501234567",
    "profileImageUrl": "https://api.example.com/admin/profile-verifications/:id/media/selfie?token=…"
  },

  "fieldDiffs": [
    { "field": "documentType",   "profileValue": null, "documentValue": "GHANA_CARD", "status": "DOCUMENT_ONLY" },
    { "field": "documentNumber", "profileValue": null, "documentValue": "•••• 7890",  "status": "DOCUMENT_ONLY" },
    { "field": "fullName",       "profileValue": "Ama Mensah", "documentValue": "Ama Mensah", "status": "MATCH" },
    { "field": "dateOfBirth",    "profileValue": "1995-04-12", "documentValue": "1995-04-12", "status": "MATCH" },
    { "field": "sex",            "profileValue": "FEMALE", "documentValue": "F", "status": "MATCH" },
    { "field": "expiryDate",     "profileValue": null, "documentValue": "2032-01-01", "status": "VALID" }
  ],

  "sections": {
    "bioData": {
      "status": "PENDING",                 // PENDING | APPROVED | REJECTED
      "rejectionCode": null,
      "rejectionReason": null,
      "approvedBy": null, "approvedAt": null,
      "rejectedBy": null, "rejectedAt": null
    },
    "face": { /* same shape; alias: facialMatch */ },
    "documents": { /* same shape; alias: document */ }
  },

  "documentInspector": {
    "verificationId": "verification-uuid",
    "selfieUrl": "…signed…",
    "selfieUploadedAt": "…",
    "cardFrontUrl": "…signed…",
    "cardBackUrl": "…signed…",
    "documentUrls": ["…signed…"],
    "documentUploadedAt": "…",
    "documentExpiryDate": "2032-01-01",
    "mediaExpiresAt": "2026-12-24T12:05:00.000Z"
  },

  "mediaExpiresAt": "2026-12-24T12:05:00.000Z",
  "batchApprovalEligible": true,
  "auditTrail": [ /* newest-first AdminActivityLog rows on detail endpoints */ ],

  // Backwards-compatible flattened aliases:
  "faceScanUrl": "…signed…",
  "documentUrls": ["…signed…"],
  "documentType": "GHANA_CARD",
  "documentNumberLast4": "7890",
  "documentExpiryDate": "2032-01-01",
  "ocrConfidence": 0.94,
  "faceMatchScore": 0.91,
  "livenessStatus": "PASSED",
  "bioData": { /* = sections.bioData */ },
  "faceVerification": { /* = sections.face */ },
  "facialMatch": { /* = sections.face */ },
  "documents": { /* = sections.documents */ },
  "user": { /* public user fields */ }
}
```

**Security invariant:** raw document numbers are never stored or returned.
`documentNumber` is a masked value and only `bio_document_number_last4` exists in
the database. MRZ text is hashed; only `mrzProvided` is returned. Previously
stored `bio_document_full_name`, `bio_document_date_of_birth`,
`bio_document_sex`, `bio_document_nationality`, `bio_document_issuer`,
`bio_document_issue_date`, `bio_document_expiry_date`, and
`bio_document_address` supply the extracted fields.

### Candidate-side signal submission

`POST /verification/bio_document_urls` (existing endpoint) now also accepts:

```json
{
  "bio_document_ocr_confidence": 94,
  "bio_document_face_match_score": 0.91,
  "bio_document_liveness_status": "PASSED",
  "bio_document_liveness_score": 96
}
```

Scores may arrive as `0..1` or `0..100`; they are normalized to `0..1` and
persisted on `ProfileVerification` as `ocrConfidence`, `faceMatchScore`,
`livenessStatus`, `livenessScore`.

`POST /verification/bio_profile_url` optionally accepts
`face_match_score`, `liveness_score`, and `liveness_status`.

---

## 4. Decisions & rejection reason codes

### Unified decision endpoint

`PATCH` or `POST /admin/profile-verifications/:id/decision`
(requires `dating.approve`)

```json
{
  "section": "BIO_DATA | FACE | DOCUMENT | ALL",
  "action": "APPROVE | REJECT | REQUEST_REUPLOAD",
  "reasonCode": "EXPIRED_CARD",
  "note": "Card expired in 2020",
  "manualOverride": false
}
```

- `APPROVE`/`APPROVED`, `REJECT`/`REJECTED`, and
  `REQUEST_REUPLOAD`/`NEEDS_REUPLOAD` are accepted; responses always use the
  canonical stored status (`APPROVED` or `REJECTED`).
- `REQUEST_REUPLOAD` stores the section as `REJECTED` with the given reason
  code; the derived queue status becomes `NEEDS_REUPLOAD` when the code is a
  re-upload code.
- `note` is optional free text (also accepted as `overrideNote` for face
  overrides).
- `manualOverride: true` records `faceMatchManualOverride`, `faceMatchOverrideBy`,
  `faceMatchOverrideAt`, and `faceMatchOverrideNote` and writes a
  `FACE_MANUAL_OVERRIDE` audit action.
- `section: "ALL"` with `APPROVE` is Batch Approve All: allowed only when
  `riskAndCompleteness.missing` is empty and blocking checks pass (a non-missing
  blocker such as `DOCUMENT_EXPIRED` or `LIVENESS_FAILED` requires explicit
  `manualOverride: true`). Returns `409 VERIFICATION_INCOMPLETE` or
  `409 VERIFICATION_CHECKS_FAILED` with details otherwise.
- Legacy section endpoints remain available and enforce the same rejection-code
  rule:

| Method | Path | Body |
|---|---|---|
| `PATCH` | `/admin/profile-verifications/:id/bio-data` | `{ action, reasonCode, note? }` |
| `PATCH` | `/admin/profile-verifications/:id/face` | `{ action, reasonCode, note?, manualOverride? }` |
| `PATCH` | `/admin/profile-verifications/:id/documents` | `{ action, reasonCode, note? }` |
| `POST` | `/admin/profile-verifications/:id/verify` | `{ note?, manualOverride? }` — Batch Approve All |
| `POST` | `/admin/profile-verifications/:id/batch-approve` | alias of `/verify` |
| `POST` | `/admin/profile-verifications/:id/approve-all` | alias of `/verify` |

For backwards compatibility `reason` is accepted as a reason-code alias when it
contains a known code or alias. Free text belongs in `note`.

### Rejection reason codes

| Code | Applies to | Queue state | Meaning / UI copy |
|---|---|---|---|
| `BLURRY_ID` | Document, Face | Needs Re-upload | Document image is blurry/unreadable. |
| `NAME_MISMATCH` | Bio Data | Rejected | Extracted name does not match profile legal name. |
| `DOB_MISMATCH` | Bio Data | Rejected | Extracted date of birth does not match profile. |
| `SEX_MISMATCH` | Bio Data | Rejected | Extracted sex does not match profile. |
| `EXPIRED_CARD` | Document | Needs Re-upload | ID card/passport has expired. |
| `SELFIE_MISMATCH` | Face | Rejected | Selfie does not match card portrait. |
| `FACE_NOT_DETECTED` | Face | Rejected | No usable face found in selfie/card portrait. |
| `DOCUMENT_INCOMPLETE` | Document | Needs Re-upload | Required document side or detail is missing. |
| `DUPLICATE_DOCUMENT` | Document | Needs Re-upload | Document number is already linked to another account. |
| `OTHER` | Any | Rejected | Other reason; `note` is required by the UI. |

Accepted client aliases (normalized server-side to canonical codes):
`BLURRY_DOCUMENT`/`POOR_IMAGE_QUALITY` → `BLURRY_ID`,
`EXPIRED_ID`/`CARD_EXPIRED` → `EXPIRED_CARD`,
`FACE_MISMATCH`/`SELFIE_DOES_NOT_MATCH` → `SELFIE_MISMATCH`,
`MISSING_DOCUMENT`/`INCOMPLETE_DOCUMENT` → `DOCUMENT_INCOMPLETE`.

Validation errors (HTTP 400):

```jsonc
// Missing code on rejection / re-upload request
{ "success": false, "error": { "code": "REJECTION_REASON_CODE_REQUIRED", "message": "A structured rejection reason code is required" },
  "details": { "allowedReasonCodes": ["BLURRY_ID", "NAME_MISMATCH", "..."] } }

// Unknown / malformed code
{ "success": false, "error": { "code": "INVALID_REJECTION_REASON_CODE", "message": "Unknown rejection reason code" },
  "details": { "allowedReasonCodes": ["BLURRY_ID", "NAME_MISMATCH", "..."] } }
```

The rejection is never saved when validation fails.

### Status synchronization

Every section decision atomically updates:

- Section status (`bioDataStatus`, `faceStatus`, `documentStatus`) plus its
  `*ApprovedBy/At/Reason` and `*RejectedBy/At/Reason/Code` mirror fields.
- Legacy completion flags (`bio_profile_verification`, `document_verification`).
- `isVerified` (true only when all three verification steps are verified).
- `validationStep` (inferred next actionable step; `DOCUMENT_VERIFICATION` when
  fully verified).
- `DatingApplication` approval when a decision completes verification (full or
  final section approval).

Batch rejections mark all three sections rejected with the same code and note.

---

## 5. Audit trail

Every decision writes an `AdminActivityLog` row:

| Field | Value |
|---|---|
| `actorId` | Reviewer admin id |
| `entityType` | `PROFILE_VERIFICATION` |
| `entityId` | Target user id (fallback: user profile id) |
| `action` | `BIO_DATA_APPROVED`, `BIO_DATA_REJECTED`, `FACE_APPROVED`, `FACE_REJECTED`, `FACE_MANUAL_OVERRIDE`, `DOCUMENT_APPROVED`, `DOCUMENT_REJECTED`, `ALL_APPROVED`, `ALL_REJECTED` (and `*_NEEDS_REUPLOAD` for explicit re-upload requests) |
| `note` | Optional reviewer note, or the reason code when no note was supplied |
| `metadata.reviewerId` | Reviewer admin id |
| `metadata.timestamp` | ISO-8601 decision timestamp |
| `metadata.previousStatus` / `metadata.newStatus` | Previous/new section status, or derived queue status for `ALL` |
| `metadata.previousSections` | Section statuses before an `ALL` decision |
| `metadata.reasonCode` / `metadata.reason` / `metadata.note` | Structured code + optional note |
| `metadata.manualOverride` | Whether a manual override was used |
| `metadata.isVerified` / `metadata.validationStep` | Resulting synchronized profile state |

Detail endpoints return the newest 50 audit rows in `auditTrail` with the acting
admin (`actor.id`, `actor.fullName`, `actor.email`). Existing `bioDataApprovedBy`,
`faceApprovedBy`, and `documentApprovedBy` columns mirror the same reviewer id.

---

## 6. Protected media access

Raw Cloudinary/S3/GCS URLs are never returned by verification endpoints.

- Queue rows, packets, and user detail return short-lived signed URLs:
  `GET /admin/profile-verifications/:id/media/:side?token=<jwt>`
  where `side` is `selfie`, `front`, or `back`.
- Token lifetime defaults to 300 seconds
  (`VERIFICATION_MEDIA_URL_TTL_SECONDS`, clamped to ≤ 3600). The response
  includes `mediaExpiresAt` / `documentInspector.mediaExpiresAt`.
- Tokens are signed with `VERIFICATION_MEDIA_SECRET` (falls back to
  `JWT_ACCESS_SECRET`) and bound to `verificationId`, `side`, and `actorId`.
- The media route verifies the token, checks scope, resolves the stored source
  URL server-side, allows only approved hosts (Cloudinary, AWS/GCS/R2, plus
  optional `VERIFICATION_MEDIA_ALLOWED_HOSTS`), follows redirects only to
  allowed hosts, and streams with `Cache-Control: private, no-store`.
- Missing/expired/tampered token → `401 MEDIA_TOKEN_INVALID`.
  Mismatched document/side → `403 MEDIA_TOKEN_SCOPE_MISMATCH`.
- Profile bio URLs in `GET /admin/users/:userId` are replaced with the same
  signed URLs; `verificationPacket` is included when a `ProfileVerification`
  row exists.

---

## 7. Reviewer permissions

Existing RBAC scopes are reused:

| Capability | Scope | SUPER_ADMIN | OPERATIONS | FINANCE | SUPPORT |
|---|---|---|---|---|---|
| View verification queue, summary, packet, user detail packet | `dating.view` (queue/packet) / `users.view` (user detail) | ✅ | ✅ | ❌ (`users.view` only) | ✅ (`dating.view` only) |
| Approve / reject / request re-upload / batch approve | `dating.approve` | ✅ | ✅ | ❌ | ❌ |
| View signed verification media | Possession of a valid short-lived token minted by a view-authorized endpoint | ✅ | ✅ | ❌ | ✅ (read-only) |
| Identity pipeline decisions (`/admin/verifications/*`) | `identity.review` | ✅ | ✅ | ❌ | ❌ |
| Identity appeals | `identity.appeal` | ✅ | ✅ | ❌ | ❌ |

UI rules:

- Hide all decision controls for users without `dating.approve`
  (SUPPORT sees read-only packets; FINANCE does not see the verification queue).
- Always require a reason-code selection before enabling **Reject** or
  **Request re-upload**; show the optional note textarea below it.
- Only show **Batch Approve All** when `batchApprovalEligible` is true; if the
  server returns `409 VERIFICATION_CHECKS_FAILED`, show `blockingChecks` and
  offer an explicit manual-override confirmation when permitted.
- Disable save while a mutation is in flight; refetch the packet and queue
  counts after success.
- Refresh expired media URLs by refetching the packet before the
  `mediaExpiresAt` timestamp passes.
