import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('print keeps the pre-reskin document theme separate from screen tokens', async () => {
  const css = await readFile(new URL('../src/styles.css', import.meta.url), 'utf8');
  const marker = '/* Preserve the pre-reskin document appearance';
  const i = css.indexOf(marker);
  assert.notEqual(i, -1, 'missing print preservation block');
  const block = css.slice(i);
  assert.match(block, /@media print\s*\{/);
  assert.match(block, /html\s*\{\s*background:\s*#f4f7f6/);
  for (const token of ['--bg: #f4f7f6', '--surface-2: #f2f6f4', '--text: #0e1b18', '--font-display: \'Manrope Variable\'']) {
    assert.ok(block.includes(token), `missing ${token}`);
  }
  assert.match(block, /:root\[data-theme='dark'\] body\s*\{/);
  assert.match(block, /@media print and \(prefers-color-scheme: dark\)/);
});
