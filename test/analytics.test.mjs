import { test } from "node:test";
import assert from "node:assert/strict";

import {
  ADDRESS_QUERY, cleanPath, cleanQuery, deviceOf, eventRow, isBot, pageGroup, rateLimiter, referrerHost,
  sameOrigin, visitorHash,
  weeklyReportText, weeklyStats,
} from "../app/lib/analytics.mjs";

const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148";
const MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36 Chrome/131 Safari/537.36";
const facts = { userAgent: MAC, ip: "1.2.3.4", country: "GB", ownHost: "glory-map.vercel.app", salt: "s", now: new Date("2026-12-18T10:00:00Z") };

test("bots and empty user agents are not readers", () => {
  assert.equal(isBot("Googlebot/2.1"), true);
  assert.equal(isBot("facebookexternalhit/1.1"), true);
  assert.equal(isBot(""), true);
  assert.equal(isBot(MAC), false);
  assert.equal(eventRow({ kind: "view", path: "/" }, { ...facts, userAgent: "curl/8" }), null);
});

test("device comes from the user agent", () => {
  assert.equal(deviceOf(IPHONE), "mobile");
  assert.equal(deviceOf(MAC), "desktop");
  assert.equal(deviceOf("Mozilla/5.0 (iPad; CPU OS 18_0)"), "tablet");
});

test("a referrer keeps only its host, and our own host is not a source", () => {
  assert.equal(referrerHost("https://www.google.com/search?q=secret", "glory-map.vercel.app"), "google.com");
  assert.equal(referrerHost("https://glory-map.vercel.app/work/1", "glory-map.vercel.app"), null);
  assert.equal(referrerHost("not a url"), null);
  assert.equal(referrerHost(""), null);
});

test("a path loses its query string and hash", () => {
  assert.equal(cleanPath("/city/london?token=abc#x"), "/city/london");
  assert.equal(cleanPath("https://evil.example/"), null);
  assert.equal(cleanPath(42), null);
});

test("search text is lower-cased and squeezed", () => {
  assert.equal(cleanQuery("  Notting   HILL "), "notting hill");
  assert.equal(cleanQuery("   "), null);
  assert.equal(cleanQuery("x".repeat(500)).length, 100);
});

test("a street address is counted, not kept; a title with a number is kept", () => {
  assert.equal(cleanQuery("12 Fournier Street"), ADDRESS_QUERY);
  assert.equal(cleanQuery("Тверская ул 7"), ADDRESS_QUERY);
  assert.equal(cleanQuery("1917"), "1917");
  assert.equal(cleanQuery("2001: a space odyssey"), "2001: a space odyssey");
  assert.equal(cleanQuery("Baker Street"), "baker street");
});

test("only our own pages may send a beacon", () => {
  assert.equal(sameOrigin({ secFetchSite: "same-origin" }), true);
  assert.equal(sameOrigin({ secFetchSite: "cross-site", origin: "https://a.b", host: "a.b" }), false);
  assert.equal(sameOrigin({ origin: "https://glory-map.vercel.app", host: "glory-map.vercel.app" }), true);
  assert.equal(sameOrigin({ origin: "https://evil.example", host: "glory-map.vercel.app" }), false);
  assert.equal(sameOrigin({ host: "glory-map.vercel.app" }), false);
});

test("one IP gets a limited number of events a minute", () => {
  const allow = rateLimiter({ limit: 2, windowMs: 1000 });
  assert.equal(allow("ip", 0), true);
  assert.equal(allow("ip", 10), true);
  assert.equal(allow("ip", 20), false);
  assert.equal(allow("other", 20), true);
  assert.equal(allow("ip", 1000), true);
});

test("the visitor hash changes with the day and needs a salt", () => {
  const a = visitorHash({ day: "2026-12-18", ip: "1.2.3.4", userAgent: MAC, salt: "s" });
  assert.equal(a.length, 16);
  assert.notEqual(a, visitorHash({ day: "2026-12-19", ip: "1.2.3.4", userAgent: MAC, salt: "s" }));
  assert.equal(visitorHash({ day: "2026-12-18", ip: "1.2.3.4", userAgent: MAC, salt: "" }), null);
});

