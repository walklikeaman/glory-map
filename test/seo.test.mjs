import assert from "node:assert/strict";
import test from "node:test";

import {
  cityJsonLd, jsonLdScript, pagedCanonical, placeJsonLd, seasonFromParam, seasonGroups, seasonPages, seasonPath, seasonsIn,
  whereQuestion, workJsonLd, workSeoTitle, workSummary,
} from "../app/lib/seo.mjs";

const ID = "b6ee2c1e-b580-4226-a029-7d7de7049ccc";
const PLACE_ID = "bcca906d-76ca-475a-9673-4c12b0cdefbf";
const crown = { id: ID, title: "The Crown", kind: "series", year: 2016, poster: "https://image.tmdb.org/p.jpg" };

test("the title asks the question people type, per kind", () => {
  assert.equal(whereQuestion({ title: "Skyfall", kind: "film" }), "Where was Skyfall filmed?");
  assert.equal(whereQuestion({ title: "Ulysses", kind: "book" }), "Where is Ulysses set?");
  assert.equal(whereQuestion({ title: "" }), null);
  assert.equal(workSeoTitle({ title: "Skyfall", kind: "film", year: 2012 }), "Where was Skyfall (2012) filmed? Filming locations · GloryMap");
  assert.equal(workSeoTitle(crown, { season: 4 }), "The Crown (2016) season 4 filming locations · GloryMap");
});

test("the summary names confirmed places first and counts the unconfirmed as such", () => {
  const text = workSummary({
    work: crown,
    places: [{ name: "Elveden Hall" }, { name: "Lancaster House", city: "London", country: "UK" }],
    candidates: [{ name: "x" }],
    candidatesTotal: 60,
  });
  assert.match(text, /^The Crown was filmed at Elveden Hall, Lancaster House \(London, UK\)\./);
  assert.match(text, /60 places are reported by guides and not yet confirmed/);
  const onlyCandidates = workSummary({ work: crown, candidates: [{ name: "Brocket Hall" }], candidatesTotal: 1 });
  assert.match(onlyCandidates, /Guides report 1 place for The Crown, among them Brocket Hall\. None is confirmed/);
  assert.equal(workSummary({ work: crown }), "We hold no places for The Crown yet.");
});

test("a postcode is not printed as a city", () => {
  assert.match(workSummary({ work: crown, places: [{ name: "2 Rue X", city: "75008" }] }), /filmed at 2 Rue X\./);
});

test("seasons are read from the source's own sentence", () => {
  assert.deepEqual(seasonsIn("Caithness filming location in season 4; the scene is not named."), [4]);
  assert.deepEqual(seasonsIn('"filmed at the grounds for seasons 5 and 6"'), [5, 6]);
  assert.deepEqual(seasonsIn("in The Crown season five."), [5]);
  assert.deepEqual(seasonsIn("(season 3, episode 4)"), [3]);
  assert.deepEqual(seasonsIn("seasons 2 to 4"), [2, 3, 4]);
  assert.deepEqual(seasonsIn("S02E05 at the pier"), [2]);
  assert.deepEqual(seasonsIn("Exterior shots in episode 6"), []);
  assert.deepEqual(seasonsIn("the summer season 1999"), []);
  assert.deepEqual(seasonsIn(null), []);
});

test("season pages exist only for a series split across two seasons or more", () => {
  const payload = {
    work: crown,
    places: [{ name: "A", sentence: "season 2 school scenes" }],
    candidates: [{ name: "B", sentence: "season 4" }, { name: "C", sentence: "seasons 2 and 4" }, { name: "D", sentence: "no season" }],
  };
  const groups = seasonGroups(payload);
  assert.deepEqual(groups.map((g) => g.season), [2, 4]);
  assert.deepEqual(groups[0].places.map((r) => r.name), ["A"]);
  assert.deepEqual(groups[0].candidates.map((r) => r.name), ["C"]);
  assert.equal(seasonPages(payload).length, 2);
  assert.deepEqual(seasonGroups({ ...payload, work: { ...crown, kind: "film" } }), []);
  assert.deepEqual(seasonPages({ work: crown, candidates: [{ name: "B", sentence: "season 4" }] }), []);
});

