# iOS App Store — Recent Backend Changes and Remaining Work

## Changes made

### 1. Closed iOS digital-purchase bypasses (Guideline 3.1.1)

`POST /payment/initialize` was already gated, but two other doors could still
initiate a paid membership checkout on iOS:

- `POST /payment/apple-pay` — now returns `403 DIGITAL_PURCHASE_REQUIRES_IAP`
  when `targetType === MEMBERSHIP_SUBSCRIPTION` on an iOS client without the
  external-purchase entitlement.
- `POST /payment/subscription` — now returns the same `403` for every iOS
  request, since the endpoint exists only to create a paid membership invoice.

Both use the same `client-platform.ts` policy as `/membership/subscribe`, so
free plans, fee-waived accounts, Android, and web are unaffected.

### 2. Sign in with Apple token revocation on linked accounts (Guideline 5.1.1(v))

`DELETE /profile/account` previously revoked the Apple grant only when
`authProvider === "ICLOUD"`. An account created through Google/Facebook and
later linked to Apple still stores an `appleRefreshToken`, so revocation was
skipped for those users. The condition is now `if (user.appleRefreshToken)`,
so any account holding an Apple refresh token is revoked (best-effort, never
blocking deletion).

### 3. Apple callback now uses the backend HTTPS URL

`GET /auth/apple` previously sent Apple `redirect_uri=diasporansync:///oauth`,
which Apple rejects. The manual stateless OAuth flow now sends
`redirect_uri=https://api.diasporansync.com/auth/apple/callback` with
`response_mode=form_post`, verifies the `id_token` against Apple's JWKS, and
returns app tokens in the deep-link fragment. See
`docs/app-store-review-remediation.md`.

### 4. Community YouTube gate exempt on iOS (Guideline 3.2.2)

Requiring a YouTube subscription before videos play is an action outside the
app. `isChannelSubscriptionGateRequired()` in `src/helpers/client-platform.ts`
now exempts iOS clients: the feed, video detail, unlock, my-unlocks and
verification status return full video fields without checking a subscription.
The access object reports `gateExempt: true` while `hasChannelAccess` stays
factually false, and no conversion row is written. Android, web and unknown
platforms keep the gate.

### 5. 18+ enforcement for dating, chat and calls (Guidelines 1.2 / 2.3.8 / 5.1.1)

The server now rejects under-18 accounts from `/dating`, `/messages`, `/calls`,
itinerary dating selections and call signaling (`403 AGE_RESTRICTED`), and
accounts with no stored DOB (`403 DATE_OF_BIRTH_REQUIRED`). Registration,
dating-profile creation and account DOB updates also reject under-18 dates. The
shared age helper is `src/helpers/age.ts`; the gate is
`src/middleware/require-adult.ts`. The app still needs to block under-18 dates in
its pickers and declare the 18+ age rating.

## Verification

```bash
npx vitest run tests/ios-purchase-gate.test.ts tests/apple-token.test.ts tests/apple-identity.test.ts tests/apple-signin-config.test.ts tests/apple-oauth-state.test.ts tests/apple-oauth-service.test.ts tests/delete-account-validator.test.ts
npx eslint src/modules/payment-management/payment.controller.ts src/modules/profile-management/account-profile.controller.ts
```

## Still outstanding

Blocking (config / app side):

- Apple Sign In env vars unset in production → `GET /auth/apple` returns `503`.
  Set `APPLE_CLIENT_ID` (Services ID), `APPLE_TEAM_ID`, `APPLE_KEY_ID`,
  `APPLE_CALLBACK_URL=https://api.diasporansync.com/auth/apple/callback`,
  and `APPLE_PRIVATE_KEY` (or `APPLE_PRIVATE_KEY_PATH`), plus
  `APP_OAUTH_REDIRECTS=diasporansync:///oauth` and optionally
  `APPLE_OAUTH_STATE_SECRET`, plus APNs vars for VoIP pushes. See
  `docs/apple-setup-requirements.md`.
- After redeploy, test Apple sign-in on the TestFlight build: Share My Email,
  Hide My Email, cancel once, then sign in again with the same Apple ID.
- Render free-tier cold starts during review — resolved by moving to the
  always-on VPS.
- 1024×1024 marketing icon exported with transparency — re-export opaque PNG
  in the app project.
- iOS client must sell paid memberships through StoreKit 2 (backend endpoints
  `/subscriptions/apple/verify`, `/subscriptions/apple/restore`,
  `/subscriptions/status` and `/subscriptions/apple/notifications` are ready;
  see `docs/apple-iap.md`) or use Apple's External Purchase Link entitlement.
  Do not open a Hubtel checkout on iOS.
- iOS itinerary generation goes through
  `POST /itinerary/:tourRequestId/generate` (membership or free-mode access);
  paid `POST /itinerary/:tourRequestId/payment` is rejected with
  `DIGITAL_PURCHASE_REQUIRES_IAP`. Keep polling `GET /itinerary/:tourRequestId`
  while it returns `403 PAYMENT_REQUIRED`.

Non-blocking follow-ups:

- App must expose in-app account deletion and must not prompt OAuth users for a
  password (backend already supports this).
- Content reporting is user-scoped via `/messages/report`; review whether
  profile/community surfaces need their own report entry points for
  Guideline 1.2.
- `PAYMENT_GATEWAY_ENCRYPTION_KEY` must be set in every environment where Apple
  token revocation should work.
- iOS app: remove the community video lock UI and stop requiring ethnicity at
  signup; configure the photo-library usage descriptions; set the 18+ age
  rating. The backend parts of the 16 December review are in
  `docs/app-store-review-remediation.md`.
  " filePath=/home/hollali/Projects/dagh-server/docs/ios-app-store-gaps.md
