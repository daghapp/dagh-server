# Frontend Guide — "From Your Contacts" & "People You May Know"

**Audience:** Mobile app developer (Expo / React Native)
**Backend contract:** `main` commit `f672a61` (`fix(dating-contacts): report structured empty state when contacts are gender-filtered`)
**Related docs:** [`dating-contacts-and-proximity.md`](./dating-contacts-and-proximity.md), [`frontend-changes-reference.md`](./frontend-changes-reference.md) §8, [`api-reference.md`](./api-reference.md)

---

## 1. The bug this guide fixes

A member sees **7 contacts** in "People You May Know" but "From Your Contacts" says
**"No contacts found on Diaspora Sync yet. Invite them to join."**

The 7 contacts **are** on Diaspora Sync. They are simply the same gender as the
viewer (or have no gender set), so the dating opposite-gender rule hides them
from the dating list. The backend already returns a truthful `banner`; the old
message appears because the UI derives its empty state from
`matchedCount === 0` / `matches.length === 0` alone, or displays a hardcoded
string instead of `banner` / `emptyStateCode`.

**Rule for the frontend: never equate `matchedCount === 0` with "no contacts on
the app".**

---

## 2. Two surfaces, two filters

| UI surface                                              | Endpoint                                                                   | Gender filter            | What the viewer sees                                                                  |
| ------------------------------------------------------- | -------------------------------------------------------------------------- | ------------------------ | ------------------------------------------------------------------------------------- |
| **From Your Contacts** (dating row / screen)            | `GET /dating/contacts/matches` (no query) or `POST /dating/contacts/sync`  | **Opposite gender only** | Only contacts the viewer can date (plus contacts with unset gender are excluded here) |
| **People You May Know** (general contacts / People tab) | `GET /contacts/suggestions` or `GET /dating/contacts/matches?scope=people` | **None**                 | All synced contacts on the platform, including same-gender and gender-unset           |

`GET /contacts/suggestions` is an alias of `GET /contacts/matches`.

**Why same-gender contacts cannot be shown as dating cards:**
`GET /dating/profile/:userId` returns `403` with `details.code:
"DATING_GENDER_MISMATCH"` for same-gender targets even when they are synced
contacts, and sending a message still requires a mutual dating match. Showing
them as tappable dating profiles would lead to dead-end errors. Show them in the
**People** surface instead.

---

## 3. Response contract

### `GET /dating/contacts/matches`

```ts
type DatingContactMatch = {
  userId: string;
  fullName: string;
  headline: string | null;
  photos: string[];
  profileImageUrl: string | null;
  hasDatingProfile: boolean;
};

type DatingContactEmptyStateCode =
  "CONTACTS_FOUND" | "ALL_CONTACTS_FILTERED_BY_GENDER" | "NO_CONTACTS_ON_APP";

type DatingContactSummary = {
  matches: DatingContactMatch[];
  matchedCount: number;
  contactsOnAppCount: number; // ALL synced contacts on the platform, any gender
  filteredByGenderCount: number; // contactsOnAppCount - matchedCount (dating view)
  emptyStateCode: DatingContactEmptyStateCode;
  totalContacts: number; // phone numbers submitted on last sync
  unmatchedCount: number;
  banner: string; // display-ready, gender-accurate copy
  invite?: { token: string; playStoreUrl?: string; appStoreUrl?: string } | null;
};
```

`POST /dating/contacts/sync` returns the same fields (plus `invite`), with
`matches` containing only opposite-gender contacts.

### Real example — 7 contacts, all same gender as the viewer

```json
{
  "success": true,
  "data": {
    "matches": [],
    "matchedCount": 0,
    "contactsOnAppCount": 7,
    "filteredByGenderCount": 7,
    "emptyStateCode": "ALL_CONTACTS_FILTERED_BY_GENDER",
    "totalContacts": 20,
    "unmatchedCount": 20,
    "banner": "7 of your contacts are on Diaspora Sync but none match your dating preferences. Switch to People to see them.",
    "invite": { "token": "…" }
  }
}
```

