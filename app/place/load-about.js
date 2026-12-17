// Wikidata's facts about one place, for the place page. Kept for a day: a building's
// architect does not change between visits, and Wikidata asks us not to repeat questions.
// What is cached is the parsed answer (a few facts and at most 60 works), well under the
// data cache's size limit. A failure is not cached (the cached function throws), so the
// next visit tries again; the page streams this section, so a slow Wikidata never holds
// up the rest of the page.
// The plain identity (site URL, no contact address): the address goes only where it already
// went, and query.wikidata.org answers it (checked 17.12).

import { createClient } from "@supabase/supabase-js";
import { unstable_cache } from "next/cache";

import { fetchAbout, parseAbout, pickAlsoFilmed } from "../lib/place-about.mjs";
import { USER_AGENT, WIKIDATA_SPARQL } from "../lib/user-agent.mjs";
import { workPath } from "../lib/work-url.mjs";

const cachedAbout = unstable_cache(
  async (qid) => parseAbout(await fetchAbout(qid, { endpoint: WIKIDATA_SPARQL, userAgent: USER_AGENT }), { qid }),
  ["place-about-v2"],
  { revalidate: 86_400 },
);

// Our own rows for those Wikidata works, so a work we hold links to its page and a work the
// page already lists is not offered twice. No catalogue is an empty map, not a failure.
async function catalogFor(qids) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key || qids.length === 0) return new Map();
  try {
    const client = createClient(url, key, { auth: { persistSession: false } });
    const { data, error } = await client.from("works").select("id, title, year, wikidata_id").in("wikidata_id", qids);
    if (error) return new Map();
    return new Map((data ?? []).map((row) => [row.wikidata_id, row]));
  } catch {
    return new Map();
  }
}

// Never throws: no Q-id, a timeout or a bad answer is a page without the section.
export async function loadAbout(place, facts = []) {
  if (!place?.wikidata_id) return null;
  try {
    const about = await cachedAbout(place.wikidata_id);
    const works = facts.filter((fact) => fact.subject_type === "work");
    const catalog = await catalogFor(about.alsoFilmed.map((work) => work.qid));
    const alsoFilmed = pickAlsoFilmed(about.alsoFilmed, {
      listedIds: works.map((fact) => fact.subject_id),
      listedTitles: works.map((fact) => fact.subject_name),
      catalog,
      workPath,
    });
    return about.facts.length || alsoFilmed.length ? { facts: about.facts, alsoFilmed } : null;
  } catch {
    return null;
  }
}
