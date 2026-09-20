const PORTFOLIO_URL = process.env.PORTFOLIO_URL;
const REVALIDATE_SECRET = process.env.REVALIDATE_SECRET;

/**
 * Fire-and-forget: tells the public portfolio to drop its cached content
 * immediately after an admin write, instead of visitors seeing stale data
 * for up to the ISR window (60s, possibly longer on low traffic — the
 * cached page is only regenerated on the *next* request after it expires).
 * Never throws or is awaited by callers — a slow/unreachable portfolio
 * must not fail or delay the write that triggered it.
 */
export function notifyPortfolioRevalidate() {
  if (!PORTFOLIO_URL || !REVALIDATE_SECRET) return;

  fetch(`${PORTFOLIO_URL}/api/revalidate`, {
    method: "POST",
    headers: { "x-revalidate-secret": REVALIDATE_SECRET },
    signal: AbortSignal.timeout(5000),
  }).catch((err) => {
    console.error("[notifyPortfolio] revalidate request failed:", err.message);
  });
}
