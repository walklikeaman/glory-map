import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

// QA 07.12–13.12: map_candidate_points_in_view hit the anon statement timeout on a cold
// database. The fix reads a narrow, refreshed point table; it must stay non-destructive
// and keep the shape the map points route reads.
const sql = await readFile(
  new URL("../supabase/migrations/20261215000000_map_pins_read_a_narrow_point_table.sql", import.meta.url),
  "utf8",
);
const code = sql.replace(/--.*$/gm, "");

test("the migration removes nothing", () => {
  assert.doesNotMatch(code, /\b(drop|delete|truncate)\b/i);
});

test("map points are a view with a unique id, so it can refresh concurrently", () => {
  assert.match(code, /create materialized view if not exists map_points/);
  assert.match(code, /create unique index if not exists map_points_id_idx on map_points \(id\)/);
  assert.match(code, /on map_points \(lat, lng\)/);
  assert.match(code, /refresh materialized view concurrently public\.map_points/);
  assert.match(code, /grant select on map_points to anon/);
  assert.match(code, /analyze map_points;/, "a new view needs statistics or the planner misjudges it");
});

test("the view keeps the old filters, so the pins do not change", () => {
  const view = code.slice(code.indexOf("create materialized view"), code.indexOf("create unique index"));
  for (const rule of [/s\.status <> 'rejected'/, /s\.place_id is null/, /not \(s\.lat = 0 and s\.lng = 0\)/, /left\(s\.source_sentence, 400\)/]) {
    assert.match(view, rule);
  }
});

test("the pins function reads map_points and keeps its arguments and columns", () => {
  const fn = code.slice(code.indexOf("function map_candidate_points_in_view"));
  assert.match(fn, /from map_points m/);
  assert.doesNotMatch(fn, /from location_submissions/);
  assert.match(fn, /p_rating_sources text\[\] default array\['imdb', 'tmdb'\]/);
  assert.match(fn, /returns table \(lat double precision, lng double precision, place_name text, area_hint text, row_count integer, work_count integer, status text, films jsonb\)/);
  assert.match(fn, /e\.n <= 40/);
});
