# e-Visa Intake Workflow (App → SDR Global)

This document maps the operational e-Visa workflow to the backend implementation. It replaces the retired legacy Visa on Arrival intake (`/visa-requests`, removed) with the Service Intake e-Visa flow.

## 1. End-to-end flow

1. **App discovery & selection** — user opens the e-Visa section in the app (replaces legacy Visa on Arrival intake).
2. **Application submission (in-app form)** — app collects required fields, uploads passport/travel documents, then submits to the backend.
3. **Auto-forward to SDR Global email** — backend creates a `ServiceIntake` ticket (`product=EVISA`), stores the payload/attachment URLs, and emails the SDR operations inbox with a standardized subject/body.
4. **Staff triage & verification** — SDR Global staff audits documents in the inbox/ticket, confirms passport validity and travel details, and contacts the applicant for missing items.
5. **Fee & payment processing** — staff sends official SDR Global e-Visa facilitation/service fee instructions to the client (outside the app payment flow).
6. **e-Visa filing & tracking** — after payment/docs are verified, staff files the e-Visa through the official channel and updates ticket status.
7. **Approval & delivery** — staff emails the approved e-Visa confirmation and arrival briefing to the applicant.

## 2. API mapping

| Workflow step                 | Backend                                                                                                                        |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Submit e-Visa application     | `POST /intakes` (authenticated). Body: `{ "product": "EVISA", "sourceType": "APP_EVISA_MODULE", "payload": { ...fields... } }` |
| List my submissions           | `GET /intakes/mine?product=EVISA` (authenticated)                                                                              |
| Get one submission            | `GET /intakes/:id` (owner or SDR/admin staff)                                                                                  |
| Staff list tickets            | `GET /admin/intakes?product=EVISA&status=NEW` (SDR staff/admin)                                                                |
| Staff update status/notes/fee | `PATCH /admin/intakes/:id/status` (SDR staff/admin)                                                                            |

### Submission payload (EVISA)

Applicant details:

- `applicantFullName` (required) — full name matching passport
- `nationality` (required)
- `dateOfBirth` (required)
- `gender` (required)
- `email` (optional; falls back to `clientEmail`)
- `phoneWhatsApp` (optional; falls back to `clientPhone`/`phone`)

Passport details:

- `passportNumber` (required)
- `passportIssueDate` (required)
- `passportExpiry` (required) — must be valid at least 6 months from intended arrival (staff verifies)
- `passportIssuingCountry` (required)

Travel details:

- `purposeOfTravel` (required) — Tourism / Business / Family / Event
- `intendedArrivalDate` (required)
- `intendedDepartureDate` (required)
- `portOfEntry` (required, e.g. Kotoka International Airport)
- `flightDetails` (optional)

Accommodation / host:

- `accommodationOrHost` or `hostHotelReference` (optional summary)
- `hotelName` / `hotelAddress` / `hostContactDetails` (optional structured fields)

Uploads (URLs returned by the existing upload endpoint, or external URLs):

- `passportBioDataPageUrl` (passport bio-data page)
- `passportPhotoUrl` (passport-sized photograph)
- `returnTicketOrItineraryUrl` (optional)
- `invitationOrHostLetterUrl` (optional)
- `attachments` (optional string array) — any extra document URLs

Common intake fields also accepted at top level: `clientName`, `clientEmail`, `clientPhone`.

## 3. Auto-forwarded email (SDR Global)

- **Destination inbox:** `SDR_INTAKE_EMAIL` (fallback: `SDR_OPERATIONS_EMAIL`, then `ADMIN_ALERT_EMAIL`) from environment.
- **Subject:** `EVISA | <Ticket ID> | <Applicant Full Name> | <Arrival Date>`
  - Example: `EVISA | EV-2027-0104 | Kwame Mensah | 2027-02-15`
- **Ticket ID:** `EV-<YYYY>-<NNNN>` (unique, DB-enforced).
- **Body includes:** ticket ID, submission timestamp, source (`App – e-Visa Module (formerly Visa on Arrival)`), structured applicant/passport/travel/host data, attachment links, status `NEW – PENDING TRIAGE`.
- **Audit:** intake creation and email send/failure are recorded in `service_intake_audits`.

## 4. Status tracking

Spec stages:

`NEW (Email Received) → DOCS VERIFIED → FEE PAID → SUBMITTED → APPROVED / ISSUED → CLOSED`

Supported `ServiceIntakeStatus` values (enum): `NEW`, `TRIAGED`, `DOCS_VERIFIED`, `FEE_SENT`, `ACTIVE`, `SUBMITTED`, `HANDED_OFF`, `APPROVED`, `ISSUED`, `COMPLETED`, `CLOSED`.

Recommended e-Visa mapping:

- NEW = email received / pending triage
- DOCS_VERIFIED = documents audited and complete
- FEE_SENT = fee instructions issued
- SUBMITTED = e-Visa application filed
- APPROVED / ISSUED = approved e-Visa delivered
- CLOSED = closed

Legacy/general statuses (`TRIAGED`, `ACTIVE`, `HANDED_OFF`, `COMPLETED`) remain available for other service-intake products.

## 5. SDR Global staff actions

1. **Acknowledge receipt** — reply to applicant confirming receipt and share Ticket ID.
2. **Document audit** — verify passport has >= 6 months validity from intended arrival, names/numbers/dates match, photo/supporting docs are legible. Request replacements before invoicing/filing if missing.
3. **Send fee instructions** — issue SDR Global e-Visa service/processing fee invoice directly to applicant.
4. **Submit e-Visa application** — after payment confirmed and docs cleared, submit and log reference in tracker.
5. **Track & update status** — move ticket through stages and keep applicant informed.
6. **Deliver final e-Visa** — forward approved e-Visa confirmation PDF and arrival briefing (printed copy, yellow fever certificate reminder, entry details).

## 6. Code/config touchpoints

- `src/modules/service-intake/service-intake.service.ts` — EVISA validation, ticket/subject generation, SDR email forwarding, status flow.
- `src/modules/service-intake/service-intake.controller.ts` — client/admin intake handlers.
- `src/modules/service-intake/service-intake.routes.ts` / `admin-service-intake.routes.ts` — routes mounted at `/intakes` and `/admin/intakes`.
- `prisma/schema.prisma` — `ServiceIntake`, `ServiceIntakeAudit`, `ServiceIntakeStatus`, `ServiceIntakeProduct`.
- `src/config/resend.config.js` — email transport (Resend).
- Uploads: existing image/video/document upload endpoints return URLs to include in `attachments`/document fields.

## 7. Environment / ops notes

- Set `SDR_INTAKE_EMAIL` (preferred) to the SDR Global e-Visa operations inbox. Fallbacks: `SDR_OPERATIONS_EMAIL`, `ADMIN_ALERT_EMAIL`.
- `RESEND_API_KEY` must be configured for auto-forwarding.
- Schema change adds EVISA statuses; run Prisma migration/generate before deploying status updates that use new enum values.
- Legacy `/visa-requests` routes remain retired; do not reintroduce the old VOA payment/callback flow.
