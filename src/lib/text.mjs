/**
 * Small text helpers shared by forms and print views.
 *
 * Split out of `logic.mjs` in v1.29.0.
 */

export function ordinalSuffix(n) {
  const v = n % 100;
  if (v >= 11 && v <= 13) return 'th';
  return ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th';
}

// ---------------------------------------------------------------------------
// Formatting helpers
// ---------------------------------------------------------------------------

/**
 * Two characters for an avatar — the thing a person is shown when there is no picture.
 *
 * This used to be `split(/\s+/).slice(0, 2).map((p) => p[0])`, which is what every codebase writes
 * and what demo data never contradicts. Against the names this product actually holds it produced:
 *
 *   "Dr. Anita Rao"          -> "DA"   the honorific is not her initial
 *   "Dr. 👩‍⚕️ Sharma"         -> "\ud83d\udc69"  half of an emoji, rendered as a replacement glyph,
 *                                      because `[0]` is one UTF-16 unit and not one character
 *   "डॉ. रमेश पाटील"         -> "डप"   correct only by luck; vowel signs detach on other names
 *
 * So: drop titles and generational suffixes, segment by grapheme cluster (`Intl.Segmenter`, which
 * knows an emoji is one character and that a Devanagari vowel sign belongs to its consonant), keep
 * words that contain a letter, and take the first name's first letter plus the last name's — what a
 * person writes on a form, and what stays stable when a middle name is added.
 *
 * `'?'` when there is no usable name at all: an avatar with a mark in it is honest, an empty
 * circle reads as a broken image. `tests/break-ui.test.mjs` holds the worst-case table.
 */

/** Titles that are not names, in the two scripts these records are written in. */
const HONORIFICS = new Set([
  'dr', 'mr', 'mrs', 'ms', 'miss', 'prof', 'smt', 'sri', 'shri', 'sadhu', 'kum',
  'डॉ', 'डा', 'श्री', 'श्रीमती', 'सौ', 'कु', 'प्रा',
]);
/** Suffixes that follow the surname and are not the surname. */
const SUFFIXES = new Set(['jr', 'sr', 'ii', 'iii', 'iv', 'phd', 'md']);

const graphemes = (text) => {
  if (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function') {
    return [...new Intl.Segmenter('en', { granularity: 'grapheme' }).segment(text)].map((s) => s.segment);
  }
  return Array.from(text); // code points: still better than UTF-16 units
};

/** The first character of a word, if it is a letter. `''` for a word made only of emoji. */
const firstLetter = (word) => graphemes(word).find((g) => /\p{L}/u.test(g)) ?? '';

export function initials(name = '') {
  const words = String(name ?? '')
    .normalize('NFC')
    .split(/\s+/)
    .map((w) => w.replace(/[.,]+$/, ''))
    .filter(Boolean)
    .filter((w) => !HONORIFICS.has(w.toLowerCase()));
  // A suffix is only a suffix at the end: "V" as a first name is a name.
  while (words.length > 1 && SUFFIXES.has(words[words.length - 1].toLowerCase())) words.pop();
  if (!words.length) return '?';
  const named = words.filter(firstLetter);
  if (!named.length) return graphemes(words[0])[0] ?? '?'; // an emoji-only name is still a name
  const first = firstLetter(named[0]);
  const last = named.length > 1 ? firstLetter(named[named.length - 1]) : '';
  return `${first}${last}`.toLocaleUpperCase();
}

export function titleCase(value = '') {
  return value.replace(/\w\S*/g, (w) => w[0].toUpperCase() + w.slice(1).toLowerCase());
}

export function slugify(value = '') {
  return value.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
}

// ---------------------------------------------------------------------------
// Appointments
// ---------------------------------------------------------------------------
