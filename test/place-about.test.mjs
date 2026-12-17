import assert from "node:assert/strict";
import test from "node:test";

import { aboutQuery, fetchAbout, MAX_ALSO_FILMED, parseAbout, pickAlsoFilmed, wikidataYear } from "../app/lib/place-about.mjs";

const lit = (value) => ({ type: "literal", value });
const item = (id) => ({ type: "uri", value: `http://www.wikidata.org/entity/${id}` });
const row = (p, extra) => ({ p: lit(p), ...extra });

test("aboutQuery asks about one Q-id and refuses anything else", () => {
  const query = aboutQuery("Q83125");
  assert.match(query, /VALUES \?item \{ wd:Q83125 \}/);
  for (const prop of ["P31", "P84", "P149", "P1435", "P915"]) assert.match(query, new RegExp(`wdt:${prop}`));
  for (const prop of ["P571", "P1619"]) assert.match(query, new RegExp(`p:${prop}/psv:${prop}`));
  assert.match(query, /GROUP BY \?v ORDER BY DESC\(\?date\) LIMIT 60/);
  assert.equal(aboutQuery("Q1 } ; DROP"), null);
  assert.equal(aboutQuery(null), null);
});

test("wikidataYear reads AD and BC years and nothing else", () => {
  assert.equal(wikidataYear("1894-06-30T00:00:00Z"), "1894");
  assert.equal(wikidataYear("-0070-01-01T00:00:00Z"), "70 BC");
  assert.equal(wikidataYear("0080-01-01T00:00:00Z"), "80");
  assert.equal(wikidataYear("t12345"), null);
  assert.equal(wikidataYear(undefined), null);
});

test("wikidataYear prints a decade or century claim as one, never as an exact year", () => {
  assert.equal(wikidataYear("1801-01-01T00:00:00Z", "7"), "19th century");
  assert.equal(wikidataYear("1800-01-01T00:00:00Z", "7"), "18th century");
  assert.equal(wikidataYear("1880-01-01T00:00:00Z", "8"), "1880s");
  assert.equal(wikidataYear("1894-06-30T00:00:00Z", "11"), "1894");
  assert.equal(wikidataYear("-0200-01-01T00:00:00Z", "7"), "2nd century BC");
  assert.equal(wikidataYear("1000-01-01T00:00:00Z", "6"), null);
});

test("parseAbout prints facts in order, each linked to its statement", () => {
  const { facts } = parseAbout([
    row("P1435", { v: item("Q1"), vLabel: lit("Grade I listed building") }),
    row("P31", { v: item("Q2"), vLabel: lit("suspension bridge") }),
    row("P31", { v: item("Q3"), vLabel: lit("road bridge") }),
    row("P31", { v: item("Q4"), vLabel: lit("bascule bridge") }),
    row("P84", { v: item("Q5"), vLabel: lit("Horace Jones") }),
    row("P571", { date: lit("1894-01-01T00:00:00Z"), prec: lit("9") }),
    row("P571", { date: lit("1886-01-01T00:00:00Z"), prec: lit("9") }),
    // A coarser claim loses to an exact year even though it is earlier.
    row("P571", { date: lit("1801-01-01T00:00:00Z"), prec: lit("7") }),
    // No English label: the label service hands back the Q-id, which is not printed.
    row("P149", { v: item("Q6"), vLabel: lit("Q6") }),
  ], { qid: "Q83125" });
  assert.deepEqual(facts.map((fact) => [fact.label, fact.value]), [
    ["What it is", "suspension bridge, road bridge"],
    ["Architect", "Horace Jones"],
    ["Built", "1886"],
    ["Heritage status", "Grade I listed building"],
  ]);
  assert.equal(facts[1].source, "https://www.wikidata.org/wiki/Q83125#P84");
  const listed = parseAbout(["A", "B", "C", "D", "E"].map((name, i) => row("P1435", { v: item(`Q${i + 1}`), vLabel: lit(name) })), { qid: "Q1" });
  assert.equal(listed.facts[0].value, "A, B, C");
});

test("parseAbout lists every work once, newest first, with its Q-id", () => {
  const { alsoFilmed } = parseAbout([
    row("P915", { v: item("Q11"), vLabel: lit("Mission: Impossible"), date: lit("1996-05-22T00:00:00Z") }),
    row("P915", { v: item("Q10"), vLabel: lit("Paddington 2"), date: lit("2017-11-05T00:00:00Z") }),
    row("P915", { v: item("Q10"), vLabel: lit("Paddington 2"), date: lit("2017-12-01T00:00:00Z") }),
    row("P915", { v: item("Q12"), vLabel: lit("Sherlock Holmes") }),
    row("P915", { v: item("Q13"), vLabel: lit("Q13") }),
  ], { qid: "Q83125" });
  assert.deepEqual(alsoFilmed, [
    { qid: "Q10", title: "Paddington 2", year: "2017", url: "https://www.wikidata.org/wiki/Q10" },
    { qid: "Q11", title: "Mission: Impossible", year: "1996", url: "https://www.wikidata.org/wiki/Q11" },
    { qid: "Q12", title: "Sherlock Holmes", year: null, url: "https://www.wikidata.org/wiki/Q12" },
  ]);
  assert.deepEqual(parseAbout([], { qid: "nope" }), { facts: [], alsoFilmed: [] });
});

test("pickAlsoFilmed drops what the page lists, links what we hold, and caps the list", () => {
  const works = [
    { qid: "Q10", title: "Harry Potter and the Sorcerer's Stone", year: "2001", url: "wd/Q10" },
    { qid: "Q11", title: "Mission: Impossible", year: "1996", url: "wd/Q11" },
    { qid: "Q12", title: "Sherlock Holmes", year: "2009", url: "wd/Q12" },
    { qid: "Q13", title: "Spectre", year: "2015", url: "wd/Q13" },
  ];
  const catalog = new Map([
    ["Q10", { id: "w-potter", title: "Harry Potter and the Philosopher's Stone", year: 2001 }],
    ["Q11", { id: "w-mi", title: "Mission: Impossible", year: 1996 }],
  ]);
  const picked = pickAlsoFilmed(works, {
    listedIds: ["w-potter"],
    listedTitles: ["sherlock holmes "],
    catalog,
    workPath: (work) => `/work/${work.id}`,
  });
  assert.deepEqual(picked.map((work) => [work.title, work.url, work.internal]), [
    ["Mission: Impossible", "/work/w-mi", true],
    ["Spectre", "wd/Q13", false],
  ]);
  const many = Array.from({ length: 20 }, (_, i) => ({ qid: `Q${i}`, title: `Film ${i}`, year: null, url: `wd/${i}` }));
  assert.equal(pickAlsoFilmed(many).length, MAX_ALSO_FILMED);
});

test("fetchAbout throws on a refused answer and returns the bindings otherwise", async () => {
  const bindings = [row("P84", { vLabel: lit("X") })];
  let seen;
  const ok = await fetchAbout("Q1", {
    endpoint: "https://query.example/sparql",
    userAgent: "test",
    fetchImpl: async (url, init) => { seen = { url, init }; return { ok: true, json: async () => ({ results: { bindings } }) }; },
  });
  assert.deepEqual(ok, bindings);
  assert.match(seen.url, /^https:\/\/query\.example\/sparql\?query=/);
  assert.equal(seen.init.headers["User-Agent"], "test");
  await assert.rejects(fetchAbout("Q1", { endpoint: "x", fetchImpl: async () => ({ ok: false, status: 429 }) }), /429/);
  assert.equal(await fetchAbout("bad", { endpoint: "x", fetchImpl: async () => { throw new Error("asked"); } }), null);
});
