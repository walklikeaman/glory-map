import assert from "node:assert/strict";
import test from "node:test";

import {
  beatText,
  characterNames,
  charactersQuery,
  followableCharacters,
  followStops,
  mentions,
  nameKeys,
} from "../app/lib/trail-characters.mjs";
import { createCharactersHandler } from "../app/api/characters/route.js";
import { trailStops } from "../app/lib/story-trail.mjs";

const bindings = (names) => names.map((value) => ({ name: { value } }));

test("the query asks for a work's characters and its cast's roles, and refuses anything but a Q-id", () => {
  const query = charactersQuery("Q4941");
  assert.match(query, /wd:Q4941 wdt:P674/);
  assert.match(query, /pq:P453/);
  assert.match(query, /pq:P4633/);
  assert.equal(charactersQuery("Q4941 } DELETE"), null);
  assert.equal(charactersQuery(""), null);
  assert.equal(charactersQuery(undefined), null);
});

test("names are cleaned: cameos, lower-case and repeats go", () => {
  assert.deepEqual(
    characterNames(bindings(["James Bond", "self", "Himself", "james bond", " Eve  Moneypenny ", "a waiter", "M", ""])),
    ["James Bond", "Eve Moneypenny", "M"],
  );
  assert.deepEqual(characterNames(null), []);
});

test("a shared surname does not name anyone; a first name that is a common word does not either", () => {
  const keys = nameKeys(["Harry Potter", "James Potter", "Lily Potter", "Ron Weasley", "Mark Darcy", "M"]);
  assert.deepEqual(keys.get("Harry Potter"), ["Harry Potter", "Harry"]);
  assert.deepEqual(keys.get("Ron Weasley"), ["Ron Weasley", "Ron", "Weasley"]);
  assert.deepEqual(keys.get("Mark Darcy"), ["Mark Darcy", "Darcy"]);
  assert.deepEqual(keys.get("M"), ["M"]);
});

test("the citation is not part of the plot line", () => {
  const beat = "\"Harry subsequently purchases school supplies with Hagrid at Diagon Alley,\" (Wikipedia, Harry Potter and the Philosopher's Stone (film))";
  assert.equal(beatText(beat), "\"Harry subsequently purchases school supplies with Hagrid at Diagon Alley,\"");
  const keys = nameKeys(["Hermione Granger", "Harry Potter"]);
  assert.equal(mentions("\"Dumbledore arrives.\" (Wikipedia, Harry Potter and the Philosopher's Stone (film))", keys.get("Harry Potter")), false);
  assert.equal(mentions(beat, keys.get("Harry Potter")), true);
});

test("a name is matched on word edges and by case, possessive included", () => {
  assert.equal(mentions("A tragic accident in Gotham", ["Dent"]), false);
  assert.equal(mentions("His testimony enables Dent to apprehend", ["Dent"]), true);
  assert.equal(mentions("due to a public inquiry into M's handling", ["M"]), true);
  assert.equal(mentions("Many miles away", ["M"]), false);
  assert.equal(mentions("the bond market", ["Bond"]), false);
  assert.equal(mentions(null, ["Bond"]), false);
});

const stops = [
  { sequence_index: 1, place: "Istanbul", plot_beat: "\"In Istanbul, MI6 agents James Bond and Eve Moneypenny pursue mercenary Patrice,\" (Wikipedia, Skyfall)" },
  { sequence_index: 2, place: "Vauxhall Cross", plot_beat: "\"M receives a taunting computer message moments before the MI6 building explodes.\" (Wikipedia, Skyfall)" },
  { sequence_index: 3, place: "Shanghai", plot_beat: "\"Bond follows Patrice to Shanghai\" (Wikipedia, Skyfall)" },
  { sequence_index: 4, place: "Whitehall", plot_beat: "\"Silva escapes and goes after M at a hearing\" (Wikipedia, Skyfall)" },
  { sequence_index: 5, place: "Glencoe", plot_beat: "\"Bond takes M to Skyfall\" (Wikipedia, Skyfall)" },
  // A scene the reader has not reached: it never carries a beat.
  { sequence_index: 6, place: "Later", plot_beat: null },
];
const cast = ["James Bond", "Eve Moneypenny", "M", "Patrice", "Raoul Silva", "Q"];

test("only characters named in two or more visible stops are offered, most stops first", () => {
  assert.deepEqual(followableCharacters(stops, cast), [
    { name: "James Bond", count: 3 },
    { name: "M", count: 3 },
    { name: "Patrice", count: 2 },
  ]);
  assert.deepEqual(followableCharacters(stops, cast, { max: 1 }), [{ name: "James Bond", count: 3 }]);
  assert.deepEqual(followableCharacters(stops, []), []);
  assert.deepEqual(followableCharacters([], cast), []);
});

test("following narrows the trail to that character, in story order; an unknown name keeps it whole", () => {
  assert.deepEqual(followStops(stops, "James Bond", cast).map((stop) => stop.sequence_index), [1, 3, 5]);
  assert.deepEqual(followStops(stops, "M", cast).map((stop) => stop.sequence_index), [2, 4, 5]);
  assert.equal(followStops(stops, "Nobody", cast).length, stops.length);
  assert.equal(followStops(stops, null, cast).length, stops.length);
});

test("a trail stop carries its scene's plot line, so it can be followed", () => {
  const places = new Map([["istanbul", { id: "p1", name: "Istanbul", lat: 41, lng: 29 }]]);
  const [stop] = trailStops([{ sequence_index: 1, place_norm: "istanbul", plot_beat: "Bond arrives" }], places);
  assert.equal(stop.plot_beat, "Bond arrives");
  const [hidden] = trailStops([{ sequence_index: 2, place_norm: "istanbul" }], places);
  assert.equal(hidden.plot_beat, null);
});

test("the route answers the names, cached; a bad id is 400 and a failed read 502", async () => {
  let asked;
  const handler = createCharactersHandler({
    fetchImpl: async (url) => {
      asked = String(url);
      return new Response(JSON.stringify({ results: { bindings: bindings(["James Bond", "self"]) } }), { status: 200 });
    },
  });
  const ok = await handler(new Request("http://x/api/characters?qid=Q4941"));
  assert.equal(ok.status, 200);
  assert.deepEqual(await ok.json(), { names: ["James Bond"] });
  assert.match(ok.headers.get("cache-control"), /s-maxage=86400/);
  assert.match(asked, /wdt%3AP674/);

  assert.equal((await handler(new Request("http://x/api/characters?qid=nope"))).status, 400);

  const failing = createCharactersHandler({ fetchImpl: async () => new Response("busy", { status: 429 }), logError: () => {} });
  const failed = await failing(new Request("http://x/api/characters?qid=Q4941"));
  assert.equal(failed.status, 502);
  assert.equal(failed.headers.get("cache-control"), "no-store");
});
