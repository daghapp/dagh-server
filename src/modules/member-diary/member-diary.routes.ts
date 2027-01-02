import express from "express";
import protectedRoute from "../../middleware/protected.js";
import { MemberDiaryController } from "./member-diary.controller.js";

const router = express.Router();
const c = new MemberDiaryController();

router.use(protectedRoute);

router.get("/", c.list.bind(c));
router.post("/", c.create.bind(c));
router.get("/entries", c.list.bind(c));
router.post("/entries", c.create.bind(c));
router.get("/references", c.references.bind(c));
router.get("/entries/:id", c.get.bind(c));
router.patch("/entries/:id", c.update.bind(c));
router.put("/entries/:id", c.update.bind(c));
router.delete("/entries/:id", c.remove.bind(c));
router.get("/:id", c.get.bind(c));
router.patch("/:id", c.update.bind(c));
router.put("/:id", c.update.bind(c));
router.delete("/:id", c.remove.bind(c));

export { router };
