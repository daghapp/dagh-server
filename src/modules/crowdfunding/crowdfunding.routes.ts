import express from "express";
import protectedRoute from "../../middleware/protected.js";
import optionalAuth from "../../middleware/optionalAuth.js";
import { CrowdfundingController } from "./crowdfunding.controller.js";
import { requireVerified } from "../../middleware/require-verified.js";

const router = express.Router();
const c = new CrowdfundingController();

router.get("/campaigns", optionalAuth, c.list.bind(c));
router.get("/campaigns/:id", optionalAuth, c.get.bind(c));
router.post("/campaigns", protectedRoute, requireVerified("fundraise"), c.createCampaign.bind(c));
router.post(
  "/campaigns/:id/publish",
  protectedRoute,
  requireVerified("fundraise"),
  c.publish.bind(c),
);
router.patch("/campaigns/:id", protectedRoute, requireVerified("fundraise"), c.update.bind(c));
router.post("/campaigns/:id/contribute", protectedRoute, c.contribute.bind(c));
router.get("/campaigns/:id/contributions", c.contributions.bind(c));
router.post(
  "/campaigns/:id/contributions/:contributionId/confirm",
  protectedRoute,
  c.confirmManual.bind(c),
);
// Legacy provider webhook (kept for existing integrations). Signature-verified
// Stripe/PayPal webhook routes are also exposed under /payment/webhooks/*.
router.post("/payment/webhooks/crowdfunding", c.webhook.bind(c));
router.post("/payment/webhooks/crowdfunding/stripe", c.stripeWebhook.bind(c));
router.post("/payment/webhooks/crowdfunding/paypal", c.paypalWebhook.bind(c));

export { router };
