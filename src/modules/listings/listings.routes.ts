import express from "express";
import protectedRoute from "../../middleware/protected.js";
import { ListingsController } from "./listings.controller.js";
import { requireVerified } from "../../middleware/require-verified.js";

const router = express.Router();
const c = new ListingsController();

router.get("/listings", c.list.bind(c));
router.post("/listings", protectedRoute, requireVerified("list"), c.create.bind(c));
router.post("/listings/:id/submit", protectedRoute, requireVerified("list"), c.submit.bind(c));
router.post(
  "/listings/:id/verify-request",
  protectedRoute,
  requireVerified("list"),
  c.requestVerification.bind(c),
);
// A title search is a paid due-diligence service, not a read: it goes through
// the same verified-membership gate as creating a listing.
router.post(
  "/listings/search-requests",
  protectedRoute,
  requireVerified("title-search"),
  c.createSearchRequest.bind(c),
);
router.get("/listings/search-requests", protectedRoute, c.listMySearchRequests.bind(c));
router.get("/listings/search-requests/:id", protectedRoute, c.getMySearchRequest.bind(c));
// After the static /search-requests routes: Express matches in order, so
// "/listings/:id" would otherwise swallow "search-requests" as an id.
router.get("/listings/:id", c.get.bind(c));

export { router };
