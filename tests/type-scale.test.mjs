import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

/**
 * The type scale is a contract, not a suggestion.
 *
 * `docs/UI-STANDARDS.md` §2 has said "one ramp, six steps, no ad-hoc sizes" since the reskin, while the
 * stylesheet used the ramp for 15 declarations and wrote its own number for 220 others. That is how a
 * product gets 66 sizes below 12px and nobody able to say which ones are deliberate.
 *
 * This file does not resize anything. It fixes the ramp as the only way in — the literals that *were*
 * exactly a step now use the token, so a step change moves every size — and it freezes the exceptions by
 * name, so the next one has to be an argument rather than a habit. The 40 that remain below 12px are the
 * rendered pass's work: they are listed here so that retiring one is a two-line diff and adding one is
 * impossible without reading this comment. 1.77.0 retired 26 of the 66 — everything within half a pixel of the
 * floor — and made the list exact in both directions, so a retired entry can no longer linger and waive nothing.
 */

const css = (await readFile(new URL('../src/styles.css', import.meta.url), 'utf8'))
  .replace(/\/\*[\s\S]*?\*\//g, '');

/** Every `font-size` in the stylesheet, with the rule it belongs to. */
function fontSizeDeclarations(source) {
  const out = [];
  const stack = [];
  let buffer = '';
  for (const character of source) {
    if (character === '{') {
      const opening = buffer.trim().split('\n').pop()?.trim() ?? '';
      stack.push(opening);
      buffer = '';
    } else if (character === '}') {
      buffer = '';
      stack.pop();
    } else {
      buffer += character;
      if (character === ';' && stack.length) {
        const match = buffer.match(/\s*font-size:\s*([^;]+);/);
        // The whole stack, so a rule can be told apart from the same rule inside `@media print`.
        if (match) out.push({ selector: stack[stack.length - 1], value: match[1].trim(), context: stack.slice(0, -1) });
        buffer = '';
      }
    }
  }
  return out;
}

const declarations = fontSizeDeclarations(css);

/** The six steps, and the one place each is declared. */
const STEPS = {
  '--fs-tiny': '0.75rem',
  '--fs-small': '0.8125rem',
  '--fs-body': '0.875rem',
  '--fs-card-title': '1rem',
  '--fs-section': '1rem',
};

/**
 * Sizes that are not on the ramp, and why. Every one of these is a size the ramp cannot express:
 * a root size in pixels, a density step, or a floor that must beat the operating system rather than
 * follow the scale.
 */
const EXCEPTIONS = [
  { selector: 'body', value: '14px', why: 'the root size — a ramp cannot size its own base' },
  { selector: "body[data-density='compact']", value: '13px', why: 'the compact density step, in px because it must not compound with the root' },
  { selector: 'input, textarea, select, .input, .select, .textarea', value: 'max(16px, var(--fs-body))', why: 'iOS zooms the page on focus below 16px, so this floor is a platform rule and cannot be a type step' },
  { selector: ".input, .select, textarea, input[type='text'], input[type='search'], input[type='number'], input[type='date'], input[type='time']", value: '16px', why: 'the same floor under (pointer: coarse), stated in px on purpose' },
  { selector: '.grid.kpi-compactable .kpi-value', value: '1.16rem !important', why: 'must beat inline fontSize on three screens; the only !important font-size in the app' },
];

/**
 * Every declaration under 12px, frozen as {selector: [values]}. Counted: 40 declarations across 39
 * selectors (1.77.0: was 66 across 44, smallest 9.28px). Nothing may be added; removing one means
 * deleting its line here, which is the point — and the test now checks that too.
 */
/**
 * Every declaration still under 12px, at 1.87.0 — 19 of them, and every one is ink on a sheet of paper or the
 * on-screen preview of that sheet. 1.77.0 took the half-pixel band; 1.78.0 raised the 26 that were left, so what
 * remains is a different kind of size: the document family, where the type belongs to the sheet rather than to the
 * screen. Seven of these have a pt twin for paper (`@media print`), which makes the rem value the *preview*; the
 * other seven are the paper size itself, between 7.7pt and 8.4pt — the range a printed footnote, stamp or table
 * header lives in.
 *
 * The list is exact in both directions, each entry says which of the two it is, and every selector here has to be a
 * document selector: screen text may not go under the floor at all. That last rule is the one 1.73.0 could not
 * state, because 66 sizes were under it.
 */
const SUBFLOOR = [
  // The preview of a sheet whose real size is in points.
  { selector: '.page-foot', value: '0.7', why: 'the printed page footer: its paper size is 7.2pt, and this is the preview of it' },
  { selector: '.doc-foot', value: '0.7', why: 'a document footer line: 7.4pt on paper, so the screen shows the preview at the same rank' },
  { selector: '.doc-kind', value: '0.68', why: 'the document kind label: 8pt on paper, the largest of the document set' },
  { selector: '.rx-salt', value: '0.68', why: 'the salt line under a drug: 7pt on paper, where a prescription keeps its detail small' },
  { selector: '.rx-table th', value: '0.68', why: 'the prescription table header: 6.8pt on paper, and the column widths are the paper\'s arithmetic' },
  { selector: '.rx-eyebrow', value: '0.66', why: 'the prescription section eyebrow: 7pt on paper, drawn from the same size as its header' },
  { selector: '.rx-lang', value: '0.7', why: 'the language mark on a prescription: 7pt on paper, and it must not compete with the drug line' },
  // The paper size itself, because the rule is not inside `@media print`.
  { selector: '.doc-stamp', value: '0.68', why: 'a document stamp: no pt twin, so this is the paper size too — 10.9px is 8.2pt, a stamp does not shout' },
  { selector: '.doc-eyebrow', value: '0.64', why: 'the document eyebrow: 10.2px on paper as well, 7.7pt, inside the range a printed label lives in' },
  { selector: '.rx-line-flag', value: '0.68', why: 'a flag on one prescription line: paper size, and it must fit beside the drug it flags' },
  { selector: '.rx-abbrev', value: '0.66', why: 'a dosing abbreviation: paper size, read with the line above it rather than on its own' },
  { selector: '.rx-patient b', value: '0.68', why: 'the patient name on a prescription header: paper size, set against a 12px line by rank, not by size' },
  { selector: '.invoice-sheet .doc-table th', value: '.66', why: 'the printed invoice table header: twelve columns across the 186mm box, where a wider header adds a line to every print' },
  { selector: '.eyebrow', value: '0.7', why: 'the printed eyebrow, declared inside @media print: 8.4pt on paper, untouched by the screen floor' },
  // The day close sheet (1.87.0): a record that is filed and signed, so its labels and footnotes are set at
  // paper rank. The warning bands are not on this list — a band is read, not filed, and sits over the floor.
  { selector: '.dcr-h', value: '0.66', why: 'a section heading on the day close sheet: 10.6px on paper, the rank below a figure, and the figures are the point' },
  { selector: '.dcr-eyebrow', value: '0.6', why: 'the label over a fact on the sheet (branch, closed by, figures): 9.6px on paper, where a label is a caption for the value beside it' },
  { selector: '.dcr-table thead th', value: '0.6', why: 'the money-in table header on the sheet: 9.6px on paper, and the same rank as every other table header in the document family' },
  { selector: '.dcr-fine', value: '0.64', why: 'the footnote under a table on the sheet — what a total does and does not prove: paper size, 7.7pt, the register a printed caveat lives in' },
  { selector: '.dcr-hint', value: '0.62', why: 'the line under a figure on the sheet saying what it counts: paper size, and it has to stay quieter than the number it explains' },
];

/** A size under the floor is allowed only here: the document family, never a screen label. */
const DOCUMENT = /^\.(?:doc-|rx-|page-foot|invoice-sheet|dcr-)/;

test('every font size is a shape the ramp knows', () => {
  // Written after a scripted edit turned 24 declarations into `var(--fs-tiny)m` and the suite stayed green: the
  // sub-12px scan only looked for rem literals, so a broken value simply fell out of it. A browser drops a
  // declaration it cannot parse, so those 23 rules would have rendered at their inherited size with nothing to say
  // so. Any value here that is not one of these five shapes is a typo, and a typo in the only property this file
  // is about is worth a test.
  const SHAPES = /^(?:var\(--[a-z0-9-]+\)|[\d.]+rem|[\d.]+px|[\d.]+pt|max\(.*\)|clamp\(.*\)|inherit)(?: !important)?$/;
  const odd = declarations.filter((d) => !SHAPES.test(d.value));
  assert.deepEqual(odd.map((d) => `${d.selector} { font-size: ${d.value} }`), [],
    'these font sizes are not a token, a rem, a px, a pt, a max() or a clamp()');
});

test('the ramp is declared once, and nothing writes its numbers by hand', () => {
  for (const [token, value] of Object.entries(STEPS)) {
    const declared = [...css.matchAll(new RegExp(`${token}:\\s*([^;]+);`, 'g'))];
    assert.equal(declared.length, 1, `${token} is declared exactly once`);
    assert.equal(declared[0][1].trim(), value, `${token} is ${value}`);
    // A literal twin of a step is the drift this test exists to stop: change the step, and the twin
    // stays behind at the old size with nothing to say so.
    const twins = declarations.filter((d) => d.value === value);
    assert.deepEqual(twins, [], `${value} is written by hand in ${twins.map((t) => t.selector).join(', ')} — use the token`);
  }
  for (const token of ['--fs-page-title']) {
    assert.equal([...css.matchAll(new RegExp(`${token}:\\s*([^;]+);`, 'g'))].length, 1, `${token} is declared once`);
  }
});

test('the sizes that are not in rem at all are the platform ones, and named', () => {
  // Everything else in the stylesheet is rem, em, a clamp() or a print pt. What is left in px is a
  // size the ramp is not allowed to own: the root, the density step, the iOS zoom floor, and text drawn
  // by a canvas or an SVG where rem means nothing.
  const PIXELS = [
    { selector: 'body', value: '14px', why: 'the root size — a ramp cannot size its own base' },
    { selector: 'body', value: '15px', why: 'the print palette restates the root size; same value, on paper' },
    { selector: "body[data-density='compact']", value: '13px', why: 'the compact density step, in px so it does not compound with the root' },
    { selector: "body[data-density='compact']", value: '14px', why: 'the print palette restates the compact density; same value, on paper' },
    { selector: 'input, textarea, select, .input, .select, .textarea', value: 'max(16px, var(--fs-body))', why: 'iOS zooms the page on focus below 16px: a platform floor, not a type step' },
    { selector: ".input, .select, textarea, input[type='text'], input[type='search'], input[type='number'], input[type='date'], input[type='time']", value: '16px', why: 'the same floor under (pointer: coarse)' },
    { selector: '.document-demo', value: '11px', why: 'the DEMO banner is deliberately outside the ramp so nobody mistakes it for content' },
    { selector: '.grid.kpi-compactable .kpi-value', value: '1.16rem !important', why: 'must beat inline fontSize on three screens; the only !important font-size in the app' },
  ];
  const inPixels = declarations.filter((d) => /px/.test(d.value) && !/pt/.test(d.value));
  for (const declaration of inPixels) {
    assert.ok(PIXELS.some((p) => p.selector === declaration.selector && p.value === declaration.value),
      `${declaration.selector} is ${declaration.value} — a px size with no reason on record`);
  }
  for (const exception of PIXELS) {
    assert.ok(declarations.some((d) => d.selector === exception.selector && d.value === exception.value),
      `the exception "${exception.selector} ${exception.value}" is no longer in the stylesheet — remove it from the list`);
  }
});

test('the sizes under 12px are the ones we know about, and no others', () => {
  const found = declarations.filter((d) => {
    const match = d.value.match(/^([\d.]+)rem$/);
    return match && Number.parseFloat(match[1]) < 0.75;
  });
  for (const declaration of found) {
    const named = SUBFLOOR.some((e) => e.selector === declaration.selector && e.value === declaration.value.replace('rem', ''));
    assert.ok(named,
      `${declaration.selector} is ${declaration.value} — under the 12px floor and not on the list. `
      + 'Screen text takes var(--fs-tiny); only a sheet of paper may be smaller, and then it gets a reason.');
  }
  // Exact in both directions: a line for a size that no longer exists waives nothing.
  assert.equal(found.length, SUBFLOOR.length, `${found.length} sizes under 12px and ${SUBFLOOR.length} on the list`);
  for (const entry of SUBFLOOR) {
    assert.ok(found.some((d) => d.selector === entry.selector && d.value.replace('rem', '') === entry.value),
      `${entry.selector} ${entry.value}rem is on the list but no longer in the stylesheet — delete the line, the list does not keep history`);
  }
});

test('nothing on screen is under the floor: what is left is paper', () => {
  // 1.73.0 could not state this rule, because 66 sizes were under it — labels, badges and eyebrows included.
  // 1.77.0 took the band within a pixel of the floor and 1.78.0 took the other 26; what is left is the document
  // family, so the rule can be written down: a size under 12px has to belong to a sheet.
  for (const entry of SUBFLOOR) {
    const declaration = declarations.find((d) => d.selector === entry.selector && d.value.replace('rem', '') === entry.value);
    const onPaper = declaration?.context?.some((c) => c.startsWith('@media print')) ?? false;
    assert.ok(DOCUMENT.test(entry.selector) || onPaper,
      `${entry.selector} is below the floor, is not a document selector, and is not inside @media print — screen text cannot go under 12px`);
    assert.ok(entry.why.length > 60, `${entry.selector}: say whether this is a paper size or a preview of one`);
    assert.match(entry.why, /paper|pt\b|preview|print/i, `${entry.selector}: the reason has to be about the sheet`);
  }
});

test('nothing shouts', () => {
  const shouting = declarations.filter((d) => d.value.includes('!important'));
  const named = EXCEPTIONS.filter((e) => e.value.includes('!important'));
  assert.equal(shouting.length, named.length, `unlisted !important font-size: ${shouting.map((s) => s.selector).join(', ')}`);
  for (const declaration of shouting) {
    assert.ok(named.some((e) => e.selector === declaration.selector && e.value === declaration.value),
      `${declaration.selector} shouts — an inline style or a specificity bug is the real answer`);
  }
});

test('the row of words a receptionist taps all day is legible', () => {
  const source = readFile(new URL('../src/components/AppLayout.jsx', import.meta.url), 'utf8');
  return source.then((jsx) => {
    const block = jsx.slice(jsx.indexOf('const TABS = ['), jsx.indexOf('];', jsx.indexOf('const TABS = [')));
    const labels = [...block.matchAll(/label: '([^']+)'/g)].map((m) => m[1]);
    assert.ok(labels.length >= 4 && labels.length <= 5, `${labels.length} tabs — the arithmetic below assumes five`);

    const tabRule = css.slice(css.indexOf('\n  .tab {'));
    const size = tabRule.slice(0, tabRule.indexOf('}')).match(/font-size:\s*([^;]+);/)[1].trim();
    assert.equal(size, 'var(--fs-tiny)', 'the tab label is a step of the ramp, not a clamp(0.56rem …) that renders 8.96px');

    // Arial-ish advance widths; the same table the slip's layout test uses, because the reasoning is
    // the same one: this is text in a box whose width is known.
    const advance = (char) => {
      if (/[ilI1]/.test(char)) return 0.30;
      if (/[mwMW@%]/.test(char)) return 0.96;
      if (/[A-Z]/.test(char)) return 0.70;
      if (/[a-z0-9]/.test(char)) return 0.56;
      return 0.9;
    };
    for (const [viewport, tabs] of [[320, labels.length], [390, labels.length]]) {
      const available = viewport / tabs - 4; // the rule's own 2px padding a side
      for (const label of labels) {
        const ink = [...label].reduce((t, c) => t + advance(c), 0) * 12;
        assert.ok(ink <= available,
          `"${label}" is ${ink.toFixed(0)}px at 12px in ${available.toFixed(0)}px of tab at ${viewport}px — the size cannot be raised without shortening the word`);
      }
    }
  });
});
