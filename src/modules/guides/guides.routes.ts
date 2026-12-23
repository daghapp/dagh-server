import express from "express";
import { GuidesController } from "./guides.controller.js";

const router = express.Router();
const c = new GuidesController();

router.get("/guides", c.list.bind(c));
router.get("/guides/:id", c.get.bind(c));

export { router };
