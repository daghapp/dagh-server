# App Store Review Remediation

Status of the five rejection risks raised for the iOS build, mapped to this
backend repo. Each finding has an owner, the exact server-side change (if any),
what still has to happen in the app, and an acceptance check.

| #   | Finding                                           | Guideline                       | Backend                                                | App                                        | Blocking?          |
| --- | ------------------------------------------------- | ------------------------------- | ------------------------------------------------------ | ------------------------------------------ | ------------------ |
| 1   | Memberships sold through external Hubtel checkout | 3.1.1 (3.1.3(e) for tours/visa) | **Done** — iOS paid-tier gate + StoreKit 2 verification/notifications | Use StoreKit 2 or hide iOS purchase | Yes                |
| 2   | Apple Sign In returns 503                         | 4.8                             | **Done** — inline `.p8` support; config still required | Keep Apple button visible                  | Yes, until env set |
| 3   | OAuth-only users cannot delete account            | 5.1.1(v)                        | **Already compliant**                                  | Expose in-app delete                       | No                 |
| 4   | 1024×1024 marketing icon has transparency         | 2.3.1 / ASC validation          | N/A (no assets in repo)                                | Re-export opaque PNG                       | Yes                |
| 5   | Cold starts during review (former Render host)    | Review reliability (F-025)      | **Mitigated** — health check + keep-alive              | None                                       | Yes, until warmed  |

---

## 1. Guideline 3.1.1 — external checkout for digital memberships

Memberships are digital goods consumed in the app. Selling them through Hubtel's
hosted checkout inside an iOS app is the violation. Physical/person-to-person
services (tours) and government fees (visa-on-arrival) are the 3.1.3(e)
exception; do not use that exception for membership tiers.

### Backend behavior (implemented)

`POST /membership/subscribe` now rejects a **paid** membership for clients that
declare `platform=ios`, unless the deployment has Apple's External Purchase Link
entitlement:

```http
403
{
  "success": false,
  "error": {
    "code": "DIGITAL_PURCHASE_REQUIRES_IAP",
    "message": "Digital memberships on iOS must be purchased through Apple In-App Purchase."
  }
}
```

The client declares its platform with either:

- `X-Client-Platform: ios` (preferred), or
- `"platform": "ios"` in the subscribe body.

A User-Agent fallback catches iOS clients that set neither. Free plans and
fee-waived/admin-comped accounts are unaffected, as are Android and web. The
same gate is applied to `POST /payment/initialize` when its raw `targetType` is
`MEMBERSHIP_SUBSCRIPTION`, and to `POST /payment/apple-pay` (when its
`targetType` is `MEMBERSHIP_SUBSCRIPTION`) and `POST /payment/subscription`
(which exists only to create a paid membership invoice), so none of the payment
endpoints can be used to bypass the membership route.

Relevant code:

- `src/helpers/client-platform.ts` — detection and policy.
- `src/services/membership.service.ts` — gate before any payment row or Hubtel call.
- `src/modules/membership/membership.controller.ts` — 403 mapping and logging.
- `src/modules/payment-management/payment.controller.ts` — same gate on the
  generic payment-initialize path.
- `src/validator/membership-validator.ts` — optional `platform` fallback.

Configuration:

```bash
# Default. Paid digital memberships are blocked on iOS.
IOS_EXTERNAL_DIGITAL_PURCHASES=false

# Only for builds shipping Apple's External Purchase Link entitlement.
IOS_EXTERNAL_DIGITAL_PURCHASES=true
```

### App work still required

Pick one:

1. **Recommended for review:** hide paid membership purchase on iOS while
   keeping the plans visible as informational, or route iOS users to a message
   that memberships are managed on the web. Free membership remains available.
2. Implement StoreKit 2 for the paid tiers and verify the transaction
   server-side before activating the subscription row. **The backend half is
   implemented**: `POST /subscriptions/apple/verify` verifies the signed
   transaction and activates the plan, `POST /subscriptions/apple/restore`
   restores `currentEntitlements`, `GET /subscriptions/status` is the entitlement
   source of truth, and `POST /subscriptions/apple/notifications` handles
   renewals/refunds/expiries. The app still has to purchase through StoreKit,
   set `appAccountToken`, and send the JWS. See `docs/apple-iap.md`.
