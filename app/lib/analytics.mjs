// Our own view analytics: which pages are opened, where visitors come from, what they
// search for. Privacy-friendly by construction: no cookies, no IP stored, no account id.
// A visitor is a hash of (day, IP, user agent, server salt), so the same person counts once
// a day and cannot be followed from one day to the next. Pure functions; the route
// (app/api/track) and the weekly report (scripts/analytics-report.mjs) do the I/O.

import { createHash } from "node:crypto";

export const EVENT_KINDS = new Set(["view", "search"]);
const MAX_PATH = 200;
const MAX_QUERY = 100;
const MAX_HOST = 100;
const MAX_PICKED = 20;

// Crawlers and link unfurlers are not readers; counting them would make the report lie.
const BOT_UA = /bot|crawl|spider|slurp|preview|facebookexternalhit|embedly|headless|lighthouse|pingdom|monitor|curl|wget|python|node-fetch|axios|go-http/i;

export function isBot(userAgent) {
  return !userAgent || BOT_UA.test(userAgent);
}

export function deviceOf(userAgent = "") {
  if (/ipad|tablet/i.test(userAgent)) return "tablet";
  return /mobi|iphone|android/i.test(userAgent) ? "mobile" : "desktop";
}

function clip(value, max) {
  if (typeof value !== "string") return null;
  const text = value.trim().slice(0, max);
  return text || null;
}

// Only the host of a referrer is kept: a full URL can carry somebody's search or token.
// Our own host is not a source, it is an in-app click.
export function referrerHost(referrer, ownHost) {
  if (typeof referrer !== "string" || !referrer) return null;
  try {
    const host = new URL(referrer).hostname.replace(/^www\./, "").toLowerCase();
    if (!host) return null;
    if (ownHost && host === String(ownHost).replace(/^www\./, "").toLowerCase()) return null;
    return host.slice(0, MAX_HOST);
  } catch {
    return null;
  }
}

// The path without its query string or hash: those can hold ids and search text.
export function cleanPath(path) {
  const text = clip(path, 1000);
  if (!text || !text.startsWith("/")) return null;
  return text.split(/[?#]/)[0].slice(0, MAX_PATH) || "/";
}

// A street address is somebody's location, maybe their home: it is counted, not kept.
// \b only knows ASCII letters, so the word edges are spelled out for Cyrillic and Hebrew.
const STREET_WORD = /(?<!\p{L})(street|st|road|rd|avenue|ave|lane|ln|blvd|boulevard|drive|dr|square|sq|place|pl|way|rue|via|calle|straße|strasse|str|gasse|ulica|улица|ул|проспект|пр|רחוב|שדרות)(?!\p{L})/iu;
export const ADDRESS_QUERY = "[адрес]";

// Search text is lower-cased and squeezed so "Notting Hill " and "notting hill" are one row.
export function cleanQuery(query) {
  const text = clip(query, 300);
  if (!text) return null;
  const squeezed = text.toLowerCase().replace(/\s+/g, " ").slice(0, MAX_QUERY);
  return /\d/.test(squeezed) && STREET_WORD.test(squeezed) ? ADDRESS_QUERY : squeezed;
}

export function visitorHash({ day, ip, userAgent, salt }) {
  if (!salt || !ip) return null;
  return createHash("sha256").update(`${day}|${ip}|${userAgent || ""}|${salt}`).digest("hex").slice(0, 16);
}

// Body from the browser + request facts → the row to store, or null to drop it.
export function eventRow(body, { userAgent, ip, country, ownHost, salt, now = new Date() } = {}) {
  if (!body || typeof body !== "object" || !EVENT_KINDS.has(body.kind)) return null;
  if (isBot(userAgent)) return null;
  const path = cleanPath(body.path);
  if (!path) return null;
  const row = {
    kind: body.kind,
    path,
    entry: body.kind === "view" && body.entry === true,
    referrer: referrerHost(body.referrer, ownHost),
    utm_source: clip(body.utmSource, MAX_HOST)?.toLowerCase() ?? null,
    query: null,
    picked: null,
    results: null,
    device: deviceOf(userAgent),
    country: /^[A-Z]{2}$/.test(country || "") ? country : null,
    visitor: visitorHash({ day: now.toISOString().slice(0, 10), ip, userAgent, salt }),
  };
  if (body.kind === "search") {
    row.query = cleanQuery(body.query);
    if (!row.query) return null;
    row.picked = clip(body.picked, MAX_PICKED);
    row.results = Number.isInteger(body.results) && body.results >= 0 ? Math.min(body.results, 1000) : null;
  }
  return row;
}

// ---- weekly report ------------------------------------------------------------------

const DAY_MS = 24 * 60 * 60 * 1000;

// Page families, so /work/123 and /work/456 read as one line next to the top titles.
export function pageGroup(path) {
  if (!path || path === "/") return "/ (карта)";
  const head = path.split("/")[1];
  return `/${head}/…`;
}

function top(rows, keyOf, limit) {
  const counts = new Map();
  for (const row of rows) {
    const key = keyOf(row);
    if (!key) continue;
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  return [...counts].sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0]))).slice(0, limit);
}

