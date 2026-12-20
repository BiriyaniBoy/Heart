import { cert, getApps, initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { getMessaging } from "firebase-admin/messaging";
import { ApiError } from "../utils/ApiError.js";

/**
 * Firebase Admin SDK for the portfolio's existing Firebase project — the
 * same project the public site writes visitor analytics + contact messages
 * to, and the same service-account credentials subhojit-portfolio-admin
 * already uses in its own `.env.local`.
 *
 * Server-only: the service account bypasses Firestore security rules, which
 * is exactly why it must live here and never in a client (web or mobile).
 * Used for: reading/deleting engagement data (`/api/engagement/*`) and
 * sending FCM push notifications to the RUDRA app.
 */

/**
 * Hosting dashboards (Render, etc.) make it easy to paste env values in a
 * slightly wrong shape — most often the private key copied from a `.env`
 * file *with* its surrounding quotes, or with its line breaks as literal
 * "\n". Normalize all of that so a correct key always parses.
 */
const unquote = (value) => {
  let v = (value || "").trim();
  if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1).trim();
  return v;
};

const projectId = unquote(process.env.FIREBASE_PROJECT_ID);
const clientEmail = unquote(process.env.FIREBASE_CLIENT_EMAIL);
const privateKey = unquote(process.env.FIREBASE_PRIVATE_KEY)
  .replace(/\\r/g, "")
  .replace(/\\n/g, "\n")
  .replace(/\r\n/g, "\n");

export const isFirebaseConfigured = Boolean(projectId && clientEmail && privateKey);

/** Non-secret facts about the configured credentials, for the health check and startup log. */
export function describeFirebaseConfig() {
  return {
    configured: isFirebaseConfigured,
    projectId: projectId || null,
    clientEmailSet: Boolean(clientEmail),
    privateKeyLooksValid: privateKey.includes("-----BEGIN PRIVATE KEY-----") && privateKey.includes("-----END PRIVATE KEY-----"),
  };
}

let initError = null;

function getAdminApp() {
  if (!isFirebaseConfigured) {
    throw new ApiError(
      503,
      "Firebase is not configured on the API yet — set FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL and FIREBASE_PRIVATE_KEY.",
      "FIREBASE_NOT_CONFIGURED"
    );
  }
  if (getApps().length) return getApps()[0];
  if (initError) throw initError;

  try {
    return initializeApp({ credential: cert({ projectId, clientEmail, privateKey }) });
  } catch (err) {
    console.error("[firebase] credential init failed:", err.message);
    initError = new ApiError(
      500,
      `Firebase credentials are invalid: ${err.message}. Re-paste FIREBASE_PRIVATE_KEY (the whole key, BEGIN…END) and FIREBASE_CLIENT_EMAIL from the service account.`,
      "FIREBASE_CREDENTIALS_INVALID"
    );
    throw initError;
  }
}

export const getDb = () => getFirestore(getAdminApp());
export const getFcm = () => getMessaging(getAdminApp());

/**
 * The service account behind the Admin SDK, for calling other Google Cloud
 * APIs (Cloud Monitoring, for Firestore usage) with the same identity —
 * same helper as the admin website's. What the token may read is decided by
 * the service account's IAM roles.
 */
export function getServiceAccountInfo() {
  const app = getAdminApp();
  return {
    projectId,
    clientEmail,
    getAccessToken: async () => (await app.options.credential.getAccessToken()).access_token,
  };
}