3. Use Apple's External Purchase Link entitlement where the storefront permits
   it, then set `IOS_EXTERNAL_DIGITAL_PURCHASES=true` and document the reviewer
   path.

Do **not** ship an iOS build that ignores the 403 and still opens a Hubtel
checkout — the gate is server-side, so a stale client will simply show an error.

### Acceptance

- On an iOS client, `POST /membership/subscribe` for any plan with `price > 0`
  returns 403 with `DIGITAL_PURCHASE_REQUIRES_IAP`.
- On an iOS client, a paid `POST /itinerary/:tourRequestId/payment` also returns
  403 `DIGITAL_PURCHASE_REQUIRES_IAP`; free-mode and fee-waived requests still
  return without a checkout.
- `POST /itinerary/:tourRequestId/generate` returns `200 granted: true` for an
  entitled member (or free mode), and `403 MEMBERSHIP_REQUIRED` for a nonmember.
  Retrying it does not enqueue a second generation.
- The same request with `X-Client-Platform: android` (or web) reaches checkout.
- `GET /membership/plans` and free-plan activation still work on iOS.
- Reviewer notes explain where memberships are purchased, if hidden on iOS.
- A StoreKit 2 purchase posted to `POST /subscriptions/apple/verify` activates
  the plan mapped to the product ID, and a replay is idempotent.
- `POST /subscriptions/apple/notifications` with a valid Apple payload renews or
  expires the subscription; a stale payload does not roll it back. Duplicate
  notification UUIDs are acknowledged without reapplying.

---

## 2. Guideline 4.8 — Sign in with Apple

The backend implements the full Apple OAuth round-trip. `/auth/apple` returning
503 is the intended guard when credentials are missing, not a code defect.
Google/Facebook cannot remain without Apple under 4.8.

### Backend change (implemented)

`GET /auth/apple` now redirects to Apple with the backend HTTPS callback
(`redirect_uri=https://api.diasporansync.com/auth/apple/callback`) and
`response_mode=form_post`. The app deep link is never sent to Apple. The POST
callback validates signed stateless state, exchanges the code, verifies the
`id_token` against Apple's JWKS, and returns tokens in the app URL fragment.

The private key may be supplied either way:

```bash
# Render-friendly: paste the .p8, newlines as \n
APPLE_PRIVATE_KEY="-----BEGIN PRIVATE KEY-----\n...\n-----END PRIVATE KEY-----"

# Or a file mounted on the host
APPLE_PRIVATE_KEY_PATH=/etc/secrets/AuthKey_<keyid>.p8
```

Inline wins when both are set. A path that does not exist is treated as
unconfigured, so `/auth/apple` keeps returning an honest 503 instead of failing
later at the callback. See `src/config/apple.ts`.

### Deployment checklist

- [ ] `APPLE_CLIENT_ID` — Services ID (not the app bundle ID).
- [ ] `APPLE_TEAM_ID` — 10-character Team ID.
- [ ] `APPLE_KEY_ID` — 10-character Key ID from the `.p8` filename.
- [ ] `APPLE_PRIVATE_KEY` **or** a valid `APPLE_PRIVATE_KEY_PATH`.
- [ ] `APPLE_CALLBACK_URL=https://<host>/auth/apple/callback` (HTTPS only; non-HTTPS values fall back to the default API callback).
- [ ] `APP_OAUTH_REDIRECTS=diasporansync:///oauth`.
- [ ] Services ID has Sign in with Apple enabled and the callback URL saved
      (Apple requires re-entering the URL on first save).
- [ ] App's Apple button stays visible; removing it while Google/Facebook exist
      is a 4.8 violation.

### Acceptance

```bash
curl -si "$API_URL/auth/apple?redirect=diasporansync:///oauth" | head -20
# Expect 302 to appleid.apple.com with redirect_uri=https://api.diasporansync.com/auth/apple/callback
# and response_mode=form_post plus state= and nonce= parameters.
# 503 means configuration is still incomplete.
```

