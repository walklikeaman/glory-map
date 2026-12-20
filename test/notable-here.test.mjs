import test from "node:test";
import assert from "node:assert/strict";

import {
  EMPTY_REASON, IMDB_VOTES_PER_TMDB_VOTE, MIN_VOTES, MIN_VOTES_BY_SOURCE, labelledPlaces, notability,
  notableEmptyReason, notableHere, ratingOf,
} from "../app/lib/notable-here.mjs";

// Real rows from the Los Angeles set, so the ordering can be checked against what a person
// would answer if asked what the city is known for.
const forrestGump = { title: "Forrest Gump", imdb: 8.8, imdb_votes: 2532967 };
const lebowski = { title: "The Big Lebowski", imdb: 8.1, imdb_votes: 924249 };
const ninetyTwoTen = { title: "90210", imdb: 6.2, imdb_votes: 47724 };
const fredAndVinnie = { title: "Fred & Vinnie", imdb: 5.9, imdb_votes: 165 };

// The whole point of the module: rating alone is the wrong ranking.
test("a beloved obscurity does not outrank a famous film", () => {
  const cult = { title: "Seen By Nobody", imdb: 9.4, imdb_votes: 1200 };
  const [first] = notableHere([cult, forrestGump]);
  assert.equal(first.title, "Forrest Gump");
});

// And the opposite fault: votes alone would rank by how many watched, not by what is worth
// walking to.
test("a widely seen bad film does not outrank a great one with fewer voters", () => {
  const seenByAll = { title: "Everyone Watched It", imdb: 4.2, imdb_votes: 3000000 };
  const [first] = notableHere([seenByAll, forrestGump]);
  assert.equal(first.title, "Forrest Gump");
});

test("the order matches what a person would say the city is known for", () => {
  const ranked = notableHere([ninetyTwoTen, fredAndVinnie, lebowski, forrestGump]);
  assert.deepEqual(ranked.map((film) => film.title), ["Forrest Gump", "The Big Lebowski", "90210"]);
});

// 165 voters decide a score to one decimal place. That is not a measurement.
test("a work below the vote floor is excluded, not merely demoted", () => {
  assert.equal(notability(fredAndVinnie), null);
  assert.equal(notableHere([fredAndVinnie]).length, 0);
});

test("the floor is a floor, not a rounding", () => {
  assert.equal(notability({ imdb: 8, imdb_votes: MIN_VOTES - 1 }), null);
  assert.ok(notability({ imdb: 8, imdb_votes: MIN_VOTES }) > 0);
});

test("a work with no rating at all is left out rather than scored as zero", () => {
  assert.equal(notability({ title: "Unrated", imdb: null, imdb_votes: 90000 }), null);
  assert.equal(notability({ title: "Unvoted", imdb: 7.5, imdb_votes: null }), null);
  assert.equal(notableHere([{ title: "Unrated" }, forrestGump]).length, 1);
});

// A list that reshuffles while the map is nudged is a list nobody can use.
test("ties break on the title, so the order is stable", () => {
  const a = { title: "Bravo", imdb: 7, imdb_votes: 10000 };
  const b = { title: "Alpha", imdb: 7, imdb_votes: 10000 };
  assert.deepEqual(notableHere([a, b]).map((f) => f.title), ["Alpha", "Bravo"]);
  assert.deepEqual(notableHere([b, a]).map((f) => f.title), ["Alpha", "Bravo"]);
});

test("the list is capped, and the cap is honoured", () => {
  const many = Array.from({ length: 30 }, (_, i) => ({
    title: `Film ${String(i).padStart(2, "0")}`, imdb: 7, imdb_votes: 10000 + i,
  }));
  assert.equal(notableHere(many).length, 5);
  assert.equal(notableHere(many, { limit: 3 }).length, 3);
  assert.equal(notableHere(many, { limit: 0 }).length, 0);
});

test("nothing in gives nothing out rather than throwing", () => {
  assert.deepEqual(notableHere(null), []);
  assert.deepEqual(notableHere(undefined), []);
  assert.equal(notability(null), null);
});

// A thousand labels is the same as none: they collide, they cover the streets, and the eye
// has nowhere to land. The label is scarce on purpose.
test("only the best-known places are given a name on the pin", () => {
  const films = [
    { ...forrestGump, places: [{ lat: 34.1, lng: -118.3 }] },
    { ...lebowski, places: [{ lat: 34.2, lng: -118.4 }] },
    { ...ninetyTwoTen, places: [{ lat: 34.3, lng: -118.5 }] },
  ];
  const labels = labelledPlaces(films, { limit: 2 });
  assert.equal(labels.size, 2);
  assert.equal(labels.get("34.1,-118.3"), "Forrest Gump");
  assert.equal(labels.get("34.2,-118.4"), "The Big Lebowski");
  assert.equal(labels.has("34.3,-118.5"), false);
});

