import express from "express";
import { ShareController } from "./share.controller.js";
import { deepLinksController } from "../deep-links/deep-links.controller.js";
import protectedRoute from "../../middleware/protected.js";

const router = express.Router();
const controller = new ShareController();

export const appDownload = controller.download.bind(controller);

router.get("/download", appDownload);
router.get("/app", controller.appPreview.bind(controller));

// Public preview pages (no auth) for crawlers and browsers.
router.get("/:type/:id", controller.preview.bind(controller));

// Authenticated link generation for in-app sharing.
router.post("/links", protectedRoute, controller.createLink.bind(controller));

// Smart deep link helpers (aliases).
router.post("/smart-links", protectedRoute, controller.createLink.bind(controller));
router.get("/resolve", deepLinksController.resolve.bind(deepLinksController));
router.get("/resolve/:token", deepLinksController.resolve.bind(deepLinksController));
router.post("/resolve", deepLinksController.resolve.bind(deepLinksController));

export { router as ShareRoutes };
export default router;
