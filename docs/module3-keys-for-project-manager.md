# Module 3 — Keys & Credentials the Project Needs

Audience: project manager. This lists every external key or account the
community / Module 3 features depend on, what it enables, who has to provide it,
and what happens if it is missing. It is organised by priority, not by code.

The exact variable names are included so they can be handed to whoever manages
the deployment environment. Values never belong in this document, a ticket, or a
chat message.

---

## 1. Must-have before launch

| # | Key / account | Enables | Who provides it | If it is missing |
| --- | --- | --- | --- | --- |
| 1 | **Google Cloud OAuth client** — `YOUTUBE_OAUTH_CLIENT_ID`, `YOUTUBE_OAUTH_CLIENT_SECRET`, `YOUTUBE_OAUTH_REDIRECT_URI` | The "Subscribe to Unlock" check: proving a member actually subscribed to the channel | Whoever owns the Google Cloud project | Members can never unlock. The feed stays locked and the app says verification is unavailable. The server fails closed — it will not unlock on a claim. |
| 2 | **YouTube Data API key** — `YOUTUBE_API_KEY` + `YOUTUBE_CHANNEL_ID` (or `YOUTUBE_CHANNEL_HANDLE`) | Pulling the channel's latest videos into the feed | Google Cloud project owner + channel owner | The admin "sync channel" action returns 503 and the feed cannot be populated from YouTube. |
| 3 | **Payment-gateway encryption key** — `PAYMENT_GATEWAY_ENCRYPTION_KEY` | Sealing the stored YouTube authorisation so a subscription can be re-checked later (also seals the Apple token) | Security / platform owner | Linking Google fails, so a member cannot stay verified beyond the first check. |
| 4 | **Database** — `DATABASE_URL` | Everything, including the new Module 3 tables | Platform owner | Nothing runs. The new migration must be applied (`npx prisma migrate deploy`). |
| 5 | **Hubtel merchant account** — `HUBTEL_CLIENT_ID`, `HUBTEL_CLIENT_SECRET`, `HUBTEL_MERCHANT_NUMBER`, `HUBTEL_BASE_URL` | Paid webinar tickets, event tickets and crowdfunding contributions | Finance / merchant account owner | Those payments cannot be started. Free features still work. |
| 6 | **App deep link + API URLs** — `API_URL`, `YOUTUBE_VERIFY_RETURN_URL` (and its allowlist), `APP_DEEP_LINK_SCHEME` | Returning the member from the Google consent screen to the app | Mobile + platform owners | The browser cannot hand the result back to the app; the user is stuck on a web page. |
| 7 | **JWT secret** — `JWT_ACCESS_SECRET` | Signing the single-use OAuth state token (already used for login) | Platform owner | Verification round-trip cannot be secured. |

Notes:

- Items 1 and 2 are **different credentials from the same Google Cloud
  project**. Enabling "YouTube Data API v3" is required for both.
- The OAuth redirect URI must be registered in the Google console exactly as it
  is set in the environment.

---

## 2. Strongly recommended

| Key | Enables | If it is missing |
| --- | --- | --- |
| `REDIS_URL` | YouTube sync cooldown, duplicate-check protection across servers | No cooldown, so repeated syncs spend YouTube quota; checks only collapse within one server instance. |
| `OPENAI_API_KEY` | AI moderation of member posts, and AI-written daily brief summaries | Moderation falls back to a simple keyword check; the daily brief uses its curated template. Both still work, at lower quality. |

### Privacy note for `OPENAI_API_KEY`

With this key set, member post text is sent to OpenAI for moderation, and
community headlines are sent for the daily brief. That is a data-processing
question, not just a technical one: confirm it is covered by the privacy policy
and the data-processing agreement before enabling it in production.

---

## 3. Needed for live webinars

| Key | Enables | If it is missing |
| --- | --- | --- |
| `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET` | Real in-app live video for webinars (join returns a working room token) | Webinar registration and ticketing still work, but joining returns a placeholder token and there is no live stream. |

---

## 4. Settings that are policy decisions, not keys

These have safe defaults but change product behaviour. The PM should decide
them with the team rather than leave them to whoever deploys.

| Variable | Default | Decision it controls |
| --- | --- | --- |
| `COMMUNITY_ACCESS_LEASE_SECONDS` | `60` | How long a confirmed subscription is trusted before re-checking. **Longer = fewer YouTube quota calls but a longer window where someone who cancelled still watches.** |
| `COMMUNITY_ACTIVE_RECHECK_SECONDS` | `60` | How soon a failed check is retried. |
| `COMMUNITY_ACTIVE_RECHECK_BATCH` | `200` | How many accounts the background re-check considers per pass. |
| `COMMUNITY_REVERIFY_BUDGET_MS` | `600000` (10 min) | Wall-clock budget per background pass. |
| `YOUTUBE_SYNC_COOLDOWN_MS` | `3600000` (1 h) | Minimum gap between channel syncs. |

---

## 5. Not available yet

These are in the blueprint but cannot be switched on with a key today.

| Capability | What is needed | Current state |
| --- | --- | --- |
| **GELIS / Lands Commission title search** | API access or a data-sharing agreement with the Lands Commission, plus a legal basis for handling members' title documents | The app-side request workflow and badges exist; no GELIS integration. |
| **Stripe / PayPal payments** | Merchant accounts plus a payment integration in the backend | The data model names the providers, but checkout is Hubtel-only. This is a scoped project, not a missing key. |

---

## 6. Decisions the PM needs to make

1. Who owns the Google Cloud project, and is the channel's OAuth consent screen
   verified for public use? (An unverified consent screen shows a warning to
   members.)
2. May member post text be sent to OpenAI for moderation? (Privacy review.)
3. Confirm the access-lease duration with product/legal.
4. Is GELIS access being pursued? Who owns the Lands Commission relationship?
5. Are Stripe/PayPal in scope, or is Hubtel-only acceptable for launch?

---

## 7. Checklist

- [ ] Google Cloud project identified, YouTube Data API v3 enabled
- [ ] OAuth client created and redirect URI registered
- [ ] YouTube API key created
- [ ] Channel ID or handle confirmed
- [ ] `PAYMENT_GATEWAY_ENCRYPTION_KEY` set and backed up (rotating it invalidates stored YouTube links)
- [ ] Hubtel merchant credentials in the target environment
- [ ] `REDIS_URL` set in production
- [ ] OpenAI decision + privacy sign-off
- [ ] LiveKit credentials (if webinars are launching)
- [ ] Deep-link scheme registered with the app
- [ ] Module 3 migration applied to the target database
- [ ] `COMMUNITY_*` values agreed
