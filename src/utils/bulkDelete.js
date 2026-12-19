import { ApiError } from "./ApiError.js";

/**
 * Validates a bulk-delete request body (same contract as the admin site):
 *   { ids: string[] }               — delete these (up to MAX_BULK_IDS)
 *   { all: true, confirm: "delete" } — delete everything; the word the admin
 *                                       typed must come along, so a stray
 *                                       request can't wipe a collection.
 * Returns { ids } or { all: true }; throws ApiError(400) otherwise.
 */
export const MAX_BULK_IDS = 500;

export function readBulkDeleteBody(body) {
  if (body?.all === true) {
    if (String(body.confirm || "").trim().toLowerCase() !== "delete") {
      throw new ApiError(400, 'Deleting everything needs `confirm: "delete"`.');
    }
    return { all: true };
  }
  const ids = Array.isArray(body?.ids) ? [...new Set(body.ids.filter((id) => typeof id === "string" && id))] : [];
  if (!ids.length) throw new ApiError(400, "Send `ids` (a non-empty list) or `all: true`.");
  if (ids.length > MAX_BULK_IDS) throw new ApiError(400, `At most ${MAX_BULK_IDS} at a time.`);
  return { ids };
}
