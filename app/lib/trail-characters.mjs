// Follow one character through the story trail (#76): "Follow Bond", "Follow Harry".
//
// Who the characters are comes from Wikidata: the work's own character list (P674) and
// the roles its cast play (P161 with a P453 or P4633 qualifier). Which scene is whose
// comes from the scene's plot line, the quote the trail was placed from: a scene is a
// character's when that line names them. Nothing is guessed by a model and nothing new
// is stored, so it costs nothing and works for every trail already extracted.
//
// **It cannot spoil.** It reads only scenes the reader can already see: a scene past the
// reader's progress arrives from /api/scenes with no beat and no place, so it is never a
// stop and never matches. A character is offered only when they are named in at least
// two of the visible stops, so a chip never announces someone the reader has not met.
//
// Data is thin for many works (Love Actually lists two roles, Match Point none); then
// there is simply nobody to follow, and the trail looks as it did.

export const MIN_FOLLOW_STOPS = 2;
export const MAX_FOLLOWABLE = 6;

const QID = /^Q[1-9]\d*$/;

// Words that are capitalised at the start of a sentence or as a title, so a name made of
// them would match lines it is not in: "Will", "Mr", "Doctor".
const WEAK_TOKENS = new Set([
  "the", "a", "an", "of", "and", "de", "la", "le", "von", "van", "mr", "mrs", "ms", "miss",
  "dr", "sir", "lady", "lord", "king", "queen", "prince", "princess", "doctor", "professor",
  "captain", "agent", "detective", "inspector", "officer", "father", "mother", "uncle",
  "aunt", "young", "old", "will", "grace", "may", "rose", "joy", "hope", "faith", "mark",
  "bill", "sam", "art", "guy", "nick", "jack",
]);
const CAMEO = new Set(["self", "himself", "herself", "themselves", "narrator"]);

export function charactersQuery(qid) {
  if (!QID.test(qid ?? "")) return null;
  return [
    "SELECT DISTINCT ?name WHERE {",
    `  { wd:${qid} wdt:P674 ?c . ?c rdfs:label ?name . FILTER(LANG(?name) = "en") }`,
    `  UNION { wd:${qid} p:P161 ?cast . ?cast pq:P453 ?role . ?role rdfs:label ?name . FILTER(LANG(?name) = "en") }`,
    `  UNION { wd:${qid} p:P161 ?cast . ?cast pq:P4633 ?name . }`,
    "} LIMIT 200",
  ].join("\n");
}

// SPARQL bindings → clean, distinct names. "self" and "himself" are how a cameo is
// recorded, not a character.
export function characterNames(bindings) {
  const seen = new Set();
  const names = [];
  for (const binding of Array.isArray(bindings) ? bindings : []) {
    const name = String(binding?.name?.value ?? "").replace(/\s+/g, " ").trim();
    if (!name || name.length > 60 || !/^\p{Lu}/u.test(name)) continue;
    if (CAMEO.has(name.toLowerCase())) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    names.push(name);
  }
  return names;
}

// The strings that name each character in a plot line: the full name, and each part of
// it that no other character shares and that is not a title or a common word. "Harry
// Potter" is found by "Harry", but not by "Potter" when James and Lily Potter are listed
// too.
export function nameKeys(names) {
  const list = Array.isArray(names) ? names : [];
  const tokensOf = (name) => name.split(/[\s"“”()]+/).map((token) => token.replace(/[.,]$/, "")).filter(Boolean);
  const owners = new Map();
  for (const name of list) {
    for (const token of new Set(tokensOf(name))) {
      owners.set(token, (owners.get(token) ?? 0) + 1);
    }
  }
  return new Map(list.map((name) => {
    const tokens = tokensOf(name).filter((token) => token.length >= 3
      && /^\p{Lu}/u.test(token)
      && !WEAK_TOKENS.has(token.toLowerCase())
      && owners.get(token) === 1);
    return [name, [...new Set([name, ...tokens])]];
  }));
}

// The plot line without its citation. Beats are stored as `"quote" (Wikipedia, Harry
// Potter and the Philosopher's Stone (film))`, and the title in the citation would put
// Harry in every scene.
export function beatText(beat) {
  return String(beat ?? "").replace(/\s*\(Wikipedia,[^]*\)\s*$/u, "").trim();
}

function escape(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// Case-sensitive and on word edges, so "Dent" is not found in "accident" and "Bond" is
// not found in "bondage". A possessive ("M's handling") still counts.
export function mentions(beat, keys) {
  const text = beatText(beat);
  if (!text || !Array.isArray(keys)) return false;
  return keys.some((key) => new RegExp(`(^|[^\\p{L}\\p{N}])${escape(key)}(?![\\p{L}\\p{N}])`, "u").test(text));
}

// The characters worth a chip: named in at least two of the visible stops, most stops
// first, at most six.
export function followableCharacters(stops, names, { min = MIN_FOLLOW_STOPS, max = MAX_FOLLOWABLE } = {}) {
  const keys = nameKeys(names);
  const list = Array.isArray(stops) ? stops : [];
  return [...keys.entries()]
    .map(([name, nameKeyList]) => ({ name, count: list.filter((stop) => mentions(stop?.plot_beat, nameKeyList)).length }))
    .filter((character) => character.count >= min)
    .sort((left, right) => right.count - left.count || left.name.localeCompare(right.name))
    .slice(0, max);
}

// The trail narrowed to one character's scenes, in the order they came. An unknown name
// leaves the trail whole rather than empty.
export function followStops(stops, name, names) {
  const list = Array.isArray(stops) ? stops : [];
  const keys = nameKeys(names).get(name);
  if (!name || !keys) return list;
  return list.filter((stop) => mentions(stop?.plot_beat, keys));
}
