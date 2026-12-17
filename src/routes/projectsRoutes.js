import { Router } from "express";
import {
  getSection,
  updateSection,
  projects,
  updateProjectImage,
  deleteProjectImage,
  updateProjectModalImage,
  deleteProjectModalImage,
  updateProjectModalVideo,
  deleteProjectModalVideo,
} from "../controllers/projectsController.js";
import { protect } from "../middleware/auth.js";
import { uploadImage, uploadVideo } from "../middleware/upload.js";

const router = Router();

router.get("/section", getSection);
router.put("/section", protect, updateSection);

router.get("/", projects.list);
// Must be registered before "/:id" or Express would treat "reorder" as an id.
router.put("/reorder", protect, projects.reorder);
router.get("/:id", projects.getOne);
router.post("/", protect, projects.create);
router.put("/:id", protect, projects.update);
router.delete("/:id", protect, projects.remove);
router.put("/:id/image", protect, uploadImage, updateProjectImage);
router.delete("/:id/image", protect, deleteProjectImage);
router.put("/:id/modal-image", protect, uploadImage, updateProjectModalImage);
router.delete("/:id/modal-image", protect, deleteProjectModalImage);
router.put("/:id/modal-video", protect, uploadVideo, updateProjectModalVideo);
router.delete("/:id/modal-video", protect, deleteProjectModalVideo);

export default router;