// The cap that matters is the number of words drawn over the streets. Capping the FILMS
// and then labelling every place each one holds is not a cap: one film holds up to 96
// places at one address in this data set.
test("the cap counts labels, not films", () => {
  const crowded = Array.from({ length: 3 }, (_, film) => ({
    title: `Film ${film}`,
    imdb: 8,
    imdb_votes: 100000 - film,
    places: Array.from({ length: 40 }, (_, i) => ({ lat: 34 + film + i / 100, lng: -118 - i / 100 })),
  }));
  assert.equal(labelledPlaces(crowded, { limit: 8 }).size, 8);
});

// And the eighth label may have to come from the twentieth film, when the best-known ones
// all sit at one address.
test("a label is found past the top few films when they share a place", () => {
  const shared = { lat: 34.1, lng: -118.3 };
  const films = [
    { ...forrestGump, places: [shared] },
    { ...lebowski, places: [shared] },
    { ...ninetyTwoTen, places: [{ lat: 34.9, lng: -118.9 }] },
  ];
  const labels = labelledPlaces(films, { limit: 2 });
  assert.deepEqual([...labels.values()], ["Forrest Gump", "90210"]);
});

// A place shared by two works is named after the one people came for.
test("a shared place takes the name of the better-known work", () => {
  const shared = { lat: 34.1, lng: -118.3 };
  const labels = labelledPlaces([
    { ...lebowski, places: [shared] },
    { ...forrestGump, places: [shared] },
  ]);
  assert.equal(labels.get("34.1,-118.3"), "Forrest Gump");
});

test("a place with no coordinate cannot be labelled", () => {
  const labels = labelledPlaces([{ ...forrestGump, places: [{ lat: null, lng: null }] }]);
  assert.equal(labels.size, 0);
});


// The section used to UNMOUNT when empty, and the panel around it kept talking. These are
// five different situations with five different fixes.
const summary = { clustered: false, candidateCount: 40 };

test("a list with rows has no empty reason", () => {
  assert.equal(notableEmptyReason({ notable: [forrestGump], summary }), null);
});

// A failed tile load draws nothing and used to look exactly like an empty city.
test("a map that has not answered is said to be loading, not empty", () => {
  assert.equal(notableEmptyReason({ summary: null }).code, EMPTY_REASON.loading);
});

test("hiding the queue is named as the reason, because it is almost everything", () => {
  assert.equal(notableEmptyReason({ summary, candidatesOn: false }).code, EMPTY_REASON.queue_hidden);
});

test("a zoomed-out map asks for a zoom rather than claiming the area is empty", () => {
  assert.equal(
    notableEmptyReason({ summary: { ...summary, clustered: true } }).code,
    EMPTY_REASON.zoomed_out,
  );
});

// `?imdb=8` reproduced the silence on a map that had drawn perfectly well.
test("a filter that emptied the map is told apart from a place we hold nothing for", () => {
  assert.equal(notableEmptyReason({ summary, filmsHere: [], activeFilters: 1 }).code, EMPTY_REASON.filtered_out);
  assert.equal(notableEmptyReason({ summary, filmsHere: [], activeFilters: 0 }).code, EMPTY_REASON.nothing_here);
});

// The pins are on screen; "nothing here" would be false.
test("films drawn but too thinly rated say so, with the count", () => {
  const reason = notableEmptyReason({ summary, filmsHere: [fredAndVinnie, { title: "B" }] });
  assert.equal(reason.code, EMPTY_REASON.unranked);
  assert.match(reason.text, /^2 films are here/);
  assert.match(notableEmptyReason({ summary, filmsHere: [fredAndVinnie] }).text, /^1 film is here/);
});

test("the loading check comes before every claim about what was drawn", () => {
  assert.equal(
    notableEmptyReason({ summary: null, candidatesOn: false, activeFilters: 3 }).code,
    EMPTY_REASON.loading,
  );
});

// A second public source (#224). 897 of the 6,392 works on the map carry no IMDb rating at
// all, and IMDb's dataset is non-commercial — so the fallback is a licence question as much
// as a coverage one.
const tmdbOnly = { title: "Unlisted by IMDb", tmdb: 8.4, tmdb_votes: 22000 };

