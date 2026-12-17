# Contact Discovery & Tour Start Region — Change Notes

Reference for the two product fixes delivered together:

1. **"People You May Know" / contact sync** now finds contacts across the whole
   platform (not just dating), survives restarts, handles different phone-number
   formats, and exposes an invite link for people who are not on the app yet.
2. **Tour start region** is no longer silently forced to Central when the client
   omits `startRegion`; the server infers it from the selected tour sites.

All contact endpoints are mounted under **`/contacts`** and **`/dating/contacts`**
on the API origin. The tour request endpoint is **`POST /itinerary/request`**.

---

## 1. Tour start region

### 1.1 Problem

`startRegion` was declared as `.optional().default("Central")` in both request
validators. If the mobile client did not send a hub (or the user never chose
one), the server treated Central as an explicit choice. A user who selected
only Ashanti/Volta/Accra sites therefore received a confirmation email saying
**“Start region: Central”**, and Day 1 was anchored in Central.

### 1.2 New behaviour

- `startRegion` is still optional, but **no longer defaults to Central** in the
  validator.
- If `startRegion` is supplied, it is honoured as-is (an explicit gateway choice
  is valid even when no selected site is in that region).
- If `startRegion` is omitted, the hub is inferred from the selected sites:
  - the most frequently selected region wins;
  - ties are broken by the regional centroid nearest the selection's overall
    centroid;
  - alphabetical order breaks any remaining tie;
  - Central is used only when the selection is empty.
- The resolved hub is used for planning, persisted on `TourRequest.startRegion`,
  and rendered in the confirmation email.
- Lazy itinerary generation also infers the hub from the sites when a stored
  `startRegion` is `null` (legacy rows).

### 1.3 API

`POST /itinerary/request` — unchanged response shape.

```json
{
  "tourSiteIds": ["<uuid>", "<uuid>"],
  "tourType": "SINGLE",
  "durationDays": 4,
  "startRegion": "Ashanti"
}
```

`startRegion` is optional. Omit it to let the server infer the hub:

```json
{
  "tourSiteIds": ["<uuid>", "<uuid>"],
  "tourType": "SINGLE",
  "durationDays": 4
}
```

Valid values are the Ghana regions in `GHANA_REGIONS`
(`Greater Accra`, `Central`, `Western`, `Western North`, `Volta`, `Oti`,
`Eastern`, `Ashanti`, `Bono`, `Bono East`, `Ahafo`, `Savannah`, `Northern`,
`North East`, `Upper East`, `Upper West`).

### 1.4 Client notes

- **Do not send `startRegion: "Central"` as a client-side default.** The server
  cannot distinguish that from a genuine user choice and will keep Central.
- Omit the field when the user has not chosen a hub.
- Existing tour requests created before this change already store `"Central"`,
  so their lazily generated itineraries still anchor Central. Re-inferring those
  would require a deliberate backfill or a “hub was explicit” flag; this change
  does not mutate historical rows.
- An explicit hub that is not among the selected sites is still allowed (for
  example, flying into Accra and staying in Cape Coast first). The engine treats
  it as the arrival/orientation hub.

### 1.5 Files

| File                                                                   | Change                                                                          |
| ---------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| `src/helpers/itinerary-routing.ts`                                     | Added `deriveStartRegion()`                                                     |
| `src/validator/itinerary-validator.ts`                                 | `startRegion` optional, no Central default                                      |
| `src/validator/itinerary-request-validator.ts`                         | Same                                                                            |
| `src/modules/itinerary/itinerary.service.ts`                           | Resolve hub before planning, persist and email it; infer for legacy `null` rows |
| `src/validator/itinerary-swagger.ts`, `src/routes/itinerary.routes.ts` | Swagger/docs updated                                                            |
| `tests/itinerary-loop-routing.test.ts`                                 | Added `deriveStartRegion` tests                                                 |

---

## 2. Contact discovery / “People You May Know”

### 2.1 Problems fixed

