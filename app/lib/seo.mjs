// What a search engine reads on a page: the "Where was X filmed?" title, the canonical
// address, the schema.org JSON-LD, and the season split of a series.
//
// Pure functions over the same payloads the pages already render, so a page and its
// structured data cannot disagree about what we hold. Nothing here invents a fact: a
// place goes into the JSON-LD only with the name the page prints, and a coordinate only
// when the row has one.

import { cityPath } from "./city-gazetteer.mjs";
import { placePath } from "./place-url.mjs";
import { SITE_URL } from "./site-url.mjs";
import { workPath } from "./work-url.mjs";

const SCHEMA = "https://schema.org";

// The question people type, per kind. A book is not filmed; its places are where it is set.
export function whereQuestion(work) {
  const title = String(work?.title ?? "").trim();
  if (!title) return null;
  return work?.kind === "book" ? `Where is ${title} set?` : `Where was ${title} filmed?`;
}

const NOUN = { film: "filming locations", series: "filming locations", book: "places from the book" };

// The <title>: the question first, then what we hold, then the brand.
export function workSeoTitle(work, { season = null } = {}) {
  const question = whereQuestion(work);
  if (!question) return "GloryMap";
  const year = work?.year ? ` (${work.year})` : "";
  if (season) return `${work.title}${year} season ${season} ${NOUN.series} · GloryMap`;
  return `${whereQuestion({ ...work, title: `${work.title}${year}` })} ${capitalise(NOUN[work.kind] ?? NOUN.film)} · GloryMap`;
}

function capitalise(text) {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function placeLabel(place) {
  const name = String(place?.name ?? "").trim();
  const where = [place?.city, place?.country].filter((part) => part && !/^\d+$/.test(String(part))).join(", ");
  return where ? `${name} (${where})` : name;
}

// One readable paragraph for the top of a work page, built only from rows the page lists.
// The confirmed places lead; unconfirmed ones are counted and named as unconfirmed.
export function workSummary({ work, places = [], candidates = [], candidatesTotal = candidates.length } = {}) {
  const title = String(work?.title ?? "").trim();
  if (!title) return null;
  const verb = work.kind === "book" ? "is set at" : "was filmed at";
  const confirmed = places.filter((place) => place?.name);
  const names = (rows) => rows.slice(0, 4).map(placeLabel).filter(Boolean);
  if (confirmed.length > 0) {
    const listed = names(confirmed);
    const more = confirmed.length > listed.length ? `, and ${confirmed.length - listed.length} more` : "";
    const waiting = candidatesTotal > 0
      ? ` A further ${candidatesTotal} place${candidatesTotal === 1 ? " is" : "s are"} reported by guides and not yet confirmed.`
      : "";
    return `${title} ${verb} ${listed.join(", ")}${more}. Each place below has the source that stated it.${waiting}`;
  }
  if (candidatesTotal > 0) {
    const listed = names(candidates.filter((row) => row?.name));
    const named = listed.length ? `, among them ${listed.join(", ")}` : "";
    return `Guides report ${candidatesTotal} place${candidatesTotal === 1 ? "" : "s"} for ${title}${named}. None is confirmed yet; each row says who reported it.`;
  }
  return `We hold no places for ${title} yet.`;
}

// ── Seasons ──────────────────────────────────────────────────────────────────────────
// The season a series place belongs to is stated only in the source's sentence ("in
// season 4", "seasons 5 and 6", "Season 3, episode 4"). It is read from there rather than
// stored, so the split costs no migration and improves as the nightly research names more
// seasons. A sentence that names none is simply not on any season page.

const WORDS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12 };
const NUMBER = `(\\d{1,2}|${Object.keys(WORDS).join("|")})(?![\\w])`;
const SEASONS = new RegExp(`\\bseasons?\\s+${NUMBER}((?:\\s*(?:,|and|&|to|-|–)\\s*${NUMBER})*)`, "gi");
const CODE = /\bS(\d{1,2})\s?E\d{1,3}\b/gi;
export const MAX_SEASON = 30;

