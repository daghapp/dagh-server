# Dating: Contact Discovery & Proximity Alerts — Frontend Integration Guide

This guide covers the backend additions that let dating users:

1. **See familiar people** — contacts already on Diaspora Sync, surfaced in discovery.
2. **Get a "someone nearby" alert** — a non-identifying push when another dating
   user is physically close.

Both features live under `/dating` and require the normal authenticated
`Authorization: Bearer <token>` header.

> **Contact matching now covers the whole platform** (not only dating users) and
> supports local/E.164 phone variants plus optional emails. See
> [`contact-discovery-and-start-region.md`](./contact-discovery-and-start-region.md)
> for the full change notes and invite-link flow.

> **Privacy model**
>
> - Contact access is opt-in. The app must obtain OS-level contact permission
>   first and send `consent: true` on the first sync.
> - The client may send raw phone numbers or pre-computed SHA-256 hashes. The
>   server hashes raw values in memory; **only phone hashes and the resulting
>   public profile matches are stored**. Raw contact data is never returned.
> - Proximity alerts never reveal who is nearby, only that someone is within
>   range. The payload contains a distance rounded to whole kilometres.
> - Users can revoke contact access at any time. Revoking deletes all matches
>   derived from their contact book.

---

## 1. Contact discovery

### 1.1 Check current status

`GET /dating/contacts/status`

Use this on the Dating tab or Settings screen to decide whether to show
"Sync contacts", "Manage contacts", or nothing.

```json
{
  "success": true,
  "data": {
    "granted": true,
    "grantedAt": "2026-11-18T09:00:00.000Z",
    "lastSyncedAt": "2026-11-18T09:05:00.000Z",
    "contactCount": 143,
    "matchedCount": 2
  }
}
```

`granted: false` means the user has never granted permission or has revoked it.

### 1.2 Sync contacts

`POST /dating/contacts/sync`

Call this after the OS permission prompt is accepted. The endpoint is
idempotent — re-syncing replaces the previous match set.

**Request**

```json
{
  "consent": true,
  "contacts": [
    "+233201234567",
    { "name": "Ama", "phone": "0244000000" },
    { "name": "Kwame", "email": "kwame@example.com" }
  ]
}
```

Alternative keys accepted for convenience: `phoneNumbers`, `phones`, `hashes`.
If your app hashes locally, send the SHA-256 hex strings under `hashes` (or as
plain strings). Contacts may also carry an `email`; this matches social/Apple/
Google sign-ups that have no phone hash.

**Response**

```json
{
  "success": true,
  "data": {
    "matchedCount": 2,
    "totalContacts": 143,
    "matches": [
      {
        "userId": "6f1c…",
        "fullName": "Ama Mensah",
        "headline": "Coffee and road trips",
        "photos": ["https://res.cloudinary.com/…"],
        "profileImageUrl": "https://res.cloudinary.com/…"
      }
    ],
    "banner": "2 people in your contact list (including Ama) are on Diaspora Sync. Tap to connect."
  },
  "message": "Contacts synced for dating discovery"
}
```

**Errors**

| Status | Meaning                                                 |
| ------ | ------------------------------------------------------- |
| `400`  | No contacts supplied                                    |
| `403`  | `consent` was not `true` and no previous consent exists |
| `500`  | Unexpected server error                                 |

> The **sync** response applies the **opposite-gender dating rule** (male viewers
> see female contacts and female viewers see male contacts), but still reports
> `contactsOnAppCount`, `filteredByGenderCount`, `emptyStateCode`, and a
> display-ready `banner` so a gender-filtered result is never mistaken for
> "no contacts on Diaspora Sync".
>
> The **matches list** applies the opposite-gender rule by default. Pass
> `scope=people`, `scope=contacts`, `scope=all`, or `allGenders=true` for the
> full contact book (including same-gender contacts and contacts whose gender is
> unset). General `/contacts/*` is also unfiltered. Dating-specific fields
> (`headline`, `photos`) are `null`/empty when the matched user has no dating
> profile; check `hasDatingProfile`. Blocked contacts are excluded. Responses
> also include `unmatchedCount` and a best-effort `invite` object (may be
> `null`) so unmatched contacts can be invited to join.

### 1.3 List contact matches

`GET /dating/contacts/matches`

Returns the persisted matches (same `DatingContactMatch` shape as above) plus
`matchedCount`, `contactsOnAppCount`, `filteredByGenderCount`, `emptyStateCode`,
`totalContacts`, `unmatchedCount`, a display-ready `banner`, and `invite`.
By default only opposite-gender matches are returned (the “From your contacts”
dating list). Add `scope=people` (or `allGenders=true`) for the full contact
book / “People You May Know” list.

