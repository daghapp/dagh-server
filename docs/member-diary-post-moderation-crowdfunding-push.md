# Member Diary, Post Moderation/Reactions, Crowdfunding, and Push Updates

Backend reference for the bulletin items implemented in this repo (backend only).

## Scope

Implemented backend-side support for:

- Member Diary CRUD
- AI post screening/moderation feedback data
- Post link URL extraction + SSRF-safe metadata preview
- Post reactions/likes/emoji reactions
- Crowdfunding collection modes, manual confirmation, provider webhooks, and share links
- Campaign/post share/deep-link resolution
- Contact sync payload handling fixes (People You Know)
- iOS APNs alert push delivery path (in addition to existing VoIP push)

Frontend/UI changes are out of scope.

## API / Behavior

### Member Diary

Auth required. Mounted at both:

- `/diary`
- `/member-diary`

Endpoints:

- `GET /diary` or `GET /diary/entries` — list current member diary entries
- `POST /diary` or `POST /diary/entries` — create entry
- `GET /diary/entries/:id` — get entry
- `PATCH|PUT /diary/entries/:id` — update entry
- `DELETE /diary/entries/:id` — delete entry

Accepted fields:

- `title` (string, optional)
- `body` or `content` (string, required)
- `mood` (string, optional)
- `entryDate` or `date` (ISO date/datetime, optional; defaults to now)
- `location` (string, optional)
- `tags` (string[], optional)
- `visibility` or `privacy`: `PRIVATE` (default), `CONNECTIONS`, `PUBLIC`
- `images`, `videos`, `mediaUrls` (string URL arrays, optional)

Visibility rules:

- Owner can always read their entries.
- `PUBLIC` entries are readable.
- `CONNECTIONS` entries are readable only when an accepted community connection exists.
- `PRIVATE` entries are owner-only.

### Post moderation

`POST /content/posts` screens post content before publishing.

- Uses OpenAI moderation when `OPENAI_API_KEY` is configured.
- Always runs local heuristic checks for spam, health/financial/conspiracy misinformation, and inaccurate/absolute claims.
- Stores `aiScore`, `aiLabels`, `aiProvider`, `screenedAt`, `status`, `rejectionReason`.
- `APPROVED` posts get `publishedAt`; flagged/rejected posts are not published.
- Comment create/update uses the same screening pipeline.

The API response includes moderation fields so clients can show a clear flagged/rejected message.

### Post link previews

When a post is created, URLs are extracted from the post text and the first safe URL is previewed.

Stored fields on `content_posts`:

- `linkUrls`
- `previewUrl`
- `previewTitle`
- `previewDescription`
- `previewImage`
- `previewSiteName`
- `previewFetchedAt`

Safety controls:

- Only `http`/`https` URLs
- Blocks localhost/internal/metadata hostnames
- Blocks private/link-local/reserved IP ranges (including DNS-resolved private targets)
- Re-validates redirects
- Timeout and max HTML size limits

### Post reactions

Auth required.

- `GET /content/posts/:id/reactions` — reaction summary
- `POST /content/posts/:id/reactions` — set reaction (`reaction`, `type`, or `emoji`; defaults to `LIKE`)
- `PUT /content/posts/:id/reactions` — set reaction
- `DELETE /content/posts/:id/reactions` — remove current user's reaction
- `POST /content/posts/:id/like` — toggle like
- `DELETE /content/posts/:id/like` — remove reaction
- `POST /content/posts/:id/unlike` — remove reaction

Reaction values:

- Canonical keys: `LIKE`, `LOVE`, `HAHA`, `WOW`, `SAD`, `ANGRY` (case-insensitive)
- Common emoji are normalized (e.g. `❤️` -> `LOVE`)
- Short raw emoji are accepted

Post responses include:

```json
{
  "reactions": {
    "counts": { "LIKE": 2, "LOVE": 1 },
    "total": 3,
    "likes": 2,
    "mine": "LIKE",
    "myReaction": "LIKE"
  }
}
```

### Crowdfunding / Give

Existing campaign endpoints remain:

- `GET /campaigns`
- `GET /campaigns/:id`
- `POST /campaigns` (verified)
- `POST /campaigns/:id/publish` (verified)
- `POST /campaigns/:id/contribute`
- `GET /campaigns/:id/contributions`

Added:

- `PATCH /campaigns/:id` (verified creator) — update campaign details/collection settings
- `POST /campaigns/:id/contributions/:contributionId/confirm` (creator/admin) — confirm manual contribution
- `POST /admin/crowdfunding/campaigns/:id/contributions/:contributionId/confirm` (admin permission)

Supported collection modes/providers:

- `HUBTEL_MOMO` (aliases: `MOMO`, `MOBILE_MONEY`, `HUBTEL`)
- `STRIPE` (aliases: `CARD`)
- `PAYPAL`
- `BANK_TRANSFER` (aliases: `BANK`, `OFFLINE`, `MANUAL`)
- `CASH`

Campaign fields:

- `collectionMode` (primary mode)
- `collectionModes` (enabled modes)
- `acceptedProviders`
- `collectionInstructions`
- `collectionDetails` (bank/account/payout JSON details)

Create/update accepts aliases such as `collectionMethods`, `paymentMethods`, `provider`, `bankDetails`, `payoutDetails`.

