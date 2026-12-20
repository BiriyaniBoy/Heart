import { getDb, getServiceAccountInfo } from "../config/firebaseAdmin.js";
import { meterFirestore, queryReads } from "../services/firestoreUsage.js";
import {
  FREE_QUOTA,
  QUOTA_TIME_ZONE,
  bucketPointsByQuotaDay,
  estimateDocumentBytes,
  lastQuotaDays,
  nextQuotaReset,
  quotaDayStart,
} from "../utils/firebaseUsage.js";

/**
 * Firebase (Firestore) usage vs the free Spark limits — a port of the admin
 * website's `/api/firebase/usage` route, so the RUDRA app shows the same
 * page. Same response shape. Two sources:
 *  - Google Cloud Monitoring (exact totals) when the service account has the
 *    Monitoring Viewer role;
 *  - otherwise the counts the apps keep themselves in
 *    `stats/summary.usageByDay.{day}.{web|admin|api}`.
 * Plus an estimate of stored data, cached on the summary doc for a day.
 */
const DAYS = 7;
const USAGE_DOC = "stats/summary";
const USAGE_FIELD = "usageByDay";
const USAGE_SOURCES = ["web", "admin", "api"];
const METRICS = {
  reads: "firestore.googleapis.com/document/read_count",
  writes: "firestore.googleapis.com/document/write_count",
  deletes: "firestore.googleapis.com/document/delete_count",
  requests: "firestore.googleapis.com/api/request_count",
};
/** The storage estimate reads every document, so it's saved and reused for a day (or recalculated on request). */
const STORAGE_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const STORAGE_DOC_CAP = 5000;

class MonitoringError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

