import express from "express";
import http from "http";
import { Server } from "socket.io";
import dotenv from "dotenv";
import helmet from "helmet";
import compression from "compression";
import morgan from "morgan";
import cors from "cors";
import * as Sentry from "@sentry/node";
import { createAdapter } from "@socket.io/redis-adapter";
import { connectRedis, getRedisPubClient, getRedisSubClient } from "./config/redis.js";
import { createRateLimiter } from "./middleware/rateLimit.js";
import requestId from "./middleware/request-id.js";
import { blockedCountryGate } from "./middleware/blocked-country.js";
import { router as PasswordRoutes } from "./routes/password.routes.js";
import passport from "./config/passport.js";
import { router as OauthRoutes } from "./routes/google-auth.routes.js";
import { sessionConfig } from "./config/index.js";
import { setupSwagger } from "./config/swagger.js";
import { router as FacebookRoutes } from "./routes/facebook-auth.routes.js";
import { router as AppleRoutes } from "./routes/apple-auth.routes.js";
import { router as ImageUploadRoutes } from "./routes/image-upload.route.js";
import { router as ImageProxyRoutes } from "./routes/image-proxy.routes.js";
import { router as PaymentRoutes } from "./routes/payment.routes.js";
import { router as TourRoutes } from "./routes/tour.routes.js";
import { router as ProfileRoutes } from "./routes/profile-routes.routes.js";
import { router as VerificationRoutes } from "./routes/verification.routes.js";
import { router as IdentityVerificationRoutes } from "./modules/identity-verification/identity-verification.routes.js";
import { router as VerificationVaultRoutes } from "./modules/verification-vault/verification-vault.routes.js";
import { router as AdminVerificationVaultRoutes } from "./modules/verification-vault/admin-verification-vault.routes.js";
import { router as ContentModerationRoutes } from "./modules/content-moderation/content-moderation.routes.js";
import { router as ForumsRoutes } from "./modules/forums/forums.routes.js";
import { router as ListingsRoutes } from "./modules/listings/listings.routes.js";
import { router as CrowdfundingRoutes } from "./modules/crowdfunding/crowdfunding.routes.js";
import { router as WebinarsRoutes } from "./modules/webinars/webinars.routes.js";
import { router as DailyBriefRoutes } from "./modules/daily-brief/daily-brief.routes.js";
import { router as AdminDailyBriefRoutes } from "./modules/daily-brief/admin-daily-brief.routes.js";
import { router as AdminListingsRoutes } from "./modules/listings/admin-listings.routes.js";
import { router as AdminCrowdfundingRoutes } from "./modules/crowdfunding/admin-crowdfunding.routes.js";
import { router as AdminForumsRoutes } from "./modules/forums/admin-forums.routes.js";
import { router as AdminContentModerationRoutes } from "./modules/content-moderation/admin-content-moderation.routes.js";
import { router as AdminVerificationRoutes } from "./modules/identity-verification/admin-verification.routes.js";
import { router as EventsRoutes } from "./modules/events/events.routes.js";
import { router as AdminEventsRoutes } from "./modules/events/admin-events.routes.js";
import { router as GuidesRoutes } from "./modules/guides/guides.routes.js";
import { router as AdminGuidesRoutes } from "./modules/guides/admin-guides.routes.js";
import { router as UsersRoutes } from "./modules/users/users.routes.js";
import { router as ConnectionsRoutes } from "./modules/connections/connections.routes.js";
import { router as ServiceIntakeRoutes } from "./modules/service-intake/service-intake.routes.js";
import { router as AdminServiceIntakeRoutes } from "./modules/service-intake/admin-service-intake.routes.js";

