import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { initials } from '../src/lib/text.mjs';
import { tokenLabel } from '../src/lib/queue.mjs';
import { formatMoney } from '../src/lib/money.mjs';

/**
 * Worst-case data, kept as a regression test.
 *
 * Every screen in this product was designed against kind data: two-word names, counts that never
 * need a separator, every optional field filled in. The values below are the opposite, and they are
 * not contrived — a Marathi name written in Devanagari, a surname eleven characters long, a doctor
 * whose record says only "Dr", a second doctor with the same first name as the first, a token number
 * that reached three digits. Each one is something a real clinic in this country produces.
 *
 * The method is the `break-ui` skill's: change the *data*, never the markup, and pin what broke.
 * `docs/INTERACTION-AUDIT.md` §2 is the report this file came from.
 */

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const read = (p) => readFileSync(join(root, p), 'utf8');
const css = read('src/styles.css').replace(/\/\*[\s\S]*?\*\//g, '');

/** One worst-case day, mixed across rows the way real data is. */
const WORST = {
  doctors: [
    'Dr. Ann Mary Montgomery III',      // honorific + middle name + suffix
    'Dr',                               // a record with the title and nothing else
    'डॉ. रमेश पाटील',                    // Devanagari, dropping a vowel sign is the classic break
    'Dr. 👩‍⚕️ Sharma',                   // an emoji where a first name goes
    'Aleksandra Wiśniewska-Kowalczyk',   // 30 characters, hyphenated
  ],
  tokens: [1, 9, 10, 99, 100, 1000],
  patients: ['Jo', 'Aarav Sharma', 'Lakshmi Venkataraman Subramaniam Iyer'],
};

test('initials survive the names a clinic actually holds', () => {
  const cases = [
    ['Dr. Anita Rao', 'AR', 'the honorific is not her initial'],
    ['Dr', '?', 'a title with no name still gets a mark, not an empty circle'],
    ['Jo', 'J', 'a one-word, two-letter name'],
    ['Dr. Ann Mary Montgomery III', 'AM', 'first and last, not first and second'],
    ['डॉ. रमेश पाटील', 'रपा', 'one grapheme cluster per name — the vowel sign stays with its consonant'],
    ['Dr. 👩‍⚕️ Sharma', 'S', 'an emoji is not a letter, so it is not an initial'],
    ['👩‍⚕️', '👩‍⚕️', 'but an emoji-only name is still a name'],
    ['Aleksandra Wiśniewska-Kowalczyk', 'AW', 'diacritics and a hyphen'],
    ['V Kowalski', 'VK', '"V" as a first name is a name, not a numeral'],
    ['Kowalski Jr.', 'K', 'the suffix goes, the surname stays'],
    ['श्रीमती सुनीता देशमुख', 'सुदे', 'the Marathi honorific goes too'],
    ['', '?', 'no name at all'],
    [null, '?', 'a null name must not throw'],
  ];
  for (const [name, expected, why] of cases) {
    assert.equal(initials(name), expected, `${JSON.stringify(name)} — ${why}`);
  }
  // Never half a character: every result is whole grapheme clusters.
  for (const name of Object.values(WORST).flat()) {
    const out = initials(String(name));
    assert.equal(typeof out, 'string');
    assert.equal(/[\uD800-\uDBFF]$/.test(out), false, `${name} produced half a surrogate pair`);
  }
});

test('tokens stay one shape at three digits', () => {
  assert.equal(tokenLabel(1), 'T-01');
  assert.equal(tokenLabel(9), 'T-09');
  assert.equal(tokenLabel(100), 'T-100', 'a busy day does not lose the zero padding rule');
  assert.equal(tokenLabel(1000), 'T-1000');
  // The library always answers in the "T-nn" shape, even with no number, because a row needs one.
  assert.equal(tokenLabel(null), 'T-—');
  // The board is the exception: its largest element shows a bare dash rather than "T-—", a prefix
  // promising a number that is not there.
  const board = read('src/components/WaitingBoardView.jsx');
  assert.match(board, /col\.serving == null \? '—' : tokenLabel\(col\.serving\)/);
  // Still numbers, still compared down a column: tabular figures, or they jitter as they change.
  assert.match(css, /\.waitboard-token \{[\s\S]*?font-variant-numeric: tabular-nums/);
  assert.match(css, /\.money, \.count, \.num, \.metric \{ font-variant-numeric: tabular-nums; \}/);
});

test('money is integer paise and renders with a separator, never a float', () => {
  assert.equal(formatMoney(0), '₹0');
  assert.equal(formatMoney(123450), '₹1,234.50');
  assert.equal(formatMoney(100000000), '₹10,00,000', 'the Indian grouping, not the western one');
  assert.equal(formatMoney(1), '₹0.01');
  assert.equal(formatMoney(null), '₹0', 'a missing amount is zero, not "NaN" or "undefined"');
});

test('a long doctor name wraps on the board instead of being cut with no way to ask', () => {
  // The board is read from four metres: an ellipsis there is a name nobody can recover.
  const name = css.match(/\.waitboard-doc-name \{[^}]*\}/)?.[0] ?? '';
  assert.match(name, /-webkit-line-clamp: 2/, 'two lines, then a clamp');
  assert.match(name, /overflow-wrap: anywhere/, 'one long surname still has somewhere to break');
  assert.doesNotMatch(name, /text-overflow: ellipsis/, 'the name is not truncated with nothing behind it');
  // The specialty underneath can be long too ("Consultant Diabetologist").
  assert.match(css, /\.waitboard-doc span \{[^}]*overflow-wrap: anywhere/);
});

test('every place that prints a count handles one of them', () => {
  // The public page is the one that says a noun after a number.
  const booking = read('src/pages/PublicBooking.jsx');
  assert.match(booking, /doctor\{doctors\.length === 1 \? '' : 's'\}/, '"1 doctor", not "1 doctors"');
  // Everything else prints a count with no noun, which cannot be wrong at 1.
  const board = read('src/components/WaitingBoardView.jsx');
  assert.match(board, /yet to arrive|expected/);
  assert.equal(/\$\{?\w+\}? (members|doctors|patients)\b/.test(board), false, 'no bare plural on the board');
});

test('the menu hint is on the type scale, not invented beside it', () => {
  // 11px was the one size in the workspace that was not a step in `--fs-*`. It is the sentence
  // under "Delete patient", which somebody reads before pressing it.
  assert.match(css, /\.record-menu-hint \{ font-size: var\(--fs-tiny\)/, 'the hint uses the scale, not a literal');
  assert.equal(/0\.6875rem/.test(css), false, 'and the off-scale literal is gone from both places that used it');
  assert.match(css, /--fs-tiny: 0\.75rem/, 'which is still 12px');
});

test('nothing renders raw markup from data', () => {
  for (const file of ['src/components/WaitingBoardView.jsx', 'src/pages/PublicBooking.jsx', 'src/pages/WaitingBoard.jsx']) {
    assert.equal(/dangerouslySetInnerHTML/.test(read(file)), false, `${file} renders data as text`);
  }
});
