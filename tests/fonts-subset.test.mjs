import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

import {
  CHARSET_RANGES,
  EXTRA_CODEPOINTS,
  FALLBACK_CODEPOINTS,
  FALLBACK_RANGES,
  FAMILIES,
  FONT_DIR,
  MANIFEST,
  REQUIRED_BODY,
  REQUIRED_BOTH,
  WEIGHT_RANGE,
  isCovered,
} from '../scripts/subset-fonts.mjs';

/*
 * The font subset (1.89.1).
 *
 * WHY. The workspace fetched **133 KB** of fonts — `inter-latin` and, for one rupee sign and one en dash,
 * `inter-latin-ext` at 85 KB (PERFORMANCE-AUDIT-2026-12-15.md §3.5). The fix is a custom subset: one file per
 * family, built by `scripts/subset-fonts.mjs`, covering the characters this product prints — **₹ included**,
 * which is the whole reason not to simply drop the extended file — and letting anything else fall back per
 * glyph to system-ui, exactly as Indic text always has.
 *
 * Two properties are worth a test rather than a comment:
 *   1. the subset is still the one the decision describes — ₹ and the en dash are in it, the files are the
 *      sizes the manifest claims, and the manifest is what the gate reads;
 *   2. **nothing falls back by accident.** A scan of `src/` collects every character the code prints; each
 *      must be covered by the subset or sit on the documented fallback list with a reason. Adding a symbol
 *      and forgetting to rebuild the font is the failure mode this file exists to catch.
 */

const manifest = JSON.parse(readFileSync(MANIFEST, 'utf8'));
const styles = readFileSync('src/styles.css', 'utf8');
const mainJsx = readFileSync('src/main.jsx', 'utf8');
const vite = readFileSync('vite.config.js', 'utf8');

test('the stylesheet declares the two subsets, and only them', () => {
  for (const family of FAMILIES) {
    const face = new RegExp(
      `@font-face\\s*{[^}]*font-family: '${family.family}';[^}]*font-weight: ${WEIGHT_RANGE.join(' ')};[^}]*`
      + `src: url\\('\\./assets/fonts/${family.file}'\\) format\\('woff2-variations'\\);`,
      's',
    );
    assert.match(styles, face, `${family.family} must be declared from its own subset file at wght ${WEIGHT_RANGE.join(' ')}`);
  }
  assert.doesNotMatch(styles, /unicode-range:/,
    'no unicode-range: the fallback policy is "the glyph is not in the file", not "the browser is told a range"');
  assert.match(styles, /font-display: swap/, 'text stays visible while the file arrives');
});

test('the fontsource stylesheets are gone, and the packages stay for their licences', () => {
  assert.doesNotMatch(mainJsx, /@fontsource-variable/,
    'importing a fontsource family would re-add twelve faces and 293 KB of files to dist/');
  const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
  for (const name of ['@fontsource-variable/inter', '@fontsource-variable/manrope']) {
    assert.ok(pkg.dependencies?.[name] || pkg.devDependencies?.[name],
      `${name} must stay a dependency: the subset is a derivative of those files, and THIRD-PARTY-NOTICES.txt `
      + '(built from the lockfile) is how the SIL Open Font License ships with it');
  }
});

test('the files are the sizes the manifest claims, and inside the budget', () => {
  let total = 0;
  for (const family of FAMILIES) {
    const entry = manifest.families[family.name];
    const bytes = statSync(join(FONT_DIR, family.file)).size;
    assert.equal(bytes, entry.bytes, `${family.file} and manifest.json disagree — rebuild the subset`);
    assert.ok(bytes < 100 * 1024, `${family.file} is ${(bytes / 1024).toFixed(1)} KB, over the 100 KB per-file budget`);
    assert.deepEqual(entry.axes, ['wght'], `${family.name} ships one axis: the optical-size axis is pinned, as fontsource pins it`);
    total += bytes;
  }
  assert.ok(total < 100 * 1024, `the two files total ${(total / 1024).toFixed(1)} KB — the route budget is 100 KB`);
  assert.equal(manifest.weightRange.join('-'), WEIGHT_RANGE.join('-'));
});

