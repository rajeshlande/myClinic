import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('invoice print keeps full line details and a vertical totals ledger at every viewport', async () => {
  const css = await readFile(new URL('../src/styles.css', import.meta.url), 'utf8');
  const marker = '/* The invoice totals are a vertical ledger';
  const start = css.indexOf(marker);
  assert.notEqual(start, -1);
  const rules = css.slice(start);
  assert.match(rules, /@media print\s*\{/);
  assert.match(rules, /html:has\(\.invoice-sheet\).*background: #fff/s);
  assert.match(rules, /\.invoice-sheet \.doc-table-wrap\s*\{\s*display: block !important/);
  assert.match(rules, /\.invoice-sheet \.doc-lines\s*\{\s*display: none !important/);
  assert.match(rules, /\.invoice-sheet \.doc-table\s*\{[^}]*table-layout: fixed/);
  assert.match(rules, /\.invoice-sheet \.inv-totals\s*\{\s*display: block !important/);
  assert.match(rules, /\.invoice-sheet \.inv-total-row\s*\{\s*display: flex/);
  for (let i = 1; i <= 6; i++) assert.ok(rules.includes(`th:nth-child(${i})`));
});

test('Firefox invoice printing uses a system font for extractable PDF text', async () => {
  const css = await readFile(new URL('../src/styles.css', import.meta.url), 'utf8');
  // The rule carries a single-line detector waiver directly above it (see
  // tests/design-waivers.test.mjs), so comments between the blocks are expected and skipped.
  const skipComments = '(?:/\\*[\\s\\S]*?\\*/\\s*)*';
  assert.match(css, new RegExp(`@media print\\s*\\{\\s*@supports \\(-moz-appearance: none\\)\\s*\\{\\s*${skipComments}\\.invoice-sheet, \\.invoice-sheet \\*\\s*\\{\\s*font-family: Arial, Helvetica, sans-serif !important`));
});

test('an amount is one number, never two lines', async () => {
  const css = await readFile(new URL('../src/styles.css', import.meta.url), 'utf8');
  const start = css.indexOf('.inv-total-row {');
  const block = css.slice(start, css.indexOf('}', css.indexOf('.inv-total-row .mono {')) + 1);
  // ₹1,23,456.00 has three commas in it and a comma is a legal break opportunity, so without `nowrap`
  // a lakh-scale total on a narrow sheet can split between "₹1,23,45" and "6.00".
  const amount = block.slice(block.indexOf('.inv-total-row .mono {'));
  assert.match(amount, /white-space:\s*nowrap/, 'the amount does not wrap');
  assert.match(amount, /flex:\s*none/, 'and it is not the item that shrinks');
  assert.match(amount, /tabular-nums/, 'and its digits are tabular, so totals line up');
  assert.match(block, /\.inv-total-row > span:first-child \{ min-width: 0/, 'the label is what gives way');
});