`GET /dating/contacts/matches?scope=people` for the same user returns
`matchedCount: 7`, `contactsOnAppCount: 7`, `emptyStateCode: "CONTACTS_FOUND"`,
and all 7 people in `matches`.

> **Deployment note:** `emptyStateCode` and `filteredByGenderCount` are on
> `main` from commit `f672a61` — the deployed backend must include that commit.
> `contactsOnAppCount` and the accurate `banner` on
> `GET /dating/contacts/matches` were already available earlier; if the old
> message still appears, the frontend is ignoring them.

---

## 4. Empty-state decision table (use `emptyStateCode`)

| `emptyStateCode`                  | Condition                                         | What "From Your Contacts" must render                                                                                                                              |
| --------------------------------- | ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `CONTACTS_FOUND`                  | `matchedCount > 0`                                | Horizontal row of `matches` + `banner`                                                                                                                             |
| `ALL_CONTACTS_FILTERED_BY_GENDER` | `matchedCount === 0` and `contactsOnAppCount > 0` | **`banner`** (e.g. _"7 of your contacts are on Diaspora Sync but none match your dating preferences. Switch to People to see them."_) + a **See in People** button |
| `NO_CONTACTS_ON_APP`              | `contactsOnAppCount === 0`                        | _"No contacts found on Diaspora Sync yet. Invite them to join."_ + optional invite/share button using `invite`                                                     |

**Fallback for an older backend build that omits `emptyStateCode`:**

```ts
const effectiveCode =
  data.emptyStateCode ??
  (data.matchedCount > 0
    ? "CONTACTS_FOUND"
    : data.contactsOnAppCount > 0
      ? "ALL_CONTACTS_FILTERED_BY_GENDER"
      : "NO_CONTACTS_ON_APP");
```

`POST /dating/contacts/sync` now also returns `contactsOnAppCount`; on older
builds where it is absent and `matchedCount === 0`, prefer showing `banner`
(which is gender-accurate) over a hardcoded "no contacts" string.

---

## 5. Recommended implementation (React Native / TypeScript)

### a) Fetch the dating contact row

```ts
import { api } from "./api"; // your authenticated client (Bearer JWT)

export type FromYourContactsState = {
  matches: DatingContactMatch[];
  banner: string;
  emptyStateCode: DatingContactEmptyStateCode;
  contactsOnAppCount: number;
  filteredByGenderCount: number;
  invite: InviteLink | null;
};

export async function loadFromYourContacts(): Promise<FromYourContactsState> {
  const res = await api.get("/dating/contacts/matches");
  const data = res.data.data; // envelope: { success, data }
  return {
    matches: data.matches ?? [],
    banner: data.banner,
    emptyStateCode:
      data.emptyStateCode ??
      (data.matchedCount > 0
        ? "CONTACTS_FOUND"
        : data.contactsOnAppCount > 0
          ? "ALL_CONTACTS_FILTERED_BY_GENDER"
          : "NO_CONTACTS_ON_APP"),
    contactsOnAppCount: data.contactsOnAppCount ?? data.matchedCount ?? 0,
    filteredByGenderCount: data.filteredByGenderCount ?? 0,
    invite: data.invite ?? null,
  };
}
```

### b) Render the three states

```tsx
function FromYourContacts({ state, onSeePeople, onInvite }: Props) {
  if (state.emptyStateCode === "CONTACTS_FOUND") {
    return (
      <View>
        <Text>{state.banner}</Text>
        <HorizontalContactRow matches={state.matches} />
      </View>
    );
  }

  if (state.emptyStateCode === "ALL_CONTACTS_FILTERED_BY_GENDER") {
    return (
      <EmptyState
        // Use the server banner — never "No contacts found on Diaspora Sync yet"
        message={state.banner}
        primaryActionLabel="See in People"
        onPrimaryAction={onSeePeople}
      />
    );
  }

  return (
    <EmptyState
      message="No contacts found on Diaspora Sync yet. Invite them to join."
      primaryActionLabel={state.invite ? "Invite friends" : undefined}
      onPrimaryAction={state.invite ? () => onInvite(state.invite!) : undefined}
    />
  );
}
```

