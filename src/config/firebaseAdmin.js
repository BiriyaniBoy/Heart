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
export const isFirebaseConfigured = Boolean(
  process.env.FIREBASE_PROJECT_ID && process.env.FIREBASE_CLIENT_EMAIL && process.env.FIREBASE_PRIVATE_KEY
);

function getAdminApp() {
  if (!isFirebaseConfigured) {
    throw new ApiError(
      503,
      "Firebase is not configured on the API yet — set FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL and FIREBASE_PRIVATE_KEY.",
      "FIREBASE_NOT_CONFIGURED"
    );
  }
  if (getApps().length) return getApps()[0];

  return initializeApp({
    credential: cert({
      projectId: process.env.FIREBASE_PROJECT_ID,
      clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
      // Env vars can't hold real newlines; service-account keys arrive with literal "\n".
      privateKey: process.env.FIREBASE_PRIVATE_KEY.replace(/\\n/g, "\n"),
    }),
  });
}

export const getDb = () => getFirestore(getAdminApp());
export const getFcm = () => getMessaging(getAdminApp());