/** Hourly sums of one Firestore metric, all labels combined. */
async function fetchSeries(token, projectId, metricType, start, end) {
  const params = new URLSearchParams({
    filter: `metric.type="${metricType}"`,
    "interval.startTime": start.toISOString(),
    "interval.endTime": end.toISOString(),
    "aggregation.alignmentPeriod": "3600s",
    "aggregation.perSeriesAligner": "ALIGN_SUM",
    "aggregation.crossSeriesReducer": "REDUCE_SUM",
  });
  const points = [];
  let pageToken = "";
  do {
    if (pageToken) params.set("pageToken", pageToken);
    const res = await fetch(`https://monitoring.googleapis.com/v3/projects/${projectId}/timeSeries?${params}`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(15000),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new MonitoringError(res.status, body?.error?.message || `Monitoring API ${res.status}`);
    for (const ts of body.timeSeries || []) points.push(...(ts.points || []));
    pageToken = body.nextPageToken || "";
  } while (pageToken);
  return points;
}

function describeMonitoringFailure(err) {
  const msg = err?.message || "";
  if (/has not been used|is disabled|SERVICE_DISABLED/i.test(msg)) return { reason: "api-disabled", message: msg };
  if (err?.status === 403 || /permission/i.test(msg)) return { reason: "permission", message: msg };
  return { reason: "error", message: msg || "Couldn't reach Cloud Monitoring." };
}

/** Sums Firestore's documented per-document size over the top-level collections. One read per document. */
async function estimateStorage(db) {
  const collections = await db.listCollections();
  let reads = 1;
  const result = { bytes: 0, docs: 0, collections: [], capped: false, computedAt: new Date().toISOString() };
  for (const col of collections) {
    if (result.docs >= STORAGE_DOC_CAP) {
      result.capped = true;
      break;
    }
    const snap = await col.limit(STORAGE_DOC_CAP - result.docs).get();
    reads += queryReads(snap);
    let bytes = 0;
    for (const doc of snap.docs) bytes += estimateDocumentBytes(doc.ref.path, doc.data());
    result.collections.push({ id: col.id, docs: snap.size, bytes });
    result.bytes += bytes;
    result.docs += snap.size;
  }
  result.collections.sort((a, b) => b.bytes - a.bytes);
  return { value: result, reads };
}

const ZERO = { reads: 0, writes: 0, deletes: 0 };

/** The counts the apps recorded themselves, per quota day and per source. Days before counting began are "untracked". */
function readAppUsage(usageByDay, dayKeys) {
  const recorded = Object.keys(usageByDay || {}).sort();
  const since = recorded[0] || null;
  const days = dayKeys.map((date) => {
    const entry = usageByDay?.[date] || {};
    const total = { ...ZERO };
    const sources = {};
    for (const source of USAGE_SOURCES) {
      const v = entry[source] || {};
      sources[source] = { reads: v.reads || 0, writes: v.writes || 0, deletes: v.deletes || 0 };
      for (const k of Object.keys(ZERO)) total[k] += sources[source][k];
    }
    return { date, tracked: Boolean(since) && date >= since, ...total, sources };
  });
  return { since, days };
}

/** `GET /api/engagement/usage[?refreshStorage=1]` */
export async function getUsage(req, res) {
  const db = getDb();
  const sa = getServiceAccountInfo();
  const now = new Date();
  const dayKeys = lastQuotaDays(now, DAYS);
  const start = quotaDayStart(now, DAYS - 1);
  const refreshStorage = req.query.refreshStorage === "1";

  const [monitoring, { summarySnap, storage, storageReads, storageComputed }] = await Promise.all([
    (async () => {
      try {
        const token = await sa.getAccessToken();
        const entries = await Promise.all(
          Object.entries(METRICS).map(async ([key, type]) => [
            key,
            bucketPointsByQuotaDay(await fetchSeries(token, sa.projectId, type, start, now), dayKeys),
          ])
        );
        return { ok: true, totals: Object.fromEntries(entries) };
      } catch (err) {
        if (!(err instanceof MonitoringError)) console.error("[usage] monitoring", err.message);
        return { ok: false, ...describeMonitoringFailure(err) };
      }
    })(),
    (async () => {
      const summarySnap = await db
        .doc(USAGE_DOC)
        .get()
        .catch((err) => {
          console.error("[usage] summary", err.message);
          return null;
        });
      const saved = summarySnap?.data?.()?.storageEstimate || null;
      const fresh = saved && now - new Date(saved.computedAt) < STORAGE_MAX_AGE_MS;
      if (fresh && !refreshStorage) return { summarySnap, storage: saved, storageReads: 0, storageComputed: false };
      try {
        const { value, reads } = await estimateStorage(db);
        return { summarySnap, storage: value, storageReads: reads, storageComputed: true };
      } catch (err) {
        console.error("[usage] storage", err.message);
        return { summarySnap, storage: saved, storageReads: 0, storageComputed: false };
      }
    })(),
  ]);

  // Save a fresh storage estimate so the next day's visits reuse it (one write).
  let writes = 0;
  if (storageComputed) {
    await db
      .doc(USAGE_DOC)
      .set({ storageEstimate: storage }, { merge: true })
      .then(() => {
        writes = 1;
      })
      .catch((err) => console.error("[usage] save storage", err.message));
  }
  meterFirestore({ reads: (summarySnap ? 1 : 0) + storageReads, writes });

  const app = readAppUsage(summarySnap?.data?.()?.[USAGE_FIELD], dayKeys);
  const days = monitoring.ok
    ? dayKeys.map((date) => ({
        date,
        reads: monitoring.totals.reads[date],
        writes: monitoring.totals.writes[date],
        deletes: monitoring.totals.deletes[date],
        requests: monitoring.totals.requests[date],
      }))
    : [];

  res.json({
    success: true,
    data: {
      projectId: sa.projectId,
      serviceAccount: sa.clientEmail,
      timeZone: QUOTA_TIME_ZONE,
      generatedAt: now.toISOString(),
      dayStartedAt: quotaDayStart(now, 0).toISOString(),
      resetsAt: nextQuotaReset(now).toISOString(),
      quota: FREE_QUOTA,
      monitoring: monitoring.ok ? { ok: true } : { ok: false, reason: monitoring.reason, message: monitoring.message },
      days,
      app,
      storage,
    },
  });
}
