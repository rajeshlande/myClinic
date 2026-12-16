import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/*
 * PRODUCT.md and DESIGN.md are for agents — including the ones that write this app — so the one
 * thing they must never become is fiction. A design document that drifts from the stylesheet is
 * worse than no document: it is a confident second source of truth, and the next change follows it
 * and quietly invents a colour, a step or a token that does not exist.
 *
 * So the documents are checked against the code they describe: every token named in DESIGN.md is
 * declared in src/styles.css, every colour named there exists there, the roles named in PRODUCT.md
 * are the roles in permissions.js, every file either document points at is real, and the counts the
 * documents assert ("exactly two waivers") are counted again here.
 */

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const read = (p) => readFileSync(join(root, p), 'utf8');

const product = read('PRODUCT.md');
const design = read('DESIGN.md');
const css = read('src/styles.css');

/** Command-line flags look like custom properties, and two of them are quoted in DESIGN.md. */
const CLI_FLAGS = new Set(['--report-unused-ignores', '--no-config', '--no-inline-ignores']);

/** Every `--token` mentioned in prose, i.e. not the definitions inside a fenced block. */
const tokensNamed = (md) => [...new Set([...md.matchAll(/(?<![\w-])--[a-z][a-z0-9-]*/g)].map((m) => m[0]))]
  .filter((token) => !CLI_FLAGS.has(token));
const hexesNamed = (md) => [...new Set([...md.matchAll(/#[0-9a-fA-F]{3,8}\b/g)].map((m) => m[0].toLowerCase()))];

test('both documents exist, and neither is a stub', () => {
  for (const name of ['PRODUCT.md', 'DESIGN.md']) {
    const text = read(name);
    assert.ok(text.split('\n').length > 40, `${name} says something`);
    assert.match(text, /Last derived at \*\*1\.\d+\.\d+/, `${name} says which build it was derived from`);
  }
});

test('every token DESIGN.md names is declared in the stylesheet', () => {
  const missing = tokensNamed(design).filter((token) => !new RegExp(`${token}\\s*:`).test(css));
  assert.deepEqual(missing, [], 'DESIGN.md names tokens that src/styles.css does not declare');
});

test('every colour DESIGN.md names exists in the stylesheet', () => {
  const missing = hexesNamed(design).filter((hex) => !css.toLowerCase().includes(hex));
  assert.deepEqual(missing, [], 'DESIGN.md names colours that src/styles.css does not use');
});

test('the roles PRODUCT.md describes are the roles the code allows', async () => {
  const { ROLES } = await import('../src/lib/permissions.js');
  for (const role of ROLES) assert.ok(product.includes(`\`${role}\``), `PRODUCT.md names ${role}`);
  assert.match(product, /nothing may invent a fourth/, 'and says no fourth role may be invented');
});

test('every file either document points at is real', () => {
  const links = [...`${product}\n${design}`.matchAll(/\]\(([^)#][^)]*)\)/g)]
    .map((m) => m[1])
    .filter((href) => !/^https?:/.test(href));
  assert.ok(links.length >= 8, 'the documents cite the code they derive from');
  const broken = links.filter((href) => !existsSync(join(root, href)));
  assert.deepEqual(broken, [], 'a document points at a file that does not exist');
});

test('the counts the documents claim are the counts the code has', () => {
  const waivers = css.split('\n').filter((line) => /impeccable-disable-next-line/.test(line));
  assert.equal(waivers.length, 3, 'the stylesheet still has exactly three waivers');
  assert.match(design, /exactly \*\*three\*\* waivers/, 'and DESIGN.md still says so');

  // PRODUCT.md claims these three properties are pinned by tests; if a test is renamed, the claim rots.
  for (const file of ['tests/queue-room.test.mjs', 'tests/live-banners.test.mjs', 'tests/design-waivers.test.mjs']) {
    assert.ok(existsSync(join(root, file)), `PRODUCT.md cites ${file}, which must exist`);
  }
  assert.match(read('tests/queue-room.test.mjs'), /nothing but numbers and doctor names/,
    'the numbers-only board is pinned');
  assert.match(read('tests/live-banners.test.mjs'), /queued|sync/i, 'the offline copy is pinned');
});
