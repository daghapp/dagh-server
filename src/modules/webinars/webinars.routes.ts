import express from "express";
import protectedRoute from "../../middleware/protected.js";
import { WebinarsController } from "./webinars.controller.js";
import { requireVerified } from "../../middleware/require-verified.js";

const router = express.Router();
const c = new WebinarsController();

router.get("/webinars", c.list.bind(c));
router.get("/webinars/:id", c.get.bind(c));
router.post("/webinars", protectedRoute, requireVerified("host"), c.create.bind(c));
router.post("/webinars/:id/register", protectedRoute, c.register.bind(c));
router.post("/webinars/:id/paid-register", protectedRoute, c.paidRegister.bind(c));
router.post("/webinars/:id/join", protectedRoute, c.join.bind(c));
router.post("/webinars/:id/recording", protectedRoute, c.uploadRecording.bind(c));
router.get("/webinars/:id/recording", protectedRoute, c.getRecording.bind(c));

// Q&A
router.get("/webinars/:id/questions", protectedRoute, c.listQuestions.bind(c));
router.post(
  "/webinars/:id/questions",
  protectedRoute,
  requireVerified("post"),
  c.askQuestion.bind(c),
);
router.post("/webinars/:id/questions/:questionId/answer", protectedRoute, c.answerQuestion.bind(c));

// Polls
router.get("/webinars/:id/polls", protectedRoute, c.listPolls.bind(c));
router.post("/webinars/:id/polls", protectedRoute, c.createPoll.bind(c));
router.post("/webinars/:id/polls/:pollId/vote", protectedRoute, c.votePoll.bind(c));
router.patch("/webinars/:id/polls/:pollId/close", protectedRoute, c.closePoll.bind(c));

export { router };
