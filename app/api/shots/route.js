// Visitors' shots of a place (#157): list what may be shown, and take a new one.
//
// GET    /api/shots?place=<key>   approved shots, plus the caller's own when a token is sent
// GET    /api/shots?mine=1        the caller's own shots, every place (#55); token required
// POST   /api/shots               { placeKey, workKey, storagePath, kind, referenceUrl, caption, placeName }
//                                 with Authorization: Bearer <supabase access token>
// DELETE /api/shots?id=<uuid>     the caller takes their own shot down, row and file
//
// The browser uploads the file to the private `place-shots` bucket under its own folder
// first; this route records it (under the caller's token, so RLS decides), then runs the
// AI check with the service role. A check that cannot run leaves the shot pending.

import { createClient } from "@supabase/supabase-js";

import {
  OWN_SHOTS_LIMIT, SHOTS_BUCKET, SHOTS_PER_USER_DAY, ownShots, validateShotRequest, visibleShots,
} from "../../lib/place-shots.mjs";
import {
  dailyLimitFrom, dailyLimitReached, moderateShot, startOfUtcDay, statusForVerdict,
} from "../../lib/shot-moderation.mjs";
import { matchFrameUrl, matchPatch, matchShotToFrame } from "../../lib/shot-frame-match.mjs";
import { shotIdFromParam, shotPageModel } from "../../lib/shot-page.mjs";

export const runtime = "nodejs";

const noStore = { "Cache-Control": "private, no-store" };
const SIGNED_URL_SECONDS = 60 * 60;
const LIST_LIMIT = 24;

function json(body, status = 200) {
  return Response.json(body, { status, headers: noStore });
}

function bearer(request) {
  return (request.headers.get("authorization") || "").replace(/^Bearer\s+/i, "").trim();
}

export function defaultShotsStore(env = process.env) {
  const url = env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !anonKey || !serviceKey) return null;

  const service = createClient(url, serviceKey, { auth: { persistSession: false } });
  const asUser = (token) => createClient(url, anonKey, {
    auth: { persistSession: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  });

  return {
    async getUser(token) {
      const { data, error } = await service.auth.getUser(token);
      return error || !data?.user?.id ? null : { id: data.user.id };
    },
    async insertShot(token, row) {
      const { data, error } = await asUser(token).from("place_shots").insert(row).select("id").single();
      if (error) throw new Error(`shot insert failed: ${error.message}`);
      return data;
    },
    // Approved shots, plus the viewer's own pending ones — never other people's pending
    // rows, which would otherwise crowd the approved ones out of the limit.
    async listShots(placeKey, viewerId = null) {
      const read = (columns) => {
        const query = service.from("place_shots").select(columns).eq("place_key", placeKey);
        return (viewerId
          ? query.or(`status.eq.approved,and(status.eq.pending,user_id.eq.${viewerId})`)
          : query.eq("status", "approved")
        ).order("created_at", { ascending: false }).limit(LIST_LIMIT);
      };
      const columns = "id, user_id, kind, caption, reference_url, status, storage_path, created_at, ai_checked_at";
      let { data, error } = await read(`${columns}, heading_deg, tilt_deg`);
      // Until the aim migration runs the columns don't exist (42703); shots still list.
      if (error?.code === "42703" || /heading_deg|tilt_deg/.test(error?.message ?? "")) ({ data, error } = await read(columns));
      if (error) throw new Error(`shot list failed: ${error.message}`);
      return data ?? [];
    },
    async listOwnShots(userId) {
      const { data, error } = await service
        .from("place_shots")
        .select("id, user_id, kind, caption, status, storage_path, place_name, created_at, ai_checked_at")
        .eq("user_id", userId)
        .neq("status", "rejected")
        .order("created_at", { ascending: false })
        .limit(OWN_SHOTS_LIMIT);
      if (error) throw new Error(`own shot list failed: ${error.message}`);
      return data ?? [];
    },
    // The row only when it belongs to `userId`, so nobody can delete another's shot.
    async getOwnShot(id, userId) {
      const { data, error } = await service
        .from("place_shots")
        .select("id, user_id, storage_path")
        .eq("id", id)
        .eq("user_id", userId)
        .maybeSingle();
      if (error) throw new Error(`shot read failed: ${error.message}`);
      return data ?? null;
    },
    async deleteShot(id) {
      const { error } = await service.from("place_shots").delete().eq("id", id);
      if (error) throw new Error(`shot delete failed: ${error.message}`);
    },
    // One shot for its public page: approved only, so a held-back photo has no page.
    async getApprovedShot(id) {
      const { data, error } = await service
        .from("place_shots")
        .select("id, kind, caption, reference_url, status, storage_path, place_name, created_at")
        .eq("id", id)
        .eq("status", "approved")
        .maybeSingle();
      if (error) throw new Error(`shot read failed: ${error.message}`);
      return data ?? null;
    },
    // The row a report acts on: approved only, so a report cannot reach a held shot.
    async getShotForReport(id) {
      const { data, error } = await service
        .from("place_shots")
        .select("id, user_id, status, storage_path")
        .eq("id", id)
        .eq("status", "approved")
        .maybeSingle();
      if (error) throw new Error(`shot read failed: ${error.message}`);
      return data ?? null;
    },
    async signUrls(paths) {
      if (!paths.length) return {};
      const { data, error } = await service.storage.from(SHOTS_BUCKET).createSignedUrls(paths, SIGNED_URL_SECONDS);
      if (error) throw new Error(`signing failed: ${error.message}`);
      return Object.fromEntries((data ?? []).filter((item) => item.signedUrl).map((item) => [item.path, item.signedUrl]));
    },
    async downloadShot(path) {
      const { data, error } = await service.storage.from(SHOTS_BUCKET).download(path);
      if (error || !data) throw new Error(`download failed: ${error?.message ?? "empty"}`);
      return new Uint8Array(await data.arrayBuffer());
    },
    async updateShot(id, patch) {
      const { error } = await service.from("place_shots").update(patch).eq("id", id);
      if (error) throw new Error(`shot update failed: ${error.message}`);
    },
    async removeObject(path) {
      await service.storage.from(SHOTS_BUCKET).remove([path]);
    },
    async countSharedSince(userId, iso) {
      const { count, error } = await service
        .from("place_shots")
        .select("id", { count: "exact", head: true })
        .eq("user_id", userId)
        .gte("created_at", iso);
      if (error) throw new Error(`count failed: ${error.message}`);
      return count ?? 0;
    },
    async countCheckedSince(iso) {
      const { count, error } = await service
        .from("place_shots")
        .select("id", { count: "exact", head: true })
        .gte("ai_checked_at", iso);
      if (error) throw new Error(`count failed: ${error.message}`);
      return count ?? 0;
    },
  };
}

