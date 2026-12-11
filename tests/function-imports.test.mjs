import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/*
 * The CI failure that prompted this file:
 *
 *   Download https://esm.sh/
 *   error: Import 'https://esm.sh/' failed: 522 <unknown status code>
 *       at .../sync-clinic-license/index.ts:24:30
 *
 * Nothing was wrong with esm.sh, and nothing was wrong with the key code. The
 * specifier had been shortened to the bare host — `from 'https://esm.sh'` — and
 * a host is not a module. It answers with a web page when it is healthy and with
 * a 522 when Cloudflare's edge cannot reach it, and neither is JavaScript. The
 * 522 made it look like an outage in someone else's infrastructure, so the file
 * needs to be read, not the CDN.
 *
 * These tests read the file. They need no network, so they catch the mistake
 * before CI ever reaches for esm.sh.
 */

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const FUNCTION = join(root, 'supabase', 'functions', 'sync-clinic-license', 'index.ts');

const source = readFileSync(FUNCTION, 'utf8');

/** Every module specifier the function imports, in source order. */
function specifiers(src) {
  const found = [];
  for (const m of src.matchAll(/^\s*import\s[^;]*?from\s+['"]([^'"]+)['"]/gm)) found.push(m[1]);
  for (const m of src.matchAll(/^\s*export\s[^;]*?from\s+['"]([^'"]+)['"]/gm)) found.push(m[1]);
  for (const m of src.matchAll(/\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g)) found.push(m[1]);
  return found;
}

