import assert from "node:assert/strict";
import test from "node:test";

import { createGenresHandler } from "../app/api/genres/route.js";
import { genreProfileId } from "../app/lib/voice-guide.mjs";
import {
  genreLabelsFromSparql, genreNamesFromLabels, wikidataGenresQuery, wikidataGenresUrl,
} from "../app/lib/wikidata-genres.mjs";

test("the query looks a work up by its TMDB id, film and series apart", () => {
  assert.match(wikidataGenresQuery("film", "603"), /wdt:P4947 "603"/);
  assert.match(wikidataGenresQuery("series", "1399"), /wdt:P4983 "1399"/);
  assert.equal(wikidataGenresQuery("book", "1"), null);
  assert.equal(wikidataGenresQuery("film", "60\" } DROP"), null);
  assert.match(wikidataGenresUrl("film", "603"), /^https:\/\/query\.wikidata\.org\/sparql\?format=json&query=/);
});

test("Wikidata's genre classes become the short names the tones read", () => {
  const names = genreNamesFromLabels(["crime film", "science fiction film", "romantic comedy", "animated film", "drama television series"]);
  for (const name of ["crime", "science fiction", "romance", "comedy", "animation", "drama"]) {
    assert.ok(names.includes(name), name);
  }
  assert.deepEqual(genreNamesFromLabels(["science fiction"]), ["science fiction"]);
  assert.deepEqual(genreNamesFromLabels([null, "", 4]), ["4"]);
});

test("the tones pick the same way from Wikidata names as from TMDB's", () => {
  assert.equal(genreProfileId(genreNamesFromLabels(["crime thriller film", "comedy film"])), "noir");
  assert.equal(genreProfileId(genreNamesFromLabels(["horror film"])), "suspense");
  assert.equal(genreProfileId(genreNamesFromLabels(["science fiction film", "action film"])), "epic");
  assert.equal(genreProfileId(genreNamesFromLabels(["romantic comedy"])), "tender");
  assert.equal(genreProfileId(genreNamesFromLabels(["drama film", "documentary film"])), null);
});

const request = (query) => new Request(`http://localhost/api/genres?${query}`);
const sparql = (labels) => ({
  ok: true, status: 200,
  json: async () => ({ results: { bindings: labels.map((value) => ({ label: { value } })) } }),
});

test("GENRES_SOURCE=wikidata answers from Wikidata and never calls TMDB", async () => {
  const urls = [];
  const handler = createGenresHandler({
    env: { GENRES_SOURCE: "wikidata", TMDB_API_KEY: "k" },
    fetchImpl: async (url) => { urls.push(String(url)); return sparql(["crime film", "drama film"]); },
  });
  const response = await handler(request("kind=film&id=500"));
  const body = await response.json();
  assert.equal(body.source, "wikidata");
  assert.ok(body.genres.includes("crime"));
  assert.match(response.headers.get("Cache-Control"), /max-age=604800/);
  assert.equal(urls.length, 1);
  assert.match(urls[0], /query\.wikidata\.org/);
  assert.doesNotMatch(urls[0], /themoviedb/);
});

test("a Wikidata failure is an empty list, so the guide keeps its warm default", async () => {
  const quiet = () => {};
  const down = createGenresHandler({ env: { GENRES_SOURCE: "wikidata" }, logError: quiet, fetchImpl: async () => ({ ok: false, status: 429 }) });
  assert.deepEqual(await (await down(request("kind=film&id=5"))).json(), { genres: [], reason: "http_429" });
  const offline = createGenresHandler({ env: { GENRES_SOURCE: "wikidata" }, logError: quiet, fetchImpl: async () => { throw new Error("offline"); } });
  assert.deepEqual(await (await offline(request("kind=film&id=5"))).json(), { genres: [], reason: "threw" });
  assert.deepEqual(genreLabelsFromSparql({}), []);
});
