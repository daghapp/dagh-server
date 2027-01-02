import express from "express";
import multer from "multer";
import protectedRoute from "../../middleware/protected.js";
import { ServiceIntakeController } from "./service-intake.controller.js";
import { fail } from "../../helpers/response.js";

const router = express.Router();
const c = new ServiceIntakeController();

// Handoff contract: /intake/requests
const docUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
});
const handleDocUploadError: express.ErrorRequestHandler = (err, _req, res, next) => {
  if (res.headersSent) return next(err);
  if (err instanceof multer.MulterError) {
    if (err.code === "LIMIT_FILE_SIZE")
      return fail(res, 413, "File too large. Maximum size is 10MB.");
    return fail(res, 400, `Upload error: ${err.message}`);
  }
  next(err);
};

router.post("/requests", protectedRoute, c.create.bind(c));
router.get("/requests", protectedRoute, c.mine.bind(c));
router.post(
  "/requests/:id/documents",
  protectedRoute,
  docUpload.single("document"),
  handleDocUploadError,
  c.uploadDocument.bind(c),
);

// Legacy/alternate paths
router.post("/", protectedRoute, c.create.bind(c));
router.get("/mine", protectedRoute, c.mine.bind(c));
router.get("/:id", protectedRoute, c.get.bind(c));

export { router };
