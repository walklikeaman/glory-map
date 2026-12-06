import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

// QA 03.12–06.12: city_catalogue and city_catalogue_totals still hit the anon statement
// timeout on a cold database. The fix reads a narrow, refreshed point table; it must stay
// non-destructive and keep the shapes the directory routes read.
const sql = await readFile(
  new URL("../supabase/migrations/20261206190000_city_reads_use_a_narrow_point_table.sql", import.meta.url),
  "utf8",
);
const code = sql.replace(/--.*$/gm, "");

test("the migration removes nothing", () => {
  assert.doesNotMatch(code, /\b(drop|delete|truncate)\b/i);
});

test("city points are a narrow view with a unique id, so it can refresh concurrently", () => {
  assert.match(code, /create materialized view if not exists city_points/);
  assert.match(code, /create unique index if not exists city_points_id_idx on city_points \(id\)/);
  assert.match(code, /using gist \(geog\)/);
  assert.match(code, /refresh materialized view concurrently public\.city_points/);
  assert.match(code, /grant select on city_points to anon/);
});

test("both city functions read city_points and keep their columns", () => {
  const totals = code.slice(code.indexOf("function city_catalogue_totals"), code.indexOf("function city_catalogue("));
  const list = code.slice(code.indexOf("function city_catalogue("));
  for (const body of [totals, list]) {
    assert.match(body, /from city_points c/);
    assert.doesNotMatch(body, /from location_submissions/);
  }
  assert.match(totals, /returns table \(slug text, works integer, points integer\)/);
  assert.match(list, /returns table \(work_id uuid, title text, year integer, kind text, place_count integer, places text\[\], total_works integer, total_points integer\)/);
});
