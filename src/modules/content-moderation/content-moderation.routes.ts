import express from "express";
import protectedRoute from "../../middleware/protected.js";
import { requireVerified } from "../../middleware/require-verified.js";
import { ContentModerationController } from "./content-moderation.controller.js";

const router = express.Router();
const c = new ContentModerationController();

router.post("/posts", protectedRoute, requireVerified("post"), c.create.bind(c));
router.get("/posts", protectedRoute, c.listApproved.bind(c));
router.get("/posts/:id", protectedRoute, c.get.bind(c));
router.delete("/posts/:id", protectedRoute, c.deletePost.bind(c));
router.post("/posts/:id/appeal", protectedRoute, c.appeal.bind(c));
router.get("/posts/:id/reactions", protectedRoute, c.listReactions.bind(c));
router.post("/posts/:id/reactions", protectedRoute, c.react.bind(c));
router.put("/posts/:id/reactions", protectedRoute, c.react.bind(c));
router.delete("/posts/:id/reactions", protectedRoute, c.unreact.bind(c));
// App contract (handoff): singular /reaction
router.put("/posts/:id/reaction", protectedRoute, c.react.bind(c));
router.post("/posts/:id/reaction", protectedRoute, c.react.bind(c));
router.delete("/posts/:id/reaction", protectedRoute, c.unreact.bind(c));
router.post("/posts/:id/like", protectedRoute, c.like.bind(c));
router.delete("/posts/:id/like", protectedRoute, c.unreact.bind(c));
router.post("/posts/:id/unlike", protectedRoute, c.unreact.bind(c));
router.get("/posts/:id/comments", protectedRoute, c.listPostComments.bind(c));
router.post(
  "/posts/:id/comments",
  protectedRoute,
  requireVerified("comment"),
  c.createPostComment.bind(c),
);
router.patch("/comments/:id", protectedRoute, c.updatePostComment.bind(c));
router.delete("/comments/:id", protectedRoute, c.deletePostComment.bind(c));

export { router };
