#!/usr/bin/env node
//
// The weekly analytics report: the last 7 days against the 7 before, as short Russian text.
//
//   node scripts/analytics-report.mjs                 # week ending now
//   node scripts/analytics-report.mjs --until 2026-12-21
//
// Reads `analytics_events` (written by /api/track) with the service role. The counting is
// in app/lib/analytics.mjs, with tests; this file only reads and prints.

import { createClient } from "@supabase/supabase-js";

import { weeklyReportText, weeklyStats } from "../app/lib/analytics.mjs";

const args = process.argv.slice(2);
const untilArg = args.indexOf("--until");
const until = untilArg >= 0 ? new Date(args[untilArg + 1]) : new Date();
const since = new Date(until.getTime() - 14 * 24 * 60 * 60 * 1000);

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) {
  console.error("Needs NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.");
  process.exit(1);
}
const db = createClient(url, key, { auth: { persistSession: false } });

const PAGE = 1000;
const rows = [];
for (let from = 0; ; from += PAGE) {
  const { data, error } = await db
    .from("analytics_events")
    .select("at, kind, path, entry, referrer, utm_source, query, results, device, country, visitor")
    .gte("at", since.toISOString())
    .lt("at", until.toISOString())
    .order("id")
    .range(from, from + PAGE - 1);
  if (error) {
    console.error(`analytics_events read failed: ${error.message}`);
    process.exit(1);
  }
  rows.push(...data);
  if (data.length < PAGE) break;
}

console.log(weeklyReportText(weeklyStats(rows, until)));
