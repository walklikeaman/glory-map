// The title a work row gets from Wikidata (G-5 follow-up, 24.12).
//
// Wikidata's label service answers with the bare Q-id when an item has no label in the
// languages asked for. Asked for "en,mul", a Spanish film with only a French label came
// back as "Q21028900", and 297 works carried such a title by 24.12, a few more every
// night from the city pass. The label is now asked in many languages, the official title
// (P1476) is read too, and a bare Q-id is never taken as a title.

import { normalizeWorkTitle } from "./content-graph.mjs";

// English first, then Wikidata's language-agnostic label, then the languages most film
// titles are written in. A title we can't fold to a-z0-9 (Hebrew, Cyrillic, CJK) is
// skipped below, as before, because search could never find it.
export const WORK_LABEL_LANGUAGES =
  "en,mul,en-gb,en-us,fr,es,de,it,pt,nl,sv,da,nb,fi,is,pl,cs,sk,hu,ro,hr,sl,tr,id,ms,vi,tl";

export function isBareQid(value) {
  return /^Q[1-9][0-9]*$/.test(String(value ?? "").trim());
}

// "Homeland (TV series)" → "Homeland".
export function titleFromArticle(article) {
  return String(article ?? "").replace(/\s*\([^)]*\)\s*$/, "").trim();
}

// The first usable title of: the English Wikipedia article, the label, the official
// titles (an item can hold several, e.g. Cyrillic and Latin). Usable means not a bare
// Q-id and not empty once folded for search.
export function pickWorkTitle({ article = null, label = null, officialTitle = null } = {}) {
  const official = Array.isArray(officialTitle) ? officialTitle : [officialTitle];
  for (const raw of [titleFromArticle(article), label, ...official]) {
    const title = String(raw ?? "").replace(/\s+/g, " ").trim();
    if (!title || isBareQid(title)) continue;
    if (normalizeWorkTitle(title)) return title;
  }
  return null;
}

// One query for the titles of up to ~200 items: the English article, the label in
// WORK_LABEL_LANGUAGES and the official title. Used to repair rows written before the
// fix (scripts/fix-bare-qid-titles.mjs).
export function titlesQuery(qids) {
  const values = qids.filter(isBareQid).map((id) => `wd:${id}`).join(" ");
  return `SELECT ?item ?itemLabel ?article ?officialTitles WHERE {
  VALUES ?item { ${values} }
  OPTIONAL { ?a schema:about ?item; schema:isPartOf <https://en.wikipedia.org/>; schema:name ?article }
  ${officialTitlesClause(values)}
  SERVICE wikibase:label { bd:serviceParam wikibase:language "${WORK_LABEL_LANGUAGES}". }
}`;
}

// Every official title (P1476) of each item folded into ONE value, so an item with three
// of them doesn't triple every other row of the query it joins (P31 × ids × dates).
export const OFFICIAL_TITLE_SEPARATOR = "\u241E";
export function officialTitlesClause(values) {
  return `OPTIONAL { { SELECT ?item (GROUP_CONCAT(DISTINCT STR(?ot); separator="${OFFICIAL_TITLE_SEPARATOR}") AS ?officialTitles) WHERE {
    VALUES ?item { ${values} } ?item wdt:P1476 ?ot } GROUP BY ?item } }`;
}

export function splitOfficialTitles(value) {
  return String(value ?? "").split(OFFICIAL_TITLE_SEPARATOR).map((title) => title.trim()).filter(Boolean);
}

// Bindings → Map(qid → title). An item with no usable title is left out.
export function titlesFromBindings(bindings) {
  const byItem = new Map();
  for (const row of Array.isArray(bindings) ? bindings : []) {
    const id = String(row.item?.value ?? "").split("/").pop();
    if (!isBareQid(id)) continue;
    const entry = byItem.get(id) ?? { article: null, label: null, officialTitle: [] };
    entry.article ??= row.article?.value ?? null;
    entry.label ??= row.itemLabel?.value ?? null;
    for (const title of splitOfficialTitles(row.officialTitles?.value)) {
      if (!entry.officialTitle.includes(title)) entry.officialTitle.push(title);
    }
    byItem.set(id, entry);
  }
  const titles = new Map();
  for (const [id, entry] of byItem) {
    const title = pickWorkTitle(entry);
    if (title) titles.set(id, title);
  }
  return titles;
}
