import assert from "node:assert/strict";
import test from "node:test";

import { createShotsHandlers } from "../app/api/shots/route.js";
import { ownShotLabel, ownShots } from "../app/lib/place-shots.mjs";

const USER = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const SHOT = "33333333-3333-4333-8333-333333333333";

const ROWS = [
  { id: "a", user_id: USER, status: "approved", kind: "recreation", place_name: " Notting Hill ", storage_path: `${USER}/a.jpg`, ai_checked_at: "x" },
  { id: "b", user_id: USER, status: "pending", kind: "photo", place_name: null, storage_path: `${USER}/b.jpg`, ai_checked_at: null },
  { id: "c", user_id: USER, status: "rejected", kind: "photo", storage_path: `${USER}/c.jpg` },
  { id: "d", user_id: OTHER, status: "approved", kind: "photo", storage_path: `${OTHER}/d.jpg` },
];

test("your shots: only your own, never rejected ones, with a plain label each", () => {
  const shots = ownShots(ROWS, USER);
  assert.deepEqual(shots.map((s) => s.id), ["a", "b"]);
  assert.equal(shots[0].placeName, "Notting Hill");
  assert.equal(shots[1].placeName, null);
  assert.deepEqual(ownShots(ROWS, null), []);
  assert.equal(ownShotLabel(shots[0]), "Shared · same view as the film");
  assert.equal(ownShotLabel({ status: "approved", kind: "photo" }), "Shared");
  assert.equal(ownShotLabel(shots[1]), "Being checked");
  assert.equal(ownShotLabel({ status: "pending", checked: true }), "Held back for a closer look");
});

function fakeStore(overrides = {}) {
  const calls = { deleted: [], removed: [], listedFor: null };
  return {
    calls,
    async getUser(token) { return token === "good" ? { id: USER } : null; },
    async listOwnShots(userId) { calls.listedFor = userId; return ROWS.filter((r) => r.user_id === userId && r.status !== "rejected"); },
    async signUrls(paths) { return Object.fromEntries(paths.filter((p) => !p.endsWith("b.jpg")).map((p) => [p, `https://signed/${p}`])); },
    async getOwnShot(id, userId) { return id === SHOT && userId === USER ? { id: SHOT, user_id: USER, storage_path: `${USER}/${SHOT}.jpg` } : null; },
    async deleteShot(id) { calls.deleted.push(id); },
    async removeObject(path) { calls.removed.push(path); },
    ...overrides,
  };
}

const req = (url, { token = "good", method = "GET" } = {}) => new Request(`http://x${url}`, {
  method, headers: token ? { authorization: `Bearer ${token}` } : {},
});

test("the list of your shots needs a sign-in and hides the storage path", async () => {
  const store = fakeStore();
  const { GET } = createShotsHandlers({ env: {}, store });
  assert.equal((await GET(req("/api/shots?mine=1", { token: null }))).status, 401);
  assert.equal((await GET(req("/api/shots?mine=1", { token: "bad" }))).status, 401);
  const body = await (await GET(req("/api/shots?mine=1"))).json();
  assert.equal(store.calls.listedFor, USER);
  assert.deepEqual(body.shots.map((s) => s.id), ["a"], "a shot whose file cannot be signed drops out");
  assert.equal(body.shots[0].url, `https://signed/${USER}/a.jpg`);
  assert.equal("storagePath" in body.shots[0], false);

  const failing = createShotsHandlers({ env: {}, logError: () => {}, store: fakeStore({ async listOwnShots() { throw new Error("db"); } }) });
  assert.equal((await failing.GET(req("/api/shots?mine=1"))).status, 502);
});

test("you can delete your own shot, row first, then its file; nobody else's", async () => {
  const store = fakeStore();
  const { DELETE } = createShotsHandlers({ env: {}, store });
  assert.equal((await DELETE(req(`/api/shots?id=${SHOT}`, { method: "DELETE", token: null }))).status, 401);
  assert.equal((await DELETE(req("/api/shots?id=nope", { method: "DELETE" }))).status, 400);
  assert.equal((await DELETE(req(`/api/shots?id=${OTHER}`, { method: "DELETE" }))).status, 404);
  assert.deepEqual(store.calls.deleted, []);

  const ok = await DELETE(req(`/api/shots?id=${SHOT.toUpperCase()}`, { method: "DELETE" }));
  assert.equal(ok.status, 200);
  assert.deepEqual(await ok.json(), { removed: SHOT });
  assert.deepEqual(store.calls.deleted, [SHOT]);
  assert.deepEqual(store.calls.removed, [`${USER}/${SHOT}.jpg`]);
});

test("a delete that fails on the row keeps the file and says so", async () => {
  const store = fakeStore({ async deleteShot() { throw new Error("db"); } });
  const { DELETE } = createShotsHandlers({ env: {}, logError: () => {}, store });
  assert.equal((await DELETE(req(`/api/shots?id=${SHOT}`, { method: "DELETE" }))).status, 502);
  assert.deepEqual(store.calls.removed, []);
  assert.equal((await createShotsHandlers({ env: {}, store: null }).DELETE(req(`/api/shots?id=${SHOT}`, { method: "DELETE" }))).status, 503);
});
