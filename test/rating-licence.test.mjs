import assert from "node:assert/strict";
import test from "node:test";

import {
  NONCOMMERCIAL_RATING_SOURCES, isRatingSourceShown, ratingsRestricted, scrubFilmRatings, shownRatings, shownSources,
} from "../app/lib/rating-licence.mjs";

const OPEN = { NEXT_PUBLIC_RATINGS: "open" };
const ALL = {};
const ROWS = [{ source: "imdb" }, { source: "rotten_tomatoes" }, { source: "metacritic" }, { source: "tmdb" }];

test("every rating is shown until the switch is on", () => {
  assert.equal(ratingsRestricted(ALL), false);
  assert.equal(ratingsRestricted({ NEXT_PUBLIC_RATINGS: "all" }), false);
  assert.equal(ratingsRestricted({ NEXT_PUBLIC_PARTNER_SLOTS: "preview" }), false);
  assert.deepEqual(shownRatings(ROWS, ALL), ROWS);
  assert.deepEqual(shownSources(["imdb", "tmdb"], ALL), ["imdb", "tmdb"]);
});

test("NEXT_PUBLIC_RATINGS=open keeps only TMDB", () => {
  assert.equal(ratingsRestricted({ NEXT_PUBLIC_RATINGS: " Open " }), true);
  assert.deepEqual(shownRatings(ROWS, OPEN), [{ source: "tmdb" }]);
  assert.deepEqual(shownSources(["imdb", "tmdb"], OPEN), ["tmdb"]);
  for (const source of NONCOMMERCIAL_RATING_SOURCES) assert.equal(isRatingSourceShown(source, OPEN), false);
  assert.equal(isRatingSourceShown("tmdb", OPEN), true);
});

test("partner slots switched on hide the non-commercial ratings too", () => {
  assert.equal(ratingsRestricted({ NEXT_PUBLIC_PARTNER_SLOTS: "on" }), true);
});

test("shownRatings never throws on a missing list", () => {
  assert.deepEqual(shownRatings(null, OPEN), []);
  assert.deepEqual(shownRatings(undefined, ALL), []);
});

test("scrubFilmRatings blanks IMDb on map rows only when restricted", () => {
  const rows = [{ lat: 1, films: [{ title: "A", imdb: 8.1, imdb_votes: 900, tmdb: 7.9 }] }, { lat: 2 }];
  assert.equal(scrubFilmRatings(rows, ALL), rows);
  const scrubbed = scrubFilmRatings(rows, OPEN);
  assert.deepEqual(scrubbed[0].films[0], { title: "A", imdb: null, imdb_votes: null, tmdb: 7.9 });
  assert.deepEqual(scrubbed[1], { lat: 2 });
  assert.equal(rows[0].films[0].imdb, 8.1);
});
