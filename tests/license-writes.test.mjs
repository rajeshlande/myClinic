import test from 'node:test';
import assert from 'node:assert/strict';
import {
  changePlanLive, licenseFailure, renewLive, startTrialLive,
} from '../src/lib/license-writes.mjs';

/**
 * The client half of the licensing contract.
 *
 * These tests exist because 1.66.0 is the first release that lets a clinic change its own
 * licence from the app for real. Everything that could go wrong with that is a *sending*
 * question — the wrong clinic, a status a browser invented, a reference nothing checks,
 * a second number of months — so the fake client below records exactly what was sent and
 * the answers are asserted word for word.
 */

const CLINIC = 'c1a2b3c4-0000-4000-8000-000000000001';

/** A Supabase stand-in that records the call and answers with a fixed result. */
function client({ data = { plan: 'growth', status: 'active' }, error = null } = {}) {
  const calls = [];
  return {
    calls,
    rpc: async (fn, args) => { calls.push({ fn, args }); return { data, error }; },
    // Present so that a table write would *succeed* rather than crash: the point of the
    // test below is that it is never reached, not that it is impossible.
    from: () => { throw new Error('the licence row must never be written from the browser'); },
  };
}

/* ------------------------------------------------------------------ the calls */

test('a plan change is change_plan, with the clinic and nothing invented', async () => {
  const db = client();
  await changePlanLive(db, CLINIC, {
    plan: 'chain',
    interval: 'yearly',
    billing: { name: '  Sunrise OPD  ', email: 'a@b.in', phone: '', gstin: '', collection_ref: 'UPI-1', notes: 'x' },
  });
  assert.equal(db.calls.length, 1);
  const [{ fn, args }] = db.calls;
  assert.equal(fn, 'change_plan');
  assert.equal(args.p_clinic, CLINIC);
  assert.equal(args.p_plan, 'chain');
  assert.equal(args.p_interval, 'yearly');
  // trimmed, and only the six keys the server reads — no `status`, no dates, no plan rank
  assert.deepEqual(args.p_billing, {
    name: 'Sunrise OPD', email: 'a@b.in', phone: '', gstin: '', collection_ref: 'UPI-1', notes: 'x',
  });
});

test('an interval the server does not know is sent as monthly, never passed through', async () => {
  const db = client();
  await changePlanLive(db, CLINIC, { plan: 'solo', interval: 'weekly' });
  assert.equal(db.calls[0].args.p_interval, 'monthly');
});

test('a renewal sends the reference trimmed and the term as a number or null', async () => {
  const db = client();
  await renewLive(db, CLINIC, { reference: '  UPI 4213…  ' });
  assert.equal(db.calls[0].fn, 'renew_subscription');
  assert.equal(db.calls[0].args.p_reference, 'UPI 4213…');
  // null rather than 1: the server applies the plan's own term, which is twelve months
  // on a yearly plan. A browser that guessed "1" is how a yearly clinic was once renewed
  // for a month.
  assert.equal(db.calls[0].args.p_months, null);

  const withMonths = client();
  await renewLive(withMonths, CLINIC, { reference: 'INV-8891', months: '3' });
  assert.equal(withMonths.calls[0].args.p_months, 3);
});

test('the reference is capped at the column it lands in, not left to fail later', async () => {
  const db = client();
  await renewLive(db, CLINIC, { reference: 'x'.repeat(400) });
  assert.equal(db.calls[0].args.p_reference.length, 120);
});

test('a trial is start_trial, and a second one is the server’s refusal to make', async () => {
  const db = client({ error: { message: 'a trial has already been used for this clinic' } });
  await assert.rejects(() => startTrialLive(db, CLINIC), /already used its 14-day trial.*Record a renewal/);
  assert.equal(db.calls[0].fn, 'start_trial');
  assert.deepEqual(db.calls[0].args, { p_clinic: CLINIC });
});

