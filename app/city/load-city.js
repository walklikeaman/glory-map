// One city page as the page, its metadata and its preview card read it. The route handler
// is called in-process; `cache` makes the three share one read per request.

import { cache } from "react";

import { GET as cityRoute } from "../api/directory/city/route.js";
import { readRoute } from "../lib/page-load.mjs";

export const loadCity = cache(async (slug, page) => {
  const url = new URL("https://glorymap.local/api/directory/city");
  url.searchParams.set("slug", slug);
  if (page) url.searchParams.set("page", page);
  const response = await cityRoute(new Request(url));
  return readRoute(response, "The city page");
});

// For a preview, which must never hold up or break the page it describes: a slow or failed
// read is the plain GloryMap preview.
export async function loadCityForPreview(slug, { timeoutMs = 2500 } = {}) {
  let timer;
  const timeout = new Promise((resolve) => { timer = setTimeout(() => resolve(null), timeoutMs); });
  try {
    return await Promise.race([loadCity(slug, undefined).catch(() => null), timeout]);
  } finally {
    clearTimeout(timer);
  }
}
