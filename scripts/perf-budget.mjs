#!/usr/bin/env node
/**
 * Performance budgets for the built bundle — the guard the audit asked for.
 *
 * PERFORMANCE-AUDIT-2026-12-15.md measured the live 1.88.0 build at **≈471 KB of gzipped JavaScript
 * before the first paint** (five preloaded chunks: entry, react, supabase, preload-helper, runtime) and
 * 39.8 KB of CSS. There was no budget anywhere in the repository, which is how that number grew one
 * release at a time without a single red gate.
 *
 * Two numbers, deliberately:
 *
 *   ceiling   what the build weighs **today**, plus a little headroom. Exceeding it fails the gate.
 *             This is the ratchet: it does not ask anybody to fix history, only to not make it worse.
 *   target    what the skill's checklist asks for (200 KB JS, 50 KB CSS, 100 KB per font). It is
 *             reported now and will become the ceiling in Phase 3, when route-level splitting brings
 *             the entry down. A budget that fails on the day it is written is a budget nobody keeps.
 *
 * Fonts are measured per file rather than in total: twelve woff2 subsets ship, and a phone fetches the
 * two or three its route needs. "No single font file over 100 KB" is the guard that can be enforced
 * from a static tree; the per-route fetch is measured in the browser by `perf/measure.py`.
 *
 *   node scripts/perf-budget.mjs            report and exit non-zero on a ceiling breach
 *   node scripts/perf-budget.mjs --json     the same, machine-readable
 */
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';

const KB = 1024;

export const BUDGETS = {
  ceiling: {
    // Lowered three times, each time in the release that earned it:
    //   1.89.0 measured 471 KB; 1.90.0's route splitting brought it to 247.8 KB, so the ceiling followed
    //   it down to 280 KB. 1.91.1 took the Supabase SDK (55 KB gzipped) and the QR encoder off the boot
    //   path and measured **196.3 KB**, which is under the 200 KB target the checklist asks for — so the
    //   target becomes the ceiling in the same commit, as this file's rule says. A release that
    //   re-imports the SDK, a screen or an encoder statically now fails here rather than quietly handing
    //   back the gain. 1.93.0 took the **store** off the boot path — 62 KB of source that only a route with
    //   a clinic behind it needs — and measured **141.5 KB**, so the ceiling follows it down again, to
    //   160 KB: 18 KB of headroom, which is one small feature, not one screen.
    initialJs: 160 * KB,
    initialCss: 45 * KB,
  },
  target: {
    // The aspiration and the ratchet are the same number now. Phase 7 and Phase 8 did not move it; Phase 9
    // (1.93.0) did, by taking the data layer off the boot path.
    initialJs: 160 * KB,
    initialCss: 50 * KB,
    largestFont: 100 * KB,
    // Every woff2 in the build, not just the ones the first paint fetches: 1.89.1 replaced twelve
    // fontsource subsets (293 KB) with two custom ones, and this is the line that stops them coming back one
    // convenient `import '@fontsource-variable/…'` at a time.
    totalFonts: 100 * KB,
  },
};

/** The files `index.html` makes the browser fetch before the app can paint. */
export function parseIndexHtml(html) {
  const attr = (tag, name) => new RegExp(`${name}="([^"]+)"`).exec(tag)?.[1] ?? null;
  const tags = [...html.matchAll(/<(?:script|link)\b[^>]*>/g)].map((m) => m[0]);
  const scripts = [];
  const styles = [];
  const fonts = [];
  for (const tag of tags) {
    const href = attr(tag, 'src') ?? attr(tag, 'href');
    if (!href) continue;
    const isPreload = /rel="preload"/.test(tag) && /as="font"/.test(tag);
    if (isPreload) { fonts.push(href); continue; }
    if (/<script\b/.test(tag) || /rel="modulepreload"/.test(tag)) { scripts.push(href); continue; }
    if (/rel="stylesheet"/.test(tag)) styles.push(href);
  }
  return { scripts, styles, fonts };
}

