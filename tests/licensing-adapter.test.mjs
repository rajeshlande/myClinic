import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

import { DEFAULT_PLAN, FALLBACK_PLAN } from '../src/lib/plans.mjs';
import { TRIAL_DAYS, canWrite, licenseState } from '../src/lib/license.mjs';
import {
  WRITE_BLOCKED_MESSAGE, assertCanWrite,
  demoPlanChange, demoRenewal, demoTrial, resolveLicense, seatUsageCounts, writeGate,
} from '../src/lib/licensing-adapter.js';

/**
 * The licence the app acts on.
 *
 * `license.mjs` already decides what a subscription means and is tested on its own. What these tests cover is the
 * composition that used to sit inside `store.jsx`: which row is believed, which writes are refused, and the exact
 * row a demo click writes. All of it is injected and clocked, so none of it needs a browser.
 *
 * The "whose answer wins" section used to pit the clinic's row against a verdict the browser had fetched. That
 * second answer no longer exists — 1.60.0 deleted it, along with the pepper that verified it — so what is left to
 * prove is the opposite: the row is the answer, a caller cannot smuggle in a better one, and silence costs nothing.
 */

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const NOW = new Date('2026-11-02T09:00:00.000Z');
const inDays = (n) => new Date(NOW.getTime() + n * 86400000).toISOString();
const activeRow = (over = {}) => ({
  plan: 'growth', status: 'active', interval: 'monthly',
  current_period_start: inDays(-10), current_period_end: inDays(20), ...over,
});

/* ------------------------------------------------------- whose answer wins */

test('the licence is the clinic row, and nothing else can be passed in', () => {
  const license = resolveLicense({ subscription: activeRow(), now: NOW });
  assert.equal(license.status, 'active');
  assert.equal(license.plan, 'growth');
  // and no row at all is "expired", not "no licence object"
  assert.equal(resolveLicense({ now: NOW }).status, 'expired');
});

test('a second subscription cannot outrank the row — the signature has nowhere to put one', () => {
  // This is the shape the deleted path used: `central: { enabled, subscription }`. It must have no effect, because a
  // licence a caller can hand in from outside is a licence a caller can award itself.
  const license = resolveLicense({
    subscription: activeRow({ plan: 'solo' }),
    central: { enabled: true, subscription: activeRow({ plan: 'chain', interval: 'yearly', status: 'active' }) },
    now: NOW,
  });
  assert.equal(license.plan, 'solo', 'the row wins; the extra argument is ignored');
  assert.equal(license.interval, 'monthly');
  assert.equal(canWrite(license), true);
});

test('no subscription is expired, not read-only-forever', () => {
  const empty = resolveLicense({ subscription: null, now: NOW });
  assert.equal(empty.status, 'expired');
  // Silence used to mean a *read-only paid plan* the browser had invented. It now means what the row says: nothing
  // has been bought, and the card shows the catalogue's default plan rather than a plan nobody paid for.
  assert.equal(empty.plan, DEFAULT_PLAN);
  assert.equal(FALLBACK_PLAN, 'solo', 'the smallest plan is still the fallback vocabulary');
});

