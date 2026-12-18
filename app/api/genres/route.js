// GET /api/genres?kind=film&id=603 — a work's genres, for the voice guide's tone (#68).
//
// Not stored: we have no genre column, and a tone is a nicety that must not need a
// migration. The answer is cached a week at the edge, so each work costs one call.
//
// Source: TMDB by default; GENRES_SOURCE=wikidata reads Wikidata P136 instead (CC0, no
// TMDB call), the first step off TMDB while its commercial terms are open
// (docs/tmdb-licence-audit.md). The id in the URL stays the TMDB id either way: it is a
// fact Wikidata holds too (P4947 / P4983), so the client does not change.

import { requestTmdb } from "../../lib/tmdb-request.mjs";
import { parseTmdbMovieId } from "../../lib/tmdb-images.mjs";
import { USER_AGENT } from "../../lib/user-agent.mjs";
import {
  genreLabelsFromSparql, genreNamesFromLabels, wikidataGenresUrl,
} from "../../lib/wikidata-genres.mjs";

export const runtime = "nodejs";

const TIMEOUT_MS = 2500;
// SPARQL on an indexed id answers in well under a second, but its tail is longer than TMDB's.
const WIKIDATA_TIMEOUT_MS = 4000;
const cacheHeaders = { "Cache-Control": "public, max-age=604800, stale-while-revalidate=2592000" };
const KINDS = new Set(["film", "series"]);

export function createGenresHandler({
  env = process.env,
  fetchImpl = fetch,
  logError = console.error,
} = {}) {
  return async function GET(request) {
    const params = new URL(request.url).searchParams;
    const kind = params.get("kind") ?? "film";
    const id = parseTmdbMovieId(params.get("id"));
    if (!KINDS.has(kind) || !id) {
      return Response.json({ error: "Provide a film or series TMDB id." }, { status: 400 });
    }

    // No genre is a valid answer: the guide keeps its warm default. So every failure
    // below is an empty list, not an error the player would have to handle.
    const none = (reason) => Response.json({ genres: [], reason });

    if (env.GENRES_SOURCE === "wikidata") {
      try {
        const response = await fetchImpl(wikidataGenresUrl(kind, id), {
          headers: { Accept: "application/sparql-results+json", "User-Agent": USER_AGENT },
          signal: AbortSignal.timeout(WIKIDATA_TIMEOUT_MS),
        });
        if (!response?.ok) {
          logError(`genres: wikidata ${kind}/${id} responded ${response?.status}`);
          return none(`http_${response?.status ?? "unknown"}`);
        }
        const genres = genreNamesFromLabels(genreLabelsFromSparql(await response.json()));
        return Response.json({ genres, source: "wikidata" }, { headers: cacheHeaders });
      } catch (error) {
        logError(`genres: wikidata lookup failed for ${kind}/${id}`, error);
        return none("threw");
      }
    }

    if (!env.TMDB_API_READ_ACCESS_TOKEN && !env.TMDB_API_KEY) return none("no_credentials");

    try {
      const attempt = await requestTmdb(kind, id, { env, fetchImpl, timeoutMs: TIMEOUT_MS });
      if (!attempt?.response?.ok) {
        logError(`genres: tmdb ${kind}/${id} responded ${attempt?.response?.status}`);
        return none(`http_${attempt?.response?.status ?? "unknown"}`);
      }
      const detail = await attempt.response.json();
      const genres = (Array.isArray(detail?.genres) ? detail.genres : [])
        .map((genre) => genre?.name)
        .filter((name) => typeof name === "string" && name.trim());
      return Response.json({ genres }, { headers: cacheHeaders });
    } catch (error) {
      logError(`genres: tmdb lookup failed for ${kind}/${id}`, error);
      return none("threw");
    }
  };
}

export const GET = createGenresHandler();