import { router as AdminRoutes } from "./routes/admin.routes.js";
import { router as AdminAuthRoutes } from "./routes/admin-auth.routes.js";
import { router as AdminDepartmentsRoutes } from "./routes/admin-departments.routes.js";
import { router as AdminNotificationsRoutes } from "./routes/admin-notifications.routes.js";
import { router as AdminAnnouncementsRoutes } from "./routes/admin-announcements.routes.js";
import { router as AdminConsoleRoutes } from "./routes/admin-console.routes.js";
import { router as AdminProfileRoutes } from "./routes/admin-profile.routes.js";
import { router as AdminPaymentGatewayRoutes } from "./routes/admin-payment-gateway.routes.js";
import { router as AdminPaymentsRoutes } from "./routes/admin-payments.routes.js";
import { router as AdminDatingRoutes } from "./routes/admin-dating.routes.js";
import { router as AdminSubscriptionsRoutes } from "./routes/admin-subscriptions.routes.js";
import { router as AdminSettingsRoutes } from "./routes/admin-settings.routes.js";
import {
  adminRouter as AdminMaintenanceRoutes,
  publicRouter as SystemRoutes,
} from "./routes/admin-maintenance.routes.js";
import { router as AdminActivityRoutes } from "./routes/admin-activity.routes.js";
import { router as AdminDashboardRoutes } from "./routes/admin-dashboard.routes.js";
import { router as AdminToursRoutes } from "./routes/admin-tours.routes.js";
import { maintenanceGate } from "./middleware/maintenance.js";
import { router as ItineraryGenRoutes } from "./routes/itinerary.routes.js";
import { router as PendingSitesRoutes } from "./routes/pending-sites.routes.js";
import { router as SitePhotosRoutes } from "./routes/site-photos.routes.js";
import { router as TourSitesRoutes } from "./routes/tour-sites.routes.js";
import { router as ProviderRoutes } from "./routes/provider.routes.js";
import { router as ProfileEthnicityRoutes } from "./routes/profile-ethnicity.routes.js";
import { router as MessageRoutes } from "./routes/message.routes.js";
import { router as CallsRoutes } from "./routes/calls.routes.js";
import { router as DevicesRoutes } from "./routes/devices.routes.js";
import { router as SupportRoutes } from "./routes/support.routes.js";
import { router as AdminSupportRoutes } from "./routes/admin-support.routes.js";
import { router as ContactsRoutes } from "./routes/contacts.routes.js";
import { router as DeepLinksRoutes } from "./routes/deep-links.routes.js";
// Phase 3.1 — Membership Plans & Tiers
import { router as MembershipRoutes } from "./routes/membership.routes.js";
// App Store subscription endpoints (/subscriptions/*)
import { router as SubscriptionsRoutes } from "./routes/subscriptions.routes.js";
// Dating module
import { router as DatingRoutes } from "./routes/dating.routes.js";
import { router as GeoRoutes } from "./routes/geo.routes.js";
import { router as DataPolicyRoutes } from "./routes/data-policy.routes.js";
import { router as FaqRoutes } from "./routes/faq.routes.js";
// Community video feed (YouTube funnel)
import { router as CommunityRoutes } from "./routes/community.routes.js";
import { router as CommunityConnectionsRoutes } from "./routes/community-connections.routes.js";
import { router as CommunityListingsRoutes } from "./routes/community-listings.routes.js";
import { ShareRoutes, appDownload } from "./modules/share/share.routes.js";
import { router as MemberDiaryRoutes } from "./modules/member-diary/member-diary.routes.js";
import { router as BusinessRoutes } from "./modules/business/business.routes.js";

import { callExpiryJob, setCallExpiryIo } from "./jobs/call-expiry.js";
import { pushDeliveryJob } from "./jobs/push-delivery.js";
import { setupSocketHandlers } from "./sockets/socketHandlers.js";
import { checkPendingPaymentsJob } from "./jobs/check-pending-payments.js";
import { subscriptionExpiryJob } from "./jobs/subscription-expiry.js";
import { appleSubscriptionReconcileJob } from "./jobs/apple-subscription-reconcile.js";
import { weeklyDigestJob } from "./jobs/weekly-digest.js";
import { channelGrantReverifyJob } from "./jobs/channel-grant-reverify.js";
import { datingProximityJob } from "./jobs/dating-proximity.js";
import { dailyBriefJob } from "./jobs/daily-brief.js";
import { dataRetentionJob } from "./jobs/data-retention.js";
import { verificationProcessingJob } from "./jobs/verification-processing.js";
import { contentModerationJob } from "./jobs/content-moderation.js";
import { intakeRetentionJob } from "./jobs/intake-retention.js";
import { logYouTubeGateStatus } from "./services/youtube-oauth.service.js";
import { setIoInstance } from "./modules/messages/messages.controller.js";
import { setIoInstance as setCallIoInstance } from "./modules/messages/calls.controller.js";
import { setIoInstance as setDatingIoInstance } from "./modules/dating/swipe.controller.js";
import { setSocketIO } from "./sockets/io.js";
import { initFirebase } from "./config/firebase.js";
import { initApns } from "./config/apns.js";
import { fail } from "./helpers/response.js"; // Phase 3.4 — standardized response helpers

