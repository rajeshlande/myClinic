import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, statSync } from 'node:fs';

/*
 * What a link preview is made of (1.88.0).
 *
 * Measured on the deployed site before this release: `og:image`, `og:url`, `og:site_name`, `twitter:card`
 * and `rel="canonical"` were all absent, and `/robots.txt` and `/sitemap.xml` answered 404. A product that
 * spreads as a link pasted into WhatsApp was spreading a grey box with two lines of text.
 *
 * Three rules, and each one is a way this could quietly come back:
 *
 *   1. the tags exist in the shell, because a link unfurler never runs the app;
 *   2. the address is written once — `%SITE_URL%` — and filled in at build time, so moving hosts is one
 *      environment variable rather than six edits that drift;
 *   3. the picture is a real 1200x630 PNG, from a source file in the repository, so it can be re-drawn
 *      instead of becoming a mystery binary.
 */

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const root = new URL('../', import.meta.url);
const shell = read('../index.html');
const config = read('../vite.config.js');

test('a link preview has a picture, a name and an address', () => {
  for (const tag of [
    'og:title', 'og:description', 'og:type', 'og:site_name', 'og:url',
    'og:image', 'og:image:width', 'og:image:height', 'og:image:alt', 'og:locale',
  ]) {
    assert.match(shell, new RegExp(`property="${tag}"`), `${tag} is in the shell`);
  }
  for (const tag of ['twitter:card', 'twitter:title', 'twitter:description', 'twitter:image']) {
    assert.match(shell, new RegExp(`name="${tag}"`), `${tag} is in the shell`);
  }
  assert.match(shell, /content="summary_large_image"/, 'the card is the wide one, because we have a wide picture');
  assert.match(shell, /<link rel="canonical" href="%SITE_URL%" \/>/, 'and the canonical address');
});

test('the site address is written once, and filled in at build time', () => {
  const urls = [...shell.matchAll(/content="(https?:\/\/[^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(urls, [], 'no absolute URL is hard-coded in the shell — every one is %SITE_URL% or nothing');
  assert.equal((shell.match(/%SITE_URL%/g) ?? []).length, 5, 'five places need the address');

  assert.match(config, /VITE_SITE_URL/, 'the build reads VITE_SITE_URL');
  assert.match(config, /'https:\/\/rajeshlande\.github\.io\/myClinic\/'/, 'with the live deployment as the default');
  assert.match(config, /replaceAll\('%SITE_URL%', site\)/, 'and substitutes it into the shell');
  // Both spellings of the address end in a slash: `…/myClinic/og-image.png`, never `…/myClinicog-image.png`.
  assert.match(config, /raw\.endsWith\('\/'\) \? raw : `\$\{raw\}\/`/, 'the address is normalised to end in /');
});

test('the crawler files are generated, not checked in twice', () => {
  assert.match(config, /fileName: 'robots\.txt'/, 'robots.txt is emitted by the build');
  assert.match(config, /fileName: 'sitemap\.xml'/, 'sitemap.xml too');
  assert.ok(!existsSync(new URL('public/robots.txt', root)),
    'public/robots.txt would be a second source for the address — it must not exist');
  assert.ok(!existsSync(new URL('public/sitemap.xml', root)),
    'public/sitemap.xml would be a second source for the address — it must not exist');
  // The sitemap carries one URL, and the reason is written down: a hash route is the same document.
  assert.match(config, /hash route is not a URL/, 'the single-entry sitemap says why');
});

test('the share picture is a real 1200x630 PNG, drawn from a file in the repository', () => {
  const png = new URL('public/og-image.png', root);
  assert.ok(existsSync(png), 'public/og-image.png exists');
  const bytes = readFileSync(png);
  assert.equal(bytes.subarray(1, 4).toString('ascii'), 'PNG', 'it is a PNG');
  const width = bytes.readUInt32BE(16);
  const height = bytes.readUInt32BE(20);
  assert.deepEqual([width, height], [1200, 630], 'the size every unfurler expects');
  assert.ok(statSync(png).size < 400 * 1024, `under 400 KB (was ${Math.round(statSync(png).size / 1024)} KB)`);

  const source = read('../scripts/qa/og-card.html');
  assert.match(source, /1200px; height: 630px/, 'the card says the size it is drawn at');
  assert.match(source, /myClinic/, 'and carries the product name');
});

test('the header file reaches the only deployment that reads it', () => {
  // GitHub Pages ignores `_headers`, so on the Pages deployment the framing guard is the JS check alone and
  // every file is `max-age=600`. Workers static assets do read the file — since 2025 a Worker serving
  // `assets.directory` parses a `_headers` beside the assets — so the file is not decoration; it works the
  // moment the Worker is deployed to a hostname. What can break it is silence: a rule that never lands in
  // dist, or a build output that wrangler is not told to deploy.
  const headers = read('../public/_headers');
  assert.match(headers, /^\/sw\.js\n {2}Cache-Control: no-cache, m?u?st-revalidate/m, 'the worker is never cached');
  assert.match(headers, /X-Frame-Options: DENY/, 'framing is refused by a header, not only by script');
  assert.match(headers, /X-Content-Type-Options: nosniff/);
  assert.match(headers, /Content-Security-Policy: __CSP__/, 'one policy, completed at build time');

  assert.match(config, /writeFileSync\('dist\/_headers'/, 'the build completes the policy into dist');
  const wrangler = read('../wrangler.jsonc');
  assert.match(wrangler, /"directory": "\.\/dist"/,
    'wrangler deploys the directory the header file is written into');
  assert.match(wrangler, /"not_found_handling": "none"/,
    'no SPA fallback: a missing hashed chunk must not answer 200 with the shell');
});
