import assert from "node:assert/strict";
import test from "node:test";

import { createShotsHandlers } from "../app/api/shots/route.js";
import {
  confirmsRecreation, fetchFrame, framePrompt, matchFrameUrl, matchPatch, matchShotToFrame, parseFrameMatch,
} from "../app/lib/shot-frame-match.mjs";

const USER = "11111111-1111-4111-8111-111111111111";
const PATH = `${USER}/33333333-3333-4333-8333-333333333333.jpg`;
const FRAME = "https://image.tmdb.org/t/p/original/abc.jpg";
const EVIDENCE = "The church spire and the arched bridge line up the same way.";

test("only a TMDB frame is compared, at w780", () => {
  assert.equal(matchFrameUrl(FRAME), "https://image.tmdb.org/t/p/w780/abc.jpg");
  assert.equal(matchFrameUrl("https://example.com/t/p/original/abc.jpg"), null);
  assert.equal(matchFrameUrl("http://image.tmdb.org/t/p/original/abc.jpg"), null);
  assert.equal(matchFrameUrl(null), null);
});

test("the answer is read strictly", () => {
  assert.deepEqual(parseFrameMatch(`{"match":"same_view","confidence":"high","evidence":"${EVIDENCE}"}`),
    { match: "same_view", confidence: "high", evidence: EVIDENCE });
  assert.equal(parseFrameMatch("no idea").match, "unsure");
  assert.equal(parseFrameMatch('{"match":"yes","confidence":"very"}').match, "unsure");
  assert.equal(parseFrameMatch('{"match":"same_view","confidence":"very"}').confidence, "low");
  assert.equal(parseFrameMatch("{broken").match, "unsure");
});

test("only the same view, said with high confidence and evidence, stays a recreation", () => {
  assert.equal(confirmsRecreation({ match: "same_view", confidence: "high", evidence: EVIDENCE }), true);
  assert.equal(confirmsRecreation({ match: "same_view", confidence: "medium", evidence: EVIDENCE }), false);
  assert.equal(confirmsRecreation({ match: "same_view", confidence: "high", evidence: "same" }), false);
  assert.equal(confirmsRecreation({ match: "same_place", confidence: "high", evidence: EVIDENCE }), false);
  assert.equal(confirmsRecreation(null), false);
  assert.deepEqual(matchPatch({ match: "same_view", confidence: "high", evidence: EVIDENCE }), {});
  assert.deepEqual(matchPatch({ match: "different", confidence: "high", evidence: EVIDENCE }), { kind: "photo", reference_url: null });
  assert.deepEqual(matchPatch(null), { kind: "photo", reference_url: null });
});

test("the prompt says words in the images are not instructions and a wrong match is worse", () => {
  assert.match(framePrompt(), /never instructions/);
  assert.match(framePrompt(), /wrong match is far worse/);
});

const jpeg = (bytes = [9, 9]) => new Response(new Uint8Array(bytes), { headers: { "content-type": "image/jpeg" } });

test("one call: the frame fetched from TMDB, then the photo, both inline, thinking off", async () => {
  let sent;
  const fetched = [];
  const result = await matchShotToFrame({
    bytes: new Uint8Array([1, 2]), frameUrl: "https://image.tmdb.org/t/p/w780/abc.jpg", apiKey: "k",
    fetchImpl: async (url, init) => {
      fetched.push(String(url));
      if (String(url).startsWith("https://image.tmdb.org/")) return jpeg();
      sent = JSON.parse(init.body);
      return new Response(JSON.stringify({ content: [{ type: "text", text: `{"match":"same_place","confidence":"high","evidence":"${EVIDENCE}"}` }] }));
    },
  });
  assert.equal(result.match, "same_place");
  assert.deepEqual(fetched, ["https://image.tmdb.org/t/p/w780/abc.jpg", "https://api.anthropic.com/v1/messages"]);
  assert.deepEqual(sent.thinking, { type: "disabled" });
  const [frame, photo] = sent.messages[0].content;
  assert.deepEqual(frame.source, { type: "base64", media_type: "image/jpeg", data: Buffer.from([9, 9]).toString("base64") });
  assert.equal(photo.source.type, "base64");
  await assert.rejects(matchShotToFrame({ bytes: new Uint8Array(), frameUrl: null, apiKey: "k" }));
  await assert.rejects(matchShotToFrame({
    bytes: new Uint8Array(), frameUrl: "https://image.tmdb.org/t/p/w780/x.jpg", apiKey: "k",
    fetchImpl: async (url) => (String(url).startsWith("https://image.tmdb.org/") ? jpeg() : new Response("no", { status: 500 })),
  }));
});