test("a view row keeps no IP and no query string", () => {
  const row = eventRow({ kind: "view", path: "/work/42?x=1", entry: true, referrer: "https://t.co/abc", utmSource: "Newsletter" }, facts);
  assert.deepEqual({ ...row, visitor: typeof row.visitor }, {
    kind: "view", path: "/work/42", entry: true, referrer: "t.co", utm_source: "newsletter", query: null, picked: null,
    results: null, device: "desktop", country: "GB", visitor: "string",
  });
  assert.ok(!JSON.stringify(row).includes("1.2.3.4"));
});

test("a search row needs text; unknown kinds are dropped", () => {
  const row = eventRow({ kind: "search", path: "/", query: " Amélie ", picked: "work", results: 3 }, facts);
  assert.equal(row.query, "amélie");
  assert.equal(row.picked, "work");
  assert.equal(row.results, 3);
  assert.equal(eventRow({ kind: "search", path: "/", query: "" }, facts), null);
  assert.equal(eventRow({ kind: "click", path: "/" }, facts), null);
  assert.equal(eventRow(null, facts), null);
  assert.equal(eventRow({ kind: "view", path: "/" }, { ...facts, country: "evil" }).country, null);
});

test("page groups fold ids into one family", () => {
  assert.equal(pageGroup("/"), "/ (карта)");
  assert.equal(pageGroup("/work/123"), "/work/…");
});

test("weekly stats compare this week with the one before", () => {
  const until = new Date("2026-12-21T00:00:00Z");
  const at = (daysAgo) => new Date(until.getTime() - daysAgo * 86400000 + 1000).toISOString();
  const rows = [
    { at: at(1), kind: "view", path: "/", entry: true, referrer: "google.com", device: "mobile", country: "GB", visitor: "a" },
    { at: at(1), kind: "view", path: "/work/1", referrer: null, device: "desktop", country: "IL", visitor: "b" },
    { at: at(2), kind: "view", path: "/work/2", entry: true, utm_source: "telegram", device: "mobile", country: "GB", visitor: "a" },
    { at: at(3), kind: "search", path: "/", query: "notting hill", results: 4, visitor: "a" },
    { at: at(3), kind: "search", path: "/", query: "notting hill", results: 4, visitor: "b" },
    { at: at(4), kind: "search", path: "/", query: "unknown film", results: 0, visitor: "b" },
    { at: at(9), kind: "view", path: "/", entry: true, device: "desktop", visitor: "c" },
    { at: at(9), kind: "view", path: "/", device: "desktop", visitor: "c" },
    { at: at(10), kind: "view", path: "/", entry: true, device: "desktop", visitor: "c" },
    { at: at(20), kind: "view", path: "/", device: "desktop", visitor: "old" },
  ];
  const stats = weeklyStats(rows, until);
  assert.equal(stats.views, 3);
  assert.equal(stats.prevViews, 3);
  assert.equal(stats.visits, 2);
  assert.equal(stats.prevVisits, 2);
  assert.equal(stats.visitors, 2);
  assert.equal(stats.prevVisitors, 1);
  assert.equal(stats.searches, 3);
  assert.deepEqual(stats.topGroups[0], ["/work/…", 2]);
  assert.deepEqual(stats.topSearches[0], ["notting hill", 2]);
  assert.deepEqual(stats.emptySearches, [["unknown film", 1]]);
  // The click to /work/1 after arriving from Google is not a "direct visit".
  assert.deepEqual(stats.topSources.map(([k]) => k).sort(), ["google.com", "telegram"]);

  const text = weeklyReportText(stats);
  assert.match(text, /Просмотры: \*\*3\*\* \(\+0% к прошлой неделе\)/);
  assert.match(text, /Визиты: \*\*2\*\* \(\+0%\)/);
  assert.match(text, /Поиски: \*\*3\*\* \(новое\)/);
  assert.match(text, /Ищут и не находят: unknown film — 1/);
});

test("an empty week still prints", () => {
  const text = weeklyReportText(weeklyStats([], new Date("2026-12-21T00:00:00Z")));
  assert.match(text, /Просмотры: \*\*0\*\* \(—/);
  assert.match(text, /Что ищут: нет данных/);
});
