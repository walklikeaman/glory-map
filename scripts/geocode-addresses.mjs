#!/usr/bin/env node
//
// Give a point to queue rows that carry an address or an area but no coordinate.
//
//   node --env-file=.env.local scripts/geocode-addresses.mjs --source web_research --dry-run
//   node --env-file=.env.local scripts/geocode-addresses.mjs --source web_research --write
//   node --env-file=.env.local scripts/geocode-addresses.mjs --source reelstreets --limit 2000 --write
//   node --env-file=.env.local scripts/geocode-addresses.mjs --source web_research --retry --write
//   ... --source web_research --retry --work <work uuid> --write     # one work only
//
// Nominatim allows one request a second, so 2,000 rows is about an hour. A row that found
// nothing is marked `geocode_reason = nominatim_tried_<why>` and skipped on later runs:
// 2026-11-21 the nightly web_research run re-asked 4,771 rows, ~80% of them already
// refused, and took over two hours. `--retry` asks them again (OpenStreetMap grows;
// once a month is plenty).
// The rules are in app/lib/nominatim.mjs.

import process from "node:process";

import { createClient } from "@supabase/supabase-js";

import { chooseResult, geocodePatch, NOMINATIM_GAP_MS, NOMINATIM_SEARCH, queriesFor } from "../app/lib/nominatim.mjs";

const argv = process.argv.slice(2);
const arg = (name, fallback = null) => {
  const index = argv.indexOf(`--${name}`);
  return index === -1 ? fallback : argv[index + 1];
};
const SOURCE = arg("source", "web_research");
const LIMIT = Number(arg("limit", 0)) || 0;
const WRITE = argv.includes("--write");
const RETRY = argv.includes("--retry");
// One work's rows only, by our id: to re-ask a single series after the queries change.
const WORK = arg("work");
const TRIED = "nominatim_tried_";
const AGENT = "GloryMapBot/0.1 (+https://github.com/walklikeaman/glory-map; contact via repo issues)";
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function search(q, attempt = 0) {
  const url = `${NOMINATIM_SEARCH}?format=jsonv2&limit=5&q=${encodeURIComponent(q)}`;
  let response;
  try {
    response = await fetch(url, { headers: { "User-Agent": AGENT, Accept: "application/json" } });
  } catch (failure) {
    // A dropped connection is not an answer: wait and ask again, and only give up the run
    // after the same retries a 5xx gets (2026-11-15: one "fetch failed" ended a whole run).
    if (attempt >= 3) throw failure;
    await sleep(30000 * (attempt + 1));
    return search(q, attempt + 1);
  }
  // 629 is the OSM CDN refusing this client outright (2026-12-04/05: every search, while
  // /status answered 200). It is a block, not a broken query, so it stops the run the
  // same way a long 429 does instead of crashing it.
  if (response.status === 429 || response.status === 629) {
    // The cloud egress IP is shared, so Nominatim throttles it for minutes at a time
    // (2026-11-16..18: three nights cut short). Wait 2, 5, then 10 minutes; after that
    // the run stops cleanly and the rest waits for the next night.
    if (attempt >= 3) throw Object.assign(new Error("nominatim 429"), { throttled: true });
    await sleep([120000, 300000, 600000][attempt]);
    return search(q, attempt + 1);
  }
  if (response.status >= 500) {
    if (attempt >= 3) throw new Error(`nominatim ${response.status}`);
    await sleep(30000 * (attempt + 1));
    return search(q, attempt + 1);
  }
  // A 400 is about this one query (2026-11-30: one bad address ended the reelstreets run),
  // so it counts as no result and the run goes on.
  if (response.status === 400) return [];
  if (!response.ok) throw new Error(`nominatim ${response.status}`);
  return response.json();
}

async function main() {
  const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false },
  });
  // Keyset pages, and the "already refused" filter in JS: the same filter in SQL with
  // offset pages hit the statement timeout on 2026-11-30 and the whole step was lost.
  const rows = [];
  for (let after = null; ;) {
    let query = db.from("location_submissions")
      .select("id, place_name, area_hint, geocode_reason")
      .eq("source_kind", SOURCE).is("lat", null).not("area_hint", "is", null).neq("status", "rejected");
    if (WORK) query = query.eq("work_id", WORK);
    if (after) query = query.gt("id", after);
    const { data, error } = await query.order("id").limit(1000);
    if (error) throw new Error(error.message);
    rows.push(...data.filter((row) => RETRY || !String(row.geocode_reason ?? "").startsWith(TRIED)));
    if (data.length < 1000 || (LIMIT && rows.length >= LIMIT)) break;
    after = data.at(-1).id;
  }
  const todo = LIMIT ? rows.slice(0, LIMIT) : rows;
  console.log(`${todo.length} ${SOURCE} rows without a point; about ${Math.ceil((todo.length * 1.5 * NOMINATIM_GAP_MS) / 60000)} min`);

  const totals = { placed: 0, refused: {} };
  let stopped = false;
  for (const row of todo) {
    if (stopped) break;
    let placed = null;
    let why = "no_query";
    for (const [index, q] of queriesFor(row).entries()) {
      await sleep(NOMINATIM_GAP_MS);
      let results;
      try {
        results = await search(q);
      } catch (failure) {
        if (!failure.throttled) throw failure;
        console.log("nominatim still throttling or blocking after 17 min of waiting: stopping, the rest waits for the next run");
        stopped = true;
        break;
      }
      const { point, refused } = chooseResult(results);
      if (point) {
        placed = geocodePatch(point, index);
        break;
      }
      why = refused;
    }
    if (stopped) break;
    if (!placed) {
      totals.refused[why] = (totals.refused[why] ?? 0) + 1;
      if (WRITE) {
        const { error } = await db.from("location_submissions")
          .update({ geocode_reason: `${TRIED}${why}` }).eq("id", row.id).is("lat", null);
        if (error) throw new Error(`${row.id}: ${error.message}`);
      }
      continue;
    }
    totals.placed += 1;
    console.log(`  ${placed.lat.toFixed(5)}, ${placed.lng.toFixed(5)}  ${row.place_name.slice(0, 50)}  [${placed.geocode_reason}]`);
    if (WRITE) {
      const { error } = await db.from("location_submissions").update(placed).eq("id", row.id).is("lat", null);
      if (error) throw new Error(`${row.id}: ${error.message}`);
    }
  }
  console.log(`\n${totals.placed} of ${todo.length} placed; not placed: ${JSON.stringify(totals.refused)}`);
  console.log(WRITE ? "written" : "dry run, nothing written (pass --write)");
}

main().catch((failure) => {
  console.error(failure.message);
  process.exit(1);
});
