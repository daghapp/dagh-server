import multer from "multer";
import { CloudinaryStorage, type CloudinaryStorageOptions } from "multer-storage-cloudinary-v2";
import cloudinary from "../config/cloudinary.js";

const ALLOWED_VIDEO_MIME = /^video\/(mp4|quicktime|webm|x-matroska|x-msvideo|3gpp|x-m4v)$/i;
const ALLOWED_VIDEO_EXTENSION = /\.(mp4|m4v|mov|webm|mkv|avi|3gp)$/i;
const GENERIC_BINARY_MIME = new Set(["application/octet-stream", "binary/octet-stream"]);

const storage = new CloudinaryStorage({
  cloudinary: cloudinary as unknown as CloudinaryStorageOptions["cloudinary"],
  params: async (_req, file) => ({
    folder: "dagh/videos",
    resource_type: "video",
    allowed_formats: ["mp4", "mov", "m4v", "webm", "mkv", "avi", "3gp"],
    public_id: `${Date.now()}-${file.originalname.split(".")[0]}`,
  }),
});

const upload = multer({
  storage,
  limits: {
    fileSize: 100 * 1024 * 1024, // 100MB for community post videos
  },
  fileFilter: (_req, file, cb) => {
    const isAllowedVideo = ALLOWED_VIDEO_MIME.test(file.mimetype);
    const isGenericVideo =
      GENERIC_BINARY_MIME.has(file.mimetype) && ALLOWED_VIDEO_EXTENSION.test(file.originalname);

    if (isAllowedVideo || isGenericVideo) {
      cb(null, true);
    } else {
      cb(new Error("Only video files (MP4, MOV, M4V, WEBM, MKV, AVI, 3GP) are allowed"));
    }
  },
});

export default upload;
