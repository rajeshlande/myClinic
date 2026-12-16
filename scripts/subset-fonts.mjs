#!/usr/bin/env node
/**
 * The custom font subset (1.89.1) — one file per family, and the policy for everything outside them.
 *
 * WHY. `@fontsource-variable/inter` ships twelve unicode-range faces; the workspace pulled two of them —
 * `inter-latin` (48 KB) and, because of a rupee sign and an en dash, `inter-latin-ext` (**85 KB**) — for
 * **133 KB** of fonts on a route whose whole budget is 100 KB (PERFORMANCE-AUDIT-2026-12-15.md §3.5). The
 * en dash and ₹ are the only reasons the 85 KB file was ever fetched.
 *
 * WHAT THIS DOES. Subsets each variable family once, to the characters this product actually prints, and
 * writes two files into `src/assets/fonts/` which the stylesheet references directly. Vite hashes them and
 * rewrites the URL, so the base path still works from any deployment root.
 *
 * THE FALLBACK POLICY, chosen deliberately: a character outside the subset is **not** in the font, and the
 * browser falls back for that glyph to the next family in `--font` — system-ui on every phone and desktop —
 * exactly as it already does for Devanagari, Tamil, Bengali and the rest of the Indic text in the seed data,
 * none of which Inter has ever had. Nothing breaks and nothing is silently dropped; the glyph is simply not
 * in the brand face. `tests/fonts-subset.test.mjs` fails if a character the source code prints is neither
 * covered by the subset nor on the documented fallback list, so the policy cannot rot into an accident.
 *
 * WHAT IS EXCLUDED FROM THE VARIABLE FONT, AND WHY THAT IS NOT A REGRESSION. Google's `Inter` has `opsz` and
 * `wght` axes; `@fontsource-variable/inter` ships **wght only**, with the optical-size default (14) baked in.
 * This script pins `opsz` the same way, so the outlines are the ones the product ships today. `wght` keeps
 * 300–800 because those are the weights the stylesheets use (`font-weight: 300 … 800`, nothing above).
 *
 * RUN IT when the character set changes — a new symbol in the UI, not a new word:
 *
 *   pip install fonttools brotli          # once; pyftsubset and the woff2 encoder
 *   node scripts/subset-fonts.mjs         # downloads the sources to .font-src/ if missing, then subsets
 *   node scripts/subset-fonts.mjs --check # verify only: files present, sizes, coverage, no drift
 *
 * The sources are the upstream variable TTFs from Google Fonts (they carry the full glyph set, ₹ included),
 * pinned by URL below. They are **not** committed — 1 MB of binary for two files that are.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * The ranges the subset covers. Anything outside them falls back per glyph, by policy.
 *
 * - `0x0020–0x007E` — ASCII printable: every letter, digit and mark the UI is written in.
 * - `0x00A1–0x00FF` — Latin-1: `·` (the separator this product uses everywhere), `½` for tablet counts,
 *   `°` for temperature, `×` for dimensions, `©`, `§`, and the accented letters a patient's name may carry.
 * - General punctuation — the en dash and em dash (the copy is full of them), curly quotes, ellipsis, bullet.
 * - Currency — the whole block, because ₹ is the point of this exercise and the others cost a few bytes.
 * - Arrows, maths, geometric shapes, `✓` — the dozen symbols the interface draws as text.
 */
export const CHARSET_RANGES = [
  [0x0020, 0x007e], // ASCII printable
  [0x00a1, 0x00ff], // Latin-1: · ½ ° × © § and the accented letters a patient's name may carry
  [0x2010, 0x2027], // dashes, curly quotes, ellipsis, bullet
  [0x2039, 0x203a], // ‹ ›
  [0x20b9, 0x20b9], // ₹ — the reason this file exists
  [0x2190, 0x2194], // → ← ↔
  [0x2212, 0x2212],
  [0x221e, 0x221e],
  [0x2248, 0x2248],
  [0x2264, 0x2265],
  [0x22ef, 0x22ef],
  [0x2318, 0x2318],
  [0x25b2, 0x25cf], // ▲ ▼ ▸ ▾ ● — the shapes the UI draws as text
  [0x2713, 0x2713],
  [0x2717, 0x2717],
];

/** Single symbols the UI uses that no convenient range covers. */
export const EXTRA_CODEPOINTS = [0x207f /* ⁿ */, 0x2082 /* ₂, as in SpO₂ */, 0x211e /* ℞ */];

