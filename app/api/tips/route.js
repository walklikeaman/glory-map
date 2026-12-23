// Readers' tips on a place (G-2).
//
// GET    /api/tips?place=<key>   approved tips, plus the caller's own pending ones when a token is sent
// POST   /api/tips               { placeKey, placeName, text } with Authorization: Bearer <supabase access token>
// DELETE /api/tips?id=<uuid>     the caller takes their own tip down
//
// The tip is inserted with the service role after this route's checks (the table has no
// insert policy), then checked by a model. A check that cannot run leaves the tip pending, never lost:
// scripts/recheck-pending-tips.mjs checks it again in the nightly data run.
// Until the place_tips table exists every call answers 503 and the browser shows nothing.

import { createClient } from "@supabase/supabase-js";

import {
  TIPS_LIST_LIMIT, TIPS_PER_USER_DAY, isTipPlaceKey, moderateTip, validateTipRequest, visibleTips,
} from "../../lib/place-tips.mjs";
import {
  dailyLimitFrom, dailyLimitReached, startOfUtcDay, statusForVerdict,
} from "../../lib/shot-moderation.mjs";
import { shotIdFromParam } from "../../lib/shot-page.mjs";

export const runtime = "nodejs";

const noStore = { "Cache-Control": "private, no-store" };

function json(body, status = 200) {
  return Response.json(body, { status, headers: noStore });
}

function bearer(request) {
  return (request.headers.get("authorization") || "").replace(/^Bearer\s+/i, "").trim();
}

// PostgREST says "relation does not exist" (42P01) or "could not find the table" (PGRST205)
// while the migration is not applied: that is "not available", not a failure to log.
function missingTable(error) {
  return error?.code === "42P01" || error?.code === "PGRST205";
}

export class TipsUnavailable extends Error {}

function fail(error, what) {
  if (missingTable(error)) throw new TipsUnavailable(what);
  throw new Error(`${what}: ${error.message}`);
}

export function defaultTipsStore(env = process.env) {
  const url = env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) return null;

  const service = createClient(url, serviceKey, { auth: { persistSession: false } });

  return {
    async getUser(token) {
      const { data, error } = await service.auth.getUser(token);
      return error || !data?.user?.id ? null : { id: data.user.id };
    },
    // Approved tips, plus the viewer's own pending ones — never other people's pending
    // rows, which would otherwise crowd the approved ones out of the limit.
    async listTips(placeKey, viewerId = null) {
      let query = service
        .from("place_tips")
        .select("id, user_id, body, status, created_at, ai_checked_at")
        .eq("place_key", placeKey);
      query = viewerId
        ? query.or(`status.eq.approved,and(status.eq.pending,user_id.eq.${viewerId})`)
        : query.eq("status", "approved");
      const { data, error } = await query.order("created_at", { ascending: false }).limit(TIPS_LIST_LIMIT);
      if (error) fail(error, "tip list failed");
      return data ?? [];
    },
    // With the service role: there is no insert policy, so every row has passed this
    // route's checks (place key, text rules, daily cap).
    async insertTip(row) {
      const { data, error } = await service.from("place_tips").insert(row).select("id").single();
      if (error) fail(error, "tip insert failed");
      return data;
    },
    // Only while still pending: a tip its author removed during the check stays removed.
    async updateTip(id, patch) {
      const { error } = await service.from("place_tips").update(patch).eq("id", id).eq("status", "pending");
      if (error) fail(error, "tip update failed");
    },
    // Only a row that belongs to `userId` is taken down. It is marked `removed`, not
    // deleted, so the daily cap still counts it: post, delete and post again must not buy
    // more paid checks.
    async removeOwnTip(id, userId) {
      const { data, error } = await service
        .from("place_tips")
        .update({ status: "removed" })
        .eq("id", id)
        .eq("user_id", userId)
        .neq("status", "removed")
        .select("id");
      if (error) fail(error, "tip delete failed");
      return (data ?? []).length > 0;
    },
    async countSharedSince(userId, iso) {
      const { count, error } = await service
        .from("place_tips")
        .select("id", { count: "exact", head: true })
        .eq("user_id", userId)
        .gte("created_at", iso);
      if (error) fail(error, "tip count failed");
      return count ?? 0;
    },
    async countCheckedSince(iso) {
      const { count, error } = await service
        .from("place_tips")
        .select("id", { count: "exact", head: true })
        .gte("ai_checked_at", iso);
      if (error) fail(error, "tip count failed");
      return count ?? 0;
    },
  };
}