test('no clinic means no call at all', async () => {
  const db = client();
  await assert.rejects(() => renewLive(db, null, { reference: 'UPI-1' }), /Open a clinic first/);
  await assert.rejects(() => changePlanLive(db, undefined, { plan: 'solo' }), /Open a clinic first/);
  await assert.rejects(() => startTrialLive(db, ''), /Open a clinic first/);
  assert.equal(db.calls.length, 0);
});

test('without a connection the refusal is stated rather than attempted', async () => {
  await assert.rejects(() => renewLive(null, CLINIC, { reference: 'UPI-1' }), /needs a connection/);
});

test('an empty answer is not treated as a licence', async () => {
  const db = client({ data: null });
  await assert.rejects(() => renewLive(db, CLINIC, { reference: 'UPI-1' }), /did not return the subscription/);
});

test('the answer is the server’s own licence state, unchanged', async () => {
  const state = { plan: 'chain', status: 'active', can_write: true, current_period_end: '2027-01-01T00:00:00Z' };
  const db = client({ data: state });
  const row = await renewLive(db, CLINIC, { reference: 'UPI-9' });
  // Handed straight to applyLicense: the screen shows what the database now believes,
  // not a local guess that could disagree with the write gate.
  assert.equal(row, state);
});

/* --------------------------------------------------------------- the refusals */

test('the refusals an owner can act on are said in words, not error codes', () => {
  assert.match(licenseFailure({ message: 'license:managed' }), /managed by the platform.*Nothing was changed here/);
  assert.match(licenseFailure({ message: 'only a clinic owner can change the subscription' }), /Only the clinic owner/);
  assert.match(licenseFailure({ message: 'a collection reference is required (UPI UTR, receipt number or bank reference)' }),
    /UPI UTR, receipt number or bank reference/);
  assert.match(licenseFailure({ message: 'months must be between 1 and 12' }), /between 1 and 12 months/);
  assert.match(licenseFailure({ message: 'no subscription for this clinic' }), /no subscription row/);
  assert.match(licenseFailure({ message: 'a trial has already been used for this clinic' }), /already used its 14-day trial/);
  assert.match(licenseFailure({ message: 'unknown plan enterprise' }), /not one the server recognises/);
});

test('a seat limit names the count, the plan and what to do — and claims nothing was saved', () => {
  const doctors = licenseFailure({ message: 'this clinic has 4 doctors; the growth plan allows 3' });
  assert.match(doctors, /4 doctors/);
  assert.match(doctors, /growth plan allows 3/);
  assert.match(doctors, /Deactivate a seat first — nothing was changed/);
  const desk = licenseFailure({ message: 'this clinic has 3 front-desk seats; the solo plan allows 1' });
  assert.match(desk, /3 front-desk seats/);
  assert.match(desk, /Deactivate a seat first/);
});

test('a message it does not know is kept as itself, and never replaced by "something went wrong"', () => {
  // A PostgREST failure is more useful as itself. Inventing a friendlier sentence for
  // `JWT expired` would send an owner looking for a payment problem.
  assert.equal(licenseFailure({ message: 'JWT expired' }), 'JWT expired');
  assert.equal(licenseFailure({ message: 'permission denied for function change_plan' }), 'permission denied for function change_plan');
  assert.match(licenseFailure(new Error('Failed to fetch')), /Failed to fetch/);
  assert.match(licenseFailure(null), /Could not reach the server/);
  assert.match(licenseFailure({ message: '   ' }), /Could not reach the server/);
});

test('an error is thrown as a sentence, never as the raw Postgres object', async () => {
  const db = client({ error: { message: 'license:managed', code: '42501', details: 'x' } });
  await assert.rejects(() => changePlanLive(db, CLINIC, { plan: 'solo' }), (error) => {
    assert.ok(error instanceof Error);
    assert.match(error.message, /managed by the platform/);
    assert.doesNotMatch(error.message, /42501|license:managed/);
    return true;
  });
});
