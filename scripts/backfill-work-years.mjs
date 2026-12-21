#!/usr/bin/env node
//
// The year a work came out, for the 6,041 that have none.
//
//   node --env-file=.env.local scripts/backfill-work-years.mjs --dry-run
//   node --env-file=.env.local scripts/backfill-work-years.mjs --limit 200
//   node --env-file=.env.local scripts/backfill-work-years.mjs
//   node --env-file=.env.local scripts/backfill-work-years.mjs --tmdb-fallback
//
// **Wikidata first (L-3, licence audit 18.12).** TMDB's data is free only for
// non-commercial use, and P577 (publication date) on Wikidata is CC0 and on 85% of works.
// So a year is read from Wikidata — by the work's Q-id, else by its IMDb id through P345 —
// and TMDB is asked only with `--tmdb-fallback`, for what Wikidata does not know. The
// earliest P577 is taken: Wikidata lists one date per country, and the first one is the
// premiere, which the one-year tolerance in media-library.mjs already allows for.
//
// What follows is the original note from the TMDB-only version, kept for its numbers.
//
// **Why it matters and it is not cosmetic.** `workIsInLibrary` matches a catalogue work to
// a row in the reader's Letterboxd export on a normalised title AND a year, where a year
// missing on EITHER side counts as agreement. Measured 10.09.2026: 1,022 of 7,063 works
// carry a year, so for 6,041 of them the match is title-only — and "Star Trek" is a film
// and a series and several of each. Filling the column is what lets the library filter,
// the rating sort and the rating bar tell two same-titled films apart.
//
// **The source is TMDB's `find` by IMDb id.** Measured on the same 30 works: TMDB answered
// 28, Wikidata's P345 → P577 answered 19. 6,038 of the 6,041 year-less works carry an IMDb
// id, and only 12 carry a TMDB id — so the IMDb id is the key we actually have. IMDb
// itself is never read: their terms forbid extracting it ([[source-evaluation]]), and
// nothing here does — the id is used as a lookup key into an API that permits it.
//
// **A year we write must not be worse than the null it replaces**, and it can be: a null
// year makes the match LOOSE, a wrong year makes it FAIL. A film that premiered at a
// festival one year and released the next is the ordinary case, not the exotic one. So
// this writes what TMDB calls the primary release date and nothing else — no guessing from
// a title, no averaging across regions — and the client tolerates a one-year gap rather
// than this file pretending to a precision it does not have. See `YEAR_TOLERANCE` in
// app/lib/media-library.mjs.

import process from "node:process";

import { createClient } from "@supabase/supabase-js";

import { QUERY_GAP_MS, createSparqlClient } from "../app/lib/wikidata-sparql.mjs";

const DRY_RUN = process.argv.includes("--dry-run");
const TMDB_FALLBACK = process.argv.includes("--tmdb-fallback");
const LIMIT = (() => {
  const at = process.argv.indexOf("--limit");
  return at === -1 ? Infinity : Number(process.argv[at + 1]) || Infinity;
})();

// TMDB asks for politeness rather than publishing a hard number. Eight in flight clears
// 6,038 works in about twelve minutes and has never drawn a 429 in testing; the retry
// below is there for the day it does.
const CONCURRENCY = 8;
const WRITE_BATCH = 200;
const TIMEOUT_MS = 12000;

// A year outside this is not a release date, it is a parse error. The Lumière brothers
// are 1895, and a work cannot come out after next year.
const EARLIEST = 1878;
const LATEST = new Date().getFullYear() + 2;
// A book is older than cinema: Monte Cristo is 1844, Hamlet 1603. Year 1 keeps the BC
// dates of an epic out, which the year column cannot hold anyway.
const EARLIEST_BOOK = 1;
const SPARQL_BATCH = 200;

function earliestFor(kind) {
  return kind === "book" ? EARLIEST_BOOK : EARLIEST;
}

