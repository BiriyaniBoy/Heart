import mongoose from "mongoose";
import { ApiError } from "./ApiError.js";
import { sanitizeBody } from "./sanitizeBody.js";
import { notifyPortfolioRevalidate } from "./notifyPortfolio.js";

/**
 * Standard REST CRUD for a top-level collection (e.g. Company, Experience,
 * Project — independent entities the admin adds/removes one at a time).
 * Every resource that needs this shape reuses it instead of re-implementing
 * the same five handlers.
 */
export function createCrudController(Model, { sortField = "order" } = {}) {
  return {
    list: async (req, res) => {
      const docs = await Model.find().sort({ [sortField]: 1, createdAt: 1 });
      res.json({ success: true, data: docs });
    },

    getOne: async (req, res) => {
      const doc = await Model.findById(req.params.id);
      if (!doc) throw new ApiError(404, "Not found");
      res.json({ success: true, data: doc });
    },

    create: async (req, res) => {
      const body = sanitizeBody(req.body);
      // New items go to the end of the list unless the client picked a
      // position — otherwise the schema default (0) would drop them in
      // between already-ordered items.
      if (typeof body[sortField] !== "number") {
        const last = await Model.findOne().sort({ [sortField]: -1 }).select(sortField);
        body[sortField] = last ? (last[sortField] ?? 0) + 1 : 0;
      }
      const doc = await Model.create(body);
      notifyPortfolioRevalidate();
      res.status(201).json({ success: true, data: doc });
    },

    update: async (req, res) => {
      const doc = await Model.findByIdAndUpdate(req.params.id, sanitizeBody(req.body), {
        returnDocument: "after",
        runValidators: true,
      });
      if (!doc) throw new ApiError(404, "Not found");
      notifyPortfolioRevalidate();
      res.json({ success: true, data: doc });
    },

    /**
     * Sets the display order of the whole collection in one call.
     * Body: { ids: [id, id, ...] } — every document's id, in the order it
     * should be shown (index 0 shows first). Sending the full list (not
     * just "move X to N") keeps the stored order dense and gap-free.
     */
    reorder: async (req, res) => {
      const ids = req.body?.ids;
      if (!Array.isArray(ids) || ids.length === 0) {
        throw new ApiError(400, "ids must be a non-empty array");
      }
      const unique = new Set(ids.map(String));
      if (unique.size !== ids.length) throw new ApiError(400, "ids must not contain duplicates");
      if (!ids.every((id) => mongoose.isValidObjectId(id))) throw new ApiError(400, "ids contains an invalid id");

      const total = await Model.countDocuments();
      const matched = await Model.countDocuments({ _id: { $in: ids } });
      if (matched !== ids.length || total !== ids.length) {
        throw new ApiError(400, "ids must list every item exactly once — reload and try again");
      }

      await Model.bulkWrite(
        ids.map((id, index) => ({
          updateOne: { filter: { _id: id }, update: { $set: { [sortField]: index } } },
        }))
      );
      notifyPortfolioRevalidate();

      const docs = await Model.find().sort({ [sortField]: 1, createdAt: 1 });
      res.json({ success: true, data: docs });
    },

    remove: async (req, res) => {
      const doc = await Model.findByIdAndDelete(req.params.id);
      if (!doc) throw new ApiError(404, "Not found");
      notifyPortfolioRevalidate();
      res.json({ success: true, data: doc });
    },
  };
}
