// A film and the book it is based on, read from Wikidata (Nikita, 18.12: "films made from
// books, or books from films, should be linked too, and the film card should say where
// the book sets the story").
//
// Wikidata states it once, on the adaptation: P144 "based on". So one query per work asks
// both ways: what this work is based on (with that source's story settings, P840), and
// what is based on this work (its adaptations, with their first release year). Nothing is
// stored: like "About this place", the answer is read live, cached a day, and every line
// links to our own page when we hold the work or the place, else to Wikidata.
//
// Pure: the network and the catalogue lookups are in app/work/load-adaptations.js.

// Streamed, so it can wait longer than the place facts: Les Misérables (80+ adaptations)
// answered cold in 2.4 s.
export const ADAPTATIONS_TIMEOUT_MS = 5000;
export const MAX_ADAPTATIONS = 12;
export const MAX_SETTINGS = 8;

// What counts as an adaptation here: a film, a series or a book, by direct type. Wikidata
// also files video games, toys and comics under P144 (Star Wars has more Lego games than
// films). A one-step subclass walk (P31/P279?) made a cold query take 11-14 s (18.12).
export const ADAPTATION_TYPES = Object.freeze([
  "Q11424", "Q24869", "Q202866", "Q506240", "Q24862", "Q229390", "Q93204", // films
  "Q5398426", "Q1259759", "Q581714", "Q526877", // series
  "Q7725634", "Q8261", "Q571", "Q47461344", "Q25379", "Q49084", // books and plays
]);

const QID = /^Q\d+$/;
const ENTITY = "http://www.wikidata.org/entity/";
const qidOf = (binding) => {
  const uri = String(binding?.value ?? "");
  return uri.startsWith(ENTITY) ? uri.slice(ENTITY.length) : null;
};
const wikidataUrl = (qid) => `https://www.wikidata.org/wiki/${qid}`;

export function adaptationsQuery(qid) {
  if (!QID.test(String(qid ?? ""))) return null;
  // Adaptations come from a grouped subquery: one row per work with its first release year.
  // No LIMIT: an unordered cut would let Wikidata decide which of Hamlet's hundreds of
  // versions come back, and drop the ones we hold; the catalogue filter comes after.
  return `SELECT ?p ?v ?vLabel ?year ?setting ?settingLabel WHERE {
  {
    wd:${qid} wdt:P144 ?v . BIND("based_on" AS ?p)
    OPTIONAL { ?v wdt:P840 ?setting . ?setting wdt:P625 [] . }
  } UNION {
    SELECT ?v (MIN(YEAR(?d)) AS ?year) ("adaptation" AS ?p) WHERE {
      VALUES ?type { ${ADAPTATION_TYPES.map((id) => `wd:${id}`).join(" ")} }
      ?v wdt:P144 wd:${qid} ; wdt:P31 ?type . OPTIONAL { ?v wdt:P577 ?d }
    } GROUP BY ?v
  }
  SERVICE wikibase:label { bd:serviceParam wikibase:language "en,mul". }
}`;
}

// The label service answers an item with no English label with its bare Q-id.
const usable = (label) => {
  const text = String(label ?? "").trim();
  return text && !QID.test(text) ? text : null;
};

// Bindings → { basedOn: [{ qid, title, url, settings: [{ qid, name }] }],
//              adaptations: [{ qid, title, year, url }] }, adaptations newest first.
export function parseAdaptations(bindings) {
  const basedOn = new Map();
  const adaptations = new Map();
  for (const binding of bindings ?? []) {
    const qid = qidOf(binding?.v);
    const title = usable(binding?.vLabel?.value);
    if (!qid || !title) continue;
    if (binding?.p?.value === "based_on") {
      const source = basedOn.get(qid) ?? { qid, title, url: wikidataUrl(qid), settings: [] };
      basedOn.set(qid, source);
      const settingQid = qidOf(binding?.setting);
      const name = usable(binding?.settingLabel?.value);
      if (settingQid && name && !source.settings.some((s) => s.qid === settingQid)) {
        source.settings.push({ qid: settingQid, name });
      }
    } else if (binding?.p?.value === "adaptation" && !adaptations.has(qid)) {
      const year = Number(binding?.year?.value);
      adaptations.set(qid, { qid, title, year: Number.isInteger(year) && year > 0 ? year : null, url: wikidataUrl(qid) });
    }
  }
  return {
    basedOn: [...basedOn.values()],
    adaptations: [...adaptations.values()].sort((a, b) => (b.year ?? -Infinity) - (a.year ?? -Infinity) || a.title.localeCompare(b.title)),
  };
}

// Puts our own pages on what we hold. `works` maps a Q-id to our work row; `places` maps
// a Q-id to our place row (only places on the map). Only settings we hold are kept: the
// book's "England, United Kingdom" is not something a reader walks to, and a setting with
// no page of ours would be a line with nowhere to go.
export function linkAdaptations(parsed, { works = new Map(), places = new Map(), workPath, placePath } = {}) {
  const ownWork = (item) => {
    const row = works.get(item.qid);
    const path = row && workPath ? workPath(row) : null;
    return path ? { ...item, url: path, internal: true } : { ...item, internal: false };
  };
  // Les Misérables (2012) is based on the novel and on the musical, both called "Les
  // Misérables": when one of a pair of same-titled sources is ours, the other adds nothing.
  const heldTitles = new Set((parsed?.basedOn ?? []).filter((source) => works.has(source.qid)).map((source) => source.title.toLowerCase()));
  const sources = (parsed?.basedOn ?? []).filter((source) => works.has(source.qid) || !heldTitles.has(source.title.toLowerCase()));
  const basedOn = sources.map((source) => {
    const settings = [];
    for (const setting of source.settings) {
      const row = places.get(setting.qid);
      const path = row && placePath ? placePath(row) : null;
      if (path) settings.push({ ...setting, name: row.name ?? setting.name, url: path });
    }
    return { ...ownWork(source), settings: settings.slice(0, MAX_SETTINGS) };
  });
  // Only the adaptations we hold: they are the ones with places on this map, and Wikidata
  // also files parodies and fan films under P144 (Harry Potter has a porn parody).
  const adaptations = (parsed?.adaptations ?? []).map(ownWork).filter((item) => item.internal).slice(0, MAX_ADAPTATIONS);
  return { basedOn, adaptations };
}

export async function fetchAdaptations(qid, { fetchImpl = fetch, endpoint, userAgent, timeoutMs = ADAPTATIONS_TIMEOUT_MS } = {}) {
  const query = adaptationsQuery(qid);
  if (!query) return null;
  const response = await fetchImpl(`${endpoint}?${new URLSearchParams({ query, format: "json" })}`, {
    headers: { "User-Agent": userAgent, Accept: "application/sparql-results+json" },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) throw new Error(`wikidata http ${response.status}`);
  return (await response.json())?.results?.bindings ?? [];
}
