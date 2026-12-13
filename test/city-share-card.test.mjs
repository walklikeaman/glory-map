import assert from "node:assert/strict";
import test from "node:test";

import { cityShareModel } from "../app/lib/city-share-card.mjs";

const poster = (name) => `https://image.tmdb.org/t/p/w92/${name}.jpg`;
const payload = (over = {}) => ({
  city: { slug: "london", name: "London", country: "UK", radius_km: 20, ...over.city },
  works: over.works ?? [
    { title: "Notting Hill", poster: poster("nh") },
    { title: "Paddington", poster: null },
    { title: "Skyfall", poster: "https://evil.example/x.jpg" },
    { title: "Love Actually", poster: poster("la") },
  ],
  page: { total: 1234, ...over.page },
});

test("the card names the city, counts what we hold and shows the posters it may fetch", () => {
  const model = cityShareModel(payload());
  assert.equal(model.name, "London");
  assert.equal(model.country, "UK");
  assert.equal(model.path, "/city/london");
  assert.equal(model.worksLine, "1,234 films and series to walk to");
  assert.deepEqual(model.posters, ["https://image.tmdb.org/t/p/w500/nh.jpg", "https://image.tmdb.org/t/p/w500/la.jpg"]);
  assert.equal(
    model.description,
    "1,234 films and series with places within 20 km of London: Notting Hill, Paddington, Skyfall and more.",
  );
});

test("at most eight poster candidates (the card draws five that load)", () => {
  const works = Array.from({ length: 8 }, (_, i) => ({ title: `W${i}`, poster: poster(`p${i}`) }));
  assert.equal(cityShareModel(payload({ works })).posters.length, 8);
});

test("an empty city says so; no city, no card", () => {
  const empty = cityShareModel(payload({ works: [], page: { total: 0 } }));
  assert.equal(empty.worksLine, "No films recorded here yet");
  assert.equal(empty.description, "No films recorded within 20 km of London yet.");
  assert.equal(cityShareModel(null), null);
  assert.equal(cityShareModel({ city: { name: "X" } }), null);
});
