// A country's films and series, read from Wikidata, turned into `works` rows.
//
// Built for Israel (07.11.2026), where the catalogue held 12 works and the map one pin —
// in Jordan. Every source we harvested (MovieMaps, ReelStreets, movie-locations) is
// Anglo-American, so a country those sites never covered starts empty however many
// films were made there. Wikidata has them: the country's own productions (P495) and
// the English Wikipedia's "Films shot in <country>" category.
//
// This module is pure: it turns SPARQL bindings into rows and decides which rows the
// catalogue already holds. The network and the writes are in
// scripts/ingest-country-works.mjs.

import { normalizeWorkTitle } from "./content-graph.mjs";
import { pickWorkTitle, splitOfficialTitles, titleFromArticle } from "./work-title.mjs";

export { titleFromArticle };

// P31 values that make a work a series rather than a film. Checked live: Fauda, Shtisel
// and Srugim are Q5398426; Masada (1981) is a miniseries, Q1259759; a season of one is
// Q3464665, which we do not import (the series is the work).
const SERIES_TYPES = new Set(["Q5398426", "Q1259759", "Q526877", "Q117467246"]);
const FILM_TYPES = new Set(["Q11424", "Q24862", "Q506240", "Q93204", "Q226730", "Q202866", "Q24869"]);

const qid = (uri) => String(uri ?? "").split("/").pop();

// Rows of one SPARQL result, possibly several per item (one per P31, per id), folded
// into one candidate each.
export function candidatesFromBindings(bindings) {
  const byItem = new Map();
  for (const row of Array.isArray(bindings) ? bindings : []) {
    const id = qid(row.item?.value);
    if (!/^Q\d+$/.test(id)) continue;
    const entry = byItem.get(id) ?? {
      wikidata_id: id, types: new Set(), article: null, label: null, official_titles: [],
      imdb_id: null, tmdb_movie: null, tmdb_tv: null, year: null,
    };
    if (row.type?.value) entry.types.add(qid(row.type.value));
    entry.article ??= row.article?.value ?? null;
    entry.label ??= row.itemLabel?.value ?? null;
    for (const title of splitOfficialTitles(row.officialTitles?.value)) {
      if (!entry.official_titles.includes(title)) entry.official_titles.push(title);
    }
    entry.imdb_id ??= /^tt\d+$/.test(row.imdb?.value ?? "") ? row.imdb.value : null;
    entry.tmdb_movie ??= /^\d+$/.test(row.tmdbMovie?.value ?? "") ? row.tmdbMovie.value : null;
    entry.tmdb_tv ??= /^\d+$/.test(row.tmdbTv?.value ?? "") ? row.tmdbTv.value : null;
    const year = Number.parseInt(String(row.date?.value ?? "").slice(0, 4), 10);
    if (Number.isInteger(year) && year > 1880 && (entry.year === null || year < entry.year)) entry.year = year;
    byItem.set(id, entry);
  }
  return [...byItem.values()];
}

export function kindOf(candidate) {
  const types = [...(candidate?.types ?? [])];
  if (types.some((type) => SERIES_TYPES.has(type))) return "series";
  if (candidate?.tmdb_tv && !candidate?.tmdb_movie) return "series";
  if (types.some((type) => FILM_TYPES.has(type)) || candidate?.tmdb_movie) return "film";
  return null;
}

// A candidate becomes a row only when somebody outside Wikidata knows the work: a TMDB
// id (which is also where its poster comes from) or an IMDb id. The Israeli newsreel
// archive is 4,425 "short film" items with a P915 each and neither id — a reader cannot
// pick them, and they would bury the films a reader can.
export function workRowFrom(candidate) {
  const kind = kindOf(candidate);
  if (!kind) return null;
  const tmdb = kind === "series" ? candidate.tmdb_tv : candidate.tmdb_movie;
  if (!tmdb && !candidate.imdb_id) return null;
  // The article title is the readable English name, which the item label often is not;
  // a label the service filled with the bare Q-id is never a title (work-title.mjs).
  const title = pickWorkTitle({
    article: candidate.article, label: candidate.label, officialTitle: candidate.official_titles,
  });
  if (!title) return null;
  const title_norm = normalizeWorkTitle(title);
  return {
    wikidata_id: candidate.wikidata_id,
    kind,
    title,
    title_norm,
    year: candidate.year,
    imdb_id: candidate.imdb_id,
    tmdb_id: tmdb ?? null,
    source: "wikidata",
  };
}

