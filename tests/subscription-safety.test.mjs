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
test('live changes are refused at the store and export button navigates to a named partial export', () => {
  const store=read('src/lib/store.jsx'), banner=read('src/components/LicenseBanner.jsx'), page=read('src/pages/Subscription.jsx');
  assert.match(store,/Live subscription changes are temporarily disabled/);
  assert.match(store,/Live subscription renewal is temporarily disabled/);
  assert.match(store,/Live trials are temporarily disabled/);
  assert.doesNotMatch(store,/licenceRpc\('(change_plan|renew_subscription|start_trial)'/);
  assert.match(banner,/to="\/app\/patients"/); assert.match(banner,/Open patient register export/);
  assert.doesNotMatch(banner,/getElementById\('license-export'\)/);
  assert.match(page,/Catalogue price \(INR\), not payment/);
  assert.doesNotMatch(page,/Two months free/);
});
