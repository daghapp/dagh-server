# Frontend Integration Updates

One place for backend changes the app team has to act on. Newest first. Every
change below is additive and backward compatible unless a section says
otherwise.

Related deep dives:

- Dating discovery: [`dating-discovery.md`](./dating-discovery.md)
- Itinerary dates/pace/export: [`itinerary-frontend-updates.md`](./itinerary-frontend-updates.md)
- App Store remediation: [`app-store-review-remediation.md`](./app-store-review-remediation.md)
- Apple IAP: [`apple-iap.md`](./apple-iap.md)

---

## 17 December 2026 — Invite links go directly to the app stores

`invite.shareUrl` from the contact endpoints is now a direct store listing with
the invite token, not a backend redirect URL:

- Android / default: `https://play.google.com/store/apps/details?id=com.simplymark.diasporansync&referrer=token%3D<token>`
- iOS: `https://apps.apple.com/app/id6828555692?ct=diasporansync&pt=token-<token>`

Endpoints affected: `GET /contacts/invite-link` (alias `/contacts/invite`),
the `invite` object in `POST /contacts/sync`, `POST /contacts/match`,
`GET /contacts/matches`, `GET /contacts/suggestions`, `POST /dating/contacts/sync`,
`GET /dating/contacts/matches`, and `POST /share/links` /
`POST /deep-links/links` with `type: "app"`.

The server chooses the store link from the caller's platform
(`X-Client-Platform`, then body `platform`, then User-Agent). Keep sending
`X-Client-Platform` on requests so the selected store is deterministic. The
response still includes `playStoreUrl`, `appStoreUrl`, `storeUrl`, `deepLink`,
`deferredDeepLink`, and `token`. App Store URLs are derived from
`APPLE_APP_APPLE_ID` when `APP_STORE_URL` is unset, and legacy Play Store search
URLs in `.env` are ignored in favor of the direct listing. Existing `/download`
and `/share/app` URLs remain live for older shared links.

---

## 16 December 2026 — Universal discovery & inclusive heritage

Dating discovery is no longer diaspora-only or limited to a short ethnic list.
All fields are optional; existing payloads still validate.

### 1. Two-way discovery scope

