import { FieldValue } from "firebase-admin/firestore";
import { getDb, isFirebaseConfigured } from "../config/firebaseAdmin.js";

/**
 * Self-metering for Firestore usage, like the KNOCKNOCK app: every Firestore
 * call this API makes reports what it was billed for, and the totals are
 * added onto `stats/summary.usageByDay.{day}.api` — the same map the
 * portfolio (`web`) and admin panel (`admin`) add their own counts to, which
 * the admin's Firebase Usage page reads.
 *
 * Counts are held in memory and flushed every 10 minutes (and on shutdown),
 * so the per-minute new-message check doesn't turn into a write per minute.
 * Each flush is one write, and counts itself.
 */
const USAGE_DOC = "stats/summary";
const USAGE_FIELD = "usageByDay";
const FLUSH_MS = 10 * 60 * 1000;

const dayFormat = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Los_Angeles",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** "YYYY-MM-DD" of the Pacific-time day — the day Firestore's free limits reset on. */
export function usageDayKey(date = new Date()) {
  const p = Object.fromEntries(dayFormat.formatToParts(date).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}`;
}

/** What a query snapshot was billed: one read per document, and one even when it matched nothing. */
export function queryReads(snap) {
  return Math.max(1, snap?.size ?? 0);
}

/** day → { reads, writes, deletes } not yet written. */
const pending = new Map();
let timer = null;

export function meterFirestore({ reads = 0, writes = 0, deletes = 0 } = {}) {
  if (!isFirebaseConfigured || !(reads || writes || deletes)) return;
  const day = usageDayKey();
  const entry = pending.get(day) || { reads: 0, writes: 0, deletes: 0 };
  entry.reads += reads;
  entry.writes += writes;
  entry.deletes += deletes;
  pending.set(day, entry);
  scheduleFlush();
}

function scheduleFlush() {
  if (timer) return;
  timer = setTimeout(() => {
    timer = null;
    flushFirestoreUsage();
  }, FLUSH_MS);
  timer.unref();
}

/** Writes the pending counts in one update. Never throws; on failure they're kept for the next flush. */
export async function flushFirestoreUsage() {
  if (timer) {
    clearTimeout(timer);
    timer = null;
  }
  if (!pending.size) return;

  const batch = new Map(pending);
  pending.clear();

  const usage = {};
  for (const [day, c] of batch) {
    const entry = {};
    if (c.reads) entry.reads = FieldValue.increment(c.reads);
    if (c.writes) entry.writes = FieldValue.increment(c.writes);
    if (c.deletes) entry.deletes = FieldValue.increment(c.deletes);
    usage[day] = { api: entry };
  }
  // This update is itself a write, made today.
  const today = usageDayKey();
  const own = usage[today]?.api || {};
  own.writes = FieldValue.increment((batch.get(today)?.writes || 0) + 1);
  usage[today] = { api: own };

  try {
    await getDb().doc(USAGE_DOC).set({ [USAGE_FIELD]: usage }, { merge: true });
  } catch (err) {
    console.error("[firestoreUsage] flush failed:", err.message);
    for (const [day, c] of batch) {
      const entry = pending.get(day) || { reads: 0, writes: 0, deletes: 0 };
      entry.reads += c.reads;
      entry.writes += c.writes;
      entry.deletes += c.deletes;
      pending.set(day, entry);
    }
    scheduleFlush();
  }
}