Contribution behavior:

- Hubtel MoMo returns a payment processing reference/URL.
- Stripe returns a Stripe checkout URL when configured.
- PayPal returns a PayPal approval URL when configured.
- Bank transfer/cash return `checkoutUrl: null`, `requiresManualConfirmation: true`, and instructions/details for the client to display.
- Manual bank/cash contributions are marked successful only when confirmed by the campaign creator or an admin.

Webhooks:

- `POST /payment/webhooks/crowdfunding` — legacy/generic webhook (`providerRef`, `success`); returns 404 if contribution is not found.
- `POST /payment/webhooks/stripe` — Stripe signature-verified webhook.
- `POST /payment/webhooks/paypal` — PayPal signature-verified webhook.
- Crowdfunding-scoped aliases also exist under `/payment/webhooks/crowdfunding/*`.

Webhook handlers are idempotent for already-successful contributions and do not falsely return success when the contribution reference is missing.

Campaign responses include `shareUrl` (`/share/campaign/:id`).

### Shareable links

Share/deep-link types support:

- `profile`
- `event`
- `post`
- `community-event`
- `webinar`
- `campaign`
- `brief` (share page)
- `app` (app invite/download link)

Notes:

- `POST /share/links` creates share metadata/links for supported types.
- `/share/campaign/:id` renders campaign preview metadata.
- `/share/post/:id` resolves member `ContentPost` previews (with metadata/image fallback) and keeps legacy `CommunityVideo` post-card fallback.

## Required Env Vars / API Keys

### Needed for these features

| Feature | Env var(s) | Required | Notes |
|---|---|---:|---|
| AI moderation (OpenAI layer) | `OPENAI_API_KEY` | No | Optional. If missing, local heuristic moderation still runs. |
| Stripe crowdfunding | `STRIPE_SECRET_KEY` | Yes (for Stripe) | Needed to create Stripe checkout sessions. |
| Stripe webhooks | `STRIPE_WEBHOOK_SECRET` | Recommended | Verifies Stripe webhook signatures. |
| PayPal crowdfunding | `PAYPAL_CLIENT_ID`, `PAYPAL_CLIENT_SECRET` | Yes (for PayPal) | Needed for PayPal orders/token flow. |
| PayPal webhooks | `PAYPAL_WEBHOOK_ID` | Recommended | Needed for PayPal webhook verification. |
| PayPal base URL | `PAYPAL_BASE_URL` | No | Defaults to PayPal sandbox URL in code. |
| Hubtel MoMo | `HUBTEL_*` existing config | Yes (for Hubtel) | Existing Hubtel setup; no new key name added. |
| iOS APNs push | `APPLE_APNS_KEY_ID`, `APPLE_APNS_TEAM_ID`, `APPLE_BUNDLE_ID`, `APPLE_APNS_P8_KEY` or `APPLE_APNS_KEY_PATH` | Yes (for APNs) | Needed for direct iOS APNs alert delivery. |
| APNs environment | `APPLE_APNS_PRODUCTION` | No | `true` for production APNs; unset/false uses sandbox. |

### Existing keys still relevant

- Firebase FCM: `FIREBASE_PROJECT_ID`, `FIREBASE_PRIVATE_KEY`, `FIREBASE_CLIENT_EMAIL`
- Public URL/deep links: `API_URL`, `APP_DEEP_LINK_SCHEME`
- Normal app secrets/infra: `DATABASE_URL`, JWT/session secrets, etc.

### Common config mismatch

The APNs code reads `APPLE_BUNDLE_ID`. If your env only has `APPLE_APP_BUNDLE_ID`, set:

```env
APPLE_BUNDLE_ID=com.simplymark.diasporansync
```

Apple Sign in with Apple keys (`APPLE_CLIENT_ID`, `APPLE_KEY_ID`, `APPLE_PRIVATE_KEY`, `APPLE_TEAM_ID`) are separate from APNs push configuration.

## Where to get Apple APNs values

From Apple Developer (same team/app):

1. **Team ID** (`APPLE_APNS_TEAM_ID`): Apple Developer → Membership details → Team ID.
2. **Bundle ID** (`APPLE_BUNDLE_ID`): Xcode target bundle identifier, or Apple Developer → Identifiers → App ID.
3. **APNs Auth Key** (`APPLE_APNS_KEY_ID` + `.p8`):
   - Apple Developer → Certificates, Identifiers & Profiles → Keys → create key.
   - Enable **Apple Push Notifications service (APNs)**.
   - Copy the Key ID.
   - Download the `.p8` file once.
   - Configure either:
     - `APPLE_APNS_KEY_PATH=/path/to/AuthKey_XXXX.p8`, or
     - `APPLE_APNS_P8_KEY="-----BEGIN PRIVATE KEY-----\n...\n-----END PRIVATE KEY-----"`

Use production APNs for TestFlight/App Store builds.

## Validation run locally

- `npx prisma validate`
- `npx prisma generate`
- `npx tsc --noEmit`
- Targeted Vitest suites for diary, moderation/link preview, reactions, crowdfunding, contact sync validation, share, push/APNs, and webhook helpers.

Migration:

- `prisma/migrations/20270101000000_member_diary_post_reactions_crowdfunding_apns/migration.sql`

Apply migrations in the target environment before deploying these schema-dependent endpoints.
