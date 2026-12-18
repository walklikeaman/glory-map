"use client";

// Sends one page view per route change to /api/track (app/lib/analytics.mjs says what is
// kept). The first view of a page load is the entry and carries the referrer and
// utm_source; after that the visitor is clicking inside the app, not arriving.

import { useEffect } from "react";
import { usePathname } from "next/navigation";

import { takeLanding, trackEvent } from "./track.js";

export default function PageViewTracker() {
  const pathname = usePathname();
  useEffect(() => {
    if (!pathname) return;
    trackEvent({ kind: "view", path: pathname, ...takeLanding() });
  }, [pathname]);

  return null;
}