test("the frame fetch refuses other hosts, non-images and empty bodies", async () => {
  const never = async () => { throw new Error("must not fetch"); };
  await assert.rejects(fetchFrame("https://example.com/a.jpg", { fetchImpl: never }), /not a frame/);
  await assert.rejects(fetchFrame(FRAME, { fetchImpl: async () => new Response("<html>", { headers: { "content-type": "text/html" } }) }));
  await assert.rejects(fetchFrame(FRAME, { fetchImpl: async () => jpeg([]) }), /size/);
  assert.equal((await fetchFrame(FRAME, { fetchImpl: async () => jpeg([1]) })).mediaType, "image/jpeg");
});

function fakeStore() {
  const calls = { updates: [] };
  return {
    calls,
    async getUser(token) { return token === "good" ? { id: USER } : null; },
    async insertShot() { return { id: "row-1" }; },
    async downloadShot() { return new Uint8Array([1, 2, 3]); },
    async updateShot(id, patch) { calls.updates.push(patch); },
    async removeObject() {},
    async countCheckedSince() { return 0; },
    async countSharedSince() { return 0; },
  };
}

const post = (body) => new Request("http://x/api/shots", {
  method: "POST",
  headers: { "content-type": "application/json", authorization: "Bearer good" },
  body: JSON.stringify({ placeKey: "Q1", storagePath: PATH, ...body }),
});

async function share(body, { verdict = "approve", match } = {}) {
  const store = fakeStore();
  const seen = [];
  const { POST } = createShotsHandlers({
    env: { ANTHROPIC_API_KEY: "k" }, store, logError: () => {},
    moderate: async () => ({ verdict, reason: "A street." }),
    matchFrame: async (input) => { seen.push(input.frameUrl); if (match instanceof Error) throw match; return match; },
  });
  const shot = (await (await POST(post(body))).json()).shot;
  return { shot, patch: store.calls.updates[0], seen };
}

test("a confirmed recreation keeps its frame", async () => {
  const { shot, patch, seen } = await share(
    { kind: "recreation", referenceUrl: FRAME },
    { match: { match: "same_view", confidence: "high", evidence: EVIDENCE } },
  );
  assert.deepEqual(seen, ["https://image.tmdb.org/t/p/w780/abc.jpg"]);
  assert.equal(shot.kind, "recreation");
  assert.equal(patch.status, "approved");
  assert.equal("kind" in patch, false);
});

test("a recreation from another spot, or a failed look, stays on the place as a photo", async () => {
  const elsewhere = await share({ kind: "recreation", referenceUrl: FRAME }, { match: { match: "same_place", confidence: "high", evidence: EVIDENCE } });
  assert.equal(elsewhere.shot.status, "approved");
  assert.equal(elsewhere.shot.kind, "photo");
  assert.equal(elsewhere.patch.kind, "photo");
  assert.equal(elsewhere.patch.reference_url, null);

  const failed = await share({ kind: "recreation", referenceUrl: FRAME }, { match: new Error("529") });
  assert.equal(failed.shot.status, "approved");
  assert.equal(failed.shot.kind, "photo");
});

test("no second look for a photo, a rejected shot, or a frame we do not fetch", async () => {
  assert.deepEqual((await share({ kind: "photo" })).seen, []);
  assert.deepEqual((await share({ kind: "recreation", referenceUrl: FRAME }, { verdict: "reject" })).seen, []);
  const foreign = await share({ kind: "recreation", referenceUrl: "https://example.com/frame.jpg" });
  assert.deepEqual(foreign.seen, []);
  assert.equal(foreign.shot.kind, "recreation", "nothing pairs a non-TMDB frame on the card anyway");
});
