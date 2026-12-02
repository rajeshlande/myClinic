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
  assert.match(css, /@media print\s*\{\s*@supports \(-moz-appearance: none\)\s*\{\s*\.invoice-sheet, \.invoice-sheet \*\s*\{\s*font-family: Arial, Helvetica, sans-serif !important/);
});
