import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  PLAN_SOURCES, currentInterval, currentPlan, currentPlanLabel, isAuthorityManaged, planSource,
} from '../src/lib/current-plan.mjs';
import {
  DEFAULT_PLAN, FALLBACK_PLAN, PLAN_IDS, PLAN_SEATS, SALES_PLAN,
  planForTier, planLabel, planLimits,
} from '../src/lib/plans.mjs';
import {
  BRANCHES_ENABLED, MAIN_BRANCH, MULTI_BRANCH_FALLBACK,
  branchForPlan, staffBranchLabel,
} from '../src/lib/staff-branch.mjs';

/**
 * Item 15 of docs/PLAN-v1.33.md. One clinic once read "Growth / Main branch" on Doctors & staff and
 * "Multi-clinic / tier: chain" on Subscription. These tests pin the precedence and the screens that must use it.
 *
 * 1.60.0 removed the first source in that order — a verdict the browser fetched for itself. The licence row is now
 * the only place a plan can come from, and a *bound* authority is visible in that row (`license.authority.bound`),
 * which is what the picker refuses on. Nothing here needs the network to answer.
 */

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const staleClinic = { plan: DEFAULT_PLAN };
const staleLicense = { plan: DEFAULT_PLAN };

test('the source order is licence → clinic → default', () => {
  // The browser-fetched verdict is gone from the list, not merely demoted: there is no source left that the bundle
  // can invent for itself.
  assert.deepEqual([...PLAN_SOURCES], ['license', 'clinic', 'default']);
});

test('a clinic is authority-managed from its own row, not from a fetch', () => {
  const bound = { license: { plan: SALES_PLAN, authority: { bound: true, tier: 'chain' } } };
  assert.equal(isAuthorityManaged(bound), true);
  assert.equal(isAuthorityManaged({ license: { plan: SALES_PLAN, authority: { bound: false } } }), false);
  assert.equal(isAuthorityManaged({ license: { plan: SALES_PLAN } }), false);
  assert.equal(isAuthorityManaged({}), false);
  assert.equal(isAuthorityManaged(null), false);
});

test('planSource names the winning source, never a second rule', () => {
  assert.equal(planSource({ clinic: staleClinic, license: staleLicense }), 'license');
  assert.equal(planSource({ clinic: staleClinic }), 'clinic');
  assert.equal(planSource({}), 'default');
  // A licence row with no plan of its own is not a source: it cannot outrank a real clinic row by being empty.
  assert.equal(planSource({ clinic: staleClinic, license: { plan: null } }), 'clinic');
});

test('a stale clinic row cannot override the licence row', () => {
  const store = { clinic: staleClinic, license: { plan: SALES_PLAN } };
  assert.equal(planSource(store), 'license');
  assert.equal(currentPlan(store), SALES_PLAN);
  assert.equal(currentPlanLabel(store), planLabel(SALES_PLAN));
});

test('a bound licence still displays the plan issued into its own row', () => {
  // The tier arrives at the server and lands in the row; the screen reads the row. No verdict object required.
  const store = { clinic: staleClinic, license: { plan: SALES_PLAN, authority: { bound: true, tier: 'chain' } } };
  assert.equal(currentPlan(store), SALES_PLAN);
  assert.equal(isAuthorityManaged(store), true);
});

test('the legacy clinic row is only a last-resort display fallback', () => {
  assert.equal(currentPlan({ clinic: { plan: SALES_PLAN } }), SALES_PLAN);
  assert.equal(planSource({ clinic: { plan: SALES_PLAN } }), 'clinic');
});

test('missing or unknown values land on the safe default', () => {
  assert.equal(currentPlan({}), DEFAULT_PLAN);
  assert.equal(currentPlan(null), DEFAULT_PLAN);
  assert.equal(currentPlan({ license: { plan: 'platinum' } }), DEFAULT_PLAN);
  assert.equal(currentPlan({ clinic: { plan: 'platinum' } }), DEFAULT_PLAN);
  assert.equal(currentPlan({ license: { plan: 'platinum' } }), DEFAULT_PLAN);
  assert.equal(FALLBACK_PLAN, PLAN_IDS[0], 'the fallback really is the smallest plan');
});

