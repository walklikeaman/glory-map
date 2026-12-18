import assert from "node:assert/strict";
import { test } from "node:test";

import { partnerConfig, partnerSlot } from "../app/lib/partner-slots.mjs";

const place = { context: "place", name: "Trafalgar Square", city: "London", country: "United Kingdom" };
const ids = { getyourguide: "ABC123", viator: "P00012345", booking: "1234567" };

test("off by default: no flag, unknown flag or empty config draws nothing", () => {
  assert.equal(partnerSlot(partnerConfig({}), place), null);
  assert.equal(partnerSlot(partnerConfig({ mode: "yes", ids }), place), null);
  assert.equal(partnerSlot(partnerConfig({ mode: "off", ids }), place), null);
  assert.equal(partnerSlot(null, place), null);
});

test("preview: every partner as a plain search link, no IDs even when set", () => {
  const slot = partnerSlot(partnerConfig({ mode: "preview", deployment: "preview", ids }), place);
  assert.equal(slot.mode, "preview");
  assert.deepEqual(slot.links.map((link) => link.partner), ["getyourguide", "viator", "booking"]);
  for (const link of slot.links) {
    assert.doesNotMatch(link.href, /partner_id|pid=|aid=|ABC123|P00012345|1234567/);
  }
  assert.match(slot.note, /Preview/);
});

test("preview only where the deployment says preview or development", () => {
  assert.equal(partnerSlot(partnerConfig({ mode: "preview", deployment: "production" }), place), null);
  assert.equal(partnerSlot(partnerConfig({ mode: "preview" }), place), null);
  assert.ok(partnerSlot(partnerConfig({ mode: "preview", deployment: "preview" }), place));
  assert.ok(partnerSlot(partnerConfig({ mode: "preview", deployment: "development" }), place));
});

test("on: only partners with an ID, each link carrying it, with the commission note", () => {
  const slot = partnerSlot(partnerConfig({ mode: "on", ids: { viator: "P00012345" } }), place);
  assert.deepEqual(slot.links.map((link) => link.partner), ["viator"]);
  const url = new URL(slot.links[0].href);
  assert.equal(url.searchParams.get("pid"), "P00012345");
  assert.equal(url.searchParams.get("mcid"), "42383");
  assert.equal(url.searchParams.get("medium"), "link");
  assert.equal(url.searchParams.get("text"), "London");
  assert.match(slot.note, /commission/);
});

test("on with no IDs draws nothing rather than unpaid links", () => {
  assert.equal(partnerSlot(partnerConfig({ mode: "on" }), place), null);
});

test("a malformed ID counts as no ID", () => {
  const config = partnerConfig({ mode: "on", ids: { booking: "https://evil.example/?x=1", getyourguide: "YOUR ID" } });
  assert.equal(config.ids.booking, null);
  assert.equal(config.ids.getyourguide, null);
  assert.equal(partnerSlot(config, place), null);
});

test("tours search the city, hotels search the place in its city", () => {
  const slot = partnerSlot(partnerConfig({ mode: "on", ids }), place);
  const byId = Object.fromEntries(slot.links.map((link) => [link.partner, new URL(link.href)]));
  assert.equal(byId.getyourguide.searchParams.get("q"), "London");
  assert.equal(byId.getyourguide.searchParams.get("partner_id"), "ABC123");
  assert.equal(byId.booking.searchParams.get("ss"), "Trafalgar Square, London");
  assert.equal(byId.booking.searchParams.get("aid"), "1234567");
  assert.equal(slot.heading, "Tours and hotels near here");
});

test("city and trip headings; a place with no city falls back to its own name", () => {
  const config = partnerConfig({ mode: "preview", deployment: "development" });
  assert.equal(partnerSlot(config, { context: "city", name: "Dubrovnik", city: "Dubrovnik", country: "Croatia" }).heading,
    "Tours and hotels in Dubrovnik");
  const trip = partnerSlot(config, { context: "trip", name: "Belfast", city: "Belfast" });
  assert.equal(trip.heading, "Tours and hotels for this trip");
  const lone = partnerSlot(config, { context: "place", name: "Dark Hedges" });
  assert.equal(new URL(lone.links[0].href).searchParams.get("q"), "Dark Hedges");
  assert.equal(partnerSlot(config, { context: "place", name: "  " }), null);
});
