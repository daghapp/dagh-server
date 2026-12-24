# Dating Discovery & Distance

How candidate discovery and the distance/location preference work in the dating
module (`src/services/matching.service.ts`, `src/modules/dating/*`).

## Overview

- Discovery is **global by default**: all active, non-blocked dating profiles are
  candidates regardless of country. There is no country/IP restriction unless the
  user turns global discovery off and sets a scope (`countryCode`/`region`/`city`).
- Candidate pool is filtered by the hard opposite-gender rule (compliance),
  age range, and hidden/blocked/passed users.
- In global mode, distance never restricts the candidate pool. In nearby mode
  (`globalDiscovery = false` with a saved location), candidates without
  coordinates or farther than `maxDistanceKm` are excluded from the pool;
  distance still influences ranking for those retained.

## Gender compliance

- `MALE` viewers see only `FEMALE` profiles; `FEMALE` viewers see only `MALE`
  profiles. The rule applies to `/dating/recommendations`, swipes/likes/matches,
  direct profile lookup/search/suggestions, `/dating/contacts/*`, tour dating
  selections, and proximity alerts. General `/contacts/*` is exempt.
- `genderPreference` is stored but ignored by the server. `OTHER`, `NON_BINARY`,
  `PREFER_NOT_TO_SAY`, `null`, and unknown genders produce an empty discovery
  queue and cannot interact with dating profiles.
- Stored genders are normalized on write (`woman` → `FEMALE`, `male ` → `MALE`);
  unknown values are rejected. Migration `20261124000000_normalize_user_gender`
  cleans legacy rows and adds a database `CHECK` constraint.
- The candidate query always includes `gender IN (<opposite gender>)`; an empty
  compatibility list returns zero candidates immediately.

## User preference (`DiscoveryPreference`)

| Field                                          | Default | Meaning                                                                                                                         |
| ---------------------------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `globalDiscovery`                              | `true`  | When true, discovery is worldwide and ignores location/distance.                                                                |
| `countryCode` / `region` / `city`               | null    | Two-way scope, applied only when `globalDiscovery = false`. `countryCode` is ISO 3166-1 alpha-2; region/city are free text (e.g. `Greater Accra`, `London`). |
| `heritagePreference`                           | `[]`    | Tier-1 heritage filter (`GHANAIAN`, `AFRICAN_DIASPORA`, `CONTINENTAL_AFRICAN`). Empty or `OPEN_TO_ALL` means no filter.          |
| `maxDistanceKm`                                | 50      | Used only when `globalDiscovery = false` and a location is set. Capped at 20,000 km. Also caps proximity alerts at 10 km.       |
| `locationLat` / `locationLng` / `locationName` | null    | User's chosen center point for nearby matching.                                                                                 |
| `locationUpdatedAt`                            | null    | Server-managed timestamp of the last location refresh. Proximity alerts only use locations refreshed within 12 hours.           |
| `minAge` / `maxAge`                            | 18 / 60 | Age filter.                                                                                                                     |
| `lookingFor`                                   | —       | Optional intent filter. Candidates whose `lookingFor` matches the viewer's value, or whose `lookingFor` is unset, are included. |
| `showProfile` / `showOnlineStatus`             | true    | Visibility toggles.                                                                                                             |

Toggle via `PUT /dating/preferences` with `globalDiscovery: true|false`.

`locationLat`, `locationLng`, and `locationName` are all nullable. Send `null`
(not just omit them) to clear a previously saved location; the fields are
validated as optional-and-nullable, so an unset location never fails the
request.

### Two-way discovery scope

`globalDiscovery = true` is the default and means "Ghana and the global
diaspora" with no location restriction. Turning it off applies the optional
scope columns as an extra candidate filter:

- `countryCode` matches the candidate's `countryCode`.
- `region` / `city` match the candidate's `region` / `city` **or** their
  `locationName` (case-insensitive), so users who saved a free-text location
  before these columns existed are not silently excluded.

All three are optional and combine with AND. They are ignored while
`globalDiscovery` is true. `PUT /dating/location` also accepts
`countryCode`/`region`/`city` so a GPS refresh can keep the scope current.

### Heritage

Tiered heritage lives on the dating profile:

- `heritageIdentities` — `GHANAIAN`, `AFRICAN_DIASPORA`, `CONTINENTAL_AFRICAN`,
  `OPEN_TO_ALL`
- `ghanaianHeritage` — all major groups (Akan/Asante/Fante/Akuapem/Bono,
  Ga-Adangme, Ewe, Nkonya Tepo, Mole-Dagbani, Guan, Gurma, Grusi, Mande, Other)
- `diasporaRoots` — African American, Jamaican, Trinidadian, Haitian,
  Afro-Brazilian, Black British/European, Afro-Latino, Other Caribbean, Other

`GET /dating/heritage-options` returns the canonical catalog. Values are
normalized on write, so labels and casing variants are stored as catalog codes.
`heritagePreference` filters discovery on tier-1 identity only; profiles that
have not filled heritage in remain discoverable, and `OPEN_TO_ALL` disables the
filter.

