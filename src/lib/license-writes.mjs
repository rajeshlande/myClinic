/**
 * The three licence writes a clinic performs on itself.
 *
 * `change_plan`, `renew_subscription` and `start_trial` have existed in the database
 * since schema 18/33 and are granted to `authenticated`; until now the app refused to
 * call them, so the only way to renew was to ask the platform. This module is the
 * client half of that contract and nothing more — it does not decide anything, it does
 * not touch the table, and it cannot raise a licence the server would not raise:
 *
 *   * every call is an RPC with the clinic id and nothing else invented locally;
 *   * the answer is `license_state()` — the same function `clinic_can_write()` refuses
 *     on — so the screen renders what the database now believes, not what the browser
 *     hoped it wrote;
 *   * no browser writes `clinic_subscriptions`. A direct `update` is revoked since
 *     schema 41 and the guard trigger would refuse it anyway; there is deliberately no
 *     `from('clinic_subscriptions')` in this file for that to fail on.
 *
 * A refusal arrives as a Postgres message. `licenseFailure()` turns the ones a person
 * can act on into a sentence and leaves the rest as the server's own words — a
 * truncated "42501" tells an owner nothing and a made-up one tells them something
 * untrue, which is worse.
 */

/** The server's wording, in words that name what to do next. */
const REFUSALS = [
  [/license:managed/, 'This clinic’s plan is managed by the platform — change it there. Nothing was changed here.'],
  [/only a clinic owner can change the subscription/, 'Only the clinic owner can change the subscription.'],
  [/a collection reference is required|reference .{0,40}four characters/i,
    'Enter the payment reference — a UPI UTR, receipt number or bank reference, at least four characters.'],
  [/months must be between (\d+) and (\d+)/, () => 'A renewal is between 1 and 12 months.'],
  [/no subscription for this clinic/, 'This clinic has no subscription row yet. Ask for a licence check, then try again.'],
  [/a trial has already been used/, 'This clinic has already used its 14-day trial. Record a renewal instead.'],
  [/this clinic has (\d+) doctors; the (\w+) plan allows (\d+)/,
    (m) => `This clinic has ${m[1]} doctors and the ${m[2]} plan allows ${m[3]}. Deactivate a seat first — nothing was changed.`],
  [/this clinic has (\d+) front-desk seats; the (\w+) plan allows (\d+)/,
    (m) => `This clinic has ${m[1]} front-desk seats and the ${m[2]} plan allows ${m[3]}. Deactivate a seat first — nothing was changed.`],
  [/unknown plan|interval must be monthly or yearly/, 'That plan or billing period is not one the server recognises.'],
];

/**
 * A refused licence write, as a sentence.
 *
 * Anything not in the table above keeps the server's own message: a PostgREST failure
 * (`JWT expired`, `Failed to fetch`, `permission denied for function`) is more useful
 * as itself than as "something went wrong".
 */
export function licenseFailure(error) {
  const raw = String(error?.message ?? error ?? '').replace(/\s+/g, ' ').trim();
  const message = raw.split('—')[0].trim();
  for (const [pattern, sentence] of REFUSALS) {
    const match = pattern.exec(message);
    if (match) return typeof sentence === 'function' ? sentence(match) : sentence;
  }
  return message || 'Could not reach the server. Nothing was changed.';
}

/** Shared shape: one RPC, no table write, the new licence state back or a refusal thrown. */
async function call(supabase, fn, args) {
  if (!supabase) throw new Error('Changing the subscription needs a connection to the server.');
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw new Error(licenseFailure(error));
  if (!data) throw new Error('The server did not return the subscription. Reload before trying again.');
  return data;
}

const clinicOf = (clinicId) => {
  if (!clinicId) throw new Error('Open a clinic first.');
  return clinicId;
};

/**
 * Move the plan and the billing interval. The term is untouched — `change_plan` says so
 * itself — so a plan bought today is paid for by a renewal, not by this call.
 */
export async function changePlanLive(supabase, clinicId, { plan, interval = 'monthly', billing = {} } = {}) {
  return call(supabase, 'change_plan', {
    p_clinic: clinicOf(clinicId),
    p_plan: plan,
    p_interval: interval === 'yearly' ? 'yearly' : 'monthly',
    // Only the six keys the server reads, and never `status`: a browser cannot buy its
    // way out of read-only by naming a status.
    p_billing: {
      name: String(billing.name ?? '').trim(),
      email: String(billing.email ?? '').trim(),
      phone: String(billing.phone ?? '').trim(),
      gstin: String(billing.gstin ?? '').trim(),
      collection_ref: String(billing.collection_ref ?? '').trim(),
      notes: String(billing.notes ?? '').trim(),
    },
  });
}

/**
 * Record a payment the clinic has taken and extend the term from the later of today and
 * the current end. The reference is required by the server and is the clinic's own
 * claim: nothing here verifies a payment, and the screen says so.
 */
export async function renewLive(supabase, clinicId, { reference = '', months = null } = {}) {
  return call(supabase, 'renew_subscription', {
    p_clinic: clinicOf(clinicId),
    p_reference: String(reference).trim().slice(0, 120),
    // `null` lets the server apply the plan's own term — twelve months on a yearly
    // plan. A number is still capped at twelve by the function itself.
    p_months: months === null || months === undefined ? null : Number(months),
  });
}

/** Start the one 14-day trial a clinic gets. A second one is refused by the server. */
export async function startTrialLive(supabase, clinicId) {
  return call(supabase, 'start_trial', { p_clinic: clinicOf(clinicId) });
}