test('the helper owns no plan id of its own', () => {
  assert.doesNotMatch(read('../src/lib/current-plan.mjs'), /['"](solo|growth|chain)['"]/,
    'plan ids belong to plans.mjs only');
});

test('every plan-bearing screen uses the same helper', () => {
  const files = {
    Team: read('../src/pages/Team.jsx'),
    PlanDataTab: read('../src/components/settings/PlanDataTab.jsx'),
    Subscription: read('../src/pages/Subscription.jsx'),
    AppLayout: read('../src/components/AppLayout.jsx'),
  };
  for (const [name, body] of Object.entries(files)) {
    assert.match(body, /currentPlan\(store\)/, `${name} still picks its own plan source`);
    assert.doesNotMatch(body, /store\.clinic\?\.plan/, `${name} still reads the legacy clinic row`);
  }
  // Subscription no longer re-derives the plan with its own ternary.
  assert.doesNotMatch(files.Subscription, /verdict\?\.plan \?\?/);
  // The sidebar used to read license.plan directly.
  assert.doesNotMatch(files.AppLayout, /planSidebarLabel\(store\.license\?\.plan\)/);
});

test('Plan & data switches the real subscription, not the legacy clinic column', () => {
  const plan = read('../src/components/settings/PlanDataTab.jsx');
  assert.match(plan, /store\.changePlan\(/, 'the modal must call the subscription RPC');
  assert.doesNotMatch(plan, /store\.update\('clinic'/, 'clinics.plan must not be patched directly');
});

test('a tier is translated by the plan vocabulary, never printed raw', () => {
  const tier = 'enterprise';
  // The row carries the tier the platform issued; the screen still shows a plan name.
  const store = { clinic: staleClinic, license: { plan: planForTier(tier), authority: { bound: true, tier } } };
  assert.equal(planSource(store), 'license');
  assert.equal(currentPlan(store), planForTier(tier));
  assert.equal(currentPlan(store), SALES_PLAN);
});

test('the human label never prints a raw tier', () => {
  const store = { clinic: staleClinic, license: { plan: SALES_PLAN, authority: { bound: true, tier: 'chain' } } };
  assert.equal(currentPlanLabel(store), planLabel(SALES_PLAN));
  assert.notEqual(currentPlanLabel(store), 'chain');
  assert.equal(currentPlanLabel({ clinic: staleClinic }), planLabel(DEFAULT_PLAN));
});

test('Subscription shows one human plan, and translates a tier rather than printing it', () => {
  const sub = read('../src/pages/Subscription.jsx');
  assert.match(sub, /planLabel\(plan\)/);
  // A tier is shown only through the vocabulary that turns it into a plan.
  assert.match(sub, /planForTier\(authority\.tier\)/);
  assert.doesNotMatch(sub, /tier\}`/, 'a raw tier is not a plan');
  assert.doesNotMatch(sub, /`Central · \$\{plan\}`/, 'the export must not print a raw plan id');
});

test('the billing interval comes from the licence, not a hard-coded switch', () => {
  assert.equal(currentInterval({}), 'monthly');
  assert.equal(currentInterval({ license: { interval: 'monthly' } }), 'monthly');
  assert.equal(currentInterval({ license: { interval: 'yearly' } }), 'yearly');
  assert.equal(currentInterval({ license: { interval: 'weekly' } }), 'monthly');
  const sub = read('../src/pages/Subscription.jsx');
  const plan = read('../src/components/settings/PlanDataTab.jsx');
  assert.doesNotMatch(sub, /license\?\.interval === 'yearly'/);
  assert.match(plan, /interval: currentInterval\(store\)/);
});

test('Team branch entitlement and seats follow the effective plan', () => {
  const issuedStore = {
    clinic: staleClinic,
    license: { plan: SALES_PLAN, authority: { bound: true, tier: 'chain' } },
  };
  const effective = currentPlan(issuedStore);
  assert.equal(planLabel(effective), planLabel(SALES_PLAN));
  assert.equal(currentPlanLabel(issuedStore), planLabel(effective));
  assert.equal(branchForPlan(effective), BRANCHES_ENABLED);
  assert.equal(staffBranchLabel(effective, {}), MULTI_BRANCH_FALLBACK);
  assert.equal(PLAN_SEATS[effective], PLAN_SEATS[SALES_PLAN]);
  assert.equal(planLimits(effective).doctors, null);
  assert.equal(planLimits(effective).frontdesk, null);
  // A clinic licensing itself still gets the single-branch badge.
  const local = { clinic: staleClinic, license: staleLicense };
  assert.equal(branchForPlan(currentPlan(local)), MAIN_BRANCH);
});

test('Plan & data hides the local price and switch when the plan is issued elsewhere', () => {
  const plan = read('../src/components/settings/PlanDataTab.jsx');
  // 1.66.0: the switch is offered in a live clinic too — an owner on a clinic that
  // licenses itself. What still hides it is a plan issued elsewhere, which the server
  // refuses anyway (`license:managed`).
  assert.match(plan, /canChangePlan = !authorityManaged && store\.role === 'owner'/);
  assert.match(plan, /open=\{planOpen && canChangePlan\}/);
  assert.match(plan, /Issued by (the platform|Central)/);
  assert.match(plan, /written into this clinic's own subscription row/);
  assert.doesNotMatch(plan, /centralSync/, 'no screen reads a browser-fetched verdict any more');
});
