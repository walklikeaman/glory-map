// POST /api/shots/report — "Report this shot" (#61). The rules are in shot-report.mjs.

import { defaultShotsStore } from "../route.js";
import {
  dailyLimitFrom, dailyLimitReached, moderateShot, startOfUtcDay, statusForVerdict,
} from "../../../lib/shot-moderation.mjs";
import {
  REPORT_REASONS, createReportLimiter, heldReason, reportMessage, reportPromptLine, validateReport,
} from "../../../lib/shot-report.mjs";

export const runtime = "nodejs";

const noStore = { "Cache-Control": "private, no-store" };
const json = (body, status = 200) => Response.json(body, { status, headers: noStore });

function bearer(request) {
  return (request.headers.get("authorization") || "").replace(/^Bearer\s+/i, "").trim();
}

export function createReportHandler({
  env = process.env,
  store = defaultShotsStore(env),
  moderate = (input) => moderateShot({ ...input, apiKey: env.ANTHROPIC_API_KEY, model: env.SHOT_MODERATION_MODEL }),
  limiter = createReportLimiter(),
  now = () => new Date(),
  logError = (...args) => console.error(...args),
} = {}) {
  return async function POST(request) {
    if (!store) return json({ error: "Shots are not configured" }, 503);
    const token = bearer(request);
    if (!token) return json({ error: "Sign in to report a shot" }, 401);

    let body;
    try { body = await request.json(); } catch { return json({ error: "Send a JSON body" }, 400); }
    const { value, error } = validateReport(body);
    if (error) return json({ error }, 400);

    let user;
    try { user = await store.getUser(token); } catch { user = null; }
    if (!user) return json({ error: "Sign in to report a shot" }, 401);

    let shot;
    try {
      shot = await store.getShotForReport(value.id);
    } catch (readError) {
      logError("Shot report read failed", { message: readError?.message });
      return json({ error: "Could not send the report" }, 502);
    }
    // Gone, held already or never approved: the same answer, so a report cannot be used
    // to find out what is behind an id.
    if (!shot) return json({ outcome: "held", message: reportMessage("held") });
    if (shot.user_id === user.id) return json({ error: "This is your own shot" }, 400);

    const day = startOfUtcDay(now());
    if (!limiter.take(user.id, day)) return json({ outcome: "limited", message: reportMessage("limited") }, 429);

    // Hidden first, whatever happens next.
    try {
      await store.updateShot(shot.id, { status: "pending", status_reason: heldReason(value.reason) });
    } catch (holdError) {
      logError("Shot report hold failed", { message: holdError?.message });
      return json({ error: "Could not send the report" }, 502);
    }
    const held = () => json({ outcome: "held", message: reportMessage("held") });
    if (!REPORT_REASONS[value.reason].recheck || !env.ANTHROPIC_API_KEY) return held();

    try {
      if (dailyLimitReached(await store.countCheckedSince(day), dailyLimitFrom(env.SHOT_MODERATION_DAILY_LIMIT))) return held();
      const bytes = await store.downloadShot(shot.storage_path);
      const verdict = await moderate({ bytes, extra: reportPromptLine(value.reason) });
      const status = statusForVerdict(verdict.verdict);
      if (status === "pending") {
        await store.updateShot(shot.id, { ai_checked_at: now().toISOString() });
        return held();
      }
      await store.updateShot(shot.id, {
        status, status_reason: `Re-checked after a report: ${verdict.reason}`, ai_checked_at: now().toISOString(),
      });
      if (status === "rejected") {
        await store.removeObject(shot.storage_path);
        return json({ outcome: "removed", message: reportMessage("removed") });
      }
      return json({ outcome: "restored", message: reportMessage("restored") });
    } catch (checkError) {
      // The shot stays hidden: a failed second look must not put it back up.
      logError("Shot report check failed", { message: checkError?.message });
      return held();
    }
  };
}

const handler = createReportHandler();
export const POST = (request) => handler(request);
