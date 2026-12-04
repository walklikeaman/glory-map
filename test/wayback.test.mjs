import assert from "node:assert/strict";
import test from "node:test";

import { lensFor, lensNote, releaseDate, waybackLayer, waybackReleases } from "../app/lib/wayback.mjs";
import { createWaybackHandler } from "../app/api/wayback/route.js";

const config = {
  119: { itemTitle: "World Imagery (Wayback 2020-10-14)" },
  10: { itemTitle: "World Imagery (Wayback 2014-02-20)" },
  13161: { itemTitle: "World Imagery (Wayback 2016-12-07)" },
  64776: { itemTitle: "World Imagery (Wayback 2023-08-31)" },
  999: { itemTitle: "World Imagery (no date)" },
  abc: { itemTitle: "World Imagery (Wayback 2015-01-01)" },
};

test("releases are read from the config, dated and oldest first; undated rows are left out", () => {
  assert.deepEqual(waybackReleases(config), [
    { id: 10, date: "2014-02-20" },
    { id: 13161, date: "2016-12-07" },
    { id: 119, date: "2020-10-14" },
    { id: 64776, date: "2023-08-31" },
  ]);
  assert.deepEqual(waybackReleases(null), []);
});

const releases = waybackReleases(config);

test("the lens shows the newest release at or before the end of the work's year", () => {
  assert.deepEqual(lensFor(releases, 2016), { available: true, release: { id: 13161, date: "2016-12-07" } });
  assert.deepEqual(lensFor(releases, 2019), { available: true, release: { id: 13161, date: "2016-12-07" } });
  assert.deepEqual(lensFor(releases, 2014), { available: true, release: { id: 10, date: "2014-02-20" } });
  assert.deepEqual(lensFor(releases, "2024"), { available: true, release: { id: 64776, date: "2023-08-31" } });
});

test("a work from before the archive gets no imagery and the reason, never a silent 2014", () => {
  assert.deepEqual(lensFor(releases, 1999), { available: false, reason: "before_archive", firstYear: 2014 });
  assert.equal(lensNote(lensFor(releases, 1999), 1999), "The satellite archive starts in 2014, so it cannot show this place in 1999.");
  assert.equal(lensFor(releases, null).reason, "no_year");
  assert.equal(lensFor(releases, "soon").reason, "no_year");
  assert.equal(lensFor([], 2016).reason, "no_archive");
});

test("the label is the release date actually shown, not the year asked for", () => {
  assert.equal(releaseDate({ date: "2016-12-07" }), "7 Dec 2016");
  assert.match(lensNote(lensFor(releases, 2019), 2019), /published it on 7 Dec 2016, the closest to 2019 without going past it/);
});

test("a release becomes a raster layer from the Wayback tiles, credited to Esri", () => {
  const layer = waybackLayer({ id: 13161, date: "2016-12-07" });
  assert.equal(layer.id, "wayback-13161");
  assert.equal(layer.url, "https://wayback.maptiles.arcgis.com/arcgis/rest/services/World_Imagery/WMTS/1.0.0/default028mm/MapServer/tile/13161/{z}/{y}/{x}");
  assert.match(layer.attribution, /Esri/);
  assert.equal(layer.vector, undefined);
  assert.equal(waybackLayer(null), null);
});

test("the route answers the trimmed release list, cached; a failed read is 502 uncached", async () => {
  const ok = await createWaybackHandler({ fetchImpl: async () => new Response(JSON.stringify(config), { status: 200 }) })();
  assert.equal(ok.status, 200);
  assert.equal((await ok.json()).releases.length, 4);
  assert.match(ok.headers.get("cache-control"), /s-maxage=86400/);

  const down = await createWaybackHandler({ fetchImpl: async () => new Response("no", { status: 503 }), logError: () => {} })();
  assert.equal(down.status, 502);
  assert.equal(down.headers.get("cache-control"), "no-store");

  const empty = await createWaybackHandler({ fetchImpl: async () => new Response("{}", { status: 200 }), logError: () => {} })();
  assert.equal(empty.status, 502);
});
