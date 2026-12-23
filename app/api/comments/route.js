// One discussion per place (G-3).
//
// GET    /api/comments?place=<key>   approved comments as threads, plus the caller's own pending ones
// POST   /api/comments               { placeKey, placeName, parentId?, text } with Authorization: Bearer <token>
// DELETE /api/comments?id=<uuid>     the caller takes their own comment down
//
// Shape and failure rules are the tips' (/api/tips): inserted with the service role after
// this route's checks (the table has no insert policy), checked by a model with the service role, pending when the check cannot
// run (scripts/recheck-pending-tips.mjs --comments checks it again at night), and 503 until the
// place_comments table exists, which the page reads as "show nothing".

import { createClient } from "@supabase/supabase-js";

import {
  COMMENTS_LIST_LIMIT, COMMENTS_PER_USER_DAY, authorNameFrom, commentIdFrom, moderateComment,
  replyParentError, threadComments, validateCommentRequest,
} from "../../lib/place-comments.mjs";
import { isTipPlaceKey } from "../../lib/place-tips.mjs";
import {
  dailyLimitFrom, dailyLimitReached, startOfUtcDay, statusForVerdict,
} from "../../lib/shot-moderation.mjs";

export const runtime = "nodejs";

const noStore = { "Cache-Control": "private, no-store" };

export function json(body, status = 200) {
  return Response.json(body, { status, headers: noStore });
}

export function bearer(request) {
  return (request.headers.get("authorization") || "").replace(/^Bearer\s+/i, "").trim();
}

// PostgREST answers 42P01 / PGRST205 while the migration is not applied.
export class CommentsUnavailable extends Error {}

function fail(error, what) {
  if (error?.code === "42P01" || error?.code === "PGRST205") throw new CommentsUnavailable(what);
  throw new Error(`${what}: ${error.message}`);
}

export function defaultCommentsStore(env = process.env) {
  const url = env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) return null;

  const service = createClient(url, serviceKey, { auth: { persistSession: false } });
  const table = () => service.from("place_comments");

  return {
    async getUser(token) {
      const { data, error } = await service.auth.getUser(token);
      return error || !data?.user?.id ? null : { id: data.user.id, name: authorNameFrom(data.user.user_metadata) };
    },
    // Approved comments, plus the viewer's own pending ones — never other people's. The
    // newest threads first, then every reply to those threads, so a busy place never
    // loses an old thread's answers to a row limit.
    async listComments(placeKey, viewerId = null) {
      const visible = (query) => (viewerId
        ? query.or(`status.eq.approved,and(status.eq.pending,user_id.eq.${viewerId})`)
        : query.eq("status", "approved"));
      const columns = "id, parent_id, user_id, author_name, body, status, created_at, ai_checked_at";
      const { data: threads, error } = await visible(
        table().select(columns).eq("place_key", placeKey).is("parent_id", null),
      ).order("created_at", { ascending: false }).limit(COMMENTS_LIST_LIMIT);
      if (error) fail(error, "comment list failed");
      if (!threads?.length) return [];
      const { data: replies, error: replyError } = await visible(
        table().select(columns).in("parent_id", threads.map((thread) => thread.id)),
      ).order("created_at", { ascending: true }).limit(COMMENTS_LIST_LIMIT * 5);
      if (replyError) fail(replyError, "comment list failed");
      return [...threads, ...(replies ?? [])];
    },
    async getComment(id) {
      const { data, error } = await table()
        .select("id, parent_id, place_key, user_id, body, status")
        .eq("id", id)
        .maybeSingle();
      if (error) fail(error, "comment read failed");
      return data ?? null;
    },
    // With the service role: there is no insert policy, so every row has passed this
    // route's checks (author, reply rules, daily cap).
    async insertComment(row) {
      const { data, error } = await table().insert(row).select("id, created_at").single();
      if (error) fail(error, "comment insert failed");
      return data;
    },
    // Only while the row is still in the state the caller read: a comment its author
    // removed during the check must not come back.
    async updateComment(id, patch, whenStatus) {
      const { error } = await table().update(patch).eq("id", id).eq("status", whenStatus);
      if (error) fail(error, "comment update failed");
    },
    // Marked `removed`, not deleted, so the daily cap still counts it.
    async removeOwnComment(id, userId) {
      const { data, error } = await table()
        .update({ status: "removed" })
        .eq("id", id)
        .eq("user_id", userId)
        .neq("status", "removed")
        .select("id");
      if (error) fail(error, "comment delete failed");
      return (data ?? []).length > 0;
    },
    async countSharedSince(userId, iso) {
      const { count, error } = await table()
        .select("id", { count: "exact", head: true })
        .eq("user_id", userId)
        .gte("created_at", iso);
      if (error) fail(error, "comment count failed");
      return count ?? 0;
    },
    async countCheckedSince(iso) {
      const { count, error } = await table()
        .select("id", { count: "exact", head: true })
        .gte("ai_checked_at", iso);
      if (error) fail(error, "comment count failed");
      return count ?? 0;
    },
  };
}

