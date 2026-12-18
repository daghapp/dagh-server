import express from "express";
import protectedRoute from "../../middleware/protected.js";
import { EventsController } from "./events.controller.js";

const router = express.Router();
const c = new EventsController();

router.get("/events", c.list.bind(c));
router.get("/events/:id", c.get.bind(c));
router.post("/events/:id/register", protectedRoute, c.register.bind(c));

export { router };
