import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';

/*
 * The header file the Worker reads, held to the phase it belongs to (1.90.1).
 *
 * `public/_headers` is the whole of Phase 4: the app cannot send a response header, so everything that
 * phase buys — `X-Frame-Options: DENY`, `frame-ancestors 'none'`, `nosniff`, immutable caching on the
 * hashed assets, `no-cache` on the service worker — exists only in this file and only on a host that
 * reads it. That makes the file a contract with three signatories: the build (which fills in `__CSP__`),
 * the host (which parses it), and `scripts/qa/host-headers.mjs` (which asks a running host what came
 * back). This test is the local one: it fails if a rule is weakened, lost, or answered twice.
 */

/** Parse an RFC-9110-style `_headers` file into { path: { header: value } }. */
function parseHeaders(text) {
  const rules = {};
  let current = null;
  for (const rawLine of text.split('\n')) {
    const line = rawLine.replace(/\s+$/, '');
    if (!line.trim() || line.trim().startsWith('#')) continue;
    if (!/^\s/.test(line)) {
      current = line.trim();
      rules[current] = {};
      continue;
    }
    const at = line.indexOf(':');
    if (at < 0) continue;
    rules[current][line.slice(0, at).trim().toLowerCase()] = line.slice(at + 1).trim();
  }
  return rules;
}

const source = readFileSync('public/_headers', 'utf8');
const rules = parseHeaders(source);
const lower = (value) => (value ?? '').toLowerCase();

test('the hashed assets are immutable, because that is the win the move exists for', () => {
  const asset = lower(rules['/assets/*']?.['cache-control']);
  assert.match(asset, /immutable/, 'a hashed filename can never change content — that is what immutable means');
  assert.match(asset, /max-age=31536000/, 'one year');
  assert.doesNotMatch(source, /\/assets\/\*\s*\n\s+Cache-Control: (?!public)/);
});

test('the two files where stale is worse than slow are not cached', () => {
  assert.match(lower(rules['/sw.js']?.['cache-control']), /no-cache/,
    'a cached service worker pins the clinic to an old bundle for the whole TTL');
  assert.equal(rules['/sw.js']?.['service-worker-allowed'], '/', 'the worker needs a root scope');
  assert.match(lower(rules['/index.html']?.['cache-control']), /no-cache/);
  assert.match(lower(rules['/manifest.webmanifest']?.['cache-control']), /no-cache/);
});

test('the six headers a meta tag cannot carry are all there', () => {
  const site = rules['/*'] ?? {};
  assert.equal(lower(site['x-frame-options']), 'deny');
  assert.equal(lower(site['x-content-type-options']), 'nosniff');
  assert.equal(lower(site['referrer-policy']), 'strict-origin-when-cross-origin');
  assert.match(lower(site['permissions-policy']), /camera=\(\)/);
  assert.equal(lower(site['cross-origin-opener-policy']), 'same-origin');
  assert.match(lower(site['strict-transport-security']), /max-age=31536000/);
  assert.equal(site['content-security-policy'], '__CSP__',
    'the build fills this in from src/lib/csp.mjs — one policy, two carriers');
  assert.equal((source.match(/Content-Security-Policy: __CSP__/g) ?? []).length, 1,
    'exactly one placeholder: a second copy is a second policy waiting to drift');
});

test('the Worker is configured to answer a missing chunk with 404, not the app shell', () => {
  // The file is JSONC: line comments and one /* block comment at the top. Stripped here rather than
  // pulling a parser in for three fields, and the strip is asserted by the test failing loudly if wrong.
  const stripped = readFileSync('wrangler.jsonc', 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '');
  const config = JSON.parse(stripped);
  assert.equal(config.assets?.directory, './dist');
  assert.equal(config.assets?.not_found_handling, 'none',
    'an SPA fallback would answer 200 + index.html for a hashed chunk that is missing, and 1.90.0 error screen '
    + 'would never be reached');
  assert.equal(config.name, 'myclinic');
});

test('the built header file is the one this file describes', { skip: !existsSync('dist/_headers') }, () => {
  const built = readFileSync('dist/_headers', 'utf8');
  const builtRules = parseHeaders(built);
  assert.deepEqual(Object.keys(builtRules).sort(), Object.keys(rules).sort(),
    'every rule survives the build, and no rule is invented by it');
  const csp = builtRules['/*']['content-security-policy'];
  assert.ok(csp && csp !== '__CSP__', 'the placeholder was replaced');
  assert.match(csp, /frame-ancestors 'none'/, 'the directive a meta tag is not allowed to carry');
  // Cloudflare caps a header value at 2000 characters; a policy that grew past that would be dropped at
  // deploy time, which is a silent failure. Measured at 274 characters in 1.90.1.
  assert.ok(csp.length < 2000, `the CSP header is ${csp.length} characters — Cloudflare drops values over 2000`);
});

test('the probe that asks a real host exists, and asks for the three DoD rows', () => {
  const probe = readFileSync('scripts/qa/host-headers.mjs', 'utf8');
  for (const needle of ['X-Frame-Options: DENY', 'immutable', 'no-cache', 'host-headers-probe']) {
    assert.ok(probe.includes(needle), `the probe no longer checks ${needle}`);
  }
  assert.ok(/process\.exit\(failed\.length \? 1 : 0\)/.test(probe), 'and exits non-zero, so it can gate a deploy');
});
