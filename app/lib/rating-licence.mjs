// Which public ratings the site may show (L-4, licence audit 18.12).
//
// IMDb's ratings come from its dataset, licensed for non-commercial use only, and Rotten
// Tomatoes and Metacritic reach us through OMDb on the same terms. The day anything here is
// sold they must be gone from every page, every API answer and every ranking. TMDB's score
// stays: it falls under the TMDB licence question, which is L-6's switch, not this one.
//
// One switch, read the same way on the server and in the browser:
//   NEXT_PUBLIC_RATINGS=open   only openly licensed ratings (today: TMDB)
//   anything else / unset      every rating we hold, as before
// Turning partner slots on (NEXT_PUBLIC_PARTNER_SLOTS=on) turns this on too, so ads can
// never go live beside IMDb's numbers by someone forgetting the second flag.

export const NONCOMMERCIAL_RATING_SOURCES = Object.freeze(["imdb", "rotten_tomatoes", "metacritic"]);

// `process.env.NEXT_PUBLIC_*` is written out in full so Next inlines it into the browser
// bundle; a destructured or computed read would be undefined there.
function defaultEnv() {
  return {
    NEXT_PUBLIC_RATINGS: process.env.NEXT_PUBLIC_RATINGS,
    NEXT_PUBLIC_PARTNER_SLOTS: process.env.NEXT_PUBLIC_PARTNER_SLOTS,
  };
}

export function ratingsRestricted(env = defaultEnv()) {
  const mode = String(env?.NEXT_PUBLIC_RATINGS ?? "").trim().toLowerCase();
  const partners = String(env?.NEXT_PUBLIC_PARTNER_SLOTS ?? "").trim().toLowerCase();
  return mode === "open" || partners === "on";
}

export function isRatingSourceShown(source, env = defaultEnv()) {
  return !(ratingsRestricted(env) && NONCOMMERCIAL_RATING_SOURCES.includes(source));
}

// Rows of { source, … }; anything that is not an array is an empty list.
export function shownRatings(rows, env = defaultEnv()) {
  if (!Array.isArray(rows)) return [];
  return ratingsRestricted(env) ? rows.filter((row) => isRatingSourceShown(row?.source, env)) : rows;
}

// The sources a ranking may use, in the caller's order of preference.
export function shownSources(sources, env = defaultEnv()) {
  return sources.filter((source) => isRatingSourceShown(source, env));
}

// Map rows carry `films: [{ imdb, imdb_votes, … }]`. The SQL already leaves IMDb out when
// the ranked sources do, and this makes sure of it for every read, old functions included.
export function scrubFilmRatings(rows, env = defaultEnv()) {
  if (!ratingsRestricted(env) || !Array.isArray(rows)) return rows;
  return rows.map((row) => (Array.isArray(row?.films)
    ? { ...row, films: row.films.map((film) => (film && typeof film === "object" ? { ...film, imdb: null, imdb_votes: null } : film)) }
    : row));
}
