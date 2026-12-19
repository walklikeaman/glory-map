// "How the story gets there" (G-5 step 2, Nikita 18.12: a film's card should say what the
// book tells about a place). For a book, its English Wikipedia plot summary is read and,
// for each place of ours where the story is set, the first sentence that names the place is
// quoted with a link back to the article revision.
//
// The words are Wikipedia's summary, not the novel's, and the page says so. A sentence is
// matched by the place's name as written, so nothing is inferred: no name in the plot, no
// quote. Fictional settings never reach here, because only verified places are passed in.

import { MAX_QUOTE_WORDS } from "./wikipedia-source.mjs";

export const QUOTES_TIMEOUT_MS = 4000;
export const MIN_NAME_LENGTH = 4;

// The sections that tell the story. "Setting" is kept: for some books it is the part that
// walks the reader through the real streets. Only a top-level (==) heading counts, so the
// "=== Plot ===" of a film under "Adaptations" is never read as the book's.
const PLOT_HEADING = /^(plot( summary| overview| synopsis)?|synopsis|summary|story|storyline|setting|narrative)$/i;
const TOP_LEVEL = 2;

// A heading line in an `explaintext` extract with `exsectionformat=wiki`.
const HEADING_LINE = /^(=+)\s*(.+?)\s*\1\s*$/;

// The text under the plot headings, subsections included, in article order.
export function plotText(extract) {
  const lines = String(extract ?? "").split("\n");
  const kept = [];
  let keepDepth = 0;
  for (const line of lines) {
    const heading = line.match(HEADING_LINE);
    if (heading) {
      const depth = heading[1].length;
      if (keepDepth && depth > keepDepth) continue;
      keepDepth = depth === TOP_LEVEL && PLOT_HEADING.test(heading[2]) ? depth : 0;
      continue;
    }
    if (keepDepth) kept.push(line);
  }
  return kept.join("\n").trim();
}

