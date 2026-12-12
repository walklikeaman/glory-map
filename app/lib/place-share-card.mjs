// The preview a messenger shows for a link to a place page `/place/<slug>`.
//
// The work page and a visitor's shot already unfurl as a card with a picture; a place link
// unfurled as a bare title. The card is the place's name, where it is, what is recorded
// there and the first few works, with the poster of the first work that has one.

import { cityAt, cityPath } from "./city-gazetteer.mjs";
import { placeCoverage } from "./place-card.mjs";
import { placePath } from "./place-url.mjs";

const NAMES_ON_CARD = 4;

// Distinct works in the order the page lists them. A work with two facts here is one line.
function subjectNames(facts) {
  const seen = new Set();
  const names = [];
  for (const fact of facts) {
    const name = String(fact?.subject_name ?? "").trim();
    const key = fact?.subject_id ?? `name:${name}`;
    if (!name || seen.has(key)) continue;
    seen.add(key);
    names.push(name);
  }
  return names;
}

// The first work on the page whose poster the card may show: only works have posters.
export function posterWorkId(facts) {
  const rows = Array.isArray(facts) ? facts : [];
  return rows.find((fact) => (fact?.subject_type ?? "work") === "work" && fact?.subject_id)?.subject_id ?? null;
}

// Where a place is, in words: its own city and country when a row ever carries them,
// otherwise the city page whose disc holds its point ("Near London, UK"), otherwise null.
export function placeWhere(place) {
  const own = [place?.city, place?.country].map((part) => String(part ?? "").trim()).filter(Boolean).join(", ");
  if (own) return { label: own, near: null };
  const city = cityAt(place?.lat, place?.lng);
  if (!city) return { label: null, near: null };
  return {
    label: `Near ${city.name}, ${city.country}`,
    near: { name: city.name, country: city.country, path: cityPath(city) },
  };
}

// null when there is no place to show, so the caller falls back to the plain preview.
export function placeShareModel(payload) {
  const place = payload?.place;
  const name = String(place?.name ?? "").trim();
  if (!name || !place?.id) return null;
  const facts = Array.isArray(payload.facts) ? payload.facts : [];
  const names = subjectNames(facts);
  const coverage = placeCoverage(facts);
  const where = placeWhere(place).label;
  return {
    id: place.id,
    name,
    where,
    path: placePath(place),
    coverage,
    names: names.slice(0, NAMES_ON_CARD),
    more: Math.max(0, names.length - NAMES_ON_CARD),
    // Says what is recorded, like the page does; a doorway with one fact is not a landmark.
    description: names.length > 0
      ? `${name}${where ? ` (${where})` : ""}: ${names.slice(0, 3).join(", ")}${names.length > 3 ? " and more" : ""}. ${coverage ?? ""}`.trim()
      : `No facts recorded at ${name} yet.`,
  };
}