A fresh profile and preference default to the "Open to All" state: empty
`heritageIdentities` / `heritagePreference` means no heritage filter, and
`globalDiscovery` defaults to `true`, so new members see active candidates
immediately without choosing filters first.

### Relationship intent

`LookingFor` keeps its original values (`LONG_TERM_PARTNER`, `SHORT_TERM`,
`FRIENDSHIP`, `NOT_SURE`) and adds the universal labels `MARRIAGE`,
`LIFE_PARTNER` and `CASUAL`. Older clients that only know the original four keep
working. The discovery screen renders these as a 2x2 intent grid; selected vs
unselected styling is client-side. The server only validates the value and
applies it as the optional intent filter described above.

### Education & profession

`degree` and `profession` are free-text fields. The extended pills — education
`High School/Secondary`, `Vocational/Technical`, `Any Education`; profession
`Business/Entrepreneurship`, `Creative/Media`, `Trades/Agriculture`,
`Public Service` — are client-side labels submitted as those string fields, so
no additional server enum is required. `Any Education` can be sent as
`degree: "Any Education"` (or omitted).

## Scoring

- Base score: interest overlap (up to 40), age proximity (up to 30), profile
  completeness (up to 20), membership tier boost.
- Contact familiarity bonus: **+15** when the candidate is in the viewer's synced
  contacts (`isContactMatch` / `familiar` is `true`).
- Distance score is added **only** when `globalDiscovery === false`:
  - With a travel context (tour request): `max(0, 15 - distanceKm/20)`.
  - With a saved location: `max(0, 10 - distanceKm/100)`.
- Travel context (tour request) adds schedule-overlap bonus and a geofence
  bonus for candidates inside the tour radius, plus requires schedule overlap.

## Travel mode

Pass `?tourRequestId=<uuid>` to `GET /dating/recommendations`. The server
derives a geofence (centroid + radius of selected tour sites, floor 50 km) and
a schedule window from the tour request. Candidates must have overlapping
availability; proximity/geofence adds score.

## Contact discovery

Users can opt in to compare their contacts against **active accounts**, not only
users with a dating profile. The matching engine persists every match. The
matches endpoint (`GET /dating/contacts/matches`) lists every matched account by
default, so the “From your contacts” / “People You May Know” surface never shows
fewer people than the app reports. Pass `scope=dating` (or `allGenders=false`)
to apply the dating opposite-gender rule there; the sync response still applies
it. Phone numbers are matched across
local/E.164 and national-suffix formats, and contacts may include an optional
email (useful for social sign-ups with no phone hash). Only SHA-256 phone lookup
hashes are stored; raw contacts are never persisted. Responses include
`hasDatingProfile`, `unmatchedCount`, and a best-effort `invite` link (may be
`null`) for people who are not on the platform yet.

| Method   | Endpoint                                   | Purpose                                           |
| -------- | ------------------------------------------ | ------------------------------------------------- |
| `GET`    | `/dating/contacts/status`                  | Consent state + last sync/match counts            |
| `POST`   | `/dating/contacts/sync`                    | Sync contacts (`consent: true` on first call)     |
| `GET`    | `/dating/contacts/matches`                 | List all familiar users (dating fields where present) |
| `GET`    | `/dating/contacts/matches?scope=dating`    | Opposite-gender dating list                       |
| `DELETE` | `/dating/contacts`                         | Revoke consent, delete matches, and clear hashes  |

Candidates from the contact book are marked with `isContactMatch` (and the
`familiar` alias) in `GET /dating/recommendations`, ranked with the +15 bonus, and
receive an `"In your contacts"` reason label. Pass `?contactsOnly=true` to
restrict discovery to familiar candidates.

Full frontend integration guide:
[`docs/dating-contacts-and-proximity.md`](./dating-contacts-and-proximity.md).
Change notes (format variants, app-wide matching, invites):
[`docs/contact-discovery-and-start-region.md`](./contact-discovery-and-start-region.md).

## Proximity alerts

`PUT /dating/location` refreshes the stored dating coordinates without changing
other preferences. A worker runs every 30 minutes and compares locations
refreshed within the last 12 hours. Eligible users (opposite gender on both
sides, not blocked, within `min(10 km, maxDistanceKm)`) receive a non-identifying
`DATING_NEARBY` push at most once per 24 hours. The payload contains only the
rounded distance and a suggested route; it never identifies the nearby user.

## KYC gate

Dating is only available to KYC-verified users (`requireKYCVerification`). A
user satisfies the gate with either a fully completed `ProfileVerification`
(phone + face + documents) or an approved, unexpired `VerificationCard` linked
to their account. The vault card does not need its `UserCardLink.context` to be
`"dating"`; any context counts, matching the membership gate.

## Paid vs free

- Discovery/swiping is free after KYC.
- Paid tier unlocks: viewing full list of users who liked you (free gets count
  only), higher super-like daily limits, ranking boost.

## Global vs nearby summary

- Default: global, no distance restriction.
- Opt-in nearby: set `globalDiscovery=false` with a location; candidates without
  coordinates or beyond `maxDistanceKm` are excluded, and distance scoring
  applies up to `maxDistanceKm`.
- Earth's max antipodal distance is ~20,037 km, so the 20,000 km cap is
  effectively "anywhere".
