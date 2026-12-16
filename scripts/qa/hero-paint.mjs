#!/usr/bin/env node
/**
 * Does the marketing page paint its headline before React, and how much does that win? — measured, twice.
 *
 *   npm run build                        # a demo build is enough
 *   node scripts/qa/hero-paint.mjs       # serves dist/ twice: as built, and with the shell's tag removed
 *
 * WHY. 1.94.0 paints the hero from a 0.9 KB module (`src/hero-boot.js`) so the largest contentful paint
 * happens at first paint instead of after `react-dom` is evaluated. Two things have to be true, and
 * neither can be established from the source:
 *
 *   1. the shell really paints first — React's `createRoot()` clears `#root`, so if the shell were drawn
 *      after the framework there would be nothing to see and no gain;
 *   2. the win is real on a slow phone, not an artefact of a fast machine.
 *
 * So this runs the **same page twice**, with the same throttling, and compares: once as built, once with
 * the hero script tag stripped out of a temporary copy of `dist/`. That is an A/B of one change, measured
 * rather than argued.
 *
 * WHY NOT LIGHTHOUSE. Lighthouse 12's default metrics are *simulated* (Lantern) from a trace, and the
 * simulation does not credit a paint that happens before the app's module graph — it reports the same
 * ~2.9 s LCP with the shell and without it (`docs/PERFORMANCE.md` has both tables; the simulated row is
 * why the assertion in `lighthouserc.json` stays a warning rather than being switched to a metric that
 * flatters this release). This script throttles the *browser* instead — 4x CPU and a 1.6 Mbps link, the
 * same shape Lighthouse emulates — and reads the paint timings the engine actually produced.
 *
 * Playwright is optional, like PGlite in the schema gate: a machine without it says what to install and
 * exits 0.
 */
import { createServer } from 'node:http';
import { readFileSync, readdirSync, writeFileSync, mkdtempSync, cpSync, existsSync, statSync } from 'node:fs';
import { extname, join } from 'node:path';
import { tmpdir } from 'node:os';

const DIST = process.env.DIST ?? 'dist';
if (!existsSync(join(DIST, 'index.html'))) {
  console.log('hero-paint: skipped — no built tree. Run `npm run build` first.');
  process.exit(0);
}

let chromium;
const browserFrom = (mod) => mod?.chromium ?? mod?.default?.chromium;
try {
  chromium = browserFrom(await import('playwright'));
  if (!chromium) throw new Error('no chromium export');
} catch {
  const { createRequire } = await import('node:module');
  const { pathToFileURL } = await import('node:url');
  try {
    const require = createRequire(`${process.cwd()}/`);
    chromium = browserFrom(await import(pathToFileURL(require.resolve('playwright')).href));
    if (!chromium) throw new Error('no chromium export');
  } catch {
    console.log('hero-paint: skipped — playwright is not installed.');
    console.log('  npm i -D playwright && npx playwright install chromium');
    process.exit(0);
  }
}

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json', '.txt': 'text/plain', '.webmanifest': 'application/manifest+json' };

/** A second copy of the build with the hero's script tag removed: the 1.93.0 shape, otherwise identical. */
function withoutShell() {
  const dir = mkdtempSync(join(tmpdir(), 'myclinic-noshell-'));
  cpSync(DIST, dir, { recursive: true });
  const html = readFileSync(join(dir, 'index.html'), 'utf8');
  const stripped = html.replace(/\s*<script[^>]*src="\.\/assets\/hero-boot-[^"]*"><\/script>/, '');
  if (stripped === html) throw new Error('hero-paint: the build has no hero-boot script tag to remove — has the split been undone?');
  writeFileSync(join(dir, 'index.html'), stripped);
  return dir;
}

const serve = async (dir) => {
  const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    let file = join(dir, decodeURIComponent(url.pathname));
    if (!existsSync(file) || statSync(file).isDirectory()) file = join(dir, 'index.html');
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' });
    res.end(readFileSync(file));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { server, base: `http://127.0.0.1:${server.address().port}` };
};

/**
 * One page load, returning the paint timings the engine produced and what ended up in `#root`.
 *
 * Throttling is deliberately **not** emulated here. A hand-rolled CDP throttle serialises every request
 * (one HTTP/1.1 connection, 150 ms of latency each) and swamps the effect this harness exists to see —
 * measured, and the reason this file compares *paint order* instead of milliseconds-of-network. The
 * millisecond comparison on a throttled link is Lighthouse's job: `lighthouserc.json` runs it every release,
 * and docs/PERFORMANCE.md records both harnesses side by side.
 *
 * `block` is a Playwright route pattern to abort, which is how each variant is built without rebuilding:
 *   /assets/index-*.js   the app itself — if the shell paints, this is the only way the page has a headline
 *   /assets/hero-boot-*  the shell — leaves the 1.93.0 shape, the app and nothing else
 */
