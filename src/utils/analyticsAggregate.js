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

/** Rolling 7-day buckets, oldest first, ending today. */
export function buildWeeklyBuckets(dates, weeks = 8, now = new Date()) {
  const todayExclusiveEnd = new Date(startOfUTCDay(now).getTime() + DAY_MS);
  const buckets = [];

  for (let i = weeks - 1; i >= 0; i--) {
    const end = new Date(todayExclusiveEnd.getTime() - i * 7 * DAY_MS);
    const start = new Date(end.getTime() - 7 * DAY_MS);
    const count = dates.reduce((n, d) => n + (d >= start && d < end ? 1 : 0), 0);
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
  const buckets = [];
  for (let i = months - 1; i >= 0; i--) {
    const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    const end = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 1));
    const count = dates.reduce((n, d) => n + (d >= start && d < end ? 1 : 0), 0);
    buckets.push({ label: start.toLocaleDateString("en-US", MONTH_FMT), start: start.toISOString(), count });
  }
  return buckets;
}

/** Count of dates within the last `days` rolling days (today inclusive). */
export function countLastDays(dates, days, now = new Date()) {
  const start = new Date(startOfUTCDay(now).getTime() - (days - 1) * DAY_MS);
  return dates.reduce((n, d) => n + (d >= start ? 1 : 0), 0);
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
