import { FieldValue } from "firebase-admin/firestore";
import {
  AGGREGATES_VERSION,
  aggregateViews,
  aggregatesValid,
  buildAnalytics,
  buildAnalyticsFromSummary,
} from "./analyticsAggregate.js";

/**
 * Analytics from `stats/summary`'s pre-aggregated totals —
 * one read — instead of reading every visitor document. The totals are
 * (re)built from the visitor documents only when they're missing or have
 * drifted (see aggregatesValid), inside a transaction so a visit landing
 * mid-rebuild can't be lost.
 *
 * Every function returns the Firestore reads it was billed for, for the
 * usage meter.
 */
const SUMMARY = "stats/summary";

async function rebuild(db) {
  const summaryRef = db.doc(SUMMARY);
  return db.runTransaction(async (tx) => {
    const [summarySnap, visitorsSnap] = await Promise.all([tx.get(summaryRef), tx.get(db.collection("visitors"))]);
    const summary = summarySnap.data() || {};
    const agg = aggregateViews(visitorsSnap.docs.flatMap((d) => d.data().views || []));
    const totalViews = summary.totalViews ?? agg.count;
    const fields = {
      viewsByDay: agg.viewsByDay,
      viewBreakdown: agg.viewBreakdown,
      aggregates: { version: AGGREGATES_VERSION, offset: totalViews - agg.count, rebuiltAt: FieldValue.serverTimestamp() },
    };
    // update() replaces each map whole (dropping days of since-deleted visitors); set() only if the doc is new.
    if (summarySnap.exists) tx.update(summaryRef, fields);
    else tx.set(summaryRef, { totalViews, totalUniqueVisitors: visitorsSnap.size, ...fields });
    return {
      summary: { ...summary, totalViews, ...fields, aggregates: { ...fields.aggregates, rebuiltAt: null } },
      reads: 1 + Math.max(1, visitorsSnap.size),
    };
  });
}

/** `{ data, reads, writes }` — the analytics payload and what producing it cost. */
export async function loadAnalytics(db) {
  const summarySnap = await db.doc(SUMMARY).get();
  const summary = summarySnap.data() || null;
  if (aggregatesValid(summary)) return { data: buildAnalyticsFromSummary(summary), reads: 1, writes: 0 };

  try {
    const rebuilt = await rebuild(db);
    return { data: buildAnalyticsFromSummary(rebuilt.summary), reads: 1 + rebuilt.reads, writes: 1 };
  } catch (err) {
    // Never leave the dashboard blank: fall back to computing from the visitor documents directly.
    console.error("[viewAggregates] rebuild failed, computing directly:", err.message);
    const visitorsSnap = await db.collection("visitors").get();
    const data = buildAnalytics({ statsSummary: summary, visitors: visitorsSnap.docs.map((d) => d.data()) });
    return { data, reads: 1 + Math.max(1, visitorsSnap.size), writes: 0 };
  }
}

/**
 * Deletes a visitor and takes their views back out of the per-day and
 * breakdown totals (bumping the offset so the totals still check out —
 * `totalViews` stays all-time, as before). `{ reads, writes, deletes, found }`.
 */
export async function deleteVisitorWithAggregates(db, id) {
  const ref = db.collection("visitors").doc(id);
  const snap = await ref.get();
  if (!snap.exists) return { reads: 1, writes: 0, deletes: 0, found: false };

  const agg = aggregateViews(snap.data().views || []);
  const batch = db.batch();
  batch.delete(ref);
  if (agg.count) {
    const neg = (n) => FieldValue.increment(-n);
    const breakdown = {};
    for (const [group, entries] of Object.entries(agg.viewBreakdown)) {
      breakdown[group] = Object.fromEntries(Object.entries(entries).map(([k, e]) => [k, { count: neg(e.count) }]));
    }
    batch.set(
      db.doc(SUMMARY),
      {
        viewsByDay: Object.fromEntries(Object.entries(agg.viewsByDay).map(([day, n]) => [day, neg(n)])),
        viewBreakdown: breakdown,
        aggregates: { offset: FieldValue.increment(agg.count) },
      },
      { merge: true }
    );
  }
  await batch.commit();
  return { reads: 1, writes: agg.count ? 1 : 0, deletes: 1, found: true };
}
