import express from "express";
import protectedRoute from "../../middleware/protected.js";
import { ServiceIntakeController } from "./service-intake.controller.js";

const router = express.Router();
const c = new ServiceIntakeController();

// Client/member intake submission
router.post("/", protectedRoute, c.create.bind(c));
router.get("/mine", protectedRoute, c.mine.bind(c));
router.get("/:id", protectedRoute, c.get.bind(c));

export { router };