function toNumber(token) {
  const value = WORDS[String(token).toLowerCase()] ?? Number(token);
  return Number.isInteger(value) && value >= 1 && value <= MAX_SEASON ? value : null;
}

export function seasonsIn(text) {
  const found = new Set();
  const source = String(text ?? "");
  for (const match of source.matchAll(SEASONS)) {
    const first = toNumber(match[1]);
    const rest = [...(match[2] ?? "").matchAll(new RegExp(NUMBER, "gi"))].map((m) => toNumber(m[1]));
    const ranged = /\b(to)\b|[-–]/.test(match[2] ?? "");
    const all = [first, ...rest].filter(Boolean);
    if (ranged && all.length === 2 && all[1] > all[0] && all[1] - all[0] <= 10) {
      for (let n = all[0]; n <= all[1]; n += 1) found.add(n);
    } else {
      all.forEach((n) => found.add(n));
    }
  }
  for (const match of source.matchAll(CODE)) {
    const n = toNumber(match[1]);
    if (n) found.add(n);
  }
  return [...found].sort((a, b) => a - b);
}

// Season → the rows that name it, confirmed places and candidates kept apart. Only for a
// series: a film's "season" is a word in a sentence, not a part of the work.
export function seasonGroups({ work, places = [], candidates = [] } = {}) {
  if (work?.kind !== "series") return [];
  const groups = new Map();
  const add = (row, key) => {
    for (const season of seasonsIn(row?.sentence)) {
      if (!groups.has(season)) groups.set(season, { season, places: [], candidates: [] });
      groups.get(season)[key].push(row);
    }
  };
  places.forEach((row) => add(row, "places"));
  candidates.forEach((row) => add(row, "candidates"));
  return [...groups.values()].sort((a, b) => a.season - b.season);
}

// Pages are made only when the split says something: two seasons or more, each a list.
export function seasonPages(payload) {
  const groups = seasonGroups(payload);
  return groups.length >= 2 ? groups : [];
}

export function seasonPath(work, season) {
  const base = workPath(work);
  return base && toNumber(season) ? `${base}/season/${toNumber(season)}` : null;
}

export function seasonFromParam(value) {
  return /^\d{1,2}$/.test(String(value ?? "")) ? toNumber(value) : null;
}

// ── JSON-LD ──────────────────────────────────────────────────────────────────────────

const TYPE = { film: "Movie", series: "TVSeries", book: "Book" };

function absolute(path) {
  return path ? `${SITE_URL}${path}` : undefined;
}

function geo(row) {
  const lat = Number(row?.lat);
  const lng = Number(row?.lng);
  if (row?.lat == null || row?.lng == null || !Number.isFinite(lat) || !Number.isFinite(lng)) return undefined;
  if (lat === 0 && lng === 0) return undefined;
  return { "@type": "GeoCoordinates", latitude: lat, longitude: lng };
}

// Drops undefined, empty arrays and empty strings so the output holds only what we know.
function clean(value) {
  if (Array.isArray(value)) {
    const items = value.map(clean).filter((item) => item !== undefined);
    return items.length ? items : undefined;
  }
  if (value && typeof value === "object") {
    const entries = Object.entries(value)
      .map(([key, item]) => [key, clean(item)])
      .filter(([, item]) => item !== undefined);
    return entries.length ? Object.fromEntries(entries) : undefined;
  }
  return value === "" || value === null ? undefined : value;
}

function placeNode(row, { linkable = false } = {}) {
  return {
    "@type": "Place",
    name: String(row?.name ?? "").trim() || undefined,
    geo: geo(row),
    url: linkable ? absolute(placePath(row)) : undefined,
  };
}

const MAX_LD_PLACES = 50;