test('the adapter carries no second authority and no placeholder for silence', () => {
  const body = source('src/lib/licensing-adapter.js');
  assert.doesNotMatch(body, /central-sync/, 'the client-side platform module is gone');
  assert.doesNotMatch(body, /CENTRAL_UNAVAILABLE_SUBSCRIPTION|assertPlanIsLocal|CENTRAL_MANAGED_MESSAGE/);
  // Silence used to mean read-only; it now means "this row is what you have", and the row decides.
  assert.match(body, /export function resolveLicense\(\{ subscription = null, now = new Date\(\) \} = \{\}\) \{\n  return licenseState\(subscription, now\);/);
});

/* --------------------------------------------------------------- seat usage */

test('seat counts split doctors from front desk and count real active branches', () => {
  const staff = [
    { role: 'owner' }, { role: 'doctor' }, { role: 'doctor', active: false },
    { role: 'frontdesk' }, { role: 'frontdesk', active: false }, { role: 'frontdesk', active: true },
  ];
  // two active front desk rows: one says active, one says nothing — only `false` hides a seat
  assert.deepEqual(seatUsageCounts(staff), { doctors: 2, frontdesk: 2, branches: 1 });
  assert.deepEqual(seatUsageCounts([]), { doctors: 0, frontdesk: 0, branches: 1 });
  assert.deepEqual(seatUsageCounts(undefined), { doctors: 0, frontdesk: 0, branches: 1 });
  const rows = [{ id: 'main' }, { id: 'west', active: true }, { id: 'old', active: false }];
  assert.equal(seatUsageCounts(staff, rows).branches, 2);
  assert.equal(seatUsageCounts(staff, null).branches, 1, 'a pre-schema-20 snapshot still has one branch');
  // `active: false` is the only thing that hides a seat; a missing flag is active
  assert.equal(seatUsageCounts([{ role: 'doctor' }, { role: 'doctor', active: null }]).doctors, 2);
});

/* -------------------------------------------------------------- write gate */

test('a live clinic writes while the licence says it may', () => {
  for (const status of ['trial', 'active', 'grace']) {
    const license = licenseState({ plan: 'growth', status, current_period_end: inDays(5), trial_ends_at: inDays(5) }, NOW);
    assert.deepEqual(writeGate({ mode: 'live', license }), { writable: true, readOnly: false }, status);
  }
  for (const status of ['read_only', 'expired', 'cancelled']) {
    const license = licenseState({ plan: 'growth', status, current_period_end: inDays(-40) }, NOW);
    assert.deepEqual(writeGate({ mode: 'live', license }), { writable: false, readOnly: true }, status);
  }
});

test('a demo workspace shows itself writable and still refuses on a lapsed trial', () => {
  const fresh = licenseState({ plan: 'growth', status: 'trial', trial_ends_at: inDays(9) }, NOW);
  assert.deepEqual(writeGate({ mode: 'demo', license: fresh }), { writable: true, readOnly: false });

  const lapsed = licenseState({ plan: 'growth', status: 'trial', trial_ends_at: inDays(-1) }, NOW);
  const gate = writeGate({ mode: 'demo', license: lapsed });
  // this divergence is old and deliberate: there is no server to refuse a demo, so
  // the screens stay live, but a write is still blocked
  assert.equal(gate.writable, true);
  assert.equal(gate.readOnly, true);
});

test('the refusal throws one sentence, and only when read-only', () => {
  assert.doesNotThrow(() => assertCanWrite({ readOnly: false }));
  assert.throws(() => assertCanWrite({ readOnly: true }), (e) => e.message === WRITE_BLOCKED_MESSAGE);
  // the message promises what the app actually does: reads and exports still work
  assert.match(WRITE_BLOCKED_MESSAGE, /readable and exportable/);
});

/* ------------------------------------------------------- the plan the row says */

test('nothing in the browser can refuse or grant a plan on the platform\'s behalf', () => {
  // `assertPlanIsLocal(true)` used to throw "managed centrally". Both the function and the sentence are gone: a live
  // clinic refuses a local plan change because payment is not server-confirmed yet, and a bound clinic shows its
  // issued plan read-only. Neither decision is made from a platform verdict fetched by the browser.
  const adapter = read('../src/lib/licensing-adapter.js');
  assert.doesNotMatch(adapter, /assertPlanIsLocal|managed centrally/i);
  const store = read('../src/lib/store.jsx');
  assert.doesNotMatch(store, /central/i, 'store.jsx holds no platform state at all — not even a comment about one');
});

/* ------------------------------------------------------------ demo arithmetic */

test('demo plan changes preserve term and status and reject over-capacity', () => {
  const current = {status:'trial',current_period_start:inDays(-10),current_period_end:inDays(100),collection_ref:'pay-1'};
  const row = demoPlanChange({current,plan:'growth',interval:'yearly',billing:{name:'Example',email:'fake@example.test'},usage:{doctors:2,frontdesk:1,branches:1}});
  assert.equal(row.status,'trial'); assert.equal(row.current_period_end,current.current_period_end);
  assert.equal(row.current_period_start,current.current_period_start); assert.equal(row.interval,'yearly');
  assert.equal(row.billing_name,'Example'); assert.equal(row.billing_email,'fake@example.test');
  assert.throws(() => demoPlanChange({current,plan:'solo',usage:{doctors:2}}),/Reduce usage/);
  assert.throws(() => demoPlanChange({current,plan:'growth',usage:{branches:2}}),/Reduce usage/);
  assert.throws(() => demoPlanChange({current,plan:'invalid'}),/valid plan/);
});

test('a demo renewal uses its interval and requires a new reference', () => {
  const current = {plan:'growth',interval:'yearly',current_period_end:inDays(30),collection_ref:'old-ref'};
  assert.throws(() => demoRenewal({current,reference:'',now:NOW}),/reference/);
  assert.throws(() => demoRenewal({current,reference:'old-ref',now:NOW}),/new reference/);
  const row = demoRenewal({current,reference:'new-reference',now:NOW});
  assert.equal(row.collection_ref,'new-reference');
  const months = (new Date(row.current_period_end) - new Date(NOW)) / (30.44 * 86400000);
  assert.ok(months > 11 && months < 14);
});

test('a demo trial is the default plan, fourteen days out, and keeps the row', () => {
  const trial = demoTrial({ current: { id: 'sub-1', collection_ref: 'old' }, now: NOW });
  assert.equal(trial.plan, DEFAULT_PLAN);
  assert.equal(trial.status, 'trial');
  assert.equal(trial.id, 'sub-1');
  assert.equal(trial.collection_ref, 'old');
  const days = (new Date(trial.trial_ends_at) - NOW) / 86400000;
  assert.equal(days, TRIAL_DAYS);
  // and the licence reads it back as a trial that can write
  assert.equal(canWrite(licenseState(trial, NOW)), true);
});

/* ------------------------------------------------------------------ ratchet */

test('the provider delegates the licence instead of composing it', () => {
  const store = read('../src/lib/store.jsx');
  for (const moved of ['licenseState(', 'canWrite(', 'billingPeriod(', 'extendPeriod(']) {
    assert.ok(!store.includes(moved), `store.jsx still calls ${moved}`);
  }
  // counting seats moved; turning a count into seat meters did not (that is the pure
  // function, and the provider is the right place to call it once)
  // the counting literals moved; the store still exposes `doctors`/`frontDesk` lists
  // for the UI, which is a different job
  assert.doesNotMatch(store, /branches: 1/, 'store.jsx still builds the seat counts inline');
  assert.doesNotMatch(store, /frontdesk: \(state\.staff/, 'store.jsx still counts front desk seats inline');
  assert.match(store, /seatUsage\(license, licenseUsage\)/);
  assert.match(store, /resolveLicense\(\{/);
  assert.match(store, /seatUsageCounts\(state\.staff, state\.branches\)/);
  assert.match(store, /writeGate\(\{ mode, license \}\)/);
  // Since 1.66.0 a live clinic performs all three plan actions for real — through the
  // server's own functions, never a table write. The provider stays a delegator: it names
  // the three calls and hands the answer to `applyLicense`, which is the same row the
  // write gate reads.
  // 1.91.1: the client is a chunk, so each call awaits it — the point of the assertion is unchanged
  // (the provider delegates, it does not compose a table write), and the awaited form is now the shape.
  for (const call of ['changePlanLive(await db()', 'renewLive(await db()', 'startTrialLive(await db()']) {
    assert.ok(store.includes(call), `store.jsx does not call ${call}`);
  }
  // A licence is never written from the browser: no insert/update/upsert on the table,
  // and no client-side authoring of a status or a period end.
  assert.doesNotMatch(store, /clinic_subscriptions[\s\S]{0,120}?\.(insert|update|upsert)\(/,
    'store.jsx writes clinic_subscriptions directly');
  assert.doesNotMatch(store, /status:\s*'active'/, 'store.jsx invents a licence status');
  // the adapter is a leaf in the direction that matters: no React, no store, no client
  const adapter = read('../src/lib/licensing-adapter.js');
  const code = adapter.replace(/\/\*[\s\S]*?\*\//g, '');   // the doc comment may name store.jsx
  assert.doesNotMatch(code, /from 'react'/);
  assert.doesNotMatch(code, /store\.jsx/);
  assert.doesNotMatch(code, /supabase/i);
  const lines = store.replace(/\n$/, '').split('\n').length;
  assert.ok(lines < 1300, `store.jsx is ${lines} lines — the split has been undone`);
});

/* ------------------------------------------------ the licence the database actually enforces */

test('the server’s answer wins over the client’s view of the licence', async () => {
  const { reconcileWriteGate, licenceDisagreement } = await import('../src/lib/licensing-adapter.js');
  const open = { writable: true, readOnly: false };

  // The failure this exists for: Central says the plan is live, the database refuses every write.
  assert.deepEqual(reconcileWriteGate({ gate: open, serverCanWrite: false }),
    { writable: false, readOnly: true, because: 'server' });
  assert.deepEqual(reconcileWriteGate({ gate: open, serverCanWrite: true }),
    { writable: true, readOnly: false, because: 'server-agrees' });
  // Unread is not refused: a probe that failed is not a licence that lapsed.
  assert.equal(reconcileWriteGate({ gate: open, serverCanWrite: null }).writable, true);
  assert.equal(reconcileWriteGate({ gate: open }).because, 'client');
  // The client may still be stricter than the server, never looser.
  assert.equal(reconcileWriteGate({ gate: { writable: false, readOnly: true }, serverCanWrite: true }).writable, false);

  // The banner line appears only for the disagreement.
  const notice = licenceDisagreement({ licenseStatus: 'active', serverCanWrite: false, daysLeft: 2 });
  assert.equal(notice.title, 'Read-only: this database has not been told about your plan');
  // It must not tell a clinic with time left on its plan to renew — that is the wrong fix, and the
  // reason this wording exists at all.
  assert.match(notice.body, /2 days left/);
  assert.match(notice.body, /two copies of the licence have drifted apart/);
  assert.doesNotMatch(notice.body, /^Renew\b/);
  assert.equal(licenceDisagreement({ licenseStatus: 'active', serverCanWrite: false }).title, notice.title);
  assert.equal(licenceDisagreement({ licenseStatus: 'read_only', serverCanWrite: false }), null);
  assert.equal(licenceDisagreement({ licenseStatus: 'active', serverCanWrite: true }), null);
  assert.equal(licenceDisagreement({ licenseStatus: 'trial', serverCanWrite: null }), null);
});

test('the store reads the licence the server enforces, and refuses early on it', () => {
  const store = source('src/lib/store.jsx');
  // A read, not a probe: `license_state()` inserts a trial row when none exists, so calling it to
  // ask a question answers it by changing the answer. Reading the row is enough. (The boot path
  // still calls `license_state()` once, to give a legacy clinic its dates — that is the one call
  // that is allowed to create a row.)
  const probe = store.slice(store.indexOf('const [serverCanWrite'), store.indexOf('const [serverCanWrite') + 1400);
  assert.doesNotMatch(probe, /rpc\(/);
  assert.match(store, /from\('clinic_subscriptions'\)[\s\S]{0,120}select\('status, current_period_end, trial_ends_at'\)/);
  assert.match(store, /canWriteFromRow\(data \?\? null\)/);
  assert.match(store, /reconcileWriteGate\(\{ gate: clientGate, serverCanWrite \}\)/);
  // savePatient refuses before the round trip, in the RPC's own words, when the answer is known. Since
  // 1.49.0 that function lives in `confirmed-writes.mjs`, fed by `getServerCanWrite`; the provider still
  // owns the verdict, and still passes it in.
  const writes = source('src/lib/confirmed-writes.mjs');
  const body = writes.slice(writes.indexOf('async function savePatient'), writes.indexOf('async function issueToken'));
  assert.match(store, /getServerCanWrite: \(\) => serverCanWriteRef\.current/);
  assert.match(body, /if \(readOnly\(\)\)/, 'the verdict is read at call time, not captured at render');
  assert.match(body, /licence is read-only/);
  // A demo workspace has no server licence and must not be blocked by an unread probe.
  assert.match(body, /if \(mode !== 'live'\)/);

  const banner = source('src/components/LicenseBanner.jsx');
  assert.match(banner, /store\.licenceNotice/);
});

test('the row decides, and a missing row means "not our business"', async () => {
  const { canWriteFromRow } = await import('../src/lib/licensing-adapter.js');
  const soon = new Date(Date.now() + 2 * 86400000).toISOString();
  const past = new Date(Date.now() - 30 * 86400000).toISOString();
  // Their exact case: a trial with 14 days left can write.
  assert.equal(canWriteFromRow({ status: 'trial', trial_ends_at: soon }), true);
  assert.equal(canWriteFromRow({ status: 'active', current_period_end: soon }), true);
  assert.equal(canWriteFromRow({ status: 'active', current_period_end: past }), false);
  assert.equal(canWriteFromRow({ status: 'trial', trial_ends_at: past }), false);
  assert.equal(canWriteFromRow({ status: 'read_only' }), false);
  // No row: a clinic older than licensing, which `clinic_can_write()` also permits.
  assert.equal(canWriteFromRow(null), true);
});