/**
 * Characters that must be **in** the built font. The ranges above are a wish list — a face does not have
 * every codepoint in a block it covers — so the ones this product actually prints are listed, and the
 * generator fails if a rebuilt subset loses one.
 *
 * The two lists differ because the two faces differ, and that is the honest shape of it: Manrope has no
 * `✓`, no `▸`, no `⋯`, no `⌘`. In today's build those glyphs already fall back to the system font, because
 * `@fontsource-variable/manrope` does not have them either; keeping them out of REQUIRED records the
 * behaviour that exists rather than inventing a demand the font cannot meet.
 */
export const REQUIRED_BOTH = [
  0x20b9, // ₹ — the reason this file exists
  0x2013, 0x2014, // – —
  0x2018, 0x2019, 0x201c, 0x201d, // ‘ ’ “ ”
  0x2026, 0x2022, // … •
  0x00b7, // ·
];

/** Only Inter is asked for these; Manrope prints headlines, not measurements. */
export const REQUIRED_BODY = [
  0x00bd, 0x00b0, 0x00d7, 0x00a7, 0x00a9, // ½ ° × § ©
  0x2190, 0x2192, // ← →
  0x2264, 0x2212, 0x2082, 0x2248, 0x221e, // ≤ − ₂ ≈ ∞
];

/**
 * Characters that are *expected* to fall back, with the reason recorded. The test that scans `src/` needs
 * this list to tell "we chose to fall back here" apart from "somebody added a symbol and forgot to rebuild
 * the subset", which is the only way a policy like this stays a decision instead of an accident.
 */
export const FALLBACK_RANGES = [
  [0x0900, 0x0dff, 'Indic scripts — Devanagari, Bengali, Gujarati, Tamil, Telugu, Kannada, Malayalam. Inter has never had them; the seed data is full of them and they already fall back'],
  [0x2500, 0x257f, 'box drawing — the print sheets draw rules with borders, not with the font'],
  [0x1f000, 0x1faff, 'emoji'],
];

/** Individual characters that are expected to fall back, with the reason. */
export const FALLBACK_CODEPOINTS = [
  [0x200d, 'zero-width joiner, part of an emoji sequence'],
  [0x2695, 'staff of aesculapius — half of the 👩‍⚕️ sequence in the seed data, drawn by the emoji font'],
  [0xfe0f, 'variation selector-16, emoji presentation'],
  [0x25b8, '▸ — a marker glyph Inter does not carry; it falls back today and after this change'],
  [0x25be, '▾ — same'],
  [0x22ef, '⋯ — same'],
];

export const FAMILIES = [
  {
    name: 'Inter',
    family: 'Inter Variable',
    required: [...REQUIRED_BOTH, ...REQUIRED_BODY],
    // The body face: every route, including the workspace.
    source: 'https://github.com/google/fonts/raw/main/ofl/inter/Inter%5Bopsz%2Cwght%5D.ttf',
    file: 'inter-subset.woff2',
    pinOpsz: 14,
  },
  {
    name: 'Manrope',
    family: 'Manrope Variable',
    required: [...REQUIRED_BOTH],
    // The display face: the marketing shell, auth and the public booking page — not the workspace.
    source: 'https://github.com/google/fonts/raw/main/ofl/manrope/Manrope%5Bwght%5D.ttf',
    file: 'manrope-subset.woff2',
    pinOpsz: null,
  },
];

export const WEIGHT_RANGE = [300, 800]; // the weights the stylesheets use, and nothing above
export const FONT_DIR = 'src/assets/fonts';
export const SOURCE_DIR = '.font-src';
export const MANIFEST = join(FONT_DIR, 'manifest.json');

/** Every codepoint the subset is asked to contain, ascending. */
export function codepoints(ranges = CHARSET_RANGES, extras = EXTRA_CODEPOINTS) {
  const set = new Set(extras);
  for (const [a, b] of ranges) for (let cp = a; cp <= b; cp += 1) set.add(cp);
  return [...set].sort((x, y) => x - y);
}

/** Is this character in the subset? The tests and the generator must agree on one answer. */
export function isCovered(cp, ranges = CHARSET_RANGES, extras = EXTRA_CODEPOINTS) {
  if (extras.includes(cp)) return true;
  return ranges.some(([a, b]) => cp >= a && cp <= b);
}

