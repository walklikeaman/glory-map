// "About this place": a few facts about the place itself, each with its source (G-4).
//
// A place page said what was filmed at an address and nothing about the address. Tower
// Bridge is a Grade I listed bascule bridge by Horace Jones, opened in 1894, and Wikidata
// already says so with a statement a reader can open. We hold the Q-id for ~3,000 places,
// so the facts are read live from Wikidata (no table, no copy to go stale) and every line
// links to the statement it came from.
//
// The same read lists what else Wikidata says was filmed here (works whose P915, filming
// location, is this place) that our own graph does not hold yet.

export const ABOUT_TIMEOUT_MS = 2000;
export const MAX_TYPES = 2;
// Brooklyn Bridge carries six heritage listings; three say it, six fill a screen.
export const MAX_VALUES = 3;
export const MAX_ALSO_FILMED = 8;

// Printed in this order. `date` properties print a year; the rest print labels.
export const ABOUT_PROPS = Object.freeze([
  { id: "P31", label: "What it is" },
  { id: "P84", label: "Architect" },
  { id: "P149", label: "Style" },
  { id: "P571", label: "Built", date: true },
  { id: "P1619", label: "Opened", date: true },
  { id: "P1435", label: "Heritage status" },
]);

const QID = /^Q\d+$/;
const WIKIDATA_ENTITY = "http://www.wikidata.org/entity/";

// Works come from a grouped subquery: one row per work with its first release date, at
// most MAX_WORKS_ASKED of them, so a landmark with hundreds of films stays a small answer.
export const MAX_WORKS_ASKED = 60;

export function aboutQuery(qid) {
  if (!QID.test(String(qid ?? ""))) return null;
  // Dates are read with their precision: Wikidata stores "19th century" as a full
  // timestamp, and printing its year would state a fact Wikidata never made.
  const branches = ABOUT_PROPS.map(({ id, date }) => date
    ? `{ ?item p:${id}/psv:${id} [ wikibase:timeValue ?date ; wikibase:timePrecision ?prec ] . BIND("${id}" AS ?p) }`
    : `{ ?item wdt:${id} ?v . BIND("${id}" AS ?p) }`);
  branches.push(`{ SELECT ?v (MIN(?d) AS ?date) ("P915" AS ?p) WHERE { ?v wdt:P915 wd:${qid} . OPTIONAL { ?v wdt:P577 ?d } } GROUP BY ?v ORDER BY DESC(?date) LIMIT ${MAX_WORKS_ASKED} }`);
  return `SELECT ?p ?v ?vLabel ?date ?prec WHERE {
  VALUES ?item { wd:${qid} }
  ${branches.join("\n  UNION ")}
  SERVICE wikibase:label { bd:serviceParam wikibase:language "en,mul". }
}`;
}

// "1894-06-30T00:00:00Z" → "1894"; "-0070-01-01T…" → "70 BC". With a Wikidata time
// precision, a decade (8) prints "1880s" and a century (7) "19th century"; anything coarser
// is no date. Anything unreadable is no year.
export function wikidataYear(value, precision) {
  const match = /^(-?)0*(\d{1,4})-/.exec(String(value ?? ""));
  if (!match || match[2] === "0") return null;
  const bc = match[1] ? " BC" : "";
  const year = Number(match[2]);
  const prec = precision == null || precision === "" ? 9 : Number(precision);
  if (prec >= 9) return `${year}${bc}`;
  if (prec === 8) return `${Math.floor(year / 10) * 10}s${bc}`;
  if (prec === 7) {
    // Read the way the Wikidata UI reads it: 1801 and 1900 are both the 19th century.
    const century = bc ? Math.ceil(year / 100) : Math.floor((year - 1) / 100) + 1;
    return `${ordinal(century)} century${bc}`;
  }
  return null;
}

function ordinal(n) {
  const teen = n % 100 >= 11 && n % 100 <= 13;
  const suffix = teen ? "th" : ({ 1: "st", 2: "nd", 3: "rd" }[n % 10] ?? "th");
  return `${n}${suffix}`;
}

// The label service answers an item with no English label with its bare Q-id. That is not
// a fact a reader can use, so it is dropped rather than printed.
function usableLabel(binding) {
  const label = String(binding?.vLabel?.value ?? "").trim();
  return label && !QID.test(label) ? label : null;
}

const titleKey = (title) => String(title ?? "").trim().toLowerCase();

