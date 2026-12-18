import express from "express";
import protectedRoute from "../../middleware/protected.js";
import { requirePermission, PERMISSIONS } from "../../middleware/permissions.js";
import { EventsController } from "./events.controller.js";

const router = express.Router();
const c = new EventsController();

// Admin-exclusive: members have no create/update/publish route at all.
router.get(
  "/",
  protectedRoute,
  requirePermission(PERMISSIONS.CONTENT.MODERATE),
  c.adminList.bind(c),
);
router.post(
  "/",
  protectedRoute,
  requirePermission(PERMISSIONS.CONTENT.MODERATE),
  c.adminCreate.bind(c),
);
router.get(
  "/:id",
  protectedRoute,
  requirePermission(PERMISSIONS.CONTENT.MODERATE),
  c.adminGet.bind(c),
);
router.patch(
  "/:id",
  protectedRoute,
  requirePermission(PERMISSIONS.CONTENT.MODERATE),
  c.adminUpdate.bind(c),
);
router.patch(
  "/:id/publish",
  protectedRoute,
  requirePermission(PERMISSIONS.CONTENT.MODERATE),
  c.adminPublish.bind(c),
);

export { router };
