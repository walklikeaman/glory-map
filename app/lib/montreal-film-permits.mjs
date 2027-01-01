// Montreal's filming permits (G-6: a second source for single-source places).
//
// "Permis et autorisations de tournage", Ville de Montréal, CC BY 4.0, read 29.12.2026.
// Two eras, same columns: 1997–2018 (104,969 permits) and 2019 onwards (12,501). Each
// permit names a production by its number; a second table ("Protocoles de tournages")
// gives that production's year and kind. Most permits are not where the camera stood:
// they park the trucks, block a lane, set up base camp. Only a permit whose reason says
// it is for shooting ("tournage", "plateau"), closes the street or occupies the pavement,
// or books a park, is kept.
//
// Titles are working titles typed by the production office: "REVENGE (The Best Revenge)",
// "Norbourg / L'Affaire", "CONFESSIONS OF A DANGEROUS MIND-VOIR 10021". Each part is tried,
// and the production year must sit just before the release year we hold.

import { finiteOrNull } from "./numbers.mjs";
import { dedupeByAddress, titleMatches } from "./film-permits.mjs";

const API = "https://donnees.montreal.ca/api/3/action/datastore_search";

export const MONTREAL_DATASET = Object.freeze({
  id: "montreal",
  label: "Montréal",
  resources: Object.freeze({
    permits: ["bd9167b4-4130-415e-a0b8-0efda6099e3f", "c49ba7fe-79bd-4dbe-9aa5-60c30eca9aae"],
    productions: ["4ada1468-2bcc-40b0-bf2c-94d343af2c22", "a7b589d2-67bd-4892-9f4e-bcdd91e898ac"],
  }),
  pageUrl: "https://donnees.montreal.ca/dataset/permis-et-autorisations-de-tournage",
  license: "CC BY 4.0",
  licenseUrl: "https://creativecommons.org/licenses/by/4.0/",
  attribution: "Permis et autorisations de tournage — Ville de Montréal (CC BY 4.0)",
});

export function pageUrl(resourceId, offset, limit = 10000) {
  return `${API}?resource_id=${resourceId}&limit=${limit}&offset=${offset}`;
}

// The kinds of production that can be one of our works. Commercials, photo shoots,
// music videos and student films are most of the file and none of them are.
// Each maps to the kinds of our works it may be: a feature is never a series, a series
// never a film; "télévision générale" covers both a TV film and a show.
const WORK_KINDS = new Map([
  ["long metrage", ["film"]], ["court metrage", ["film"]], ["telefilm", ["film"]], ["documentaire", ["film", "series"]],
  ["serie televisee", ["series"]], ["serie web", ["series"]], ["television generale", ["film", "series"]],
]);

const fold = (value) => String(value ?? "")
  .toLowerCase()
  .normalize("NFD").replace(/[̀-ͯ]/g, "")
  .replace(/\s+/g, " ")
  .trim();

const comparable = (value) => fold(value).replace(/[^a-z0-9]+/g, " ").trim();

export function isWorkKind(kind) {
  return WORK_KINDS.has(fold(kind));
}

// A permit for the shot itself, not for parking or a lane closure.
export function isShootingPermit(permit) {
  if (fold(permit?.ANNULATION) === "yes") return false;
  const reason = fold(permit?.RAISON_OCCUPATION);
  if (/stationnement|vignette|camp de base|immatricul|cantine|roulotte/.test(reason)) return false;
  // Closing a street or occupying the pavement is the set; obstructing a lane is trucks.
  if (/tournage|plateau|^barrer|^occuper/.test(reason)) return true;
  return Boolean(String(permit?.NOM_PARC ?? "").trim()) && !reason;
}

// The title without the office's cross-references: "-VOIR 10021", "(voir aussi # 10023)",
// "(suite de # 14284)", "(reshoot)".
export function cleanTitle(raw) {
  return String(raw ?? "")
    .replace(/\s*-\s*voir\s+\d+.*$/i, "")
    .replace(/\s*\((?:voir|suite de)[^)]*\)/gi, "")
    .replace(/\s*\(reshoots?\)/gi, "")
    .replace(/\s+/g, " ")
    .trim();
}

// Every title a production office may have meant: the whole text, each side of a slash,
// the part in brackets and the part before it, without a "VOIR 10021" cross-reference.
export function titleVariants(raw) {
  const text = cleanTitle(raw);
  const variants = new Set([text]);
  for (const part of text.split(/\s+\/\s+/)) variants.add(part.trim());
  const bracket = text.match(/^(.*?)\s*\(([^)]+)\)\s*$/);
  if (bracket) { variants.add(bracket[1].trim()); variants.add(bracket[2].trim()); }
  return [...variants].filter((value) => comparable(value).length >= 4);
}

// Our works by comparable title.
export function indexWorks(works) {
  const byTitle = new Map();
  for (const work of works ?? []) {
    const key = comparable(work?.title);
    if (key) byTitle.set(key, [...(byTitle.get(key) ?? []), work]);
  }
  return byTitle;
}

// A production shot in year P comes out in P..P+2, or the year before for a late permit.
function yearFits(productionYear, workYear) {
  const p = Number.parseInt(productionYear, 10);
  const w = Number.parseInt(workYear, 10);
  return Number.isFinite(p) && Number.isFinite(w) && w >= p - 1 && w <= p + 2;
}

