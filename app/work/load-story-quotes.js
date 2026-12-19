// "How the story gets there" (G-5 step 2): for a book, the sentence of its English Wikipedia
// plot summary that names each of our places. The plot text and the places' other names are
// cached a day; a failure throws inside the cache, so it is not kept, and the page simply
// goes without quotes.

import { createClient } from "@supabase/supabase-js";
import { unstable_cache } from "next/cache";

import {
  fetchExtract, fetchPlaceNames, fetchSitelinks, plotText, quotesForPlaces, revisionUrl,
} from "../lib/book-place-quotes.mjs";
import { USER_AGENT, WIKIDATA_SPARQL } from "../lib/user-agent.mjs";
// Wikimedia wants a reachable contact on Wikipedia calls; this is the identity the Wikipedia
// source already uses.
import { USER_AGENT as WIKIPEDIA_USER_AGENT } from "../lib/wikipedia-source.mjs";

const SPARQL = { endpoint: WIKIDATA_SPARQL, userAgent: USER_AGENT };

// { title, revision, plot } or null when the book has no English article or no plot section.
const cachedPlot = unstable_cache(
  async (bookQid) => {
    const title = (await fetchSitelinks([bookQid], SPARQL)).get(bookQid);
    if (!title) return null;
    const article = await fetchExtract(title, { userAgent: WIKIPEDIA_USER_AGENT });
    const plot = article ? plotText(article.extract) : "";
    return plot ? { title: article.title, revision: article.revision, plot } : null;
  },
  ["book-plot-v1"],
  { revalidate: 86_400 },
);

const cachedPlaceNames = unstable_cache(
  async (qidList) => fetchPlaceNames(qidList.split(","), SPARQL),
  ["place-names-v1"],
  { revalidate: 86_400 },
);

// places: [{ key, name, qid? }]. Returns { quotes: { key: quote }, source: { title, url } }
// or null. Never throws.
export async function loadStoryQuotes(bookQid, places) {
  if (!bookQid || !places?.length) return null;
  try {
    const plot = await cachedPlot(bookQid);
    if (!plot) return null;
    const qids = [...new Set(places.map((place) => place.qid).filter(Boolean))].sort();
    const names = qids.length ? await cachedPlaceNames(qids.join(",")).catch(() => ({})) : {};
    const quotes = quotesForPlaces(plot.plot, places.map((place) => ({ ...place, names: names[place.qid] ?? [] })));
    if (quotes.size === 0) return null;
    return {
      quotes: Object.fromEntries(quotes),
      source: { title: plot.title, url: revisionUrl(plot) },
    };
  } catch {
    return null;
  }
}

// A place is quoted only where it is on the map and a reader can walk to it; Middle-earth
// and Mordor are verified story places with no point, and stay out.
const WALKABLE = ["point", "building", "street"];

// The verified, walkable places a book is linked to, for the book's own page.
export async function loadBookPlaces(workId) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!workId || !url || !key) return [];
  const client = createClient(url, key, { auth: { persistSession: false } });
  const { data, error } = await client
    .from("work_place_links")
    .select("places!inner(id, name, wikidata_id, status)")
    .eq("work_id", workId)
    // Where the story is set, not where the author wrote it.
    .eq("relation_kind", "narrative_location")
    .eq("places.status", "verified")
    .in("places.geocode_precision", WALKABLE);
  if (error) return [];
  // One row per place, in name order, so a sentence naming two places always goes to the same one.
  const byId = new Map((data ?? []).map((row) => row.places).filter(Boolean).map((place) => [place.id, place]));
  return [...byId.values()]
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((place) => ({ key: place.id, id: place.id, name: place.name, qid: place.wikidata_id }));
}
