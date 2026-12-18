// "Based on" and "Adapted as" for the work page: read live from Wikidata (P144), parsed
// answer cached a day, our own pages put on the works and places we hold. Streamed by the
// page, so a slow Wikidata never holds it up; any failure is no section and is not cached.

import { createClient } from "@supabase/supabase-js";
import { unstable_cache } from "next/cache";

import { fetchAdaptations, linkAdaptations, parseAdaptations } from "../lib/work-adaptations.mjs";
import { placePath } from "../lib/place-url.mjs";
import { USER_AGENT, WIKIDATA_SPARQL } from "../lib/user-agent.mjs";
import { workPath } from "../lib/work-url.mjs";

const cachedAdaptations = unstable_cache(
  async (qid) => parseAdaptations(await fetchAdaptations(qid, { endpoint: WIKIDATA_SPARQL, userAgent: USER_AGENT })),
  ["work-adaptations-v3"],
  { revalidate: 86_400 },
);

// A setting is offered only where it is on the map and a reader can walk to it.
const WALKABLE = ["point", "building", "street"];

async function rowsByQid(client, table, columns, qids, narrow = (query) => query) {
  if (qids.length === 0) return new Map();
  const { data, error } = await narrow(client.from(table).select(columns).in("wikidata_id", qids));
  if (error) return new Map();
  return new Map((data ?? []).map((row) => [row.wikidata_id, row]));
}

// Never throws: no Q-id, a timeout or a bad answer is a page without the section.
export async function loadAdaptations(work) {
  if (!work?.wikidata_id) return null;
  try {
    const parsed = await cachedAdaptations(work.wikidata_id);
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    let works = new Map();
    let places = new Map();
    if (url && key) {
      const client = createClient(url, key, { auth: { persistSession: false } });
      const workQids = [...parsed.basedOn, ...parsed.adaptations].map((item) => item.qid);
      const placeQids = parsed.basedOn.flatMap((source) => source.settings.map((setting) => setting.qid));
      [works, places] = await Promise.all([
        rowsByQid(client, "works", "id, title, year, wikidata_id", workQids),
        rowsByQid(client, "places", "id, name, wikidata_id", placeQids,
          (query) => query.eq("status", "verified").in("geocode_precision", WALKABLE)),
      ]);
    }
    const linked = linkAdaptations(parsed, { works, places, workPath, placePath });
    return linked.basedOn.length || linked.adaptations.length ? linked : null;
  } catch {
    return null;
  }
}