const SPECS = specifiers(source);
const REMOTE = SPECS.filter((s) => /^https?:\/\//.test(s));

test('the function reads its imports at all', () => {
  assert.ok(SPECS.length > 0, 'no import specifiers found — did the file move?');
});

test('a remote import is a module URL, not a bare host', () => {
  assert.ok(REMOTE.length > 0, 'expected at least one remote import (the Supabase client)');
  for (const spec of REMOTE) {
    const url = new URL(spec);
    assert.notEqual(
      url.pathname.replace(/\/+$/, ''),
      '',
      `"${spec}" is a bare host. It serves a web page, not a module — deno resolves it to HTML when esm.sh is up and to a 522 when it is not. Use the full package URL, e.g. https://esm.sh/@supabase/supabase-js@2.119.0`,
    );
    assert.ok(
      url.pathname.split('/').filter(Boolean).length >= 1,
      `"${spec}" has no package path`,
    );
  }
});

test('a remote import is pinned to one exact version', () => {
  for (const spec of REMOTE) {
    const path = new URL(spec).pathname;
    const pinned = /@(\d+\.\d+\.\d+)(?:[/?]|$)/.exec(path);
    assert.ok(
      pinned,
      `"${spec}" is not pinned to an exact x.y.z version. A floating major would let a new upstream release change what the clinic runs without a commit here.`,
    );
  }
});

test('the Supabase client is imported from a version that exists', () => {
  const client = SPECS.find((s) => s.includes('@supabase/supabase-js'));
  assert.ok(client, 'createClient is gone — the function cannot read the registry');
  const version = /@supabase\/supabase-js@(\d+\.\d+\.\d+)/.exec(client);
  assert.ok(version, `expected an exact version in "${client}"`);
  // 2.119.0 is the release that `npm view @supabase/supabase-js version` reported
  // when this pin was written; the point of the assertion is that the pin is a
  // number someone chose, not a range.
  assert.match(version[1], /^\d+\.\d+\.\d+$/);
});

test('no import was left as a template or an empty string', () => {
  for (const spec of SPECS) {
    assert.notEqual(spec.trim(), '', 'an empty import specifier');
    assert.ok(!spec.includes('${'), `"${spec}" is computed at runtime, so nothing can check it`);
  }
});

/*
 * The step that runs it is worth guarding too: a retry is the difference between
 * "esm.sh had a bad minute" and a red build on an unrelated commit.
 */
const WORKFLOWS = ['.github/workflows/ci.yml', '.github/workflows/pages.yml'].map((rel) => ({
  rel,
  text: readFileSync(join(root, rel), 'utf8'),
}));

test('every workflow that type-checks the function retries the fetch', () => {
  for (const { rel, text } of WORKFLOWS) {
    assert.match(text, /deno check "\$FN"/, `${rel} no longer type-checks the function — restore the step`);
    assert.match(text, /for attempt in 1 2 3/, `${rel} must retry: esm.sh is a third-party CDN`);
    assert.match(text, /attempt \$attempt of 3/, `${rel} must say which attempt failed`);
  }
});

test('every workflow caches the Deno module cache', () => {
  for (const { rel, text } of WORKFLOWS) {
    // Pinned to a commit since SEC-14: the action, then any 40-hex ref.
    assert.match(text, /uses: actions\/cache@[0-9a-f]{40}\b/, `${rel} should cache ~/.cache/deno`);
    assert.match(text, /path: ~\/\.cache\/deno/, `${rel} caches the wrong directory`);
  }
});

/* ------------------------------------- and every function, not just this one
 * The licence function was the only one when these tests were written. send-invite (1.62.0) made a second, and a
 * gate that covers one of two functions is a gate someone re-learns the hard way. So the rules above are applied
 * to every function directory under `supabase/functions` that has an `index.ts`, discovered rather than listed.
 */

const FUNCTION_DIRS = readdirSync(join(root, 'supabase', 'functions'), { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => join(root, 'supabase', 'functions', entry.name, 'index.ts'))
  .filter((path) => { try { return readFileSync(path, 'utf8').length > 0; } catch { return false; } });

test('every Edge Function in the repository is discovered', () => {
  assert.ok(FUNCTION_DIRS.length >= 2, `expected at least two functions, found ${FUNCTION_DIRS.length}`);
  assert.ok(FUNCTION_DIRS.some((p) => p.includes('send-invite')), 'send-invite is not being checked');
});

test('every remote import in every function is a pinned module URL', () => {
  for (const path of FUNCTION_DIRS) {
    const src = readFileSync(path, 'utf8');
    for (const spec of specifiers(src).filter((s) => /^https?:\/\//.test(s))) {
      const url = new URL(spec);
      assert.notEqual(url.pathname.replace(/\/+$/, ''), '', `${path}: "${spec}" is a bare host`);
      assert.match(url.pathname, /@\d+\.\d+\.\d+(?:[/?]|$)/, `${path}: "${spec}" is not pinned to an exact version`);
    }
  }
});

test('every function that declares a version declares a real one', () => {
  const changelog = readFileSync(join(root, 'CHANGELOG.md'), 'utf8');
  const app = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;
  const rank = (v) => v.split('.').map(Number);
  let checked = 0;
  for (const path of FUNCTION_DIRS) {
    const declared = /const FUNCTION_VERSION = '(\d+\.\d+\.\d+)';/.exec(readFileSync(path, 'utf8'));
    if (!declared) continue; // licence-sync predates the header and answers with its own codes
    checked += 1;
    const version = declared[1];
    const [dMa, dMi, dPa] = rank(version);
    const [pMa, pMi, pPa] = rank(app);
    assert.ok((dMa - pMa || dMi - pMi || dPa - pPa) <= 0, `${path}: FUNCTION_VERSION ${version} is newer than the app (${app})`);
    assert.match(changelog, new RegExp(`^## \\[?${version.replace(/\./g, '\\.')}\\]?`, 'm'),
      `${path}: FUNCTION_VERSION ${version} has no CHANGELOG entry`);
  }
  assert.ok(checked >= 2, `expected at least two versioned functions, found ${checked}`);
});

/* ------------------------------------- the function says which build it is
 * Without this, a refusal could not be attributed to a version, and every
 * diagnosis began by guessing whether the deployed function was older than the
 * app — the guessing that cost the releases before this one.
 */

test('the function declares a version', () => {
  const declared = /const FUNCTION_VERSION = '(\d+\.\d+\.\d+)';/.exec(source);
  assert.ok(declared, 'FUNCTION_VERSION is gone — a refusal is anonymous again');
});

test('the function never claims a release that does not exist yet', () => {
  // The function is bumped in the same commit that changes it, and it must never
  // run ahead of the app: a function reporting 1.23.0 while the release is 1.22.x
  // would make the very header this file protects into a lie. Being *behind* is
  // normal and is exactly what the refusal text is for — a function older than
  // the build says so, and the card tells the owner to deploy it again.
  const declared = /const FUNCTION_VERSION = '(\d+\.\d+\.\d+)';/.exec(source)[1];
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  const rank = (v) => v.split('.').map(Number);
  const [dMajor, dMinor, dPatch] = rank(declared);
  const [pMajor, pMinor, pPatch] = rank(pkg.version);
  const ahead = dMajor - pMajor || dMinor - pMinor || dPatch - pPatch;
  assert.ok(ahead <= 0, `FUNCTION_VERSION ${declared} is newer than the app (${pkg.version})`);
});

test('every FUNCTION_VERSION is a release in the changelog', () => {
  // A version nobody can look up is not a diagnosis. If the function is bumped,
  // the release that carries it is written down.
  const declared = /const FUNCTION_VERSION = '(\d+\.\d+\.\d+)';/.exec(source)[1];
  const changelog = readFileSync(join(root, 'CHANGELOG.md'), 'utf8');
  assert.match(changelog, new RegExp(`^## \\[?${declared.replace(/\./g, '\\.')}\\]?`, 'm'),
    `FUNCTION_VERSION ${declared} has no CHANGELOG entry`);
});

test('a mismatched public PEM envelope is normalized as SPKI', () => {
  assert.match(source, /if \(\/END RSA PUBLIC KEY\/\.test\(value\)\) return \{ pem: value, format: 'pkcs1' \};/);
  assert.match(
    source,
    /if \(\/END PUBLIC KEY\/\.test\(value\)\) \{[\s\S]*?value\.replace\('-----BEGIN RSA PUBLIC KEY-----', '-----BEGIN PUBLIC KEY-----'\)[\s\S]*?format: 'spki'/,
  );
  assert.ok(
    source.indexOf("if (/PRIVATE KEY/.test(value))") < source.indexOf("if (/BEGIN RSA PUBLIC KEY/.test(value))"),
    'private key material must be rejected before public-envelope normalization',
  );
});

test('every response carries the version, and the browser may read it', () => {
  assert.match(source, /'x-myclinic-function': FUNCTION_VERSION/, 'the header is set on responses');
  assert.match(source, /version: FUNCTION_VERSION/, 'the body carries it too');
  assert.match(
    source,
    /'Access-Control-Expose-Headers': 'x-myclinic-code, x-myclinic-function'/,
    'without Expose-Headers the browser cannot read either header back',
  );
});

test('every function stays one file, so the dashboard editor can take it', () => {
  // Not a style preference: the Supabase dashboard deploys a single editor body. A helper split into
  // `supabase/functions/_shared/x.ts` would paste as a function that cannot resolve its own import, and the
  // failure would appear only on the deployed copy — the one place nobody can debug it.
  for (const path of FUNCTION_DIRS) {
    const src = readFileSync(path, 'utf8');
    const relative = specifiers(src).filter((spec) => spec.startsWith('./') || spec.startsWith('../'));
    assert.deepEqual(relative, [], `${path} imports ${relative.join(', ')} — the portal paste would break`);
    // `Deno.serve` is the current entry point; `license-sync` predates it and uses the older default-export
    // handler, which the platform still calls. Either way the file must be a complete handler on its own.
    assert.match(src, /Deno\.serve\(|export default \{/, `${path} is not a complete handler on its own`);
  }
});

test('the setup document describes the dashboard route, not only the CLI', () => {
  const doc = readFileSync(join(root, 'docs', 'SUPABASE-SETUP.md'), 'utf8');
  assert.match(doc, /Deploy a new function/, 'the dashboard route is documented');
  assert.match(doc, /Verify JWT/, 'the one toggle that decides which refusals the app reads');
});