// Sentences, split on end punctuation followed by a space and a capital or a quote, except
// after a title or an initial: "St. Paul's", "Mr. Bloom" and "J. Alfred" stay whole.
const NO_SPLIT_AFTER = /(?:^|[\s(“"])(?:St|Mr|Mrs|Ms|Dr|Mt|Jr|Sr|Rev|Gen|Capt|Col|Lt|Sgt|Prof|No|[A-Z])\.$/;

export function sentences(text) {
  return String(text ?? "")
    .split(/\n+/)
    .flatMap((paragraph) => {
      const parts = paragraph.split(/(?<=[.!?]["”’)]?)\s+(?=["“‘(]?[A-Z])/);
      const joined = [];
      for (const part of parts) {
        if (joined.length && NO_SPLIT_AFTER.test(joined[joined.length - 1])) joined[joined.length - 1] += ` ${part}`;
        else joined.push(part);
      }
      return joined;
    })
    .map((sentence) => sentence.trim())
    .filter(Boolean);
}

// The ways a plot summary is likely to write a place we hold: the name itself, without a
// leading "The" or house number, and without what follows a comma or a bracket ("Mühlenstraße (Lübeck)",
// "National Maternity Hospital, Dublin").
export function nameVariants(name) {
  const full = String(name ?? "").trim();
  const variants = new Set();
  for (const base of [full, full.split(/\s*[,(]/)[0]]) {
    const trimmed = base.trim();
    if (!trimmed) continue;
    variants.add(trimmed);
    // "The Pentagon" → "Pentagon", "125 Saffron Hill" → "Saffron Hill".
    for (const bare of [trimmed.replace(/^the\s+/i, ""), trimmed.replace(/^\d+[a-z]?\s+/i, "")]) {
      if (bare !== trimmed) variants.add(bare);
    }
    // "National Library of Ireland" → "National Library", kept only while two words remain.
    const head = trimmed.replace(/\s+of\s+.+$/i, "");
    if (head !== trimmed && /\s/.test(head)) variants.add(head);
    // "Notre-Dame de Paris" → "Notre-Dame": the city a name carries is rarely repeated.
    const local = trimmed.replace(/\s+(?:de|du|des|in|at)\s+\p{Lu}.*$/u, "");
    if (local !== trimmed) variants.add(local);
  }
  return [...variants].filter((variant) => variant.length >= MIN_NAME_LENGTH);
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// Case is kept on purpose: "Heaven" the place and "heaven" the word, "Rohan" and "rohan".
function namePattern(variant) {
  return new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(variant)}(?![\\p{L}\\p{N}])`, "u");
}

// A long sentence is cut to the words around the name, with ellipses, so a quote never runs
// past the project's quote limit.
export function trimQuote(sentence, variant, maxWords = MAX_QUOTE_WORDS) {
  const words = sentence.split(/\s+/);
  if (words.length <= maxWords) return sentence;
  const at = namePattern(variant).exec(sentence)?.index ?? 0;
  const before = sentence.slice(0, at).split(/\s+/).filter(Boolean).length;
  const start = Math.max(0, Math.min(before - Math.floor(maxWords / 3), words.length - maxWords));
  const end = start + maxWords;
  return `${start > 0 ? "… " : ""}${words.slice(start, end).join(" ")}${end < words.length ? " …" : ""}`;
}

// Every spelling a place goes by: our name first, then Wikidata's labels and aliases and its
// English article title ("Patriarch's Ponds" for our "Patriarch Ponds"). Wikidata's names
// are taken only with two words or more: an alias like "The City" would otherwise quote any
// sentence that starts with "City".
function placeVariants(place) {
  const ours = nameVariants(place.name);
  const theirs = (place.names ?? []).flatMap(nameVariants).filter((variant) => /\s/.test(variant.replace(/^the\s+/i, "")));
  return [...new Set([...ours, ...theirs])];
}

// A sentence split inside a quotation ends on a dangling '"Me.'. Cut it back to before the
// unmatched quote mark, as long as the place's name is still in what is left.
export function balanceQuotes(quote, variant) {
  if (((quote.match(/"/g) ?? []).length % 2) === 0) return quote;
  const kept = quote.slice(0, quote.lastIndexOf('"')).replace(/[\s:;,—–-]+$/, "");
  return kept.includes(variant) ? `${kept} …` : quote;
}

// plot: the text plotText() returned. places: [{ key, name, names? }]. Returns Map key →
// quote; a place whose name is not in the plot is left out, and one sentence is quoted at
// most once.
export function quotesForPlaces(plot, places) {
  const lines = sentences(plot);
  const used = new Set();
  const quotes = new Map();
  for (const place of places ?? []) {
    for (const variant of placeVariants(place)) {
      const pattern = namePattern(variant);
      const index = lines.findIndex((line, i) => !used.has(i) && pattern.test(line));
      if (index < 0) continue;
      used.add(index);
      quotes.set(place.key, balanceQuotes(trimQuote(lines[index], variant), variant));
      break;
    }
  }
  return quotes;
}

// The query: plain text with `== Heading ==` lines, and the revision so the credit points at
// the exact text quoted.
export function extractUrl(title, lang = "en") {
  const params = new URLSearchParams({
    action: "query", prop: "extracts|revisions", rvprop: "ids", explaintext: "1",
    exsectionformat: "wiki", redirects: "1", format: "json", formatversion: "2", titles: title,
  });
  return `https://${lang}.wikipedia.org/w/api.php?${params}`;
}

// { title, revision, extract } or null when the article is missing.
export function parseExtract(json) {
  const page = json?.query?.pages?.[0];
  if (!page || page.missing || typeof page.extract !== "string") return null;
  return { title: page.title, revision: page.revisions?.[0]?.revid ?? null, extract: page.extract };
}

export function revisionUrl({ title, revision }, lang = "en") {
  const base = `https://${lang}.wikipedia.org/w/index.php?title=${encodeURIComponent(String(title).replace(/ /g, "_"))}`;
  return revision ? `${base}&oldid=${revision}` : base;
}

// The English article titles for a set of Q-ids, from Wikidata's sitelinks.
export function sitelinksQuery(qids) {
  const values = qids.map((qid) => `wd:${qid}`).join(" ");
  return `SELECT ?item ?title WHERE { VALUES ?item { ${values} } ?article schema:about ?item ; schema:isPartOf <https://en.wikipedia.org/> ; schema:name ?title . }`;
}

// Labels, aliases and the English article title of each place, in English or "mul" (where
// Wikidata has been moving its multilingual labels).
export function placeNamesQuery(qids) {
  const values = qids.map((qid) => `wd:${qid}`).join(" ");
  return `SELECT ?item ?name WHERE { VALUES ?item { ${values} } { ?item rdfs:label ?name } UNION { ?item skos:altLabel ?name } UNION { ?article schema:about ?item ; schema:isPartOf <https://en.wikipedia.org/> ; schema:name ?name } FILTER(LANG(?name) IN ("en", "mul")) }`;
}

// { qid: [names] }, a plain object so it can be cached as JSON.
export function parsePlaceNames(json) {
  const names = {};
  for (const row of json?.results?.bindings ?? []) {
    const qid = row.item?.value?.split("/").pop();
    const name = row.name?.value;
    if (!qid || !name) continue;
    (names[qid] ??= []).includes(name) || names[qid].push(name);
  }
  return names;
}

export function parseSitelinks(json) {
  const titles = new Map();
  for (const row of json?.results?.bindings ?? []) {
    const qid = row.item?.value?.split("/").pop();
    if (qid && row.title?.value) titles.set(qid, row.title.value);
  }
  return titles;
}

async function getJson(url, { userAgent, fetchImpl = fetch, accept = "application/json" }) {
  const response = await fetchImpl(url, {
    headers: { "user-agent": userAgent, accept },
    signal: AbortSignal.timeout(QUOTES_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

export async function fetchSitelinks(qids, { endpoint, userAgent, fetchImpl }) {
  if (qids.length === 0) return new Map();
  const url = `${endpoint}?format=json&query=${encodeURIComponent(sitelinksQuery(qids))}`;
  return parseSitelinks(await getJson(url, { userAgent, fetchImpl, accept: "application/sparql-results+json" }));
}

export async function fetchPlaceNames(qids, { endpoint, userAgent, fetchImpl }) {
  if (qids.length === 0) return {};
  const url = `${endpoint}?format=json&query=${encodeURIComponent(placeNamesQuery(qids))}`;
  return parsePlaceNames(await getJson(url, { userAgent, fetchImpl, accept: "application/sparql-results+json" }));
}

export async function fetchExtract(title, { userAgent, fetchImpl }) {
  return parseExtract(await getJson(extractUrl(title), { userAgent, fetchImpl }));
}
