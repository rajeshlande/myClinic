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
  // The print canvas is white (it was the workspace's screen grey until 1.72.0, which printed a band
  // below every short document); the *palette* below it stays the light one the documents were drawn for.
  assert.match(printSurface, /html\s*\{\s*background:\s*#ffffff/);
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

/* ------------------------------------------------------------ the sheet is measured in millimetres
 *
 * The prescription page is a fixed-size box on a fixed-size sheet of paper, so both sides are literals and
 * the arithmetic can be done here. Until 1.72.0 it was not: `.print-page` was 210mm wide inside a page box
 * that `@page` had already narrowed to 186mm, and the comment beside the rule claimed 186. Chrome clips the
 * overflow, so the right edge of every printed prescription — page number, signature — was off the paper.
 */

const mm = (value) => Number.parseFloat(String(value).replace('mm', '').trim());

test('no printed page is wider than the paper it is printed on', () => {
  const page = css.match(/@page\s*\{\s*size:\s*A4;\s*margin:\s*([\d.]+)mm\s+([\d.]+)mm\s+([\d.]+)mm/);
  assert.ok(page, '@page declares an A4 size and its margins');
  const [top, side, bottom] = page.slice(1).map(mm);
  const printableWidth = 210 - 2 * side;
  const printableHeight = 297 - top - bottom;
  assert.equal(printableWidth, 186, 'A4 minus two 12mm margins');
  assert.equal(printableHeight, 271, 'A4 minus 12mm top and 14mm bottom');

  const printBlock = css.slice(css.indexOf('@media print {', css.indexOf('.print-page {')));
  const rule = printBlock.slice(printBlock.indexOf('.print-page {'));
  const body = rule.slice(0, rule.indexOf('}'));
  const width = body.match(/width:\s*([^;!]+)!?/)[1].trim();
  const height = body.match(/height:\s*([^;!]+)!?/)[1].trim();

  // 100% is the page box, by definition; a millimetre figure has to be inside the paper.
  if (width.endsWith('mm')) assert.ok(mm(width) <= printableWidth, `the page is ${width} wide on ${printableWidth}mm of paper`);
  else assert.equal(width, '100%', `unexpected width ${width}`);
  // 270 on 271: the millimetre of slack is deliberate, so a rounding error cannot add a blank sheet.
  assert.ok(mm(height) <= printableHeight, `the page is ${height} tall on ${printableHeight}mm of paper`);
  assert.ok(mm(height) >= printableHeight - 1, 'and it still fills the sheet');
  assert.equal(body.includes('min-height: 0'), true, 'and a page taller than its box cannot happen either');
});