dotenv.config();

// Connect Redis before the Socket.IO adapter / rate limiters are set up. Falls
// back to single-instance behavior when REDIS_URL is not configured.
await connectRedis();

const app = express();
const server = http.createServer(app);

// Trust the first proxy hop (Render/Cloudflare) so express-rate-limit keys on the
// real client IP instead of ::1 and stops logging ERR_ERL_UNEXPECTED_X_FORWARDED_FOR.
const trustProxyHops = Number(process.env.TRUST_PROXY_HOPS ?? 1);
app.set("trust proxy", Number.isFinite(trustProxyHops) && trustProxyHops >= 0 ? trustProxyHops : 1);

// Phase 1.2 — CORS tightened: require ALLOWED_ORIGINS env var (no wildcard fallback).
// Previously used `process.env.API_URL || '*'` which opened the API to any origin.
// The API's own public origin is always allowed so the Swagger UI served by this
// server keeps working even if ALLOWED_ORIGINS is missing on the host.
// Apple Sign In's callback uses response_mode=form_post, so the browser POSTs the
// auth code from appleid.apple.com with an Origin header. Without trusting that
// origin the CORS middleware 403s the callback before it reaches the controller.
const APPLE_OAUTH_ORIGIN = "https://appleid.apple.com";
const allowedOrigins = Array.from(
  new Set(
    [
      ...(process.env.ALLOWED_ORIGINS
        ? process.env.ALLOWED_ORIGINS.split(",").map((o) => o.trim())
        : []),
      process.env.API_URL,
      APPLE_OAUTH_ORIGIN,
    ].filter((o): o is string => Boolean(o)),
  ),
);

const io = new Server(server, {
  cors: {
    origin: (origin, callback) => {
      if (!origin || allowedOrigins.includes(origin)) {
        callback(null, true);
      } else {
        callback(new Error("Not allowed by CORS"));
      }
    },
    credentials: true,
    methods: ["GET", "POST"],
  },
});

// Shared pub/sub adapter so messages, presence, and call signaling fan out
// across all instances instead of only the process the socket is connected to.
const redisPub = getRedisPubClient();
const redisSub = getRedisSubClient();
if (redisPub && redisSub) {
  io.adapter(createAdapter(redisPub, redisSub));
  console.log("[socket.io] Redis adapter enabled");
}

const strictAuthLimiter = createRateLimiter("auth-strict", 15 * 60 * 1000, {
  windowMs: 15 * 60 * 1000,
  max: 20,
  message: { success: false, error: "Too many requests, please try again later" },
  standardHeaders: true,
  legacyHeaders: false,
});
const refreshLimiter = createRateLimiter("auth-refresh", 15 * 60 * 1000, {
  windowMs: 15 * 60 * 1000,
  max: 300,
  message: { success: false, error: "Too many requests, please try again later" },
  standardHeaders: true,
  legacyHeaders: false,
});
const logoutLimiter = createRateLimiter("auth-logout", 15 * 60 * 1000, {
  windowMs: 15 * 60 * 1000,
  max: 60,
  message: { success: false, error: "Too many requests, please try again later" },
  standardHeaders: true,
  legacyHeaders: false,
});
const oauthLimiter = createRateLimiter("auth-oauth", 15 * 60 * 1000, {
  windowMs: 15 * 60 * 1000,
  max: 60,
  message: { success: false, error: "Too many requests, please try again later" },
  standardHeaders: true,
  legacyHeaders: false,
});

