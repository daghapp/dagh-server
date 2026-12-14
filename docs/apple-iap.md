# Apple In-App Purchase (StoreKit 2) — backend & frontend guide

Paid digital memberships sold inside the iOS app must use Apple In-App Purchase
(App Store Guideline 3.1.1). This document is the integration contract: what the
backend already does, what the iOS app must do, and what has to be configured in
App Store Connect.

Physical/person-to-person services (tour bookings) and government fees (visa on
arrival) are exempt under Guideline 3.1.3(e) and keep using Hubtel on iOS. Only
the **membership subscription** is a digital good that must use IAP.

For the credential checklist (bundle ID, numeric app ID, In-App Purchase key,
issuer/key IDs, `.p8` storage, and environment rules), see
[`apple-iap-credentials.md`](apple-iap-credentials.md).

---

## 1. Who does what

| Area | Backend (this repo) | iOS app | App Store Connect |
| --- | --- | --- | --- |
| Product catalog | Maps `MembershipPlan.appleProductId` → tier | Fetches the same product IDs from StoreKit | Defines the subscription products |
| Purchase | Verifies Apple's JWS, checks bundle/environment/account, activates the plan | Runs the StoreKit purchase sheet | Processes the payment |
| Entitlement | Grants the membership and returns `status`/`expiresDate` | Displays the result and refreshes `/subscriptions/status` | — |
| Renewals / refunds | Handles App Store Server Notifications V2 | Listens to `Transaction.updates` while running | Sends notifications |
| Cancellation | Refuses (Apple owns it) | Opens the system subscription management screen | Cancels the subscription |
| Restore | Idempotent verify endpoint | Re-sends `Transaction.currentEntitlements` / `AppStore.sync()` | Restores the purchase |

---

## 2. Flow

```
iOS app                      Backend                        Apple
   |                            |                              |
   |-- Product.purchase() ----->|                              |-- payment -->
   |<-- verified transaction ---|                              |
   |                            |                              |
   |-- POST /subscriptions/apple/verify { signedTransaction } ->|
   |                            |-- verify JWS chain/signature |
   |                            |-- map productId -> plan      |
   |                            |-- upsert subscription        |
   |<-- 200 { status, expiresDate, plan } ---------------------|
   |-- transaction.finish()     |                              |
   |                            |                              |
   |                            |<-- POST /subscriptions/apple/notifications (renew/refund/expire)
   |                            |-- verify JWS, reconcile -----|
```

The app is not required to be open for renewals, refunds or expiries: Apple
notifies the backend directly.

---

## 3. Backend responsibilities

### 3.1 Already implemented

The App Store endpoints are mounted both at **`/subscriptions/*`** (the contract
the iOS app should use) and at the legacy **`/membership/apple/*`** paths; both
call the same controller and service, so there is only one entitlement
implementation.

- **`POST /subscriptions/apple/verify`** (Bearer)
  - Verifies the StoreKit JWS: ES256 signature, x5c chain anchored to Apple Root
    CA - G3, certificate validity. Uses Apple's official `SignedDataVerifier`
    when `APPLE_APP_APPLE_ID`/credentials are available.
  - Rejects wrong `bundleId`, disallowed `environment`, expired/revoked
    transactions, unmapped products and a mismatched `appAccountToken`.
  - Activates/renews the membership idempotently (replaying the same
    transaction is safe).
  - Rejects a purchase that would fight an already-live subscription from
    another channel (`409 APPLE_SUBSCRIPTION_CONFLICT`).
- **`GET /subscriptions/status`** (Bearer)
  - Returns the backend's source-of-truth entitlement: premium on/off, tier,
    plan, paid-period end, auto-renew (which may be off while access continues),
    and the latest verified App Store transaction.
  - Returns `appAccountToken`: the user's stable UUID, which the app must pass to
    StoreKit as `appAccountToken`.
