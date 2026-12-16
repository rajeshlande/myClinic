#!/usr/bin/env node
/**
 * What the host actually sends (Phase 4).
 *
 * Phase 4 of `IMPLEMENTATION-PLAN-1.89-1.92.md` moves the deployment to a host that reads
 * `dist/_headers`. Everything that phase buys is a *response header*, and a response header is only
 * true on the host that sends it: GitHub Pages answers 200 for the same files with none of them, and
 * a local `vite preview` cannot answer the question at all. So this probe asks a URL, and prints what
 * came back.
 *
 *   node scripts/qa/host-headers.mjs http://127.0.0.1:8788      # a local Worker (`npx wrangler dev`)
 *   node scripts/qa/host-headers.mjs https://myclinic.example.workers.dev
 *   APP_URL=https://... node scripts/qa/host-headers.mjs
 *
 * Exit code 1 if any check fails, so it can be the post-deploy step rather than a paragraph in a
 * release note. It reads nothing but public responses: no session, no token, no clinic data.
 *
 * The three rows it is written against, from the phase's DoD:
 *   /assets/<hash>.js  ->  Cache-Control: public, max-age=31536000, immutable
 *   /sw.js             ->  Cache-Control: no-cache
 *   /                  ->  X-Frame-Options: DENY
 */
const raw = process.argv[2] ?? process.env.APP_URL ?? '';
const base = raw.trim().replace(/\/+$/, '');

if (!base) {
  console.error('usage: node scripts/qa/host-headers.mjs <https://host[/base]>');
  process.exit(2);
}

const results = [];
const record = (ok, label, detail = '') => {
  results.push({ ok, label, detail });
  console.log(`  ${ok ? '✓' : '✗'} ${label}${detail ? `  ${detail}` : ''}`);
};
/**
 * Not every finding is a failure. A cached 404 is a real trade-off that `_headers` cannot express
 * (its rules match on path, not on status), so it is reported and explained rather than either
 * hidden or turned into a red light nobody can clear.
 */
const note = (label, detail = '') => {
  console.log(`  ⚠ ${label}${detail ? `  ${detail}` : ''}`);
  warnings += 1;
};
let warnings = 0;

const get = async (path, init = {}) => {
  const res = await fetch(base + path, { redirect: 'manual', ...init });
  const header = (name) => (res.headers.get(name) ?? '').toLowerCase();
  return { res, header, status: res.status, body: await res.text() };
};

const has = (value, needle) => value.includes(needle.toLowerCase());

/** The asset the document actually asks for, so the probe tests the file the browser will cache. */
const entryAsset = async () => {
  const { body } = await get('/');
  const match = body.match(/(?:src|href)="(?:\.\/)?(assets\/[^"]+\.js)"/);
  return match ? `/${match[1]}` : null;
};

console.log(`  ${base}\n`);

// 1-3: the document, and the six headers a meta tag cannot carry.
const doc = await get('/');
record(doc.status === 200, 'the document answers 200', `status ${doc.status}`);
record(has(doc.header('x-frame-options'), 'deny'),
  'X-Frame-Options: DENY', doc.header('x-frame-options') || 'absent — this host does not read _headers');
const csp = doc.header('content-security-policy');
record(has(csp, "frame-ancestors 'none'"), 'Content-Security-Policy header carries frame-ancestors',
  csp ? `${csp.length} chars` : 'absent — the meta tag in index.html cannot carry it');
record(has(doc.header('x-content-type-options'), 'nosniff'), 'X-Content-Type-Options: nosniff',
  doc.header('x-content-type-options') || 'absent');
record(has(doc.header('referrer-policy'), 'strict-origin-when-cross-origin'), 'Referrer-Policy',
  doc.header('referrer-policy') || 'absent');
record(has(doc.header('permissions-policy'), 'camera=()'), 'Permissions-Policy',
  doc.header('permissions-policy') || 'absent');
record(/max-age=\d{6,}/.test(doc.header('strict-transport-security')), 'Strict-Transport-Security',
  doc.header('strict-transport-security') || 'absent');

