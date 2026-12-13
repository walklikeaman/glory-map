// Which images a preview card can actually draw.
//
// The card renderer (next/og) draws JPEG and PNG only. TMDB answers some posters as WebP
// at the same .jpg URL, and those come out as an empty gap or a blank panel (seen on the
// London card, 13.12: Mission: Impossible - Rogue Nation). So a card checks first and
// draws only what it can.

const DRAWABLE = /^image\/(jpeg|png)\b/i;

export async function drawableImages(urls, { max = Infinity, timeoutMs = 2000, fetchImpl = fetch } = {}) {
  const list = (Array.isArray(urls) ? urls : []).filter(Boolean);
  const checked = await Promise.all(list.map(async (url) => {
    try {
      const response = await fetchImpl(url, { method: "HEAD", signal: AbortSignal.timeout(timeoutMs) });
      return response.ok && DRAWABLE.test(response.headers.get("content-type") ?? "") ? url : null;
    } catch {
      return null;
    }
  }));
  return checked.filter(Boolean).slice(0, max);
}

export async function drawableImage(url, options) {
  return (await drawableImages([url], { ...options, max: 1 }))[0] ?? null;
}
