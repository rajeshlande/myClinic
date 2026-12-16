import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/*
 * The design-tool waivers, kept honest.
 *
 * `npx impeccable detect` is not a dependency of this project (see IMPECCABLE-PLAN.md): it is
 * run by hand and, from 1.68.0, as a pinned CI step. Its findings are waived where the design
 * is deliberate, and a waiver is a claim — "this rule fired here and we meant it" — so it has
 * to be reviewable, and it has to be in the one place the detector reads: a single-line comment
 * directly above the line it excuses. A waiver written above the selector, or written across
 * three lines, reads as a waiver to a human and does nothing to the tool. That failure mode is
 * silent, which is why it is pinned here rather than trusted.
 *
 * The detector has its own guard (`detect --report-unused-ignores`), and this test is the same
 * idea inside `npm test`: a waiver that names no reason, or that has drifted off its line, is a
 * lie that will eventually swallow a real finding.
 */

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const read = (p) => readFileSync(join(root, p), 'utf8');
const code = (p) => read(p)
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/(^|[^:])\/\/.*$/gm, '$1');

test('every detector waiver is one line, names its rule, and carries a reason', () => {
  const lines = read('src/styles.css').split('\n');
  const waivers = lines
    .map((line, index) => ({ line, index }))
    .filter(({ line }) => /impeccable-disable/.test(line));

  assert.equal(waivers.length, 3, 'the three deliberate exceptions, and only those three');
  for (const { line, index } of waivers) {
    assert.match(line, /\/\* impeccable-disable-next-line [a-z][a-z-]*: \S.*\*\/$/,
      `a waiver must be a single-line comment naming a rule and a reason: ${line.trim()}`);
    // The detector reads the declaration on the very next line. Above a selector it waives nothing.
    const next = lines[index + 1] ?? '';
    assert.ok(next.trim() && next.includes(';'),
      `a waiver must sit directly above the declaration it excuses: ${line.trim()}`);
  }

  const ids = waivers.map(({ line }) => /impeccable-disable-next-line ([a-z-]+):/.exec(line)[1]);
  // Two rules are broken in three places: the notice's aside bar, Arial for one Firefox print sheet, and Inter
  // on the @font-face declarations (1.89.1) — the detector is right that Inter is everywhere, and the face is
  // still this product's. Sorted, so the assertion says "these three, and nothing new".
  assert.deepEqual(ids.sort(), ['overused-font', 'overused-font', 'side-tab'],
    'the rules this app means to break, and only those');
});

test('the board carries the doctor’s colour in a swatch, not in an accent border', () => {
  // impeccable's border-accent-on-rounded rule fired on the accent bar the board shipped with in
  // 1.67.0. It was right: a 3px bar over a rounded card is the shape that makes a screen look
  // machine-made, and on a television it competed with the token, which is the point of the card.
  const css = code('src/styles.css');
  const block = css.slice(css.indexOf('.waitboard-col {'), css.indexOf('.waitboard-doc {'));
  assert.ok(block.length > 0, 'the board column still has its rule');
  assert.doesNotMatch(block, /border-top:\s*3px/, 'no accent bar along the top edge');
  assert.match(block, /border:\s*1px solid var\(--wb-line\)/, 'one neutral border, and the radius stays');
  assert.match(css, /\.waitboard-swatch \{[^}]*width: 10px/, 'the colour is a swatch beside the name');

  const view = code('src/components/WaitingBoardView.jsx');
  assert.match(view, /waitboard-swatch/, 'the swatch is rendered');
  assert.match(view, /background: col\.color \|\| 'var\(--wb-accent\)'/, 'from the doctor’s own colour, with a fallback');
  assert.doesNotMatch(view, /--col-accent/, 'the custom property the bar needed is gone');
});

test('the dead day board the detector tripped over is gone, and the live one is untouched', () => {
  // `.slot`, `.slot.now` and `.day-grid` were the retired day board: no JSX, no public HTML and
  // no test rendered them (the board was rebuilt as DayBoard's `day-board-*`). Deleting dead CSS
  // is the honest answer to a finding on code that never renders — a waiver would have claimed
  // the design meant it.
  const css = code('src/styles.css');
  assert.doesNotMatch(css, /\.slot\.now/, 'the flagged rule is gone');
  assert.doesNotMatch(css, /\.day-grid/, 'and the container it lived in');
  assert.doesNotMatch(css, /button\.slot:hover/, 'and its siblings');
  // The week grid is live (components/DayBoard.jsx renders it) and must not be collateral.
  assert.match(css, /\.week-grid \{ width: 100%/, 'the week grid is still styled');
  assert.match(read('src/components/DayBoard.jsx'), /className="week-grid"/, 'and still rendered');
  assert.match(css, /\.slot-picker \{/, 'the appointment slot picker is a different thing and stays');
  assert.match(css, /\.pub-slot\b/, 'so does the public one');
});
