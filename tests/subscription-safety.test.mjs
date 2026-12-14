import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { extendPeriod, licenseState, licenseHeadline } from '../src/lib/license.mjs';
import { demoPlanChange, demoRenewal, demoTrial } from '../src/lib/licensing-adapter.js';
const read = p => readFileSync(new URL(`../${p}`,import.meta.url),'utf8');
test('expiry is evaluated at the actual instant and grace reports time remaining', () => {
  const end='2026-11-04T06:00:00Z';
  const first=licenseState({status:'active',current_period_end:end},new Date('2026-11-04T12:00:00Z'));
  assert.equal(first.status,'grace'); assert.equal(first.graceDaysLeft,7);
  const later=licenseState({status:'active',current_period_end:end},new Date('2026-11-06T06:00:00Z'));
  assert.equal(later.graceDaysLeft,5); assert.match(licenseHeadline(later),/5 days grace left/);
  assert.equal(licenseState({status:'active',current_period_end:end},new Date('2026-11-11T06:00:01Z')).status,'read_only');
  assert.equal(licenseState({status:'trial',trial_ends_at:end},new Date('2026-11-04T06:00:01Z')).status,'read_only');
  assert.equal(licenseState({status:'grace',current_period_end:end},new Date('2026-11-12T06:00:00Z')).status,'read_only');
});
test('month end clamps for leap and non-leap years while preserving UTC time', () => {
  const now = new Date('2030-01-01T00:00:00Z');
  assert.equal(extendPeriod('2031-01-31T12:00:00Z',1,now),'2031-02-28T12:00:00.000Z');
  assert.equal(extendPeriod('2032-01-31T12:00:00Z',1,now),'2032-02-29T12:00:00.000Z');
  assert.equal(extendPeriod('2032-02-29T12:00:00Z',12,now),'2033-02-28T12:00:00.000Z');
});
test('demo never simulates an uncontrolled repeat trial or blank renewal', () => {
  assert.throws(() => demoTrial({current:{trial_ends_at:'2020-01-01'}}),/already been used/);
  assert.throws(() => demoTrial({current:{current_period_end:'2020-01-01'}}),/already been used/);
  assert.throws(() => demoRenewal({current:{},reference:' '}),/reference/);
  assert.throws(() => demoPlanChange({plan:'solo',usage:{branches:2}}),/Reduce usage/);
});
test('a live clinic changes its own plan through the server, never through a table write', () => {
  const store=read('src/lib/store.jsx'), banner=read('src/components/LicenseBanner.jsx'), page=read('src/pages/Subscription.jsx');
  const writes=read('src/lib/license-writes.mjs');
  // The three actions exist in both modes, and the live half is three RPCs.
  for (const fn of ['change_plan','renew_subscription','start_trial']) {
    assert.match(writes,new RegExp(`call\\(supabase, '${fn}'`),`license-writes.mjs does not call ${fn}`);
  }
  // No browser writes the licence row — the rule schema 41 enforces, restated where a
  // regression would be introduced.
  assert.doesNotMatch(writes,/\.from\('clinic_subscriptions'\)/);
  assert.doesNotMatch(store,/clinic_subscriptions[\s\S]{0,120}?\.(insert|update|upsert)\(/);
  // The gate is re-read after every licence write, not assumed: the whole point of a
  // renewal is that the next write stops being refused.
  assert.match(store,/refreshServerGate\(\);/);
  // Screens say what a renewal does and does not verify, in both modes.
  assert.match(page,/Nothing is charged here/);
  assert.match(page,/the reference is your own record of the payment/);
  assert.match(page,/record the payment with Record renewal/);
  assert.match(banner,/to="\/app\/patients"/); assert.match(banner,/Open patient register export/);
  assert.doesNotMatch(banner,/getElementById\('license-export'\)/);
  assert.match(page,/Catalogue price \(INR\), not payment/);
  assert.doesNotMatch(page,/Two months free/);
  // And the old refusal is gone, because it is no longer true.
  assert.doesNotMatch(store,/temporarily disabled/);
});
