import { Request, Response } from "express";
import { created, fail, ok } from "../../helpers/response.js";
import { v2 as cloudinary } from "cloudinary";

cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET,
});

interface CloudinaryFile extends Express.Multer.File {
  format?: string;
}

export class ImageUploadController {
  /**
   * Signed parameters for a direct browser/app upload to Cloudinary.
   *
   * Uploading straight to Cloudinary removes the API server from the byte path
   * and lets the client send several files in parallel, which is what makes
   * verification (selfie + document front/back) feel fast on mobile data. The
   * signature covers the folder, timestamp, and allowed formats, so the client
   * cannot widen them.
   */
  async signUpload(req: Request, res: Response) {
    try {
      const cloudName = process.env.CLOUDINARY_CLOUD_NAME;
      const apiKey = process.env.CLOUDINARY_API_KEY;
      const apiSecret = process.env.CLOUDINARY_API_SECRET;
      if (!cloudName || !apiKey || !apiSecret) {
        return fail(res, 503, "Uploads are not configured");
      }

      const requestedType = String(req.body?.type ?? req.query?.type ?? "image").toLowerCase();
      const isVideo = requestedType === "video";
      const params = {
        timestamp: Math.floor(Date.now() / 1000),
        folder: isVideo ? "dagh/videos" : "dagh/uploads",
        allowed_formats: isVideo
          ? "mp4,mov,m4v,webm,mkv,avi,3gp"
          : "jpg,jpeg,png,webp,heic,heif,pdf",
      };
      const signature = cloudinary.utils.api_sign_request(params, apiSecret);

      return ok(
        res,
        {
          cloudName,
          apiKey,
          uploadUrl: `https://api.cloudinary.com/v1_1/${cloudName}/${isVideo ? "video" : "auto"}/upload`,
          params,
          signature,
          // The same signature can be reused for several files until it
          // expires, so the app can request once and upload selfie + document
          // sides in parallel.
          expiresAt: new Date((params.timestamp + 3600) * 1000).toISOString(),
          maxFileSizeBytes: isVideo ? 100 * 1024 * 1024 : 10 * 1024 * 1024,
        },
        "Signed upload parameters created",
      );
    } catch (error) {
      console.error("Sign upload error:", error);
      return fail(res, 500, "Failed to sign upload");
    }
  }

  async uploadImage(req: Request, res: Response) {
    try {
      const file = req.file as CloudinaryFile | undefined;

      if (!file) {
        return fail(res, 400, "No file uploaded");
      }

      // Client-side validation standards are enforced on the mobile app:
      // - Maximum file size: 10MB
      // - Accepted formats: JPEG, PNG
      // - Minimum resolution: 800x600 pixels
      // These are checked client-side before upload to prevent bloated storage.

      // Cloud function triggers on upload to:
      // 1. Compress the image
      // 2. Generate optimized thumbnails (WebP format) for fast mobile rendering
      // 3. Run automated image moderation to screen for inappropriate content

      return created(
        res,
        {
          url: file.path,
          publicId: file.filename,
          format: file.format || file.mimetype.split("/")[1],
          size: file.size,
        },
        "Upload successful - image will be processed automatically",
      );
    } catch (error) {
      console.error("Upload error:", error);
      return fail(res, 500, "Upload failed");
    }
  }

  async uploadVideo(req: Request, res: Response) {
    try {
      const file = req.file as CloudinaryFile | undefined;
      if (!file) {
        return fail(res, 400, "No file uploaded");
      }

      return created(
        res,
        {
          url: file.path,
          publicId: file.filename,
          format: file.format || file.mimetype.split("/")[1],
          size: file.size,
          mediaType: "video",
        },
        "Upload successful",
      );
    } catch (error) {
      console.error("Upload video error:", error);
      return fail(res, 500, "Upload failed");
    }
  }
}
