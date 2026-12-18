// POST /api/track — one page view or one search from the browser (sent with sendBeacon).
// Stores a cleaned row in `analytics_events` with the service role; see app/lib/analytics.mjs
// for what is kept and what is dropped. Always answers 204: a tracker must never break a page
// or tell a caller anything.

import { createClient } from "@supabase/supabase-js";

import { eventRow, rateLimiter, sameOrigin } from "../../lib/analytics.mjs";

export const runtime = "nodejs";

const allow = rateLimiter();
let client = null;
let warned = false;
function store(env = process.env) {
  if (!env.NEXT_PUBLIC_SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) return null;
  client ??= createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false },
  });
  return client;
}

const done = () => new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });

export async function POST(request) {
  const headers = request.headers;
  const ip = (headers.get("x-forwarded-for") || "").split(",")[0].trim() || headers.get("x-real-ip");
  const fromOurPage = sameOrigin({
    secFetchSite: headers.get("sec-fetch-site"),
    origin: headers.get("origin"),
    host: headers.get("host"),
  });
  if (!fromOurPage || !allow(ip)) return done();

  let body = null;
  try {
    // sendBeacon posts text/plain, so read text and parse it ourselves.
    const text = await request.text();
    if (text.length > 2000) return done();
    body = JSON.parse(text);
  } catch {
    return done();
  }
  const row = eventRow(body, {
    userAgent: headers.get("user-agent") || "",
    ip,
    country: headers.get("x-vercel-ip-country"),
    ownHost: headers.get("host"),
    salt: process.env.ANALYTICS_SALT || process.env.SUPABASE_SERVICE_ROLE_KEY,
  });
  const db = row && store();
  if (db) {
    const { error } = await db.from("analytics_events").insert(row);
    // Once per instance: until the table exists every view would fail the same way.
    if (error && !warned) {
      warned = true;
      console.warn("analytics insert failed:", error.message);
    }
  }
  return done();
}
