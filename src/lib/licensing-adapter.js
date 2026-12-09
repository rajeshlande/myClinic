/**
 * The licence the app acts on, and the three things it lets a clinic do.
 *
 * `license.mjs` decides what a subscription *means* — `licenseState`, `canWrite`,
 * `seatUsage`, `billingPeriod`, `extendPeriod` are pure and tested. What stayed in
 * `store.jsx` was the composition around it: that Central's answer outranks the
 * clinic's own row, that a demo workspace is exempt from the "Central owns the
 * plan" rule, and the exact shape of the subscription a demo click writes. Those
 * are rules, not rendering, so they live here — injected, with the clock as an
 * argument, and no React or Supabase in sight.
 */

import { TRIAL_DAYS, billingPeriod, canWrite, extendPeriod, licenseState } from './license.mjs';
import { DEFAULT_PLAN, FALLBACK_PLAN, isPlanId, planLimits, planLabel } from './plans.mjs';
import { CENTRAL_MANAGED_MESSAGE } from './central-sync.mjs';

// The refusal every plan action uses, from the one place that words it.
export { CENTRAL_MANAGED_MESSAGE };

/** What Central's silence means: a paid plan nobody has confirmed is not a free one. */
export const CENTRAL_UNAVAILABLE_SUBSCRIPTION = Object.freeze({
  status: 'read_only', plan: FALLBACK_PLAN, interval: 'yearly',
});

/** The one sentence a blocked write shows. Kept here so both paths say the same thing. */
export const WRITE_BLOCKED_MESSAGE = 'The subscription is read-only, so this change was not saved. '
  + 'Everything stays readable and exportable — renew the plan to resume writing.';

/**
 * Which subscription the app believes.
 *
 * With Central configured the answer must come from Central: the clinic's own row
 * is writable by the clinic, so a plan read from it would be a plan the customer
 * could award themselves. Central answering nothing is read-only, not "no plan".
 */
export function resolveLicense({ subscription = null, central = { enabled: false, subscription: null }, now = new Date() } = {}) {
  if (!central.enabled) return licenseState(subscription, now);
  return licenseState(central.subscription ?? { ...CENTRAL_UNAVAILABLE_SUBSCRIPTION }, now);
}

/**
 * How many seats are in use. Before schema 20 there was one implicit branch;
 * now `branches` counts the active child rows, with that same one as the floor
 * for a cached snapshot that predates the table.
 */
export function seatUsageCounts(staff = [], branches = []) {
  const rows = staff ?? [];
  const activeBranches = (Array.isArray(branches) ? branches : [])
    .filter((b) => b?.active !== false).length;
  return {
    doctors: rows.filter((s) => s.active !== false && s.role !== 'frontdesk').length,
    frontdesk: rows.filter((s) => s.active !== false && s.role === 'frontdesk').length,
    branches: Math.max(1, activeBranches),
  };
}

/**
 * Whether the app writes, told as two facts because there have always been two.
 *
 * `writable` is what a screen shows; `readOnly` is what the write path enforces.
 * They differ in exactly one case, and it is deliberate: a **demo** workspace shows
 * itself as writable — there is no server to refuse it — while its own expired
 * sandbox trial still stops the write. Collapsing them would either grey out every
 * demo button or let a lapsed demo keep writing.
 */
export function writeGate({ mode, license }) {
  const permitted = canWrite(license);
  return { writable: mode === 'demo' ? true : permitted, readOnly: !permitted };
}

/** The write path's refusal. Throws, because a write that was not saved must not look saved. */
export function assertCanWrite({ readOnly }) {
  if (!readOnly) return;
  throw new Error(WRITE_BLOCKED_MESSAGE);
}

/** Central owns the plan while it is configured; a local click would be a lie it contradicts. */
export function assertPlanIsLocal(centralEnabled) {
  if (centralEnabled) throw new Error(CENTRAL_MANAGED_MESSAGE);
}

/** The demo preserves the recorded term and status; it does not calculate a payment or proration. */
export function demoPlanChange({ current = {}, plan, interval = 'monthly', billing = {}, usage = {} }) {
  if (!isPlanId(plan)) throw new Error('Choose a valid plan.');
  if (!['monthly', 'yearly'].includes(interval)) throw new Error('Choose a valid billing interval.');
  const limits = planLimits(plan);
  for (const kind of ['doctors', 'frontdesk', 'branches']) {
    if (limits[kind] !== null && Number(usage[kind] ?? 0) > limits[kind]) {
      throw new Error(`${planLabel(plan)} allows ${limits[kind]} ${kind}; current usage is ${usage[kind]}. Reduce usage before switching.`);
    }
  }
  const billingFields = {};
  for (const [key, column] of [['name','billing_name'], ['email','billing_email'], ['phone','billing_phone'], ['gstin','billing_gstin']]) {
    if (Object.hasOwn(billing, key)) billingFields[column] = String(billing[key] ?? '').trim();
  }
  return { ...current, plan, interval, ...billingFields };
}

