# Verification Card Vault

Reusable identification cards, immutable gender confirmation and the manual
review audit trail. This document covers the backend contract added in
`20261220090000_verification_card_vault`.

> App-side integration (screen states, membership CTA, gender-lock UX) is
> summarized in [`frontend-module3-guide.md`](./frontend-module3-guide.md).
> For how this vault relates to the other verification mechanisms, see
> [`verification-inventory.md`](./verification-inventory.md).

## Concepts

| Table | Purpose |
| --- | --- |
| `verification_cards` | Canonical ID document. One row per real document, with a unique `card_code` (`CRD-000124`) and an indexed `doc_fingerprint`. |
| `user_card_links` | Where a card is used: `(user_id, card_id, context)` with `context` in `dating`, `profile`, `membership`. |
| `verification_reviews` | Append-only manual review audit: reviewer admin, decision, reason code, notes, timestamp. |
| `media_assets` | Storage keys for clickable gallery media (`TOUR`, `USER`, `DATING`), ordered by `sort_order`. |

No document number is stored in the clear. Cards keep `doc_number_hash`
(SHA-256 of the normalized number) and `doc_number_last4`. Extracted card
metadata (`full_name`, `date_of_birth`, `sex`, `nationality`, `issue_date`,
`address`) is stored for manual review; `mrz_hash` is stored instead of the MRZ
text because an MRZ repeats the document number.

## Fingerprint and duplicates

`doc_fingerprint` is SHA-256 over:

```
canonical(issuer) | canonical(country) | canonical(doc type) |
normalized(document number) | expiry (YYYY-MM-DD)
```

`canonical` trims, collapses whitespace and upper-cases. The document number
keeps only letters and digits.

- Same user, same fingerprint → the existing card is reused and linked.
- Different user, same fingerprint → a **new** card is created with status
  `FLAGGED_DUPLICATE`. Accounts are never merged automatically.

## Gender lock

A card locks its gender when the user confirms it (`confirmGender: true` on
submission, or the confirm endpoint). At that point `gender`,
`gender_confirmed_at` and `is_gender_locked = true` are written, and
`users.gender` is synced as a read-only mirror.

Enforcement is layered:

- **API:** `PATCH /profile` and the dating profile create/update paths call
  `assertGenderMutable` and return `409 GENDER_LOCKED` on a conflicting value.
- **Database:** triggers reject a gender change on a locked card and on
  `users.gender` while a locked card is linked. A compliance session can opt out
  with `SET app.allow_gender_override = 'on';` inside its transaction.

Writing the same value is allowed, which is how the mirror is synced.

## User endpoints

Mounted at `/verification/cards`, Bearer auth.

| Method | Path | Body | Notes |
| --- | --- | --- | --- |
| `POST` | `/` | `docType`, `docNumber`, `storageKeyFront`, optional `issuer`, `country`, `expiryDate`, `storageKeyBack`, `selfieStorageKey`, `fullName`, `dateOfBirth`, `sex`, `nationality`, `issueDate`, `mrz`, `address`, `gender`, `confirmGender`, `context` | Submits/reuses a card. Extracted details are stored for review; `mrz` is hashed only. Gender locks only when `confirmGender` is true and the card is not a flagged duplicate. |
| `GET` | `/me` | — | The caller's linked cards and contexts. |
| `POST` | `/:cardId/link` | `context` | Reuses a card the caller already owns in another module. |
| `POST` | `/:cardId/gender/confirm` | `gender` | Confirms and locks. Idempotent for the same value; `409` for a different one. |
| `GET` | `/membership` | — | `{ canPublish, identityStatus, card, reason, source? }` — the same decision `requireVerified` makes. |

## Membership gate

Publishing and transaction routes use `requireVerified`, backed by the shared
member-verification predicate (`getMemberVerification()`). It accepts a fully
verified profile KYC (`ProfileVerification`, derived `isFullyVerified()`), an
`APPROVED` legacy identity verification, or an `APPROVED`, unexpired vault
card. A `REVOKED` or `FLAGGED_DUPLICATE` card overrides other verification
sources. The failure body carries the reason so the app can choose the next
screen:

```json
{
  "code": "VERIFICATION_REQUIRED",
  "message": "Identity verification required",
  "action": "post",
  "status": "PENDING_REVIEW",
  "reason": "CARD_PENDING",
  "card": { "cardCode": "CRD-000124", "status": "PENDING_REVIEW", "...": "..." }
}
```

`reason` is one of `NO_IDENTITY`, `NOT_APPROVED`, `CARD_PENDING`,
`CARD_EXPIRED`, `CARD_REVOKED` or `VERIFIED`. Reads stay open; only writes and
transactions are gated.

## Admin endpoints

Mounted at `/admin/verification-cards`, Bearer admin auth.

| Method | Path | Permission | Notes |
| --- | --- | --- | --- |
| `GET` | `/` | `identity.view` | Filters `status` (or `ALL`), `q` (card code, user email/name), `page`, `limit` (≤100). Never returns storage keys. |
| `GET` | `/:cardId` | `identity.view` | Detail with linked users and review history. Storage keys require `identity.view_biometric`. |
| `POST` | `/:cardId/decide` | `identity.review` | `decision`: `APPROVE`, `REJECT` or `REQUEST_RESUBMISSION`; optional `reasonCode`, `notes`. Writes the immutable review row. |

A `FLAGGED_DUPLICATE` card can be approved only by an admin, which is the
explicit resolution of the collision. Expired documents cannot be approved.
Locked gender is never editable through review: a mismatch is handled with
`REJECT`/`REQUEST_RESUBMISSION` and a reason such as `GENDER_ID_MISMATCH`.

## Storage

The vault stores **storage keys**, not public URLs. The admin detail endpoint
returns them only to reviewers with biometric permission; signed URL minting and
the lightbox are a separate frontend/storage integration.
