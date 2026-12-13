// The preview a messenger shows for a link to a city page `/city/<slug>`.
//
// Work, shot and place links unfurl as a card with a picture; a city link unfurled as a
// bare title. The card is the city, how many films we hold there and a row of posters of
// the best-covered ones, which is what makes "Walk London" look like a reason to open it.

import { cityPath } from "./city-gazetteer.mjs";
import { cardPosterUrl } from "./work-share-card.mjs";

export const POSTERS_ON_CARD = 5;
// More candidates than slots: a poster TMDB fails to serve would leave a hole in the row.
const POSTER_CANDIDATES = 8;

const plural = (count, word) => `${count.toLocaleString("en-US")} ${word}${count === 1 ? "" : "s"}`;

// null when there is no city to show, so the caller falls back to the plain preview.
export function cityShareModel(payload) {
  const city = payload?.city;
  const name = String(city?.name ?? "").trim();
  if (!name || !city?.slug) return null;
  const works = Array.isArray(payload.works) ? payload.works : [];
  const total = Number(payload.page?.total) || 0;
  const titles = works.map((work) => String(work?.title ?? "").trim()).filter(Boolean);
  const posters = works
    .map((work) => cardPosterUrl(work?.poster))
    .filter(Boolean)
    .slice(0, POSTER_CANDIDATES);
  const country = String(city.country ?? "").trim() || null;
  return {
    name,
    country,
    path: cityPath(city),
    posters,
    worksLine: total > 0 ? `${plural(total, "film")} and series to walk to` : "No films recorded here yet",
    // Says what we hold, like the page does: places stated by guides, within a radius.
    description: total > 0
      ? `${plural(total, "film")} and series with places within ${city.radius_km ?? 20} km of ${name}${titles.length ? `: ${titles.slice(0, 3).join(", ")}${total > 3 ? " and more" : ""}` : ""}.`
      : `No films recorded within ${city.radius_km ?? 20} km of ${name} yet.`,
  };
}
