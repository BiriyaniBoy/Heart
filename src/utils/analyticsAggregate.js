/**
 * Pure date-bucketing logic for the analytics page — no Firebase import,
 * so it's testable with plain arrays of Date objects.
 */

const DAY_MS = 24 * 60 * 60 * 1000;

function startOfUTCDay(date) {
  const d = new Date(date);
  d.setUTCHours(0, 0, 0, 0);
  return d;
}

const WEEKDAY_FMT = { month: "short", day: "numeric" };
const MONTH_FMT = { month: "short", year: "numeric" };

/** Counts views in [start, end) from an array of view dates. */
const countDates = (dates) => (start, end) => dates.reduce((n, d) => n + (d >= start && (!end || d < end) ? 1 : 0), 0);

/**
 * Counts views in [start, end) from per-day totals: `{ "YYYY-MM-DD" (UTC): n }`,
 * the shape `stats/summary.viewsByDay` keeps.
 */
const countDays = (viewsByDay) => {
  const entries = Object.entries(viewsByDay || {}).map(([day, n]) => [new Date(`${day}T00:00:00Z`), Math.max(0, n || 0)]);
  return (start, end) => entries.reduce((sum, [d, n]) => sum + (d >= start && (!end || d < end) ? n : 0), 0);
};

/** Rolling 7-day buckets, oldest first, ending today. */
export function buildWeeklyBuckets(dates, weeks = 8, now = new Date()) {
  return weeklyBuckets(countDates(dates), weeks, now);
}

function weeklyBuckets(countIn, weeks, now) {
  const todayExclusiveEnd = new Date(startOfUTCDay(now).getTime() + DAY_MS);
  const buckets = [];

  for (let i = weeks - 1; i >= 0; i--) {
    const end = new Date(todayExclusiveEnd.getTime() - i * 7 * DAY_MS);
    const start = new Date(end.getTime() - 7 * DAY_MS);
    const count = countIn(start, end);
    const lastDay = new Date(end.getTime() - DAY_MS);
    buckets.push({
      label: `${start.toLocaleDateString("en-US", WEEKDAY_FMT)} – ${lastDay.toLocaleDateString("en-US", WEEKDAY_FMT)}`,
      start: start.toISOString(),
      count,
    });
  }
  return buckets;
}

/** Calendar-month buckets, oldest first, ending with the current month. */
export function buildMonthlyBuckets(dates, months = 6, now = new Date()) {
  return monthlyBuckets(countDates(dates), months, now);
}

function monthlyBuckets(countIn, months, now) {
  const buckets = [];
  for (let i = months - 1; i >= 0; i--) {
    const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    const end = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 1));
    const count = countIn(start, end);
    buckets.push({ label: start.toLocaleDateString("en-US", MONTH_FMT), start: start.toISOString(), count });
  }
  return buckets;
}

/** Count of dates within the last `days` rolling days (today inclusive). */
export function countLastDays(dates, days, now = new Date()) {
  return lastDays(countDates(dates), days, now);
}

function lastDays(countIn, days, now) {
  return countIn(new Date(startOfUTCDay(now).getTime() - (days - 1) * DAY_MS), null);
}

/**
 * Builds the full analytics payload from raw Firestore documents.
 * `visitors` is an array of `visitors/{id}` docs (each with a `views`
 * array of `{ viewedAt }`); `statsSummary` is the `stats/summary` doc.
 */
/** Tallies how many views carry each value of `field` (e.g. "Desktop": 12). */
function tallyBy(views, field) {
  const counts = {};
  for (const v of views) {
    const label = v[field];
    if (!label) continue;
    counts[label] = (counts[label] || 0) + 1;
  }
  return counts;
}

