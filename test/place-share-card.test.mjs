import assert from "node:assert/strict";
import test from "node:test";

import { placeShareModel, placeWhere, posterWorkId } from "../app/lib/place-share-card.mjs";

const ID = "22222222-2222-4222-8222-222222222222";
const fact = (over = {}) => ({ subject_type: "work", subject_kind: "film", ...over });
const payload = (over = {}) => ({
  place: { id: ID, name: "Trafalgar Square", city: "London", country: "United Kingdom", ...over.place },
  facts: over.facts ?? [
    fact({ subject_id: "a", subject_name: "V for Vendetta" }),
    fact({ subject_id: "a", subject_name: "V for Vendetta" }),
    fact({ subject_id: "b", subject_name: "28 Weeks Later" }),
    fact({ subject_id: "c", subject_name: "Bridget Jones's Baby" }),
  ],
});

test("the card names the place, where it is and each work once", () => {
  const model = placeShareModel(payload());
  assert.equal(model.name, "Trafalgar Square");
  assert.equal(model.where, "London, United Kingdom");
  assert.deepEqual(model.names, ["V for Vendetta", "28 Weeks Later", "Bridget Jones's Baby"]);
  assert.equal(model.more, 0);
  assert.match(model.path, /^\/place\/trafalgar-square-/);
  assert.equal(
    model.description,
    "Trafalgar Square (London, United Kingdom): V for Vendetta, 28 Weeks Later, Bridget Jones's Baby. 4 facts recorded here, from 3 films.",
  );
});

test("a long list stops at four and counts the rest", () => {
  const facts = ["A", "B", "C", "D", "E", "F"].map((name) => fact({ subject_id: name, subject_name: name }));
  const model = placeShareModel(payload({ facts }));
  assert.deepEqual(model.names, ["A", "B", "C", "D"]);
  assert.equal(model.more, 2);
  assert.match(model.description, /: A, B, C and more\./);
});

test("no place, no card; a place with no works says so", () => {
  assert.equal(placeShareModel(null), null);
  assert.equal(placeShareModel({ place: { id: ID, name: "  " } }), null);
  assert.equal(placeShareModel({ place: { name: "X" } }), null);
  const bare = placeShareModel({ place: { id: ID, name: "Kenwood House" }, facts: [] });
  assert.equal(bare.where, null);
  assert.deepEqual(bare.names, []);
  assert.equal(bare.description, "No facts recorded at Kenwood House yet.");
});

test("the poster comes from the first work, never a person", () => {
  assert.equal(posterWorkId([fact({ subject_type: "creator", subject_id: "p" }), fact({ subject_id: "w" })]), "w");
  assert.equal(posterWorkId([fact({ subject_id: null })]), null);
  assert.equal(posterWorkId(undefined), null);
});

test("a place with no city of its own is placed by the city disc that holds it", () => {
  const where = placeWhere({ lat: 51.5080, lng: -0.1281 });
  assert.equal(where.label, "Near London, UK");
  assert.deepEqual(where.near, { name: "London", country: "UK", path: "/city/london" });
  assert.deepEqual(placeWhere({ city: "Haifa", country: "Israel", lat: 51.5, lng: -0.12 }), { label: "Haifa, Israel", near: null });
  assert.deepEqual(placeWhere({ lat: 0, lng: -160 }), { label: null, near: null });
  assert.deepEqual(placeWhere({ lat: null, lng: null }), { label: null, near: null });
  assert.deepEqual(placeWhere(undefined), { label: null, near: null });
  const model = placeShareModel(payload({ place: { city: null, country: null, lat: 40.7425, lng: -74.0061 } }));
  assert.equal(model.where, "Near New York, USA");
});
