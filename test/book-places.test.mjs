import assert from "node:assert/strict";
import test from "node:test";

import {
  BOOK_TYPES, WALKABLE_KINDS, bookCandidates, bookPairsQuery, bookRowFrom, walkablePlacesQuery,
} from "../app/lib/book-places.mjs";

const lit = (value) => ({ type: "literal", value: String(value) });
const uri = (id) => ({ type: "uri", value: `http://www.wikidata.org/entity/${id}` });
const pair = ({ book, title, article, place, placeName, links = 10, year }) => ({
  book: uri(book),
  bookLabel: lit(title),
  ...(article ? { article: { type: "uri", value: `https://en.wikipedia.org/wiki/${article}` } } : {}),
  place: uri(place),
  placeLabel: lit(placeName),
  links: lit(links),
  ...(year != null ? { year: lit(year) } : {}),
});

test("the pairs query asks for book types with a P840 place that has a point and no population", () => {
  const query = bookPairsQuery({ minSitelinks: 8 });
  for (const id of BOOK_TYPES) assert.match(query, new RegExp(`wd:${id}\\b`));
  assert.match(query, /wdt:P840 \?place/);
  assert.match(query, /FILTER\(\?links >= 8\)/);
  assert.match(query, /FILTER NOT EXISTS \{ \?place wdt:P1082 \[\] \}/);
  assert.match(bookPairsQuery({ minSitelinks: "x" }), /FILTER\(\?links >= 15\)/);
});

test("the walkable query asks only about valid place ids, standing and in a country", () => {
  const query = walkablePlacesQuery(["Q1", "bad", "Q22"]);
  assert.match(query, /VALUES \?place \{ wd:Q1 wd:Q22 \}/);
  for (const id of WALKABLE_KINDS) assert.match(query, new RegExp(`wd:${id}\\b`));
  assert.match(query, /wdt:P17 \[\]/);
  assert.match(query, /FILTER NOT EXISTS \{ \?place wdt:P576 \[\] \}/);
  assert.equal(walkablePlacesQuery(["nope"]), null);
});

test("bookCandidates keeps walkable places only, one book per item, most read first", () => {
  const books = bookCandidates([
    pair({ book: "Q6511", title: "Ulysses", article: "Ulysses_(novel)", place: "Q1", placeName: "Grafton Street", links: 84, year: 1922 }),
    pair({ book: "Q6511", title: "Ulysses", article: "Ulysses_(novel)", place: "Q2", placeName: "Davy Byrne's pub", links: 84, year: 1920 }),
    pair({ book: "Q6511", title: "Ulysses", article: "Ulysses_(novel)", place: "Q2", placeName: "Davy Byrne's pub", links: 84 }),
    pair({ book: "Q6511", title: "Ulysses", place: "Q9", placeName: "Dublin Bay", links: 84 }),
    pair({ book: "Q7", title: "Anne of Green Gables", place: "Q3", placeName: "Green Gables", links: 40, year: 1908 }),
    // Set only somewhere nobody walks to: not a candidate.
    pair({ book: "Q8", title: "Moby-Dick", place: "Q98", placeName: "Pacific Ocean", links: 90 }),
    // No English label: the label service answers with the Q-id.
    pair({ book: "Q10", title: "Q10", place: "Q3", placeName: "Green Gables", links: 30 }),
  ], ["Q1", "Q2", "Q3"]);
  assert.deepEqual(books, [
    { wikidata_id: "Q6511", title: "Ulysses", year: 1920, sitelinks: 84, places: [
      { wikidata_id: "Q1", name: "Grafton Street" },
      { wikidata_id: "Q2", name: "Davy Byrne's pub" },
    ] },
    { wikidata_id: "Q7", title: "Anne of Green Gables", year: 1908, sitelinks: 40, places: [{ wikidata_id: "Q3", name: "Green Gables" }] },
  ]);
});

test("bookRowFrom makes a book works row and refuses what is not one", () => {
  assert.deepEqual(bookRowFrom({ wikidata_id: "Q6511", title: "Ulysses", year: 1922 }), {
    wikidata_id: "Q6511", kind: "book", title: "Ulysses", title_norm: "ulysses", year: 1922, source: "wikidata",
  });
  assert.equal(bookRowFrom({ wikidata_id: "Q1", title: "Odyssey", year: -700 }).year, null);
  assert.equal(bookRowFrom({ wikidata_id: "nope", title: "X" }), null);
  assert.equal(bookRowFrom({ wikidata_id: "Q1", title: "  " }), null);
});
