// Books whose story is set at a place you can walk to (G-5), read from Wikidata.
//
// The map had 10 book links in December, against ~10,000 film and series ones. Wikidata
// already records where a book is set (P840, narrative location), but most of those
// settings are a country, a city, a sea or a fictional castle, and none of those is a
// stop on a walk. Measured 18.12 on books with 15+ Wikipedia editions: 339 book-place
// pairs, of which 80 places are something you can stand in front of (Grafton Street and
// Davy Byrne's pub for Ulysses, Patriarch Ponds for The Master and Margarita, the Château
// d'If for Monte Cristo, the Anne Frank House).
//
// So two questions, each small enough for the public endpoint:
//   1. every (book, place) pair where the place has a coordinate and no population or
//      sub-divisions (a population is what settlements, regions and countries have);
//   2. which of those places are a structure, a street, a square, a park, a garden or a
//      cemetery (P31/P279*), still stand (no P576) and are in a country (P17), asked about
//      only the places from step 1. The last two drop Nelson's Pillar (blown up 1966), the
//      Second Temple and "Heaven", which Wikidata gives a coordinate.
// A book becomes a `works` row (kind 'book'); its places are made by the resolver, which
// already reads P840 for books and files them as story settings, never "filmed here".
//
// Pure: the network and the writes are in scripts/ingest-book-works.mjs.

import { normalizeWorkTitle } from "./content-graph.mjs";

// What Wikidata calls a book. Literary work and its common direct types; a P279* walk
// over every book times out.
export const BOOK_TYPES = Object.freeze([
  "Q7725634", // literary work
  "Q8261", // novel
  "Q571", // book
  "Q47461344", // written work
  "Q49084", // short story
  "Q1667921", // novel series
  "Q277759", // book series
  "Q25379", // play
]);

// A place a reader can walk to. Architectural structure covers buildings, bridges,
// castles, churches, stations and monuments.
export const WALKABLE_KINDS = Object.freeze([
  "Q811979", // architectural structure
  "Q83620", // thoroughfare (streets, avenues)
  "Q174782", // square
  "Q22698", // park
  "Q39614", // cemetery
  "Q1107656", // garden
]);

export const MIN_SITELINKS = 15;
export const PLACES_PER_QUERY = 300;

const QID = /^Q\d+$/;
const qid = (uri) => String(uri ?? "").split("/").pop();

export function bookPairsQuery({ minSitelinks = MIN_SITELINKS } = {}) {
  const links = Math.max(1, Math.floor(Number(minSitelinks) || MIN_SITELINKS));
  return `SELECT ?book ?bookLabel ?article ?place ?placeLabel ?links ?year WHERE {
  VALUES ?type { ${BOOK_TYPES.map((id) => `wd:${id}`).join(" ")} }
  ?book wdt:P31 ?type ; wdt:P840 ?place ; wikibase:sitelinks ?links . FILTER(?links >= ${links})
  ?place wdt:P625 [] .
  FILTER NOT EXISTS { ?place wdt:P1082 [] }
  FILTER NOT EXISTS { ?place wdt:P150 [] }
  OPTIONAL { ?article schema:about ?book ; schema:isPartOf <https://en.wikipedia.org/> }
  OPTIONAL { ?book wdt:P577 ?date . BIND(YEAR(?date) AS ?year) }
  SERVICE wikibase:label { bd:serviceParam wikibase:language "en,mul". }
}`;
}

export function walkablePlacesQuery(placeQids) {
  const ids = (placeQids ?? []).filter((id) => QID.test(String(id)));
  if (ids.length === 0) return null;
  return `SELECT DISTINCT ?place WHERE {
  VALUES ?place { ${ids.map((id) => `wd:${id}`).join(" ")} }
  VALUES ?kind { ${WALKABLE_KINDS.map((id) => `wd:${id}`).join(" ")} }
  ?place wdt:P31/wdt:P279* ?kind ; wdt:P17 [] .
  FILTER NOT EXISTS { ?place wdt:P31 wd:Q15796005 }
  FILTER NOT EXISTS { ?place wdt:P576 [] }
}`;
}

// "Ulysses (novel)" → "Ulysses": the English article title is the readable name; the
// label is the fallback.
function titleOf(binding) {
  const article = String(binding?.article?.value ?? "");
  const fromArticle = article ? decodeURIComponent(article.split("/wiki/").pop() ?? "").replace(/_/g, " ").replace(/\s*\([^)]*\)\s*$/, "").trim() : "";
  const label = String(binding?.bookLabel?.value ?? "").trim();
  const title = fromArticle || label;
  return title && !QID.test(title) ? title : null;
}

// Pairs → one candidate per book, keeping only its walkable places, most widely read
// (Wikipedia editions) first. A book with no walkable place is not a candidate.
export function bookCandidates(pairs, walkable) {
  const keep = new Set(walkable ?? []);
  const books = new Map();
  for (const binding of pairs ?? []) {
    const bookId = qid(binding?.book?.value);
    const placeId = qid(binding?.place?.value);
    if (!QID.test(bookId) || !keep.has(placeId)) continue;
    const title = titleOf(binding);
    if (!title) continue;
    let book = books.get(bookId);
    if (!book) {
      book = { wikidata_id: bookId, title, year: null, sitelinks: Number(binding?.links?.value) || 0, places: [] };
      books.set(bookId, book);
    }
    const year = Number(binding?.year?.value);
    // A book has one publication year per edition in some items; the first is the book's.
    if (Number.isInteger(year) && (book.year == null || year < book.year)) book.year = year;
    if (!book.places.some((place) => place.wikidata_id === placeId)) {
      const label = String(binding?.placeLabel?.value ?? "").trim();
      book.places.push({ wikidata_id: placeId, name: QID.test(label) ? null : label || null });
    }
  }
  return [...books.values()].sort((a, b) => b.sitelinks - a.sitelinks || a.title.localeCompare(b.title));
}

export function bookRowFrom(candidate) {
  const title = String(candidate?.title ?? "").trim();
  const title_norm = normalizeWorkTitle(title);
  if (!QID.test(String(candidate?.wikidata_id ?? "")) || !title_norm) return null;
  return {
    wikidata_id: candidate.wikidata_id,
    kind: "book",
    title,
    title_norm,
    year: Number.isInteger(candidate.year) && candidate.year > 0 ? candidate.year : null,
    source: "wikidata",
  };
}