// 4: the hashed assets, which is the caching win the phase exists for.
const asset = await entryAsset();
if (!asset) {
  record(false, 'an /assets/*.js reference was found in the document', 'could not read index.html');
} else {
  const js = await get(asset);
  const cc = js.header('cache-control');
  record(js.status === 200 && has(cc, 'immutable') && has(cc, 'max-age=31536000'),
    'a hashed asset is immutable for a year', `${asset}  ${cc || 'absent'}`);
  // A one-year cache on a 404 pins a broken deploy into the browser. It is worth knowing which one you have.
  // A partial deploy is the realistic way a chunk goes missing, so every file the document names is
  // checked here, before anyone taps a screen that would fetch it.
  const { body } = await get('/');
  const referenced = [...new Set([...body.matchAll(/(?:src|href)="(?:\.\/)?((?:assets|fonts)\/[^"]+\.(?:js|css|woff2))"/g)].map((m) => m[1]))];
  const absent = [];
  for (const file of referenced) {
    const head = await fetch(`${base}/${file}`, { method: 'HEAD' });
    if (head.status !== 200) absent.push(`${file} (${head.status})`);
  }
  record(referenced.length > 0 && absent.length === 0,
    `all ${referenced.length} files the document names are served`, absent.length ? absent.join(', ') : 'none missing');

  const missing = await get('/assets/__host-headers-probe__.js');
  record(missing.status === 404 || missing.status === 403,
    'a missing chunk answers 404, not the app shell', `status ${missing.status}`);
  if (missing.status === 404 && has(missing.header('cache-control'), 'immutable')) {
    note('that 404 carries the immutable rule too', `${missing.header('cache-control')} — _headers matches on path, not status, so a browser may keep a 404 it saw once; Cloudflare's edge does not cache 404s and the check above is what stops one being deployed`);
  }
}

// 5-6: the two files where a stale copy is worse than a slow one.
const sw = await get('/sw.js');
record(has(sw.header('cache-control'), 'no-cache'), 'sw.js is not cached',
  sw.header('cache-control') || 'absent');
record(has(sw.header('service-worker-allowed'), '/'), 'sw.js is allowed a root scope',
  sw.header('service-worker-allowed') || 'absent');
const manifest = await get('/manifest.webmanifest');
record(has(manifest.header('cache-control'), 'no-cache'), 'the manifest is not cached',
  manifest.header('cache-control') || 'absent');

// 7: the crawl files the 1.88.0 release generated, and whether they point at this host.
const robots = await get('/robots.txt');
record(robots.status === 200, 'robots.txt answers 200', `status ${robots.status}`);
const sitemap = await get('/sitemap.xml');
record(sitemap.status === 200, 'sitemap.xml answers 200', `status ${sitemap.status}`);
const declared = (robots.body.match(/Sitemap:\s*(\S+)/) ?? sitemap.body.match(/<loc>([^<]+)<\/loc>/) ?? [])[1] ?? '';
if (declared) {
  let declaredHost = '';
  try { declaredHost = new URL(declared).host; } catch { /* a relative sitemap line is its own finding */ }
  const appHost = new URL(base).host;
  record(declaredHost === appHost, 'the sitemap describes this host, not the old one',
    declaredHost === appHost ? appHost : `sitemap says ${declaredHost || declared}, the app is at ${appHost} — set VITE_SITE_URL at build time`);
}

const canonical = (doc.body.match(/<link rel="canonical" href="([^"]+)"/) ?? [])[1] ?? '';
if (canonical) {
  let canonicalHost = '';
  try { canonicalHost = new URL(canonical).host; } catch { /* a relative canonical is its own finding */ }
  record(canonicalHost === new URL(base).host, 'the canonical URL points at this host',
    canonicalHost === new URL(base).host ? canonicalHost : `canonical says ${canonicalHost || canonical} — set VITE_SITE_URL at build time`);
}

const failed = results.filter((r) => !r.ok);
console.log(`\n  ${results.length - failed.length}/${results.length} checks pass${failed.length ? ` — ${failed.length} fail` : ''}${warnings ? `, ${warnings} warning${warnings === 1 ? '' : 's'}` : ''}`);
if (failed.length) {
  console.log('\n  A host that ignores dist/_headers fails the header checks by design: that is the');
  console.log('  difference Phase 4 is buying, and `docs/FRAMING-AND-HEADERS.md` records which');
  console.log('  host sends what.');
}
process.exit(failed.length ? 1 : 0);
