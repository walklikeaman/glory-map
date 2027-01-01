#!/usr/bin/env node
//
// Montreal's filming permits (Ville de Montréal, CC BY 4.0) → the review queue as `pending`.
//
//   node --env-file=.env.local scripts/ingest-montreal-film-permits.mjs --dry-run
//   node --env-file=.env.local scripts/ingest-montreal-film-permits.mjs
//
// Reads both eras of permits and productions (about 134k rows, paged through the CKAN
// datastore API; the bulk dump refuses scripts), matches productions to our works by
// title, kind and year (app/lib/montreal-film-permits.mjs), keeps only permits for the
// shot itself, and upserts on (work_id, place_key), so a re-run adds only what is new.
// No model call, no geocoding: the city placed every permit.

import process from "node:process";

import { createClient } from "@supabase/supabase-js";

import { MONTREAL_DATASET, montrealSubmissions, pageUrl } from "../app/lib/montreal-film-permits.mjs";
import { USER_AGENT } from "../app/lib/user-agent.mjs";

const DRY_RUN = process.argv.includes("--dry-run");

function env(name) {
  const found = process.env[name];
  if (found) return found;
  throw new Error(`${name} is not set — see .env.local`);
}

async function readResource(resourceId) {
  const rows = [];
  for (let offset = 0; ; offset += 10000) {
    const response = await fetch(pageUrl(resourceId, offset), { headers: { "User-Agent": USER_AGENT } });
    if (!response.ok) throw new Error(`donnees.montreal.ca responded ${response.status}`);
    const { result } = await response.json();
    rows.push(...result.records);
    if (offset + 10000 >= result.total) return rows;
  }
}

const db = createClient(env("NEXT_PUBLIC_SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), {
  auth: { persistSession: false },
});

const permits = [];
for (const id of MONTREAL_DATASET.resources.permits) permits.push(...(await readResource(id)));
const productions = [];
for (const id of MONTREAL_DATASET.resources.productions) productions.push(...(await readResource(id)));

const works = [];
for (let from = 0; ; from += 1000) {
  const { data, error } = await db.from("works").select("id, title, kind, year").order("id").range(from, from + 999);
  if (error) throw new Error(`works read failed: ${error.message}`);
  works.push(...(data ?? []));
  if ((data ?? []).length < 1000) break;
}

const { submissions, productionsMatched, shooting } = montrealSubmissions(permits, productions, works);
const workCount = new Set(submissions.map((row) => row.work_id)).size;
console.log(`${MONTREAL_DATASET.label}: ${permits.length} permits (${shooting} for the shot itself), ${productions.length} productions, ${works.length} works`);
console.log(`${productionsMatched} productions are ours; ${submissions.length} places for ${workCount} works`);
for (const row of submissions.slice(0, 10)) {
  console.log(`  ${row.source_title.slice(MONTREAL_DATASET.label.length + 3)} — ${row.place_name}`);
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
