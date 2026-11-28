import crypto from "node:crypto";
import jwt from "jsonwebtoken";

/** A fresh, unguessable session id — stored on the Admin and embedded in the JWT. */
export function newSessionId() {
  return crypto.randomUUID();
}

/**
 * Signs a JWT carrying the admin's id (`sub`) and session id (`sid`). The
 * `sid` is what makes single-session enforcement possible: `protect`
 * compares it against `Admin.activeSession.sid` on every request.
 */
export function generateToken(adminId, sid) {
  return jwt.sign({ sub: String(adminId), sid }, process.env.JWT_SECRET, {
    expiresIn: process.env.JWT_EXPIRES_IN || "7d",
  });
}
