import assert from "node:assert/strict";
import test from "node:test";

import { candidatesFromBindings, workRowFrom } from "../app/lib/country-works.mjs";
import {
  WORK_LABEL_LANGUAGES, isBareQid, pickWorkTitle, titlesFromBindings, titlesQuery,
} from "../app/lib/work-title.mjs";

test("a bare Q-id is never a title", () => {
  assert.equal(isBareQid("Q21028900"), true);
  assert.equal(isBareQid(" Q42 "), true);
  assert.equal(isBareQid("Q-Force"), false);
  assert.equal(isBareQid("Q"), false);
  assert.equal(pickWorkTitle({ label: "Q21028900" }), null);
});

test("article first, then the label, then the official title", () => {
  assert.equal(pickWorkTitle({ article: "Homeland (TV series)", label: "Homeland", officialTitle: "x" }), "Homeland");
  assert.equal(pickWorkTitle({ label: "La caja de problemas", officialTitle: "La caja" }), "La caja de problemas");
  assert.equal(pickWorkTitle({ label: "Q21028900", officialTitle: "La caja de problemas" }), "La caja de problemas");
  // A title search can't fold (Hebrew, Cyrillic) is skipped, as the ingest always did.
  assert.equal(pickWorkTitle({ label: "שטיסל", officialTitle: "Shtisel" }), "Shtisel");
  assert.equal(pickWorkTitle({ label: "Брат" }), null);
  assert.equal(pickWorkTitle({ label: "Q1", officialTitle: ["Брат", "Brat"] }), "Brat");
  assert.equal(pickWorkTitle({}), null);
});

test("the ingest no longer turns a label the service filled with the Q-id into a title", () => {
  const binding = (extra) => ({
    item: { value: "http://www.wikidata.org/entity/Q21028900" },
    type: { value: "http://www.wikidata.org/entity/Q11424" },
    tmdbMovie: { value: "403014" },
    itemLabel: { value: "Q21028900" },
    ...extra,
  });
  assert.equal(workRowFrom(candidatesFromBindings([binding({})])[0]), null);
  const row = workRowFrom(candidatesFromBindings([binding({ officialTitles: { value: "Брат\u241ELa caja de problemas" } })])[0]);
  assert.equal(row.title, "La caja de problemas");
  assert.equal(row.title_norm, "la caja de problemas");
});

test("the repair query asks many languages and reads one title per item", () => {
  const query = titlesQuery(["Q1", "Q2", "nope"]);
  assert.match(query, /VALUES \?item \{ wd:Q1 wd:Q2 \}/);
  assert.match(query, /GROUP_CONCAT\(DISTINCT STR\(\?ot\)/);
  assert.ok(query.includes(WORK_LABEL_LANGUAGES));
  assert.match(WORK_LABEL_LANGUAGES, /^en,mul,/);
  const titles = titlesFromBindings([
    { item: { value: "http://www.wikidata.org/entity/Q1" }, itemLabel: { value: "Q1" } },
    { item: { value: "http://www.wikidata.org/entity/Q1" }, itemLabel: { value: "Q1" }, officialTitles: { value: "Фильм\u241ELe Film" } },
    { item: { value: "http://www.wikidata.org/entity/Q2" }, itemLabel: { value: "Q2" } },
    { item: { value: "http://www.wikidata.org/entity/Q3" }, itemLabel: { value: "Q3" }, article: { value: "Some Film (2004 film)" } },
  ]);
  assert.deepEqual([...titles], [["Q1", "Le Film"], ["Q3", "Some Film"]]);
});