#### Rendering the "From Your Contacts" empty state

For copy-paste React Native code and a QA checklist, see
[`frontend-from-your-contacts.md`](./frontend-from-your-contacts.md).

**Never infer "none of your contacts are on Diaspora Sync" from
`matchedCount === 0` alone.** Use `emptyStateCode` (or `contactsOnAppCount`)
from `/dating/contacts/sync` or `/dating/contacts/matches`:

| `emptyStateCode`                  | Meaning                                                                                          | What to render                                                                                                                                                                                                         |
| --------------------------------- | ------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `CONTACTS_FOUND`                  | At least one dating-eligible contact is in `matches`                                             | Show the horizontal "From your contacts" row and `banner`                                                                                                                                                              |
| `ALL_CONTACTS_FILTERED_BY_GENDER` | `contactsOnAppCount > 0` but all of them are same-gender or unset, so the dating rule hides them | Show `banner` (e.g. "7 of your contacts are on Diaspora Sync but none match your dating preferences. Switch to People to see them.") plus a **See in People** button wired to `scope=people` / `/contacts/suggestions` |
| `NO_CONTACTS_ON_APP`              | `contactsOnAppCount === 0`                                                                       | Show "No contacts found on Diaspora Sync yet. Invite them to join." with the `invite` link                                                                                                                             |

`filteredByGenderCount` is the exact number of on-app contacts hidden by the
dating gender rule (`contactsOnAppCount - matchedCount`). Same-gender contacts
must not be rendered as tappable dating profiles: `GET /dating/profile/:userId`
still returns `403 DATING_GENDER_MISMATCH` for them, and chat remains gated on
a mutual dating match. They are viewable only in the People / general contacts
surface.

```json
{
  "success": true,
  "data": {
    "matchedCount": 1,
    "banner": "1 person in your contact list is on Diaspora Sync. Tap to connect.",
    "matches": [
      {
        "userId": "6f1c…",
        "fullName": "Ama Mensah",
        "headline": "Coffee and road trips",
        "photos": [],
        "profileImageUrl": null
      }
    ]
  }
}
```

Use this for a **"From your contacts"** horizontal row or a dedicated screen.

Opening a contact with `GET /dating/profile/:userId` still enforces the dating
opposite-gender rule: a same-gender contact's dating profile returns `403`, even
when the target is in your synced contacts. Contacts without a dating profile
return a basic fallback card built from their account data, flagged with
`hasDatingProfile: false`,
`isContactFallback: true`, `notOnDatingPlatform: true`, and
`profileStatus: "NOT_ON_DATING_PLATFORM"`, plus a message stating that the
contact is not on the dating platform yet. Opening a contact profile does not
grant chat access: sending a message or voice note still requires a mutual
dating match.

### 1.4 Revoke access

`DELETE /dating/contacts`

Clears the consent record, every match derived from the contact book, and the
stored lookup hashes so a later revoke cannot silently rediscover them.

```json
{ "success": true, "data": { "granted": false }, "message": "Contact access revoked" }
```

Show this as **"Remove imported contacts"** in Settings.

---

## 2. Contact matches in discovery

`GET /dating/recommendations` now includes two extra fields per candidate:

| Field            | Type      | Meaning                                      |
| ---------------- | --------- | -------------------------------------------- |
| `isContactMatch` | `boolean` | Candidate is in the caller's synced contacts |
| `familiar`       | `boolean` | Same value, provided for direct UI use       |

Contact matches are also **ranked higher** (a familiarity bonus is applied after
the normal interest/age/completeness score).

`reasons` may contain `"In your contacts"`, which you can render as a badge.

### "Only my contacts" view

Pass `contactsOnly=true`:

```
GET /dating/recommendations?contactsOnly=true&limit=20&offset=0
```

Returns only candidates who are in the caller's synced contacts. Combine with the
normal pagination fields. If the user has not synced contacts, the result is an
empty array — prompt them to sync first.

The endpoint remains KYC-gated and still applies the legal opposite-gender
filter, blocks, passes, and hidden-profile rules. Same-gender contacts are
excluded even when `?contactsOnly=true` is used.

---

## 3. Proximity alerts

### 3.1 How it works

- The user's dating location is stored on `DiscoveryPreference`.
- A background job runs every 30 minutes and compares recently refreshed
  locations.
- If two eligible dating users are within range, each receives at most **one
  non-identifying push per 24 hours**.
- Range is the smaller of **10 km** and each user's `maxDistanceKm`.
- Blocked users, users who are not opposite gender on both sides, and users
  without a recent location are skipped.
