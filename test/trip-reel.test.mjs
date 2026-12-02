import assert from "node:assert/strict";
import test from "node:test";

import {
  MAX_PHOTOS, TRIP_CARD, projectTrip, tripCardFileName, tripCardLayout, tripCardModel,
} from "../app/lib/trip-reel.mjs";

const MAR = Date.UTC(2026, 2, 5);
const NOV = Date.UTC(2026, 10, 20);
const marks = {
  visited: {
    a: { place: "Portobello Road", film: "Notting Hill", position: [51.515, -0.205], at: MAR },
    b: { place: "Kenwood House", film: "Notting Hill", position: [51.571, -0.167], at: MAR + 86400000 },
    c: { place: "Tower Bridge", film: "Spectre", position: [51.5055, -0.0754], at: NOV },
    d: { place: "Somewhere else", film: "Demo film", position: [40, 2], at: NOV + 1, demo: true },
  },
  want: { x: { place: "Never been", at: 1 } },
};

test("the card counts real check-ins only, in the order they were made", () => {
  const model = tripCardModel(marks);
  assert.equal(model.summary, "3 places · 2 films · Mar 2026 – Nov 2026");
  assert.deepEqual(model.points, [[51.515, -0.205], [51.571, -0.167], [51.5055, -0.0754]]);
  assert.equal(model.places[0].place, "Tower Bridge", "the list is newest first");
  assert.equal(model.places.some((entry) => entry.film === "Demo film"), false);
  assert.equal(model.more, 0);
  assert.match(model.shareText, /2 films were filmed: 3 places/);
});

test("nothing to show without a real check-in", () => {
  assert.equal(tripCardModel({ visited: {} }), null);
  assert.equal(tripCardModel({ visited: { d: marks.visited.d } }), null);
  assert.equal(tripCardModel(null), null);
});

test("one film, one month, and a long list", () => {
  const visited = Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`k${i}`, { place: `Place ${i}`, film: "Skyfall", at: MAR + i }]));
  const model = tripCardModel({ visited });
  assert.equal(model.summary, "9 places · 1 film · Mar 2026");
  assert.equal(model.places.length, 6);
  assert.equal(model.more, 3);
  assert.deepEqual(model.points, [], "visits without a position draw no shape");
  assert.match(model.shareText, /^I've stood where Skyfall was filmed: 9 places/);
});

test("only the reader's approved shots with a URL go on the card, three at most", () => {
  const shots = [
    { status: "pending", url: "https://s/p.jpg" },
    { status: "approved", url: "" },
    ...Array.from({ length: 5 }, (_, i) => ({ status: "approved", url: `https://s/${i}.jpg`, placeName: `P${i}` })),
  ];
  const { photos } = tripCardModel(marks, shots);
  assert.equal(photos.length, MAX_PHOTOS);
  assert.deepEqual(photos[0], { url: "https://s/0.jpg", place: "P0" });
});

test("the layout stacks header, shape, photos, list and footer without overlap", () => {
  for (const count of [0, 1, 3]) {
    const layout = tripCardLayout(count);
    assert.equal(layout.photos.length, count);
    const bottomOfShape = layout.shape.y + layout.shape.height;
    assert.ok(layout.shape.y >= layout.header.y + layout.header.height);
    const nextTop = count ? layout.photos[0].y : layout.list.y;
    assert.ok(bottomOfShape < nextTop);
    if (count) assert.ok(layout.photos[0].y + layout.photos[0].height < layout.list.y);
    assert.ok(layout.list.y + layout.list.height < layout.footer.y);
    assert.ok(layout.shape.height > 300);
    const last = layout.photos.at(-1);
    if (last) assert.ok(Math.abs(last.x + last.width - (TRIP_CARD.width - TRIP_CARD.margin)) < 0.001);
  }
});

test("the trip is fitted into its box, north up, and a single point sits in the middle", () => {
  const box = { x: 0, y: 0, width: 1000, height: 600 };
  const dots = projectTrip(tripCardModel(marks).points, box, 40);
  for (const dot of dots) {
    assert.ok(dot.x >= 40 - 1e-9 && dot.x <= 960 + 1e-9);
    assert.ok(dot.y >= 40 - 1e-9 && dot.y <= 560 + 1e-9);
  }
  assert.ok(dots[1].y < dots[0].y, "Kenwood is north of Portobello, so higher on the card");
  assert.ok(dots[2].x > dots[0].x, "Tower Bridge is east, so to the right");
  assert.deepEqual(projectTrip([[51.5, -0.1]], box), [{ x: 500, y: 300 }]);
  assert.deepEqual(projectTrip([[51.5, -0.1], [51.5, -0.1]], box), [{ x: 500, y: 300 }, { x: 500, y: 300 }]);
  assert.deepEqual(projectTrip([["x", 1]], box), []);
});

test("the file is named for the day", () => {
  assert.equal(tripCardFileName(new Date("2026-12-02T08:00:00Z")), "glorymap-film-trip-2026-12-02.jpg");
});
