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
        if (match) out.push({ selector: stack[stack.length - 1], value: match[1].trim() });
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
const UNDER_TWELVE = new Map([
  // 40 declarations at 1.77.0, down from 66. The 26 that left were 0.72rem (11.52px) and 0.74rem (11.84px):
  // within half a pixel of the 12px floor, so they took the floor, which is `var(--fs-tiny)`. What is left is
  // 11.2px and below, and each of those sits in a box — a 15px badge, a seven-column header, a printed table —
  // whose fit can only be judged rendered. That is the next tranche's work, not this one's.
  ['.nav-item .nav-badge', ['0.7']],
  ['.searchbox kbd', ['0.68']],
  ['.avatar.sm', ['0.7']],
  ['.mk-footer-col h3', ['0.7']],
  ['.page-foot', ['0.7']],
  ['.doc-kind', ['0.68']],
  ['.doc-stamp', ['0.68']],
  ['.doc-eyebrow', ['0.64']],
  ['.doc-foot', ['0.7']],
  ['.med-option-tag', ['0.58']],
  ['.med-schedule', ['0.6']],
  ['.rx-chip', ['0.68']],
  ['.rx-line-flag', ['0.68']],
  ['.rx-abbrev', ['0.66']],
  ['.settings-rail-label', ['0.62']],
  ['.settings-rail-foot-blurb', ['0.68']],
  ['.rx-patient b', ['0.68']],
  ['.rx-table th', ['0.68']],
  ['.rx-lang', ['0.7']],
  ['.rx-salt', ['0.68']],
  ['.rx-eyebrow', ['0.66']],
  ['.lang-label', ['0.62']],
  ['.week-grid th', ['0.7']],
  ['.wk-day', ['0.64']],
  ['.slot-group-label', ['0.68']],
  ['.pick-note', ['0.58']],
  ['.logo-drop', ['0.7']],
  ['.logo-note, .logo-error', ['0.68']],
  ['.history-key', ['0.68']],
  ['.history-line .tag', ['0.7']],
  ['.cons-kpis .kpi .kpi-label', ['0.7', '0.66']],
  ['.kpi .kpi-label', ['0.7']],
  ['.kpi .kpi-meta', ['0.66']],
  ['.grid.kpi-compactable .kpi-label', ['0.68']],
  ['.grid.kpi-compactable .kpi-meta', ['0.63']],
  ['.sched-kpis .kpi-label, .sched-kpis .kpi-tile > span:last-child', ['0.64']],
  ['.eyebrow', ['0.7']],
  ['.rx-template-copy span', ['.69']],
  ['.invoice-sheet .doc-table th', ['.66']],
]);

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
    { selector: '.chart .axis-label', value: '12px', why: 'recharts draws its axes into an SVG, where rem does not resolve' },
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
    const allowed = UNDER_TWELVE.get(declaration.selector) ?? [];
    assert.ok(allowed.includes(declaration.value.replace('rem', '')),
      `${declaration.selector} is ${declaration.value} — under the 12px floor and not in the frozen list. `
      + 'If this is a new label, size it with var(--fs-tiny); if it is a deliberate exception, add it to UNDER_TWELVE with its reason.');
  }
  // The list is exact in both directions. Until 1.77.0 this was `found.length <= 66`, which let a retired entry stay
  // behind and waive nothing — the same failure the design gate's `--report-unused-ignores` exists to catch, missing
  // from the one ledger in this repository that is written by hand.
  assert.equal(found.length, 40, `${found.length} sizes under 12px — the list is the count, not a ceiling`);
  for (const [selector, values] of UNDER_TWELVE) {
    for (const value of values) {
      assert.ok(found.some((d) => d.selector === selector && d.value.replace('rem', '') === value),
        `${selector} ${value}rem is on the frozen list but no longer in the stylesheet — delete the line, the list does not keep history`);
    }
    const present = found.filter((d) => d.selector === selector).map((d) => d.value.replace('rem', ''));
    assert.deepEqual(present.sort(), [...values].sort(), `${selector} has ${present.join(', ')} under 12px and the list says ${values.join(', ')}`);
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
