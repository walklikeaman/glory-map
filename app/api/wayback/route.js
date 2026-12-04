import { USER_AGENT } from "../../lib/user-agent.mjs";
import { WAYBACK_CONFIG_URL, waybackReleases } from "../../lib/wayback.mjs";

export const runtime = "nodejs";

// GET /api/wayback → { releases: [{ id, date }, …] }, oldest first.
//
// The list of Esri World Imagery Wayback releases, for the dated satellite lens (#159).
// Read on the server and trimmed from ~60 KB of config to what the lens needs; a new
// release appears every few weeks, so a day at the edge is plenty. A failed read answers
// 502 uncached, and the lens says the archive could not be reached.
export function createWaybackHandler({
  fetchImpl = fetch,
  timeoutMs = 6000,
  logError = (...args) => console.error(...args),
} = {}) {
  return async function GET() {
    try {
      const response = await fetchImpl(WAYBACK_CONFIG_URL, {
        headers: { Accept: "application/json", "User-Agent": USER_AGENT },
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!response.ok) throw new Error(`wayback config ${response.status}`);
      const releases = waybackReleases(await response.json());
      if (!releases.length) throw new Error("wayback config had no dated releases");
      return Response.json(
        { releases },
        { headers: { "Cache-Control": "public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800" } },
      );
    } catch (error) {
      logError("Wayback request failed", { message: error?.message });
      return Response.json({ error: "Could not load the satellite archive" }, { status: 502, headers: { "Cache-Control": "no-store" } });
    }
  };
}

export const GET = createWaybackHandler();