export function createCommentsHandlers({
  env = process.env,
  store = defaultCommentsStore(env),
  moderate = (input) => moderateComment({
    ...input, apiKey: env.ANTHROPIC_API_KEY, model: env.TIP_MODERATION_MODEL || env.SHOT_MODERATION_MODEL,
  }),
  now = () => new Date(),
  logError = (...args) => console.error(...args),
} = {}) {
  const unavailable = () => json({ error: "Comments are not available yet" }, 503);

  async function viewer(request) {
    const token = bearer(request);
    if (!token) return null;
    try { return await store.getUser(token); } catch { return null; }
  }

  async function GET(request) {
    if (!store) return unavailable();
    const placeKey = new URL(request.url).searchParams.get("place")?.trim();
    if (!isTipPlaceKey(placeKey)) return json({ error: "place is required" }, 400);
    try {
      // A failed token check makes the caller anonymous; it must not hide public comments.
      const user = await viewer(request);
      const viewerId = user?.id ?? null;
      return json({
        threads: threadComments(await store.listComments(placeKey, viewerId), viewerId),
        viewer: user ? { name: user.name } : null,
      });
    } catch (error) {
      if (error instanceof CommentsUnavailable) return unavailable();
      logError("Comments list failed", { message: error?.message });
      return json({ error: "Could not read the discussion" }, 502);
    }
  }

  async function POST(request) {
    if (!store) return unavailable();
    const token = bearer(request);
    if (!token) return json({ error: "Sign in to join the discussion" }, 401);

    let body;
    try { body = await request.json(); } catch { return json({ error: "Send a JSON body" }, 400); }

    const user = await viewer(request);
    if (!user) return json({ error: "Sign in to join the discussion" }, 401);

    const { value, error } = validateCommentRequest(body);
    if (error) return json({ error }, 400);

    let inserted;
    try {
      if (value.parent_id) {
        const parentError = replyParentError(await store.getComment(value.parent_id), value.place_key);
        if (parentError) return json({ error: parentError }, 400);
      }
      if (await store.countSharedSince(user.id, startOfUtcDay(now())) >= COMMENTS_PER_USER_DAY) {
        return json({ error: "That is a lot of comments for one day. Try again tomorrow." }, 429);
      }
      inserted = await store.insertComment({
        ...value, user_id: user.id, author_name: user.name || "Reader", status: "pending",
      });
    } catch (insertError) {
      if (insertError instanceof CommentsUnavailable) return unavailable();
      logError("Comment insert failed", { message: insertError?.message });
      return json({ error: "Could not save the comment" }, 502);
    }

    // From here the comment exists. Anything that goes wrong leaves it pending.
    const comment = (status, reason, held = false) => json({
      comment: {
        id: inserted.id, parentId: value.parent_id, text: value.body, author: user.name || "Reader",
        status, reason, mine: true, held, createdAt: inserted.created_at ?? now().toISOString(), replies: [],
      },
    }, 201);
    if (!env.ANTHROPIC_API_KEY) return comment("pending", "Waiting for a check.");
    try {
      const checked = await store.countCheckedSince(startOfUtcDay(now()));
      if (dailyLimitReached(checked, dailyLimitFrom(env.COMMENT_MODERATION_DAILY_LIMIT))) {
        return comment("pending", "Waiting for a check.");
      }
      const verdict = await moderate({ text: value.body });
      const status = statusForVerdict(verdict.verdict);
      await store.updateComment(inserted.id, {
        status, status_reason: verdict.reason, ai_checked_at: now().toISOString(),
      }, "pending");
      return comment(status, verdict.reason, status === "pending");
    } catch (checkError) {
      logError("Comment check failed", { message: checkError?.message });
      return comment("pending", "Waiting for a check.");
    }
  }

  async function DELETE(request) {
    if (!store) return unavailable();
    const user = await viewer(request);
    if (!user) return json({ error: "Sign in to remove a comment" }, 401);
    const id = commentIdFrom(new URL(request.url).searchParams.get("id"));
    if (!id) return json({ error: "id is required" }, 400);
    try {
      if (!await store.removeOwnComment(id, user.id)) {
        return json({ error: "That comment is not yours, or it is already gone" }, 404);
      }
      return json({ removed: id });
    } catch (error) {
      if (error instanceof CommentsUnavailable) return unavailable();
      logError("Comment delete failed", { message: error?.message });
      return json({ error: "Could not remove the comment" }, 502);
    }
  }

  return { GET, POST, DELETE };
}

const handlers = createCommentsHandlers();
export const GET = (request) => handlers.GET(request);
export const POST = (request) => handlers.POST(request);
export const DELETE = (request) => handlers.DELETE(request);
