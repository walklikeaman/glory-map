// A work's genres from Wikidata (P136), as the plain names the voice guide's tones read.
//
// Why this exists: genres were the one TMDB call that is pure metadata, and Wikidata
// holds them under CC0 for ~89% of our works (sample of 400, 18.12.2026). Facts carry no
// licence question, so this is the first TMDB use that can move off it before the
// commercial terms are settled (docs/tmdb-licence-audit.md). The route picks the source
// with GENRES_SOURCE=wikidata; TMDB stays the default until that flag is flipped.

import { WIKIDATA_SPARQL } from "./user-agent.mjs";

// Same id properties the artwork chain reads: film P4947, series P4983.
const TMDB_PROPERTY_BY_KIND = Object.freeze({ film: "P4947", series: "P4983" });

export function wikidataGenresQuery(kind, tmdbId) {
  const property = TMDB_PROPERTY_BY_KIND[kind];
  if (!property || !/^[1-9]\d*$/.test(String(tmdbId ?? ""))) return null;
  return `SELECT DISTINCT ?label WHERE {
  ?work wdt:${property} "${tmdbId}"; wdt:P136 ?genre.
  ?genre rdfs:label ?label. FILTER(LANG(?label) = "en")
} LIMIT 20`;
}

export function wikidataGenresUrl(kind, tmdbId) {
  const query = wikidataGenresQuery(kind, tmdbId);
  if (!query) return null;
  const url = new URL(WIKIDATA_SPARQL);
  url.searchParams.set("format", "json");
  url.searchParams.set("query", query);
  return url.toString();
}

// Wikidata names genres as classes ("crime film", "science fiction television series",
// "romantic comedy"); the tones key on TMDB's short words ("crime", "science fiction",
// "romance"). Strip the medium, then add the short word for the few adjectives.
const MEDIUM_SUFFIX = /\s+(film|movie|television series|television program(me)?|tv series|series|fiction)$/;
const ADJECTIVES = Object.freeze({
  romantic: "romance",
  animated: "animation",
  "children's": "kids",
  comic: "comedy",
});
const KEYWORDS = Object.freeze([
  "crime", "mystery", "film noir", "thriller", "horror", "fantasy", "science fiction",
  "adventure", "war", "western", "romance", "comedy", "animation", "family", "kids",
]);

export function genreNamesFromLabels(labels) {
  const names = new Set();
  for (const raw of Array.isArray(labels) ? labels : []) {
    const label = String(raw ?? "").trim().toLowerCase();
    if (!label) continue;
    const base = label.replace(MEDIUM_SUFFIX, "").trim();
    // "science fiction" itself ends in "fiction"; keep it whole.
    names.add(label === "science fiction" ? label : base || label);
    for (const word of base.split(/[\s-]+/)) {
      if (ADJECTIVES[word]) names.add(ADJECTIVES[word]);
    }
    for (const keyword of KEYWORDS) {
      if (new RegExp(`(^|[\\s-])${keyword}($|[\\s-])`).test(base)) names.add(keyword);
    }
  }
  return [...names];
}

export function genreLabelsFromSparql(payload) {
  const rows = payload?.results?.bindings;
  if (!Array.isArray(rows)) return [];
  return rows.map((row) => row?.label?.value).filter((value) => typeof value === "string");
}
