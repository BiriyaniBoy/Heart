import { getDb, describeFirebaseConfig } from "../config/firebaseAdmin.js";
import { buildAnalytics } from "../utils/analyticsAggregate.js";
import { ApiError } from "../utils/ApiError.js";
import { checkForNewMessages } from "../services/messageNotifier.js";

/**
 * Visitor analytics + contact messages, read from the portfolio's Firestore.
 * A straight port of subhojit-portfolio-admin's `/api/firebase/*` route
 * handlers — same queries, same response shapes — so any client (the RUDRA
 * app now, optionally the admin website later) gets identical data from
 * one place, behind the normal single-session `protect` middleware.
 */

/**
 * Public, secret-free Firebase connectivity check: `GET /api/health/firebase`.
 * Makes one tiny Firestore read and reports ok, or the reason it failed —
 * so a misconfigured hosting environment can be diagnosed without logging in.
 * Email addresses in error text are redacted.
 */
export async function firebaseHealth(req, res) {
  const config = describeFirebaseConfig();
  const started = Date.now();
  try {
    await getDb().collection("stats").doc("summary").get();
    res.json({ success: true, data: { ...config, firestore: "ok", ms: Date.now() - started } });
  } catch (err) {
    const message = String(err?.message || "Unknown error").replace(/[\w.+-]+@[\w.-]+\.\w+/g, "[email]");
    res.status(err?.statusCode === 503 ? 503 : 502).json({
      success: false,
      code: err?.code && typeof err.code === "string" ? err.code : "FIREBASE_ERROR",
      message,
      data: { ...config, firestore: "error" },
    });
  }
}

/** Firestore Timestamps don't serialize usefully as JSON — normalize to ISO. */
const iso = (ts) => ts?.toDate?.().toISOString() ?? null;

export async function getAnalytics(req, res) {
  const db = getDb();
  const [summarySnap, visitorsSnap] = await Promise.all([
    db.collection("stats").doc("summary").get(),
    db.collection("visitors").get(),
  ]);

  const statsSummary = summarySnap.exists ? summarySnap.data() : null;
  const visitors = visitorsSnap.docs.map((d) => d.data());

  res.json({ success: true, data: buildAnalytics({ statsSummary, visitors }) });
}

export async function listVisitors(req, res) {
  const snap = await getDb().collection("visitors").get();
  const visitors = snap.docs
    .map((d) => {
      const data = d.data();
      return { id: d.id, ...data, firstSeen: iso(data.firstSeen), lastSeen: iso(data.lastSeen) };
    })
    .sort((a, b) => new Date(b.lastSeen || 0) - new Date(a.lastSeen || 0));

  res.json({ success: true, data: visitors });
}

export async function deleteVisitor(req, res) {
  await getDb().collection("visitors").doc(req.params.id).delete();
  res.json({ success: true, data: null });
}

export async function listMessages(req, res) {
  const snap = await getDb().collection("messages").get();
  const threads = snap.docs
    .map((d) => {
      const data = d.data();
      return { id: d.id, ...data, lastMessageAt: iso(data.lastMessageAt) };
    })
    .sort((a, b) => new Date(b.lastMessageAt || 0) - new Date(a.lastMessageAt || 0));

  res.json({ success: true, data: threads });
}

/** Deletes an entire thread (every message from that sender). */
export async function deleteThread(req, res) {
  await getDb().collection("messages").doc(req.params.email).delete();
  res.json({ success: true, data: null });
}

/**
 * Deletes one message from a thread, identified by its `sentAt` (messages are
 * plain array entries without their own ids). Deletes the whole thread doc
 * if that was the last message left.
 */
export async function deleteMessage(req, res) {
  const { sentAt } = req.body || {};
  if (!sentAt) throw new ApiError(400, "`sentAt` is required");

  const ref = getDb().collection("messages").doc(req.params.email);
  const snap = await ref.get();
  if (!snap.exists) throw new ApiError(404, "Thread not found");

  const remaining = (snap.data().messages || []).filter((m) => m.sentAt !== sentAt);
  if (remaining.length === 0) {
    await ref.delete();
  } else {
    await ref.update({ messages: remaining, messageCount: remaining.length });
  }

  res.json({ success: true, data: null });
}

/**
 * Public, input-free nudge from the portfolio's contact form right after a
 * visitor submits: "go check Firestore for new messages now". It also wakes
 * a sleeping free-tier instance. Responds immediately; the check (and any
 * push) runs in the background.
 */
export async function pingNewMessages(req, res) {
  checkForNewMessages().catch((err) => console.error("[push] check (ping) failed:", err.message));
  res.status(202).json({ success: true, data: null });
}