// A series carries its first season's year: a later season shot here is accepted when
// the series began up to ten years before, never after. "Party of Five" shot in 2018 is
// the reboot, not the 1994 show.
function seriesFits(productionYear, workYear) {
  const p = Number.parseInt(productionYear, 10);
  const w = Number.parseInt(workYear, 10);
  return Number.isFinite(p) && Number.isFinite(w) && w <= p + 1 && w >= p - 10;
}

// The one work a production is, or null.
export function workForProduction(production, byTitle) {
  if (!isWorkKind(production?.NOM_TYPEPRODUCTION)) return null;
  const found = new Map();
  for (const variant of titleVariants(production?.TITRE_PRODUCTION)) {
    for (const work of byTitle.get(comparable(variant)) ?? []) {
      if (!titleMatches(variant, work.title)) continue;
      if (!WORK_KINDS.get(fold(production.NOM_TYPEPRODUCTION)).includes(work.kind)) continue;
      const fits = work.kind === "series"
        ? seriesFits(production.ANNEE_PROD, work.year)
        : yearFits(production.ANNEE_PROD, work.year);
      if (fits) found.set(work.id, work);
    }
  }
  return found.size === 1 ? [...found.values()][0] : null;
}

const STREET_TYPES = new Set(["rue", "avenue", "boulevard", "chemin", "place", "ruelle", "square", "parc", "promenade"]);

// "rue Jeanne-Mance" between Bernard and St-Viateur, or "Parc Mont-Royal".
export function montrealPlace(permit) {
  const park = String(permit?.NOM_PARC ?? "").replace(/\s+/g, " ").trim();
  if (park) return { name: park, detail: null };
  const where = String(permit?.EMPLACEMENT ?? "").replace(/\s+/g, " ").trim();
  if (!where || where.length > 60) return null;
  const type = fold(permit?.TYPE_EMPLACEMENT);
  const name = STREET_TYPES.has(type) && !fold(where).startsWith(type) ? `${type} ${where}` : where;
  const from = String(permit?.RUE_DE ?? "").trim();
  const to = String(permit?.RUE_A ?? "").trim();
  const detail = from && to ? `between ${from} and ${to}` : from || to ? `at ${from || to}` : null;
  return { name: name.charAt(0).toUpperCase() + name.slice(1), detail };
}

export function permitToSubmission(permit, work, recordId, title = permit?.TITRE_PRODUCTION) {
  const lat = finiteOrNull(permit?.LATITUDE);
  const lng = finiteOrNull(permit?.LONGITUDE);
  const place = montrealPlace(permit);
  if (!work?.id || !recordId || !place || lat === null || lng === null) return null;
  // Montreal is near 45.5 N, 73.6 W; anything else is a lost or swapped value.
  if (Math.abs(lat - 45.55) > 0.5 || Math.abs(lng + 73.65) > 0.7) return null;
  return {
    work_id: work.id,
    place_name: place.name,
    area_hint: [place.detail, permit?.NOM_ARROND, MONTREAL_DATASET.label].filter(Boolean).join(", "),
    source_kind: "permit_record",
    source_record_id: `${MONTREAL_DATASET.id}:${recordId}`,
    source_title: `${MONTREAL_DATASET.label} — ${cleanTitle(title)}`,
    source_url: MONTREAL_DATASET.pageUrl,
    source_license: MONTREAL_DATASET.license,
    source_license_url: MONTREAL_DATASET.licenseUrl,
    source_attribution: MONTREAL_DATASET.attribution,
    lat,
    lng,
    geocode_source: `opendata_${MONTREAL_DATASET.id}`,
    geocode_source_id: String(recordId),
    geocode_license: MONTREAL_DATASET.license,
    geocode_reason: "issuing_authority",
  };
}

// The permit's own number when it has one; the two eras number permits separately.
function recordIdOf(permit) {
  const number = String(permit?.NO_PERMISPUBLIC ?? "").trim() || String(permit?.NO_PERMISPARCEDIFICE ?? "").trim();
  return number ? `${permit?.NO_ID_PRO}-${number}` : null;
}

// All permits and productions → one queue row per work and place.
export function montrealSubmissions(permits, productions, works) {
  const byTitle = indexWorks(works);
  const workByProduction = new Map();
  for (const production of productions ?? []) {
    const work = workForProduction(production, byTitle);
    if (work) workByProduction.set(String(production.NO_ID_PRO), { work, title: production.TITRE_PRODUCTION });
  }
  const byWork = new Map();
  let shooting = 0;
  for (const permit of permits ?? []) {
    if (!isShootingPermit(permit)) continue;
    shooting += 1;
    const match = workByProduction.get(String(permit?.NO_ID_PRO));
    const submission = match ? permitToSubmission(permit, match.work, recordIdOf(permit), match.title) : null;
    if (submission) byWork.set(match.work.id, [...(byWork.get(match.work.id) ?? []), submission]);
  }
  const submissions = [...byWork.values()].flatMap((list) => dedupeByAddress(list, { withArea: true }));
  return { submissions, productionsMatched: workByProduction.size, shooting };
}
