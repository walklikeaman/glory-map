// "Also on foot from here": the other film places a short walk from a place page.
//
// A place page answered "what was filmed here" and stopped. Someone standing at Trafalgar
// Square wants the next one: the National Gallery is 150 m away and the page never said so.
// The list is read from the same map points the big map uses, so it shows the map's
// places (never the queue of unplaced candidates) and links each to its own page.

import { WALKING_SPEED_KMH, haversineMeters, isFinitePair } from "./geo.mjs";
import { placePath } from "./place-url.mjs";

export const NEARBY_RADIUS_M = 600;
export const NEARBY_LIMIT = 6;
// Map zoom for the read: at 16 the points come back unclustered.
export const NEARBY_ZOOM = 16;

// The box the map points are asked for: just wider than the radius in every direction.
export function nearbyBox(lat, lng, radiusM = NEARBY_RADIUS_M) {
  const dLat = (radiusM * 1.1) / 111_000;
  const dLng = (radiusM * 1.1) / (111_000 * Math.max(0.2, Math.cos((lat * Math.PI) / 180)));
  return { west: lng - dLng, east: lng + dLng, south: lat - dLat, north: lat + dLat };
}

export function walkingMinutes(meters) {
  return Math.max(1, Math.round(meters / ((WALKING_SPEED_KMH * 1000) / 60)));
}

// The name before its first comma, lower case: "Trafalgar Square, London WC2" and
// "Trafalgar Square" are one stop to a walker, and the sources write both (measured at the
// National Gallery, 14.12: its own second row 10 m away, and Trafalgar Square twice).
const nameHead = (name) => String(name ?? "").split(",")[0].trim().toLowerCase();

// Closest first, the place itself left out, one row per name (the one with the most works,
// then the closest), only within the radius.
export function nearbyPlaces(response, place, { radiusM = NEARBY_RADIUS_M, limit = NEARBY_LIMIT } = {}) {
  const origin = [Number(place?.lat), Number(place?.lng)];
  if (place?.lat == null || place?.lng == null || !isFinitePair(origin)) return [];
  const own = nameHead(place?.name);
  const best = new Map();
  for (const feature of response?.features ?? []) {
    const props = feature?.properties ?? {};
    const [lng, lat] = feature?.geometry?.coordinates ?? [];
    const id = props.place_id;
    const name = String(props.name ?? "").trim();
    const head = nameHead(name);
    if (!id || !name || id === place?.id || (own && head === own) || !isFinitePair([lat, lng])) continue;
    const meters = haversineMeters(origin, [lat, lng]);
    const path = placePath({ id, name });
    if (meters > radiusM || !path) continue;
    const row = { id, name, path, meters: Math.round(meters), minutes: walkingMinutes(meters), works: Number(props.work_count) || 0 };
    const held = best.get(head);
    if (!held || row.works > held.works || (row.works === held.works && row.meters < held.meters)) best.set(head, row);
  }
  return [...best.values()].sort((a, b) => a.meters - b.meters).slice(0, limit);
}

export function nearbyLine(row) {
  const distance = row.meters < 1000 ? `${Math.max(10, Math.round(row.meters / 10) * 10)} m` : `${(row.meters / 1000).toFixed(1)} km`;
  const works = row.works > 1 ? ` · ${row.works} works` : "";
  return `${distance} · ${row.minutes} min walk${works}`;
}
