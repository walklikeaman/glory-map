#!/usr/bin/env node
//
// San Francisco's film locations (DataSF, PDDL) → the review queue as `pending`.
//
//   node --env-file=.env.local scripts/ingest-sf-film-locations.mjs --dry-run
//   node --env-file=.env.local scripts/ingest-sf-film-locations.mjs
//
// Reads the whole file (about 2,200 rows) and our works once, matches by title and year
// (app/lib/sf-film-locations.mjs), and upserts on (work_id, place_key), so a re-run adds
// only what is new. No model call, no geocoding: the commission placed every point.

import process from "node:process";

import { createClient } from "@supabase/supabase-js";

import { SF_DATASET, sfSubmissions } from "../app/lib/sf-film-locations.mjs";
import { USER_AGENT } from "../app/lib/user-agent.mjs";

const DRY_RUN = process.argv.includes("--dry-run");

function env(name) {
  const found = process.env[name];
  if (found) return found;
  throw new Error(`${name} is not set — see .env.local`);
}

const db = createClient(env("NEXT_PUBLIC_SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), {
  auth: { persistSession: false },
});

const response = await fetch(SF_DATASET.rowsUrl, { headers: { "User-Agent": USER_AGENT } });
if (!response.ok) throw new Error(`DataSF responded ${response.status}`);
const rows = await response.json();

const works = [];
for (let from = 0; ; from += 1000) {
  const { data, error } = await db.from("works").select("id, title, kind, year").order("id").range(from, from + 999);
  if (error) throw new Error(`works read failed: ${error.message}`);
  works.push(...(data ?? []));
  if ((data ?? []).length < 1000) break;
}

const { submissions, unmatched } = sfSubmissions(rows, works);
const workCount = new Set(submissions.map((row) => row.work_id)).size;
console.log(`${SF_DATASET.label}: ${rows.length} rows, ${works.length} works`);
console.log(`${submissions.length} places for ${workCount} of our works; ${unmatched} rows name no work we hold or have no point`);
for (const row of submissions.slice(0, 10)) {
  console.log(`  ${row.source_title.slice(SF_DATASET.label.length + 3)} — ${row.place_name}`);
}
if (DRY_RUN) process.exit(0);

let written = 0;
for (let index = 0; index < submissions.length; index += 200) {
  const batch = submissions.slice(index, index + 200);
  const { error } = await db
    .from("location_submissions")
    .upsert(batch, { onConflict: "work_id,place_key", ignoreDuplicates: true });
  if (error) throw new Error(`write failed: ${error.message}`);
  written += batch.length;
}
console.log(`queued ${written} as pending (rows already in the queue are left as they are)`);