// Wikidata's P577 answer → Map key → earliest plausible year. `key` is the binding that
// names the work (the item for Q-ids, the IMDb id for P345 lookups); `kindOf(key)` decides
// how old a year may be.
export function earliestYears(bindings, { key = "item", kindOf = () => "film" } = {}) {
  const years = new Map();
  for (const row of bindings ?? []) {
    const raw = row?.[key]?.value;
    const id = raw?.startsWith("http") ? raw.split("/").pop() : raw;
    const match = String(row?.date?.value ?? "").match(/^(-?)(\d{1,4})-/);
    if (!id || !match || match[1] === "-") continue;
    const year = Number(match[2]);
    if (year < earliestFor(kindOf(id)) || year > LATEST) continue;
    if (!years.has(id) || year < years.get(id)) years.set(id, year);
  }
  return years;
}

export function yearsByQidQuery(qids) {
  return `SELECT ?item ?date WHERE { VALUES ?item { ${qids.map((qid) => `wd:${qid}`).join(" ")} } ?item wdt:P577 ?date . }`;
}

// Only an IMDb id that sits on exactly one item: a film and its duplicate or an edition
// sharing the id would otherwise lend the work the other item's earlier date.
export function yearsByImdbQuery(imdbIds) {
  const values = imdbIds.map((id) => JSON.stringify(id)).join(" ");
  return `SELECT ?imdb ?date WHERE { { SELECT ?imdb WHERE { VALUES ?imdb { ${values} } ?item wdt:P345 ?imdb . } GROUP BY ?imdb HAVING (COUNT(DISTINCT ?item) = 1) } ?item wdt:P345 ?imdb ; wdt:P577 ?date . }`;
}

// Works by an external id; two works can share one (the catalogue has duplicates), and
// each of them gets the year.
function groupBy(works, idOf) {
  const groups = new Map();
  for (const work of works) {
    const id = idOf(work);
    if (!id) continue;
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id).push(work);
  }
  return groups;
}

// Batches of ids through one SPARQL query each, a pause between them, and a failed batch
// logged and skipped rather than losing every year the others found.
async function yearsInBatches(ids, { sparql, query, key, kindOf, logError }) {
  const years = new Map();
  for (let index = 0; index < ids.length; index += SPARQL_BATCH) {
    if (index > 0) await new Promise((resolve) => setTimeout(resolve, QUERY_GAP_MS));
    const batch = ids.slice(index, index + SPARQL_BATCH);
    try {
      for (const [id, year] of earliestYears(await sparql(query(batch)), { key, kindOf })) years.set(id, year);
    } catch (error) {
      logError(`  batch ${index / SPARQL_BATCH + 1} (${batch.length} ids) failed: ${error.message}`);
    }
  }
  return years;
}

export function yearFromFindPayload(payload) {
  for (const key of ["movie_results", "tv_results"]) {
    for (const row of payload?.[key] ?? []) {
      const date = row?.release_date ?? row?.first_air_date ?? "";
      const year = Number(String(date).slice(0, 4));
      if (Number.isInteger(year) && year >= EARLIEST && year <= LATEST) return year;
    }
  }
  return null;
}

async function lookupYear(imdbId, { key, fetchImpl, logError }) {
  const url = `https://api.themoviedb.org/3/find/${encodeURIComponent(imdbId)}`
    + `?external_source=imdb_id&api_key=${encodeURIComponent(key)}`;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const response = await fetchImpl(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (response.status === 429) {
        // Honour the header when there is one; TMDB does not always send it.
        const wait = Number(response.headers.get("retry-after")) || 2;
        await new Promise((resolve) => setTimeout(resolve, wait * 1000));
        continue;
      }
      if (!response.ok) return null;
      return yearFromFindPayload(await response.json());
    } catch (error) {
      if (attempt === 2) logError(`  ${imdbId}: ${error.message}`);
      await new Promise((resolve) => setTimeout(resolve, 500 * (attempt + 1)));
    }
  }
  return null;
}

