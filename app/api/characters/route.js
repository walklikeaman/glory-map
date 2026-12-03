import { characterNames, charactersQuery } from "../../lib/trail-characters.mjs";
import { USER_AGENT, WIKIDATA_SPARQL } from "../../lib/user-agent.mjs";

export const runtime = "nodejs";

// GET /api/characters?qid=Q4941 → { names: ["James Bond", "Eve Moneypenny", …] }
//
// The characters of one work, for "Follow a character" on the story trail (#76). Public
// facts about a public work, the same for every reader, so the answer is cached a day at
// the edge; a failed read answers 502 and is not cached, and the trail just has nobody
// to follow.
export function createCharactersHandler({
  fetchImpl = fetch,
  timeoutMs = 6000,
  logError = (...args) => console.error(...args),
} = {}) {
  return async function GET(request) {
    const qid = new URL(request.url).searchParams.get("qid");
    const query = charactersQuery(qid);
    if (!query) {
      return Response.json({ error: "qid must be a Wikidata id" }, { status: 400, headers: { "Cache-Control": "no-store" } });
    }
    try {
      const url = new URL(WIKIDATA_SPARQL);
      url.searchParams.set("query", query);
      const response = await fetchImpl(url, {
        headers: { Accept: "application/sparql-results+json", "User-Agent": USER_AGENT },
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!response.ok) throw new Error(`wikidata ${response.status}`);
      const body = await response.json();
      return Response.json(
        { names: characterNames(body?.results?.bindings) },
        { headers: { "Cache-Control": "public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800" } },
      );
    } catch (error) {
      logError("Characters request failed", { qid, message: error?.message });
      return Response.json({ error: "Could not load the characters" }, { status: 502, headers: { "Cache-Control": "no-store" } });
    }
  };
}

export const GET = createCharactersHandler();