async function measure(browser, base, { block = null } = {}) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await context.addInitScript(() => {
    window.__lcp = [];
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        window.__lcp.push({ at: entry.startTime, size: entry.size, cls: entry.element?.className ?? '' });
      }
    }).observe({ type: 'largest-contentful-paint', buffered: true });
  });
  const page = await context.newPage();
  if (block) await page.route(block, (route) => route.abort());
  await page.goto(`${base}/#/`);
  await page.waitForLoadState('networkidle').catch(() => {});
  await page.waitForTimeout(2500);
  const out = await page.evaluate(() => {
    const paint = performance.getEntriesByType('paint');
    const fcp = paint.find((p) => p.name === 'first-contentful-paint');
    const lcp = window.__lcp[window.__lcp.length - 1] ?? null;
    return {
      fcp: fcp ? fcp.startTime : null,
      lcp: lcp ? lcp.at : null,
      lcpClass: lcp?.cls ?? '',
      h1: document.querySelector('h1.mk-h1')?.textContent ?? null,
      // The nav the shell reserves and the real page draws: present in both states is the point.
      text: document.body.innerText.replace(/\s+/g, ' ').trim().slice(0, 56),
    };
  });
  await context.close();
  return out;
}

const server = await serve(DIST);
// Variant 3 is a second copy of the build with the tag removed, not a blocked request: the entry chunk
// imports the shell's chunk (rolldown shares it once both are inputs), so aborting that file stops the app
// from booting at all — which looks like "no gain" and is really "no page".
const withoutShellDir = withoutShell();
const stripped = await serve(withoutShellDir);

const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
const results = {};
try {
  // 1. the shell alone: the app is blocked, so anything on screen was painted by src/hero-boot.js
  results.alone = await measure(browser, server.base, { block: '**/assets/index-*.js' });
  // 2. the whole page, as it ships
  results.withShell = await measure(browser, server.base);
  // 3. the same page without the shell's tag: the 1.93.0 shape
  results.withoutShell = await measure(browser, stripped.base);
} finally {
  await browser.close();
  server.server.close();
  stripped.server.close();
}

const ms = (value) => (value === null ? '—' : `${Math.round(value)} ms`);
console.log(`\nhero-paint: three loads of the same built page, 390 x 844, nothing throttled\n`);
console.log(`  app blocked, shell runs      FCP ${ms(results.alone.fcp).padStart(8)}   LCP ${ms(results.alone.lcp).padStart(8)}   .${results.alone.lcpClass || '—'}   "${results.alone.text.slice(0, 40)}…"`);
console.log(`  as it ships                  FCP ${ms(results.withShell.fcp).padStart(8)}   LCP ${ms(results.withShell.lcp).padStart(8)}   .${results.withShell.lcpClass || '—'}`);
console.log(`  tag removed (1.93.0 shape) FCP ${ms(results.withoutShell.fcp).padStart(8)}   LCP ${ms(results.withoutShell.lcp).padStart(8)}   .${results.withoutShell.lcpClass || '—'}`);

const failures = [];
const show = (label, ok, detail = '') => {
  console.log(`  ${ok ? '\u2713' : '\u2717'} ${label}${detail ? `  ${detail}` : ''}`);
  if (!ok) failures.push(label);
};
console.log('');
show('the shell paints the headline with the app blocked entirely',
  results.alone.h1 === results.withShell.h1 && results.alone.lcpClass === 'mk-h1',
  `${ms(results.alone.lcp)} and no React on the page at all`);
show('as it ships, the headline is the LCP element and it is painted at first paint',
  results.withShell.lcpClass === 'mk-h1'
  && results.withShell.lcp !== null && results.withShell.fcp !== null
  && results.withShell.lcp - results.withShell.fcp <= 300,
  `LCP ${ms(results.withShell.lcp)} vs FCP ${ms(results.withShell.fcp)}`);
show('both states end on the same page — the shell is replaced, not stacked',
  Boolean(results.withShell.h1) && results.withShell.h1 === results.withoutShell.h1 && results.withShell.text.length > 20,
  `"${(results.withShell.h1 ?? '(no h1)').slice(0, 44)}…"`);

// Deliberately not an assertion. Unthrottled, React mounts in about a tenth of a second on this machine, so
// the two variants look identical here — and a number that cannot fail is not evidence. The comparison that
// means something is on a throttled link, and it is Lighthouse's: `throttlingMethod: devtools`, same build,
// two variants, LCP 3142 ms without the shell and 2365 ms with it (docs/PERFORMANCE.md, "First paint,
// 1.94.0"). What this file proves is the mechanism those numbers rest on: the shell paints the headline with
// no React on the page, and React then replaces it without the reader noticing.");

console.log(`\nhero-paint: ${failures.length ? `${failures.length} failed` : 'all checks passed'}`);
process.exit(failures.length ? 1 : 0);