export function createTipsHandlers({
  env = process.env,
  store = defaultTipsStore(env),
  moderate = (input) => moderateTip({
    ...input, apiKey: env.ANTHROPIC_API_KEY, model: env.TIP_MODERATION_MODEL || env.SHOT_MODERATION_MODEL,
  }),
  now = () => new Date(),
  logError = (...args) => console.error(...args),
} = {}) {
  const unavailable = () => json({ error: "Tips are not available yet" }, 503);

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
      // A failed token check makes the caller anonymous; it must not hide public tips.
      const viewerId = (await viewer(request))?.id ?? null;
      return json({ tips: visibleTips(await store.listTips(placeKey, viewerId), viewerId) });
    } catch (error) {
      if (error instanceof TipsUnavailable) return unavailable();
      logError("Tips list failed", { message: error?.message });
      return json({ error: "Could not read tips" }, 502);
    }
  }

  async function POST(request) {
    if (!store) return unavailable();
    const token = bearer(request);
    if (!token) return json({ error: "Sign in to leave a tip" }, 401);

    let body;
    try { body = await request.json(); } catch { return json({ error: "Send a JSON body" }, 400); }

    const user = await viewer(request);
    if (!user) return json({ error: "Sign in to leave a tip" }, 401);

    const { value, error } = validateTipRequest(body);
    if (error) return json({ error }, 400);

    let inserted;
    try {
      if (await store.countSharedSince(user.id, startOfUtcDay(now())) >= TIPS_PER_USER_DAY) {
        return json({ error: "That is a lot of tips for one day. Try again tomorrow." }, 429);
      }
      inserted = await store.insertTip({ ...value, user_id: user.id, status: "pending" });
    } catch (insertError) {
      if (insertError instanceof TipsUnavailable) return unavailable();
      logError("Tip insert failed", { message: insertError?.message });
      return json({ error: "Could not save the tip" }, 502);
    }

    // From here the tip exists. Anything that goes wrong leaves it pending.
    const tip = (status, reason, held = false) => json({
      tip: { id: inserted.id, text: value.body, status, reason, mine: true, held },
    }, 201);
    if (!env.ANTHROPIC_API_KEY) return tip("pending", "Waiting for a check.");
    try {
      const checked = await store.countCheckedSince(startOfUtcDay(now()));
      if (dailyLimitReached(checked, dailyLimitFrom(env.TIP_MODERATION_DAILY_LIMIT))) {
        return tip("pending", "Waiting for a check.");
      }
      const verdict = await moderate({ text: value.body });
      const status = statusForVerdict(verdict.verdict);
      await store.updateTip(inserted.id, {
        status, status_reason: verdict.reason, ai_checked_at: now().toISOString(),
      });
      return tip(status, verdict.reason, status === "pending");
    } catch (checkError) {
      logError("Tip check failed", { message: checkError?.message });
      return tip("pending", "Waiting for a check.");
    }
  }

  async function DELETE(request) {
    if (!store) return unavailable();
    const user = await viewer(request);
    if (!user) return json({ error: "Sign in to remove a tip" }, 401);
    const id = shotIdFromParam(new URL(request.url).searchParams.get("id"));
    if (!id) return json({ error: "id is required" }, 400);
    try {
      if (!await store.removeOwnTip(id, user.id)) {
        return json({ error: "That tip is not yours, or it is already gone" }, 404);
      }
      return json({ removed: id });
    } catch (error) {
      if (error instanceof TipsUnavailable) return unavailable();
      logError("Tip delete failed", { message: error?.message });
      return json({ error: "Could not remove the tip" }, 502);
    }
  }

  return { GET, POST, DELETE };
}

const handlers = createTipsHandlers();
export const GET = (request) => handlers.GET(request);
export const POST = (request) => handlers.POST(request);
export const DELETE = (request) => handlers.DELETE(request);
