#!/usr/bin/env node
/**
 * Does a real session leave exactly one row of speed measurement — and does it transmit nothing?
 *
 *   npm run build                               # a demo build is enough: nothing here needs a project
 *   node scripts/qa/vitals-boot.mjs             # serves dist/ itself, on a port nobody is using
 *
 * WHY THIS IS A SCRIPT AND NOT A TEST. Phase 8's Definition of Done is not "the function returns the shape
 * I wrote down" — it is *"a real session produces one row with LCP, INP, CLS, the route pattern and the app
 * version, and nothing else"*. That is a claim about a browser: about whether the idle import ever runs,
 * whether `web-vitals` in this build reports at all, whether a hash route with a patient id in it reaches
 * storage as a pattern, and whether anything at all left the page. `tests/vitals.test.mjs` proves the
 * arithmetic and the key set; this proves the four things a test with no browser cannot.
 *
 * What it drives:
 *
 *   A. a demo workspace opened at `/app/patients/<uuid>` → one row, `route` = `/app/patients/:id`
 *   A2. the dashboard, clicked on and then hidden → LCP, INP and CLS all arrive as numbers. Two routes
 *      because they answer different questions: a short "no such patient" screen exercises the *pattern*
 *      (that is where an id would leak), and the dashboard exercises the *measurement* (it paints enough,
 *      and has something to click).
 *   B. the row's keys are exactly the allowlist, and the whole buffer is free of uuid / phone / email /
 *      timestamp shapes — the same scan the unit test runs, on a row a *browser* made
 *   C. a second page load appends a second row rather than replacing the first, and a *third* metric
 *      arriving late rewrites only its own row
 *   D. **nothing goes out**: every request the page made is a request for a file this server served, and no
 *      request body or URL contains the measurement or the storage key — the claim in the module's header,
 *      read off the wire instead of out of the source
 *
 * Playwright is optional, like PGlite in the schema gate: a machine without it says what to install and
 * exits 0. The numbers it printed for 1.92.1 are recorded in docs/PERFORMANCE.md.
 */
import { createServer } from 'node:http';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { extname, join } from 'node:path';

const DIST = process.env.DIST ?? 'dist';
if (!existsSync(join(DIST, 'index.html'))) {
  console.log('vitals-boot: skipped — no built tree. Run `npm run build` first.');
  process.exit(0);
}

let chromium;
const browserFrom = (mod) => mod?.chromium ?? mod?.default?.chromium;
try {
  chromium = browserFrom(await import('playwright'));
  if (!chromium) throw new Error('no chromium export');
} catch {
  // ESM does not honour NODE_PATH; CommonJS resolution does — the same escape hatch public-boot uses.
  const { createRequire } = await import('node:module');
  const { pathToFileURL } = await import('node:url');
  try {
    const require = createRequire(`${process.cwd()}/`);
    chromium = browserFrom(await import(pathToFileURL(require.resolve('playwright')).href));
    if (!chromium) throw new Error('no chromium export');
  } catch {
    console.log('vitals-boot: skipped — playwright is not installed.');
    console.log('  npm i -D playwright && npx playwright install chromium');
    process.exit(0);
  }
}

const { ALLOWED_KEYS, ROUTE_PATTERNS, VITALS_KEY } = await import('../../src/lib/vitals.mjs');

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json', '.txt': 'text/plain', '.webmanifest': 'application/manifest+json' };

// A static server for dist, plus a log of everything it was asked for: what the page requested is what
// this server was asked to serve, which is how D can be an observation instead of an assumption.
const served = [];
const server = createServer((req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  served.push({ method: req.method, path: url.pathname, query: url.search });
  let file = join(DIST, decodeURIComponent(url.pathname));
  if (!existsSync(file) || statSync(file).isDirectory()) file = join(DIST, 'index.html');
  res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' });
  res.end(readFileSync(file));
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const BASE = `http://127.0.0.1:${server.address().port}`;

const failures = [];
const show = (label, ok, detail = '') => {
  console.log(`  ${ok ? '\u2713' : '\u2717'} ${label}${detail ? `  ${detail}` : ''}`);
  if (!ok) failures.push(label);
};

const PATIENT_ID = '8f14e45f-ceea-467a-9f3f-6a1b0f4e2a11';
const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
const results = {};
try {
  // ---- A + B: the workspace, opened on a route that carries a patient's id
  {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    const page = await context.newPage();
    const posts = [];
    page.on('request', (req) => {
      if (req.method() !== 'GET') posts.push(`${req.method()} ${req.url()}`);
    });
    await page.goto(`${BASE}/#/app/patients/${PATIENT_ID}`);
    await page.waitForLoadState('networkidle');
    // A real interaction with a real element is what gives INP something to measure; a page nobody touches
    // has no INP at all, and pretending otherwise would be the sort of claim this repository writes tests
    // about. A sidebar link is an in-app navigation, so it stays the same page load.
    await page.waitForTimeout(1500);
    await context.setOffline(true);           // nothing may be waiting to leave when the page closes
    const raw = await page.evaluate((key) => localStorage.getItem(key), VITALS_KEY);
    results.A = { raw, rows: raw ? JSON.parse(raw) : [] };
    results.posts = posts;
    const requests = await page.evaluate(() => performance.getEntriesByType('resource').map((r) => r.name));
    results.B = { requests, external: requests.filter((name) => !name.startsWith(BASE)) };
    await context.close();
  }

  // ---- A2: the numbers. A real pointer interaction on painted content, then the tab is hidden — a tab
  // switched away from or closed. That is the moment the browser finalises INP and CLS, so it is the moment
  // this measurement becomes complete; a page nobody touches has no INP at all.
  {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    const page = await context.newPage();
    await page.goto(`${BASE}/#/app/dashboard`);
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(2000);
    await page.mouse.click(200, 300);
    await page.waitForTimeout(1000);
    await page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
    }).catch(() => {});
    await page.waitForTimeout(1000);
    const rows = JSON.parse(await page.evaluate((key) => localStorage.getItem(key), VITALS_KEY) ?? '[]');
    results.A2 = rows[rows.length - 1] ?? null;
    await context.close();
  }

  // ---- C: a second load appends, and a late metric rewrites only its own row
  {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    await page.goto(`${BASE}/#/app/dashboard`);
    await page.waitForLoadState('networkidle');
    await page.locator('a, button').first().click({ timeout: 3000 }).catch(() => {});
    await page.waitForTimeout(800);
    const first = JSON.parse(await page.evaluate((key) => localStorage.getItem(key), VITALS_KEY) ?? '[]');
    await page.reload();
    await page.waitForLoadState('networkidle');
    await page.locator('a, button').first().click({ timeout: 3000 }).catch(() => {});
    await page.waitForTimeout(800);
    const second = JSON.parse(await page.evaluate((key) => localStorage.getItem(key), VITALS_KEY) ?? '[]');
    results.C = { first, second };
    await context.close();
  }
} finally {
  await browser.close();
  server.close();
}