test("a film IMDb does not rate is ranked by TMDB instead of vanishing", () => {
  assert.ok(notability(tmdbOnly) > 0);
  assert.equal(ratingOf(tmdbOnly).source, "tmdb");
  assert.deepEqual(notableHere([tmdbOnly]).map((film) => film.title), ["Unlisted by IMDb"]);
});

// Never averaged: two populations voting on two scales of habit, and a mean of them is a
// number nobody published.
test("IMDb answers when both are present, and says so", () => {
  const both = { title: "Both", imdb: 7, imdb_votes: 500000, tmdb: 9.9, tmdb_votes: 10 };
  assert.deepEqual(ratingOf(both), { score: 7, votes: 500000, fame: 500000, source: "imdb" });
  assert.equal(notability(both), 7 * Math.log10(500000));
});

// TMDB's audience is ~53× smaller (median over 4,919 works that carry both). Held to
// IMDb's 1,000 votes it looked like a source that would lose 60% of "Known for"; held to
// the same floor in its own units it ranks 92% of what IMDb ranks.
test("each source is held to its own vote floor, in its own votes", () => {
  assert.equal(MIN_VOTES_BY_SOURCE.imdb, MIN_VOTES);
  assert.equal(MIN_VOTES_BY_SOURCE.tmdb, 19);
  assert.equal(notability({ tmdb: 9.9, tmdb_votes: 18 }), null);
  assert.ok(notability({ tmdb: 7, tmdb_votes: 19 }) > 0);
  assert.equal(notability({ imdb: 9.9, imdb_votes: 999 }), null);
});

// A TMDB-ranked film must not sink for having been voted on a smaller site.
test("a TMDB vote counts as what it is worth in IMDb's units", () => {
  const sameFilm = notability({ imdb: 8, imdb_votes: 53_000 });
  const viaTmdb = notability({ tmdb: 8, tmdb_votes: 1_000 });
  assert.equal(viaTmdb, sameFilm);
  assert.equal(ratingOf({ tmdb: 8, tmdb_votes: 1_000 }).fame, 1_000 * IMDB_VOTES_PER_TMDB_VOTE);
});

// The licence switch: IMDb's dataset is non-commercial. Taking "imdb" out of the list is
// the whole change, and it must leave nothing of IMDb's in the ranking.
test("ranking can run without IMDb at all", () => {
  const films = [
    { title: "IMDb only", imdb: 9, imdb_votes: 2_000_000 },
    { title: "Both", imdb: 7, imdb_votes: 500_000, tmdb: 8.2, tmdb_votes: 20_000 },
    { title: "TMDB only", tmdb: 7.5, tmdb_votes: 5_000 },
  ];
  // 7.5 on 5,000 TMDB votes (~265,000 in IMDb's units) outranks 7.0 on 500,000 IMDb votes.
  assert.deepEqual(notableHere(films).map((film) => film.title), ["IMDb only", "TMDB only", "Both"]);
  const withoutImdb = notableHere(films, { sources: ["tmdb"] });
  assert.deepEqual(withoutImdb.map((film) => film.title), ["Both", "TMDB only"]);
  assert.equal(ratingOf(films[1], { sources: ["tmdb"] }).source, "tmdb");
});

test("a film with neither rating has no rating, not a zero", () => {
  assert.equal(ratingOf({ title: "Nothing" }), null);
  assert.equal(ratingOf({ title: "Half", tmdb: 8 }), null);
  assert.equal(notability({ title: "Nothing" }), null);
});

test("with a work picked, Known for names that work, with its places and its IMDb rating", async () => {
  const { pickedWorkNotable, ratingOf } = await import("../app/lib/notable-here.mjs");
  const work = { id: "w1", title: "Spectre", year: 2015, kind: "film" };
  const locations = [{ position: [19.43, -99.13] }, { position: [51.5, -0.12] }, { position: null }, { position: [NaN, 1] }];
  const ratings = [{ source: "tmdb", score: 65.71, votes: 11484 }, { source: "imdb", score: 68, votes: 501548 }];
  const film = pickedWorkNotable(work, locations, ratings);
  assert.deepEqual(film, {
    work_id: "w1", title: "Spectre", year: 2015, kind: "film", imdb: 6.8, imdb_votes: 501548,
    tmdb: 6.6, tmdb_votes: 11484,
    places: [{ lat: 19.43, lng: -99.13 }, { lat: 51.5, lng: -0.12 }],
  });
  assert.equal(ratingOf(film).score, 6.8);
  assert.equal(pickedWorkNotable(work, locations).imdb, null);
  assert.equal(pickedWorkNotable(work, []), null);
  assert.equal(pickedWorkNotable(null, locations), null);
});