- **`POST /subscriptions/apple/restore`** (Bearer)
  - Accepts `{ "signedTransaction": "…" }` or
    `{ "signedTransactions": ["…", "…"] }` from `Transaction.currentEntitlements`
    / `AppStore.sync()`.
  - Verifies every JWS, skips expired/revoked items, applies the active
    transaction with the latest expiry, and records the rest in the ledger.
  - Never accepts a bare transaction ID.
- **`POST /subscriptions/apple/reconcile`** (Bearer)
  - Calls the App Store Server API (`Get All Subscription Statuses`) for the
    user's subscription and applies the verified result. Useful after a missed
    notification or a reinstall. A scheduled job also does this every six hours
    for Apple-owned subscriptions near expiry.
- **`POST /subscriptions/apple/notifications`** (Apple → server)
  - Verifies the notification JWS, the nested transaction JWS and the nested
    renewal-info JWS where present.
  - Handles `SUBSCRIBED`, `DID_RENEW`, `RENEWAL_EXTENDED`, `OFFER_REDEEMED`,
    `DID_CHANGE_RENEWAL_STATUS`, `DID_CHANGE_RENEWAL_PREF`, `DID_FAIL_TO_RENEW`,
    `GRACE_PERIOD_EXPIRED`, `EXPIRED`, `REFUND`, `REVOKE` and `TEST`.
  - Uses Apple's `notificationUUID` as the idempotency key in
    `apple_iap_notifications`; a duplicate is acknowledged without reapplying,
    while a previously FAILED notification is reprocessed on Apple's retry. The
    log row is claimed with a PROCESSING lease so two simultaneous retries
    cannot both apply the same event.
  - Ignores out-of-order payloads by comparing the entitlement end date; a
    REFUND/REVOKE of the latest transaction is always applied even though it
    reuses the original transaction's older `signedDate`, while a refund of an
    older renewal cannot revoke a newer paid period.
  - Returns 200 for unknown/stale events so Apple stops retrying; 400 for an
    invalid signature.

Related code:

| File | Purpose |
| --- | --- |
| `src/helpers/apple-iap.ts` | Pinned-root JWS verification, payload checks, notification/restore state machine |
| `src/helpers/apple-store-server.ts` | Official Apple SignedDataVerifier + App Store Server API client |
| `src/config/apple-iap.ts` | Bundle ID, App Apple ID, roots, Sandbox policy, API credentials |
| `src/services/apple-iap.service.ts` | Activation, restore, status, notification reconciliation |
| `src/modules/membership/membership.controller.ts` | HTTP handlers and error mapping |
| `src/routes/subscriptions.routes.ts` | `/subscriptions/*` App Store contract |
| `src/jobs/apple-subscription-reconcile.ts` | Missed-notification safety net |

### 3.2 Data model

- `MembershipPlan.appleProductId` — unique App Store product → tier mapping.
- `UserSubscription` — records `paymentProvider`, `appleOriginalTransactionId`,
  `appleLatestTransactionId`, `appleProductId`, `appleEnvironment` and
  `appleAppAccountToken` while Apple owns the row.
- `AppleIapTransaction` — verified transaction ledger (transaction IDs,
  environment, status, expiry, revocation, signedDate, appAccountToken, renewal
  state, price/currency). `transactionId` is unique.
- `AppleIapNotification` — append-only notification log keyed by Apple's unique
  `notificationUUID`, with type, subtype, environment, processing status,
  result/error and timestamps.

### 3.3 Ownership rules the backend enforces

While an Apple subscription is active:

- `POST /membership/cancel` → `409 MANAGE_IN_APP_STORE`.
- `POST /membership/subscribe` → `409 SUBSCRIPTION_MANAGED_BY_APP_STORE`
  (a Hubtel checkout cannot overwrite a subscription Apple is still charging).
- The renewal cron skips it; Apple notifications drive renewals.

After expiry/refund the row is released and the user can buy through any channel.

