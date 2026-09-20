import { Project } from "../models/Project.js";
import { ProjectsSection } from "../models/ProjectsSection.js";
import { createCrudController } from "../utils/crudFactory.js";
import { createSingletonController } from "../utils/singletonFactory.js";
import { uploadBufferToCloudinary, deleteFromCloudinary } from "../utils/cloudinaryUpload.js";
import { notifyPortfolioRevalidate } from "../utils/notifyPortfolio.js";
import { ApiError } from "../utils/ApiError.js";

export const { get: getSection, update: updateSection } = createSingletonController(ProjectsSection);
export const projects = createCrudController(Project);

export async function updateProjectImage(req, res) {
  if (!req.file) throw new ApiError(400, "No image file uploaded (field name: image)");

  const project = await Project.findById(req.params.id);
  if (!project) throw new ApiError(404, "Project not found");

  const previousPublicId = project.image?.publicId;
  const { url, publicId, width, height } = await uploadBufferToCloudinary(req.file.buffer, {
    folder: "subhojit-portfolio/projects",
  });

  project.image = { url, publicId, width, height };
  await project.save();

  await deleteFromCloudinary(previousPublicId);
  notifyPortfolioRevalidate();
  res.json({ success: true, data: project });
}

export async function deleteProjectImage(req, res) {
  const project = await Project.findById(req.params.id);
  if (!project) throw new ApiError(404, "Project not found");

  const previousPublicId = project.image?.publicId;
  project.image = { url: null, publicId: null, width: null, height: null };
  await project.save();

  await deleteFromCloudinary(previousPublicId);
  notifyPortfolioRevalidate();
  res.json({ success: true, data: project });
}

export async function updateProjectModalImage(req, res) {
  if (!req.file) throw new ApiError(400, "No image file uploaded (field name: image)");

  const project = await Project.findById(req.params.id);
  if (!project) throw new ApiError(404, "Project not found");

  const previousPublicId = project.modalImage?.publicId;
  const { url, publicId } = await uploadBufferToCloudinary(req.file.buffer, {
    folder: "subhojit-portfolio/projects/modal",
  });

  project.modalImage = { url, publicId };
  await project.save();

  await deleteFromCloudinary(previousPublicId);
  notifyPortfolioRevalidate();
  res.json({ success: true, data: project });
}

export async function deleteProjectModalImage(req, res) {
  const project = await Project.findById(req.params.id);
  if (!project) throw new ApiError(404, "Project not found");

  const previousPublicId = project.modalImage?.publicId;
  project.modalImage = { url: null, publicId: null };
  await project.save();

  await deleteFromCloudinary(previousPublicId);
  notifyPortfolioRevalidate();
  res.json({ success: true, data: project });
}

export async function updateProjectModalVideo(req, res) {
  if (!req.file) throw new ApiError(400, "No video file uploaded (field name: video)");

  const project = await Project.findById(req.params.id);
  if (!project) throw new ApiError(404, "Project not found");

  const previousPublicId = project.modalVideo?.publicId;
  const { url, publicId } = await uploadBufferToCloudinary(req.file.buffer, {
    folder: "subhojit-portfolio/projects/modal",
    resourceType: "video",
  });

  project.modalVideo = { url, publicId };
  await project.save();

  await deleteFromCloudinary(previousPublicId, "video");
  notifyPortfolioRevalidate();
  res.json({ success: true, data: project });
}

export async function deleteProjectModalVideo(req, res) {
  const project = await Project.findById(req.params.id);
  if (!project) throw new ApiError(404, "Project not found");

  const previousPublicId = project.modalVideo?.publicId;
  project.modalVideo = { url: null, publicId: null };
  await project.save();

  await deleteFromCloudinary(previousPublicId, "video");
  notifyPortfolioRevalidate();
  res.json({ success: true, data: project });
}
