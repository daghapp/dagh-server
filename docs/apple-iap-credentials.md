# Apple IAP & App Store Server API — credentials guide

This is the key/credential reference for the backend Apple In-App Purchase
integration. It covers what each value is, where to get it, whether it is secret,
and which endpoints stop working when it is missing.

> Sign in with Apple keys are **different**. This document is only about
> StoreKit 2 / App Store Server API credentials. Do not reuse
> `APPLE_KEY_ID` / `APPLE_PRIVATE_KEY` (Sign in with Apple) for the variables
> below.

---

## 1. Quick reference

| Variable                         | Secret? | Required for                                          | Where it comes from                                                           |
| -------------------------------- | ------- | ----------------------------------------------------- | ----------------------------------------------------------------------------- |
| `APPLE_APP_BUNDLE_ID`            | No      | All Apple IAP requests                                | Xcode target → Signing & Capabilities, or App Store Connect → App Information |
| `APPLE_APP_APPLE_ID`             | No      | Production transaction verification                   | App Store Connect → App Information → **Apple ID** (numeric)                  |
| `APPLE_IAP_ISSUER_ID`            | No*     | Reconciliation / App Store Server API                 | App Store Connect → Users and Access → Integrations → In-App Purchase         |
| `APPLE_IAP_KEY_ID`               | No*     | Reconciliation / App Store Server API                 | Same Integrations page as above                                               |
| `APPLE_IAP_PRIVATE_KEY`          | **Yes** | Reconciliation / App Store Server API (inline option) | The `.p8` file downloaded when the key is created                             |
| `APPLE_IAP_PRIVATE_KEY_PATH`     | **Yes** | Reconciliation / App Store Server API (file option)   | Path to the mounted `.p8` file                                                |
| `APPLE_IAP_ENVIRONMENT`          | No      | Default Server API environment                        | `Production` or `Sandbox`                                                     |
| `APPLE_IAP_ALLOW_SANDBOX`        | No      | Accepting Sandbox purchases                           | Your policy, not an Apple-issued value                                        |
| `APPLE_IAP_ENABLE_ONLINE_CHECKS` | No      | Apple online revocation checks                        | Your policy, not an Apple-issued value                                        |
| `APPLE_APP_STORE_ROOT_CA_PATH`   | No      | Optional root override                                | Only needed during Apple root rotation/testing                                |
| `APPLE_APP_STORE_ROOT_CA`        | No      | Optional inline root override                         | Same as above                                                                 |

\* The issuer ID and key ID are identifiers, not secrets, but treat the whole
credential set as sensitive.

Notes:

- There is **no shared secret** for App Store Server Notifications V2. Apple
  signs the notification payload; the backend verifies Apple's JWS. Do not add
  an `APPLE_SHARED_SECRET` variable.
- The App Store Server API library generates its own JWT/bearer token from the
  `.p8` key. No manually generated token is needed.

---

## 2. Which credentials each feature needs

| Feature                                   | Required credentials                                       |
| ----------------------------------------- | ---------------------------------------------------------- |
| `POST /subscriptions/apple/verify`        | `APPLE_APP_BUNDLE_ID`; `APPLE_APP_APPLE_ID` for Production |
| `POST /subscriptions/apple/restore`       | `APPLE_APP_BUNDLE_ID`; `APPLE_APP_APPLE_ID` for Production |
| `GET /subscriptions/status`               | None for Apple itself (reads the database)                 |
| `POST /subscriptions/apple/notifications` | `APPLE_APP_BUNDLE_ID`; `APPLE_APP_APPLE_ID` recommended    |
| `POST /subscriptions/apple/reconcile`     | Issuer ID + Key ID + `.p8` + environment                   |
| Scheduled reconciliation job              | Same as `/reconcile`                                       |

The notification webhook still works without the Server API credentials. The
API key is only needed when the backend has to ask Apple for the current state
(after a missed notification, a reinstall, or during the scheduled safety net).

---

## 3. Getting each value

### 3.1 Bundle ID — `APPLE_APP_BUNDLE_ID`

1. Open the iOS app in Xcode.
2. Select the app target → **General** → **Identity**.
3. Copy **Bundle Identifier**.
4. Confirm it matches App Store Connect → your app → **App Information** → **Bundle ID**.

For this project:

```dotenv
APPLE_APP_BUNDLE_ID=com.simplymark.diasporansync
```

