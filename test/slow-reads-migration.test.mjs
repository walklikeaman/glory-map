import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

// QA 01.12: catalogue_letter, city_catalogue_totals and map_candidate_points_in_view hit
// the anon statement timeout (3 s). The migration that speeds them up must stay
// non-destructive (the Supabase confirmation for a drop never reaches the owner) and
// must keep the shapes the API routes read.
const sql = await readFile(
  new URL("../supabase/migrations/20261201150000_the_slow_reads_answer_inside_the_timeout.sql", import.meta.url),
  "utf8",
);
const code = sql.replace(/--.*$/gm, "");

test("the migration removes nothing", () => {
  assert.doesNotMatch(code, /\b(drop|delete|truncate)\b/i);
});

test("the directory reads the precomputed catalogue, refreshed on a schedule", () => {
  assert.match(code, /create materialized view if not exists catalogue_entries/);
  assert.match(code, /create unique index if not exists catalogue_entries_id_idx/);
  assert.match(code, /refresh materialized view concurrently public\.catalogue_entries/);
  const letter = code.slice(code.indexOf("function catalogue_letter("), code.indexOf("function catalogue_letter_totals"));
  assert.match(letter, /from catalogue_entries c/);
  assert.doesNotMatch(letter, /catalogue_index/);
  assert.match(letter, /returns table \(work_id uuid, title text, title_norm text, year integer, kind text, place_count integer, total_works integer\)/);
});

test("city totals look each anchor up through the geography index", () => {
  const city = code.slice(code.indexOf("function city_catalogue_totals"), code.indexOf("function map_candidate_points_in_view"));
  assert.match(city, /left join lateral/);
  assert.match(city, /count\(s\.id\)/);
  assert.doesNotMatch(city, /count\(s\.\*\)/);
});

test("map pins build their film lists in one grouped pass", () => {
  const map = code.slice(code.indexOf("function map_candidate_points_in_view"));
  assert.doesNotMatch(map, /where v2\.glat = v\.glat/);
  assert.match(map, /e\.n <= 40/);
  assert.match(map, /films jsonb/);
});
