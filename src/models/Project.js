import mongoose from "mongoose";

const { Schema } = mongoose;

const statSchema = new Schema({ label: String, value: String }, { _id: false });

const linksSchema = new Schema(
  {
    github: { type: String, default: "" },
    live: { type: String, default: "" },
    appStore: { type: String, default: "" },
    playStore: { type: String, default: "" },
  },
  { _id: false }
);

const projectSchema = new Schema(
  {
    slug: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      lowercase: true,
      match: [/^[a-z0-9-]+$/, "slug may only contain lowercase letters, numbers and hyphens"],
    },
    name: { type: String, required: true, trim: true },
    categories: { type: [String], default: [] },
    rating: { type: String, default: "" },
    badges: { type: [String], default: [] },
    description: { type: String, default: "" },
    stats: { type: [statSchema], default: [] },
    features: { type: [String], default: [] },
    tech: { type: [String], default: [] },
    linkLabel: { type: String, default: "" },
    meta: { type: String, default: "" },
    links: { type: linksSchema, default: () => ({}) },
    // Optional Cloudinary screenshot — falls back to the CSS device mock
    // on the frontend when absent. width/height are the source image's
    // real pixel dimensions, so the card can size itself to the image's
    // natural aspect ratio instead of cropping or letterboxing it.
    image: {
      url: { type: String, default: null },
      publicId: { type: String, default: null },
      width: { type: Number, default: null },
      height: { type: Number, default: null },
    },
    // Content shown inside the project detail modal (image/video toggle).
    // Independent from `image`/`name`/`description` above, which are the
    // card's own thumbnail/title/blurb — modalTitle/modalDescription fall
    // back to those on the frontend when left blank.
    modalImage: {
      url: { type: String, default: null },
      publicId: { type: String, default: null },
    },
    modalVideo: {
      url: { type: String, default: null },
      publicId: { type: String, default: null },
    },
    modalTitle: { type: String, default: "" },
    modalDescription: { type: String, default: "" },
    order: { type: Number, default: 0 },
  },
  { timestamps: true }
);

export const Project = mongoose.model("Project", projectSchema);