### c) "See in People" action

```ts
// Option 1: dedicated People / general contacts screen backed by /contacts/*
const people = await api.get("/contacts/suggestions");

// Option 2: same endpoint, opting out of the gender filter explicitly
const people = await api.get("/dating/contacts/matches?scope=people");
```

In the People view, render contacts as **general contacts**, not dating
profiles: they may be family, friends, or same-gender members. Do not expose
dating swipe/like actions or promise chat access (chat still needs a mutual
dating match). `GET /contacts/suggestions` returns `ContactMatch` objects
(`userId`, `name`, `phoneNumber`, `profileImageUrl`, `headline`,
`hasDatingProfile`) plus `matchedCount`, `contactsOnAppCount`,
`totalContacts`, `unmatchedCount`, `banner`, and `invite`.

### d) Contact sync screen

If the app calls `POST /dating/contacts/sync` with `{ contacts, consent: true }`:

- Read `banner` and `emptyStateCode` from the sync response using the same
  decision table above.
- Do **not** treat `matchedCount === 0` as a failed sync or as "no contacts on
  Diaspora Sync".
- A `403 CONTACT_CONSENT_REQUIRED` means OS contact permission was not granted;
  `422 CONTACT_LIST_TOO_COMPLEX` and `504 CONTACT_SYNC_TIMEOUT` are retryable.

---

## 6. Endpoint quick reference

| Request                                                             | Use for                                | Gender filter                                                 |
| ------------------------------------------------------------------- | -------------------------------------- | ------------------------------------------------------------- |
| `GET /dating/contacts/matches`                                      | "From Your Contacts" dating row        | Opposite gender only                                          |
| `POST /dating/contacts/sync`                                        | Sync phone hashes + immediate result   | Opposite gender only in `matches`                             |
| `GET /dating/contacts/matches?scope=people` (or `?allGenders=true`) | People view inside dating              | None                                                          |
| `GET /contacts/suggestions` / `GET /contacts/matches`               | General People You May Know            | None                                                          |
| `GET /dating/contacts/status`                                       | Sync consent + counts                  | n/a                                                           |
| `DELETE /dating/contacts`                                           | "Remove imported contacts" in Settings | n/a                                                           |
| `GET /dating/profile/:userId`                                       | Open a dating profile                  | Opposite gender only (`403 DATING_GENDER_MISMATCH` otherwise) |

---

## 7. QA checklist

| Scenario                                                      | Expected "From Your Contacts" output                                                                                                               |
| ------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| 7 contacts on app, all same gender as viewer                  | `ALL_CONTACTS_FILTERED_BY_GENDER`; shows `banner` + **See in People**; People tab shows all 7. **Never** "No contacts found on Diaspora Sync yet". |
| Mixed gender contacts                                         | `CONTACTS_FOUND`; row shows only opposite-gender matches; `filteredByGenderCount` = number hidden.                                                 |
| Some contacts on app, none opposite gender, some gender unset | `ALL_CONTACTS_FILTERED_BY_GENDER`; People tab shows all including gender-unset contacts.                                                           |
| No synced contacts on app                                     | `NO_CONTACTS_ON_APP`; "No contacts found on Diaspora Sync yet. Invite them to join." + invite link.                                                |
| Tap a same-gender contact from People                         | General contact view, **not** a dating profile; no swipe/like/chat CTA.                                                                            |
| Viewer gender unset                                           | `ALL_CONTACTS_FILTERED_BY_GENDER` when contacts exist; People tab still lists them.                                                                |

---

## 8. What NOT to do

- Do **not** hardcode `"No contacts found on Diaspora Sync yet"` for the
  `matchedCount === 0` case.
- Do **not** change the backend to return same-gender contacts as dating cards
  to make the row non-empty — opening those profiles fails with `403`, and
  it breaks the opposite-gender dating rule.
- Do **not** call `GET /dating/contacts/matches?scope=dating` and then ignore
  `banner` — that is the exact combination that produces the contradictory
  message.