// SPARQL bindings → { facts: [{ label, value, source }], alsoFilmed: [{ qid, title, year, url }] }.
// Every work, newest first; `pickAlsoFilmed` decides which of them a page shows.
export function parseAbout(bindings, { qid } = {}) {
  if (!QID.test(String(qid ?? ""))) return { facts: [], alsoFilmed: [] };
  const values = new Map(ABOUT_PROPS.map(({ id }) => [id, []]));
  const works = new Map();
  for (const binding of bindings ?? []) {
    const prop = binding?.p?.value;
    if (prop === "P915") {
      const url = binding?.v?.value;
      const title = usableLabel(binding);
      if (!url?.startsWith(WIKIDATA_ENTITY) || !title) continue;
      // The query already groups by work; a repeat is ignored rather than trusted.
      if (works.has(url)) continue;
      const workQid = url.slice(WIKIDATA_ENTITY.length);
      works.set(url, { qid: workQid, title, year: wikidataYear(binding?.date?.value), url: `https://www.wikidata.org/wiki/${workQid}` });
      continue;
    }
    const spec = ABOUT_PROPS.find(({ id }) => id === prop);
    if (!spec) continue;
    const value = spec.date ? wikidataYear(binding?.date?.value, binding?.prec?.value) : usableLabel(binding);
    const list = values.get(prop);
    if (value && !list.includes(value)) list.push(value);
  }

  const facts = [];
  for (const spec of ABOUT_PROPS) {
    let list = values.get(spec.id);
    if (list.length === 0) continue;
    // Two dates for one property are two claims: an exact year beats a decade or century,
    // then the earliest wins, which is the one a plaque prints.
    if (spec.date) {
      const exact = list.filter((year) => /^\d+( BC)?$/.test(year));
      list = [(exact.length ? exact : list).slice().sort((a, b) => yearNumber(a) - yearNumber(b))[0]];
    }
    list = list.slice(0, spec.id === "P31" ? MAX_TYPES : MAX_VALUES);
    facts.push({ label: spec.label, value: list.join(", "), source: `https://www.wikidata.org/wiki/${qid}#${spec.id}` });
  }

  const alsoFilmed = [...works.values()]
    .sort((a, b) => yearNumber(b.year) - yearNumber(a.year) || a.title.localeCompare(b.title));

  return { facts, alsoFilmed };
}

// The works a page offers under "Also filmed here": not the ones the page already lists
// (matched by our work id through the catalogue, else by title), at most MAX_ALSO_FILMED.
// A work our catalogue holds links to its own page; the rest link to Wikidata.
// `catalog` maps a work's Q-id to our { id, title, year } row.
export function pickAlsoFilmed(alsoFilmed, { listedIds = [], listedTitles = [], catalog = new Map(), workPath } = {}) {
  const ids = new Set(listedIds);
  const titles = new Set(listedTitles.map(titleKey));
  const out = [];
  for (const work of alsoFilmed ?? []) {
    const ours = catalog.get(work.qid);
    if (ours && ids.has(ours.id)) continue;
    if (titles.has(titleKey(work.title))) continue;
    const path = ours && workPath ? workPath(ours) : null;
    out.push(path ? { ...work, url: path, internal: true } : { ...work, internal: false });
    if (out.length === MAX_ALSO_FILMED) break;
  }
  return out;
}

// For sorting: "70 BC" → -70, "1880s" → 1880, "19th century" → 1800, no year → -Infinity.
function yearNumber(year) {
  const text = String(year ?? "");
  const digits = Number(/\d+/.exec(text)?.[0]);
  if (!Number.isFinite(digits)) return -Infinity;
  const value = text.includes("century") ? (digits - 1) * 100 : digits;
  return text.endsWith("BC") ? -value : value;
}

// One read, bounded: a slow Wikidata must not hold up the page, so a timeout or any
// failure throws and the caller shows the page without the section.
export async function fetchAbout(qid, { fetchImpl = fetch, endpoint, userAgent, timeoutMs = ABOUT_TIMEOUT_MS } = {}) {
  const query = aboutQuery(qid);
  if (!query) return null;
  const url = `${endpoint}?${new URLSearchParams({ query, format: "json" })}`;
  const response = await fetchImpl(url, {
    headers: { "User-Agent": userAgent, Accept: "application/sparql-results+json" },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) throw new Error(`wikidata http ${response.status}`);
  return (await response.json())?.results?.bindings ?? [];
}
