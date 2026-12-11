/**
 * One plan, one answer.
 *
 * `clinics.plan` is a legacy column. The database reads `clinic_subscriptions.plan` for seat caps and prices
 * (`license_state()`), and the licence row may be *bound to a platform authority* — where the tier is issued
 * elsewhere but still lands in this row. Screens used to pick their own source: Team and Plan & data read
 * `store.clinic.plan`, the sidebar read `store.license.plan`, and Subscription read a verdict the browser had
 * fetched itself. A clinic with a `chain` tier and a stale `growth` clinic row therefore said "Growth plan / Main
 * branch" on one screen and "Multi-clinic" on another.
 *
 * Rules for this file:
 *   - no plan id is written down here; `plans.mjs` owns the vocabulary;
 *   - precedence: the licence row → the legacy clinic row → the safe default. Since 1.60.0 there is no
 *     browser-fetched verdict to outrank the row; the platform's tier is *in* the row (`authority`), so a bound
 *     clinic still shows the issued plan without the bundle holding a second authority;
 *   - an unrecognised value is normalised by `planId()`, never by a ternary at a call site;
 *   - a tier is translated by `planForTier()`, never printed raw.
 */

import {
  DEFAULT_PLAN, isPlanId, planForTier, planId, planLabel,
} from './plans.mjs';

/** The ordered sources, the licence row first. */
export const PLAN_SOURCES = Object.freeze(['license', 'clinic', 'default']);

/**
 * True when this clinic's licence is bound to a platform authority.
 *
 * Read from the row, not from a fetch: `license_state().authority.bound` is set by the server when a verdict was
 * applied. A local plan switch in that state would be a lie the next refresh contradicts, so screens use this to
 * disable the picker — and, because it is only a *read*, an offline clinic keeps showing the truth it last had.
 */
export function isAuthorityManaged(store) {
  return Boolean(store?.license?.authority?.bound);
}

/** The billing interval the licence actually carries, defaulting to monthly. */
export function currentInterval(store) {
  return store?.license?.interval === 'yearly' ? 'yearly' : 'monthly';
}

/**
 * The plan a bound authority stands for.
 *
 * `license.plan` is normally the output of `planForTier(tier)` already — the server writes it. The tier is a
 * fallback for a row that carries one without the other, and a tier-only row is translated, never printed.
 */
function authorityTierPlan(tier) {
  if (!tier) return null;
  return isPlanId(tier) ? planId(tier) : planForTier(tier);
}

/** Which source won — useful in diagnostics and tests, never a second rule. */
export function planSource(store) {
  if (store?.license?.plan) return 'license';
  if (store?.clinic?.plan) return 'clinic';
  return 'default';
}

/** The normalised plan id every plan-bearing screen must display. */
export function currentPlan(store) {
  const source = planSource(store);
  if (source === 'license') return planId(store.license.plan);
  if (source === 'clinic') return planId(store.clinic.plan);
  return planId(DEFAULT_PLAN);
}

/** The effective plan as a human name; a bound clinic is still showing its own row's plan. */
export function currentPlanLabel(store) {
  return planLabel(currentPlan(store));
}

/** Kept as the name screens and tests already use for "the plan this clinic is on". */
export const authorityPlanLabel = currentPlanLabel;

export { authorityTierPlan };
