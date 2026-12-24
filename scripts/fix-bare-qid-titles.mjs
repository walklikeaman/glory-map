#!/usr/bin/env node
//
// Works whose title is a bare Wikidata id ("Q21028900"), written before the label fix
// (app/lib/work-title.mjs). Reads each item's English article, label in many languages
// and official title (P1476), and proposes the first usable one.
//
//   node scripts/fix-bare-qid-titles.mjs <outdir>            # dry run: plan.json, writes nothing
//   node scripts/fix-bare-qid-titles.mjs <outdir> --write    # snapshot.json first, then update
//
// No stored copy of the title needs the same fix: the map and catalogue read it through
// materialized views refreshed every 15 minutes (pg_cron), and the one table with its own
// `work_title` (reader_place_suggestions) is filled by readers, who never see a bare id.
//
// Writes only `title` and `title_norm`, only on rows whose title is still the bare id
// (re-checked in the update itself), so a second run or a later rename is never undone.

import { mkdir, writeFile } from "node:fs/promises";
import process from "node:process";

import { createClient } from "@supabase/supabase-js";

import { normalizeWorkTitle } from "../app/lib/content-graph.mjs";
import { QUERY_GAP_MS, createSparqlClient } from "../app/lib/wikidata-sparql.mjs";
import { isBareQid, titlesFromBindings, titlesQuery } from "../app/lib/work-title.mjs";

const [outDir, ...flags] = process.argv.slice(2);
const WRITE = flags.includes("--write");
const BATCH = 150;
if (!outDir) throw new Error("usage: fix-bare-qid-titles.mjs <outdir> [--write]");

function env(name) {
  const found = process.env[name];
  if (found) return found;
  throw new Error(`${name} is not set — see .env.local`);
}

const client = createClient(env("NEXT_PUBLIC_SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), {
  auth: { persistSession: false },
});
const sparql = createSparqlClient();
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const rows = [];
for (let from = 0; ; from += 1000) {
  const { data, error } = await client
    .from("works")
    .select("id, wikidata_id, title, title_norm, kind, year")
    .like("title", "Q%")
    .order("id")
    .range(from, from + 999);
  if (error) throw new Error(`works read failed: ${error.message}`);
  rows.push(...(data ?? []).filter((row) => isBareQid(row.title)));
  if ((data ?? []).length < 1000) break;
}
console.log(`${rows.length} works titled as a bare Q-id`);

const qids = [...new Set(rows.map((row) => row.wikidata_id || row.title).filter(isBareQid))];
const titles = new Map();
for (let index = 0; index < qids.length; index += BATCH) {
  if (index) await sleep(QUERY_GAP_MS);
  const batch = qids.slice(index, index + BATCH);
  try {
    for (const [id, title] of titlesFromBindings(await sparql(titlesQuery(batch)))) titles.set(id, title);
  } catch (error) {
    console.error(`batch at ${index} failed: ${error.message}`);
  }
}

const plan = rows
  .map((row) => {
    const title = titles.get(row.wikidata_id || row.title);
    return title ? { id: row.id, wikidata_id: row.wikidata_id, from: row.title, title, title_norm: normalizeWorkTitle(title) } : null;
  })
  .filter(Boolean);
const left = rows.length - plan.length;

await mkdir(outDir, { recursive: true });
await writeFile(`${outDir}/plan.json`, `${JSON.stringify(plan, null, 2)}\n`);
console.log(`${plan.length} can be renamed, ${left} have no usable title on Wikidata; plan in ${outDir}/plan.json`);
for (const entry of plan.slice(0, 15)) console.log(`  ${entry.from.padEnd(11)} → ${entry.title}`);
if (!WRITE) process.exit(0);

await writeFile(`${outDir}/snapshot.json`, `${JSON.stringify(rows, null, 2)}\n`);
let written = 0;
for (const entry of plan) {
  const { data, error } = await client
    .from("works")
    .update({ title: entry.title, title_norm: entry.title_norm })
    .eq("id", entry.id)
    .eq("title", entry.from)
    .select("id");
  if (error) console.error(`${entry.id}: ${error.message}`);
  else written += (data ?? []).length;
}
console.log(`${written} titles written; snapshot in ${outDir}/snapshot.json`);