async function main() {
  const {
    NEXT_PUBLIC_SUPABASE_URL: url,
    SUPABASE_SERVICE_ROLE_KEY: key,
    TMDB_API_KEY: tmdbKey,
  } = process.env;
  if (!url || !key) {
    console.error("Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY");
    process.exit(1);
  }
  if (TMDB_FALLBACK && !tmdbKey) {
    console.error("--tmdb-fallback needs TMDB_API_KEY");
    process.exit(1);
  }
  const db = createClient(url, key, { auth: { persistSession: false } });

  const pending = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db.from("works")
      .select("id, title, kind, imdb_id, wikidata_id")
      .is("year", null)
      .or("imdb_id.not.is.null,wikidata_id.not.is.null")
      .range(from, from + 999);
    if (error) throw new Error(error.message);
    pending.push(...data);
    if (data.length < 1000) break;
  }
  const todo = pending.slice(0, LIMIT === Infinity ? pending.length : LIMIT);
  console.log(`${pending.length} works have no year and a Q-id or an IMDb id; looking up ${todo.length}`);

  // Wikidata, in batches: by Q-id first, then by IMDb id for the rest.
  const found = [];
  const sparql = createSparqlClient();
  // A shared id keeps the strictest kind's floor: a film among them never takes a book's 1844.
  const kindOf = (groups) => (id) => (groups.get(id)?.every((work) => work.kind === "book") ? "book" : "film");
  const byQid = groupBy(todo, (work) => (/^Q[1-9]\d*$/.test(work.wikidata_id ?? "") ? work.wikidata_id : null));
  const qidYears = await yearsInBatches([...byQid.keys()], {
    sparql, query: yearsByQidQuery, key: "item", kindOf: kindOf(byQid), logError: console.error,
  });
  for (const [qid, year] of qidYears) {
    for (const work of byQid.get(qid)) found.push({ id: work.id, year, source: "wikidata" });
  }
  const dated = new Set(found.map((row) => row.id));
  const byImdb = groupBy(todo.filter((work) => !dated.has(work.id)),
    (work) => (/^tt\d{7,10}$/.test(work.imdb_id ?? "") ? work.imdb_id : null));
  const imdbYears = await yearsInBatches([...byImdb.keys()], {
    sparql, query: yearsByImdbQuery, key: "imdb", kindOf: kindOf(byImdb), logError: console.error,
  });
  for (const [imdbId, year] of imdbYears) {
    for (const work of byImdb.get(imdbId)) found.push({ id: work.id, year, source: "wikidata" });
  }
  console.log(`  Wikidata P577: ${found.length} years`);
  for (const row of found) dated.add(row.id);

  // TMDB only when asked, and only for what Wikidata left.
  const rest = TMDB_FALLBACK ? todo.filter((work) => !dated.has(work.id) && work.imdb_id) : [];
  let done = 0;
  let missing = todo.length - found.length - rest.length;
  async function worker(queue) {
    while (queue.length) {
      const work = queue.pop();
      const year = await lookupYear(work.imdb_id, {
        key: tmdbKey, fetchImpl: fetch, logError: console.error,
      });
      done += 1;
      if (year) found.push({ id: work.id, year, source: "tmdb" });
      else missing += 1;
      if (done % 250 === 0) {
        console.log(`  TMDB ${done}/${rest.length} — ${found.length} found, ${missing} without a year`);
      }
    }
  }
  const queue = [...rest];
  await Promise.all(Array.from({ length: CONCURRENCY }, () => worker(queue)));

  const fromTmdb = found.filter((row) => row.source === "tmdb").length;
  console.log(`\n${found.length} years found (${found.length - fromTmdb} Wikidata, ${fromTmdb} TMDB), ${missing} works without one`);
  if (DRY_RUN) {
    console.log("--dry-run: nothing written");
    for (const row of found.slice(0, 10)) console.log(`   ${row.id} -> ${row.year} (${row.source})`);
    return;
  }

  // One column, by primary key. `upsert` on a table with other NOT NULL columns would
  // need every one of them; this touches `year` and nothing else.
  let written = 0;
  for (let index = 0; index < found.length; index += WRITE_BATCH) {
    const batch = found.slice(index, index + WRITE_BATCH);
    await Promise.all(batch.map(async ({ id, year }) => {
      const { error } = await db.from("works").update({ year }).eq("id", id);
      if (error) throw new Error(`writing ${id}: ${error.message}`);
      written += 1;
    }));
    console.log(`  written ${written}/${found.length}`);
  }
  console.log(`done: ${written} years written`);
}

// Importable for the test without running.
if (process.argv[1]?.endsWith("backfill-work-years.mjs")) {
  main().catch((error) => { console.error(error); process.exit(1); });
}