test('₹ and the en dash are in both faces — the two glyphs that cost 85 KB', () => {
  const required = new Set([...REQUIRED_BOTH, ...REQUIRED_BODY]);
  for (const codepoint of [0x20b9, 0x2013, 0x2014, 0x2019, 0x2026]) assert.ok(required.has(codepoint));
  for (const family of FAMILIES) {
    const entry = manifest.families[family.name];
    for (const codepoint of [0x20b9, 0x2013, 0x2014]) {
      const hex = `U+${codepoint.toString(16).toUpperCase().padStart(4, '0')}`;
      assert.ok(!entry.absent_from_face.includes(hex),
        `${hex} (${String.fromCodePoint(codepoint)}) is missing from ${family.file}`);
    }
  }
});

test('the verifier the release gate runs agrees', () => {
  const out = execFileSync(process.execPath, ['scripts/subset-fonts.mjs', '--check'], { encoding: 'utf8' });
  assert.match(out, /font subsets: Inter [\d.]+ KB, Manrope [\d.]+ KB/);
  assert.match(out, /₹ present in both/);
});

/** Every character the source prints, from the files that can put one on a screen. */
function printedCharacters() {
  const found = new Set();
  const walk = (dir) => {
    for (const name of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, name.name);
      if (name.isDirectory()) {
        if (name.name === 'assets') continue; // the font files and their manifest
        walk(path);
      } else if (/\.(jsx?|mjs|css|html)$/.test(name.name)) {
        for (const ch of readFileSync(path, 'utf8')) {
          const cp = ch.codePointAt(0);
          if (cp > 0x7e) found.add(cp);
        }
      }
    }
  };
  walk('src');
  return [...found].sort((a, b) => a - b);
}

test('no character falls back by accident', () => {
  const documented = new Set(FALLBACK_CODEPOINTS.map(([cp]) => cp));
  const unaccounted = printedCharacters().filter((cp) => {
    if (isCovered(cp)) return false;
    if (documented.has(cp)) return false;
    return !FALLBACK_RANGES.some(([a, b]) => cp >= a && cp <= b);
  });
  assert.deepEqual(
    unaccounted.map((cp) => `U+${cp.toString(16).toUpperCase()} ${JSON.stringify(String.fromCodePoint(cp))}`),
    [],
    'these characters are printed by the app and are neither in the subset nor on the fallback list — '
    + 'either add them to the charset in scripts/subset-fonts.mjs and rebuild, or record why they fall back',
  );
});

test('the fallback stack ends somewhere real', () => {
  const stack = /--font: ([^;]+);/.exec(styles)?.[1] ?? '';
  assert.match(stack, /'Inter Variable'/, 'the subset is the first choice');
  assert.match(stack, /sans-serif\s*$/, 'the stack must end in a generic family, or per-glyph fallback has nowhere to go');
});

test('the preload puts one font in the head, and it is the one every route paints', () => {
  const wanted = /const WANTED = \[([^\]]*)\]/.exec(vite)?.[1] ?? '';
  assert.match(wanted, /inter-subset/,
    'the body face is preloaded — it is the one every route paints, the workspace headings included');
  assert.doesNotMatch(wanted, /manrope/,
    'Manrope is the marketing shell\'s display face and the workspace never renders it: preloading it would put '
    + '22 KB back on the route this release was measuring');
});

test('the two files are the only fonts in the built tree', () => {
  let assets;
  try {
    assets = readdirSync('dist/assets');
  } catch {
    assert.ok(true, 'dist/ is not built in this run; the post-build gate covers it');
    return;
  }
  const woff2 = assets.filter((f) => f.endsWith('.woff2'));
  assert.equal(woff2.length, 2, `dist/assets has ${woff2.length} woff2 files; the subset is two of them`);
  for (const file of woff2) {
    assert.ok(statSync(join('dist/assets', file)).size < 100 * 1024, `${file} is over the per-file budget`);
  }
  const html = readFileSync('dist/index.html', 'utf8');
  assert.equal((html.match(/as="font"/g) ?? []).length, 1, 'exactly one font preload in the built shell');
  assert.match(html, /inter-subset-[\w-]+\.woff2/);
});

test('the charset is declared once, and it is the range list this file reasons about', () => {
  assert.ok(CHARSET_RANGES.length >= 10);
  assert.ok(EXTRA_CODEPOINTS.includes(0x211e), '℞ is a single symbol, not a range');
  assert.equal(isCovered(0x20b9), true);
  assert.equal(isCovered(0x093e), false, 'Devanagari falls back, by policy');
});