// The shot behind /shot/<id>, with a signed URL for its photo. null when there is nothing
// to show (unknown id, not approved, shots not configured); throws when the read fails,
// so the page answers 500 instead of a 404 that says the shot is gone.
export async function loadSharedShot(id, { store = defaultShotsStore() } = {}) {
  const shotId = shotIdFromParam(id);
  if (!shotId || !store?.getApprovedShot) return null;
  const model = shotPageModel(await store.getApprovedShot(shotId));
  if (!model) return null;
  const urls = await store.signUrls([model.storagePath]);
  const url = urls[model.storagePath];
  if (!url) throw new Error("shot url could not be signed");
  const { storagePath, ...shot } = model;
  return { ...shot, url };
}

export function createShotsHandlers({
  env = process.env,
  store = defaultShotsStore(env),
  moderate = (input) => moderateShot({
    ...input, apiKey: env.ANTHROPIC_API_KEY, model: env.SHOT_MODERATION_MODEL,
  }),
  matchFrame = (input) => matchShotToFrame({
    ...input, apiKey: env.ANTHROPIC_API_KEY, model: env.SHOT_MODERATION_MODEL,
  }),
  now = () => new Date(),
  logError = (...args) => console.error(...args),
} = {}) {
  async function GET(request) {
    if (!store) return json({ error: "Shots are not configured" }, 503);
    const params = new URL(request.url).searchParams;
    if (params.get("mine") === "1") return listMine(request);
    const placeKey = params.get("place")?.trim();
    if (!placeKey) return json({ error: "place is required" }, 400);
    try {
      const token = bearer(request);
      // A failed token check makes the caller anonymous; it must not hide public shots.
      const viewer = token ? await store.getUser(token).catch(() => null) : null;
      const viewerId = viewer?.id ?? null;
      const shots = visibleShots(await store.listShots(placeKey, viewerId), viewerId).slice(0, LIST_LIMIT);
      const urls = await store.signUrls(shots.map((shot) => shot.storagePath));
      return json({
        shots: shots
          .filter((shot) => urls[shot.storagePath])
          .map(({ storagePath, ...shot }) => ({ ...shot, url: urls[storagePath] })),
      });
    } catch (error) {
      logError("Shots list failed", { message: error?.message });
      return json({ error: "Could not read shots" }, 502);
    }
  }

  async function signedIn(request) {
    const token = bearer(request);
    if (!token) return null;
    try { return await store.getUser(token); } catch { return null; }
  }

  async function listMine(request) {
    const user = await signedIn(request);
    if (!user) return json({ error: "Sign in to see your shots" }, 401);
    try {
      const shots = ownShots(await store.listOwnShots(user.id), user.id);
      const urls = await store.signUrls(shots.map((shot) => shot.storagePath));
      return json({
        shots: shots
          .filter((shot) => urls[shot.storagePath])
          .map(({ storagePath, ...shot }) => ({ ...shot, url: urls[storagePath] })),
      });
    } catch (error) {
      logError("Own shots list failed", { message: error?.message });
      return json({ error: "Could not read your shots" }, 502);
    }
  }

  // A person may take their own photo down at any time, whatever its state. The row goes
  // first: a row without a file only fails to sign and drops out of every list, while a
  // file without a row would stay in storage for good.
  async function DELETE(request) {
    if (!store) return json({ error: "Shots are not configured" }, 503);
    const user = await signedIn(request);
    if (!user) return json({ error: "Sign in to remove a shot" }, 401);
    const id = shotIdFromParam(new URL(request.url).searchParams.get("id"));
    if (!id) return json({ error: "id is required" }, 400);
    try {
      const shot = await store.getOwnShot(id, user.id);
      if (!shot) return json({ error: "That shot is not yours, or it is already gone" }, 404);
      await store.deleteShot(shot.id);
      await store.removeObject(shot.storage_path).catch((error) => {
        logError("Shot file removal failed", { message: error?.message });
      });
      return json({ removed: shot.id });
    } catch (error) {
      logError("Shot delete failed", { message: error?.message });
      return json({ error: "Could not remove the shot" }, 502);
    }
  }

  async function POST(request) {
    if (!store) return json({ error: "Shots are not configured" }, 503);
    const token = bearer(request);
    if (!token) return json({ error: "Sign in to share a shot" }, 401);

    let body;
    try { body = await request.json(); } catch { return json({ error: "Send a JSON body" }, 400); }

    let user;
    try { user = await store.getUser(token); } catch { user = null; }
    if (!user) return json({ error: "Sign in to share a shot" }, 401);

    const { value, error } = validateShotRequest(body, user.id);
    if (error) return json({ error }, 400);

    // Past the per-account cap the upload is dropped: the file is the reader's own
    // (validated above), and keeping it with no row would leave it in storage for good.
    try {
      if (await store.countSharedSince(user.id, startOfUtcDay(now())) >= SHOTS_PER_USER_DAY) {
        await store.removeObject(value.storage_path).catch(() => {});
        return json({ error: "That is a lot of shots for one day. Try again tomorrow." }, 429);
      }
    } catch (countError) {
      logError("Shot count failed", { message: countError?.message });
      return json({ error: "Could not save the shot" }, 502);
    }

    let inserted;
    try {
      inserted = await store.insertShot(token, { ...value, user_id: user.id, status: "pending" });
    } catch (insertError) {
      logError("Shot insert failed", { message: insertError?.message });
      await store.removeObject(value.storage_path).catch(() => {});
      return json({ error: "Could not save the shot" }, 502);
    }

    // From here the shot exists. Anything that goes wrong leaves it pending, never lost.
    const pending = (reason) => json({ shot: { id: inserted.id, status: "pending", reason } }, 201);
    if (!env.ANTHROPIC_API_KEY) return pending("Waiting for a check.");
    try {
      const checked = await store.countCheckedSince(startOfUtcDay(now()));
      if (dailyLimitReached(checked, dailyLimitFrom(env.SHOT_MODERATION_DAILY_LIMIT))) {
        return pending("Waiting for a check.");
      }
      const bytes = await store.downloadShot(value.storage_path);
      const verdict = await moderate({ bytes });
      const status = statusForVerdict(verdict.verdict);
      // A recreation is shown as "then | now" only when a second look confirms the
      // visitor stood where the camera stood (#59). A failed look counts as "not shown".
      let kind = value.kind;
      let matchPatchFields = {};
      const frameUrl = status === "approved" && kind === "recreation" ? matchFrameUrl(value.reference_url) : null;
      if (frameUrl) {
        let match = null;
        try {
          match = await matchFrame({ bytes, frameUrl });
        } catch (matchError) {
          logError("Shot frame match failed", { message: matchError?.message });
        }
        matchPatchFields = matchPatch(match);
        kind = matchPatchFields.kind ?? kind;
      }
      await store.updateShot(inserted.id, {
        status, status_reason: verdict.reason, ai_checked_at: now().toISOString(), ...matchPatchFields,
      });
      // A rejected shot is removed from storage, not only hidden from the list (#157).
      if (status === "rejected") await store.removeObject(value.storage_path);
      return json({ shot: { id: inserted.id, status, kind, reason: verdict.reason } }, 201);
    } catch (checkError) {
      logError("Shot check failed", { message: checkError?.message });
      return pending("Waiting for a check.");
    }
  }

  return { GET, POST, DELETE };
}

const handlers = createShotsHandlers();
export const GET = (request) => handlers.GET(request);
export const POST = (request) => handlers.POST(request);
export const DELETE = (request) => handlers.DELETE(request);
