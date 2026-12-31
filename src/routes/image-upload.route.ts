import expres from "express";
import multer from "multer";
import { ImageUploadController } from "../modules/common/image-upload.controller.js";
import upload from "../middleware/cloudinary-upload.js";
import videoUpload from "../middleware/video-upload.js";
import protectedRoute from "../middleware/protected.js";
import { fail } from "../helpers/response.js";

const router = expres.Router();
const imageUploadController = new ImageUploadController();

const handleUploadError: expres.ErrorRequestHandler = (err, _req, res, next) => {
  if (res.headersSent) {
    return next(err);
  }
  if (err instanceof multer.MulterError) {
    if (err.code === "LIMIT_FILE_SIZE") {
      return fail(res, 413, "File too large. Maximum size is 10MB.");
    }
    return fail(res, 400, `Upload error: ${err.message}`);
  }
  const message = err instanceof Error ? err.message : "";
  if (message.includes("Only image files")) {
    return fail(res, 400, message);
  }
  // Cloudinary reports unsupported/undecodable files with varied wording
  // ("Invalid image file", "Format ... not allowed", etc.). Treat any of those
  // as a 400 so clients get an actionable error instead of a generic 500.
  if (/cloudinary|invalid image|not allowed|unsupported/i.test(message)) {
    return fail(res, 400, "Upload failed. Please provide a valid image or PDF.");
  }
  next(err);
};

/**
 * @swagger
 * /upload:
 *   post:
 *     summary: Upload an image
 *     description: Uploads an image file to the server (e.g., to Cloudinary)
 *     tags: [Image Upload]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         multipart/form-data:
 *           schema:
 *             type: object
 *             required:
 *               - image
 *             properties:
 *               image:
 *                 type: string
 *                 format: binary
 *                 description: Image file to upload (JPEG, PNG, GIF, etc.)
 *     responses:
 *       200:
 *         description: Image uploaded successfully
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                   example: true
 *                 message:
 *                   type: string
 *                   example: Image uploaded successfully
 *                 url:
 *                   type: string
 *                   format: uri
 *                   description: URL of the uploaded image
 *                   example: https://res.cloudinary.com/demo/image/upload/sample.jpg
 *                 publicId:
 *                   type: string
 *                   description: Public ID of the uploaded image
 *                   example: sample
 *       400:
 *         description: Invalid request - No image provided or invalid file format
 *       500:
 *         description: Internal server error - Upload failed
 */
// Phase 1.3 — Added protectedRoute middleware to prevent unauthenticated uploads to Cloudinary
router.post(
  "/",
  protectedRoute,
  upload.single("image"),
  handleUploadError,
  imageUploadController.uploadImage.bind(imageUploadController),
);

const handleVideoUploadError: expres.ErrorRequestHandler = (err, _req, res, next) => {
  if (res.headersSent) return next(err);
  if (err instanceof multer.MulterError) {
    if (err.code === "LIMIT_FILE_SIZE") {
      return fail(res, 413, "File too large. Maximum size is 100MB.");
    }
    return fail(res, 400, `Upload error: ${err.message}`);
  }
  const message = err instanceof Error ? err.message : "";
  if (message.includes("Only video files")) return fail(res, 400, message);
  if (/cloudinary|invalid video|not allowed|unsupported/i.test(message)) {
    return fail(res, 400, "Upload failed. Please provide a valid video file.");
  }
  next(err);
};

/**
 * @swagger
 * /upload/video:
 *   post:
 *     summary: Upload a video for a community post or discussion thread
 *     description: Accepts MP4, MOV, M4V, WEBM, MKV, AVI or 3GP up to 100MB.
 *     tags: [Image Upload]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         multipart/form-data:
 *           schema:
 *             type: object
 *             required: [video]
 *             properties:
 *               video:
 *                 type: string
 *                 format: binary
 *     responses:
 *       201:
 *         description: Video uploaded; returns `{ url, publicId, format, size, mediaType }`
 *       400:
 *         description: Invalid file or missing video
 *       413:
 *         description: File exceeds 100MB
 */
router.post(
  "/video",
  protectedRoute,
  videoUpload.single("video"),
  handleVideoUploadError,
  imageUploadController.uploadVideo.bind(imageUploadController),
);

/**
 * @swagger
 * /upload/signature:
 *   post:
 *     summary: Get signed parameters for a direct Cloudinary upload
 *     description: >
 *       Returns `{ cloudName, apiKey, uploadUrl, params, signature }`. POST the
 *       file plus `api_key` and every entry of `params` (unchanged) and
 *       `signature` to `uploadUrl`. Use this to upload several verification
 *       files in parallel without routing bytes through the API server.
 *     tags: [Image Upload]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Signed upload parameters
 *       503:
 *         description: Cloudinary is not configured
 *       500:
 *         description: Internal server error
 */
router.post(
  "/signature",
  protectedRoute,
  imageUploadController.signUpload.bind(imageUploadController),
);

export { router };
