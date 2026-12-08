/**
 * The live probe and its runbook, gated.
 *
 * Two things could rot here, and both would be invisible until the day someone tries to close
 * `FINAL-VERIFICATION.md` §4:
 *
 *   1. the TOTP generator. A probe whose code generator is subtly wrong reports "the factor is
 *      broken" when the factor is fine — so it is pinned against the RFC 6238 test vectors;
 *   2. the list. If the probe stops covering one of the five items, or the runbook invents a
 *      sixth, the two documents drift and the five stay unproven without anyone noticing.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { base32Decode, totp } from '../scripts/qa/live-probe.mjs';

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const doc = read('docs/LIVE-VERIFICATION.md');
const script = read('scripts/qa/live-probe.mjs');

/* ------------------------------------------------------------------------------- TOTP itself */

// RFC 6238, appendix B: secret "12345678901234567890", SHA-1, 8 digits.
const RFC_SECRET = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
const RFC_VECTORS = [
  [59, '94287082'],
  [1111111109, '07081804'],
  [1111111111, '14050471'],
  [1234567890, '89005924'],
  [2000000000, '69279037'],
  [20000000000, '65353130'],
];

test('the TOTP generator reproduces every RFC 6238 test vector', async () => {
  for (const [seconds, expected] of RFC_VECTORS) {
    const code = await totp(RFC_SECRET, { time: seconds * 1000, digits: 8 });
    assert.equal(code, expected, `T=${seconds}`);
  }
});

test('and produces the six digits an authenticator shows', async () => {
  assert.deepEqual([...base32Decode(RFC_SECRET)], [...Buffer.from('12345678901234567890')],
    'base32 decodes to the RFC secret, so the vectors above are meaningful');
  const six = await totp(RFC_SECRET, { time: 59 * 1000 });
  assert.match(six, /^\d{6}$/);
  assert.equal(six, '287082', 'the last six of the RFC answer for the same counter');
  // It moves with the clock: two codes 30 s apart are not the same code.
  assert.notEqual(await totp(RFC_SECRET, { time: 59_000 }), await totp(RFC_SECRET, { time: 89_000 }));
  // And a leading zero survives: '07081804' is the RFC's answer at T=1111111109, and the six-digit
  // form of it starts with a zero too. A generator that returned a number instead of a string
  // would lose that digit and be rejected by the server.
  assert.equal(await totp(RFC_SECRET, { time: 1111111109 * 1000 }), '081804');
});

/* ------------------------------------------------------------------------- the list agrees */

const ITEMS = {
  1: /## 1\. A real second factor/,
  2: /## 2\. The Supabase half of sign-out/,
  3: /## 3\. The live-mode boot path/,
  4: /## 4\. The Central licence check/,
  5: /## 5\. Platform behaviour/,
};

test('the runbook covers all five items, numbered', () => {
  for (const [n, re] of Object.entries(ITEMS)) assert.match(doc, re, `item ${n}`);
  assert.equal(/## 6\./.test(doc), false, 'and no sixth item has appeared without the final report being updated');
});

test('the probe covers all five too, and says so when it cannot run one', () => {
  for (const token of ['mfa', 'signout', 'platform', 'central', 'liveBoot']) {
    assert.ok(script.includes(token), `the probe implements ${token}`);
  }
  assert.match(script, /a skip is not a pass/, 'and it refuses to read a skip as a pass');
  assert.match(doc, /reports\s+\*\*skipped\*\*, never passed/, 'the runbook repeats that rule');
});

test('with no credentials the probe skips rather than passes', () => {
  const env = { ...process.env };
  for (const key of ['SUPABASE_URL', 'SUPABASE_ANON_KEY', 'TEST_EMAIL', 'TEST_PASSWORD', 'APP_URL',
    'CENTRAL_URL', 'CENTRAL_ANON_KEY', 'OWNER_EMAIL', 'OWNER_ORIGIN']) delete env[key];
  const out = execFileSync(process.execPath, [fileURLToPath(new URL('../scripts/qa/live-probe.mjs', import.meta.url))],
    { env, encoding: 'utf8' });
  assert.match(out, /0 passed, 5 skipped, 0 failed/, 'every check skips, none claims a pass');
  assert.equal(/✗/.test(out), false, 'and nothing fails just because there is no project');
});

test('the probe never prints a credential it was handed', () => {
  // The failure messages are the place a token leaks by accident: an error object echoed whole
  // carries the body it was built from.
  // Naming `TEST_PASSWORD` in a "you must set this" message is fine; printing what it holds, or
  // printing a token that was handed back by the server, is not.
  assert.equal(/(console\.log|say)\([^)]*env\(['"]?(TEST_PASSWORD|SUPABASE_ANON_KEY|CENTRAL_ANON_KEY)/.test(script), false,
    'no message prints a secret out of the environment');
  assert.equal(/(console\.log|say)\([^)]*session\.(access|refresh)\b/.test(script), false,
    'and no message prints a token the server returned');
  assert.match(script, /never echoes?|never printed|prints none of them|Nothing here prints/i,
    'and the file says so, so the next edit keeps the rule');
  assert.match(doc, /Nothing it prints contains a token, a password or the owner's address/);
});
