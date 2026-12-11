import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';

/**
 * The browser must not be a licence authority.
 *
 * Schema 41 made the *database* refuse every browser write to `clinic_subscriptions`, and that was the safety half.
 * This file is the other half: the bundle itself must not carry a second way of deciding a licence. Until 1.60.0 it
 * did — `central-sync.mjs`, 1,129 lines that fetched a verdict from the platform, verified it with a seal pepper,
 * cached it in localStorage, and outranked the clinic's own row. Everything a browser downloads was, in principle,
 * something a person could read, replay and argue with.
 *
 * The rule, stated once: **the browser reads this clinic's licence row and asks the server for a check. It does not
 * verify, fetch, seal, or decide.**
 */

const ROOT = new URL('../', import.meta.url);
const read = (path) => readFileSync(new URL(path, ROOT), 'utf8');
const exists = (path) => existsSync(new URL(path, ROOT));

const CLIENT_DIRS = ['src/lib', 'src/pages', 'src/components', 'src/utils'];

/** Code, not prose: a comment that explains what was removed must not read as the removal being undone. */
const stripComments = (text) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

/** Every client source file, as `path → text`. */
function clientSources() {
  const out = new Map();
  const walk = (dir) => {
    for (const entry of readdirSync(new URL(`${dir}/`, ROOT), { withFileTypes: true })) {
      const rel = `${dir}/${entry.name}`;
      if (entry.isDirectory()) { walk(rel); continue; }
      if (!/\.(mjs|js|jsx)$/.test(entry.name)) continue;
      out.set(rel, stripComments(readFileSync(new URL(rel, ROOT), 'utf8')));
    }
  };
  for (const dir of CLIENT_DIRS) walk(dir);
  return out;
}

test('the client-side platform module is gone, and does not come back under another name', () => {
  assert.equal(exists('src/lib/central-sync.mjs'), false, 'central-sync.mjs is deleted, not renamed');
  assert.equal(exists('src/components/CentralDiagnostics.jsx'), false, 'the diagnostics card that could call the platform is gone');

  const offenders = [];
  for (const [file, text] of clientSources()) {
    // `version.js` is the changelog: it *names* the retired path when describing past releases, which is history
    // being honest rather than code coming back. Everything else must be clean, and the bundle is checked separately
    // (`pepper` must not appear in dist at all).
    if (file === 'src/lib/version.js') continue;
    // A second project's URL, the RPC that asks it, the pepper that verified its answer, the seal it used.
    if (/VITE_CENTRAL|sync_clinic_subscription|CENTRAL_SEAL_PEPPER|sealLease|openLease|probeCentralReadiness/i.test(text)) {
      offenders.push(file);
    }
  }
  assert.deepEqual(offenders, [], 'no browser file fetches, verifies or seals a platform answer');
});

test('no secret-shaped licence string is anywhere in the client tree', () => {
  const offenders = [];
  for (const [file, text] of clientSources()) {
    // The changelog may describe the old seal in words; no module may hold a secret or compute a signature.
    if (file === 'src/lib/version.js') continue;
    if (/pepper/i.test(text)) offenders.push(`${file}: pepper`);
    if (/hmac/i.test(text)) offenders.push(`${file}: hmac`);
  }
  assert.deepEqual(offenders, [], 'HMAC and the pepper belong to the Edge Function, in Deno env');
  // And the things that do own them still do.
  assert.match(read('supabase/functions/license-sync/index.ts'), /CENTRAL_HMAC_SECRET/);
});

test('the browser talks to one origin, and the policy enforces it', () => {
  const csp = read('src/lib/csp.mjs');
  assert.match(csp, /export function connectSources\(\{ supabaseUrl = '' \} = \{\}\)/);
  assert.doesNotMatch(csp, /central/i);
  // Vite no longer offers the policy a second project, so there is nothing to re-admit later.
  const vite = read('vite.config.js');
  assert.doesNotMatch(vite, /VITE_CENTRAL/);
  assert.doesNotMatch(vite, /centralUrl/);
});

