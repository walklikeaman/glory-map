import assert from "node:assert/strict";
import test from "node:test";

import {
  indexWorks,
  sfPlaceName,
  sfRowToSubmission,
  sfSubmissions,
  workForRow,
} from "../app/lib/sf-film-locations.mjs";

const works = [
  { id: "vertigo", title: "Vertigo", kind: "film", year: 1958 },
  { id: "vertigo-short", title: "Vertigo", kind: "film", year: 2020 },
  { id: "looking", title: "Looking", kind: "series", year: 2014 },
  { id: "goliath-film", title: "Goliath", kind: "film", year: 2022 },
  { id: "love", title: "Love", kind: "film", year: 2015 },
  { id: "doa", title: "D.O.A.", kind: "film", year: 1949 },
  { id: "chips", title: "Goodbye, Mr. Chips", kind: "film", year: 1939 },
];
const index = indexWorks(works);

const row = (overrides = {}) => ({
  ":id": "row-abc.123",
  title: "Vertigo",
  release_year: "1958",
  locations: "Fairmont Hotel (950 Mason Street, Nob Hill)",
  analysis_neighborhood: "Nob Hill",
  point: { type: "Point", coordinates: [-122.41, 37.79] },
  ...overrides,
});

test("the place is named after what you walk to, the address helps find it", () => {
  assert.deepEqual(sfPlaceName("Fairmont Hotel (950 Mason Street, Nob Hill)"), {
    name: "Fairmont Hotel",
    detail: "950 Mason Street, Nob Hill",
  });
  assert.deepEqual(sfPlaceName("  Golden Gate Bridge "), { name: "Golden Gate Bridge", detail: null });
  assert.deepEqual(sfPlaceName("(somewhere)"), { name: "(somewhere)", detail: null });
});

test("the year picks the film, not its namesake", () => {
  assert.equal(workForRow(row(), index)?.id, "vertigo");
  assert.equal(workForRow(row({ release_year: "2021" }), index)?.id, "vertigo-short");
  assert.equal(workForRow(row({ release_year: "1990" }), index), null);
  assert.equal(workForRow(row({ title: "D.O.A", release_year: "1950" }), index)?.id, "doa");
});

test("a row without a year is refused", () => {
  assert.equal(workForRow(row({ title: "Goodbye, Mr.Chips", release_year: undefined }), index), null);
});

test("a season row lands on the series, never on a film of the same name", () => {
  assert.equal(workForRow(row({ title: "Looking Season 2 ep 205", release_year: "2015" }), index)?.id, "looking");
  assert.equal(workForRow(row({ title: "Goliath- Season 4", release_year: "2021" }), index), null);
  assert.equal(workForRow(row({ title: "Love & Taxes", release_year: "2014" }), index), null);
});

test("a row becomes a pending permit record with the commission's point", () => {
  const submission = sfRowToSubmission(row(), works[0]);
  assert.equal(submission.work_id, "vertigo");
  assert.equal(submission.place_name, "Fairmont Hotel");
  assert.equal(submission.area_hint, "950 Mason Street, Nob Hill, San Francisco");
  assert.equal(submission.source_kind, "permit_record");
  assert.equal(submission.source_record_id, "san_francisco:row-abc.123");
  assert.equal(submission.lat, 37.79);
  assert.equal(submission.lng, -122.41);
  assert.equal(submission.geocode_reason, "issuing_authority");
  assert.equal(submission.source_license, "PDDL 1.0");
  assert.equal("status" in submission, false);
});

test("a row with no point, no place or a zero coordinate makes nothing", () => {
  assert.equal(sfRowToSubmission(row({ point: undefined }), works[0]), null);
  assert.equal(sfRowToSubmission(row({ locations: null }), works[0]), null);
  assert.equal(sfRowToSubmission(row({ point: { coordinates: [0, 37.79] } }), works[0]), null);
  assert.equal(sfRowToSubmission(row({ ":id": "" }), works[0]), null);
});

test("the whole file: one row per work and place, unmatched rows counted", () => {
  const { submissions, unmatched } = sfSubmissions([
    row(),
    row({ ":id": "row-2" }),
    row({ ":id": "row-3", locations: "Golden Gate Bridge", point: { coordinates: [-122.47, 37.81] } }),
    row({ ":id": "row-4", title: "Some Film We Lack" }),
  ], works);
  assert.equal(unmatched, 1);
  assert.deepEqual(submissions.map((s) => s.place_name).sort(), ["Fairmont Hotel", "Golden Gate Bridge"]);
});
