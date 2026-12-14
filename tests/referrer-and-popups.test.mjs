/**
 * Two small things the T5-3 scoped pass found, pinned so they cannot come back.
 *
 * S-11: no referrer policy existed anywhere, and a meta tag can carry one where a CSP header cannot
 * (`frame-ancestors` is the directive that cannot). GitHub Pages sends no header, so this is the only
 * referrer control the deployment has.
 *
 * S-12: `window.open` does not imply `noopener` the way `<a target="_blank">` does, so the opened page
 * gets `window.opener` and can navigate the tab it came from. Two calls omitted it while two others in
 * the same codebase used the correct pattern.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(root, p), 'utf8');

test('the document sets a referrer policy, because the host sends no header', () => {
  const html = read('index.html');
  assert.match(html, /<meta name="referrer" content="strict-origin-when-cross-origin" \/>/);
  // One policy, stated once. A second meta would silently override the first.
  assert.equal(html.match(/name="referrer"/g).length, 1);
});

test('no window.open in src/ leaves the opener reachable', () => {
  const files = [];
  const walk = (dir) => {
    for (const name of readdirSync(join(root, dir))) {
      const rel = `${dir}/${name}`;
      if (statSync(join(root, rel)).isDirectory()) walk(rel);
      else if (/\.(jsx|js|mjs)$/.test(name)) files.push(rel);
    }
  };
  walk('src');

  const offenders = [];
  for (const file of files) {
    const source = read(file).split('\n');
    source.forEach((line, i) => {
      if (!/window\.open\(/.test(line) || /^\s*\*/.test(line)) return;
      const window = source.slice(i, i + 12).join('\n'); // the call, and what it does next
      const safe = /noopener/.test(line) || /opener\s*=\s*null/.test(window);
      if (!safe) offenders.push(`${file}:${i + 1}  ${line.trim().slice(0, 90)}`);
    });
  }
  assert.deepEqual(offenders, [], `window.open without noopener or an opener reset:\n${offenders.join('\n')}`);
});