// A film or series page. Confirmed places go in as where it was made (`locationCreated`);
// for a book, where it is set (`contentLocation`). Candidates stay out: the structured
// data states what the page stands behind, and the page does not stand behind them.
export function workJsonLd({ work, places = [], links = [] } = {}, { season = null } = {}) {
  const path = season ? seasonPath(work, season) : workPath(work);
  if (!path || !work?.title) return null;
  const nodes = places.filter((row) => row?.name).slice(0, MAX_LD_PLACES).map((row) => placeNode(row, { linkable: true }));
  const sameAs = links.map((link) => link?.url).filter((url) => /^https:\/\//.test(String(url ?? "")));
  const item = {
    "@type": TYPE[work.kind] ?? "CreativeWork",
    name: work.title,
    datePublished: work.year ? String(work.year) : undefined,
    image: work.poster || undefined,
    url: absolute(workPath(work)),
    sameAs,
    [work.kind === "book" ? "contentLocation" : "locationCreated"]: nodes,
  };
  const main = season
    ? { "@type": "TVSeason", seasonNumber: season, name: `${work.title} season ${season}`, partOfSeries: item, url: absolute(path) }
    : item;
  return clean({
    "@context": SCHEMA,
    "@graph": [main, breadcrumbs([
      ["GloryMap", "/"],
      ["Directory", "/directory"],
      [work.title, workPath(work)],
      ...(season ? [[`Season ${season}`, path]] : []),
    ])],
  });
}

export function placeJsonLd({ place, facts = [] } = {}) {
  const path = placePath(place);
  if (!path || !place?.name) return null;
  const works = facts
    .filter((fact) => fact?.subject_type === "work" && fact.subject_id && fact.subject_name)
    .map((fact) => ({
      "@type": TYPE[fact.subject_kind] ?? "CreativeWork",
      name: fact.subject_name,
      url: absolute(workPath({ id: fact.subject_id, title: fact.subject_name })),
    }));
  const unique = [...new Map(works.map((work) => [work.url, work])).values()];
  return clean({
    "@context": SCHEMA,
    "@graph": [
      { ...placeNode(place), url: absolute(path), subjectOf: unique },
      breadcrumbs([["GloryMap", "/"], ["Directory", "/directory"], [place.name, path]]),
    ],
  });
}

export function cityJsonLd({ city, works = [] } = {}) {
  const path = city ? cityPath(city) : null;
  if (!path) return null;
  return clean({
    "@context": SCHEMA,
    "@graph": [
      {
        "@type": "CollectionPage",
        name: `Films and series shot in ${city.name}`,
        url: absolute(path),
        about: { "@type": "City", name: city.name, geo: geo(city) },
        mainEntity: {
          "@type": "ItemList",
          itemListElement: works.map((work, index) => ({
            "@type": "ListItem",
            position: index + 1,
            name: work.title,
            url: absolute(workPath(work)),
          })),
        },
      },
      breadcrumbs([["GloryMap", "/"], ["Directory", "/directory"], [city.name, path]]),
    ],
  });
}

export function siteJsonLd() {
  return {
    "@context": SCHEMA,
    "@type": "WebSite",
    name: "GloryMap",
    url: `${SITE_URL}/`,
    description: "Where films, series and books were shot and set: every place with its source, on a map you can walk.",
  };
}

function breadcrumbs(steps) {
  return {
    "@type": "BreadcrumbList",
    itemListElement: steps
      .filter(([, path]) => path)
      .map(([name, path], index) => ({ "@type": "ListItem", position: index + 1, name, item: absolute(path) })),
  };
}

// A paged list's canonical: page 1 is the bare address, page n carries ?page=n.
export function pagedCanonical(base, servedPage) {
  const page = Math.floor(Number(servedPage));
  return page > 1 ? `${base}?page=${page}` : base;
}

// JSON for a <script type="application/ld+json">. `<` is escaped so a title holding
// "</script>" cannot close the tag early.
export function jsonLdScript(data) {
  return data ? JSON.stringify(data).replace(/</g, "\\u003c") : null;
}
