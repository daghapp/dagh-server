# Service Intake Workflow (Community Module)

Backend for Community Module CTA intakes routed to SDR Global staff.

## Endpoints

### Client (auth required)
- `POST /intakes` — submit an intake form.
- `GET /intakes/mine` — list my intakes (staff notes hidden).
- `GET /intakes/:id` — get my intake (staff/admin can view any).

### Admin / SDR staff (auth required; `ADMIN` or `SDR_STAFF`)
- `GET /admin/intakes` — list/filter intakes (`product`, `status`, `limit`, `offset`).
- `GET /admin/intakes/:id` — intake detail + audit trail.
- `PATCH /admin/intakes/:id/status` — update status / assignment / fee / linked inquiry.

## Products / required payload fields

`product` is one of: `RENTAL`, `LAND_PURCHASE`, `EVISA`, `LAND_TITLE_VERIFICATION`.

Common required fields:
- `clientName`, `clientEmail` (also accepts `clientPhone` / `phone`)

Product-specific required fields:
- **RENTAL**: `propertyListingId`, `preferredMoveInDate`, `leaseDuration`, `budget`, `householdGuestCount`, `petParkingAccessibilityNotes?`
- **LAND_PURCHASE**: `plotListingId`, `intendedUse`, `plotSize`, `budgetRange`, `preferredSiteVisitWindow`, `financingPaymentTimeline`
- **EVISA**: `applicantFullName`, `nationality`, `passportNumber`, `passportExpiry`, `purposeOfTravel`, `intendedArrivalDate`, `intendedDepartureDate`, `portOfEntry`, `hostHotelReference?`
- **LAND_TITLE_VERIFICATION**: `propertyRegion`, `propertyDistrict`, `propertyNeighborhood`, `digitalAddressOrCoordinates` (or `digitalAddress`/`coordinates`), `currentSellerOrAgentName?`, `documentUpload?`

Optional common fields: `sourceType`, `sourceRefId` (post/listing ref, auto-attached by CTA), `attachments[]`.

## Behavior

- Creates a `service_intakes` ticket with status `NEW` and generated `ticketId` (`SDR-<PRODUCT>-YYYYMMDD-######`).
- Stores full payload + attachments; generates masked client code (`Client #GH-XXXX`) for shielded handoff.
- Sends structured email to SDR inbox (`SDR_INTAKE_EMAIL` / `SDR_OPERATIONS_EMAIL` / `ADMIN_ALERT_EMAIL` fallback).
- Email subject: `[PRODUCT] | [Listing/Post ID] | [Client Name] | [Region/Date] | [Ticket ID]`.
- Email body includes ticket/timestamp/source/client details/payload/attachments and `NEW – PENDING TRIAGE`.
- Intake creation is not failed if email dispatch fails; failure is audited.

## Status lifecycle

`NEW -> TRIAGED -> FEE_SENT -> ACTIVE -> HANDED_OFF -> COMPLETED / CLOSED`

`FEE_SENT` sets `feeSentAt`; `HANDED_OFF` sets `handedOffAt`; `COMPLETED/CLOSED` set completion timestamps. Staff can store `staffNotes`, fee fields, assignee, and linked `businessInquiryId` (for masked provider handoff cases).

## Notes

- Client contact details are retained in SDR intake records; do not expose to providers/Business App.
- Rentals/Land Purchase may be linked to existing SDR-moderated business inquiry handoff via `businessInquiryId`.
- eVisa and Land Title Verification are direct SDR fulfillment flows (no provider handoff required).