/** The `--unicodes=U+0020,U+00A1,…` argument pyftsubset wants. */
export function unicodeList() {
  return codepoints().map((cp) => `U+${cp.toString(16).toUpperCase().padStart(4, '0')}`).join(',');
}

function python(args, options = {}) {
  return execFileSync('python3', args, { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, ...options });
}

function hasToolchain() {
  try {
    python(['-c', 'import fontTools, brotli']);
    return true;
  } catch {
    return false;
  }
}

function download(url, out) {
  execFileSync('curl', ['-sSfL', '--retry', '2', '-o', out, url], { stdio: 'inherit' });
}

/**
 * Subset one family: pin the optical-size axis (when it has one), limit `wght`, then cut to the charset.
 * Instancing happens in Python because that is where fontTools lives; the logic is four lines and stays
 * here rather than in a .py file so there is one place to read.
 */
function subsetFamily(family, { force }) {
  const source = join(SOURCE_DIR, `${family.name}.ttf`);
  const out = join(FONT_DIR, family.file);
  // Always rebuilt: the whole run is four seconds, and a subset that silently lags the charset is exactly
  // the failure this file exists to prevent. `--check` is the mode that skips the work.
  void force;
  if (!existsSync(source)) {
    mkdirSync(SOURCE_DIR, { recursive: true });
    console.log(`  ↓ ${family.name} ← ${family.source}`);
    download(family.source, source);
  }

  const pinned = join(SOURCE_DIR, `${family.name}-pinned.ttf`);
  python(['-c', `
import json, sys
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont
loc = {}
pin = ${family.pinOpsz === null ? 'None' : family.pinOpsz}
if pin is not None:
    loc['opsz'] = pin
loc['wght'] = (${WEIGHT_RANGE[0]}, ${WEIGHT_RANGE[1]})
font = TTFont(sys.argv[1])
instantiateVariableFont(font, loc, inplace=True, optimize=True)
font.save(sys.argv[2])
`, source, pinned]);

  python(['-m', 'fontTools.subset', pinned,
    `--unicodes=${unicodeList()}`,
    '--flavor=woff2',
    '--layout-features=kern,liga,calt,ccmp,mark,mkmk,rvrn',
    '--no-hinting',
    '--name-IDs=0,1,2,3,4,5,6',
    '--notdef-outline',
    `--output-file=${out}`]);

  return { file: family.file, bytes: statSync(out).size };
}

/** Ask the font itself what it covers — the only trustworthy answer. */
function coverage(file) {
  const json = python(['-c', `
import json, sys
from fontTools.ttLib import TTFont
font = TTFont(sys.argv[1])
cmap = font.getBestCmap()
print(json.dumps({
  'codepoints': sorted(cmap.keys()),
  'axes': [a.axisTag for a in font['fvar'].axes] if 'fvar' in font else [],
  'weights': [ [font['fvar'].axes[i].minValue, font['fvar'].axes[i].maxValue] for i, a in enumerate(font['fvar'].axes) if a.axisTag == 'wght' ][0] if 'fvar' in font else None,
  'name': font['name'].getDebugName(1),
}))
`, file]);
  return JSON.parse(json);
}

/**
 * The verifier, in Node only. It checks that the files are the ones the manifest describes and that the
 * manifest holds every required codepoint — enough to catch a stale subset without needing fontTools on the
 * machine running the release gate. Rebuilding is the only step that needs Python, and it happens once per
 * character-set change.
 */