test("season URLs and params", () => {
  assert.equal(seasonPath(crown, 4), `/work/the-crown-2016--${ID}/season/4`);
  assert.equal(seasonPath(crown, "x"), null);
  assert.equal(seasonFromParam("4"), 4);
  assert.equal(seasonFromParam("04"), 4);
  assert.equal(seasonFromParam("0"), null);
  assert.equal(seasonFromParam("4a"), null);
  assert.equal(seasonFromParam("99"), null);
});

test("work JSON-LD holds confirmed places only, with their page and point", () => {
  const ld = workJsonLd({
    work: crown,
    places: [{ id: PLACE_ID, name: "Elveden Hall", lat: 52.38, lng: 0.68 }, { name: "No point" }],
    links: [{ label: "IMDb", url: "https://www.imdb.com/title/tt4786824/" }, { label: "bad", url: "javascript:x" }],
  });
  const [series, crumbs] = ld["@graph"];
  assert.equal(series["@type"], "TVSeries");
  assert.equal(series.datePublished, "2016");
  assert.deepEqual(series.sameAs, ["https://www.imdb.com/title/tt4786824/"]);
  assert.equal(series.locationCreated.length, 2);
  assert.equal(series.locationCreated[0].geo.latitude, 52.38);
  assert.match(series.locationCreated[0].url, new RegExp(`/place/elveden-hall--${PLACE_ID}$`));
  assert.equal(series.locationCreated[1].geo, undefined);
  assert.equal(crumbs["@type"], "BreadcrumbList");
  assert.equal(crumbs.itemListElement.length, 3);
});

test("a book's places are where it is set; a season page wraps its series", () => {
  const book = workJsonLd({ work: { id: ID, title: "Ulysses", kind: "book" }, places: [{ name: "Sandycove" }] });
  assert.equal(book["@graph"][0]["@type"], "Book");
  assert.equal(book["@graph"][0].contentLocation[0].name, "Sandycove");
  const season = workJsonLd({ work: crown, places: [] }, { season: 4 });
  assert.equal(season["@graph"][0]["@type"], "TVSeason");
  assert.equal(season["@graph"][0].partOfSeries.name, "The Crown");
  assert.equal(season["@graph"][1].itemListElement.length, 4);
  assert.equal(workJsonLd({ work: { title: "No id" } }), null);
});

test("place and city JSON-LD", () => {
  const place = placeJsonLd({
    place: { id: PLACE_ID, name: "Trafalgar Square", lat: 51.508, lng: -0.128 },
    facts: [
      { subject_type: "work", subject_id: ID, subject_name: "Film A" },
      { subject_type: "work", subject_id: ID, subject_name: "Film A" },
      { subject_type: "person", subject_id: ID, subject_name: "Someone" },
    ],
  });
  assert.equal(place["@graph"][0]["@type"], "Place");
  assert.equal(place["@graph"][0].subjectOf.length, 1);
  const city = cityJsonLd({ city: { name: "London", slug: "london", lat: 51.5, lng: -0.12 }, works: [crown] });
  assert.equal(city["@graph"][0].about.name, "London");
  assert.equal(city["@graph"][0].mainEntity.itemListElement[0].position, 1);
  assert.equal(cityJsonLd({}), null);
});

test("the script body cannot close its own tag", () => {
  assert.doesNotMatch(jsonLdScript({ name: "</script><b>" }), /<\/script>/);
  assert.equal(jsonLdScript(null), null);
});

test("a paged list's canonical follows the page actually served", () => {
  assert.equal(pagedCanonical("/city/london", 1), "/city/london");
  assert.equal(pagedCanonical("/city/london", 3), "/city/london?page=3");
  assert.equal(pagedCanonical("/city/london", undefined), "/city/london");
});
