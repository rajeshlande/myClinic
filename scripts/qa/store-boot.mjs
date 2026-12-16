#!/usr/bin/env node
/**
 * Does the marketing page boot without the data layer, and does the workspace still get it? — in a browser.
 *
 *   npm run build                       # a demo build is enough: nothing here needs a project
 *   node scripts/qa/store-boot.mjs      # serves dist/ itself, on a port nobody is using
 *
 * WHY. 1.93.0 took the store off the boot path: `App.jsx` reaches `src/lib/store-shell.jsx` through a
 * dynamic `import()` and renders it only for a route that has a clinic behind it. The unit tests can
 * assert that nothing the entry reaches imports `store.jsx` statically — `tests/route-splitting.test.mjs`
 * does — but they cannot say whether the browser *actually* skipped the download, and they cannot say
 * whether the workspace still mounts once the chunk lands behind a `Suspense`. Those are two opposite
 * failures, and a build can be wrong in either direction:
 *
 *   A. a stranger on `/` never requests the store chunk      → if it is requested, the split leaked
 *   B. `/app/dashboard` does request it, and then paints     → if it does not, the app is broken
 *   C. `/privacy` never requests it either                    → the notice at collection is not staff-only
 *
 * B is what makes A mean something: "nothing was fetched" is also what a build with a broken router
 * looks like, and this repository has shipped that once (1.91.0's dependency-array bug passed 1,545
 * source-text tests while the app rendered only its error boundary).
 *
 * Playwright is optional, like PGlite in the schema gate: a machine without it says what to install and
 * exits 0. The numbers it printed for 1.93.0 are recorded in docs/PERFORMANCE.md.
 */
import { createServer } from 'node:http';
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { extname, join } from 'node:path';

const DIST = process.env.DIST ?? 'dist';
if (!existsSync(join(DIST, 'index.html'))) {
  console.log('store-boot: skipped — no built tree. Run `npm run build` first.');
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
    console.log('store-boot: skipped — playwright is not installed.');
    console.log('  npm i -D playwright && npx playwright install chromium');
    process.exit(0);
  }
}

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json', '.txt': 'text/plain', '.webmanifest': 'application/manifest+json' };

const html = readFileSync(join(DIST, 'index.html'), 'utf8');
const initial = new Set([...html.matchAll(/(?:src|href)="([^"]+\.(?:js|css))"/g)].map((m) => m[1].replace(/^\.\//, '/')));

// The store's chunk, found the way the test finds it: the file the build named `store-`.
const chunks = readdirSync(join(DIST, 'assets')).filter((f) => /^store-.*\.js$/.test(f))
  .sort((a, b) => statSync(join(DIST, 'assets', b)).size - statSync(join(DIST, 'assets', a)).size);
if (!chunks.length) {
  console.log('store-boot: skipped — this build has no store chunk. That is the 1.92.1 shape, and it means the split has been undone.');
  process.exit(1);
}
const STORE = '/assets/' + chunks[0];
console.log(`store-boot: store chunk ${STORE} (${Math.round(statSync(join(DIST, 'assets', chunks[0])).size / 1024)} KB raw), ${initial.size} file(s) in the initial set`);

const served = [];
const server = createServer((req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  served.push(url.pathname);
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

const open = async (route) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const page = await context.newPage();
  await page.goto(`${BASE}/#${route}`);
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(1200);
  // The path, without going through `new URL(...).pathname`: a URL pathname is not a filesystem path on
  // Windows, which is a rule this repository has a test for (tests/no-silent-catches.test.mjs).
  const resources = await page.evaluate(() => performance.getEntriesByType('resource').map((r) => r.name.replace(/^https?:\/\/[^/]+/, '')));
  const text = (await page.evaluate(() => document.body.innerText)).replace(/\s+/g, ' ').trim();
  await context.close();
  return { resources, text };
};

const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
const results = {};
try {
  results.landing = await open('/');
  results.privacy = await open('/privacy');
  results.workspace = await open('/app/dashboard');
} finally {
  await browser.close();
  server.close();
}

console.log(`\nstore-boot: ${BASE} → dist/ (${served.length} file(s) served)`);
const asked = (r) => r.resources.filter((p) => p.includes(STORE));

show('A  a stranger on / never requests the store', asked(results.landing).length === 0,
  asked(results.landing).join(' ') || 'not requested');
show('A  and the marketing page paints', results.landing.text.length > 200, `${results.landing.text.length} chars: "${results.landing.text.slice(0, 48)}…"`);
show('A  and it is not in the initial set', ![...initial].some((f) => f.includes(STORE)), 'index.html does not preload it');

show('C  /privacy does not request it either', asked(results.privacy).length === 0,
  asked(results.privacy).join(' ') || 'not requested');
show('C  and the notice renders', /privacy|data|collect/i.test(results.privacy.text), results.privacy.text.slice(0, 48));

show('B  the workspace does request it', asked(results.workspace).length > 0,
  asked(results.workspace).join(' ') || 'NOT REQUESTED — the workspace cannot work without the store');
show('B  and it paints with the data layer behind a Suspense', results.workspace.text.length > 200
  && !/stopped working/i.test(results.workspace.text),
  `${results.workspace.text.length} chars: "${results.workspace.text.slice(0, 48)}…"`);

console.log(`\nstore-boot: ${failures.length ? `${failures.length} failed` : 'all checks passed'}`);
process.exit(failures.length ? 1 : 0);