The backend compares the `bundleId` inside Apple's signed transaction and
notification against this value. A mismatch rejects the request.

### 3.2 Numeric app ID — `APPLE_APP_APPLE_ID`

1. App Store Connect → **Apps** → select the app.
2. **App Information** (under General).
3. Find **Apple ID** — a numeric value such as `6828555692`.
4. Do not confuse it with the bundle ID, the SKU, or the team ID.

```dotenv
APPLE_APP_APPLE_ID=6828555692
```

Apple's official `SignedDataVerifier` requires this value for **Production**
transaction verification. Without it, the backend falls back to its pinned-root
verifier for Production transactions.

### 3.3 In-App Purchase key — issuer ID, key ID, `.p8`

This key authenticates calls to the **App Store Server API** (used by
`/subscriptions/apple/reconcile` and the scheduled reconciliation job).

1. Sign in to [App Store Connect](https://appstoreconnect.apple.com).
2. Go to **Users and Access** → **Integrations**.
3. Open the **In-App Purchase** key section.
4. Click **Generate In-App Purchase Key** (or the `+` button).
5. Give it a name, for example `Diasporan Sync backend`.
6. Copy and save:
   - **Issuer ID** → `APPLE_IAP_ISSUER_ID`
   - **Key ID** → `APPLE_IAP_KEY_ID`
7. Click **Download** to get the `.p8` file.

The `.p8` file can only be downloaded **once**. Store it somewhere safe
immediately.

The key must be generated by an Account Holder or Admin. The generated key has a
`.p8` file whose contents look like:

```
-----BEGIN PRIVATE KEY-----
MIGTAgEAMBMGByqGSM49AgEGCCqGSM49AwEHBHkwdwIBAQQg...
-----END PRIVATE KEY-----
```

Use **either** an inline key **or** a file path, not both:

```dotenv
# Option A — inline PEM. In .env files, keep the newlines as literal \n.
APPLE_IAP_PRIVATE_KEY="-----BEGIN PRIVATE KEY-----\nMIGT...\n-----END PRIVATE KEY-----"

# Option B — preferred in production: mount the .p8 and point at it.
APPLE_IAP_PRIVATE_KEY_PATH=/etc/secrets/AppStoreServerAPIKey.p8
```

If both are present, the inline value wins.

### 3.4 Server API environment — `APPLE_IAP_ENVIRONMENT`

```dotenv
# Production deployment
APPLE_IAP_ENVIRONMENT=Production

# Local/sandbox-only deployment
APPLE_IAP_ENVIRONMENT=Sandbox
```

This is the default environment used for App Store Server API calls. The backend
also remembers the environment that owns each subscription, so a Sandbox
subscription is reconciled against Sandbox even if the default is Production.

### 3.5 Sandbox policy — `APPLE_IAP_ALLOW_SANDBOX`

```dotenv
# Production: reject Sandbox purchases.
APPLE_IAP_ALLOW_SANDBOX=false
```

Set it to `true` only when you intentionally need a Sandbox transaction accepted
by that deployment (TestFlight or App Review against a production backend).
Outside production, the backend accepts Sandbox by default even when this is
unset.

### 3.6 Online checks — `APPLE_IAP_ENABLE_ONLINE_CHECKS`

```dotenv
APPLE_IAP_ENABLE_ONLINE_CHECKS=false
```

When `true`, Apple's official verifier performs online certificate/revocation
checks. Leave it `false` unless you specifically want those checks; a slow Apple
endpoint can otherwise delay purchases.

### 3.7 Trusted root overrides — optional

Apple Root CA - G3 is built into `src/config/apple-iap.ts`, so normally you do
not set either variable.

Only use one of these during an Apple root rotation or for a controlled test:

```dotenv
# Path to a PEM file
APPLE_APP_STORE_ROOT_CA_PATH=/etc/secrets/AppleRootCA-G3.pem

# Or inline PEM (literal \n escapes in .env)
APPLE_APP_STORE_ROOT_CA="-----BEGIN CERTIFICATE-----\n...\n-----END CERTIFICATE-----"
```

An override **replaces** the built-in root, so include every root you need.

---

## 4. Recommended production configuration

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

Do not commit the `.p8` file or an inline private key. Add `*.p8` to
`.gitignore` if it is not already covered.

---

## 5. Sandbox / TestFlight configuration

```dotenv
APPLE_APP_BUNDLE_ID=com.simplymark.diasporansync
APPLE_APP_APPLE_ID=6828555692
APPLE_IAP_ALLOW_SANDBOX=true
APPLE_IAP_ENVIRONMENT=Sandbox

APPLE_IAP_ISSUER_ID=xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx
APPLE_IAP_KEY_ID=XXXXXXXXXX
APPLE_IAP_PRIVATE_KEY_PATH=/etc/secrets/AppStoreServerAPIKey.p8
```

If you are testing Sandbox purchases against a production deployment for App
Review, set `APPLE_IAP_ALLOW_SANDBOX=true` for that review window and revert it
afterward. The backend never accepts Sandbox when the flag is `false`.

---

## 6. Validate the key before deploying

Check the file is a PEM private key:

```bash
head -n 1 /etc/secrets/AppStoreServerAPIKey.p8
# -----BEGIN PRIVATE KEY-----

openssl pkey -in /etc/secrets/AppStoreServerAPIKey.p8 -noout -text >/dev/null \
  && echo "private key is valid"
```

Check the values are loaded (without printing the private key):

```bash
node --input-type=module -e '
  process.loadEnvFile?.(".env");
  const { getAppleIapConfig } = await import("./dist/src/config/apple-iap.js");
  const c = getAppleIapConfig();
  console.log({
    bundleId: c?.bundleId,
    appAppleId: c?.appAppleId,
    serverApi: c?.serverApi
      ? { issuerId: Boolean(c.serverApi.issuerId), keyId: Boolean(c.serverApi.keyId), hasKey: Boolean(c.serverApi.privateKey) }
      : null,
    allowedEnvironments: c?.allowedEnvironments,
  });
'
```

Expected: `bundleId` and `appAppleId` are set, `serverApi.hasKey` is `true`, and
`allowedEnvironments` contains only `Production` in production.

You can also verify through the API after deploying:

```bash
curl -X POST https://api.diasporansync.com/subscriptions/apple/reconcile \
  -H "Authorization: Bearer <user access token>"
```

A response of `APPLE_SERVER_API_NOT_CONFIGURED` means the issuer ID, key ID, or
private key did not load.

---

## 7. App Store Connect notification URL

No key is required for the webhook, but the URL must be configured for both
environments:

- **Production**: `https://api.diasporansync.com/subscriptions/apple/notifications`
- **Sandbox**: `https://api.diasporansync.com/subscriptions/apple/notifications`

In App Store Connect go to the app → **App Information** → **App Store Server
Notifications**, or the app's **General** settings depending on the current
console layout, and select **Version 2**.

Apple retries any non-2xx response. The backend returns 200 for unknown, stale,
or duplicate events and 4xx only for invalid signatures/payloads.

---

## 8. Rotation and security

- Keep the `.p8` on the backend only. Never ship it in the iOS app, admin UI, or
  source control.
- To rotate:
  1. Generate a new In-App Purchase key in App Store Connect.
  2. Deploy the new issuer/key/private-key values.
  3. Confirm reconciliation works.
  4. Revoke the old key in App Store Connect.
- Store production secrets in the platform's secret store (for example Render
  secret files/environment variables), not in `.env` committed to Git.
