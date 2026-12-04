// The place as it was when the camera was there (#159): a dated satellite lens.
//
// Esri's World Imagery Wayback publishes every past release of the satellite layer we
// already show, one tile set per release, from the same provider under the same credit.
// So "Skyfall was filmed at Ascot" can be shown with the satellite picture Esri published
// in 2012's place: the newest release at or before the end of the film's year.
//
// **The archive starts in 2014**, and that limit is said, never hidden: a 1999 film gets
// the control switched off with the reason, not 2014 imagery under a 1999 label.
//
// **The label is the release date, not the year asked for.** A release is what Esri had
// published on that day, and its pictures were captured on or before it, sometimes years
// before. So the card says "as Esri published it on 12 Dec 2016", which is true, rather
// than "2016", which might not be.

export const WAYBACK_CONFIG_URL = "https://s3-us-west-2.amazonaws.com/config.maptiles.arcgis.com/waybackconfig.json";
const TILE_BASE = "https://wayback.maptiles.arcgis.com/arcgis/rest/services/World_Imagery/WMTS/1.0.0/default028mm/MapServer/tile";
const ATTRIBUTION = 'Imagery &copy; <a href="https://www.esri.com/">Esri</a> World Imagery Wayback, Maxar, Earthstar Geographics';
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

// The config, keyed by release number, as a list oldest first: { id, date }. A row whose
// title carries no date is left out, since a release we cannot date cannot be labelled.
export function waybackReleases(config) {
  return Object.entries(config && typeof config === "object" ? config : {})
    .map(([key, item]) => {
      const date = /(\d{4}-\d{2}-\d{2})/.exec(String(item?.itemTitle ?? ""))?.[1] ?? null;
      const id = Number(key);
      return Number.isInteger(id) && id > 0 && date ? { id, date } : null;
    })
    .filter(Boolean)
    .sort((left, right) => left.date.localeCompare(right.date) || left.id - right.id);
}

function yearOf(value) {
  const year = Number(value);
  return Number.isInteger(year) && year >= 1850 && year <= 2200 ? year : null;
}

// What the lens can do for a work of `year`: the release to show, or why there is none.
export function lensFor(releases, year) {
  const target = yearOf(year);
  if (target === null) return { available: false, reason: "no_year" };
  const list = Array.isArray(releases) ? releases : [];
  if (!list.length) return { available: false, reason: "no_archive" };
  const end = `${target}-12-31`;
  const release = [...list].reverse().find((item) => item.date <= end) ?? null;
  if (!release) return { available: false, reason: "before_archive", firstYear: Number(list[0].date.slice(0, 4)) };
  return { available: true, release };
}

// A basemap entry MapCanvas can draw like any other raster layer.
export function waybackLayer(release) {
  if (!release?.id) return null;
  return {
    id: `wayback-${release.id}`,
    label: `Satellite, ${releaseDate(release)}`,
    url: `${TILE_BASE}/${release.id}/{z}/{y}/{x}`,
    attribution: ATTRIBUTION,
    maxZoom: 19,
  };
}

export function releaseDate(release) {
  const [year, month, day] = String(release?.date ?? "").split("-").map(Number);
  if (!year || !month || !day) return "";
  return `${day} ${MONTHS[month - 1]} ${year}`;
}

// The words beside the control.
export function lensNote(lens, year) {
  if (lens?.available) return `Satellite as Esri published it on ${releaseDate(lens.release)}, the closest to ${year} without going past it. The pictures in it were taken on or before that day.`;
  if (lens?.reason === "before_archive") return `The satellite archive starts in ${lens.firstYear}, so it cannot show this place in ${year}.`;
  if (lens?.reason === "no_archive") return "The satellite archive could not be reached just now.";
  return "";
}
