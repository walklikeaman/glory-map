// Where the visitor came from, read once when this module first loads, which is before any
// component effect runs: the map rewrites the query string on mount and would drop
// utm_source before a tracker effect could read it.
const landing = typeof window === "undefined" ? null : {
  referrer: document.referrer || null,
  utmSource: new URLSearchParams(window.location.search).get("utm_source"),
};

// The landing facts, once: the first view of a page load is the entry, the rest are clicks
// inside the app.
export function takeLanding() {
  if (!landing || landing.taken) return null;
  landing.taken = true;
  return { entry: true, referrer: landing.referrer, utmSource: landing.utmSource };
}

// Fire-and-forget analytics beacon. Off in development, and off for a browser that asks not
// to be tracked (Do Not Track / Global Privacy Control).
export function trackEvent(event) {
  if (typeof window === "undefined" || process.env.NODE_ENV !== "production") return;
  if (navigator.doNotTrack === "1" || navigator.globalPrivacyControl) return;
  const body = JSON.stringify({ path: window.location.pathname, ...event });
  try {
    if (navigator.sendBeacon?.("/api/track", body)) return;
    fetch("/api/track", { method: "POST", body, keepalive: true }).catch(() => {});
  } catch {
    // analytics must never break the page
  }
}
