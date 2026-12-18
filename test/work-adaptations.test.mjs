import assert from "node:assert/strict";
import test from "node:test";

import {
  ADAPTATION_TYPES, MAX_ADAPTATIONS, adaptationsQuery, fetchAdaptations, linkAdaptations, parseAdaptations,
} from "../app/lib/work-adaptations.mjs";

const lit = (value) => ({ type: "literal", value: String(value) });
const item = (id) => ({ type: "uri", value: `http://www.wikidata.org/entity/${id}` });

test("the query asks both ways about one Q-id, adaptations typed and grouped", () => {
  const query = adaptationsQuery("Q102438");
  assert.match(query, /wd:Q102438 wdt:P144 \?v/);
  assert.match(query, /\?v wdt:P144 wd:Q102438 ; wdt:P31 \?type/);
  for (const id of ADAPTATION_TYPES) assert.match(query, new RegExp(`wd:${id}\\b`));
  assert.match(query, /GROUP BY \?v\s*\}/);
  assert.match(query, /wikibase:language "en,mul"/);
  assert.equal(adaptationsQuery("Q1 }"), null);
});

test("parseAdaptations groups a source's settings and sorts adaptations newest first", () => {
  const parsed = parseAdaptations([
    { p: lit("based_on"), v: item("Q43361"), vLabel: lit("Harry Potter and the Philosopher's Stone"), setting: item("Q84"), settingLabel: lit("London") },
    { p: lit("based_on"), v: item("Q43361"), vLabel: lit("Harry Potter and the Philosopher's Stone"), setting: item("Q1"), settingLabel: lit("King's Cross") },
    { p: lit("based_on"), v: item("Q43361"), vLabel: lit("Harry Potter and the Philosopher's Stone"), setting: item("Q1"), settingLabel: lit("King's Cross") },
    { p: lit("adaptation"), v: item("Q10"), vLabel: lit("Old film"), year: lit(1967) },
    { p: lit("adaptation"), v: item("Q11"), vLabel: lit("New film"), year: lit(2003) },
    { p: lit("adaptation"), v: item("Q12"), vLabel: lit("No year") },
    { p: lit("adaptation"), v: item("Q13"), vLabel: lit("Q13") },
  ]);
  assert.deepEqual(parsed.basedOn, [{
    qid: "Q43361", title: "Harry Potter and the Philosopher's Stone", url: "https://www.wikidata.org/wiki/Q43361",
    settings: [{ qid: "Q84", name: "London" }, { qid: "Q1", name: "King's Cross" }],
  }]);
  assert.deepEqual(parsed.adaptations.map((a) => [a.qid, a.year]), [["Q11", 2003], ["Q10", 1967], ["Q12", null]]);
  assert.deepEqual(parseAdaptations(undefined), { basedOn: [], adaptations: [] });
});

test("linkAdaptations links what we hold, keeps only settings on our map and adaptations we hold", () => {
  const parsed = {
    basedOn: [{ qid: "Q43361", title: "The book", url: "wd/Q43361", settings: [{ qid: "Q84", name: "London" }, { qid: "Q1", name: "kings cross" }] }],
    adaptations: [
      { qid: "Q11", title: "Held film", year: 2001, url: "wd/Q11" },
      { qid: "Q12", title: "A parody", year: 2010, url: "wd/Q12" },
    ],
  };
  const linked = linkAdaptations(parsed, {
    works: new Map([["Q43361", { id: "b1" }], ["Q11", { id: "f1" }]]),
    places: new Map([["Q1", { id: "p1", name: "King's Cross station" }]]),
    workPath: (row) => `/work/${row.id}`,
    placePath: (row) => `/place/${row.id}`,
  });
  assert.deepEqual(linked.basedOn, [{
    qid: "Q43361", title: "The book", url: "/work/b1", internal: true,
    settings: [{ qid: "Q1", name: "King's Cross station", url: "/place/p1" }],
  }]);
  assert.deepEqual(linked.adaptations.map((a) => [a.title, a.url]), [["Held film", "/work/f1"]]);
  // Same-titled sources (the novel and the musical): the one we hold stands for both.
  const twins = linkAdaptations({ basedOn: [
    { qid: "Q1", title: "Les Misérables", url: "wd/Q1", settings: [] },
    { qid: "Q2", title: "Les Misérables", url: "wd/Q2", settings: [] },
  ], adaptations: [] }, { works: new Map([["Q1", { id: "b" }]]), workPath: (row) => `/work/${row.id}` });
  assert.deepEqual(twins.basedOn.map((s) => s.qid), ["Q1"]);
  // A source we do not hold still shows, linked to Wikidata.
  assert.equal(linkAdaptations(parsed).basedOn[0].internal, false);
  const many = { basedOn: [], adaptations: Array.from({ length: 30 }, (_, i) => ({ qid: `Q${i}`, title: `F${i}`, year: null, url: "x" })) };
  const works = new Map(many.adaptations.map((a) => [a.qid, { id: a.qid }]));
  assert.equal(linkAdaptations(many, { works, workPath: (row) => `/work/${row.id}` }).adaptations.length, MAX_ADAPTATIONS);
});

test("fetchAdaptations throws on a refused answer and skips a bad Q-id", async () => {
  await assert.rejects(fetchAdaptations("Q1", { endpoint: "x", fetchImpl: async () => ({ ok: false, status: 503 }) }), /503/);
  assert.equal(await fetchAdaptations("bad", { endpoint: "x", fetchImpl: async () => { throw new Error("asked"); } }), null);
  const bindings = [{ p: lit("adaptation") }];
  assert.deepEqual(await fetchAdaptations("Q1", { endpoint: "x", fetchImpl: async () => ({ ok: true, json: async () => ({ results: { bindings } }) }) }), bindings);
});
