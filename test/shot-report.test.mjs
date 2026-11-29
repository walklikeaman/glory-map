import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { createReportHandler } from "../app/api/shots/report/route.js";
import { moderationPrompt } from "../app/lib/shot-moderation.mjs";
import {
  REPORT_REASONS, createReportLimiter, reportMessage, reportPromptLine, validateReport,
} from "../app/lib/shot-report.mjs";

const ID = "33333333-3333-4333-8333-333333333333";
const OWNER = "owner-1";
const READER = "reader-1";

function fakeStore(over = {}) {
  const calls = { updates: [], removed: [] };
  const store = {
    async getUser(token) { return token === "good" ? { id: READER } : token === "own" ? { id: OWNER } : null; },
    async getShotForReport(id) { return id === ID ? { id: ID, user_id: OWNER, status: "approved", storage_path: `u/${ID}.jpg` } : null; },
    async updateShot(id, patch) { calls.updates.push(patch); },
    async downloadShot() { return new Uint8Array([1, 2, 3]); },
    async removeObject(path) { calls.removed.push(path); },
    async countCheckedSince() { return 0; },
    ...over,
  };
  return { store, calls };
}

const ask = (handler, body, token = "good") => handler(new Request("http://x/api/shots/report", {
  method: "POST",
  headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
  body: JSON.stringify(body),
}));

function handlerWith({ verdict = "approve", key = "k", store, limiter } = {}) {
  const seen = {};
  const handler = createReportHandler({
    env: key ? { ANTHROPIC_API_KEY: key } : {},
    store,
    limiter,
    moderate: async (input) => { seen.extra = input.extra; return { verdict, reason: "Looks like a street." }; },
    now: () => new Date("2026-11-29T10:00:00Z"),
    logError: () => {},
  });
  return { handler, seen };
}

test("a report names a shot and one of our reasons", () => {
  assert.deepEqual(validateReport({ id: ID.toUpperCase(), reason: "privacy" }), { value: { id: ID, reason: "privacy" } });
  assert.equal(validateReport({ id: "x", reason: "privacy" }).error, "Unknown shot");
  assert.equal(validateReport({ id: ID, reason: "toString" }).error, "Pick a reason");
});

test("only our fixed label reaches the model, and only for a re-check", () => {
  assert.match(reportPromptLine("offensive"), /Offensive or inappropriate/);
  assert.equal(reportPromptLine("my_photo"), null);
  assert.match(moderationPrompt(reportPromptLine("not_place")), /reported this photo/);
  assert.doesNotMatch(moderationPrompt(), /reported/);
});

test("signed out, or one's own shot, is refused", async () => {
  const { store } = fakeStore();
  const { handler } = handlerWith({ store });
  assert.equal((await ask(handler, { id: ID, reason: "offensive" }, null)).status, 401);
  assert.equal((await ask(handler, { id: ID, reason: "offensive" }, "bad")).status, 401);
  assert.equal((await ask(handler, { id: ID, reason: "offensive" }, "own")).status, 400);
});

test("a copyright or privacy report hides the shot and asks no model", async () => {
  for (const reason of ["my_photo", "privacy"]) {
    const { store, calls } = fakeStore();
    const { handler, seen } = handlerWith({ store });
    const body = await (await ask(handler, { id: ID, reason })).json();
    assert.equal(body.outcome, "held");
    assert.equal(calls.updates.length, 1);
    assert.equal(calls.updates[0].status, "pending");
    assert.match(calls.updates[0].status_reason, /^Held after a report/);
    assert.equal(seen.extra, undefined);
  }
});

test("an offensive report the model rejects removes the file", async () => {
  const { store, calls } = fakeStore();
  const { handler, seen } = handlerWith({ store, verdict: "reject" });
  const body = await (await ask(handler, { id: ID, reason: "offensive" })).json();
  assert.equal(body.outcome, "removed");
  assert.deepEqual(calls.updates.map((patch) => patch.status), ["pending", "rejected"]);
  assert.deepEqual(calls.removed, [`u/${ID}.jpg`]);
  assert.match(seen.extra, /Offensive/);
});

test("a plainly fine shot comes back; an unsure one stays hidden", async () => {
  let { store, calls } = fakeStore();
  let body = await (await ask(handlerWith({ store, verdict: "approve" }).handler, { id: ID, reason: "not_place" })).json();
  assert.equal(body.outcome, "restored");
  assert.deepEqual(calls.updates.map((patch) => patch.status), ["pending", "approved"]);
  ({ store, calls } = fakeStore());
  body = await (await ask(handlerWith({ store, verdict: "unsure" }).handler, { id: ID, reason: "not_place" })).json();
  assert.equal(body.outcome, "held");
  assert.equal(calls.updates.at(-1).status, undefined);
});

test("a failed second look leaves the shot hidden", async () => {
  const { store, calls } = fakeStore({ async downloadShot() { throw new Error("storage down"); } });
  const body = await (await ask(handlerWith({ store }).handler, { id: ID, reason: "offensive" })).json();
  assert.equal(body.outcome, "held");
  assert.deepEqual(calls.updates.map((patch) => patch.status), ["pending"]);
});

test("without a key the report still hides the shot", async () => {
  const { store, calls } = fakeStore();
  const body = await (await ask(handlerWith({ store, key: null }).handler, { id: ID, reason: "offensive" })).json();
  assert.equal(body.outcome, "held");
  assert.equal(calls.updates.length, 1);
});

test("an unknown or already hidden shot gets the same answer and is not touched", async () => {
  const { store, calls } = fakeStore();
  const body = await (await ask(handlerWith({ store }).handler, { id: "44444444-4444-4444-8444-444444444444", reason: "offensive" })).json();
  assert.equal(body.outcome, "held");
  assert.equal(calls.updates.length, 0);
});

test("five reports a day per account", async () => {
  const limiter = createReportLimiter({ limit: 2 });
  assert.equal(limiter.take("a", "d1"), true);
  assert.equal(limiter.take("a", "d1"), true);
  assert.equal(limiter.take("a", "d1"), false);
  assert.equal(limiter.take("a", "d2"), true);
  const { store } = fakeStore();
  const { handler } = handlerWith({ store, limiter: createReportLimiter({ limit: 0 }) });
  const response = await ask(handler, { id: ID, reason: "privacy" });
  assert.equal(response.status, 429);
  assert.match((await response.json()).message, /tomorrow/);
});

test("the reporter is never told what the model thought", () => {
  for (const outcome of ["held", "removed", "restored", "limited"]) assert.doesNotMatch(reportMessage(outcome), /reject|unsure|model|\bAI\b/);
  assert.equal(Object.keys(REPORT_REASONS).length, 4);
});

test("the place card offers Report on other people's approved shots", () => {
  const source = readFileSync(new URL("../app/components/VisitorShots.jsx", import.meta.url), "utf8");
  assert.match(source, /shot\.status === "approved" && !shot\.mine/);
  assert.match(source, /\/api\/shots\/report/);
});
