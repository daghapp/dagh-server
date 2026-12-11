# Apple In-App Purchase (StoreKit 2) — backend & frontend guide

Paid digital memberships sold inside the iOS app must use Apple In-App Purchase
(App Store Guideline 3.1.1). This document is the integration contract: what the
backend already does, what the iOS app must do, and what has to be configured in
App Store Connect.

Physical/person-to-person services (tour bookings) and government fees (visa on
arrival) are exempt under Guideline 3.1.3(e) and keep using Hubtel on iOS. Only
the **membership subscription** is a digital good that must use IAP.

---

## 1. Who does what

| Area | Backend (this repo) | iOS app | App Store Connect |
| --- | --- | --- | --- |
| Product catalog | Maps `MembershipPlan.appleProductId` → tier | Fetches the same product IDs from StoreKit | Defines the subscription products |
| Purchase | Verifies Apple's JWS, checks bundle/environment/account, activates the plan | Runs the StoreKit purchase sheet | Processes the payment |
| Entitlement | Grants the membership and returns `status`/`expiresDate` | Displays the result and refreshes `/membership/my-subscription` | — |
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
   |-- POST /membership/apple/verify { signedTransaction } --->|
   |                            |-- verify JWS chain/signature |
   |                            |-- map productId -> plan      |
   |                            |-- upsert subscription        |
   |<-- 200 { status, expiresDate, plan } ---------------------|
   |-- transaction.finish()     |                              |
   |                            |                              |
   |                            |<-- POST /membership/apple/notifications (renew/refund/expire)
   |                            |-- verify JWS, reconcile -----|
```

The app is not required to be open for renewals, refunds or expiries: Apple
notifies the backend directly.

---

## 3. Backend responsibilities

### 3.1 Already implemented

Routes live in `src/routes/membership.routes.ts`:

- **`POST /membership/apple/verify`** (Bearer)
  - Verifies the StoreKit JWS: ES256 signature, x5c chain anchored to Apple Root
    CA - G3, certificate validity.
  - Rejects wrong `bundleId`, disallowed `environment`, expired/revoked
    transactions, unmapped products and a mismatched `appAccountToken`.
  - Activates/renews the membership idempotently (replaying the same
    transaction is safe).
- **`POST /membership/apple/notifications`** (Apple → server)
  - Verifies the notification JWS and the nested transaction JWS.
  - Handles `SUBSCRIBED`, `DID_RENEW`, `RENEWAL_EXTENDED`, `OFFER_REDEEMED`,
    `DID_CHANGE_RENEWAL_STATUS`, `DID_FAIL_TO_RENEW`, `GRACE_PERIOD_EXPIRED`,
    `EXPIRED`, `REFUND`, `REVOKE`.
  - Ignores out-of-order payloads using Apple's `signedDate`.
  - Returns 200 for unknown/stale events so Apple stops retrying; 400 for an
    invalid signature.

Related code:

| File | Purpose |
| --- | --- |
| `src/helpers/apple-iap.ts` | JWS/chain verification, payload checks, notification state machine |
| `src/config/apple-iap.ts` | Bundle ID, trusted roots, Sandbox policy |
| `src/services/apple-iap.service.ts` | Activation and notification reconciliation |
| `src/modules/membership/membership.controller.ts` | HTTP handlers and error mapping |
| `src/validator/membership-validator.ts` | Request schemas |

### 3.2 Data model

- `MembershipPlan.appleProductId` — unique App Store product → tier mapping.
- `UserSubscription.appleOriginalTransactionId` — set while Apple owns the
  subscription.
- `AppleIapTransaction` — verified transaction ledger (transaction IDs,
  environment, status, expiry, revocation, signedDate, price/currency).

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

The token must be the signed-in user's UUID (the same id the API uses):

```
let options: Set<Product.PurchaseOption> = [
  .appAccountToken(UUID(uuidString: currentUser.id)!)
]
try await product.purchase(options: options)
```

The backend rejects a transaction whose token belongs to another account
(`409 APPLE_TRANSACTION_ACCOUNT_MISMATCH`), which prevents replaying someone
else's purchase. If the token is omitted the backend binds the purchase to the
authenticated caller, but the app should always set it.

### 4.3 Send every transaction to the backend

Call `POST /membership/apple/verify` in three situations:

1. **Right after purchase** (verified transaction).
2. **On `Transaction.updates`** for the lifetime of the app (renewals, purchases
   made on another device, Ask to Buy approvals).
3. **At launch** for every `Transaction.currentEntitlements` entry (restore
   after reinstall/device change). Use `AppStore.sync()` behind a "Restore
   purchases" button.

Only call `transaction.finish()` after the backend returns success (or a
terminal error such as `APPLE_PRODUCT_NOT_MAPPED`), otherwise the transaction
will be re-delivered.

Request:

```http
POST /membership/apple/verify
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
  "expiresDate": "2027-01-10T12:00:00.000Z"
}
```

After success, refresh `GET /membership/my-subscription` so the rest of the app
sees the new tier.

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
- [ ] Keep `APPLE_IAP_ALLOW_SANDBOX=false` in production (set `true` only for
      sandbox testing).
- [ ] Map every sellable product:
      `UPDATE membership_plans SET "appleProductId" = '<product-id>' WHERE code = '<TIER>';`
- [ ] Configure the Server Notifications V2 URL:
      `https://api.diasporansync.com/membership/apple/notifications`.
- [ ] Watch `[APPLE_IAP_*]` logs after release.

### iOS app

- [ ] Add the subscription products to the StoreKit configuration.
- [ ] Set `appAccountToken` on purchase.
- [ ] Send purchases, `Transaction.updates`, and `currentEntitlements` to
      `/membership/apple/verify`.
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
  currently valid; the ES256 signature must match the leaf.
- `bundleId` must equal `APPLE_APP_BUNDLE_ID`.
- `environment` must be `Production` in production unless Sandbox is explicitly
  allowed.
- The plan comes from the database mapping, never from the client.
- The user is the authenticated caller; `appAccountToken` is cross-checked.
- Notifications are matched to the user already linked to the transaction, and
  `signedDate` ordering prevents late events from rolling state backwards.

---

## 7. Testing

```bash
# Backend unit tests (JWS chain, payload validation, notification state machine)
npx vitest run tests/apple-iap.test.ts

# Plus the existing iOS purchase gate
npx vitest run tests/ios-purchase-gate.test.ts
```

End-to-end: use a Sandbox Apple ID on a TestFlight build with
`APPLE_IAP_ALLOW_SANDBOX=true`, buy a product, confirm the verify call activates
the tier, then confirm the renewal/expiry notification appears in App Store
Connect's notification history and updates the subscription.