app.use(helmet());
// Gzip/deflate every compressible response. The tour-site catalogue and other
// large JSON payloads shrink by ~70–80%, which matters most on mobile data.
app.use(compression());
// Correlation id for every request: echoed as X-Request-Id and recorded on audit
// rows. Must come before morgan so the id is available to request-scoped logging.
app.use(requestId);
app.use(
  express.json({
    verify: (req, _res, buf) => {
      // Preserve the exact bytes so provider webhooks (Stripe) can verify their
      // HMAC signature against the raw payload rather than a re-serialization.
      (req as typeof req & { rawBody?: string }).rawBody = buf.toString("utf8");
    },
  }),
);
// urlencoded body parsing for the Apple Sign In callback (response_mode=form_post),
// which posts its auth code/state as application/x-www-form-urlencoded.
app.use(express.urlencoded({ extended: true }));
app.use(
  cors({
    origin: (origin, callback) => {
      if (!origin || allowedOrigins.includes(origin)) {
        callback(null, true);
      } else {
        callback(new Error("Not allowed by CORS"));
      }
    },
    credentials: true,
  }),
);
app.use(morgan(process.env.NODE_ENV === "production" ? "combined" : "dev"));
// Block requests originating from disallowed countries (e.g. NG).
app.use(blockedCountryGate);
app.use(sessionConfig);
app.use(passport.initialize());
app.use(passport.session());
// Maintenance gate (§3.14): 503s non-admin traffic for modules under
// maintenance. Admins bypass; /health, /system/* and /admin/* are exempt.
// Registered before every router so login/registration gating works too.
app.use(maintenanceGate);

checkPendingPaymentsJob();
subscriptionExpiryJob();
appleSubscriptionReconcileJob();
weeklyDigestJob();
channelGrantReverifyJob();
datingProximityJob();
dailyBriefJob();
dataRetentionJob();
verificationProcessingJob();
contentModerationJob();
intakeRetentionJob();
logYouTubeGateStatus();
setupSwagger(app);

/**
 * @swagger
 * /health:
 *   get:
 *     summary: Health check endpoint
 *     description: Returns the current status, uptime, and timestamp of the server
 *     tags: [System]
 *     responses:
 *       200:
 *         description: Server is healthy
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 status:
 *                   type: string
 *                   example: OK
 *                 uptime:
 *                   type: number
 *                   description: Server uptime in seconds
 *                   example: 12345.678
 *                 timestamp:
 *                   type: string
 *                   format: date-time
 *                   example: 2026-05-04T10:00:00Z
 *                 env:
 *                   type: string
 *                   description: Deployment environment (APP_ENV, falling back to NODE_ENV)
 *                   example: staging
 */
app.get("/health", (_req, res) => {
  res.status(200).json({
    status: "OK",
    uptime: process.uptime(),
    timestamp: new Date(),
    env: process.env.APP_ENV ?? process.env.NODE_ENV ?? "development",
  });
});

// Per-endpoint rate limits: strict on credential-bearing flows, generous on
// token refresh and OAuth so legitimate clients are not blocked.
app.use("/auth/login", strictAuthLimiter);
app.use("/auth/register", strictAuthLimiter);
app.use("/auth/verify-otp", strictAuthLimiter);
app.use("/auth/resend-otp", strictAuthLimiter);
app.use("/auth/request-reset-password", strictAuthLimiter);
app.use("/auth/reset-password", strictAuthLimiter);
app.use("/auth/refresh-token", refreshLimiter);
app.use("/auth/logout", logoutLimiter);
app.use("/auth/google", oauthLimiter);
app.use("/auth/facebook", oauthLimiter);
app.use("/auth/apple", oauthLimiter);

