#!/usr/bin/env node
//
// Readers' tips (G-2) that missed the AI check when they were posted: no key, the daily
// cap, or a failed call. They wait as `pending` with `ai_checked_at` empty, visible only
// to their author. This checks them again, oldest first. Moderation is AI-only (owner's
// call, 2026-10-13), so without this run a missed tip would wait for good.
//
//   node scripts/recheck-pending-tips.mjs --dry-run      # count, call nothing
//   node scripts/recheck-pending-tips.mjs --limit 10     # first ten
//   node scripts/recheck-pending-tips.mjs                # up to 200
//   node scripts/recheck-pending-tips.mjs --comments     # the same for place comments (G-3)
//
// A tip the model holds ("unsure") gets `ai_checked_at` and is not asked about again.
// Cost: one short Haiku call per tip, well under $0.001 each.

import { createClient } from "@supabase/supabase-js";

import { moderateComment } from "../app/lib/place-comments.mjs";
import { moderateTip } from "../app/lib/place-tips.mjs";
import { statusForVerdict } from "../app/lib/shot-moderation.mjs";

const args = process.argv.slice(2);
const DRY_RUN = args.includes("--dry-run");
const LIMIT = Number(args.includes("--limit") ? args[args.indexOf("--limit") + 1] : 0) || 200;
const COMMENTS = args.includes("--comments");
const TABLE = COMMENTS ? "place_comments" : "place_tips";
const moderate = COMMENTS ? moderateComment : moderateTip;

function env(name) {
  const found = process.env[name];
  if (found) return found;
  throw new Error(`${name} is not set — see .env.local`);
}

const client = createClient(env("NEXT_PUBLIC_SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), {
  auth: { persistSession: false },
});

const { data: rows, error } = await client
  .from(TABLE)
  .select("id, body")
  .eq("status", "pending")
  .is("ai_checked_at", null)
  .order("created_at", { ascending: true })
  .limit(LIMIT);
if (error) throw new Error(`pending ${TABLE} read failed: ${error.message}`);

console.log(`${rows.length} pending ${TABLE} row(s) never checked${DRY_RUN ? " (dry run)" : ""}`);
if (DRY_RUN || rows.length === 0) process.exit(0);

const apiKey = env("ANTHROPIC_API_KEY");
const counts = { approved: 0, rejected: 0, pending: 0, failed: 0 };
for (const row of rows) {
  try {
    const verdict = await moderate({ text: row.body, apiKey, model: process.env.TIP_MODERATION_MODEL });
    const status = statusForVerdict(verdict.verdict);
    const { error: updateError } = await client
      .from(TABLE)
      .update({ status, status_reason: verdict.reason, ai_checked_at: new Date().toISOString() })
      .eq("id", row.id)
      .eq("status", "pending");
    if (updateError) throw new Error(updateError.message);
    counts[status] += 1;
  } catch (checkError) {
    counts.failed += 1;
    console.error(`${TABLE} ${row.id}: ${checkError.message}`);
  }
}
console.log(JSON.stringify(counts));
