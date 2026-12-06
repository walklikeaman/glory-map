import test from "node:test";
import assert from "node:assert/strict";
import { displayPlaceName, isPhotoCreditName } from "../app/lib/place-display-name.mjs";
import { selectWorkCandidates, submissionToLocation } from "../app/lib/submission-places.mjs";
import { disqualification } from "../app/lib/submission-review.mjs";

test("a lower-case address gets its capitals back", () => {
  assert.equal(displayPlaceName("2 rue françois ier, 75008 paris"), "2 Rue François Ier, 75008 Paris");
  assert.equal(displayPlaceName("pont louis-philippe, 75004 paris"), "Pont Louis-Philippe, 75004 Paris");
  assert.equal(displayPlaceName("cours la reine, 75008 paris"), "Cours la Reine, 75008 Paris");
  assert.equal(displayPlaceName("saint-germain-des-prés"), "Saint-Germain-des-Prés");
  assert.equal(displayPlaceName("place de l'étoile"), "Place de l'Étoile");
  assert.equal(displayPlaceName("la défense, puteaux"), "La Défense, Puteaux");
  assert.equal(displayPlaceName("henri iv"), "Henri IV");
  assert.equal(displayPlaceName("the pier"), "The Pier");
});

test("a name that already has capitals is left as the source wrote it", () => {
  assert.equal(displayPlaceName("McDonald's"), "McDonald's");
  assert.equal(displayPlaceName("IJsselmeer"), "IJsselmeer");
  assert.equal(displayPlaceName("rue de Rivoli"), "rue de Rivoli");
  assert.equal(displayPlaceName("  Pier   39 "), "Pier 39");
});

test("a photo credit or an empty name is not a place", () => {
  for (const credit of ["wikimedia / timsdad", "flickr / paul_si", "istockphoto/espeascod", "Wikipedia / David Leigh Ellis", "Photo: Alamy"]) {
    assert.equal(displayPlaceName(credit), null, credit);
    assert.equal(isPhotoCreditName(credit), true, credit);
  }
  assert.equal(displayPlaceName(""), null);
  assert.equal(displayPlaceName(null), null);
  // A place whose name only starts like a site is still a place.
  assert.equal(displayPlaceName("Flickr Studios, Berlin"), "Flickr Studios, Berlin");
});

test("candidates on the work card and the map use the display name", () => {
  const work = { id: "Q1", title: "Film" };
  const rows = [
    { id: 1, place_name: "cours la reine, 75008 paris", source_kind: "reelstreets", status: "pending", lat: 48.86, lng: 2.31 },
    { id: 2, place_name: "flickr / paul_si", source_kind: "reelstreets", status: "pending", lat: 48.86, lng: 2.31 },
  ];
  const candidates = selectWorkCandidates(rows, { work });
  assert.deepEqual(candidates.map((row) => row.name), ["Cours la Reine, 75008 Paris"]);
  assert.match(candidates[0].sentence, /Cours la Reine/);
  assert.equal(submissionToLocation(rows[0], { work, kind: "film" }).loc_name, "Cours la Reine, 75008 Paris");
  assert.equal(submissionToLocation(rows[1], { work, kind: "film" }), null);
});

test("moderation rejects the new photo-credit sites too", () => {
  assert.equal(disqualification({ place_name: "istockphoto/espeascod" }), "photo_credit_not_a_place");
});

test("map pins print the display name and skip photo credits", async () => {
  const { candidateFeatures } = await import("../app/lib/map-points.mjs");
  const features = candidateFeatures({ clustered: false }, [
    { place_name: "pont louis-philippe, 75004 paris", lat: 48.85, lng: 2.35, films: [] },
    { place_name: "wikimedia / timsdad", lat: 48.85, lng: 2.35, films: [] },
  ]);
  assert.deepEqual(features.map((feature) => feature.properties.name), ["Pont Louis-Philippe, 75004 Paris"]);
});

test("a promoted place takes the printed name, never a credit", async () => {
  const { bestName } = await import("../app/lib/promote-submission.mjs");
  assert.equal(bestName([{ place_name: "cours la reine, 75008 paris" }, { place_name: "flickr / x" }]), "Cours la Reine, 75008 Paris");
  assert.equal(displayPlaceName("road to nowhere"), "Road to Nowhere");
});