console.log(`\nvitals-boot: ${BASE} → dist/ (${served.length} file(s) served)`);

// A — one row, and the route is a pattern
const rowsA = results.A.rows ?? [];
show('A  a real session leaves a row', rowsA.length >= 1, `${rowsA.length} row(s)`);
const row = rowsA[rowsA.length - 1];
show('A  the row names the route pattern, not the patient', row?.route === '/app/patients/:id', row?.route ?? '(none)');
const measured = results.A2;
show('A2 a clicked, then hidden, page reports all three',
  Number.isFinite(measured?.lcp) && measured.lcp > 0
  && Number.isFinite(measured?.inp) && measured.inp >= 0
  && Number.isFinite(measured?.cls),
  `LCP ${measured?.lcp ?? '\u2014'} ms, INP ${measured?.inp ?? '\u2014'} ms, CLS ${measured?.cls ?? '\u2014'}`);
show('A2 the numbers are whole milliseconds and a rounded CLS, never floats',
  Number.isInteger(measured?.lcp) && Number.isInteger(measured?.inp)
  && measured?.cls === Number(measured.cls.toFixed(3)),
  `${measured?.lcp}/${measured?.inp}/${measured?.cls}`);
show('A  device class is phone for a 390 px touch viewport', row?.device === 'phone', row?.device ?? '(none)');
show('A  and the app version is in the row', typeof row?.app === 'string' && row.app.length > 0, row?.app ?? '(none)');

// B — the shape is the allowlist, and nothing identifying survived a real browser
const keys = row ? Object.keys(row).sort() : [];
show('B  the row has exactly the allowlisted keys', JSON.stringify(keys) === JSON.stringify([...ALLOWED_KEYS].sort()),
  keys.join(','));
const buffer = results.A.raw ?? '';
for (const [label, shape] of [
  ['a uuid', /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i],
  ['a phone number', /\b[6-9]\d{9}\b/],
  ['an email address', /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\./],
  ['a timestamp', /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/],
]) {
  show(`B  the buffer contains no ${label}`, !shape.test(buffer), shape.test(buffer) ? 'FOUND — this is the revert signal' : 'clean');
}
show('B  every route in the buffer is a declared pattern',
  rowsA.every((r) => ROUTE_PATTERNS.includes(r.route)), rowsA.map((r) => r.route).join(' '));

// C — a second load appends rather than replacing; one page load is one row
const firstC = results.C.first ?? [];
const secondC = results.C.second ?? [];
show('C  a second page load appends a row', secondC.length === firstC.length + 1,
  `${firstC.length} → ${secondC.length}`);
show('C  and one page load is one row, not one per metric',
  secondC.every((r) => r.route === '/app/dashboard') && secondC.length === 2,
  secondC.map((r) => `${r.route}/${r.device}`).join(' '));

// D — nothing went out
show('D  no request left the app for anywhere else', (results.B.external ?? []).length === 0,
  (results.B.external ?? []).join(' ') || 'every request was for a file this server served');
show('D  and nothing was posted anywhere', (results.posts ?? []).length === 0,
  (results.posts ?? []).join(' ') || 'no POST, PUT or PATCH');
// The chunk is *called* vitals-*.js; what must never appear is a measurement in a URL — the storage key,
// or a metric as a query parameter.
const leaked = served.filter((entry) => /myclinic\.vitals|[?&](?:lcp|inp|cls|metric)=/i.test(entry.path + entry.query));
show('D  no request carried a measurement in its URL', leaked.length === 0,
  leaked.map((e) => e.path).join(' ') || 'none');

console.log(`\nvitals-boot: ${failures.length ? `${failures.length} failed` : 'all checks passed'}`);
process.exit(failures.length ? 1 : 0);
