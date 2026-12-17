# Staging Environment Runbook

Staging is a second copy of the backend that runs on the same Hostinger VPS as
production, at `https://staging-api.diasporansync.com`. It uses a Neon branch of
the production database, so you can try changes against realistic data before
they reach users.

| | Production | Staging |
| --- | --- | --- |
| Git branch | `main` | `staging` |
| CI job | `deploy` | `deploy-staging` |
| GitHub environment | `Production – dagh-server` | `Staging – dagh-server` |
| Deploy script | `/usr/local/sbin/deploy-dagh-server` | `/usr/local/sbin/deploy-dagh-server-staging` |
| Compose dir / project | `/docker/dagh-server` / default | `/docker/dagh-server-staging` / `dagh-server-staging` |
| Container / image | `dagh-server` / `dagh-server:latest` | `dagh-server-staging` / `dagh-server-staging:latest` |
| Host port | `127.0.0.1:5000` | `127.0.0.1:5001` |
| Database | Neon prod branch | Neon `staging` branch |
| `APP_ENV` | `production` | `staging` |

Both stacks run with `NODE_ENV=production`, so cookies, Swagger and IAP behave
the same way. `APP_ENV` is what tells them apart: it sets the Sentry environment
and the `env` field returned by `/health`.

## Workflow

1. Push to the `staging` branch, or merge a feature branch into it. CI runs the
   tests, then `deploy-staging` deploys the commit.
2. Check the change at `https://staging-api.diasporansync.com`.
3. Open a PR from `staging` (or the feature branch) into `main`. Merging it
   deploys production as before.

To point staging at a feature branch, run `git push origin <branch>:staging --force`.

## One-time setup

### 1. DNS

Add an A record `staging-api.diasporansync.com` → `189.105.33.232`.

### 2. nginx and TLS

Copy the production server block to `/etc/nginx/sites-available/dagh-server-staging`.
In the copy, change `server_name` to `staging-api.diasporansync.com` and
`proxy_pass` to `http://127.0.0.1:5001`. Keep the WebSocket upgrade headers so
Socket.IO still works:

```nginx
proxy_http_version 1.1;
proxy_set_header Upgrade $http_upgrade;
proxy_set_header Connection "upgrade";
```

Then run:

```bash
sudo ln -s /etc/nginx/sites-available/dagh-server-staging /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
sudo certbot --nginx -d staging-api.diasporansync.com
```

### 3. Checkout and deploy script

```bash
sudo git clone --branch staging git@github-dagh-server:daghapp/dagh-server.git /docker/dagh-server-staging
```

`/usr/local/sbin/deploy-dagh-server-staging` (root, mode 750) is based on the
production script, with these differences:

- it deploys `origin/staging` with a detached checkout of the exact SHA, so a
  force-pushed `staging` still deploys (production uses `--ff-only` on `main`)
- the first deploy, when no container exists yet, skips the rollback image
- an unhealthy current container doesn't block the deploy; it just isn't used
  as a rollback target
- pending migrations are reported, not blocking. The container's `CMD` runs
  `prisma migrate deploy`, and a failed migration triggers the rollback.
- it exports `COMPOSE_PROJECT_NAME`, `IMAGE_NAME`, `CONTAINER_NAME` and
  `HOST_PORT`, and health-checks `https://staging-api.diasporansync.com/health`

Allow the `deploy` user to run it, next to the existing sudoers rule:

```
deploy ALL=(root) NOPASSWD: /usr/local/sbin/deploy-dagh-server-staging
```

### 4. GitHub

- Create the `Staging – dagh-server` environment (Settings → Environments). It
  doesn't need required reviewers.
- The job uses the `VPS_SSH_KEY`, `VPS_KNOWN_HOSTS`, `VPS_HOST`, `VPS_USER` and
  `VPS_PORT` secrets. If they are set **only on the Production environment**,
  add them to the Staging environment too, or move them to repository secrets.

### 5. Neon staging branch

Create a `staging` branch from the `production` branch in the Neon project
`diasporasync` (Neon console → Branches, or the Neon MCP). A new branch keeps
the parent's roles and passwords, so the staging `DATABASE_URL` and `DIRECT_URL`
are the production ones with only the endpoint ID changed, and the password
never has to leave the server. For example:

```bash
sudo sed -i 's/<prod endpoint id>/<staging endpoint id>/g' /docker/dagh-server-staging/.env
```

### 6. Scrub the branch (required after every create or reset)

The branch is a copy of production, so it includes real users' push tokens and
email addresses. Staging runs the same cron jobs (push delivery, daily brief,
weekly digest, dating proximity) and uses the real Resend key (the app won't
boot without one). Expo push needs no server credentials. Without the scrub,
staging would notify and email **real users**. Run this against the staging
branch:

```sql
BEGIN;
-- Device push tokens (Expo, FCM, APNs, VoIP).
UPDATE user_devices
   SET "expoPushToken" = NULL, "fcmToken" = NULL, "apnsToken" = NULL, "voipPushToken" = NULL;
DELETE FROM device_tokens;
-- Queued deliveries carry their own copy of the token and are retried by the
-- push-delivery job.
DELETE FROM call_push_deliveries;
DELETE FROM message_push_deliveries;
-- Email addresses. New test accounts signed up on staging keep their own
-- addresses, so OTP flows still work; prod users can't be emailed.
UPDATE users SET email = 'staging+' || id || '@diasporansync.com'
 WHERE email NOT LIKE 'staging+%@diasporansync.com';
UPDATE tour_bookings SET "contactEmail" = 'staging+booking-' || id || '@diasporansync.com'
 WHERE "contactEmail" IS NOT NULL;
DELETE FROM otp;
COMMIT;
```

Before running it, check you're on the staging branch with
`SELECT current_setting('neon.branch_id');`.

If a Hubtel config was ever saved under Settings → Payment Gateway, check in the
staging admin that the copied config is set to **TEST**. As of the first setup,
none was stored, so `PAYMENTS_ENABLED=false` in the `.env` covers payments.

### 7. Staging `.env`

Create `/docker/dagh-server-staging/.env` (owner root, mode 600). Start from the
production `.env`, then change:

```bash
APP_ENV=staging
# Also set by the deploy script; kept here so a manual `docker compose` in this
# directory can never touch the production container or port.
COMPOSE_PROJECT_NAME=dagh-server-staging
IMAGE_NAME=dagh-server-staging
CONTAINER_NAME=dagh-server-staging
HOST_PORT=5001

API_URL=https://staging-api.diasporansync.com
Backend_URL=https://staging-api.diasporansync.com/
DATABASE_URL=<prod URL with the staging endpoint ID>
DIRECT_URL=<same, direct host>
# Production has no REDIS_URL. If one is ever added, give staging a separate
# Redis DB index so the Socket.IO adapter, rate limits and cron locks don't mix.

# New secrets, so tokens from one environment never work in the other:
# for k in JWT_ACCESS_SECRET JWT_REFRESH_SECRET JWT_MFA_SECRET SESSIONSECRET; do sudo sed -i "s/^$k=.*/$k=$(openssl rand -hex 32)/" .env; done
JWT_ACCESS_SECRET=...
JWT_REFRESH_SECRET=...
JWT_MFA_SECRET=...
SESSIONSECRET=...
# Keep PAYMENT_GATEWAY_ENCRYPTION_KEY identical to production: the branched DB
# holds gateway and OAuth secrets sealed with it.

PAYMENTS_ENABLED=false            # or Hubtel test credentials
APPLE_IAP_ALLOW_SANDBOX=true
APPLE_IAP_ENVIRONMENT=Sandbox
# APPLE_APNS_PRODUCTION unset → APNs sandbox
# RESEND_API_KEY stays as in production; step 6 makes that safe.
OPENSEARCH_INDEX=dagh-dating-profiles-staging

REDIRECTURI=https://staging-api.diasporansync.com/auth/google/callback
FACEBOOK_CALLBACK_URL=https://staging-api.diasporansync.com/auth/facebook/callback
APPLE_CALLBACK_URL=https://staging-api.diasporansync.com/auth/apple/callback
YOUTUBE_OAUTH_REDIRECT_URI=https://staging-api.diasporansync.com/community/youtube/callback
```

Register the staging callback URLs in the Google, Facebook, Apple and YouTube
OAuth consoles. `SENTRY_DSN` can stay the same as production, because events
are tagged `staging`.

If OpenSearch is enabled, run `npm run search:reindex` once inside the staging
container.

## Resetting staging data

```bash
neonctl branches reset staging --parent
```

Then **run the scrub in step 6 again**. Migrations that are on `staging` but not
yet on `main` are reapplied when the container next starts (its `CMD` runs
`prisma migrate deploy`), so redeploy or restart the container afterwards.

## Verifying a deploy

```bash
curl https://staging-api.diasporansync.com/health   # "env": "staging"
curl https://api.diasporansync.com/health           # "env": "production"
docker ps --filter name=dagh-server                  # both containers healthy
```

## Running tests locally

The test suite writes rows and overwrites global settings (`PAYMENTS_ENABLED`,
the Hubtel gateway config). `tests/setup/database-guard.ts` makes sure it never
runs against the production or staging database:

- When `TEST_DATABASE_URL` is set, the tests use it.
- Otherwise they run only if `DATABASE_URL` points at `localhost`. That covers
  CI's throwaway Postgres container and a local Postgres. Any other host stops
  the run before a single test executes.
- They also refuse if the URL matches `DATABASE_URL` (when `TEST_DATABASE_URL`
  is set), `STAGING_DATABASE_URL` or `PROD_DATABASE_URL`.

Setup with a Neon `test` branch:

1. Create a `test` branch in Neon. A schema-only branch keeps it free of
   production data.
2. Add `TEST_DATABASE_URL=<test branch URL>` to your local `.env`.
3. Run `npm run test:db:migrate && npm run test:db:seed`, then `npm test`.

When the branch gets dirty, reset it and run the migrate and seed scripts again.
