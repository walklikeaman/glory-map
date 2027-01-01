// San Francisco's own list of where films were shot (G-6: a second source for
// single-source places).
//
// "Film Locations in San Francisco", published by the San Francisco Film Commission on
// DataSF under the PDDL (public domain), read 28.12.2026: 2,214 rows, 350 productions,
// 2,128 with a coordinate, from 1924 to now. It comes from the commission's permits, so
// it lands as `permit_record` beside Paris, and like Paris it stays `pending`: a permit
// says a crew was allowed to shoot, not that the shot made the cut.
//
// Unlike Paris it is small enough to read whole, so the script downloads it once and
// matches every row against our works instead of asking about each work.

import { finiteOrNull } from "./numbers.mjs";
import { dedupeByAddress, titleMatches } from "./film-permits.mjs";

export const SF_DATASET = Object.freeze({
  id: "san_francisco",
  label: "San Francisco",
  // The portal moved from data.sfgov.org to data.sf.gov; the old host only redirects.
  rowsUrl: "https://data.sf.gov/resource/yitu-d5am.json?$select=:*,*&$limit=50000",
  pageUrl: "https://data.sf.gov/d/yitu-d5am",
  license: "PDDL 1.0",
  licenseUrl: "https://opendatacommons.org/licenses/pddl/1-0/",
  attribution: "Film Locations in San Francisco — San Francisco Film Commission, DataSF (PDDL)",
});

// "Fairmont Hotel (950 Mason Street, Nob Hill)" is a place called "Fairmont Hotel" at an
// address. The pin is named after the thing you walk to; the address helps find it.
export function sfPlaceName(locations) {
  const text = String(locations ?? "").replace(/\s+/g, " ").trim();
  const open = text.indexOf("(");
  if (open <= 0) return { name: text, detail: null };
  const name = text.slice(0, open).trim().replace(/[,;:-]+$/, "").trim();
  const detail = text.slice(open + 1).replace(/\)\s*$/, "").trim() || null;
  return name ? { name, detail } : { name: text, detail: null };
}

const comparable = (value) => String(value ?? "")
  .toLowerCase()
  .normalize("NFD").replace(/[̀-ͯ]/g, "")
  .replace(/[^a-z0-9]+/g, " ")
  .trim();

// Our works by comparable title, built once for the whole file.
export function indexWorks(works) {
  const byTitle = new Map();
  for (const work of works ?? []) {
    const key = comparable(work?.title);
    if (!key) continue;
    byTitle.set(key, [...(byTitle.get(key) ?? []), work]);
  }
  return byTitle;
}

function yearsFit(recordYear, workYear) {
  const a = Number.parseInt(recordYear, 10);
  const b = Number.parseInt(workYear, 10);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  // A release year and our year can sit either side of a New Year premiere.
  return Math.abs(a - b) <= 1;
}

// The one work a row is about, or null.
//
// The record may add a season ("Chance Season 2", "Looking Season 2 ep 205"), so a
// shorter leading run of its words may name the work, but only when every word after it
// is a season or episode marker and the work is a series: "Love & Taxes" is not the
// film Love, and "Goliath- Season 4" is not a 2022 film called Goliath. The year then
// decides between a film and its remake (one year either side), and a row without a
// year is refused: "Goodbye, Mr.Chips" could be 1939 or 1969.
const EPISODE_MARKER = /^(season|series|part|pt|ep|episode|episodes|vol|volume|s\d+|e\d+|\d+)$/;

export function workForRow(row, byTitle) {
  if (!Number.isFinite(Number.parseInt(row?.release_year, 10))) return null;
  const words = comparable(row?.title).split(" ").filter(Boolean);
  for (let length = words.length; length > 0; length -= 1) {
    const rest = words.slice(length);
    if (!rest.every((word) => EPISODE_MARKER.test(word))) continue;
    const key = words.slice(0, length).join(" ");
    const candidates = (byTitle.get(key) ?? [])
      .filter((work) => titleMatches(row.title, work.title) || comparable(work.title) === key)
      .filter((work) => !rest.length || work.kind === "series");
    if (!candidates.length) continue;
    // A series' year is its first season's, so a later season's row is years after it.
    const dated = candidates.filter((work) => (work.kind === "series" && rest.length
      ? Number.parseInt(row.release_year, 10) >= Number.parseInt(work.year, 10) - 1
      : yearsFit(row.release_year, work.year) === true));
    return dated.length === 1 ? dated[0] : null; // none or two: refuse rather than guess
  }
  return null;
}

// One queue row per record, or null when the record cannot support one.
export function sfRowToSubmission(row, work) {
  const point = row?.point?.coordinates;
  const lng = finiteOrNull(Array.isArray(point) ? point[0] : row?.longitude);
  const lat = finiteOrNull(Array.isArray(point) ? point[1] : row?.latitude);
  const recordId = String(row?.[":id"] ?? "").trim();
  const { name, detail } = sfPlaceName(row?.locations);
  if (!work?.id || !recordId || !name || lat === null || lng === null) return null;
  // A point on the equator or the meridian is a lost value, as on the plaque dump.
  if (lat === 0 || lng === 0) return null;

  return {
    work_id: work.id,
    place_name: name,
    area_hint: [detail, detail?.includes(row?.analysis_neighborhood) ? null : row?.analysis_neighborhood, SF_DATASET.label]
      .filter(Boolean).join(", "),
    source_kind: "permit_record",
    source_record_id: `${SF_DATASET.id}:${recordId}`,
    source_title: `${SF_DATASET.label} — ${String(row?.title ?? "").trim()}`,
    source_url: SF_DATASET.pageUrl,
    source_license: SF_DATASET.license,
    source_license_url: SF_DATASET.licenseUrl,
    source_attribution: SF_DATASET.attribution,
    lat,
    lng,
    geocode_source: `opendata_${SF_DATASET.id}`,
    geocode_source_id: recordId,
    geocode_license: SF_DATASET.license,
    geocode_reason: "issuing_authority",
  };
}

// Every row of the file that names one of our works, one per work and place.
export function sfSubmissions(rows, works) {
  const byTitle = indexWorks(works);
  const byWork = new Map();
  let unmatched = 0;
  for (const row of rows ?? []) {
    const work = workForRow(row, byTitle);
    const submission = work ? sfRowToSubmission(row, work) : null;
    if (!submission) { unmatched += 1; continue; }
    byWork.set(work.id, [...(byWork.get(work.id) ?? []), submission]);
  }
  const submissions = [...byWork.values()].flatMap((list) => dedupeByAddress(list));
  return { submissions, unmatched };
}