- Locations older than **12 hours** are ignored, so the app should refresh the
  location while the Dating tab is in use (for example, on open and after
  significant movement).

### 3.2 Location heartbeat

`PUT /dating/location`

Use this instead of `PUT /dating/preferences` when you only need to update the
position. It requires an existing dating profile.

```json
{
  "locationLat": 5.6037,
  "locationLng": -0.187,
  "locationName": "Accra"
}
```

`latitude` / `longitude` are accepted as aliases. The response is the updated
discovery preference, including `locationUpdatedAt`.

> `PUT /dating/preferences` also refreshes `locationUpdatedAt` whenever it
> receives both coordinates, so either endpoint works.

### 3.3 Push payload

Proximity pushes arrive through the normal device notification channel with:

```json
{
  "type": "DATING_NEARBY",
  "distanceKm": "4",
  "route": "/dating/discovery"
}
```

| Key          | Meaning                                                                |
| ------------ | ---------------------------------------------------------------------- |
| `type`       | Always `DATING_NEARBY`                                                 |
| `distanceKm` | Rounded distance in kilometres (string, as required by push providers) |
| `route`      | Suggested in-app route to open                                         |

Suggested copy:

- Title: **Someone is nearby**
- Body: **A dating member is within 4 km of you. Open Discovery to see who's around.**

Do **not** try to identify the nearby user from the payload — the backend
intentionally does not include it. Opening Discovery fetches the normal,
consent-aware recommendations.

### 3.4 Eligibility summary

| Rule               | Value                                                   |
| ------------------ | ------------------------------------------------------- |
| Alert radius       | `min(10 km, user's maxDistanceKm)`                      |
| Per-user frequency | 1 alert / 24 hours                                      |
| Location freshness | 12 hours                                                |
| Gender             | Opposite gender only on both sides (legal compliance)   |
| Blocks             | Always excluded                                         |
| Dating profile     | Required                                                |
| Push provider      | Expo push token registered via `POST /devices/register` |

---

## 4. Client implementation checklist

- [ ] Request OS contact permission before calling `/dating/contacts/sync`.
- [ ] Send `consent: true` on the first sync.
- [ ] Re-sync when the user taps "Refresh contacts" (manual is enough; avoid
      syncing on every app launch).
- [ ] Show a "From your contacts" row using `/dating/contacts/matches` (returns
      every matched contact by default; pass `?scope=dating` for opposite-gender
      only).
- [ ] For a People You May Know screen, `/contacts/suggestions` or
      `/dating/contacts/matches` both return the full contact book.
- [ ] Render `familiar` / `isContactMatch` badges from recommendations.
- [ ] Add a "Remove imported contacts" action calling `DELETE /dating/contacts`.
- [ ] Refresh `/dating/location` while the Dating tab is active.
- [ ] Register an Expo push token with `/devices/register`.
- [ ] Handle `type: "DATING_NEARBY"` in the push handler and route to Discovery.
- [ ] Respect the existing KYC gate and date-of-birth/age rules.

---

## 5. API summary

| Method   | Endpoint                                    | Purpose                                      |
| -------- | ------------------------------------------- | -------------------------------------------- |
| `GET`    | `/dating/contacts/status`                   | Consent + last sync/match counts             |
| `POST`   | `/dating/contacts/sync`                     | Upload contacts and persist matches          |
| `GET`    | `/dating/contacts/matches`                  | List familiar users (all genders by default) |
| `GET`    | `/dating/contacts/matches?scope=dating`     | Opposite-gender dating list                  |
| `DELETE` | `/dating/contacts`                          | Revoke consent, matches, and lookup hashes   |
| `PUT`    | `/dating/location`                          | Refresh dating location for proximity alerts |
| `GET`    | `/dating/recommendations?contactsOnly=true` | Only familiar candidates                     |

OpenAPI/Swagger: these paths and schemas are included in `/api-docs`
(`DatingContactMatch`, `DatingContactSyncResult`, `DatingContactStatus`).

## 6. Backend files

| File                                               | Responsibility                                                      |
| -------------------------------------------------- | ------------------------------------------------------------------- |
| `src/modules/dating/dating-contacts.controller.ts` | Contact sync/list/status/revoke handlers                            |
| `src/services/dating-contacts.service.ts`          | Hashing, matching, persistence, consent                             |
| `src/services/dating-proximity.service.ts`         | Nearby scan, cooldown, Expo push                                    |
| `src/jobs/dating-proximity.ts`                     | 30-minute proximity worker                                          |
| `src/services/matching.service.ts`                 | Contact boost + `contactsOnly` filter                               |
| `prisma/schema.prisma`                             | `ContactSyncConsent`, `ContactMatch`, `DatingProximityNotification` |