- If a key leaks, revoke it immediately and deploy a replacement. Existing
  transaction verification is not affected because StoreKit transactions are
  verified with Apple's public certificate chain, not this API key.

---

## 9. Common mistakes

| Symptom                                       | Likely cause                                                                             |
| --------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `APPLE_IAP_NOT_CONFIGURED`                    | `APPLE_APP_BUNDLE_ID` is missing                                                         |
| `INVALID_APPLE_PAYLOAD` / wrong bundle        | Bundle ID does not match the app's bundle identifier                                     |
| Production verification falls back or rejects | `APPLE_APP_APPLE_ID` is missing or wrong                                                 |
| `APPLE_SERVER_API_NOT_CONFIGURED`             | Issuer ID, key ID, or `.p8` did not load                                                 |
| Reconciliation returns 401/403 from Apple     | Wrong key type, revoked key, or wrong issuer ID                                          |
| Sandbox purchase rejected in production       | `APPLE_IAP_ALLOW_SANDBOX=false`                                                          |
| Notifications never arrive                    | Notification URL is wrong, V2 is not selected, or the endpoint is not publicly reachable |
| Inline key parse failure                      | `.env` contains real newlines instead of `\n`, or quotes/indentation were copied         |
| Using Sign in with Apple key                  | Different key type — generate an **In-App Purchase** key instead                         |
