// The film trip card (#62): one picture of the places a reader has stood at, to share.
//
// It is made in the browser from what the browser already holds: the check-ins
// ("I'm here", place-marks.mjs), which live on this device only, and the reader's own
// shared photos. Nothing is uploaded to make it, and it exists only when the reader
// presses the button, so it is private until they send it somewhere themselves.
//
// Demo check-ins are left out: they are somebody else's position, not a footstep. Only
// approved shots are used: a held-back photo is not shown anywhere, this card included.
//
// The middle of the card is the trip's own shape, the visited points joined in the order
// they were visited, drawn on a plain ground. No map tiles: a basemap would need its own
// credit and licence on a picture that leaves the app.
//
// Pure, so the numbers are testable without a canvas. The browser draws it.

export const TRIP_CARD = Object.freeze({ width: 1080, height: 1350, margin: 64 });
export const MAX_PLACES_LISTED = 6;
export const MAX_PHOTOS = 3;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function monthYear(at) {
  const date = new Date(at);
  return `${MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()}`;
}

function dateSpan(times) {
  if (!times.length) return "";
  const first = monthYear(Math.min(...times));
  const last = monthYear(Math.max(...times));
  return first === last ? first : `${first} – ${last}`;
}

function plural(count, word) {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

// What the card says and shows. null when there is nothing real to put on it.
export function tripCardModel(marks, shots = []) {
  const visits = Object.values(marks?.visited ?? {})
    .filter((visit) => visit && !visit.demo && Number.isFinite(visit.at))
    .sort((left, right) => left.at - right.at);
  if (!visits.length) return null;
  const films = [...new Set(visits.map((visit) => String(visit.film ?? "").trim()).filter(Boolean))];
  const photos = (Array.isArray(shots) ? shots : [])
    .filter((shot) => shot?.status === "approved" && typeof shot.url === "string" && shot.url)
    .slice(0, MAX_PHOTOS)
    .map((shot) => ({ url: shot.url, place: shot.placeName ?? null }));
  const newestFirst = [...visits].reverse();
  return {
    title: "My film trip",
    summary: [plural(visits.length, "place"), films.length ? plural(films.length, "film") : null, dateSpan(visits.map((v) => v.at))]
      .filter(Boolean).join(" · "),
    // Oldest first: the line on the card runs in the order the reader walked it.
    points: visits.map((visit) => visit.position).filter(isPosition),
    places: newestFirst.slice(0, MAX_PLACES_LISTED).map((visit) => ({
      place: String(visit.place ?? "").trim() || "A place",
      film: String(visit.film ?? "").trim() || null,
    })),
    more: Math.max(0, visits.length - MAX_PLACES_LISTED),
    photos,
    shareText: films.length
      ? `I've stood where ${films.length === 1 ? films[0] : `${films.length} films`} ${films.length === 1 ? "was" : "were"} filmed: ${plural(visits.length, "place")} so far.`
      : `My film trip so far: ${plural(visits.length, "place")}.`,
  };
}

function isPosition(value) {
  return Array.isArray(value) && value.length === 2 && value.every(Number.isFinite)
    && Math.abs(value[0]) <= 90 && Math.abs(value[1]) <= 180;
}

// Where each part goes. The photo row is there only when there are photos; the trip's
// shape takes the room otherwise.
export function tripCardLayout(photoCount = 0, spec = TRIP_CARD) {
  const { width, height, margin } = spec;
  const inner = width - margin * 2;
  const header = { x: margin, y: margin, width: inner, height: 150 };
  const footer = { x: margin, y: height - margin - 40, width: inner, height: 40 };
  const list = { x: margin, y: footer.y - 40 - 300, width: inner, height: 300 };
  const photosHeight = photoCount > 0 ? 260 : 0;
  const gap = 16;
  const photoTop = list.y - 32 - photosHeight;
  const photoWidth = photoCount > 0 ? (inner - gap * (photoCount - 1)) / photoCount : 0;
  const photos = Array.from({ length: photoCount }, (_, index) => ({
    x: margin + index * (photoWidth + gap), y: photoTop, width: photoWidth, height: photosHeight,
  }));
  const shapeTop = header.y + header.height + 24;
  const shapeBottom = (photoCount > 0 ? photoTop : list.y) - 32;
  return {
    width, height, header, footer, list, photos,
    shape: { x: margin, y: shapeTop, width: inner, height: Math.max(0, shapeBottom - shapeTop) },
  };
}

// The visited points fitted into `box`, north up, with longitude squeezed by the
// latitude's cosine so a city keeps its shape. One point, or several at the same spot,
// sit in the middle. Far-apart trips (London, then Dubrovnik) still fit: it is a shape,
// not a map, and the card never claims a scale.
export function projectTrip(points, box, padding = 40) {
  const valid = (Array.isArray(points) ? points : []).filter(isPosition);
  if (!valid.length) return [];
  const lats = valid.map(([lat]) => lat);
  const midLat = (Math.min(...lats) + Math.max(...lats)) / 2;
  const squeeze = Math.cos((midLat * Math.PI) / 180) || 1;
  const xs = valid.map(([, lng]) => lng * squeeze);
  const ys = valid.map(([lat]) => lat);
  const spanX = Math.max(...xs) - Math.min(...xs);
  const spanY = Math.max(...ys) - Math.min(...ys);
  const centreX = box.x + box.width / 2;
  const centreY = box.y + box.height / 2;
  const span = Math.max(spanX / Math.max(1, box.width - padding * 2), spanY / Math.max(1, box.height - padding * 2));
  if (!(span > 0)) return valid.map(() => ({ x: centreX, y: centreY }));
  const midX = (Math.max(...xs) + Math.min(...xs)) / 2;
  const midY = (Math.max(...ys) + Math.min(...ys)) / 2;
  return valid.map((_, index) => ({
    x: centreX + (xs[index] - midX) / span,
    y: centreY - (ys[index] - midY) / span,
  }));
}

export function tripCardFileName(now = new Date()) {
  return `glorymap-film-trip-${now.toISOString().slice(0, 10)}.jpg`;
}
