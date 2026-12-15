# Apple In-App Purchase (IAP) — Environment Keys

Quick reference for the backend Apple IAP (StoreKit 2) configuration.
For the full credential walkthrough see
[`apple-iap-credentials.md`](./apple-iap-credentials.md); for the feature
overview see [`apple-iap.md`](./apple-iap.md).

> These are **not** the Sign in with Apple keys. Do not reuse
> `APPLE_KEY_ID` / `APPLE_PRIVATE_KEY` here.

## Keys

| Variable                         | Secret? | Required for                                                        |
| -------------------------------- | ------- | ------------------------------------------------------------------- |
| `APPLE_APP_BUNDLE_ID`             | No      | All Apple IAP requests (must match the iOS app bundle)               |
| `APPLE_APP_APPLE_ID`              | No      | Production transaction verification & notifications                 |
| `APPLE_IAP_ISSUER_ID`             | No*     | Reconciliation / App Store Server API                               |
| `APPLE_IAP_KEY_ID`                | No*     | Reconciliation / App Store Server API                               |
| `APPLE_IAP_PRIVATE_KEY`           | **Yes** | Server API (inline PEM option)                                       |
| `APPLE_IAP_PRIVATE_KEY_PATH`      | **Yes** | Server API (mounted `.p8` file option)                               |
| `APPLE_IAP_ENVIRONMENT`           | No      | Default Server API environment (`Production` or `Sandbox`)           |
| `APPLE_IAP_ALLOW_SANDBOX`         | No      | Accepting Sandbox purchases (default `false`)                        |
| `APPLE_IAP_ENABLE_ONLINE_CHECKS`  | No      | Apple online revocation checks (default `false`)                     |
| `APPLE_APP_STORE_ROOT_CA_PATH`    | No      | Optional root override (Apple Root CA - G3 is built in)              |
| `APPLE_APP_STORE_ROOT_CA`         | No      | Optional inline root override                                       |

\* Identifiers, not secrets, but treat the whole credential set as sensitive.

## Where to get the values

- **`APPLE_APP_BUNDLE_ID`** — Xcode: app target → General → Identity → Bundle Identifier.
- **`APPLE_APP_APPLE_ID`** — App Store Connect → App → App Information → Apple ID (numeric, e.g. `6828555692`).
- **`APPLE_IAP_ISSUER_ID` / `APPLE_IAP_KEY_ID` / `.p8`** — App Store Connect → Users and Access → Integrations → In-App Purchase → generate a key. The `.p8` can only be downloaded once, so store it safely.

## Recommended production configuration

```dotenv
# App identity
APPLE_APP_BUNDLE_ID=com.simplymark.diasporansync
APPLE_APP_APPLE_ID=6828555692

# StoreKit verification policy
APPLE_IAP_ALLOW_SANDBOX=false
APPLE_IAP_ENABLE_ONLINE_CHECKS=false

# App Store Server API (keep the .p8 outside the repository)
APPLE_IAP_ISSUER_ID=xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx
APPLE_IAP_KEY_ID=XXXXXXXXXX
APPLE_IAP_PRIVATE_KEY_PATH=/etc/secrets/AppStoreServerAPIKey.p8
APPLE_IAP_ENVIRONMENT=Production
```

## Which features need what

| Feature                                   | Required credentials                                       |
| ----------------------------------------- | ---------------------------------------------------------- |
| `POST /subscriptions/apple/verify`        | `APPLE_APP_BUNDLE_ID`; `APPLE_APP_APPLE_ID` for Production  |
| `POST /subscriptions/apple/restore`       | `APPLE_APP_BUNDLE_ID`; `APPLE_APP_APPLE_ID` for Production  |
| `POST /subscriptions/apple/notifications` | `APPLE_APP_BUNDLE_ID`; `APPLE_APP_APPLE_ID` recommended     |
| `POST /subscriptions/apple/reconcile`     | Issuer ID + Key ID + `.p8` + environment                    |
| Scheduled reconciliation job              | Same as `/reconcile`                                       |

## Notes

- **No shared secret**: App Store Server Notifications V2 are signed by Apple
  and verified server-side. Do not add `APPLE_SHARED_SECRET`.
- **No manual JWT**: the App Store Server API library generates its own token
  from the `.p8` key.
- **Inline vs file key**: `APPLE_IAP_PRIVATE_KEY` wins if both are set. Inline
  PEMs in `.env` must use literal `\n`, not real newlines.
- **Never commit** the `.p8` file or an inline private key. Keep them in the
  deployment secret store.
- **Sandbox**: accepted outside production by default; in production set
  `APPLE_IAP_ALLOW_SANDBOX=true` only for TestFlight / App Review windows, then
  revert.
- **Webhook URL** must be configured in App Store Connect for both Production
  and Sandbox:
  `https://api.diasporansync.com/subscriptions/apple/notifications` (Version 2).

## Common errors

| Symptom                                       | Likely cause                                    |
| --------------------------------------------- | ----------------------------------------------- |
| `APPLE_IAP_NOT_CONFIGURED`                    | `APPLE_APP_BUNDLE_ID` is missing                 |
| `INVALID_APPLE_PAYLOAD` / wrong bundle         | Bundle ID does not match the app's bundle        |
| Production verification rejects               | `APPLE_APP_APPLE_ID` is missing or wrong         |
| `APPLE_SERVER_API_NOT_CONFIGURED`             | Issuer ID, Key ID, or `.p8` did not load         |
| Sandbox purchase rejected in production       | `APPLE_IAP_ALLOW_SANDBOX=false`                  |
| Notifications never arrive                    | Wrong URL, V2 not selected, endpoint unreachable |