app.use("/auth", PasswordRoutes);
app.use("/auth", OauthRoutes);
app.use("/auth", FacebookRoutes);
app.use("/auth", AppleRoutes);
// Dedicated admin-API limiter (§3.1): /admin/* previously had no throttle at
// all. Admin login shares POST /auth/login with customers, so it stays under
// authLimiter; everything under /admin/* gets this stricter bucket.
const adminApiLimiter = createRateLimiter("admin", 15 * 60 * 1000, {
  windowMs: 15 * 60 * 1000,
  max: 300,
  message: { success: false, error: "Too many requests, please try again later" },
  standardHeaders: true,
  legacyHeaders: false,
});
app.use("/admin", adminApiLimiter);
app.use("/upload", ImageUploadRoutes);
app.use("/media/images", ImageProxyRoutes);
const paymentLimiter = createRateLimiter("payment", 15 * 60 * 1000, {
  windowMs: 15 * 60 * 1000,
  max: 50,
  message: { success: false, error: "Too many payment requests, please try again later" },
  standardHeaders: true,
  legacyHeaders: false,
});

app.use("/payment", paymentLimiter, PaymentRoutes);
app.use("/tours", TourRoutes);
app.use("/profile", ProfileRoutes);
app.use("/verification", VerificationRoutes);
app.use("/verification/identity", IdentityVerificationRoutes);
app.use("/verification/cards", VerificationVaultRoutes);
app.use("/content", ContentModerationRoutes);
// Spec-compatible alias for member posts feed (community here also has /community videos).
app.use("/api/community", ContentModerationRoutes);
app.use("/users", UsersRoutes);
app.use("/api/users", UsersRoutes);
app.use(ForumsRoutes);
app.use(ListingsRoutes);
app.use(CrowdfundingRoutes);
app.use(WebinarsRoutes);
app.use(DailyBriefRoutes);
app.use(EventsRoutes);
app.use(GuidesRoutes);
const intakeLimiter = createRateLimiter("intake", 15 * 60 * 1000, {
  windowMs: 15 * 60 * 1000,
  max: 20,
  message: { success: false, error: "Too many requests, please try again later" },
  standardHeaders: true,
  legacyHeaders: false,
});
app.use("/intakes", intakeLimiter, ServiceIntakeRoutes);
app.use("/intake", intakeLimiter, ServiceIntakeRoutes); // handoff alias (app calls /intake/requests)
app.use("/profile", ProfileEthnicityRoutes);

app.use("/admin", AdminRoutes);
app.use("/admin", AdminAuthRoutes);
app.use("/admin", AdminDepartmentsRoutes);
app.use("/admin/notifications", AdminAnnouncementsRoutes);
app.use("/admin/notifications", AdminNotificationsRoutes);
app.use("/admin", AdminConsoleRoutes);
app.use("/admin", AdminProfileRoutes);
app.use("/admin/verifications", AdminVerificationRoutes);
app.use("/admin/verification-cards", AdminVerificationVaultRoutes);
app.use("/admin/moderation", AdminContentModerationRoutes);
app.use("/admin/forums", AdminForumsRoutes);
app.use("/admin/briefs", AdminDailyBriefRoutes);
app.use("/admin/listings", AdminListingsRoutes);
app.use("/admin/crowdfunding", AdminCrowdfundingRoutes);
app.use("/admin/events", AdminEventsRoutes);
app.use("/admin/guides", AdminGuidesRoutes);
app.use("/admin", AdminPaymentGatewayRoutes);
app.use("/admin/payments", AdminPaymentsRoutes);
app.use("/admin/dating", AdminDatingRoutes);
app.use("/admin", AdminSubscriptionsRoutes);
app.use("/admin/settings", AdminSettingsRoutes);
app.use("/admin/maintenance", AdminMaintenanceRoutes);
app.use("/admin", AdminActivityRoutes);
app.use("/admin/support", AdminSupportRoutes);
app.use("/admin/intakes", AdminServiceIntakeRoutes);
app.use("/admin/dashboard", AdminDashboardRoutes);
app.use("/admin/tours", AdminToursRoutes);
app.use("/system", SystemRoutes);

// NOTE: Visa on Arrival retired (§7) — /visa-requests routes removed.

