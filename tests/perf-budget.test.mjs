import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { BUDGETS, budgetProblems, describe, parseIndexHtml, readBuild } from '../scripts/perf-budget.mjs';

/*
 * The performance budget gate (1.89.0).
 *
 * WHY THIS FILE EXISTS. The audit measured the live product at ≈471 KB of gzipped JavaScript before the
 * first paint and found **no budget anywhere in the repository** — so nothing could have noticed the
 * number growing, one release at a time, over forty releases. A gate is only worth having if it fails
 * for the reason it claims and passes for the right one, so these tests build a fake `dist/` and feed it
 * to the same functions `scripts/check-pages.mjs` uses.
 *
 * Two properties matter most:
 *   1. it measures what index.html makes the browser fetch — a lazy chunk that is not preloaded must
 *      not be charged to the first paint, and a modulepreloaded chunk must be.
 *   2. the ceiling (block) and the target (warn) stay separate: a release that grows past today's weight
 *      fails, while the pre-existing backlog is reported and does not turn the gate red.
 */

const KB = 1024;

/** A throwaway build tree: `files` is a map of relative path → contents. */
function fixture(files) {
  const dir = mkdtempSync(join(tmpdir(), 'myclinic-budget-'));
  mkdirSync(join(dir, 'assets'), { recursive: true });
  for (const [name, body] of Object.entries(files)) writeFileSync(join(dir, name), body);
  return { dir, done: () => rmSync(dir, { recursive: true, force: true }) };
}

const repeat = (char, n) => char.repeat(n);
/** Incompressible filler, so a fixture's gzip size is a real size and not a rounding error. */
const noise = (bytes) => randomBytes(Math.ceil(bytes / 2)).toString('hex').slice(0, bytes);

test('what index.html makes the browser fetch, and nothing else', () => {
  const html = `
    <link rel="modulepreload" crossorigin href="./assets/react-AAAA.js">
    <link rel="stylesheet" crossorigin href="./assets/index-BBBB.css">
    <link rel="preload" as="font" type="font/woff2" crossorigin href="./assets/inter-latin-CCCC.woff2">
    <script type="module" crossorigin src="./assets/index-DDDD.js"></script>
    <link rel="preconnect" href="https://example.test">
    <link rel="icon" href="./icon.svg">`;
  const parsed = parseIndexHtml(html);
  assert.deepEqual([...parsed.scripts].sort(), ['./assets/index-DDDD.js', './assets/react-AAAA.js'].sort(),
    'the module script and the modulepreload chunk are both first paint');
  assert.deepEqual(parsed.styles, ['./assets/index-BBBB.css']);
  assert.deepEqual(parsed.fonts, ['./assets/inter-latin-CCCC.woff2'],
    'a preloaded font is counted as a font, not as a script');
});

test('the budget is gzip, not raw — a 200 KB file that compresses is not a 200 KB download', () => {
  const body = repeat('const x = 1;', 20_000); // ~240 KB of very compressible JavaScript
  const { dir, done } = fixture({
    'index.html': '<script type="module" src="./assets/index-EEEE.js"></script>',
    'assets/index-EEEE.js': body,
  });
  try {
    const report = readBuild(dir);
    assert.equal(report.missing.length, 0);
    assert.equal(report.initialJs.raw, body.length);
    assert.ok(report.initialJs.gzip < report.initialJs.raw / 5,
      `gzip ${report.initialJs.gzip} should be far below raw ${report.initialJs.raw}`);
    // 240 KB raw is well over the 200 KB target and nowhere near it once compressed.
    assert.deepEqual(budgetProblems(report, { ceiling: { initialJs: 200 * KB, initialCss: 50 * KB }, target: BUDGETS.target }).problems, []);
  } finally { done(); }
});

test('a lazy chunk that is not preloaded is not charged to the first paint', () => {
  const { dir, done } = fixture({
    'index.html': '<script type="module" src="./assets/index-FFFF.js"></script>',
    'assets/index-FFFF.js': 'export const a = 1;',
    'assets/PublicBooking-GGGG.js': repeat('x', 400 * KB),
  });
  try {
    const report = readBuild(dir);
    assert.equal(report.initialJs.files.length, 1, 'only the entry chunk counts');
    assert.ok(report.initialJs.gzip < 2 * KB);
  } finally { done(); }
});

test('past the ceiling it fails, and says which number and by how much', () => {
  const { dir, done } = fixture({
    'index.html': '<script type="module" src="./assets/index-HHHH.js"></script>',
    'assets/index-HHHH.js': Array.from({ length: 6000 }, (_, i) => `export const v${i} = ${i};`).join('\n'),
  });
  try {
    const report = readBuild(dir);
    const { problems, warnings } = budgetProblems(report, {
      ceiling: { initialJs: 1 * KB, initialCss: 50 * KB }, target: BUDGETS.target,
    });
    assert.equal(problems.length, 1, 'exactly one problem: the JS ceiling');
    assert.match(problems[0], /initial JavaScript \(gzip\) is /);
    assert.match(problems[0], /over the 1\.0 KB ceiling/);
    assert.equal(warnings.length, 0, 'a breach is not also a warning');
  } finally { done(); }
});

