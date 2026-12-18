// Tours and hotels near a place, a city or a film trip: the partner slots of the
// monetisation plan (2026-12-18, item 3).
//
// Off unless NEXT_PUBLIC_PARTNER_SLOTS says otherwise, so production shows nothing until
// Nikita has registered with the programs himself and the TMDB licence question is
// settled. Three modes:
//   off      (default) no slot anywhere.
//   preview  the slot with plain search links and no partner IDs, to check the design on
//            a preview deploy. Only where NEXT_PUBLIC_VERCEL_ENV is preview or development.
//   on       only partners with an ID set, each link carrying that ID. A partner without
//            an ID is left out rather than shown as an unpaid link.
// Partner IDs are not secrets (they travel in every link), so they are NEXT_PUBLIC_ and
// can be read by the client components too.

export const PARTNER_MODES = Object.freeze(["off", "preview", "on"]);

export const PARTNERS = Object.freeze([
  {
    id: "getyourguide",
    name: "GetYourGuide",
    kind: "tours",
    env: "NEXT_PUBLIC_GYG_PARTNER_ID",
    href(query, partnerId) {
      const url = new URL("https://www.getyourguide.com/s/");
      url.searchParams.set("q", query);
      if (partnerId) url.searchParams.set("partner_id", partnerId);
      return url.href;
    },
  },
  {
    id: "viator",
    name: "Viator",
    kind: "tours",
    env: "NEXT_PUBLIC_VIATOR_PID",
    href(query, partnerId, extra = {}) {
      const url = new URL("https://www.viator.com/searchResults/all");
      url.searchParams.set("text", query);
      if (partnerId) {
        url.searchParams.set("pid", partnerId);
        url.searchParams.set("mcid", extra.mcid || "42383");
        url.searchParams.set("medium", "link");
      }
      return url.href;
    },
  },
  {
    id: "booking",
    name: "Booking.com",
    kind: "hotels",
    env: "NEXT_PUBLIC_BOOKING_AID",
    href(query, partnerId) {
      const url = new URL("https://www.booking.com/searchresults.html");
      url.searchParams.set("ss", query);
      if (partnerId) url.searchParams.set("aid", partnerId);
      return url.href;
    },
  },
]);

// Literal process.env reads: Next.js inlines NEXT_PUBLIC_ values only when they are
// written out in full, so a lookup by computed name would be empty in the browser.
export function partnerConfigFromEnv() {
  return partnerConfig({
    mode: process.env.NEXT_PUBLIC_PARTNER_SLOTS,
    deployment: process.env.NEXT_PUBLIC_VERCEL_ENV,
    ids: {
      getyourguide: process.env.NEXT_PUBLIC_GYG_PARTNER_ID,
      viator: process.env.NEXT_PUBLIC_VIATOR_PID,
      booking: process.env.NEXT_PUBLIC_BOOKING_AID,
    },
    viatorMcid: process.env.NEXT_PUBLIC_VIATOR_MCID,
  });
}

// An ID is a short run of letters, digits, dashes and underscores. Anything else (a
// pasted URL, a placeholder with spaces) is treated as no ID at all.
function cleanId(value) {
  const id = String(value ?? "").trim();
  return /^[A-Za-z0-9_-]{1,64}$/.test(id) ? id : null;
}

export function partnerConfig({ mode, deployment, ids = {}, viatorMcid } = {}) {
  let wanted = String(mode ?? "").trim().toLowerCase();
  if (!PARTNER_MODES.includes(wanted)) wanted = "off";
  // Placeholder links are for checking the layout, never for the public site. Allowed
  // only where the deployment SAYS it is a preview or a dev build: an unset value (self
  // hosting, system variables not exposed) is treated as production.
  if (wanted === "preview" && !["preview", "development"].includes(String(deployment ?? "").trim())) wanted = "off";
  const clean = {};
  for (const partner of PARTNERS) clean[partner.id] = cleanId(ids[partner.id]);
  return { mode: wanted, ids: clean, viatorMcid: cleanId(viatorMcid) };
}

function text(value) {
  return String(value ?? "").replace(/\s+/g, " ").trim();
}

// What to search for. Tours are sold by city, so a tour search asks for the city and
// falls back to the place; a hotel search asks for the place itself, then the city.
function queries({ name, city, country }) {
  const place = text(name);
  const town = text(city);
  const land = text(country);
  const townQuery = [town, land].filter(Boolean).join(", ");
  const placeQuery = place && town && place !== town ? `${place}, ${town}` : place || townQuery;
  return { tours: town || place, hotels: placeQuery || townQuery };
}

const HEADINGS = {
  place: "Tours and hotels near here",
  city: "Tours and hotels in",
  trip: "Tours and hotels for this trip",
};

// The slot for one page, or null when nothing should be drawn: the flag is off, there is
// nothing to search for, or (mode on) no partner has an ID.
export function partnerSlot(config, { context = "place", name, city, country } = {}) {
  if (!config || config.mode === "off") return null;
  const q = queries({ name, city, country });
  if (!q.tours && !q.hotels) return null;

  const links = [];
  for (const partner of PARTNERS) {
    const id = config.ids?.[partner.id] ?? null;
    if (config.mode === "on" && !id) continue;
    const query = partner.kind === "hotels" ? q.hotels : q.tours;
    if (!query) continue;
    links.push({
      partner: partner.id,
      kind: partner.kind,
      label: partner.kind === "hotels" ? `Hotels nearby on ${partner.name}` : `Tours on ${partner.name}`,
      href: partner.href(query, config.mode === "on" ? id : null, { mcid: config.viatorMcid }),
    });
  }
  if (!links.length) return null;

  const town = text(city) || text(name);
  return {
    mode: config.mode,
    heading: context === "city" ? `${HEADINGS.city} ${town}` : HEADINGS[context] ?? HEADINGS.place,
    // Said whenever a link can earn money, before anyone clicks it.
    note: config.mode === "on"
      ? "Partner links: GloryMap may earn a commission if you book. It does not change the price."
      : "Preview: plain search links, no partner IDs yet.",
    links,
  };
}
