/**
 * The rule that came out of SEC-10: nothing fails quietly.
 *
 * Swallowing an error is sometimes the right answer — localStorage throws in private
 * mode, a share link's base64 is malformed, a font file cannot be parsed. What is
 * never right is swallowing one *without saying why*, because the next person to read
 * the code cannot tell a deliberate fallback from a bug somebody hid.
 *
 * This test is the guard: every catch block that does nothing must carry a comment
 * explaining what happened to the failure. The ceiling is not "no empty catches", it
 * is "no unexplained ones" — and a `.catch(() => {})` has no place to put the reason,
 * so that shape is banned outright.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

// `new URL(...).pathname` is *not* a filesystem path on Windows: it yields `/C:/Users/…`, which
// readdirSync resolves as `C:\C:\Users\…` and dies with ENOENT. That is exactly how this gate
// failed on the first Windows checkout of 1.46.0 — a green build on Linux, a red one on the
// machine the clinic actually uses. `fileURLToPath` is the conversion that respects the platform.
const ROOT = fileURLToPath(new URL('../src/', import.meta.url));

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path, out);
    else if (/\.(?:js|jsx|mjs)$/.test(name)) out.push(path);
  }
  return out;
}

/** The `{ … }` that belongs to a `catch`, by brace counting from its opening brace. */
function blockAfter(source, openIndex) {
  let depth = 0;
  for (let i = openIndex; i < source.length; i += 1) {
    if (source[i] === '{') depth += 1;
    else if (source[i] === '}') {
      depth -= 1;
      if (depth === 0) return { body: source.slice(openIndex + 1, i), end: i };
    }
  }
  return null;
}

const FILES = walk(ROOT);

test('the scan is looking at real source', () => {
  assert.ok(FILES.length > 100, `expected the whole src tree, found ${FILES.length} files`);
});

test('every catch that swallows its error says why', () => {
  const silent = [];
  for (const file of FILES) {
    const source = readFileSync(file, 'utf8');
    const pattern = /catch\s*(?:\([^)]*\))?\s*\{/g;
    let match;
    while ((match = pattern.exec(source)) !== null) {
      const open = match.index + match[0].length - 1;
      const block = blockAfter(source, open);
      if (!block) continue;
      const code = block.body
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/\/\/[^\n]*/g, '')
        .trim();
      if (code) continue; // it does something: the control flow is the reason
      const reason = /\/\*[\s\S]*?\*\/|\/\/[^\n]*/.exec(block.body)?.[0] ?? '';
      const words = reason.replace(/[^\p{L}\s]/gu, ' ').trim().split(/\s+/).filter(Boolean);
      const line = source.slice(0, match.index).split('\n').length;
      if (words.length < 3) silent.push(`${relative(ROOT, file)}:${line}`);
    }
  }
  assert.deepEqual(silent, [], `these catch blocks drop an error without explaining it:\n  ${silent.join('\n  ')}`);
});

test('no payload is dropped through a no-op promise handler', () => {
  const offenders = [];
  for (const file of FILES) {
    const source = readFileSync(file, 'utf8');
    const pattern = /\.catch\s*\(\s*(?:\(\s*\w*\s*\)|\w+)\s*=>\s*\{\s*\}\s*\)/g;
    let match;
    while ((match = pattern.exec(source)) !== null) {
      offenders.push(`${relative(ROOT, file)}:${source.slice(0, match.index).split('\n').length}`);
    }
  }
  assert.deepEqual(offenders, [], `a rejected promise going nowhere — use noteFault() or a real fallback:\n  ${offenders.join('\n  ')}`);
});

test('the three the store used to drop are recorded now', () => {
  const store = readFileSync(join(ROOT, 'lib/store.jsx'), 'utf8');
  assert.match(store, /loadLive\(\{ quiet: true \}\)\.catch\(\(e\) => noteFault\(e, 'Refreshing clinic data'\)\)/);
  assert.match(store, /noteFault\(err, 'Reading the licence back'\)/, 'a failed licence re-read is still recorded');
  assert.match(store, /noteFault\(e, 'Syncing to your clinic'\)/);
});
