import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

/**
 * Paper is white, and the screen's theme has no opinion about it.
 *
 * The rule this file defends was broken until 1.71.0: `@media print` re-declared the dark tokens, so
 * printing from a dark screen painted `--muted` and `--text-2` — near-white — onto white sheets. The
 * prescription's dose column reads `var(--muted)` and its footers read `var(--text-2)`, so the part of
 * the page a pharmacist reads most carefully was the part that disappeared. Measured here, not argued.
 */

const css = await readFile(new URL('../src/styles.css', import.meta.url), 'utf8');
const printStart = css.indexOf('/* Preserve the pre-reskin document appearance');
assert.notEqual(printStart, -1, 'missing print preservation block');
const printBlock = css.slice(printStart, css.indexOf('\n}\n', css.lastIndexOf('@media print {', css.length)) + 3);

/** Everything from the print block up to the next top-level comment — the print surface. */
const printSurface = css.slice(printStart, css.indexOf('/* Prescription sections are screen groupings'));

const srgb = (channel) => {
  const c = channel / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};
const luminance = (hex) => {
  const value = hex.replace('#', '');
  const [r, g, b] = [0, 2, 4].map((i) => srgb(Number.parseInt(value.slice(i, i + 2), 16)));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};
const printToken = (name) => {
  const found = printSurface.match(new RegExp(`${name}:\\s*(#[0-9a-fA-F]{6})`));
  assert.ok(found, `the print palette declares ${name}`);
  return found[1];
};

test('print keeps the pre-reskin document theme separate from screen tokens', () => {
  assert.match(printSurface, /@media print\s*\{/);
  assert.match(printSurface, /html\s*\{\s*background:\s*#f4f7f6/);
  for (const token of ['--bg: #f4f7f6', '--surface-2: #f2f6f4', '--text: #0e1b18', "--font-display: 'Manrope Variable'"]) {
    assert.ok(printSurface.includes(token), `missing ${token}`);
  }
});

test('the screen’s theme cannot reach the sheet', () => {
  // These two declarations were the defect. If either comes back, dark-mode printing loses text.
  assert.equal(/:root\[data-theme='dark'\]\s*body/.test(printSurface), false,
    'no dark token block inside @media print');
  assert.equal(/@media print and \(prefers-color-scheme: dark\)/.test(css), false,
    'and no black page canvas when the operating system is dark');
  // And the palette that survives is a light one, whatever the screen is doing.
  assert.ok(luminance(printToken('--surface')) > 0.85, 'the sheet is white');
  assert.ok(luminance(printToken('--text')) < 0.05, 'and its ink is dark');
});

test('every text token a printed document reads is readable on paper', () => {
  // `--text` is what the sheet is set in; `--text-2` and `--muted` are read by the prescription's
  // dose column (`.rx-table .rx-pattern-cell`), its signature line and its footers.
  const paper = printToken('--surface');
  for (const name of ['--text', '--text-2', '--muted']) {
    const ratio = contrast(printToken(name), paper);
    assert.ok(ratio >= 4.5, `${name} is ${ratio.toFixed(2)}:1 on paper — it was never meant to be printed that pale`);
  }
});