### 3.4 What the backend cannot do

- It cannot cancel or refund an App Store subscription — only Apple/the user can.
- It does not set prices; App Store Connect price tiers are independent of
  `MembershipPlan.price` (which is for Hubtel/web display).
- It cannot grant a plan for a product that is not mapped and active.

### 3.5 Itinerary generation is included with membership

Itinerary generation is a benefit of every active paid tier, whichever channel
originally billed it (App Store, Hubtel or an admin grant). It is not a separate
App Store product.

The iOS app calls `POST /itinerary/:tourRequestId/generate` for every generation
request, including during free mode. The route:

- loads the request scoped to the authenticated owner (`404` otherwise),
- reuses an existing authorised result or a previously recorded grant,
- checks the server-side effective membership, a still-valid paid period (even
  with auto-renew off), server-authorised free-mode access, an admin grant or a
  prior purchase for the same trip,
- records the entitlement source once in `itinerary_access_grants` and runs the
  existing generation pipeline idempotently,
- returns `200 { data: { granted: true, tourRequestId } }`, or
  `403 MEMBERSHIP_REQUIRED` (top-level `code`) when the account needs a plan.

`GET /itinerary/:tourRequestId` is the confirmation read. It returns the plan on
`200`, or `403 PAYMENT_REQUIRED` while generation is pending. Paid
`POST /itinerary/:tourRequestId/payment` is rejected on iOS with
`403 DIGITAL_PURCHASE_REQUIRES_IAP`; free-mode and fee-waived access still pass
because they create no checkout. Platform headers never authorise a grant,
choose a price or establish account ownership.

---

## 4. Frontend (iOS app) responsibilities

### 4.1 Use StoreKit 2, not StoreKit 1 receipts

The snippets below use StoreKit 2's Swift API for clarity. In the React
Native/Expo client, use the equivalent StoreKit 2 wrapper (a native module that
exposes purchase, `jwsRepresentation`, `Transaction.updates` and
`currentEntitlements`) — the contract with the backend is the same.

Purchase with `Product.purchase()`. Handle the `VerificationResult`; send the
server only the verified `jwsRepresentation`:

```
switch result {
case .success(.verified(let transaction)): send(transaction.jwsRepresentation)
case .success(.unverified): show "purchase could not be verified"
case .pending: show "awaiting approval"
case .userCancelled: no-op
}
```

Never send a raw receipt or a client-built JSON claim.

### 4.2 Set `appAccountToken` on every purchase

Fetch the token from `GET /subscriptions/status` (`data.appAccountToken`) or use
the signed-in user's UUID — they are the same stable value:

```
let options: Set<Product.PurchaseOption> = [
  .appAccountToken(UUID(uuidString: currentUser.id)!)
]
try await product.purchase(options: options)
```

The backend rejects a transaction whose token belongs to another account
(`409 APPLE_TRANSACTION_ACCOUNT_MISMATCH`), which prevents replaying someone
else's purchase. If the token is omitted the backend binds the purchase only
when the transaction group is not already linked, but the app should always set
it.

### 4.3 Send every transaction to the backend

Call `POST /subscriptions/apple/verify` in three situations:

1. **Right after purchase** (verified transaction).
2. **On `Transaction.updates`** for the lifetime of the app (renewals, purchases
   made on another device, Ask to Buy approvals).
3. **At launch** for every `Transaction.currentEntitlements` entry, using
   `POST /subscriptions/apple/restore` with the batch. Use `AppStore.sync()`
   behind a "Restore purchases" button.

Only call `transaction.finish()` after the backend returns success (or a
terminal error such as `APPLE_PRODUCT_NOT_MAPPED`), otherwise the transaction
will be re-delivered.

Request:

```http
POST /subscriptions/apple/verify
Authorization: Bearer <access token>
Content-Type: application/json

{ "signedTransaction": "<jwsRepresentation>" }
```

