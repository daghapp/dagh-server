# Frontend guide: rent & land in the community module

This is the app-side plan for surfacing **rent** and **land** inside the
community module. The backend work is done; the endpoints are live in the API
contract.

> For the separate slow-upload problem (selfie / document verification), see
> [`verification-upload-performance.md`](./verification-upload-performance.md).
> Nothing in this guide changes the verification flow.

---

## 1. What the backend gives you

Two public endpoints, mounted under community:

```
GET /community/listings
GET /community/listings/:id
```

They return the **same verified listings** as the property module, so the app
must not build a second catalogue or a second creation flow.

### Two independent dimensions

| Field | Meaning | Values |
| --- | --- | --- |
| `type` | The transaction | `SALE`, `RENT`, `LEASE` |
| `kind` | The asset | `LAND`, `RESIDENTIAL`, `COMMERCIAL`, `INDUSTRIAL`, `MIXED_USE`, `OTHER` |

Examples:

- Rent a home: `?type=RENT`
- Any land: `?kind=LAND`
- Land for rent/lease: `?type=LEASE&kind=LAND`
- Rent in Accra: `?type=RENT&region=Greater%20Accra`

`kind` defaults to `OTHER` for older rows, so treat `OTHER` as "not classified"
rather than a real category.

### List response

```json
{
  "success": true,
  "data": {
    "rows": [
      {
        "id": "listing-1",
        "type": "RENT",
        "kind": "RESIDENTIAL",
        "title": "2-bedroom in Osu",
        "description": "...",
        "priceGhs": "4500.00",
        "currency": "GHS",
        "region": "Greater Accra",
        "district": "Osu Klottey",
        "images": ["https://..."],
        "status": "VERIFIED",
        "rentAdvanceMonths": 6,
        "statutoryAdvanceCapMonths": 6,
        "utilityMetersSeparated": true,
        "landlordIdVerified": true,
        "ghanaPostGps": "GA-123-4567",
        "badge": "LAWYER_REVIEWED",
        "owner": { "id": "u1", "fullName": "Ama Mensah" }
      }
    ],
    "total": 37
  }
}
```

Only `VERIFIED` rows are returned; the community surface ignores `status` even
if a client sends it.

### Detail response

`GET /community/listings/:id` returns the same row plus
`verificationStates`:

```json
{
  "verificationStates": {
    "ownerIdVerified": true,
    "sitePlanAndCoordinatesChecked": true,
    "gelisSearchStatus": "GELIS_CLEAR",
    "gelisSearchClear": true,
    "encumbranceFound": false,
    "lawyerReviewed": true,
    "badge": "LAWYER_REVIEWED"
  }
}
```

A non-verified listing returns `404`, so always handle "this listing is no
longer available".

---

## 2. Recommended screen structure

Keep it one screen with a segmented control and a shared filter bar:

```
┌ Community ──────────────────────────────┐
│  [ Rent ]   [ Land ]   [ All ]          │   ← type/kind presets
│  [ Region ▾ ]  [ Search… ]               │
│                                         │
│  ┌───────────────────────────────────┐  │
│  │ image            RENT · RESIDENTIAL│  │
│  │ 2-bedroom in Osu    GHS 4,500      │  │
│  │ Greater Accra   ✔ Owner  ✔ GELIS  │  │
│  └───────────────────────────────────┘  │
│  ...infinite scroll...                  │
└─────────────────────────────────────────┘
```

Presets:

| Tab | Query |
| --- | --- |
| Rent | `type=RENT` |
| Land | `kind=LAND` |
| All | no filter |

Keep `region`, `q`, and the tab in one place so switching tabs does not reset
the search.

---

## 3. Cards

Show, in order of importance:

1. First image with a placeholder and a small `type · kind` chip.
2. Title, then price (`priceGhs` + `currency`, formatted locally).
3. Region / district.
4. Trust chips, only when the data is actually present:
   - `landlordIdVerified` → **Owner ID verified**
   - `badge === "GELIS_CONFIRMED"` → **GELIS confirmed**
   - `badge === "LAWYER_REVIEWED"` → **Lawyer reviewed**
   - `badge === "VERIFIED_DATE_STAMPED"` → **Verified**
5. For `type === RENT` or `LEASE`, a rent-compliance row:
   - `rentAdvanceMonths` vs `statutoryAdvanceCapMonths` (e.g. "6 months advance · within Act 220 cap")
   - `utilityMetersSeparated` → "Separate utility meters"

Do **not** infer verification from the mere existence of a field. Use the flags
and badges above, or `verificationStates` on the detail response.

---

## 4. Detail screen

- Fetch `GET /community/listings/:id` on open (do not reuse the card payload for
  the badge section).
- Render `verificationStates` as a checklist:
  - Owner ID verified
  - Site plan & coordinates checked
  - GELIS search: `gelisSearchClear` ? "Clear" : status or "Not run"
  - Encumbrance: show prominently when `encumbranceFound` is true
  - Lawyer reviewed
- Show the platform disclaimer: Diasporan Sync is a **verified discovery**
  facilitator and holds **no escrow**; payment happens directly between the
  member and the verified owner/representative.
- Offer the existing due-diligence action (`POST /listings/search-requests`)
  only to verified members, with the current verification gate and paywall.
- Show the owner's display name from `owner`, but do not invent phone/email
  fields that the response does not include.

---

## 5. Paging, loading, and empty states

- Request `limit=20&offset=0`, then increase `offset` by `limit` on
  `onEndReached`.
- Stop when `offset + rows.length >= total`.
- Deduplicate by `id` before appending; listings can be updated between pages.
- Keep the previous page visible while loading the next (no full-screen
  spinner).
- Empty states:
  - No results for a filter: "No verified listings match these filters."
  - Nothing in the whole catalogue: "Verified rentals and land will appear here."
- Error state: retry button; `500` is safe to retry. `404` on detail means the
  listing was removed/unverified, so pop back to the list.

---

## 6. Common mistakes to avoid

- Building a separate rent/land catalogue or a second create-listing flow. Use
  `/community/listings` for browsing and the existing `/listings` endpoints for
  creating/submitting.
- Treating `status` as client-controlled. It is forced to `VERIFIED` here.
- Conflating `type` and `kind` (e.g. using `LAND` as a transaction type).
- Showing a "GELIS cleared" badge from `badge` alone when
  `encumbranceFound` is true.
- Hiding the rent-advance disclosure behind a tap. It is a compliance feature.
- Assuming `kind` is always set to a meaningful value; `OTHER` is the legacy
  default.

---

## 7. Checklist

- [ ] Segmented control maps to `type=RENT`, `kind=LAND`, or no filter.
- [ ] Region filter and search persist across tab changes.
- [ ] Infinite scroll with `limit`/`offset` and dedupe by `id`.
- [ ] Card shows price, location, type/kind, and only real trust chips.
- [ ] Rent cards show advance cap and meter separation.
- [ ] Detail fetches `verificationStates` and shows the no-escrow disclaimer.
- [ ] `404` on detail returns to the list with a toast.
- [ ] Due-diligence CTA respects the verification gate.
- [ ] Empty, loading, and error states are handled.
