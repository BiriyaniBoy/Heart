import jwt from "jsonwebtoken";
import { Admin } from "../models/Admin.js";
import { generateToken, newSessionId } from "../utils/generateToken.js";
import { ApiError } from "../utils/ApiError.js";
import { readToken } from "../middleware/auth.js";

const cookieName = () => process.env.JWT_COOKIE_NAME || "pf_admin_token";

const cookieOptions = () => ({
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: "lax",
  maxAge: 7 * 24 * 60 * 60 * 1000,
});

const adminDto = (admin) => ({ id: admin._id, name: admin.name, email: admin.email });

/**
 * Starts a new session and makes it the only valid one. `platform`
 * ("web" | "mobile", optional — defaults to "web" so the existing website
 * keeps working unchanged) is recorded so the session that gets replaced
 * can tell the user where the new login happened.
 */
export async function login(req, res) {
  const { email, password, platform = "web" } = req.body;

  const admin = await Admin.findOne({ email: email.toLowerCase() }).select("+passwordHash");
  const valid = admin && (await admin.comparePassword(password));
  if (!valid) {
    throw new ApiError(401, "Invalid email or password", "INVALID_CREDENTIALS");
  }

  const sid = newSessionId();
  // Atomic single-field write — whichever login lands last wins, and every
  // token from an earlier session stops validating on its next request.
  await Admin.updateOne({ _id: admin._id }, { $set: { activeSession: { sid, platform, startedAt: new Date() } } });

  const token = generateToken(admin._id, sid);
  res.cookie(cookieName(), token, cookieOptions());
  res.json({
    success: true,
    data: { token, admin: adminDto(admin), session: { platform } },
  });
}

/**
 * Ends the caller's session server-side (real revocation, not just a
 * cleared cookie). Deliberately not behind `protect`: an expired or already
 * replaced token must still be able to "log out" cleanly. The update only
 * matches when the token's `sid` is still the active one, so a stale
 * client logging out can never end the newer session that replaced it.
 */
export async function logout(req, res) {
  const token = readToken(req);
  if (token) {
    try {
      const payload = jwt.verify(token, process.env.JWT_SECRET, { ignoreExpiration: true });
      if (payload?.sub && payload?.sid) {
        await Admin.updateOne(
          { _id: payload.sub, "activeSession.sid": payload.sid },
          { $unset: { activeSession: 1 } }
        );
      }
    } catch {
      // Tampered/garbage token — nothing to revoke; still clear the cookie below.
    }
  }

  res.clearCookie(cookieName(), { ...cookieOptions(), maxAge: 0 });
  res.json({ success: true, data: null });
}

export async function me(req, res) {
  res.json({
    success: true,
    data: { ...adminDto(req.admin), session: { platform: req.session.platform } },
  });
}