Success (`data`):

```json
{
  "subscriptionId": "…",
  "plan": { "id": "…", "code": "GOLD_INVESTOR", "name": "Gold Investor", "interval": "MONTHLY" },
  "status": "ACTIVE",
  "productId": "app.dagh.membership.gold.monthly",
  "transactionId": "2000000000000001",
  "originalTransactionId": "2000000000000001",
  "environment": "Production",
  "expiresDate": "2027-01-10T12:00:00.000Z",
  "appAccountToken": "…"
}
```

After success, refresh `GET /subscriptions/status` so the rest of the app sees
the new tier and auto-renew state.

Restore request:

```http
POST /subscriptions/apple/restore
Authorization: Bearer <access token>
Content-Type: application/json

{ "signedTransactions": ["<jwsRepresentation>", "<jwsRepresentation>"] }
```

### 4.4 Error handling

| Backend code | HTTP | App behaviour |
| --- | --- | --- |
| `APPLE_IAP_NOT_CONFIGURED` | 503 | "Purchases are temporarily unavailable" (retry later) |
| `INVALID_APPLE_SIGNATURE` | 400 | Do not finish; log and retry on next launch |
| `INVALID_APPLE_PAYLOAD` | 400 | Show support message; do not finish silently |
| `APPLE_TRANSACTION_ACCOUNT_MISMATCH` | 409 | "This purchase belongs to another account" |
| `APPLE_PRODUCT_NOT_MAPPED` | 422 | "This plan is not available right now" |
| `APPLE_TRANSACTION_EXPIRED` | 409 | Treat as expired; refresh subscription |
| `APPLE_TRANSACTION_REVOKED` | 409 | Treat as refunded; refresh subscription |
| `APPLE_TRANSACTION_ALREADY_LINKED` | 409 | "This purchase is already linked to another account" |
| `APPLE_SUBSCRIPTION_CONFLICT` | 409 | "You already have an active subscription" (refresh status) |

### 4.5 Never open a Hubtel checkout on iOS for a membership

The backend returns `403 DIGITAL_PURCHASE_REQUIRES_IAP` for paid plans on iOS.
The app should show the StoreKit products (or a "manage on the web" message),
never a Hubtel redirect.

### 4.6 Cancellation and management

There is no cancel button for App Store subscriptions in the app. Use
`AppStore.showManageSubscriptions(in:)` (iOS 15+) or link to
`https://apps.apple.com/account/subscriptions`. The backend will return
`409 MANAGE_IN_APP_STORE` if the app calls `/membership/cancel`.

### 4.7 Product IDs

The app must use exactly the product IDs configured in App Store Connect and
mapped in `MembershipPlan.appleProductId`. Keep them in one shared constant/list
on both sides; a mismatch surfaces as `422 APPLE_PRODUCT_NOT_MAPPED`.

---

## 5. App Store Connect & deployment checklist

### Backend

- [ ] Apply the migration: `npm run db:migrate:deploy`.
- [ ] Set `APPLE_APP_BUNDLE_ID` to the app's bundle identifier.
- [ ] Set `APPLE_APP_APPLE_ID=6828555692` (required for Production verification).
- [ ] Generate an In-App Purchase key in App Store Connect → Users and Access →
      Integrations and set `APPLE_IAP_ISSUER_ID`, `APPLE_IAP_KEY_ID`, and either
      `APPLE_IAP_PRIVATE_KEY` or `APPLE_IAP_PRIVATE_KEY_PATH` (the `.p8` must
      stay on the backend only).
- [ ] Set `APPLE_IAP_ENVIRONMENT=Production` in production (or `Sandbox` for a
      sandbox-only deployment).
- [ ] Keep `APPLE_IAP_ALLOW_SANDBOX=false` in production (set `true` only for
      sandbox testing).
- [ ] Map every sellable product:
      `UPDATE membership_plans SET "appleProductId" = '<product-id>' WHERE code = '<TIER>';`
