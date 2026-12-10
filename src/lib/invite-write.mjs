/**
 * Invitations, written by the database (schema 40) — the last refusal of the rollout.
 *
 * Until 1.58.0 the browser wrote `public.invites` directly, and nothing in the app wrote it at all: two screens
 * told the owner that a seat added with an email "is claimed when they sign in". It was not true. No invitation
 * row existed, so `accept_invite()` had nothing to accept and the doctor landed in onboarding, looking at an
 * offer to create a clinic of their own.
 *
 * Now the owner sends intent — an address, a role, a name, a branch — and `invite_staff()` decides:
 *
 *   * one pending invitation per address, and a pending one **holds a plan seat**;
 *   * the token and the expiry date are the database's, never the screen's;
 *   * the branch is the one chosen or the clinic's first active one;
 *   * withdrawing marks the invitation (`revoked_at`) instead of deleting the row, so the token stops working
 *     and the fact that it was sent stays.
 *
 * The claim side (`claimInvite`) is the same shape from the other end: the invitee arrives with a token, the
 * function decides, and a refusal is carried to the next screen in words that say what to do — because the
 * person is one click from being offered a second clinic.
 */

/** Every field an invitation payload may carry. Anything else is refused by the database, not dropped here. */
export const INVITE_FIELDS = Object.freeze([
  'email', 'role', 'full_name', 'specialty', 'qualification', 'phone', 'branch_id',
]);

/**
 * Build the payload for `invite_staff()`.
 *
 * The token, `expires_at`, `invited_by` and every id except the branch are absent on purpose: they belong to
 * the database, and the function refuses a payload that tries to name them.
 */
export function invitePayload({ clinicId, fields = {} } = {}) {
  if (!clinicId) throw new Error('Open a clinic before inviting staff.');
  const body = { clinic_id: clinicId };
  for (const [key, value] of Object.entries(fields)) {
    if (!INVITE_FIELDS.includes(key)) continue;
    if (value === undefined) continue;
    body[key] = typeof value === 'string' ? value.trim() : value;
  }
  return body;
}

/** A sentence that keeps the database's dashes but never the "in words" refusal verbatim with a hyphen. */
const sentence = (flat) => flat.replace(/\s+-\s+/g, ' — ');

/** Turn the database's refusal to `invite_staff()` into the sentence the owner reads. */
export function describeInviteWriteError(error) {
  const flat = String(error?.message ?? error ?? '').trim().replace(/\s+/g, ' ');

  if (/only the clinic owner can invite staff/i.test(flat)) {
    return 'Only the clinic owner can invite staff. Nothing was sent.';
  }
  if (/a clinic has one owner/i.test(flat)) {
    return 'A clinic has one owner, and transferring ownership is not built. Invite this person as a doctor or the front desk. Nothing was sent.';
  }
  if (/an invited role is doctor or front desk/i.test(flat)) {
    return 'An invitation offers a doctor or a front-desk seat. Nothing was sent.';
  }
  if (/an invitation needs an email address|that email address is not one|that email is too long/i.test(flat)) {
    return `${sentence(flat)}. Nothing was sent.`;
  }
  if (/already holds a seat in this clinic/i.test(flat)) {
    return 'That person already holds a seat here. Change the seat on the roster instead of inviting it. Nothing was sent.';
  }
  if (/is already waiting/i.test(flat)) {
    return `${sentence(flat)}. Nothing was sent.`;
  }
  if (/plan includes \d+ (doctors|frontdesk) seat/i.test(flat)) {
    return `${sentence(flat)}. Nothing was sent.`;
  }
  if (/not an active branch of this clinic/i.test(flat)) {
    return 'That branch is no longer an active branch of this clinic. Reload the branch list. Nothing was sent.';
  }
  if (/unknown invitation field/i.test(flat)) {
    return `This build sent an invitation the server does not accept (${sentence(flat)}). Nothing was sent.`;
  }
  if (/request id is required|invitation payload is required|clinic is required/i.test(flat)) {
    return `The invitation could not be sent: ${sentence(flat)}. Nothing was sent.`;
  }
  if (/could not be created/i.test(flat)) {
    return 'The invitation could not be created — reload and try again. Nothing was sent.';
  }
  return flat ? `${sentence(flat)}. Nothing was sent.` : 'The invitation could not be sent. Nothing was sent.';
}