| Problem                                                    | Cause                                                                                                                                       | Fix                                                                                    |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| Contacts already on the app were not found after sync      | Phone hashes were based on raw digits only: a device contact `0244000000` hashed differently from a registered E.164 number `+233244000000` | Lookups now try every plausible digit form (local, missing leading zero, country-code) |
| Matches disappeared after a restart or on another instance | `GET /contacts/matches` read an in-memory map only                                                                                          | Matches persist in `ContactMatch` and are read from the database                       |
| Only dating users were discoverable                        | Dating matching filtered `datingProfile: { isNot: null }`                                                                                   | Matching now covers **every active account**; dating fields are optional               |
| Google/Apple/Facebook sign-ups could never match           | Those accounts may have no phone number/hash                                                                                                | Contacts may optionally include an `email`; it is matched transiently                  |
| No way to invite people who are not on the app             | No invite surface in contact APIs                                                                                                           | New invite link endpoint + `invite` object in sync/matches responses                   |

### 2.2 Matching rules

- **Accounts covered:** all `accountStatus = "ACTIVE"` users except the caller.
- **Blocked pairs:** excluded in both directions.
- **Phone formats:** for each contact phone the server hashes the raw digits plus
  local/country-code variants, and also compares national-number suffixes against
  stored E.164 numbers. Example: `0244000000`, `244000000`, and
  `+233244000000` all resolve to the same account, even in other countries.
- **Country codes:** `DEFAULT_PHONE_COUNTRY_CODES` (or singular
  `DEFAULT_PHONE_COUNTRY_CODE`, default `233`) controls how local numbers are
  expanded. Use a comma-separated list for multi-market deployments.
- **Emails:** if a contact includes `email`, it is compared case-insensitively
  against account emails. Raw emails are not persisted.
- **Precomputed hashes:** if the client sends `hashes`, the server matches them
  against a `phone_hash_variants` table populated at registration/verification.
  Every plausible phone form (local, E.164, national, international prefix) is
  stored, so a client-side hash of any form still matches. Raw phone numbers
  remain the preferred input where possible.
- **Privacy:** raw phone numbers and emails are never written to the database.
  SHA-256 lookup hashes are stored with the consent record; emails are only
  compared transiently and are not stored.

### 2.3 Persistence & consent

- A successful sync upserts `ContactSyncConsent` (`granted = true`,
  `lastSyncedAt`, `contactCount`, `lookupHashes`) and reconciles `ContactMatch`
  rows. Persistence failures still fail the sync instead of silently returning
  matches that cannot be read later. If the `lookupHashes` column has not been
  deployed yet, sync falls back to writing consent without it rather than
  returning “could not sync contact”; the next sync after migration stores the
  hashes. Deployed databases must run `npx prisma migrate deploy` (including
  `20261124120000_contact_lookup_hashes`) for durable matches and refresh.
- `GET /contacts/matches` refreshes matches from stored `lookupHashes`, so users
  who join after the original sync appear without another client sync.
- `GET /contacts/matches` returns persisted matches whenever rows exist; a
  consent row is not required for the read. Existing users who synced before
  persistence was added should re-sync once to populate their matches.
- `DELETE /contacts/matches` removes derived matches, revokes consent, and
  clears stored lookup hashes.
- `DELETE /dating/contacts` does the same (shared consent/matches).

### 2.4 Endpoints

#### General contact book

| Method | Endpoint                | What it does                                                                        |
| ------ | ----------------------- | ----------------------------------------------------------------------------------- |
| POST   | `/contacts/sync`        | Match contacts against all active accounts, persist matches, return counts + invite |
| POST   | `/contacts/match`       | Alias of `/contacts/sync`                                                           |
| GET    | `/contacts/matches`     | Persisted matches + banner + invite                                                 |
| GET    | `/contacts/suggestions` | Alias of `/contacts/matches` (“People You May Know”)                                |
| GET    | `/contacts/invite-link` | Shareable app invite link                                                           |
| GET    | `/contacts/invite`      | Alias of `/contacts/invite-link`                                                    |
| DELETE | `/contacts/matches`     | Clear matches and revoke consent                                                    |

Request body accepts any of `contacts`, `phoneNumbers`, `phones`, or `hashes`.
Each contact may be a string or an object:

```json
{
  "contacts": [
    "+233201234567",
    { "name": "Ama", "phone": "0244000000" },
    { "name": "Kwame", "email": "kwame@example.com" }
  ]
}
```

`POST /contacts/sync` response:

```json
{
  "success": true,
  "message": "Contacts synced",
  "data": {
    "matchedCount": 2,
    "contactsOnAppCount": 2,
    "appUserCount": 2,
    "matchedContactsCount": 2,
    "unmatchedCount": 141,
    "totalContacts": 143,
    "matches": [
      {
        "userId": "6f1c…",
        "name": "Ama Mensah",
        "phoneNumber": "+233244000000",
        "profileImageUrl": "https://…",
        "headline": null,
        "hasDatingProfile": false
      }
    ],
    "banner": "2 people in your contact list (including Ama Mensah) are already on Diaspora Sync!",
    "invite": {
      "inviterName": "Kojo",
      "shareUrl": "https://play.google.com/store/apps/details?id=com.simplymark.diasporansync&referrer=token%3D<jwt>",
      "title": "Kojo wants to connect with you on Diaspora Sync",
      "imageUrl": "https://…",
      "token": "<jwt>",
      "deepLink": "diasporansync://share/app/<userId>?token=<jwt>",
      "deferredDeepLink": "diasporansync://deferred?token=<jwt>",
      "storeUrl": "https://play.google.com/store/apps/details?id=com.simplymark.diasporansync&referrer=token%3D<jwt>",
      "playStoreUrl": "https://play.google.com/store/apps/details?id=com.simplymark.diasporansync",
      "appStoreUrl": "https://apps.apple.com/app/id6828555692"
    }
  }
}
```

`GET /contacts/matches` returns `matches`, `matchedCount`,
`contactsOnAppCount`, `appUserCount`, `matchedContactsCount`, `totalContacts`,
`unmatchedCount`, `banner`, and `invite`. `contactsOnAppCount` /
`appUserCount` are the explicit answer to “how many of my contacts use the
app”. `totalContacts` comes from the last successful sync.

#### Dating contact book

The same matching engine powers the dating contact endpoints. General
`/contacts/*` is “People You May Know” and includes **all active accounts**,
regardless of gender. `/dating/contacts/*` persists every match, and the matches
endpoint lists **all matched active accounts by default** so its rows always add
up to `contactsOnAppCount`. Pass `scope=dating` (or `allGenders=false`) to apply
the opposite-gender dating rule; the sync response still applies that rule.

| Method | Endpoint                                | What it does                                                      |
| ------ | --------------------------------------- | ----------------------------------------------------------------- |
| POST   | `/dating/contacts/sync`                 | Same matching/persistence; requires `consent: true` on first sync |
| GET    | `/dating/contacts/matches`              | All matched contacts + banner + invite                            |
| GET    | `/dating/contacts/matches?scope=dating` | Opposite-gender matches + banner + invite                         |
| GET    | `/dating/contacts/status`               | Consent, last sync, contact/match counts                          |
| DELETE | `/dating/contacts`                      | Revoke consent, delete matches, and clear stored lookup hashes    |

Dating match shape:

```json
{
  "userId": "6f1c…",
  "fullName": "Ama Mensah",
  "headline": "Coffee and road trips",
  "photos": ["https://…"],
  "profileImageUrl": "https://…",
  "hasDatingProfile": true
}
```

When the matched account has no dating profile, `headline` is `null`,
`photos` is `[]`, and `hasDatingProfile` is `false`. The client should use that
flag to decide whether to render dating-specific UI.

`POST /dating/contacts/sync` also returns `unmatchedCount` and `invite`. Invite
generation is best-effort: if deep-link configuration is missing, `invite` is
`null` and the match list is still returned.

### 2.5 Inviting contacts who are not on the app

1. Call `POST /contacts/sync` (or `GET /contacts/matches`).
2. Compare the returned `contactsOnAppCount` (alias `appUserCount`) with
   `totalContacts`/`unmatchedCount`.
3. If there are unmatched contacts, present “Invite to Diaspora Sync” using the
   returned `invite.shareUrl` (direct store listing) or `invite.deepLink`
   (in-app navigation). The client can forward the link through the OS share
   sheet / SMS.
4. To regenerate the link later, call `GET /contacts/invite-link` (or
   `GET /contacts/invite`).

`invite.shareUrl` is the direct store listing for the caller's platform, with
the invite `token` attached for attribution: the Play Store listing for Android
and the App Store listing for iOS. The server picks the platform from
`X-Client-Platform` (body `platform` and User-Agent fallbacks also work).
`invite.playStoreUrl` and `invite.appStoreUrl` are also returned, and
`invite.storeUrl` matches `invite.shareUrl`. Existing `/download` and
`/share/app` routes remain available for links shared before this change.

