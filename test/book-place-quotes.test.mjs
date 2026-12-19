import assert from "node:assert/strict";
import test from "node:test";

import {
  MIN_NAME_LENGTH, balanceQuotes, extractUrl, nameVariants, parseExtract, parsePlaceNames, parseSitelinks,
  placeNamesQuery, plotText, quotesForPlaces, revisionUrl, sentences, trimQuote,
} from "../app/lib/book-place-quotes.mjs";
import { MAX_QUOTE_WORDS } from "../app/lib/wikipedia-source.mjs";

const EXTRACT = [
  "The Master and Margarita is a novel.",
  "",
  "== Background ==",
  "Bulgakov lived near Patriarch's Ponds while writing it.",
  "",
  "== Plot ==",
  "=== Book One ===",
  "Two writers meet a stranger at Patriarch's Ponds. He predicts a death.",
  "Woland settles in the Bad Apartment at 302-bis Sadovaya Street.",
  "",
  "=== Book Two ===",
  "Margarita flies over Moscow.",
  "",
  "== Reception ==",
  "Critics praised the Alexander Garden scene.",
].join("\n");

test("plotText keeps the plot section and its subsections, nothing else", () => {
  const plot = plotText(EXTRACT);
  assert.match(plot, /stranger at Patriarch's Ponds/);
  assert.match(plot, /Margarita flies/);
  assert.doesNotMatch(plot, /Bulgakov lived/);
  assert.doesNotMatch(plot, /Critics praised/);
  assert.equal(plotText("No headings at all."), "");
});

test("plotText takes Synopsis, Plot summary and Setting as plot headings", () => {
  for (const heading of ["Synopsis", "Plot summary", "Setting", "Story"]) {
    assert.equal(plotText(`Intro.\n== ${heading} ==\nA walk to the bridge.\n== Notes ==\nx`), "A walk to the bridge.");
  }
});

test("sentences splits on end punctuation before a capital", () => {
  assert.deepEqual(sentences("He arrives. She leaves! Why? \"Go,\" he says."), ["He arrives.", "She leaves!", "Why?", "\"Go,\" he says."]);
});

test("plotText ignores a plot heading nested under another section", () => {
  const extract = "Intro.\n== Plot ==\nThey sail to Marseille.\n== Adaptations ==\n=== 1998 film ===\n==== Plot ====\nThe film moves to Venice.";
  assert.equal(plotText(extract), "They sail to Marseille.");
});

test("sentences keeps titles and initials inside their sentence", () => {
  assert.deepEqual(sentences("They meet at St. Paul's Cathedral at dawn. Mr. Bloom walks. J. Alfred waits."),
    ["They meet at St. Paul's Cathedral at dawn.", "Mr. Bloom walks.", "J. Alfred waits."]);
});

test("one-word Wikidata aliases are not used, our own one-word name is", () => {
  const plot = "City officials close the bank. They visit Skansen.";
  const quotes = quotesForPlaces(plot, [
    { key: "london", name: "City of London", names: ["The City"] },
    { key: "skansen", name: "Skansen" },
  ]);
  assert.equal(quotes.has("london"), false);
  assert.equal(quotes.get("skansen"), "They visit Skansen.");
});

test("nameVariants drops a leading The and what follows a comma or a bracket", () => {
  assert.deepEqual(nameVariants("The Pentagon"), ["The Pentagon", "Pentagon"]);
  assert.ok(nameVariants("National Library of Ireland").includes("National Library"));
  assert.ok(!nameVariants("Church of Our Saviour").includes("Church"));
  assert.ok(nameVariants("Notre-Dame de Paris").includes("Notre-Dame"));
  assert.deepEqual(nameVariants("125 Saffron Hill"), ["125 Saffron Hill", "Saffron Hill"]);
  assert.deepEqual(nameVariants("Mühlenstraße (Lübeck)"), ["Mühlenstraße (Lübeck)", "Mühlenstraße"]);
  assert.deepEqual(nameVariants("National Maternity Hospital, Dublin"), ["National Maternity Hospital, Dublin", "National Maternity Hospital"]);
  assert.ok(nameVariants("Ulm").every((variant) => variant.length >= MIN_NAME_LENGTH));
});

test("quotesForPlaces quotes the first sentence naming each place, through its other names", () => {
  const quotes = quotesForPlaces(plotText(EXTRACT), [
    { key: "a", name: "Patriarch Ponds", names: ["Patriarch's Ponds"] },
    { key: "b", name: "Bad apartment", names: ["Bad Apartment"] },
    { key: "c", name: "Alexander Garden" },
  ]);
  assert.equal(quotes.get("a"), "Two writers meet a stranger at Patriarch's Ponds.");
  assert.equal(quotes.get("b"), "Woland settles in the Bad Apartment at 302-bis Sadovaya Street.");
  // Named only in Reception, which is not the plot.
  assert.equal(quotes.has("c"), false);
});

test("quotesForPlaces matches whole words and keeps case", () => {
  const plot = "He hopes for heaven. They ride to Rohan's edge. The Shirehorse runs.";
  const quotes = quotesForPlaces(plot, [
    { key: "heaven", name: "Heaven" },
    { key: "shire", name: "The Shire" },
    { key: "rohan", name: "Rohan" },
  ]);
  assert.equal(quotes.has("heaven"), false);
  assert.equal(quotes.has("shire"), false);
  assert.equal(quotes.get("rohan"), "They ride to Rohan's edge.");
});

test("quotesForPlaces quotes one sentence once", () => {
  const quotes = quotesForPlaces("They walk from Grafton Street to Sandymount Strand.", [
    { key: "a", name: "Grafton Street" },
    { key: "b", name: "Sandymount Strand" },
  ]);
  assert.equal(quotes.size, 1);
});

test("trimQuote cuts a long sentence around the name, within the quote limit", () => {
  const words = Array.from({ length: 80 }, (_, i) => `w${i}`);
  words[2] = "Bastilleville";
  words[60] = "Bastille";
  const quote = trimQuote(words.join(" "), "Bastille");
  assert.match(quote, /Bastille(?!ville)/);
  assert.ok(quote.startsWith("… "));
  assert.ok(quote.replace(/…/g, "").trim().split(/\s+/).length <= MAX_QUOTE_WORDS);
  assert.equal(trimQuote("Short one at Bastille.", "Bastille"), "Short one at Bastille.");
});

test("extract and sitelink answers parse, missing pages are null", () => {
  assert.match(extractUrl("Ulysses (novel)"), /titles=Ulysses\+%28novel%29/);
  assert.deepEqual(
    parseExtract({ query: { pages: [{ title: "Ulysses (novel)", revisions: [{ revid: 7 }], extract: "x" }] } }),
    { title: "Ulysses (novel)", revision: 7, extract: "x" },
  );
  assert.equal(parseExtract({ query: { pages: [{ title: "Nope", missing: true }] } }), null);
  assert.equal(revisionUrl({ title: "Ulysses (novel)", revision: 7 }), "https://en.wikipedia.org/w/index.php?title=Ulysses_(novel)&oldid=7");
  const titles = parseSitelinks({ results: { bindings: [
    { item: { value: "http://www.wikidata.org/entity/Q6511" }, title: { value: "Ulysses (novel)" } },
  ] } });
  assert.equal(titles.get("Q6511"), "Ulysses (novel)");
});

test("place names come from labels, aliases and the article title in en or mul", () => {
  assert.match(placeNamesQuery(["Q1", "Q2"]), /VALUES \?item \{ wd:Q1 wd:Q2 \}/);
  assert.match(placeNamesQuery(["Q1"]), /"en", "mul"/);
  const names = parsePlaceNames({ results: { bindings: [
    { item: { value: "http://www.wikidata.org/entity/Q1" }, name: { value: "Patriarch's Ponds" } },
    { item: { value: "http://www.wikidata.org/entity/Q1" }, name: { value: "Patriarch's Ponds" } },
    { item: { value: "http://www.wikidata.org/entity/Q1" }, name: { value: "Patriarshiye Prudy" } },
  ] } });
  assert.deepEqual(names, { Q1: ["Patriarch's Ponds", "Patriarshiye Prudy"] });
});

test("balanceQuotes cuts a dangling quotation, keeping the name", () => {
  assert.equal(balanceQuotes('He goes to Davy Byrne\'s pub and muses: "Me.', "Davy Byrne's pub"), "He goes to Davy Byrne's pub and muses …");
  assert.equal(balanceQuotes('He says "go" at the Pier.', "Pier"), 'He says "go" at the Pier.');
  assert.equal(balanceQuotes('He says: "Meet at the Pier.', "Pier"), 'He says: "Meet at the Pier.');
});
