import jwt from "jsonwebtoken";
import { Admin } from "../models/Admin.js";
import { ApiError } from "../utils/ApiError.js";

/** Pulls the session token from the request — Bearer header first, then the cookie. */
export function readToken(req) {
  const bearer = req.headers.authorization;
  if (bearer?.startsWith("Bearer ")) return bearer.slice(7);
  const cookieName = process.env.JWT_COOKIE_NAME || "pf_admin_token";
  return req.cookies?.[cookieName] || null;
}

/**
 * Protects mutation routes. Every content GET route stays public (the
 * portfolio site reads without logging in) — only POST/PUT/DELETE and the
 * settings routes go through this.
 *
 * Token source: the `Authorization: Bearer` header wins over the cookie.
 * Native mobile HTTP stacks persist `Set-Cookie` automatically, so a stale
 * cookie from an earlier login could otherwise shadow the fresh token the
 * app explicitly sends. The admin website only ever sends the header, so
 * this ordering doesn't change its behavior.
 *
 * Single active session: the token's `sid` must match the admin's current
 * `activeSession.sid`. A login anywhere else replaces that, so every
 * request from the old session gets 401 `SESSION_REPLACED` and the client
 * signs itself out. Tokens minted before sessions existed (no `sid`) get
 * `SESSION_INVALID` — a one-time re-login after this deploy.
 */
export async function protect(req, res, next) {
  const token = readToken(req);
  if (!token) {
    throw new ApiError(401, "Not authenticated", "NOT_AUTHENTICATED");
  }

  const payload = jwt.verify(token, process.env.JWT_SECRET);
  const admin = await Admin.findById(payload.sub);
  if (!admin) {
    throw new ApiError(401, "Not authenticated", "NOT_AUTHENTICATED");
  }

  const active = admin.activeSession;
  if (!payload.sid) {
    throw new ApiError(401, "Your session is out of date. Please sign in again.", "SESSION_INVALID");
  }
  if (!active?.sid) {
    throw new ApiError(401, "You have been signed out. Please sign in again.", "SESSION_ENDED");
  }
  if (active.sid !== payload.sid) {
    const where = active.platform === "mobile" ? "the RUDRA mobile app" : "the admin website";
    throw new ApiError(401, `You signed in on ${where}, so this session was ended.`, "SESSION_REPLACED");
  }

  req.admin = admin;
  req.session = { sid: active.sid, platform: active.platform };
  next();
}
