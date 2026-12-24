import express from "express";
import protectedRoute from "../../middleware/protected.js";
import { BusinessController } from "./business.controller.js";

const router = express.Router();
const c = new BusinessController();

// ── Handoff auth (Main App -> Business App) ──────────────────────────────────
router.post("/auth/apply-to-list/handoff", protectedRoute, c.issueHandoff.bind(c));
router.post("/business/auth/handoff/exchange", c.exchangeHandoff.bind(c));

// ── Business App: uploads, listings, vetting fee, legal portal ───────────────
router.post("/business/uploads/presign", protectedRoute, c.presignUpload.bind(c));
router.post("/business/listings", protectedRoute, c.createListing.bind(c));
router.get("/business/listings", protectedRoute, c.listMyListings.bind(c));
router.get("/business/listings/:id", protectedRoute, c.getMyListing.bind(c));
router.patch("/business/listings/:id", protectedRoute, c.updateListing.bind(c));
router.post("/business/listings/:id/parcel", protectedRoute, c.ingestParcel.bind(c));
router.post("/business/listings/:id/pay-vetting-fee", protectedRoute, c.payVettingFee.bind(c));
router.post(
  "/business/listings/:id/submit-verification",
  protectedRoute,
  c.submitForLegalQueue.bind(c),
);
router.post("/business/listings/:id/submit", protectedRoute, c.submitForLegalQueue.bind(c));
router.post("/business/listings/:id/legal-queue", protectedRoute, c.submitForLegalQueue.bind(c));
router.patch("/business/verifications/:id", protectedRoute, c.recordVerification.bind(c));

// ── Business App: SDR-moderated inquiries & restricted thread ────────────────
router.get("/business/inquiries", protectedRoute, c.listBusinessInquiries.bind(c));
router.post("/business/inquiries/:id/accept", protectedRoute, c.acceptInquiry.bind(c));
router.post("/business/inquiries/:id/messages", protectedRoute, c.postMessage.bind(c));
router.get("/business/inquiries/:id/messages", protectedRoute, c.listMessages.bind(c));

// ── Main App: published listings, reviews, inquiries, intelligence ───────────
router.get("/listings", c.listPublished.bind(c));
router.get("/listings/:id/reviews", c.listReviews.bind(c));
router.post("/listings/:id/reviews", protectedRoute, c.createReview.bind(c));
router.post("/listings/:id/inquire", protectedRoute, c.createInquiry.bind(c));
router.get("/listings/:id", c.getPublished.bind(c));
router.post("/inquiries/:id/messages", protectedRoute, c.postMessage.bind(c));
router.get("/inquiries/:id/messages", protectedRoute, c.listMessages.bind(c));
router.get("/intelligence/feed", c.intelligenceFeed.bind(c));
router.get("/intelligence", c.intelligenceFeed.bind(c));

export { router };
