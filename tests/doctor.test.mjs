/**
 * `npm run doctor` is the answer to the question "is my checkout the problem?".
 *
 * It exists because three separate reports of "npm test fails" were a stale commit, a CRLF checkout
 * and a partial install — none of which the test output names. A diagnostic that silently stops
 * diagnosing is worse than none, so this pins the three checks that caught the real defects (the
 * line-ending policy, the working tree's bytes, the clinic-zone date rule) and the contract that
 * every check carries a fix.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

const doctor = (args = []) => {
  try {
    return { code: 0, out: execFileSync(process.execPath, [join(ROOT, 'scripts/doctor.mjs'), ...args], { cwd: ROOT, encoding: 'utf8' }) };
  } catch (error) {
    // A non-zero exit is legitimate (an old Node, a partial install); the JSON is still the answer.
    return { code: error.status ?? 1, out: error.stdout ?? '' };
  }
};

const report = () => JSON.parse(doctor(['--json']).out);

test('the doctor reports every check it is meant to', () => {
  const { checks } = report();
  const ids = checks.map((c) => c.id);
  for (const id of ['node', 'npm', 'checkout', 'line-ending-policy', 'line-endings', 'dependencies', 'native-bindings', 'clinic-zone', 'pglite', 'machine']) {
    assert.ok(ids.includes(id), `the doctor stopped checking "${id}"`);
  }
});

test('the three checks that found real defects still pass in this tree', () => {
  const { checks } = report();
  const byId = Object.fromEntries(checks.map((c) => [c.id, c]));
  assert.equal(byId['line-ending-policy'].ok, true, '.gitattributes must pin eol=lf');
  assert.equal(byId['line-endings'].ok, true, 'the working tree must be LF — the digest gates compare bytes');
  assert.equal(byId['clinic-zone'].ok, true, '15 days from 2026-11-09 is 2026-11-24 in Asia/Kolkata');
  assert.equal(byId['native-bindings'].ok, true,
    'the four suites that import vite need the native bindings for this platform');
});

test('every failing check carries the command that fixes it', () => {
  const { checks } = report();
  for (const c of checks.filter((x) => !x.ok)) {
    assert.ok(c.fix && c.fix.length > 10, `"${c.id}" failed without saying what to do: ${c.detail}`);
  }
});

test('the doctor never prints a credential or a body of source', () => {
  const { out } = doctor();
  assert.doesNotMatch(out, /eyJ[A-Za-z0-9_-]{10,}/, 'no JWT-shaped string');
  assert.doesNotMatch(out, /supabase\.co/, 'no project URL');
  assert.ok(out.length < 4000, 'a diagnostic that needs scrolling is a diagnostic nobody reads');
});

test('the vite guard reports the bindings it counted, so it cannot disagree with the doctor', async () => {
  const { bindingsFor } = await import('./helpers/vite-server.mjs');
  const found = bindingsFor();
  assert.ok(Array.isArray(found), 'bindingsFor() returns the installed compiled bindings');
  assert.ok(found.every((n) => typeof n === 'string' && /-(win32|linux|darwin)-/.test(n)),
    'each one names its platform, which is what the failure message prints');
});
