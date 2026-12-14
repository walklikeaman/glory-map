import assert from "node:assert/strict";
import test from "node:test";

import { nearbyBox, nearbyLine, nearbyPlaces, walkingMinutes } from "../app/lib/place-nearby.mjs";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const C = "33333333-3333-4333-8333-333333333333";
const D = "44444444-4444-4444-8444-444444444444";
const feature = (id, name, lat, lng, work_count = 1) => ({
  geometry: { coordinates: [lng, lat] },
  properties: { place_id: id, name, work_count },
});
const here = { id: A, name: "Trafalgar Square", lat: 51.508, lng: -0.128 };

test("closest first, itself and far ones left out, each linked to its page", () => {
  const response = {
    features: [
      feature(A, "Trafalgar Square", 51.508, -0.128),
      feature(C, "Pall Mall", 51.5069, -0.1331, 2), // ~370 m
      feature(B, "National Gallery", 51.5089, -0.1283), // ~100 m
      feature(B, "National Gallery", 51.5089, -0.1283),
      feature(D, "Tower Bridge", 51.5055, -0.0754), // ~3.6 km
      feature("not-a-uuid", "Somewhere", 51.508, -0.1281),
      feature("66666666-6666-4666-8666-666666666666", "Trafalgar Square, London WC2", 51.5081, -0.128),
      feature("77777777-7777-4777-8777-777777777777", "Pall Mall, London SW1", 51.5068, -0.1335),
    ],
  };
  const rows = nearbyPlaces(response, here);
  assert.deepEqual(rows.map((row) => row.name), ["National Gallery", "Pall Mall"]);
  assert.match(rows[0].path, /^\/place\/national-gallery--2222/);
  assert.equal(rows[1].works, 2);
  // Of two rows with one name, the one with more works stays.
  const pair = nearbyPlaces({ features: [feature(B, "Gallery, London", 51.5081, -0.128, 1), feature(C, "Gallery", 51.5085, -0.128, 5)] }, here);
  assert.deepEqual(pair.map((row) => [row.name, row.works]), [["Gallery", 5]]);
  assert.equal(nearbyLine(rows[1]), `${Math.round(rows[1].meters / 10) * 10} m · ${rows[1].minutes} min walk · 2 works`);
});

test("no point, no list; the limit holds", () => {
  assert.deepEqual(nearbyPlaces({ features: [feature(B, "X", 51.508, -0.128)] }, { id: A }), []);
  assert.deepEqual(nearbyPlaces(null, here), []);
  const many = Array.from({ length: 9 }, (_, i) =>
    feature(`5555555${i}-5555-4555-8555-555555555555`, `P${i}`, 51.508 + i * 0.0001, -0.128));
  assert.equal(nearbyPlaces({ features: many }, here).length, 6);
});

test("walking minutes and the box", () => {
  assert.equal(walkingMinutes(0), 1);
  assert.equal(walkingMinutes(460), 6);
  const box = nearbyBox(51.5, 0);
  assert.ok(box.north > 51.5 && box.south < 51.5 && box.east > 0 && box.west < 0);
  assert.equal(nearbyLine({ meters: 3, minutes: 1, works: 1 }), "10 m · 1 min walk");
});
