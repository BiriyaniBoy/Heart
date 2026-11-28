import { Router } from "express";
import {
  getAnalytics,
  listVisitors,
  deleteVisitor,
  listMessages,
  deleteThread,
  deleteMessage,
} from "../controllers/engagementController.js";
import { protect } from "../middleware/auth.js";

/**
 * Admin-only engagement data from Firestore. (The public, unauthenticated
 * `POST /api/engagement/messages/check` ping is mounted separately in app.js,
 * ahead of the CORS allow-list, because the public portfolio calls it.)
 */
const router = Router();

router.use(protect);

router.get("/analytics", getAnalytics);
router.get("/visitors", listVisitors);
router.delete("/visitors/:id", deleteVisitor);
router.get("/messages", listMessages);
router.delete("/messages/:email", deleteThread);
router.delete("/messages/:email/message", deleteMessage);

export default router;
