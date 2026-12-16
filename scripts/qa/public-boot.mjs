#!/usr/bin/env node
/**
 * Does the public page ever ask for the Supabase SDK? — measured in a real browser.
 *
 *   npm run build                     # with VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY set
 *   node scripts/qa/public-boot.mjs   # serves dist/ itself, on a port nobody is using
 *
 * WHY. Phase 6 (1.91.1) took 55 KB gzipped of auth, PostgREST, Realtime and Storage off the boot
 * path. "Off the boot path" is a claim about a request log, not about a bundle listing — a chunk can
 * be listed and still be fetched, and a dynamic import can be hoisted back into the entry by one
 * careless re-export. So this asks a browser what it actually fetched, three ways:
 *
 *   A. a stranger with an empty device on `/`         → the SDK chunk must not be requested at all
 *   B. a device that already has a session on it      → the SDK *must* be requested (auth restore)
 *   C. the demo workspace, no project session         → the SDK must not be requested, and it paints
 *
 * A is the phase's claim, B is what proves A is not just "the client is broken now", and C is what
 * proves the app still works without it. Playwright is optional, like PGlite in the schema gate: a
 * machine without it says what to install and exits 0.
 *
 * The numbers it printed for 1.91.1 are recorded in docs/PERFORMANCE.md.
 */
import { createServer } from 'node:http';
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { extname, join } from 'node:path';

const DIST = process.env.DIST ?? 'dist';
if (!existsSync(join(DIST, 'index.html'))) {
  console.log('public-boot: skipped — no built tree. Run `npm run build` first.');
  process.exit(0);
}

let chromium;
// A CommonJS package imported from ESM can arrive with its exports under `default`; take either.
const browserFrom = (mod) => mod?.chromium ?? mod?.default?.chromium;
try {
  chromium = browserFrom(await import('playwright'));
  if (!chromium) throw new Error('no chromium export');
} catch {
  // ESM does not honour NODE_PATH; CommonJS resolution does. That is the escape hatch for running
  // this from a throwaway `npm i` directory instead of the repository, the same way the schema gate
  // finds PGlite.
  const { createRequire } = await import('node:module');
  const { pathToFileURL } = await import('node:url');
  try {
    const require = createRequire(`${process.cwd()}/`);
    const main = require.resolve('playwright');
    chromium = browserFrom(await import(pathToFileURL(main).href));
    if (!chromium) throw new Error('no chromium export');
  } catch {
    console.log('public-boot: skipped — playwright is not installed.');
    console.log('  npm i -D playwright && npx playwright install chromium');
    process.exit(0);
  }
}

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json' };

const html = readFileSync(join(DIST, 'index.html'), 'utf8');
const initial = new Set([...html.matchAll(/(?:src|href)="([^"]+\.(?:js|css))"/g)].map((m) => m[1].replace(/^\.\//, '/')));
const chunks = readdirSync(join(DIST, 'assets')).filter((f) => /^supabase-.*\.js$/.test(f))
  .sort((a, b) => statSync(join(DIST, 'assets', a)).size - statSync(join(DIST, 'assets', b)).size);
if (!chunks.length) {
  console.log('public-boot: skipped — this build has no Supabase chunk (a demo build). Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY to measure the real thing.');
  process.exit(0);
}
const SDK = '/assets/' + chunks[chunks.length - 1];
console.log(`public-boot: initial files ${initial.size}, SDK chunk ${SDK} (${Math.round(statSync(join(DIST, 'assets', chunks[chunks.length - 1])).size / 1024)} KB)`);

// A static server for dist, so nothing but this repository is involved.
const server = createServer((req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  let file = join(DIST, decodeURIComponent(url.pathname));
  if (!existsSync(file) || statSync(file).isDirectory()) file = join(DIST, 'index.html');
  res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' });
  res.end(readFileSync(file));
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const BASE = `http://127.0.0.1:${server.address().port}`;

const asked = async (page) => {
  const entries = await page.evaluate(() => performance.getEntriesByType('resource').map((r) => [r.name, r.transferSize]));
  return entries.filter(([name]) => /\.js(\?|$)/.test(name));
};

// CHROME_PATH is for a machine whose Playwright revision is not the one it has on disk.
const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
const results = {};
try {
  // A — a stranger's first paint
  {
    const page = await (await browser.newContext()).newPage();
    await page.goto(`${BASE}/#/`);
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(600);
    const js = await asked(page);
    results.A = {
      sdk: js.filter(([n]) => n.includes(SDK)).map(([n]) => n),
      outsideInitial: js.filter(([n]) => !initial.has(n.replace(/^.*\/assets\//, '/assets/')) && !n.includes('sw.js')).map(([n]) => n),
      kb: Math.round(js.reduce((a, [, s]) => a + s, 0) / 1024),
    };
    await page.context().close();
  }
  // B — a device that already holds a session
  {
    const page = await (await browser.newContext()).newPage();
    await page.goto(`${BASE}/#/`);
    await page.evaluate(() => localStorage.setItem('sb-probe-auth-token', JSON.stringify({
      access_token: 'probe', refresh_token: 'probe', expires_at: 9999999999,
      user: { id: '11111111-1111-1111-1111-111111111111' },
    })));
    await page.reload();
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(1200);
    results.B = { sdk: (await asked(page)).filter(([n]) => n.includes(SDK)).map(([n]) => n) };
    await page.context().close();
  }
  // C — the demo workspace, which needs no project at all
  {
    const page = await (await browser.newContext()).newPage();
    await page.goto(`${BASE}/#/app/dashboard`);
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(1500);
    results.C = {
      sdk: (await asked(page)).filter(([n]) => n.includes(SDK)).map(([n]) => n),
      painted: (await page.evaluate(() => document.body.innerText)).replace(/\s+/g, ' ').slice(0, 90),
    };
    await page.context().close();
  }
} finally {
  await browser.close();
  server.close();
}

const show = (label, ok, detail) => console.log(`  ${ok ? '\u2713' : '\u2717'} ${label}${detail ? `  ${detail}` : ''}`);
console.log(`\npublic-boot: ${SDK}`);
show('A  a stranger on / never requests the SDK', results.A.sdk.length === 0, `${results.A.kb} KB of JS, ${results.A.outsideInitial.length} file(s) outside the initial set`);
show('A  and nothing outside the initial set is fetched', results.A.outsideInitial.length === 0, results.A.outsideInitial.join(' '));
show('B  a device with a session does request it', results.B.sdk.length > 0, results.B.sdk.length ? 'auth restore works' : 'NO — the seam is broken');
show('C  the demo workspace does not, and paints', results.C.sdk.length === 0 && !/stopped working/i.test(results.C.painted), results.C.painted);

const failures = [
  results.A.sdk.length ? 'the SDK was requested on /' : '',
  results.A.outsideInitial.length ? 'a chunk outside the initial set was fetched on /' : '',
  results.B.sdk.length ? '' : 'the SDK was NOT requested when a session needed it',
  results.C.sdk.length || /stopped working/i.test(results.C.painted) ? 'the demo workspace requested the SDK or failed to paint' : '',
].filter(Boolean);
console.log(failures.length ? `\npublic-boot: ${failures.length} failed` : '\npublic-boot: 4/4');
process.exit(failures.length ? 1 : 0);
