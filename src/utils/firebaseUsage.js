/**
 * Pure helpers for the Firebase usage page — no Firebase/network imports,
 * so they can be tested with plain data.
 */

/** Spark (free) plan Cloud Firestore limits. Daily limits reset at midnight Pacific time. */
export const FREE_QUOTA = {
  reads: 50000,
  writes: 20000,
  deletes: 20000,
  storageBytes: 1024 ** 3, // 1 GiB
};

export const QUOTA_TIME_ZONE = "America/Los_Angeles";

const dateKeyFmt = new Intl.DateTimeFormat("en-CA", {
  timeZone: QUOTA_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** "YYYY-MM-DD" of the Pacific-time calendar day `date` falls in (the quota day). */
export function quotaDayKey(date) {
  return dateKeyFmt.format(date);
}

/** Minutes Pacific time is behind UTC at `date` (480 in winter, 420 in summer). */
function pacificOffsetMinutes(date) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone: QUOTA_TIME_ZONE,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    })
      .formatToParts(date)
      .map((p) => [p.type, p.value])
  );
  const asUTC = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute);
  return Math.round((date.getTime() - asUTC) / 60000);
}

/** Start (UTC instant) of the Pacific day `daysAgo` days before the one containing `now`. */
export function quotaDayStart(now, daysAgo = 0) {
  const [y, m, d] = quotaDayKey(now).split("-").map(Number);
  const guess = new Date(Date.UTC(y, m - 1, d - daysAgo));
  // Midnight Pacific = midnight UTC + offset; re-derive the offset at that instant for DST edges.
  const first = new Date(guess.getTime() + pacificOffsetMinutes(guess) * 60000);
  return new Date(guess.getTime() + pacificOffsetMinutes(first) * 60000);
}

/** When today's free quota resets (next midnight Pacific). */
export function nextQuotaReset(now) {
  const [y, m, d] = quotaDayKey(now).split("-").map(Number);
  const guess = new Date(Date.UTC(y, m - 1, d + 1));
  const first = new Date(guess.getTime() + pacificOffsetMinutes(guess) * 60000);
  return new Date(guess.getTime() + pacificOffsetMinutes(first) * 60000);
}

/** The last `days` quota-day keys, oldest first, ending with today. */
export function lastQuotaDays(now, days) {
  const keys = [];
  for (let i = days - 1; i >= 0; i--) keys.push(quotaDayKey(new Date(quotaDayStart(now, i).getTime() + 3600e3)));
  return keys;
}

/**
 * Sums Cloud Monitoring points (hourly ALIGN_SUM) into quota days.
 * `points` are `{ interval: { startTime, endTime }, value: { int64Value|doubleValue } }`.
 */
export function bucketPointsByQuotaDay(points, dayKeys) {
  const totals = Object.fromEntries(dayKeys.map((k) => [k, 0]));
  for (const p of points || []) {
    // An hourly point covers (endTime - 1h, endTime]; attribute it to the day its hour starts in.
    const end = new Date(p.interval?.endTime || p.interval?.startTime);
    const key = quotaDayKey(new Date(end.getTime() - 3600e3 + 1000));
    const v = Number(p.value?.int64Value ?? p.value?.doubleValue ?? 0);
    if (key in totals) totals[key] += v;
  }
  return totals;
}

// ── Storage estimate (Firestore's documented size rules; excludes index storage) ──

const utf8 = (s) => new TextEncoder().encode(s).length;

function valueSize(value) {
  if (value === null || value === undefined) return 1;
  if (typeof value === "boolean") return 1;
  if (typeof value === "number") return 8;
  if (typeof value === "string") return utf8(value) + 1;
  if (value instanceof Date) return 8;
  if (typeof value?.toDate === "function" && typeof value?.seconds === "number") return 8; // Timestamp
  if (typeof value?.latitude === "number" && typeof value?.longitude === "number") return 16; // GeoPoint
  if (typeof value?.path === "string" && typeof value?.id === "string") return utf8(value.path) + 16; // DocumentReference
  if (value instanceof Uint8Array || (typeof Buffer !== "undefined" && Buffer.isBuffer(value))) return value.length;
  if (Array.isArray(value)) return value.reduce((s, v) => s + valueSize(v), 0);
  if (typeof value === "object") return Object.entries(value).reduce((s, [k, v]) => s + utf8(k) + 1 + valueSize(v), 0);
  return 0;
}

/** Estimated stored size of one document: name + fields + 32 bytes overhead. */
export function estimateDocumentBytes(path, data) {
  const nameSize = path.split("/").reduce((s, segment) => s + utf8(segment) + 1, 0) + 16;
  return nameSize + valueSize(data || {}) + 32;
}