Then complete a real device login and confirm the app receives
`diasporansync:///oauth#accessToken=...&refreshToken=...&provider=apple`.

---

## 3. Guideline 5.1.1(v) — account deletion

Already compliant in the current backend. `DELETE /profile/account` deletes an
OAuth-only account on authentication alone; a password is required only when the
account actually has one (`src/modules/profile-management/account-profile.controller.ts`).

- [ ] The iOS app exposes account deletion in-app (not only a web link).
- [ ] The flow does not prompt Google/Facebook/Apple users for a password.
- [ ] Users are told what is deleted; the server hard-deletes owned rows.

### Sign in with Apple token revocation (implemented)

5.1.1(v) also expects apps using Sign in with Apple to revoke the user's Apple
tokens when the account is deleted. The backend now:

- stores Apple's stable `sub` in `users.appleId` and resolves accounts by it
  (`src/modules/authentication/apple-identity.ts`);
- stores the refresh token encrypted with `PAYMENT_GATEWAY_ENCRYPTION_KEY`;
- calls `https://appleid.apple.com/auth/revoke` during self-service deletion
  (`src/services/apple-token.service.ts`).

Revocation is triggered for any account that holds an Apple refresh token,
including accounts originally created through Google/Facebook and later linked
to Apple (previously only native `ICLOUD` accounts were revoked). Revocation is
best-effort: if Apple is unavailable or encryption is not configured, deletion
still completes and the failure is logged. Set
`PAYMENT_GATEWAY_ENCRYPTION_KEY` in every environment where revocation should be
available.

---

## 4. Marketing icon transparency

No app assets live in this backend repo. The fix is in the app project:

- Export the 1024×1024 marketing icon as PNG **without an alpha channel**.
  Flatten onto the intended background colour before export; do not simply
  remove the alpha checkbox after export.
- Verify:

```bash
file icon-1024.png          # should say "PNG image data, 1024 x 1024, 8-bit/color RGB"
identify -format '%[channels]\n' icon-1024.png
# Expect srgb (no "a" channel), e.g. "srgb" not "srgba".
```

- Upload again in App Store Connect and confirm the icon preview shows no
  checkerboard/black background.

---

## 5. F-025 — Cold starts during review

### Resolution

Production moved from Render's free tier to an always-on Hostinger VPS, so the
instance no longer spins down. `GET /health` stays DB-free and backs the
container health check and the deploy script's post-deploy check.
`.github/workflows/keepalive.yml` still pings it every 5 minutes as a coarse
uptime check.

### Acceptance

- `curl -w '%{time_total}\n' "$API_URL/health"` returns 200 in under ~2 seconds
  from cold after a warm-up.
- `docker ps` on the VPS shows `dagh-server` as `healthy`.
- The app's first request during review does not hit a cold-start timeout.

---

## Test coverage added

```bash
npx vitest run tests/ios-purchase-gate.test.ts tests/apple-signin-config.test.ts tests/apple-oauth-state.test.ts tests/apple-oauth-service.test.ts
npm run lint
npx tsc --noEmit
```

- `tests/ios-purchase-gate.test.ts` — platform detection and the 3.1.1 policy.
- `tests/apple-iap.test.ts` — StoreKit 2 JWS chain/signature verification,
  transaction payload checks and notification state transitions.
- `tests/apple-signin-config.test.ts` — inline key, path key, missing-key, and
  HTTPS callback fallback behavior.
- `tests/apple-oauth-state.test.ts` — signed stateless state, allowlisted app
  redirects, and fragment callback URLs.
- `tests/apple-oauth-service.test.ts` — authorize URL sends the backend HTTPS
  callback and `form_post`.
- `tests/apple-identity.test.ts` — Apple `sub` lookup, email linking, conflict
  and missing-email refusal.
- `tests/apple-token.test.ts` — encrypted token storage and revocation call.
- Existing `tests/delete-account-validator.test.ts` and
  `tests/delete-account-restrict-fks.test.ts` cover OAuth-only deletion.

---

