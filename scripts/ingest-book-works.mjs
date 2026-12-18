#!/usr/bin/env node
//
// Books set at a place you can walk to → `works` rows (kind 'book'), plus a queue (G-5).
//
//   node --env-file=.env.local scripts/ingest-book-works.mjs                 # dry run
//   node --env-file=.env.local scripts/ingest-book-works.mjs --limit 10 --write
//   node --env-file=.env.local scripts/resolve-works.mjs --wikidata <the written Q-ids>
//   node --env-file=.env.local scripts/review-resolved-places.mjs --write
//
// The rules (which books, which places) are in app/lib/book-places.mjs. This only asks
// Wikidata, skips books the catalogue already holds, and writes. The places themselves
// are made by resolve-works.mjs, which reads P840 for books and files them as story
// settings; the script prints the exact command for the books it wrote. The resolver links
// every P840 setting of the book, so its countries and cities come too: the review step
// after it (a guardrail) keeps those off the map as areas, which is why it is printed.
//
// Queue: /mnt/project-files/glorymap-research/books/walkable.json — every candidate with
// its walkable places, held or new, most widely read first.

import fs from "node:fs";
import path from "node:path";
import process from "node:process";

import { createClient } from "@supabase/supabase-js";

import {
  MIN_SITELINKS, PLACES_PER_QUERY, bookCandidates, bookPairsQuery, bookRowFrom, walkablePlacesQuery,
} from "../app/lib/book-places.mjs";
import { chunk, createSparqlClient } from "../app/lib/wikidata-sparql.mjs";

const argv = process.argv.slice(2);
const arg = (name, fallback = null) => {
  const index = argv.indexOf(`--${name}`);
  return index === -1 ? fallback : argv[index + 1];
};
const WRITE = argv.includes("--write");
const LIMIT = Number(arg("limit", 0)) || null;
const MIN_LINKS = Number(arg("min-sitelinks", MIN_SITELINKS)) || MIN_SITELINKS;
const DIR = arg("dir", "/mnt/project-files/glorymap-research/books/");
const qid = (uri) => String(uri ?? "").split("/").pop();

async function heldBookIds(db) {
  const held = new Set();
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db.from("works").select("wikidata_id").not("wikidata_id", "is", null)
      .order("id").range(from, from + 999);
    if (error) throw new Error(`works read failed: ${error.message}`);
    for (const row of data ?? []) held.add(row.wikidata_id);
    if ((data?.length ?? 0) < 1000) return held;
  }
}

async function main() {
  const sparql = createSparqlClient();
  const pairs = await sparql(bookPairsQuery({ minSitelinks: MIN_LINKS }));
  const placeIds = [...new Set(pairs.map((row) => qid(row.place?.value)))];
  console.log(`${pairs.length} book-place pairs (books with ${MIN_LINKS}+ Wikipedia editions), ${placeIds.length} places`);

  const walkable = [];
  for (const ids of chunk(placeIds, PLACES_PER_QUERY)) {
    const query = walkablePlacesQuery(ids);
    if (query) for (const row of await sparql(query)) walkable.push(qid(row.place.value));
  }
  const candidates = bookCandidates(pairs, walkable);
  console.log(`${walkable.length} places are walkable; ${candidates.length} books are set at one`);

  // A dry run only reads `works`, which the anon key may do; a write needs the service key.
  const key = WRITE ? process.env.SUPABASE_SERVICE_ROLE_KEY : process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !key) throw new Error(WRITE ? "--write needs SUPABASE_SERVICE_ROLE_KEY" : "needs NEXT_PUBLIC_SUPABASE_URL and a Supabase key");
  const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, key, { auth: { persistSession: false } });
  const held = await heldBookIds(db);
  fs.mkdirSync(DIR, { recursive: true });
  const queuePath = path.join(DIR, "walkable.json");
  fs.writeFileSync(queuePath, JSON.stringify({
    at: new Date().toISOString(),
    min_sitelinks: MIN_LINKS,
    books: candidates.map((book) => ({ ...book, held: held.has(book.wikidata_id) })),
  }, null, 1));
  console.log(`queue of ${candidates.length} books: ${queuePath}`);

  let fresh = candidates.filter((book) => !held.has(book.wikidata_id)).map(bookRowFrom).filter(Boolean);
  console.log(`${fresh.length} are new to the catalogue`);
  if (LIMIT) fresh = fresh.slice(0, LIMIT);
  const byId = new Map(candidates.map((book) => [book.wikidata_id, book]));

  if (!WRITE) {
    for (const row of fresh.slice(0, 40)) {
      const places = byId.get(row.wikidata_id).places.map((place) => place.name ?? place.wikidata_id).join(", ");
      console.log(`  ${String(row.year ?? "----").padStart(4)}  ${row.title} | ${places}`);
    }
    console.log("dry run: no works written (pass --write)");
    return;
  }
  let written = 0;
  for (const batch of chunk(fresh, 50)) {
    const { error } = await db.from("works").insert(batch);
    if (error) throw new Error(`insert failed: ${error.message}`);
    written += batch.length;
  }
  console.log(`${written} book works created (source = 'wikidata')`);
  if (written) {
    console.log(`next: node --env-file=.env.local scripts/resolve-works.mjs --wikidata ${fresh.map((row) => row.wikidata_id).join(",")}`);
    console.log("then: node --env-file=.env.local scripts/review-resolved-places.mjs --write");
  }
}

main().catch((failure) => {
  console.error(failure.message);
  process.exit(1);
});