/** `invite_staff()` answers `{invite, branch_id}`; nothing else is trusted. */
export function readInviteResponse(data) {
  const body = Array.isArray(data) ? data[0] : data;
  const invite = body?.invite ?? null;
  if (!invite?.id) throw new Error('The server accepted the invitation but did not return it. Reload the team page.');
  return { invite, branchId: body?.branch_id ?? null };
}

/** Turn the database's refusal to `revoke_invite()` into the sentence the owner reads. */
export function describeWithdrawError(error) {
  const flat = String(error?.message ?? error ?? '').trim().replace(/\s+/g, ' ');
  if (/only the clinic owner can withdraw/i.test(flat)) {
    return 'Only the clinic owner can withdraw an invitation. Nothing was changed.';
  }
  if (/already been accepted/i.test(flat)) {
    return 'That invitation has already been accepted, so there is nothing to withdraw. Deactivate the seat on the roster instead. Nothing was changed.';
  }
  if (/not in this clinic/i.test(flat)) {
    return 'That invitation is no longer in this clinic. Reload the list. Nothing was changed.';
  }
  return flat ? `${sentence(flat)}. Nothing was changed.` : 'The invitation could not be withdrawn. Nothing was changed.';
}

export function readWithdrawResponse(data) {
  const body = Array.isArray(data) ? data[0] : data;
  const invite = body?.invite ?? null;
  if (!invite?.id) throw new Error('The server answered without the invitation. Reload the team page.');
  return invite;
}

/**
 * Turn the database's refusal to `accept_invite()` into the sentence the invitee reads.
 *
 * Each one ends with what to do, and none of them suggests creating a clinic: that is the outcome this whole
 * slice exists to prevent.
 */
export function describeAcceptError(error) {
  const flat = String(error?.message ?? error ?? '').trim().replace(/\s+/g, ' ');
  if (/no pending invitation for this email/i.test(flat)) {
    return 'There is no invitation waiting for this email address. Ask the clinic owner to send one — do not create a separate clinic.';
  }
  if (/confirm your email address before joining/i.test(flat)) {
    return 'Confirm your email address — the link in your inbox — and then open this invitation again. Do not create a separate clinic.';
  }
  if (/this account has no confirmed address|not authenticated/i.test(flat)) {
    return 'Sign in, then open the invitation link again. Do not create a separate clinic.';
  }
  if (/plan includes \d+ (doctors|frontdesk) seat/i.test(flat)) {
    return `${sentence(flat)}. Ask the clinic owner to free a seat — do not create a separate clinic.`;
  }
  return flat ? `${sentence(flat)}. Ask the clinic owner for a new invitation.` : 'That invitation could not be claimed — ask the clinic owner to send a new one.';
}

/**
 * Claim the invitation this device remembers.
 *
 * A token is a hint, not a permission: `accept_invite()` accepts `null` and finds the invitation addressed to
 * the signed-in, confirmed address. Passed as a hint it narrows the choice to the link that was actually
 * clicked, so an old link to another clinic cannot surprise the person.
 *
 * @returns {Promise<string|null>} the clinic that was joined, or null when there was nothing to claim.
 * @throws  when the claim was attempted and refused — the caller carries that reason to the next screen.
 */
export async function claimInvite(supabase, token, { isOnline = () => globalThis.navigator?.onLine !== false } = {}) {
  if (!supabase) return null;
  if (!isOnline()) {
    throw new Error('Joining a clinic needs the internet. Open this invitation again when you are back online — do not create a separate clinic.');
  }
  const { data, error } = await supabase.rpc('accept_invite', { p_token: token || null });
  if (error) throw new Error(describeAcceptError(error));
  return typeof data === 'string' ? data : (data?.clinic_id ?? null);
}
