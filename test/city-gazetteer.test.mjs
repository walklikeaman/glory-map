import assert from "node:assert/strict";
import test from "node:test";

import { cityAt } from "../app/lib/city-gazetteer.mjs";

test("cityAt finds the disc that holds a point, and only within its radius", () => {
  assert.equal(cityAt(51.5089, -0.1241)?.slug, "london");
  assert.equal(cityAt("51.5089", "-0.1241")?.slug, "london");
  // ~25 km north of the London anchor is outside every disc.
  assert.equal(cityAt(51.73, -0.1241), null);
  assert.equal(cityAt(null, 0), null);
  assert.equal(cityAt("x", 1), null);
});
