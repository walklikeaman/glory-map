// The name a candidate place is printed under.
//
// Some sources hand us names the way a search box stores them: all in lower case.
// Measured 06.12: 113 queue rows, most from reelstreets and movielocations, read like
// "2 rue françois ier, 75008 paris" or "pont louis-philippe, 75004 paris". The place is
// real; only the casing is lost. So a name with no capital letter at all gets one back,
// word by word, and a name that already has capitals is left exactly as the source wrote
// it, because "McDonald's" and "IJsselmeer" are right and no rule here knows better.
//
// A few of those rows are not places at all but the credit under a photo:
// "wikimedia / timsdad", "flickr / paul_si", "istockphoto/espeascod". Those get no name,
// and a row without a name is not shown.

// A credit line in the name column: a photo site or "photo", then a slash, bar or colon.
export const PHOTO_CREDIT_NAME = /^(wikipedia|wikimedia(\s+commons)?|commons|flickr|istock(photo)?|shutterstock|alamy|getty(\s*images)?|unsplash|photograph|photo|image|courtesy)\s*[/|:]/i;

// Words that stay lower case inside a name: French, English, Spanish, Italian, German
// articles and prepositions. The first word of a name is capitalised regardless.
const SMALL_WORDS = new Set([
  "de", "du", "des", "la", "le", "les", "et", "en", "sur", "sous", "aux", "au",
  "of", "the", "and", "on", "in", "at", "by", "upon", "to", "for", "a", "an",
  "del", "y", "da", "di", "dei", "della", "von", "van", "der", "den", "und",
]);
const ROMAN = /^(i{1,3}|iv|vi{0,3}|ix|xi{0,3})$/;

function capitalise(word) {
  return word.charAt(0).toLocaleUpperCase("en") + word.slice(1);
}

function caseWord(word, first) {
  // "d'artagnan", "l'étoile": the elision stays small and the word after it is a name.
  const elided = /^([dl])['’](.+)$/u.exec(word);
  if (elided) return `${first ? capitalise(elided[1]) : elided[1]}'${capitalise(elided[2])}`;
  if (ROMAN.test(word) && !(word === "i" && first)) return word.toUpperCase();
  if (!first && SMALL_WORDS.has(word)) return word;
  return capitalise(word);
}

function titleCase(name) {
  let first = true;
  // Split on spaces and hyphens, keeping them, so "louis-philippe" and
  // "saint-germain-des-prés" come back joined the way they went in.
  return name.split(/([\s\-–]+)/u).map((part) => {
    if (!part || /^[\s\-–]+$/u.test(part)) return part;
    // A leading bracket or quote is not the word.
    const [, lead, word, tail] = /^([("“']*)(.*?)([)"”',.;:]*)$/u.exec(part);
    if (!word || !/\p{L}/u.test(word)) return part;
    const cased = caseWord(word, first);
    // After a comma a new part of the address starts: "…, la défense" is "La Défense".
    first = tail.includes(",");
    return `${lead}${cased}${tail}`;
  }).join("");
}

export function isPhotoCreditName(value) {
  return PHOTO_CREDIT_NAME.test(String(value ?? "").trim());
}

// null when there is nothing to print: empty, or a photo credit.
export function displayPlaceName(value) {
  const name = String(value ?? "").replace(/\s+/g, " ").trim();
  if (!name || isPhotoCreditName(name)) return null;
  const hasLetters = /\p{L}/u.test(name);
  const hasCapital = /\p{Lu}/u.test(name);
  return hasLetters && !hasCapital ? titleCase(name) : name;
}