`globalDiscovery` stays the master switch and defaults to `true` ("Connect with
members in Ghana and across the global diaspora"). When the user turns it off,
send any of the new scope fields to `PUT /dating/preferences`:

```json
{
  "globalDiscovery": false,
  "countryCode": "GH",
  "region": "Greater Accra",
  "city": "Accra"
}
```

| Field         | Type               | Notes                                          |
| ------------- | ------------------ | ---------------------------------------------- |
| `countryCode` | ISO 3166-1 alpha-2 | Normalized to uppercase (`gh` → `GH`).         |
| `region`      | string \| null     | Ghana region or international region.          |
| `city`        | string \| null     | City / diaspora hub, e.g. `London`, `Toronto`. |

- All three are optional and combine with AND.
- They are ignored while `globalDiscovery` is `true`.
- `region`/`city` also match the candidate's free-text `locationName`, so users
  who saved a location before these fields existed are not silently excluded.
- `PUT /dating/location` accepts the same three fields, so a GPS refresh can
  keep the scope current.
- Send `null` to clear a field.

### 2. Tiered heritage

New `DatingProfile` fields, accepted by `POST /dating/profile/init` and
`PATCH /dating/profile`:

| Field                | Type     | Values                                                                                                                               |
| -------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `heritageIdentities` | string[] | `GHANAIAN`, `AFRICAN_DIASPORA`, `CONTINENTAL_AFRICAN`, `OPEN_TO_ALL`                                                                 |
| `ghanaianHeritage`   | string[] | Full Ghanaian catalog (Akan/Asante/Fante/Akuapem/Bono, Ga-Adangme, Ewe, Nkonya Tepo, Mole-Dagbani, Guan, Gurma, Grusi, Mande, Other) |
| `diasporaRoots`      | string[] | African American, Jamaican, Trinidadian, Haitian, Afro-Brazilian, Black British, Black European, Afro-Latino, Other Caribbean, Other |

**Do not hardcode the lists.** Fetch the canonical catalog:

```http
GET /dating/heritage-options
Authorization: Bearer <token>
```

```json
{
  "success": true,
  "data": {
    "primaryHeritage": [{ "value": "GHANAIAN", "label": "Ghanaian" }],
    "ghanaianHeritage": [
      {
        "group": "Akan",
        "options": [
          { "value": "AKAN", "label": "Akan" },
          { "value": "ASANTE", "label": "Asante" }
        ]
      }
    ],
    "diasporaRoots": [{ "value": "JAMAICAN", "label": "Jamaican" }]
  }
}
```

UI rules:

- Tier 2 (`ghanaianHeritage`) expands only when `GHANAIAN` is selected or the
  user taps “Specify Ghanaian Heritage”.
- `diasporaRoots` expands only when `AFRICAN_DIASPORA` is selected.
- Both are searchable multi-selects.
- Values are normalized server-side, so labels and casing variants are safe to
  send; unknown values return a validation error.

Discovery filter (optional): `PUT /dating/preferences` also accepts
`heritagePreference` (tier-1 values). An empty array or `OPEN_TO_ALL` means no
filter. Profiles that have not filled heritage in remain discoverable.

### 3. Relationship intent

`lookingFor` keeps the original values and adds universal labels:

```
LONG_TERM_PARTNER | SHORT_TERM | FRIENDSHIP | NOT_SURE   (existing)
MARRIAGE | LIFE_PARTNER | CASUAL                         (new)
```

Accepted on both `DatingProfile` and `DiscoveryPreference`. Older clients that
only know the original four keep working.

### 4. Education & profession

No API change: `degree`, `university`, `profession` and `industry` are free-text
strings. The extra pills (High School, Vocational, Entrepreneurship, Creative,
Trades, Public Service, Any) are client-side values sent in those fields.

### 5. Response fields

- `GET /dating/profile`, `GET /dating/profile/status`: the DatingProfile now
  includes `heritageIdentities`, `ghanaianHeritage`, `diasporaRoots`; the
  nested `discoveryPreference` includes `countryCode`, `region`, `city`,
  `heritagePreference`.
- `GET /dating/preferences` / `PUT /dating/preferences`: same new preference
  fields.
- `GET /dating/recommendations`: each candidate includes
  `heritageIdentities`, `ghanaianHeritage`, `diasporaRoots` so the card can
  explain a match without another request.
- `GET /dating/likes-received` (paid tier): the profile payload includes the
  same heritage fields.

### 6. Default state

Empty `heritagePreference` and `globalDiscovery: true` mean "Open to All" — the
app should show that label and render matches immediately.

---

## 16 December 2026 — 18+ account enforcement

The date pickers are no longer the only barrier; the server now rejects minors.

### Registration

`POST /auth/register` rejects an under-18 `dateOfBirth`:

```json
{
  "success": false,
  "errors": [{ "path": "dateOfBirth", "message": "You must be at least 18 years old" }]
}
```

Keep the picker's minimum date at 18 years ago so users get the message before
submitting.

### Dating, chat and calls

`/dating/*`, `/messages/*`, `/calls/*`, itinerary dating selections and call
signaling return:

| Code                     | Status | When                                                      |
| ------------------------ | ------ | --------------------------------------------------------- |
| `AGE_RESTRICTED`         | 403    | Stored DOB is under 18.                                   |
| `DATE_OF_BIRTH_REQUIRED` | 403    | No DOB on the account (common for Apple/Google sign-ups). |

```json
{
  "success": false,
  "error": {
    "code": "AGE_RESTRICTED",
    "message": "You must be at least 18 years old to use this feature",
    "action": "dating",
    "minimumAge": 18
  }
}
```

For `DATE_OF_BIRTH_REQUIRED`, route the user to the profile settings screen
(`PATCH /profile` with `dateOfBirth`) before retrying. Accounts with no DOB are
blocked by design: "unknown" is not "adult".

`PATCH /profile` and dating-profile creation also reject under-18 dates.

### App Store metadata

Set the app age rating to 18+.

---

## 16 December 2026 — Date of birth contract (Profile Preview fix)

Symptom: a user enters a date of birth, but Profile Preview says none is on
record.

Backend causes addressed:

- `PATCH /profile/account` silently dropped `dateOfBirth` (Zod strips unknown
  keys). It now accepts and saves it with the same 18+ rule as `PATCH /profile`.
- Login/refresh session payloads (`toAuthUser`) omitted `dateOfBirth`. They now
  include it, as `null` when never supplied.
- Profile writes now accept `dateOfBirth`, `dob`, `date_of_birth`, `birthDate`
  and `birth_date`, all normalized to `dateOfBirth`. Responses always use
  `dateOfBirth` — prefer it in requests too.
- Profile-write validators now treat an optional field sent as `null` or `""`
  as "not supplied" instead of a 400, so submitting a whole settings form that
  includes untouched empty fields no longer blocks saving the date of birth.
  Date-only, ISO timestamp, slashes (`DD/MM/YYYY`, `MM/DD/YYYY`) and
  epoch-seconds values are all parsed on the `dateOfBirth` field.
- `GET /dating/profile` returned only the `DatingProfile` row, so `dateOfBirth`
  appeared only nested on `user`. It now echoes the account `dateOfBirth` at
  the top level as well, alongside `GET /dating/profile/status`,
  `POST /dating/profile/init` and `PATCH /dating/profile`. It lives on `User`,
  so these responses previously showed no date to a top-level reader even when
  one was saved.

App-side checks:

- Send the value at the top level of the JSON body as `dateOfBirth`, not nested
  under `profile` or `user`.
- After a successful save, invalidate or refetch the cached profile. Profile
  Preview must not read a stale copy of the session.
- If a save returns `200` but the value is unchanged, log the request body: a
  wrong field name is the usual cause.
- For a missing field, show “Complete your profile” with **Edit Profile** as the
  primary action. “Try again” cannot help until the value is saved.

Dating/profile-preview routes are behind the 18+ gate, so a null date of birth
returns `403 DATE_OF_BIRTH_REQUIRED` before the preview loads. The two profile
setup routes, `POST /dating/profile/init` and `PATCH /dating/profile`, are the
exception: an account with no stored date of birth can still submit them when
the request body carries `dateOfBirth` (or an accepted alias), because the
handler is what saves it. The same 18+ validation runs on that value. Without
a date of birth in the body (and none on the account) they still return
`403 DATE_OF_BIRTH_REQUIRED`.

---

## 16 December 2026 — Community videos on iOS

App Store guideline 3.2.2 forbids locking content behind an action outside the
app, so iOS clients are now exempt from the YouTube-subscription gate.

What the app sees on iOS:

- `GET /community/videos` cards have `isUnlocked: true` and include
  `youtubeVideoId`, `watchUrl`, `watchAppUrl`, `watchWebUrl`.
- `meta.gateExempt` is `true`.
- `meta.hasChannelAccess` is `true` (the content gate is open).
- `meta.access.hasChannelAccess` stays factually `false` and
  `meta.access.gateExempt` is `true` — no subscription was verified, so do not
  render “subscribed” copy from it.
- `GET /community/videos/:videoId`, `POST /community/videos/:videoId/unlock`,
  `GET /community/my-unlocks` and `GET /community/youtube/status/:videoId`
  follow the same rule.
- `GET /community/videos/:videoId/analytics` and admin routes are unchanged.

Stop rendering the lock / “Subscribe to Unlock” overlay on iOS. Android and web
keep the existing gate. The server detects the platform from
`X-Client-Platform` (or the User-Agent), so keep sending that header.

---

## 15 December 2026 — Itinerary dates, pace, road estimates, calendar export

Summary; the full integration guide is
[`itinerary-frontend-updates.md`](./itinerary-frontend-updates.md).

`POST /itinerary/request` accepts two new optional fields:

| Field       | Type                            | Default    | Notes                     |
| ----------- | ------------------------------- | ---------- | ------------------------- |
| `startDate` | ISO date (`2026-10-01`)         | `null`     | Day 1 is this date.       |
| `pace`      | `RELAXED \| BALANCED \| PACKED` | `BALANCED` | Max sites/day: 2 / 3 / 4. |

`GET /itinerary/:tourRequestId` day objects gain:

```json
{ "dayNumber": 3, "date": "2026-10-03", "distanceKm": 42.6, "driveTimeMin": 68 }
```

- `date` is `null` for requests created before `startDate` existed.
- `driveTimeMin` is `null` unless road-distance estimates are enabled on the
  server.

New calendar export: `GET /itinerary/:tourRequestId/export.ics` (Bearer auth,
returns `text/calendar`). Fetch it as a blob and share/save it; same access
rules as the JSON read.

Client-side capacity check must use the pace cap before submit, and 422 messages
should be shown verbatim (the wording now includes the pace).

---

## Other recent backend work

- **14 December 2026 — Apple IAP for memberships and itinerary generation.**
  StoreKit 2 verification, restore, status and App Store notifications are
  live: `POST /subscriptions/apple/verify`, `/restore`,
  `/notifications`, `GET /subscriptions/status`. See
  [`apple-iap.md`](./apple-iap.md).

## Still outstanding on the app side

- Make ethnicity optional in `signup.tsx` (the backend already accepts it
  omitted).
- Add `NSPhotoLibraryUsageDescription` (and the other purpose strings) in
  `app.json`.
- Set the 18+ age rating.
- Remove the community lock UI on iOS.