export function buildAnalytics({ statsSummary, visitors }) {
  const allViews = visitors.flatMap((v) => v.views || []);
  const allViewDates = allViews
    .map((v) => new Date(v.viewedAt))
    .filter((d) => !Number.isNaN(d.getTime()));

  const now = new Date();

  return {
    totalViews: statsSummary?.totalViews ?? allViewDates.length,
    totalUniqueVisitors: statsSummary?.totalUniqueVisitors ?? visitors.length,
    // Derived straight from each visitor's own per-visit records rather
    // than the stats/summary counters — that doc is a second, independent
    // write on every view that can silently fail (permission or otherwise)
    // without affecting the primary visitors/{id} write, which is why
    // these could show empty even with real traffic. Computing from
    // `visitors` also keeps the original label casing ("Chrome OS") that
    // stats/summary loses when it sanitizes labels into field-path keys.
    deviceCounts: tallyBy(allViews, "deviceType"),
    osCounts: tallyBy(allViews, "os"),
    browserCounts: tallyBy(allViews, "browser"),
    viewsToday: countLastDays(allViewDates, 1, now),
    viewsLast7Days: countLastDays(allViewDates, 7, now),
    viewsLast30Days: countLastDays(allViewDates, 30, now),
    weekly: buildWeeklyBuckets(allViewDates, 8, now),
    monthly: buildMonthlyBuckets(allViewDates, 6, now),
  };
}

/* ───────── Pre-aggregated totals (stats/summary) ─────────
 * Each portfolio visit adds 1 to `viewsByDay.{UTC day}` and to its device,
 * OS and browser in `viewBreakdown`, in the same write as `totalViews`.
 * So analytics can come from that one document (1 read) instead of from
 * every visitor document (1 read each).
 */

/** Same sanitizing the portfolio uses for map keys (src/lib/device.js toFieldKey). */
export function toFieldKey(label) {
  return String(label || "").toLowerCase().replace(/[^a-z0-9]/g, "") || "unknown";
}

const BREAKDOWN_FIELDS = { device: "deviceType", os: "os", browser: "browser" };

/** Per-day totals and device/OS/browser breakdown of a list of view entries. */
export function aggregateViews(views) {
  const viewsByDay = {};
  const viewBreakdown = { device: {}, os: {}, browser: {} };
  let count = 0;
  for (const v of views) {
    const at = new Date(v.viewedAt);
    if (Number.isNaN(at.getTime())) continue;
    count++;
    const day = at.toISOString().slice(0, 10);
    viewsByDay[day] = (viewsByDay[day] || 0) + 1;
    for (const [group, field] of Object.entries(BREAKDOWN_FIELDS)) {
      if (!v[field]) continue;
      const key = toFieldKey(v[field]);
      const entry = (viewBreakdown[group][key] ||= { label: v[field], count: 0 });
      entry.count++;
    }
  }
  return { viewsByDay, viewBreakdown, count };
}

export const AGGREGATES_VERSION = 1;

/**
 * Whether the summary's pre-aggregated totals can be trusted: they were
 * built (version), and every view added to `totalViews` since was also
 * added to `viewsByDay` — a portfolio still running older code only bumps
 * `totalViews`, which shows up here as drift and triggers a rebuild.
 */
export function aggregatesValid(summary) {
  const meta = summary?.aggregates;
  if (!meta || meta.version !== AGGREGATES_VERSION) return false;
  const sum = Object.values(summary.viewsByDay || {}).reduce((n, v) => n + (v || 0), 0);
  return (summary.totalViews ?? 0) - sum === (meta.offset ?? 0);
}

const labelCounts = (group) =>
  Object.fromEntries(
    Object.values(group || {})
      .filter((e) => e?.label && e.count > 0)
      .map((e) => [e.label, e.count])
  );

/** Same payload as buildAnalytics, from the summary document alone. */
export function buildAnalyticsFromSummary(summary, now = new Date()) {
  const countIn = countDays(summary?.viewsByDay);
  const breakdown = summary?.viewBreakdown || {};
  return {
    totalViews: summary?.totalViews ?? countIn(new Date(0), null),
    totalUniqueVisitors: summary?.totalUniqueVisitors ?? 0,
    deviceCounts: labelCounts(breakdown.device),
    osCounts: labelCounts(breakdown.os),
    browserCounts: labelCounts(breakdown.browser),
    viewsToday: lastDays(countIn, 1, now),
    viewsLast7Days: lastDays(countIn, 7, now),
    viewsLast30Days: lastDays(countIn, 30, now),
    weekly: weeklyBuckets(countIn, 8, now),
    monthly: monthlyBuckets(countIn, 6, now),
  };
}
