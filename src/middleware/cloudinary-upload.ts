import multer from "multer";
import {
  CloudinaryStorage,
  type CloudinaryStorageOptions,
} from "multer-storage-cloudinary-v2";
import cloudinary from "../config/cloudinary.js";

const storage = new CloudinaryStorage({
  cloudinary: cloudinary as unknown as CloudinaryStorageOptions["cloudinary"],
  params: async (req, file) => ({
    folder: "dagh/uploads",
    resource_type: "auto",
    allowed_formats: ["jpg", "jpeg", "png", "pdf"],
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
    const allowedTypes = ["image/jpeg", "image/jpg", "image/png", "application/pdf"];

    if (!allowedTypes.includes(file.mimetype)) {
      cb(new Error("Only JPG, PNG images and PDFs are allowed"));
    } else {
      cb(null, true);
    }
  },
});

export default upload;