/**
 * The subscription a demo payment writes.
 *
 * A payment buys the subscription's **own** period — twelve months on a yearly plan
 * — unless the caller states a term. The demo used to hard-code 30 days, so a
 * yearly clinic renewed for a month and looked broken.
 */
export function demoRenewal({ current = {}, months = null, reference = '', now = new Date() }) {
  const cleanReference = String(reference ?? '').trim();
  if (cleanReference.length < 4) throw new Error('Enter a collection reference of at least 4 characters.');
  if (cleanReference === String(current.collection_ref ?? '').trim()) throw new Error('Use a new reference for each demo renewal.');
  const wanted = Number.isFinite(Number(months)) && Number(months) > 0 ? Number(months) : billingPeriod(current).months;
  return {
    ...current,
    status: 'active',
    current_period_start: current.current_period_start ?? now.toISOString(),
    current_period_end: extendPeriod(current.current_period_end, wanted, now),
    collection_ref: cleanReference,
  };
}

/** The subscription a demo "start trial" writes: the default plan, on trial, 14 days out. */
export function demoTrial({ current = {}, plan = undefined, now = new Date() }) {
  if (current.trial_ends_at || current.trial_started_at || current.current_period_end || ['active', 'grace', 'read_only'].includes(current.status)) throw new Error('A trial has already been used for this demo clinic.');
  return {
    ...current,
    plan: plan ?? DEFAULT_PLAN,
    status: 'trial',
    trial_ends_at: new Date(now.getTime() + TRIAL_DAYS * 86400000).toISOString(),
  };
}

/**
 * Which licence the write path should obey (1.47.4).
 *
 * There are two licence views in this app and they can disagree: **Central** is the vendor's record
 * and is what the banner has always displayed, while the **clinic's own database** decides, in
 * `clinic_can_write()`, whether a write is accepted. A clinic whose database says read-only while
 * Central still shows "renews soon" gets exactly the failure that prompted this: a form that looks
 * enabled, a banner that says the subscription is fine, and a server that refuses — correctly.
 *
 * Rather than pick a winner in prose, the two are reconciled where it matters: the database's answer
 * is final for *whether writes are accepted*, Central stays the source for plan, seats and dates.
 *
 * `serverCanWrite` is `license_state().can_write`, or null when it has not been read (offline, no
 * session, or an older database). Null means "no opinion" — it never blocks a write, because a probe
 * that failed is not a licence that lapsed.
 */
export function reconcileWriteGate({ gate, serverCanWrite = null }) {
  if (serverCanWrite === false) return { writable: false, readOnly: true, because: 'server' };
  return { ...gate, because: serverCanWrite === true ? 'server-agrees' : 'client' };
}

/**
 * The banner sentence when the two views disagree, or nothing when they do not.
 *
 * Only the disagreement needs saying: the ordinary states already have their own copy
 * (`LicenseBanner`), and repeating them here would be two places to keep in step.
 */
export function licenceDisagreement({ licenseStatus, serverCanWrite = null, daysLeft = null } = {}) {
  if (serverCanWrite !== false) return null;
  if (licenseStatus === 'read_only' || licenseStatus === 'expired') return null; // already honest

  // The case this was written for: the plan is live in Central with time left on it, and the
  // clinic's own database is refusing every write because its copy of that plan has lapsed.
  // Nothing here is a payment problem, and telling the clinic to "renew" would be wrong.
  const left = Number.isFinite(daysLeft) ? `${daysLeft} day${daysLeft === 1 ? '' : 's'}` : null;
  return {
    title: 'Read-only: this database has not been told about your plan',
    body: [
      left
        ? `Your plan is live and has ${left} left, but this clinic\u2019s own database is refusing new records.`
        : 'Your plan looks live here, but this clinic\u2019s own database is refusing new records.',
      'These two copies of the licence have drifted apart — renewing a payment will not change this one.',
      'The database\u2019s copy has to be updated before anything can be saved; nothing has been lost.',
    ].join(' '),
  };
}

/**
 * Whether the *database* would accept a write, from its own subscription row.
 *
 * Read, never probed with `license_state()`: that function is `volatile`, and when a clinic has no
 * row it **inserts a fresh trial**. Calling it to ask a question therefore answers it by changing
 * the answer — a read that mints a licence. This is the same rule the README states about the
 * schema (`clinic_can_write()` is the enforcement), applied to the client: read the row the
 * policy allows staff to see, and decide with the same pure function the banner uses.
 *
 * No row is `true`, matching `coalesce(…, true)` in `clinic_can_write()` for a clinic created
 * before licensing existed.
 */
export function canWriteFromRow(row) {
  if (!row) return true;
  return canWrite(licenseState(row));
}
