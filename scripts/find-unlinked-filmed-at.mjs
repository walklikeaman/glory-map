#!/usr/bin/env node
//
// Works in the catalogue that Wikidata says were filmed (P915) at a place we hold, but that
// have no link to it (18.12: Spectre at Trafalgar Square, I Am Legend at Brooklyn Bridge,
// seen on the "Also filmed here" block of the place page). Read only: it writes a JSON of
// the missing pairs and their works. The links are then made by the resolver, the one
// write path into the graph:
//
//   node --env-file=.env.local scripts/find-unlinked-filmed-at.mjs <out.json>
//   node --env-file=.env.local scripts/resolve-works.mjs --wikidata <the works, in batches>
//   node --env-file=.env.local scripts/review-resolved-places.mjs --write

import fs from "node:fs";
import { createClient } from "@supabase/supabase-js";
import { chunk, createSparqlClient } from "../app/lib/wikidata-sparql.mjs";
const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
async function all(table, cols, filter) {
  const rows = [];
  for (let from = 0; ; from += 1000) {
    let q = db.from(table).select(cols).order("id").range(from, from + 999);
    if (filter) q = filter(q);
    const { data, error } = await q; if (error) throw error;
    rows.push(...data); if (data.length < 1000) return rows;
  }
}
// Only places you can walk to: a city or a country "filmed in" is not a stop, and New York
// City alone named 2,000+ works (first run, 18.12). Only verified places: some pending rows
// are regions with a "street" precision (Massachusetts, Île-de-France).
const WALKABLE = ["point", "building", "street"];
const places = await all("places", "id, wikidata_id", (q) => q.not("wikidata_id", "is", null).in("geocode_precision", WALKABLE).eq("status", "verified"));
const works = await all("works", "id, wikidata_id, title", (q) => q.not("wikidata_id", "is", null));
const links = [];
for (let from = 0; ; from += 1000) {
  const { data, error } = await db.from("work_place_links").select("work_id, place_id").order("work_id").order("place_id").range(from, from + 999);
  if (error) throw error; links.push(...data); if (data.length < 1000) break;
}
const placeByQ = new Map(); for (const p of places) (placeByQ.get(p.wikidata_id) ?? placeByQ.set(p.wikidata_id, []).get(p.wikidata_id)).push(p.id);
const workByQ = new Map(works.map((w) => [w.wikidata_id, w]));
const linked = new Set(links.map((l) => `${l.work_id}|${l.place_id}`));
const sparql = createSparqlClient();
const missing = [];
for (const ids of chunk([...placeByQ.keys()], 300)) {
  const rows = await sparql(`SELECT ?work ?place WHERE { VALUES ?place { ${ids.map((i) => `wd:${i}`).join(" ")} } ?work wdt:P915 ?place }`);
  for (const r of rows) {
    const wq = r.work.value.split("/").pop(), pq = r.place.value.split("/").pop();
    const w = workByQ.get(wq); if (!w) continue;
    if (!(placeByQ.get(pq) ?? []).some((pid) => linked.has(`${w.id}|${pid}`))) missing.push({ work: wq, title: w.title, place: pq });
  }
  await new Promise((r) => setTimeout(r, 1500));
}
const byWork = [...new Set(missing.map((m) => m.work))];
console.log(`${places.length} places with Q-id, ${works.length} works with Q-id, ${links.length} links`);
console.log(`${missing.length} missing (work, place) pairs across ${byWork.length} works`);
fs.writeFileSync(process.argv[2], JSON.stringify({ missing, works: byWork }, null, 1));
console.log(missing.slice(0, 15).map((m) => `${m.title} @ ${m.place}`).join("\n"));