test('the licence a screen shows comes from the row, and a check is one RPC', () => {
  const store = read('src/lib/store.jsx');
  // One subscription in, one licence out. There is no second argument to smuggle a better plan through.
  assert.match(store, /const licenseInput = \{ subscription: state\.subscription \};/);
  assert.match(store, /resolveLicense\(\{ \.\.\.licenseInput, now: new Date\(licenseClock\) \}\)/);
  // The check is a queued row the server performs; the browser never learns the answer directly.
  assert.match(store, /supabase\.rpc\('request_license_refresh', \{ p_clinic: clinicId \}\)/);
  assert.doesNotMatch(store, /fetch\(/, 'no bare fetch in the provider at all');
  // And the manager flag is a read of the row.
  assert.match(read('src/lib/current-plan.mjs'), /Boolean\(store\?\.license\?\.authority\?\.bound\)/);
});

test('the subscription card shows the row\'s own record, never a verdict it fetched', () => {
  const page = read('src/pages/Subscription.jsx');
  assert.match(page, /const authority = license\?\.authority \?\? null;/);
  assert.match(page, /Last confirmed \$\{formatExpiry\(authority\.syncedAt\)\}/);
  assert.match(page, /store\.requestLicenseRefresh\(\)/);
  // It used to say the licence was verified on this device, and offer a "Sync now" that fetched for itself.
  assert.doesNotMatch(page, /central-sync/);
  assert.doesNotMatch(page, /Not verified on this device yet/);
  assert.doesNotMatch(page, /Sync now/);
  // Silence is the clinic's own record, and it says so — the decided wording from the licence-authority design.
  assert.match(page, /nothing here changes and this clinic keeps its own record/);
});

test('the licence row publishes the authority and the queued check', async () => {
  const { licenseState } = await import('../src/lib/license.mjs');
  // A row as `license_state()` returns it.
  const fromRpc = licenseState({
    status: 'active', plan: 'growth', current_period_end: '2030-01-01T00:00:00.000Z',
    authority: { bound: true, tier: 'chain', subscription_id: 'sub_1', synced_at: '2026-12-01T10:00:00.000Z' },
    sync_requested_at: '2026-12-10T09:00:00.000Z',
  }, new Date('2026-12-02T00:00:00.000Z'));
  assert.equal(fromRpc.authority.bound, true);
  assert.equal(fromRpc.authority.tier, 'chain');
  // `license_state()` nests it as `subscription_id` / `synced_at`; the card reads camelCase, so this is the key that
  // would silently render "not confirmed yet" if the two shapes drifted apart.
  assert.equal(fromRpc.authority.subscriptionId, 'sub_1');
  assert.equal(fromRpc.authority.syncedAt, '2026-12-01T10:00:00.000Z');
  assert.equal(fromRpc.syncRequestedAt, '2026-12-10T09:00:00.000Z');

  // And a raw table row — the shape the cache and any older build may hold — reads the same way.
  const fromRow = licenseState({
    status: 'active', plan: 'growth', current_period_end: '2030-01-01T00:00:00.000Z',
    authority_subscription_id: 'sub_1', authority_tier: 'chain', authority_synced_at: '2026-12-01T10:00:00.000Z',
  }, new Date('2026-12-02T00:00:00.000Z'));
  assert.equal(fromRow.authority.bound, true);
  assert.equal(fromRow.authority.subscriptionId, 'sub_1');
  assert.equal(fromRow.authority.syncedAt, '2026-12-01T10:00:00.000Z', 'both shapes agree on "last confirmed"');
  // A clinic that licenses itself has no authority block, and that is not an error state.
  assert.equal(licenseState({ status: 'active', plan: 'growth' }).authority, null);
});

test('the release pipeline fails if the deleted verification code ever reaches a bundle', () => {
  const workflow = read('.github/workflows/pages.yml');
  // Narrowed in 1.60.1 after the first version of this gate failed a correct deploy: it looked for the *words*
  // `service_role` / `sb_secret`, which appear in a good build because the app refuses such a key and the help text
  // names it. See tests/build-guards.test.mjs for the rule that replaced it.
  assert.match(workflow, /grep -rqE 'CENTRAL_SEAL_PEPPER\|sealLease\|openLease\|probeCentralReadiness'/);
  assert.match(workflow, /Licence verification in the bundle/);
  assert.match(workflow, /grep -rqE 'sb_secret_\[A-Za-z0-9_-\]\{8,\}\|sbp_\[A-Za-z0-9\]\{16,\}'/);
  assert.doesNotMatch(workflow, /grep -rqiE 'sb_secret\|service_role'/, 'that pattern fails every correct build');
  // And the old client-side platform configuration is not passed to a build anywhere.
  assert.doesNotMatch(workflow, /VITE_CENTRAL/);
  assert.doesNotMatch(read('.github/workflows/ci.yml'), /VITE_CENTRAL/);
});