The Play Store URL is `PLAY_STORE_URL` (default
`https://play.google.com/store/apps/details?id=com.simplymark.diasporansync`;
legacy Play Store search URLs are ignored so the listing opens directly). The
App Store URL is `APP_STORE_URL`, or `https://apps.apple.com/app/id<id>` derived
from `APPLE_APP_APPLE_ID` (default `6828555692`) when `APP_STORE_URL` is unset.

### 2.6 Client checklist

- [ ] Re-run contact sync after deploying this release (old in-memory matches are gone).
- [ ] Send raw phone numbers where possible; include `email` to match social sign-ups.
- [ ] Use `contactsOnAppCount` / `appUserCount` for “contacts on the app” UI.
- [ ] Use `hasDatingProfile` before showing dating-only fields.
- [ ] Show an “Invite” action when `unmatchedCount > 0` using `invite.shareUrl`.
- [ ] Keep phone normalization consistent in the OS permission flow; the server
      handles local vs E.164 differences but cannot reverse a wrong local hash.

### 2.7 Environment

| Variable                      | Default                           | Purpose                                                         |
| ----------------------------- | --------------------------------- | --------------------------------------------------------------- |
| `DEFAULT_PHONE_COUNTRY_CODES` | `233`                             | Comma-separated country codes for expanding local phone numbers |
| `DEFAULT_PHONE_COUNTRY_CODE`  | `233`                             | Legacy singular fallback for one country code                   |
| `API_URL`                     | —                                 | Base URL for profile/event/post preview links                   |
| `PLAY_STORE_URL`              | Play Store app listing            | Android invite link target (search URLs are ignored)            |
| `APP_STORE_URL`               | derived from `APPLE_APP_APPLE_ID` | iOS invite link target                                          |
| `APPLE_APP_APPLE_ID`          | `6828555692`                      | App Store Connect ID used to derive the App Store URL           |
| `APP_DEEP_LINK_SCHEME`        | `diasporansync`                   | Deep-link scheme in `invite.deepLink`                           |

### 2.8 Files

| File                                                           | Change                                                                            |
| -------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| `src/helpers/phoneHash.ts`                                     | Added `phoneDigitCandidates()` / `hashPhoneCandidates()`                          |
| `src/helpers/phone-hash.ts`                                    | Re-exports the shared helpers                                                     |
| `src/modules/contacts/contacts.service.ts`                     | Lookup candidates, email matching, persistence, invite builder, DB-backed matches |
| `src/modules/contacts/contacts.controller.ts`                  | Async matches/clear, invite handler, invite in sync responses                     |
| `src/routes/contacts.routes.ts`                                | Added `/invite-link` and `/invite`                                                |
| `src/services/dating-contacts.service.ts`                      | Uses shared matching; persists all matches; sync response opposite-gender only    |
| `src/modules/dating/dating-contacts.controller.ts`             | Includes invite in matches response                                               |
| `src/validator/datingValidation.ts`                            | Contact entries accept `email`                                                    |
| `src/config/swagger-schemas.ts`, `src/routes/dating.routes.ts` | Schema/docs updated                                                               |
| `prisma/schema.prisma`                                         | Comment only (no migration required)                                              |
| `tests/phone-hash.test.ts`                                     | Phone-variant matching tests                                                      |

---

## 3. Rollout notes

- **Run the new migration** `20261119000000_add_phone_hash_variants` (creates the
  `phone_hash_variants` table).
- Deploy the server first; clients can adopt the new fields without breaking old
  responses (fields are additive).
- Contact matches are derived data: users who synced under the old release should
  sync once more to populate the persisted table.
- **Backfill phone hash variants** for existing users with a saved phone number
  by re-running registration-style hashing (or call `syncPhoneHashVariants`),
  otherwise pre-hashed contact matching will miss legacy accounts until they
  re-verify their phone.
- Historical tour requests that stored `"Central"` before this change are not
  rewritten automatically. Decide whether to leave them or run a targeted
  backfill after confirming which rows were genuine Central choices.
- `DEFAULT_PHONE_COUNTRY_CODES` defaults to Ghana (`233`); set it explicitly for
  multi-country deployments. Local numbers from other countries can also match
  via national-suffix comparison without configuration.

---

## 4. Verification

- `npx tsc --noEmit`
- `npx eslint` on the touched modules
- `npx vitest run tests/phone-hash.test.ts tests/itinerary-loop-routing.test.ts`
- `npx prettier --check` on the touched files

End-to-end contact matching still depends on the client sending the same contact
values and on real user phone/email data; the automated coverage above is unit
level.