- [ ] Configure the Server Notifications V2 URL for both Production and Sandbox:
      `https://api.diasporansync.com/subscriptions/apple/notifications`.
- [ ] Watch `[APPLE_IAP_*]` and `[Apple Reconciliation]` logs after release.

### iOS app

- [ ] Add the subscription products to the StoreKit configuration.
- [ ] Set `appAccountToken` on purchase (from `GET /subscriptions/status`).
- [ ] Send purchases and `Transaction.updates` to
      `/subscriptions/apple/verify`.
- [ ] Send `currentEntitlements` to `/subscriptions/apple/restore`.
- [ ] Refresh `/subscriptions/status` after purchase/restore and at launch.
- [ ] Finish transactions only after backend success.
- [ ] Hide/redirect Hubtel membership checkout on iOS.
- [ ] Add "Restore purchases" and "Manage subscription" actions.
- [ ] Handle the error codes above with user-facing messages.

### App Store Connect

- [ ] Create the auto-renewable subscription group and products.
- [ ] Add the notification URLs for both Production and Sandbox.
- [ ] Include a reviewer note explaining that memberships are bought via IAP
      and that account deletion is available in-app.

---

## 6. Security model

- Chain must terminate at **Apple Root CA - G3**; all certificates must be
  currently valid; the ES256 signature must match the leaf. StoreKit transaction
  JWS is also checked by Apple's official `SignedDataVerifier` when configured.
- `bundleId` must equal `APPLE_APP_BUNDLE_ID`; Production also requires the
  numeric `APPLE_APP_APPLE_ID`.
- `environment` must be `Production` in production unless Sandbox is explicitly
  allowed.
- The plan comes from the database mapping, never from the client.
- The user is the authenticated caller; `appAccountToken` is cross-checked. A
  transaction already linked to another account cannot be claimed by submitting
  its JWS.
- Restore accepts signed transactions only — never a bare transaction ID — and
  applies the active transaction with the latest expiry.
- A live subscription from another payment channel, or a different App Store
  subscription group, cannot be overwritten by a new purchase
  (`APPLE_SUBSCRIPTION_CONFLICT`).
- Notifications are matched to the user linked to the transaction (or the user
  in `appAccountToken`). A late renewal cannot shorten a live paid period, and a
  refund of an older renewal cannot revoke a newer one; a refund/revocation of
  the current transaction is always applied. An event for a different App Store
  group (or a live non-Apple subscription) cannot overwrite the entitlement.
- `notificationUUID` is unique in `apple_iap_notifications`; duplicates are
  acknowledged, while failed notifications are retried idempotently.

---

## 7. Testing

```bash
# Backend unit tests (JWS chain, payload validation, notification state machine,
# grace-period and restore selection rules)
npx vitest run tests/apple-iap.test.ts

# Plus the existing iOS purchase gate
npx vitest run tests/ios-purchase-gate.test.ts
```

Sandbox checklist:

1. Set `APPLE_IAP_ALLOW_SANDBOX=true` and `APPLE_IAP_ENVIRONMENT=Sandbox`.
2. Buy a product with a Sandbox Apple ID on TestFlight; confirm verify activates
   the tier and `GET /subscriptions/status` reports `isPremium: true`.
3. Replay the same transaction → 200, no duplicate ledger row.
4. Replay `currentEntitlements` through `/subscriptions/apple/restore` →
   `restored: true`, same entitlement.
5. Turn off auto-renew → status shows `autoRenew: false` while `isPremium`
   stays true until `endDate`.
6. Use App Store Connect's notification test + renewal/expiry/refund events;
   check `apple_iap_notifications.processingStatus`.
7. Replay the same notification UUID → `DUPLICATE_NOTIFICATION`, no state change.
8. Submit an expired/revoked transaction and a wrong product/bundle/env → all
   rejected.
