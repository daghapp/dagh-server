import multer from "multer";
import { CloudinaryStorage, type CloudinaryStorageOptions } from "multer-storage-cloudinary-v2";
import cloudinary from "../config/cloudinary.js";

// Mobile clients don't always report a clean MIME type: iOS captures HEIC/HEIF
// by default and some React Native pickers send `application/octet-stream` for
// perfectly valid images. Rejecting those silently left verification uploads
// empty (no face scan / document URL persisted). We accept the real-world image
// formats and fall back to the filename extension for generic binary streams.
const ALLOWED_IMAGE_MIME = /^image\/(jpe?g|png|webp|heic|heif|gif|bmp|tiff?)$/i;
const GENERIC_BINARY_MIME = new Set(["application/octet-stream", "binary/octet-stream"]);
const ALLOWED_EXTENSION = /\.(jpe?g|png|webp|heic|heif|gif|bmp|tiff?|pdf)$/i;

const storage = new CloudinaryStorage({
  cloudinary: cloudinary as unknown as CloudinaryStorageOptions["cloudinary"],
  params: async (req, file) => ({
    folder: "dagh/uploads",
    resource_type: "auto",
    allowed_formats: ["jpg", "jpeg", "png", "webp", "heic", "heif", "gif", "bmp", "tiff", "pdf"],
    quality: "auto",
    fetch_format: "auto",
    public_id: `${Date.now()}-${file.originalname.split(".")[0]}`,
  }),
});

const upload = multer({
  storage,
  limits: {
    fileSize: 10 * 1024 * 1024, // 10MB (§3.5 tour drop zone)
  },
  fileFilter: (req, file, cb) => {
    const isAllowedImage = ALLOWED_IMAGE_MIME.test(file.mimetype);
    const isPdf = file.mimetype === "application/pdf";
    const isGenericImage =
      GENERIC_BINARY_MIME.has(file.mimetype) && ALLOWED_EXTENSION.test(file.originalname);

    if (isAllowedImage || isPdf || isGenericImage) {
      cb(null, true);
    } else {
      cb(new Error("Only image files (JPG, PNG, HEIC, WEBP) and PDFs are allowed"));
    }
  },
});

export default upload;
