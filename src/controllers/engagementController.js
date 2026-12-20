import { Timestamp } from "firebase-admin/firestore";
import { getDb, describeFirebaseConfig } from "../config/firebaseAdmin.js";
import { loadAnalytics, deleteVisitorWithAggregates, deleteVisitorsWithAggregates } from "../utils/viewAggregates.js";
import { readBulkDeleteBody } from "../utils/bulkDelete.js";
import { ApiError } from "../utils/ApiError.js";
import { checkForNewMessages } from "../services/messageNotifier.js";
import { meterFirestore, queryReads } from "../services/firestoreUsage.js";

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
    meterFirestore({ reads: 1 });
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

const MAX_RECENT = 20;

/** The few fields a "recent visitors" list needs — not the full views history. */
function slimVisitor(doc) {
  const v = doc.data();
  return {
    id: doc.id,
    lastDeviceType: v.lastDeviceType ?? null,
    lastOs: v.lastOs ?? null,
    lastBrowser: v.lastBrowser ?? null,
    viewCount: v.viewCount ?? v.views?.length ?? 0,
    lastSeen: iso(v.lastSeen),
  };
}

/**
 * From stats/summary's pre-aggregated totals — one read, however many
 * visitors there are (see utils/viewAggregates.js). `?recent=N` (up to 20)
 * also returns the N most recently seen visitors (N more reads), same as
 * the admin website's dashboard.
 */
export async function getAnalytics(req, res) {
  const db = getDb();
  const recent = Math.min(MAX_RECENT, Math.max(0, Number(req.query.recent) || 0));
  const [analytics, recentSnap] = await Promise.all([
    loadAnalytics(db),
    recent ? db.collection("visitors").orderBy("lastSeen", "desc").limit(recent).get() : null,
  ]);
  meterFirestore({ reads: analytics.reads + (recentSnap ? queryReads(recentSnap) : 0), writes: analytics.writes });

  const data = analytics.data;
  if (recentSnap) data.recentVisitors = recentSnap.docs.map(slimVisitor);
  res.json({ success: true, data });
}

const MAX_VISITORS_PAGE = 100;

/** Exact position in "most recently seen" order: "<seconds>_<nanoseconds>" of lastSeen. */
const toCursor = (ts) => (ts ? `${ts.seconds}_${ts.nanoseconds}` : null);
function fromCursor(cursor) {
  const m = /^(\d+)_(\d+)$/.exec(cursor || "");
  return m ? new Timestamp(Number(m[1]), Number(m[2])) : null;
}

const serializeVisitor = (d) => {
  const data = d.data();
  return { id: d.id, ...data, firstSeen: iso(data.firstSeen), lastSeen: iso(data.lastSeen) };
};

/**
 * `?limit=N` returns one page, most recently seen first: `{ visitors,
 * nextCursor, total }` — send `nextCursor` back as `?after=` for the next
 * page. A page costs one Firestore read per visitor on it (the first page
 * one more, for the total) instead of one per visitor in the collection.
 * Without `limit`, every visitor as a plain array, as before.
 */
export async function listVisitors(req, res) {
  const limit = Math.min(MAX_VISITORS_PAGE, Math.max(0, Number(req.query.limit) || 0));
  if (limit) {
    const db = getDb();
    const after = fromCursor(req.query.after);
    let query = db.collection("visitors").orderBy("lastSeen", "desc");
    if (after) query = query.startAfter(after);
    const [snap, countSnap] = await Promise.all([query.limit(limit).get(), after ? null : db.collection("visitors").count().get()]);
    meterFirestore({ reads: queryReads(snap) + (countSnap ? 1 : 0) });

    return res.json({
      success: true,
      data: {
        visitors: snap.docs.map(serializeVisitor),
        nextCursor: snap.size === limit ? toCursor(snap.docs.at(-1)?.get("lastSeen")) : null,
        total: countSnap ? countSnap.data().count : null,
      },
    });
  }

  const snap = await getDb().collection("visitors").get();
  meterFirestore({ reads: queryReads(snap) });
  const visitors = snap.docs
    .map(serializeVisitor)
    .sort((a, b) => new Date(b.lastSeen || 0) - new Date(a.lastSeen || 0));

  res.json({ success: true, data: visitors });
}

/** Deletes a visitor and takes their views back out of the analytics totals. */
export async function deleteVisitor(req, res) {
  const { found, ...counts } = await deleteVisitorWithAggregates(getDb(), req.params.id);
  meterFirestore(counts);
  if (!found) throw new ApiError(404, "Visitor not found");
  res.json({ success: true, data: null });
}

export async function listMessages(req, res) {
  const snap = await getDb().collection("messages").get();
  meterFirestore({ reads: queryReads(snap) });
  const threads = snap.docs
    .map((d) => {
      const data = d.data();
      return { id: d.id, ...data, lastMessageAt: iso(data.lastMessageAt) };
    })
    .sort((a, b) => new Date(b.lastMessageAt || 0) - new Date(a.lastMessageAt || 0));

  res.json({ success: true, data: threads });
}

/**
 * Bulk delete visitors: `{ ids }` or `{ all: true, confirm: "delete" }`.
 * Permanently removes them from Firestore and takes their views back out of
 * the analytics totals, like a single delete.
 */
export async function deleteVisitorsBulk(req, res) {
  const target = readBulkDeleteBody(req.body);
  const { deleted, ...counts } = await deleteVisitorsWithAggregates(getDb(), target);
  meterFirestore(counts);
  res.json({ success: true, data: { deleted } });
}

/** Firestore allows 500 operations per batch. */
const BATCH_DELETES = 500;

/**
 * Bulk delete conversations: `{ ids }` (no reads needed) or
 * `{ all: true, confirm: "delete" }` (reads the ids first, one read each).
 */
export async function deleteThreadsBulk(req, res) {
  const target = readBulkDeleteBody(req.body);
  const db = getDb();
  const col = db.collection("messages");
  let refs;
  let reads = 0;
  if (target.all) {
    const snap = await col.select().get();
    refs = snap.docs.map((d) => d.ref);
    reads = queryReads(snap);
  } else {
    refs = target.ids.map((id) => col.doc(id));
  }
  for (let i = 0; i < refs.length; i += BATCH_DELETES) {
    const batch = db.batch();
    for (const ref of refs.slice(i, i + BATCH_DELETES)) batch.delete(ref);
    await batch.commit();
  }
  meterFirestore({ reads, deletes: refs.length });
  res.json({ success: true, data: { deleted: refs.length } });
}

/** Deletes an entire thread (every message from that sender). */
export async function deleteThread(req, res) {
  await getDb().collection("messages").doc(req.params.email).delete();
  meterFirestore({ deletes: 1 });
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
  meterFirestore({ reads: 1 });
  if (!snap.exists) throw new ApiError(404, "Thread not found");

  const remaining = (snap.data().messages || []).filter((m) => m.sentAt !== sentAt);
  if (remaining.length === 0) {
    await ref.delete();
    meterFirestore({ deletes: 1 });
  } else {
    await ref.update({ messages: remaining, messageCount: remaining.length });
    meterFirestore({ writes: 1 });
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
