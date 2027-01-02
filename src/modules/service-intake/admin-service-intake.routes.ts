import express from "express";
import protectedRoute from "../../middleware/protected.js";
import { ServiceIntakeController } from "./service-intake.controller.js";

const router = express.Router();
const c = new ServiceIntakeController();

router.get("/", protectedRoute, c.adminList.bind(c));
router.get("/:id/documents/:index", protectedRoute, c.adminGetDocument.bind(c));
router.get("/:id", protectedRoute, c.get.bind(c));
router.patch("/:id/status", protectedRoute, c.adminUpdateStatus.bind(c));

export { router };