// Drop what the catalogue already holds under ANY of its three unique ids — a clash on
// one of them would fail the whole insert batch — and duplicates inside the run.
export function newRows(rows, held = {}) {
  const seen = {
    wikidata_id: new Set(held.wikidata_id ?? []),
    imdb_id: new Set(held.imdb_id ?? []),
    tmdb_id: new Set(held.tmdb_id ?? []),
  };
  const out = [];
  for (const row of rows) {
    if (!row) continue;
    const clash = ["wikidata_id", "imdb_id", "tmdb_id"].some((key) => row[key] && seen[key].has(row[key]));
    if (clash) continue;
    for (const key of Object.keys(seen)) if (row[key]) seen[key].add(row[key]);
    out.push(row);
  }
  return out;
}

// The city pass (2026-11-19, Nikita: "take each country's top-100 cities and the films
// shot there"). Ten test cities (Rome, Milan, Naples, Turin, Palermo, Genoa, Bologna,
// Florence, Venice, Oslo) named 1,142 works between Wikidata P915 and the English
// Wikipedia's "Films shot in <city>" categories; the catalogue held 95 of them.
//
// The queue is what the paid web research reads after the free steps: every work a city
// names, the most widely known first (Wikipedia language editions, a cheap stand-in for
// popularity that new works without IMDb votes still have).
export function cityQueue(rows, citiesByWork, sitelinksByWork) {
  return rows
    .filter(Boolean)
    .map((row) => ({
      wikidata_id: row.wikidata_id,
      title: row.title,
      year: row.year ?? null,
      sitelinks: sitelinksByWork.get(row.wikidata_id) ?? 0,
      cities: [...(citiesByWork.get(row.wikidata_id) ?? [])].sort(),
    }))
    .sort((a, b) => b.sitelinks - a.sitelinks || a.title.localeCompare(b.title));
}

// Many small queues → one, taking each queue's best-known work before anybody's second.
// For the capitals pass (10.12): a $5 night spent on Jakarta's top twenty would leave
// Riyadh, Tallinn and Accra exactly as empty as before; one work each reaches seventy.
// A work two capitals both name is kept once, where it first comes up.
export function roundRobinQueue(queues) {
  const lists = (Array.isArray(queues) ? queues : []).map((queue) => (Array.isArray(queue) ? queue : []));
  const seen = new Set();
  const out = [];
  const longest = Math.max(0, ...lists.map((list) => list.length));
  for (let rank = 0; rank < longest; rank += 1) {
    for (const list of lists) {
      const work = list[rank];
      if (!work?.wikidata_id || seen.has(work.wikidata_id)) continue;
      seen.add(work.wikidata_id);
      out.push(work);
    }
  }
  return out;
}

// The pass beyond cities (2026-12-16, Nikita: "maybe films were shot in very small towns
// or on small territories — Game of Thrones on coasts and islands"). The city pass asks
// only a country's top-100 cities, so New Zealand gave 24 works while Wikidata names 250
// filmed somewhere in it (coasts, islands, castles, national parks, villages).
//
// The English Wikipedia names a country's category with or without "the" (the United
// Kingdom, the Philippines; Iceland, New Zealand); both spellings are asked, a missing
// category simply comes back empty.
export function countryCategories(countryName) {
  const name = String(countryName ?? "").trim().replace(/^the\s+/i, "");
  if (!name || /^Q\d+$/.test(name)) return [];
  return [name, `the ${name}`].flatMap((spelling) => [
    `Films shot in ${spelling}`,
    `Television shows filmed in ${spelling}`,
  ]);
}

// Only the works the city queue does not already hold: research is per work and finds
// all of a work's places at once, so a work in both queues would be paid for once anyway
// (the ledger), but the queue should measure the gap, not repeat the city pass.
export function beyondCitiesQueue(queue, cityQids = []) {
  const held = new Set(cityQids);
  return (Array.isArray(queue) ? queue : [])
    .filter((item) => item?.wikidata_id && !held.has(item.wikidata_id))
    .map(({ cities, ...item }) => ({ ...item, places: cities ?? [] }));
}