## 16 December 2026 review

A second readiness pass flagged four issues as likely rejections on their own.
Only the backend-owned parts are recorded here.

| #   | Finding                                                | Guideline          | Backend                                                                              | App                                                          |
| --- | ------------------------------------------------------ | ------------------ | ------------------------------------------------------------------------------------ | ------------------------------------------------------------ |
| 1   | Community videos locked behind a YouTube subscription   | 3.2.2              | **Done** — iOS clients exempt from the subscription gate                             | Stop rendering the lock on iOS                               |
| 2   | No 18+ check for dating, chat and calls                  | 1.2 / 2.3.8 / 5.1.1 | **Done** — 18+ enforced at signup and on dating/chat/call routes and call signaling  | Block under-18 dates in the pickers; set the 18+ age rating  |
| 3   | Ethnicity required at signup                            | 5.1.1              | **Already compliant** — `ethnicity` is optional in `registrationSchema`              | Make the field optional in `signup.tsx`                       |
| 4   | Generic photo-library permission text                   | 5.1.1              | N/A (no app manifest in this repo)                                                    | Add `NSPhotoLibraryUsageDescription` in `app.json`           |

### 1. Community subscription gate on iOS (3.2.2)

Locking video content behind "subscribe on YouTube" requires an action outside
the app. `isChannelSubscriptionGateRequired()` in
`src/helpers/client-platform.ts` now exempts iOS clients (detected from
`X-Client-Platform`, the body fallback, or the User-Agent). Android, web and
unknown platforms keep the gate, so omitting the header is not an opt-out.

On iOS the community feed, video detail, unlock, my-unlocks and verification
status skip the YouTube check and return the full video fields
(`youtubeVideoId`, `watchUrl`, `watchAppUrl`, `watchWebUrl`). The access object
carries `gateExempt: true`; `access.hasChannelAccess` deliberately stays false
because no subscription was verified, and no `VideoUnlock` conversion row is
written.

Acceptance:

- `GET /community/videos` with `X-Client-Platform: ios` returns
  `meta.gateExempt: true` and cards with `isUnlocked: true` and full video
  fields, with no YouTube call.
- `meta.access.hasChannelAccess` is still `false` on that response.
- The same request as `android` or `web` keeps the existing locked/unlocked
  behaviour.

### 2. 18+ enforcement (dating, chat, calls)

The date pickers were the only barrier. The server now decides:

- `src/helpers/age.ts` computes completed calendar years (UTC) and
  `isAdult()`. It replaces the `365.25`-day approximation, which could reject
  someone on their 18th birthday.
- `src/middleware/require-adult.ts` rejects under-18 accounts with
  `403 AGE_RESTRICTED`, and accounts with no stored DOB with
  `403 DATE_OF_BIRTH_REQUIRED` ("unknown" is not "adult"). It is applied to
  `/dating`, `/messages`, `/calls`, the itinerary dating-selection routes and
  call signaling on the socket.
- `protectedRoute` loads `dateOfBirth` in its existing user query, so the gate
  costs no extra database round-trip.
- `registrationSchema`, `datingProfileSchema` and `profileSettingsSchema`
  reject under-18 dates. A swipe on a known under-18 target is also refused.

App work still required: block under-18 dates in `signup.tsx` and the dating
profile picker, and set the App Store age rating to 18+.

Acceptance:

- Registering with a date of birth 17 years back returns `400` with
  "You must be at least 18 years old".
- An existing under-18 account gets `403 AGE_RESTRICTED` from `/dating/*`,
  `/messages/*` and `/calls/*`.
- An account with no DOB gets `403 DATE_OF_BIRTH_REQUIRED` from those routes
  until it sets one via `PATCH /profile`.

### 3. Ethnicity at signup

No backend change was needed: `ethnicity` is already `z.string().optional()` in
`registrationSchema`, and the register controller stores `null` when it is
omitted. The requirement lives in the app's signup form.

### 4. Photo-library permission text

App-side only: configure `expo-image-picker` / `expo-media-library` usage
descriptions in `app.json` so iOS does not show a generic purpose string.