app.use("/itinerary", ItineraryGenRoutes);
app.use("/pending-sites", PendingSitesRoutes);
app.use("/tour-sites", TourSitesRoutes);
app.use("/tour-sites", SitePhotosRoutes);
app.use("/providers", ProviderRoutes);
// Phase 2.1 — Message routes wired up (previously registered but never connected to Socket.IO)
app.use("/messages", MessageRoutes);
app.use("/calls", CallsRoutes);
app.use("/devices", DevicesRoutes);
app.use("/support", SupportRoutes);
app.use("/contacts", ContactsRoutes);
app.use("/deep-links", DeepLinksRoutes);
app.use("/deferred-deep-links", DeepLinksRoutes);
app.use("/install", DeepLinksRoutes);
// Phase 3.1 — Membership Plans & Tiers
app.use("/membership", MembershipRoutes);
app.use("/subscriptions", SubscriptionsRoutes);
// Dating module
app.use("/dating", DatingRoutes);
// Jurisdiction / geo-IP check
app.use("/geo", GeoRoutes);
// Data policy (public read + admin edit)
app.use("/data-policy", DataPolicyRoutes);
// FAQ (public read + admin CRUD)
app.use("/faq", FaqRoutes);
// Community video feed (YouTube subscribe funnel + analytics)
app.use("/community/connections", CommunityConnectionsRoutes);
app.use("/api/connections", ConnectionsRoutes);
app.use("/connections", ConnectionsRoutes);
app.use("/community/listings", CommunityListingsRoutes);
app.use("/community", CommunityRoutes);
app.use("/share", ShareRoutes);
app.use("/diary", MemberDiaryRoutes);
app.use("/member-diary", MemberDiaryRoutes);
// Business App + Main App property workflow under the versioned API surface.
// Existing non-prefixed routes above stay untouched for backward compatibility.
app.use("/api/v1", BusinessRoutes);
app.get("/download", appDownload);

app.get("/", (_req, res) => {
  res.status(200).json({
    name: "Diaspora Sync API",
    version: "1.0.0",
    status: "OK",
    health: "/health",
    docs: "/api-docs",
    timestamp: new Date(),
  });
});

// Express 5 catch-all: "/{*splat}" matches every path including the root "/"
// /sentry-debug - throw an intentional error to verify Sentry captures events.
/**
 * @swagger
 * /sentry-debug:
 *   get:
 *     summary: Trigger a test error to verify Sentry is capturing events
 *     tags: [System]
 *     responses:
 *       500:
 *         description: The intentionally thrown error
 */
app.get("/sentry-debug", () => {
  throw new Error("Sentry test error - this is intentional");
});

// (the previous "/*path" only matched paths with at least one segment).
app.use("/{*splat}", (req: express.Request, res: express.Response) => {
  const path = req.params.splat;
  const displayPath = Array.isArray(path) ? path.join("/") : (path ?? "");
  fail(res, 404, `Endpoint '/${displayPath}' not found`);
});

// Capture unhandled errors with Sentry before responding. Registered after all
// controllers so route errors are reported; our custom error middleware below
// still handles the response. Skipped when Sentry is disabled (no SENTRY_DSN).
if (Sentry.getClient()) {
  Sentry.setupExpressErrorHandler(app);
}

app.use((err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  if (err.message === "Not allowed by CORS") {
    fail(
      res,
      403,
      `Origin not allowed by CORS. Add it to ALLOWED_ORIGINS (or no Origin header for native clients)`,
    );
    return;
  }
  const bodyError = err as Error & { status?: number; type?: string };
  if (bodyError instanceof SyntaxError && bodyError.status === 400 && "body" in bodyError) {
    fail(res, 400, "Invalid JSON body");
    return;
  }
  console.error(err.stack);
  fail(res, 500, "Internal server error");
});

setupSocketHandlers(io);
setSocketIO(io);
// Phase 2.1 — Inject Socket.IO instance into messages controller so it can emit real-time events
setIoInstance(io);
// Calls module — inject Socket.IO for call lifecycle events
setCallIoInstance(io);
// Dating module — inject Socket.IO instance for match events
setDatingIoInstance(io);

// Initialize Firebase Admin for push notifications (no-op when not configured)
initFirebase();
// Initialize APNs provider for iOS VoIP call pushes (no-op when not configured)
initApns();
// Durable missed-call expiry worker (runs every 10s)
setCallExpiryIo(io);
callExpiryJob();
// Durable call-push delivery worker (sends outbox rows + fetches Expo receipts)
pushDeliveryJob();

export { server };
export default app;
