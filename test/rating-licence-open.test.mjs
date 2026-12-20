// The switch read the way the app reads it: from process.env, set before the modules load.
// node:test runs each file in its own process, so this does not leak into other suites.
import assert from "node:assert/strict";
import test from "node:test";

process.env.NEXT_PUBLIC_RATINGS = "open";

const { RANKED_SOURCES, notableHere, pickedWorkNotable, ratingOf } = await import("../app/lib/notable-here.mjs");
const { createMapWorksHandler } = await import("../app/api/map/works/route.js");

test("Known for ranks by TMDB alone once the switch is on", () => {
  assert.deepEqual([...RANKED_SOURCES], ["tmdb"]);
  const films = [
    { work_id: "a", title: "IMDb only", imdb: 9, imdb_votes: 2_000_000, places: [{}] },
    { work_id: "b", title: "TMDB rated", tmdb: 8, tmdb_votes: 50_000, places: [{}] },
  ];
  assert.deepEqual(notableHere(films).map((film) => film.title), ["TMDB rated"]);
});

test("/api/map/works leaves IMDb, RT and Metacritic out", async () => {
  const GET = createMapWorksHandler({
    env: {},
    createReader: () => ({
      works: async () => [{
        work_id: "w", title: "T", kind: "film", place_count: 1,
        ratings: [{ source: "imdb", display: "8.0/10" }, { source: "tmdb", display: "7.9/10" }, { source: "metacritic", display: "70/100" }],
      }],
    }),
  });
  const body = await (await GET(new Request("https://x.local/api/map/works"))).json();
  assert.deepEqual(body.works[0].ratings.map((rating) => rating.source), ["tmdb"]);
});

test("a picked work still has a number when only TMDB is left", () => {
  const film = pickedWorkNotable({ id: "w", title: "Spectre" }, [{ position: [51.5, -0.12] }], [{ source: "tmdb", score: 65.71, votes: 11484 }]);
  assert.deepEqual(ratingOf(film), { source: "tmdb", score: 6.6, votes: 11484, fame: 11484 * 53 });
});