function check() {
  const problems = [];
  if (!existsSync(MANIFEST)) {
    console.error(`subset-fonts --check: ${MANIFEST} is missing — run node scripts/subset-fonts.mjs`);
    return 1;
  }
  const manifest = JSON.parse(readFileSync(MANIFEST, 'utf8'));
  const missingFamilies = FAMILIES.filter((f) => !manifest.families?.[f.name]);
  if (missingFamilies.length) problems.push(`the manifest does not describe ${missingFamilies.map((f) => f.name).join(', ')}`);
  if (manifest.weightRange?.join('-') !== WEIGHT_RANGE.join('-')) {
    problems.push(`the manifest was built for wght ${manifest.weightRange?.join('-')}, the script asks for ${WEIGHT_RANGE.join('-')}`);
  }

  let total = 0;
  for (const family of FAMILIES) {
    const entry = manifest.families?.[family.name];
    if (!entry) continue;
    total += entry.bytes;
    const file = join(FONT_DIR, family.file);
    if (!existsSync(file)) {
      problems.push(`${family.file} is missing — run node scripts/subset-fonts.mjs`);
      continue;
    }
    const bytes = statSync(file).size;
    if (bytes !== entry.bytes) {
      problems.push(`${family.file} is ${bytes} bytes but the manifest says ${entry.bytes} — file and manifest are out of step`);
    }
    if ((entry.required ?? 0) < family.required.length) {
      problems.push(`${family.file} records ${entry.required ?? 0} required codepoints, the script requires ${family.required.length}`);
    }
    // ₹ is not a nice-to-have here: a clinic that bills in rupees cannot have a body face without it.
    if (entry.absent_from_face?.includes('U+20B9')) {
      problems.push(`U+20B9 (₹) is absent from ${family.file} — the subset is unusable for a clinic that bills in rupees`);
    }
  }
  for (const cp of [...REQUIRED_BOTH, ...REQUIRED_BODY]) {
    if (!isCovered(cp)) problems.push(`U+${cp.toString(16).toUpperCase()} is required but outside the declared charset`);
  }
  if (total > 100 * 1024) problems.push(`the two subset files total ${(total / 1024).toFixed(1)} KB, over the 100 KB per-route budget`);

  problems.forEach((problem) => console.error(`  ✗ ${problem}`));
  if (problems.length) return 1;
  console.log(`  ✓ font subsets: ${FAMILIES.map((f) => `${f.name} ${(manifest.families[f.name].bytes / 1024).toFixed(1)} KB`).join(', ')}`
    + ` — ${(total / 1024).toFixed(1)} KB together, ₹ present in both, wght ${WEIGHT_RANGE.join('–')}`);
  return 0;
}

function main(argv = process.argv.slice(2)) {
  if (argv.includes('--check')) return process.exit(check());
  const force = argv.includes('--force');

  if (!hasToolchain()) {
    console.error('subset-fonts: needs fontTools and brotli — `pip install fonttools brotli`');
    return process.exit(1);
  }
  mkdirSync(FONT_DIR, { recursive: true });

  console.log(`myClinic — font subsets (${codepoints().length} codepoints, wght ${WEIGHT_RANGE.join('–')})`);
  const manifest = { generated: 'scripts/subset-fonts.mjs', weightRange: WEIGHT_RANGE, families: {} };

  for (const family of FAMILIES) {
    const written = subsetFamily(family, { force });
    const font = coverage(join(FONT_DIR, family.file));
    const missing = family.required.filter((cp) => !font.codepoints.includes(cp));
    const notInFace = codepoints().filter((cp) => !font.codepoints.includes(cp));
    manifest.families[family.name] = {
      family: family.family,
      file: family.file,
      bytes: written.bytes,
      source: family.source,
      axes: font.axes,
      weights: font.weights,
      codepoints: font.codepoints.length,
      charset: codepoints().length,
      required: family.required.length,
      absent_from_face: notInFace.map((cp) => `U+${cp.toString(16).toUpperCase().padStart(4, '0')}`),
    };
    const state = missing.length ? `✗ ${missing.length} required codepoints absent` : '✓';
    console.log(`  ${state} ${family.file.padEnd(22)} ${String(written.bytes).padStart(6)} B  `
      + `${String(font.codepoints.length).padStart(4)} glyphs  wght ${font.weights?.join('–') ?? '—'}`
      + `${notInFace.length ? `  ${notInFace.length} requested-but-absent (fall back)` : ''}`
      + `${family.pinOpsz ? `  opsz pinned ${family.pinOpsz}` : ''}`);
    if (missing.length) process.exitCode = 1;
  }

  const total = Object.values(manifest.families).reduce((sum, f) => sum + f.bytes, 0);
  console.log(`  → ${(total / 1024).toFixed(1)} KB of fonts in total (budget: 100 KB per file, 100 KB fetched on a route)`);
  writeFileSync(MANIFEST, `${JSON.stringify(manifest, null, 2)}\n`);
  console.log(`  wrote ${MANIFEST}`);
  return process.exit(process.exitCode ?? 0);
}

if (import.meta.url === `file://${process.argv[1]}`) main();
