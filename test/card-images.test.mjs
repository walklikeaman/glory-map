import assert from "node:assert/strict";
import test from "node:test";

import { drawableImage, drawableImages } from "../app/lib/card-images.mjs";

const fake = (types) => async (url) => {
  const type = types[url];
  if (type === "throw") throw new Error("offline");
  return { ok: type !== 404, headers: new Headers(type && type !== 404 ? { "content-type": type } : {}) };
};

test("only JPEG and PNG that answer are drawn, in order, up to max", async () => {
  const fetchImpl = fake({ a: "image/jpeg", b: "image/webp", c: 404, d: "throw", e: "image/png", f: "image/jpeg" });
  assert.deepEqual(await drawableImages(["a", "b", "c", "d", "e", "f"], { max: 2, fetchImpl }), ["a", "e"]);
  assert.deepEqual(await drawableImages(null, { fetchImpl }), []);
  assert.equal(await drawableImage("b", { fetchImpl }), null);
  assert.equal(await drawableImage(null, { fetchImpl }), null);
  assert.equal(await drawableImage("f", { fetchImpl }), "f");
});