function uniqueVisitors(rows) {
  return new Set(rows.map((row) => row.visitor).filter(Boolean)).size;
}

function change(now, before) {
  if (!before) return now ? "новое" : "—";
  const pct = Math.round(((now - before) / before) * 100);
  return `${pct >= 0 ? "+" : ""}${pct}%`;
}

// ---- abuse guard ----------------------------------------------------------------------

// The endpoint is public, so a script could flood the table or fake the report. Two cheap
// checks: the beacon must come from our own pages (browsers send Sec-Fetch-Site / Origin),
// and one IP gets at most `limit` events a minute per server instance.
export function sameOrigin({ secFetchSite, origin, host }) {
  if (secFetchSite) return secFetchSite === "same-origin";
  if (!origin || !host) return false;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

export function rateLimiter({ limit = 60, windowMs = 60_000, maxKeys = 5000 } = {}) {
  const hits = new Map();
  return function allow(key, now = Date.now()) {
    if (!key) return true;
    const entry = hits.get(key);
    if (!entry || now - entry.start >= windowMs) {
      if (hits.size >= maxKeys) hits.clear();
      hits.set(key, { start: now, count: 1 });
      return true;
    }
    entry.count += 1;
    return entry.count <= limit;
  };
}

// Rows of the last two weeks → the numbers of this week and the one before.
export function weeklyStats(rows, until = new Date()) {
  const end = until.getTime();
  const weekStart = end - 7 * DAY_MS;
  const prevStart = end - 14 * DAY_MS;
  const inRange = (row, from, to) => {
    const t = new Date(row.at).getTime();
    return t >= from && t < to;
  };
  const week = rows.filter((row) => inRange(row, weekStart, end));
  const prev = rows.filter((row) => inRange(row, prevStart, weekStart));
  const views = (list) => list.filter((row) => row.kind === "view");
  const searches = (list) => list.filter((row) => row.kind === "search");
  const weekViews = views(week);
  const weekSearches = searches(week);
  // A source is where a visit began, so only entry views count: the clicks after it are not
  // "direct visits".
  const entries = weekViews.filter((row) => row.entry);
  return {
    from: new Date(weekStart).toISOString().slice(0, 10),
    to: new Date(end - 1).toISOString().slice(0, 10),
    views: weekViews.length,
    prevViews: views(prev).length,
    visits: entries.length,
    prevVisits: views(prev).filter((row) => row.entry).length,
    visitors: uniqueVisitors(week),
    prevVisitors: uniqueVisitors(prev),
    searches: weekSearches.length,
    prevSearches: searches(prev).length,
    topPages: top(weekViews, (row) => row.path, 10),
    topGroups: top(weekViews, (row) => pageGroup(row.path), 6),
    topSources: top(entries, (row) => row.utm_source || row.referrer || "прямые заходы", 8),
    topSearches: top(weekSearches, (row) => row.query, 10),
    emptySearches: top(weekSearches.filter((row) => row.results === 0), (row) => row.query, 5),
    devices: top(weekViews, (row) => row.device, 3),
    countries: top(weekViews, (row) => row.country, 5),
  };
}

const line = (pairs) => pairs.map(([key, count]) => `${key} — ${count}`).join("; ") || "нет данных";

export function weeklyReportText(stats) {
  return [
    `**Аналитика GloryMap, ${stats.from} — ${stats.to}**`,
    "",
    `Просмотры: **${stats.views}** (${change(stats.views, stats.prevViews)} к прошлой неделе). `
      + `Визиты: **${stats.visits}** (${change(stats.visits, stats.prevVisits)}). `
      + `Посетители: **${stats.visitors}** (${change(stats.visitors, stats.prevVisitors)}). `
      + `Поиски: **${stats.searches}** (${change(stats.searches, stats.prevSearches)}).`,
    "",
    `Разделы: ${line(stats.topGroups)}`,
    `Топ страниц: ${line(stats.topPages.slice(0, 5))}`,
    `Источники визитов: ${line(stats.topSources)}`,
    `Что ищут: ${line(stats.topSearches)}`,
    `Ищут и не находят: ${line(stats.emptySearches)}`,
    `Устройства: ${line(stats.devices)}. Страны: ${line(stats.countries)}`,
  ].join("\n");
}