test('over the target but inside the ceiling is a warning, not a failure', () => {
  const { dir, done } = fixture({
    'index.html': '<script type="module" src="./assets/index-IIII.js"></script>',
    'assets/index-IIII.js': `export const blob = "${noise(460 * KB)}";`,
  });
  try {
    const report = readBuild(dir);
    const { problems, warnings } = budgetProblems(report, {
      ceiling: { initialJs: 900 * KB, initialCss: 50 * KB }, target: BUDGETS.target,
    });
    assert.deepEqual(problems, [], 'the backlog is not this release\'s failure');
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /inside the ceiling, over the 200\.0 KB target/);
  } finally { done(); }
});

test('a font over its per-file budget fails, because one file is one download', () => {
  const { dir, done } = fixture({
    'index.html': '<script type="module" src="./assets/index-JJJJ.js"></script>',
    'assets/index-JJJJ.js': 'export const a = 1;',
    'assets/inter-latin-ext-JJJJ.woff2': repeat('w', 120 * KB),
    'assets/manrope-latin-KKKK.woff2': repeat('w', 20 * KB),
  });
  try {
    const report = readBuild(dir);
    assert.equal(report.fonts.largest.file, 'inter-latin-ext-JJJJ.woff2');
    // The total-font budget is lifted here on purpose: this test is about the per-file rule, and a fixture
    // with one 120 KB file would (correctly) trip both.
    const { problems } = budgetProblems(report, {
      ceiling: BUDGETS.ceiling, target: { ...BUDGETS.target, totalFonts: 1024 * KB },
    });
    assert.equal(problems.length, 1);
    assert.match(problems[0], /inter-latin-ext-JJJJ\.woff2 is 120\.0 KB — over the 100\.0 KB per-file budget/);
  } finally { done(); }
});

test('twelve font subsets cannot creep back in one import at a time', () => {
  // 1.89.1 replaced 293 KB of fontsource faces with two subsets totalling 57 KB. This is the line that keeps
  // them out: any build shipping more than 100 KB of woff2 fails, whatever the files are called.
  const { dir, done } = fixture({
    'index.html': '<script type="module" src="./assets/index-MMMM.js"></script>',
    'assets/index-MMMM.js': 'export const a = 1;',
    'assets/inter-latin-AAAA.woff2': repeat('w', 40 * KB),
    'assets/inter-latin-ext-BBBB.woff2': repeat('w', 40 * KB),
    'assets/manrope-latin-CCCC.woff2': repeat('w', 30 * KB),
  });
  try {
    const { problems } = budgetProblems(readBuild(dir), { ceiling: BUDGETS.ceiling, target: BUDGETS.target });
    assert.equal(problems.length, 1);
    assert.match(problems[0], /the build ships 110\.0 KB of woff2 in 3 files — the total font budget is 100\.0 KB/);
  } finally { done(); }
});

test('an unbuilt or half-built tree is named, not thrown', () => {
  assert.deepEqual(budgetProblems(readBuild(join(tmpdir(), 'myclinic-nothing-here'))).problems,
    ['the build is incomplete: index.html'],
    'a missing dist says so in one sentence');

  const { dir, done } = fixture({
    'index.html': '<script type="module" src="./assets/gone-LLLL.js"></script>',
    'assets/index-MMMM.js': 'export const a = 1;',
  });
  try {
    const { problems } = budgetProblems(readBuild(dir));
    assert.deepEqual(problems, ['the build is incomplete: assets/gone-LLLL.js'],
      'a chunk index.html points at but the build did not emit is a broken deploy');
  } finally { done(); }
});

test('the real repository is inside its own ceiling', () => {
  // Not a fixture: the tree as it is now. This is the assertion that would have gone red at some point
  // in the last forty releases if a budget had existed.
  const report = readBuild('dist');
  if (report.missing?.length) {
    // `npm test` runs before `npm run build` in the gate, so an unbuilt checkout is not a failure —
    // `scripts/check-pages.mjs` is the gate that runs against a fresh build, and it calls the same code.
    assert.ok(true, 'dist/ is not built in this run; the post-build gate covers it');
    return;
  }
  const { problems } = budgetProblems(report);
  assert.deepEqual(problems, [], `the shipped build broke a budget: ${problems.join('; ')}`);
  assert.match(describe(report).join('\n'), /initial JS [\d.]+ KB gzip across \d+ files/);
});
