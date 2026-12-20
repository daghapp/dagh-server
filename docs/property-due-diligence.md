# Property Due Diligence Workflow

> Frontend screen states and the rest of the Module 3 surfaces are summarized in
> [`frontend-module3-guide.md`](./frontend-module3-guide.md).

Structured title / site-plan search requests for property listings. This covers
the app-side workflow: a verified member submits a request, an admin assigns a
vetted lawyer, the lawyer's GELIS result is recorded, and the listing's
verification badges follow from it.

> This is the workflow around the search, **not** a live GELIS integration.
> There is no call to the Lands Commission from this server; the result
> reference and summary are entered by an admin or lawyer after the official
> search. Wiring GELIS directly needs API access and a lawful basis for sending
> member title documents.

## Statuses

`ListingSearchRequest.status` is a state machine:

| Status | Meaning | Allowed next |
| --- | --- | --- |
| `SUBMITTED` | Member submitted the request (legacy rows may say `PENDING`). | `UNDER_REVIEW`, `LAWYER_ASSIGNED`, `REJECTED` |
| `UNDER_REVIEW` | Admin is validating the documents. | `LAWYER_ASSIGNED`, `REJECTED` |
| `LAWYER_ASSIGNED` | A lawyer has been assigned. | `GELIS_REQUESTED`, `REJECTED` |
| `GELIS_REQUESTED` | The search has been filed. | `GELIS_CLEAR`, `ENCUMBRANCE_FOUND`, `REJECTED` |
| `GELIS_CLEAR` | No encumbrance reported. | `COMPLETED` |
| `ENCUMBRANCE_FOUND` | A dispute, lien or defective title was reported. | `COMPLETED`, `REJECTED` |
| `REJECTED` | Closed as unusable. | `SUBMITTED` (reopen) |
| `COMPLETED` | Closed. | — |

An invalid transition returns `400` with the reason.

## User endpoints

Base path `/listings`, Bearer auth. Creating a request requires verified
membership (`requireVerified("title-search")`), from either the identity
pipeline or an approved vault card.

### `POST /listings/search-requests`

```json
{
  "listingId": "optional-listing-uuid",
  "query": "Site plan GC-123-456, title certificate T-0091",
  "searchType": "GELIS"
}
```

`listingId` is optional. When supplied it must be the caller's own listing or a
published (`VERIFIED`) one; another user's draft returns `400 Listing not
found`. The request starts at `SUBMITTED`.

### `GET /listings/search-requests?limit=20&offset=0`

Only the caller's requests, newest first, with the listing summary and assigned
lawyer.

### `GET /listings/search-requests/:id`

The caller's request. `404` if it belongs to someone else.

## Admin endpoints

Base path `/admin/listings`, Bearer admin auth.

| Method | Path | Permission | Body |
| --- | --- | --- | --- |
| `GET` | `/search-requests?status=&q=&limit=&offset=` | `listings.view` | — |
| `GET` | `/search-requests/:id` | `listings.view` | — |
| `PATCH` | `/search-requests/:id/assign` | `listings.manage` | `{ "lawyerId": "user-uuid" }` |
| `PATCH` | `/search-requests/:id` | `listings.manage` | `{ "status": "GELIS_CLEAR", "resultRef": "GELIS-2026-001", "resultSummary": "No encumbrance", "encumbranceFound": false }` |

`status=SUBMITTED` also matches legacy `PENDING` rows. `q` searches the query
text, result reference, requester email and name.

Assigning a lawyer sets `assignedLawyerId`, `assignedAt` and status
`LAWYER_ASSIGNED`.

Recording `GELIS_CLEAR` for a request that has a listing issues the
`GELIS_CONFIRMED` badge when the listing has no badge yet. It never overwrites
an existing `LAWYER_REVIEWED` or `VERIFIED_DATE_STAMPED` badge.

Every admin change is written to the admin activity log.

## What the listing returns

`GET /listings/:id` includes the latest search request and a derived
`verificationStates` object:

```json
{
  "ownerIdVerified": true,
  "sitePlanAndCoordinatesChecked": true,
  "gelisSearchStatus": "GELIS_CLEAR",
  "gelisSearchClear": true,
  "encumbranceFound": false,
  "lawyerReviewed": false,
  "badge": "GELIS_CONFIRMED"
}
```

- `ownerIdVerified` mirrors the landlord ID proof flag.
- `sitePlanAndCoordinatesChecked` is true only when both a Ghana Post GPS
  address and a parcel GeoJSON are present.
- `gelisSearchClear` is false whenever an encumbrance was reported, even if an
  older badge says otherwise.
