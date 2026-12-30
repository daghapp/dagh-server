import express from "express";
import optionalAuth from "../../middleware/optionalAuth.js";
import protectedRoute from "../../middleware/protected.js";
import { DailyBriefController } from "./daily-brief.controller.js";

const router = express.Router();
const c = new DailyBriefController();

// Public reads. A bearer token (when present) enables per-member re-ranking
// without making the endpoint require auth.
router.get("/briefs", optionalAuth, c.list.bind(c));
router.get("/briefs/latest", optionalAuth, c.latest.bind(c));
router.get("/briefs/pending", protectedRoute, c.pending.bind(c));
router.get("/briefs/preferences", protectedRoute, c.getPreferences.bind(c));
router.put("/briefs/preferences", protectedRoute, c.updatePreferences.bind(c));
router.get("/briefs/state", protectedRoute, c.state.bind(c));
router.get("/briefs/saved", protectedRoute, c.saved.bind(c));
router.get("/briefs/:date", optionalAuth, c.byDate.bind(c));

// Engagement feedback used to learn what each member actually reads.
router.post("/briefs/:id/interactions", protectedRoute, c.recordInteraction.bind(c));
router.post("/briefs/:id/seen", protectedRoute, c.markSeen.bind(c));

export { router };
