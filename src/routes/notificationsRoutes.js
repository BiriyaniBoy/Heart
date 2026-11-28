import { Router } from "express";
import { registerDevice, unregisterDevice, sendTestNotification } from "../controllers/notificationsController.js";
import { protect } from "../middleware/auth.js";

const router = Router();

router.use(protect);

router.post("/devices", registerDevice);
router.delete("/devices", unregisterDevice);
router.post("/test", sendTestNotification);

export default router;
