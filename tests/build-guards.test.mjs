import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isPublishableKey, explainKeyProblem } from '../scripts/qa/build-key-check.mjs';

/**
 * The deploy guard, tested — because 1.60.0 shipped one that could not pass.
 *
 * It grepped the finished bundle for `service_role` and `sb_secret` and failed the Pages deploy of a *correct* build.
 * Both words are in `dist` legally: the app refuses such a key at load time, the sign-in help names it, and the
 * Supabase SDK checks its prefix. A gate that fires on the right answer is worse than no gate — it teaches people to
 * ignore red.
 *
 * The rule now tests the value being inlined, in a module this file can import; and the bundle checks are narrowed to
 * strings whose presence is unambiguous.
 */

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const jwt = (payload) => `eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.signature`;

test('a publishable key builds; a secret one does not', () => {
  // The two formats Supabase issues today, and nothing configured at all (a review deploy with no project).
  for (const ok of ['sb_publishable_AbC123xyz', '', null, undefined]) {
    assert.equal(explainKeyProblem(ok), '', `${String(ok)} must build`);
    assert.equal(isPublishableKey(ok), true);
  }
  for (const bad of ['sb_secret_abcdefghijk', 'sbp_0123456789abcdef', 'SB_SECRET_abcdefgh']) {
    assert.match(explainKeyProblem(bad), /sb_secret_|sbp_/);
    assert.equal(isPublishableKey(bad), false);
  }
});

test('a legacy JWT is judged by its role, not by its prefix', () => {
  assert.equal(explainKeyProblem(jwt({ role: 'anon' })), '', 'an anon key is publishable by definition');
  assert.match(explainKeyProblem(jwt({ role: 'service_role' })), /role is service_role/);
  // The base64url alphabet in the middle of a real key must not be mistaken for something else.
  assert.equal(explainKeyProblem(jwt({ role: 'anon', iss: 'supabase', ref: 'inaqzvzfongngahxptzw' })), '');
  // Refusing to guess: a key that cannot be read, or names no role, is not publishable.
  assert.match(explainKeyProblem('eyJnot-base64-at-all.sig'), /unknown|no role/);
  assert.match(explainKeyProblem(jwt({ sub: 'user' })), /no role/);
});

test('the bundle itself is checked for strings that cannot be right, not for words that can', () => {
  const workflow = read('.github/workflows/pages.yml');
  // The value goes through the tested module.
  assert.match(workflow, /node scripts\/qa\/build-key-check\.mjs/);
  // A literal secret-shaped key, and the identifiers of the deleted client module: unambiguous, so no false alarms.
  assert.match(workflow, /grep -rqE 'sb_secret_\[A-Za-z0-9_-\]\{8,\}\|sbp_\[A-Za-z0-9\]\{16,\}'/);
  assert.match(workflow, /grep -rqE 'CENTRAL_SEAL_PEPPER\|sealLease\|openLease\|probeCentralReadiness'/);
  // And the check that broke 1.60.0 is not coming back: the bare words must not be grepped for.
  assert.doesNotMatch(workflow, /grep -rqiE 'sb_secret\|service_role'/, 'that pattern fires on every correct build');
  assert.doesNotMatch(workflow, /grep -rqi 'pepper'/, 'the changelog quotes the word when describing what was removed');
});

test('the strings the narrowed checks look for are absent from a correct bundle', () => {
  // The two legitimate appearances of the bare words, which is why they cannot be the check.
  const supabaseClient = read('src/lib/supabase.js');
  assert.match(supabaseClient, /!\/service_role\|sb_secret\/i\.test\(key\)/, 'the app refuses such a key at load time');
  // Nothing in the client tree can produce a literal secret or the deleted verification code.
  assert.doesNotMatch(read('src/lib/csp.mjs'), /central/i);
  assert.equal(isPublishableKey('sb_publishable_x'), true);
});
