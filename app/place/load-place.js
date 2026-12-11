// One place as the place page and its preview card read it. The route handler is called
// in-process (see the place page); `cache` makes the metadata, the page and the card share
// one read per request.

import { cache } from "react";

import { GET as placeRoute } from "../api/place/route.js";
import { placeIdFromSlug } from "../lib/place-url.mjs";
import { readRoute } from "../lib/page-load.mjs";

// null for a place we do not hold; a failed read throws, so a page answers 500, not 404.
export const loadPlace = cache(async (slug) => {
  const id = placeIdFromSlug(slug);
  // A slug carrying no uuid is not a place, and it is answered here rather than by asking
  // the database about a string somebody typed.
  if (!id) return null;
  const response = await placeRoute(
    new Request(`https://glorymap.local/api/place?id=${encodeURIComponent(id)}`),
  );
  const payload = await readRoute(response, "The place page");
  // The route 404s a place with no rows, so anything that got here has facts. The title is
  // still the minimum a page needs to print.
  return payload?.place?.name ? payload : null;
});

// For a preview, which must never hold up or break the page it describes: a slow or failed
// read is the plain GloryMap preview.
export async function loadPlaceForPreview(slug, { timeoutMs = 2500 } = {}) {
  let timer;
  const timeout = new Promise((resolve) => { timer = setTimeout(() => resolve(null), timeoutMs); });
  try {
    return await Promise.race([loadPlace(slug).catch(() => null), timeout]);
  } finally {
    clearTimeout(timer);
  }
}
