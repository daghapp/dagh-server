import express from "express";
import protectedRoute from "../../middleware/protected.js";
import { requirePermission, PERMISSIONS } from "../../middleware/permissions.js";
import { GuidesController } from "./guides.controller.js";

const router = express.Router();
const c = new GuidesController();

router.get(
  "/",
  protectedRoute,
  requirePermission(PERMISSIONS.CONTENT.VIEW),
  c.adminList.bind(c),
);
router.post(
  "/",
  protectedRoute,
  requirePermission(PERMISSIONS.CONTENT.MODERATE),
  c.adminCreate.bind(c),
);
router.patch(
  "/:id",
  protectedRoute,
  requirePermission(PERMISSIONS.CONTENT.MODERATE),
  c.adminUpdate.bind(c),
);
router.delete(
  "/:id",
  protectedRoute,
  requirePermission(PERMISSIONS.CONTENT.MODERATE),
  c.adminDelete.bind(c),
);

export { router };
