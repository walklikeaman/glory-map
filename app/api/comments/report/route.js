// POST /api/comments/report — "Report" on a place comment (G-3). The rules are in
// place-comments.mjs and follow the shots' report (#61): hidden at once, then a second
// AI look with the reason in mind. Every reason gets that look: a text can be judged for
// personal details, and a hide nobody ever reviews would let one reader silence a place.

import { CommentsUnavailable, bearer, defaultCommentsStore, json } from "../route.js";
import {
  COMMENT_REPORT_REASONS, commentHeldReason, commentReportLine, commentReportMessage, moderateComment,
  validateCommentReport,
} from "../../../lib/place-comments.mjs";
import {
  dailyLimitFrom, dailyLimitReached, startOfUtcDay, statusForVerdict,
} from "../../../lib/shot-moderation.mjs";
import { createReportLimiter } from "../../../lib/shot-report.mjs";

export const runtime = "nodejs";

export function createCommentReportHandler({
  env = process.env,
  store = defaultCommentsStore(env),
  moderate = (input) => moderateComment({
    ...input, apiKey: env.ANTHROPIC_API_KEY, model: env.TIP_MODERATION_MODEL || env.SHOT_MODERATION_MODEL,
  }),
  limiter = createReportLimiter(),
  now = () => new Date(),
  logError = (...args) => console.error(...args),
} = {}) {
  return async function POST(request) {
    if (!store) return json({ error: "Comments are not available yet" }, 503);
    const token = bearer(request);
    if (!token) return json({ error: "Sign in to report a comment" }, 401);

    let body;
    try { body = await request.json(); } catch { return json({ error: "Send a JSON body" }, 400); }
    const { value, error } = validateCommentReport(body);
    if (error) return json({ error }, 400);

    let user;
    try { user = await store.getUser(token); } catch { user = null; }
    if (!user) return json({ error: "Sign in to report a comment" }, 401);

    const held = () => json({ outcome: "held", message: commentReportMessage("held") });
    let comment;
    try {
      comment = await store.getComment(value.id);
    } catch (readError) {
      if (readError instanceof CommentsUnavailable) return json({ error: "Comments are not available yet" }, 503);
      logError("Comment report read failed", { message: readError?.message });
      return json({ error: "Could not send the report" }, 502);
    }
    // Gone, held already or never approved: the same answer, so a report cannot be used
    // to learn what is behind an id.
    if (!comment || comment.status !== "approved") return held();
    if (comment.user_id === user.id) return json({ error: "This is your own comment" }, 400);

    const day = startOfUtcDay(now());
    if (!limiter.take(user.id, day)) {
      return json({ outcome: "limited", message: commentReportMessage("limited") }, 429);
    }

    // Hidden first, whatever happens next.
    try {
      await store.updateComment(comment.id, { status: "pending", status_reason: commentHeldReason(value.reason) }, "approved");
    } catch (holdError) {
      logError("Comment report hold failed", { message: holdError?.message });
      return json({ error: "Could not send the report" }, 502);
    }
    if (!COMMENT_REPORT_REASONS[value.reason].recheck || !env.ANTHROPIC_API_KEY) return held();

    try {
      if (dailyLimitReached(await store.countCheckedSince(day), dailyLimitFrom(env.COMMENT_MODERATION_DAILY_LIMIT))) {
        return held();
      }
      const verdict = await moderate({ text: comment.body, extra: commentReportLine(value.reason) });
      const status = statusForVerdict(verdict.verdict);
      if (status === "pending") {
        await store.updateComment(comment.id, { ai_checked_at: now().toISOString() }, "pending");
        return held();
      }
      await store.updateComment(comment.id, {
        status, status_reason: `Re-checked after a report: ${verdict.reason}`, ai_checked_at: now().toISOString(),
      }, "pending");
      return json({
        outcome: status === "rejected" ? "removed" : "restored",
        message: commentReportMessage(status === "rejected" ? "removed" : "restored"),
      });
    } catch (checkError) {
      // The comment stays hidden: a failed second look must not put it back up.
      logError("Comment report check failed", { message: checkError?.message });
      return held();
    }
  };
}

const handler = createCommentReportHandler();
export const POST = (request) => handler(request);
