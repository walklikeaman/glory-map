import assert from "node:assert/strict";
import test from "node:test";

import {
  clusterByPlace,
  corroborateWork,
  corroborationsFor,
  hasPoint,
} from "../app/lib/cross-source.mjs";

const mm = (o = {}) => ({ id: "mm1", source_kind: "moviemaps", place_name: "The Bradbury Building", lat: 34.0505, lng: -118.2478, ...o });
const rs = (o = {}) => ({ id: "rs1", source_kind: "reelstreets", place_name: "Bradbury Building", lat: null, lng: null, ...o });
const ml = (o = {}) => ({ id: "ml1", source_kind: "movielocations", place_name: "Bradbury Building", lat: null, lng: null, ...o });

test("two sources naming one place form a cluster", () => {
  const clusters = clusterByPlace([mm(), rs(), ml({ place_name: "Union Station" })]);
  assert.equal(clusters.length, 2);
  assert.equal(clusters[0].length, 2);
});

test("one source agreeing with itself is not corroboration", () => {
  // Two moviemaps rows for one place is a duplicate, not a second opinion.
  const updates = corroborationsFor([mm(), mm({ id: "mm2" })]);
  assert.deepEqual(updates, []);
});

test("a corroborated row records who agreed with it", () => {
  const updates = corroborationsFor([mm(), rs()]);
  const forReelstreets = updates.find((u) => u.id === "rs1");
  assert.equal(forReelstreets.corroborated_by.length, 1);
  assert.equal(forReelstreets.corroborated_by[0].source_kind, "moviemaps");
});

test("a pointless row borrows a point, and says it borrowed it", () => {
  const updates = corroborationsFor([mm(), rs()]);
  const forReelstreets = updates.find((u) => u.id === "rs1");
  assert.equal(forReelstreets.lat, 34.0505);
  // The distinction that matters: this coordinate was measured by another
  // source, not by the one holding the row.
  assert.equal(forReelstreets.geocode_source, "moviemaps_via_corroboration");
  assert.equal(forReelstreets.geocode_reason, "matched_place_in_another_source");
  assert.equal(forReelstreets.corroborated_by[0].gave_coordinate, true);
});

test("a row that already has a point keeps it", () => {
  const updates = corroborationsFor([mm(), rs({ lat: 34.06, lng: -118.25 })]);
  const forReelstreets = updates.find((u) => u.id === "rs1");
  assert.equal(forReelstreets.lat, undefined);
  assert.equal(forReelstreets.geocode_source, undefined);
  // It is still corroborated — the agreement stands even without a transfer.
  assert.equal(forReelstreets.corroborated_by.length, 1);
});

test("only a source that measures its own points may donate", () => {
  // Neither reelstreets nor movielocations measures coordinates, so a point
  // one of them borrowed must not be lent onward as though it were theirs.
  const updates = corroborationsFor([rs({ lat: 1, lng: 2 }), ml()]);
  const forMovielocations = updates.find((u) => u.id === "ml1");
  assert.equal(forMovielocations.lat, undefined);
  assert.equal(forMovielocations.corroborated_by.length, 1);
});

test("names must match by the project's own rule, not fuzzily", () => {
  // place-dedup refuses this pair deliberately: a short edit apart, different
  // museums. Corroboration must inherit that refusal, not relax it.
  const clusters = clusterByPlace([
    mm({ place_name: "National Gallery" }),
    rs({ place_name: "National Portrait Gallery" }),
  ]);
  assert.equal(clusters.length, 2);
});

test("hasPoint refuses the shapes that look like coordinates", () => {
  assert.equal(hasPoint({ lat: 0, lng: 0 }), true);   // Null Island is the gate's job
  assert.equal(hasPoint({ lat: null, lng: 5 }), false);
  assert.equal(hasPoint({}), false);
});

test("a whole work resolves to one update list", () => {
  const updates = corroborateWork([mm(), rs(), ml(), mm({ id: "mm2", place_name: "Union Station" })]);
  // Three rows in the Bradbury cluster all gain; the lone Union Station does not.
  assert.equal(updates.length, 3);
  assert.ok(updates.every((u) => u.corroborated_by.length >= 1));
});

test("the same spot under two names agrees when the points are close", async () => {
  const { corroborateWork, placeAliases, samePlace } = await import("../app/lib/cross-source.mjs");
  // Stranger Things, as the two sources filed it (08.12): 173 m apart on one campus.
  const guide = {
    id: "g", source_kind: "moviemaps", place_name: "Emory University Hospital Smyrna",
    source_sentence: 'Appears as "Hawkins Memorial Hospital". Joyce visits Will.', lat: 33.8579264358, lng: -84.5130189,
  };
  const research = {
    id: "w", source_kind: "web_research", place_name: "Hawkins Memorial Hospital (Emory University Hospital Smyrna)",
    lat: 33.8569246, lng: -84.5144566,
  };
  assert.deepEqual(placeAliases(research), [
    "Hawkins Memorial Hospital (Emory University Hospital Smyrna)", "Hawkins Memorial Hospital", "Emory University Hospital Smyrna",
  ]);
  assert.equal(samePlace(guide, research), true);
  assert.deepEqual(corroborateWork([guide, research]).map((update) => update.id).sort(), ["g", "w"]);

  // The in-story name of one row is the real name of the other.
  const creel = { id: "c", source_kind: "web_research", place_name: "Creel House", lat: 34.241, lng: -85.163 };
  const claremont = { id: "m", source_kind: "moviemaps", place_name: "The Claremont House", source_sentence: 'Appears as "Creel House".', lat: 34.2405, lng: -85.1631 };
  assert.equal(samePlace(creel, claremont), true);
});

test("a second name needs a point nearby, and a description is not a name", async () => {
  const { placeAliases, samePlace } = await import("../app/lib/cross-source.mjs");
  const trailer = { source_kind: "web_research", place_name: "Hopper's Trailer", lat: 33.692, lng: -84.518 };
  const lake = { source_kind: "moviemaps", place_name: "Lake off Daniel Road Southwest", source_sentence: "Appears as \"Hopper's Trailer\".", lat: 33.687, lng: -84.519 };
  assert.equal(samePlace(trailer, lake), false, "550 m apart");
  assert.equal(samePlace(trailer, { ...lake, lat: null, lng: null }), false, "no point to check");

  assert.deepEqual(placeAliases({ place_name: "219 South Rampart Street (parking lot)" }), ["219 South Rampart Street (parking lot)", "219 South Rampart Street"]);
  assert.deepEqual(placeAliases({ place_name: "Lot", source_sentence: 'Appears as "Parking Lot".' }), []);
  // The full name still matches anywhere, as before.
  assert.equal(samePlace({ place_name: "The Bradbury Building" }, { place_name: "Bradbury Building" }), true);
});