/** Strip the base prefix so a `./assets/x.js` or `/myClinic/assets/x.js` both resolve to `assets/x.js`. */
function assetPath(href) {
  const clean = href.split('?')[0].replace(/^\.\//, '');
  const at = clean.indexOf('assets/');
  return at === -1 ? clean.replace(/^\/+/, '') : clean.slice(at);
}

function gzipBytes(file) {
  return file ? gzipSync(readFileSync(file), { level: 9 }).length : 0;
}

/**
 * Measure a built tree. Missing files are reported rather than thrown, so the gate can say which
 * chunk disappeared instead of dying with an ENOENT nobody can act on.
 */
export function readBuild(distDir = 'dist') {
  const indexPath = join(distDir, 'index.html');
  if (!existsSync(indexPath)) return { missing: ['index.html'] };

  const parsed = parseIndexHtml(readFileSync(indexPath, 'utf8'));
  const missing = [];
  const measure = (hrefs) => {
    let raw = 0;
    let gz = 0;
    const files = [];
    for (const href of hrefs) {
      const path = join(distDir, assetPath(href));
      if (!existsSync(path)) { missing.push(assetPath(href)); continue; }
      const size = statSync(path).size;
      const zipped = gzipBytes(path);
      raw += size;
      gz += zipped;
      files.push({ file: assetPath(href), raw: size, gzip: zipped });
    }
    return { raw, gzip: gz, files };
  };

  const js = measure(parsed.scripts);
  const css = measure(parsed.styles);
  const preloadedFonts = measure(parsed.fonts);

  const assetsDir = join(distDir, 'assets');
  const shipped = existsSync(assetsDir)
    ? readdirSync(assetsDir).filter((f) => f.endsWith('.woff2'))
    : [];
  const fontFiles = shipped
    .map((file) => ({ file, raw: statSync(join(assetsDir, file)).size }))
    .sort((a, b) => b.raw - a.raw);

  return {
    missing,
    initialJs: js,
    initialCss: css,
    preloadedFonts,
    fonts: { shipped: fontFiles.length, largest: fontFiles[0] ?? null, total: fontFiles.reduce((s, f) => s + f.raw, 0) },
  };
}

const kb = (bytes) => `${(bytes / KB).toFixed(1)} KB`;

/**
 * Two lists: `problems` break the gate (the ceiling), `warnings` are the target not yet met.
 * Keeping them apart is the point — a red gate should mean "this release got worse", never
 * "the backlog exists".
 */
export function budgetProblems(report, budgets = BUDGETS) {
  const problems = [];
  const warnings = [];
  if (!report || report.missing?.length) {
    return { problems: [`the build is incomplete: ${report?.missing?.join(', ') ?? 'dist/index.html missing'}`], warnings };
  }

  const check = (label, value, ceiling, target) => {
    if (value > ceiling) {
      problems.push(`${label} is ${kb(value)} — over the ${kb(ceiling)} ceiling (this release made it worse)`);
    } else if (value > target) {
      warnings.push(`${label} is ${kb(value)} — inside the ceiling, over the ${kb(target)} target`);
    }
  };

  check('initial JavaScript (gzip)', report.initialJs.gzip, budgets.ceiling.initialJs, budgets.target.initialJs);
  check('initial CSS (gzip)', report.initialCss.gzip, budgets.ceiling.initialCss, budgets.target.initialCss);

  const largest = report.fonts?.largest;
  if (largest && largest.raw > budgets.target.largestFont) {
    problems.push(`font ${largest.file} is ${kb(largest.raw)} — over the ${kb(budgets.target.largestFont)} per-file budget`);
  }
  if (report.fonts?.total > budgets.target.totalFonts) {
    problems.push(`the build ships ${kb(report.fonts.total)} of woff2 in ${report.fonts.shipped} files — the total font budget is ${kb(budgets.target.totalFonts)}`);
  }
  return { problems, warnings };
}

/** One-line summaries for the gates that print them. */
export function describe(report) {
  if (!report || report.missing?.length) return ['dist/ could not be measured'];
  return [
    `initial JS ${kb(report.initialJs.gzip)} gzip across ${report.initialJs.files.length} files`
      + ` (target ${kb(BUDGETS.target.initialJs)}, ceiling ${kb(BUDGETS.ceiling.initialJs)})`,
    `initial CSS ${kb(report.initialCss.gzip)} gzip (target ${kb(BUDGETS.target.initialCss)})`,
    `${report.fonts.shipped} font files, largest ${report.fonts.largest ? kb(report.fonts.largest.raw) : '—'}`
      + ` and ${kb(report.fonts.total)} in total (budget ${kb(BUDGETS.target.totalFonts)}), `
      + `${report.preloadedFonts.files.length} preloaded`,
  ];
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const report = readBuild('dist');
  const { problems, warnings } = budgetProblems(report);
  if (process.argv.includes('--json')) {
    console.log(JSON.stringify({ report, problems, warnings }, null, 2));
  } else {
    console.log('myClinic — performance budgets');
    describe(report).forEach((line) => console.log(`  · ${line}`));
    warnings.forEach((w) => console.log(`  ! ${w}`));
    problems.forEach((p) => console.error(`  ✗ ${p}`));
    if (problems.length) {
      console.error(`\n${problems.length} budget problem(s).`);
      process.exit(1);
    }
    console.log('\nInside the ceiling. The target is Phase 3.');
  }
}
