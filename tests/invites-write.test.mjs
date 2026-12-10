import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  INVITE_FIELDS, claimInvite, describeAcceptError, describeInviteWriteError, describeWithdrawError,
  invitePayload, readInviteResponse, readWithdrawResponse,
} from '../src/lib/invite-write.mjs';
import { inviteState, pendingInvites } from '../src/lib/invites.mjs';

const source = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

/* ------------------------------------------------------------------ the payload */

test('an invitation payload carries the clinic and intent, and nothing the database owns', () => {
  const payload = invitePayload({
    clinicId: 'clinic-1',
    fields: { email: ' priya@clinic.in ', role: 'frontdesk', full_name: ' Priya ', branch_id: 'branch-1' },
  });
  assert.deepEqual(payload, {
    clinic_id: 'clinic-1', email: 'priya@clinic.in', role: 'frontdesk', full_name: 'Priya', branch_id: 'branch-1',
  });
  assert.throws(() => invitePayload({ fields: {} }), /Open a clinic/);
});

test('a token, a date or an id never reaches the wire', () => {
  // The database refuses these fields rather than dropping them, so the builder must not send them at all.
  const payload = invitePayload({
    clinicId: 'c1',
    fields: { email: 'a@b.co', token: 't', expires_at: '2027-01-01', invited_by: 'u', clinic_id: 'other', id: 'x', accepted_at: 'y' },
  });
  assert.deepEqual(Object.keys(payload).sort(), ['clinic_id', 'email']);
  assert.ok(INVITE_FIELDS.includes('branch_id'));
  assert.ok(!INVITE_FIELDS.includes('token'));
});

/* ------------------------------------------------------------------- refusals */

test('every invitation refusal says what to do, and that nothing was sent', () => {
  const owner = describeInviteWriteError({ message: 'only the clinic owner can invite staff' });
  assert.match(owner, /Only the clinic owner can invite staff/);
  assert.match(owner, /Nothing was sent/);

  const second = describeInviteWriteError({ message: 'a clinic has one owner - an invitation can offer a doctor or a front-desk seat' });
  assert.match(second, /A clinic has one owner/);
  assert.match(second, /doctor or the front desk|doctor or a front-desk seat/);
  assert.match(second, /nothing was sent/i);

  const seat = describeInviteWriteError({ message: 'that email already holds a seat in this clinic - change the seat instead of inviting it' });
  assert.match(seat, /Change the seat on the roster/);
  assert.match(seat, /Nothing was sent/);

  const waiting = describeInviteWriteError({ message: 'an invitation to priya@clinic.in is already waiting - withdraw it first, or send them the one you have' });
  assert.match(waiting, /withdraw it first, or send them the one you have/);
  // The database's dashes survive as dashes; the sentence is not reflowed into a hyphen.
  assert.doesNotMatch(waiting, /waiting - /);

  const plan = describeInviteWriteError({
    message: 'the solo plan includes 1 frontdesk seat(s), and 1 are already taken by staff or invitations - withdraw an invitation, or move to a bigger plan',
  });
  assert.match(plan, /1 frontdesk seat/);
  assert.match(plan, /withdraw an invitation, or move to a bigger plan/);
  assert.match(plan, /Nothing was sent/);

  const branch = describeInviteWriteError({ message: 'that branch is not an active branch of this clinic - reload the branch list' });
  assert.match(branch, /Reload the branch list/);

  const unknown = describeInviteWriteError({ message: 'unknown invitation field(s): token - the token, the dates and the ids are the database\u2019s' });
  assert.match(unknown, /does not accept/);
  assert.match(unknown, /Nothing was sent/);

  // Nothing empty, and nothing that reads as if it worked.
  for (const message of ['', null, undefined, 'something new went wrong']) {
    const sentence = describeInviteWriteError(message ? { message } : undefined);
    assert.match(sentence, /Nothing was sent/);
    assert.ok(sentence.length > 20);
  }
});

test('withdrawing an invitation explains itself too', () => {
  const accepted = describeWithdrawError({ message: 'that invitation has already been accepted - deactivate the seat instead of withdrawing it' });
  assert.match(accepted, /Deactivate the seat on the roster/);
  assert.match(accepted, /Nothing was changed/);

  const owner = describeWithdrawError({ message: 'only the clinic owner can withdraw an invitation' });
  assert.match(owner, /Only the clinic owner/);

  const gone = describeWithdrawError({ message: 'that invitation is not in this clinic - reload the list' });
  assert.match(gone, /Reload the list/);
});

test('a claim refusal never sends the person to create a clinic of their own', () => {
  const none = describeAcceptError({ message: 'no pending invitation for this email - ask the clinic owner to send a new one' });
  assert.match(none, /Ask the clinic owner/);
  assert.match(none, /do not create a separate clinic/);

  const unconfirmed = describeAcceptError({ message: 'confirm your email address before joining a clinic' });
  assert.match(unconfirmed, /Confirm your email address/);
  assert.match(unconfirmed, /Do not create a separate clinic/);

  const plan = describeAcceptError({ message: 'the solo plan includes 1 doctors seat(s) and they are all in use - deactivate someone, or move to a bigger plan' });
  assert.match(plan, /free a seat/);

  const odd = describeAcceptError({ message: 'something new' });
  assert.match(odd, /Ask the clinic owner for a new invitation/);
});

/* ------------------------------------------------------------------- the answer */

test('the invitation the server returns is the one the screen keeps', () => {
  const row = { id: 'inv-1', email: 'priya@clinic.in', token: 'tok-1', expires_at: '2026-12-24T00:00:00Z' };
  assert.deepEqual(readInviteResponse({ invite: row, branch_id: 'b-1' }), { invite: row, branchId: 'b-1' });
  assert.deepEqual(readInviteResponse([{ invite: row, branch_id: null }]), { invite: row, branchId: null });
  assert.throws(() => readInviteResponse({ ok: true }), /did not return it/);
  assert.throws(() => readWithdrawResponse({}), /without the invitation/);
});

/* ------------------------------------------------------- the loop, as the invitee */

test('claiming passes the remembered token as a hint, and keeps the clinic the server named', async () => {
  const calls = [];
  const supabase = {
    rpc: async (fn, args) => { calls.push([fn, args]); return { data: 'clinic-9', error: null }; },
  };
  assert.equal(await claimInvite(supabase, 'tok-1'), 'clinic-9');
  assert.deepEqual(calls, [['accept_invite', { p_token: 'tok-1' }]]);

  // No token is a legitimate claim: the function finds the invitation addressed to the confirmed address.
  await claimInvite(supabase, '');
  assert.deepEqual(calls[1], ['accept_invite', { p_token: null }]);

  // No project configured is not an error — there is simply nothing to claim.
  assert.equal(await claimInvite(null, 'tok-1'), null);
});

test('a refused claim is an error with a sentence, not a silent null', async () => {
  const supabase = { rpc: async () => ({ data: null, error: { message: 'no pending invitation for this email - ask the clinic owner to send a new one' } }) };
  await assert.rejects(() => claimInvite(supabase, 'tok-1'), /Ask the clinic owner/);
});

test('joining needs the internet, and says so without inviting a second clinic', async () => {
  const supabase = { rpc: async () => { throw new Error('should not be called offline'); } };
  await assert.rejects(() => claimInvite(supabase, 'tok-1', { isOnline: () => false }), /do not create a separate clinic/i);
});

/* --------------------------------------------------------- what the screens claim */

test('a withdrawn invitation is not pending, and cannot be copied as a link', () => {
  const now = new Date('2026-12-10T00:00:00Z');
  assert.equal(inviteState({ revoked_at: '2026-12-09T00:00:00Z', expires_at: '2026-12-24T00:00:00Z' }, now), 'revoked');
  assert.equal(inviteState({ accepted_at: '2026-12-09T00:00:00Z' }, now), 'accepted');
  assert.equal(inviteState({ expires_at: '2026-12-01T00:00:00Z' }, now), 'expired');
  assert.equal(inviteState({ expires_at: '2026-12-24T00:00:00Z' }, now), 'pending');
  assert.equal(pendingInvites([
    { id: 'a', revoked_at: '2026-12-09T00:00:00Z', expires_at: '2026-12-24T00:00:00Z' },
    { id: 'b', expires_at: '2026-12-24T00:00:00Z', created_at: '2026-12-09T00:00:00Z' },
  ], now).map((row) => row.id).join(), 'b');
});

test('the claims on the screens are the claims the database makes', () => {
  const settings = source('src/pages/Settings.jsx');
  const team = source('src/pages/Team.jsx');
  const store = source('src/lib/store.jsx');
  const writes = source('src/lib/confirmed-writes.mjs');
  const sql = source('supabase/schema.sql');

  // The false sentence: a seat added with an email is not claimed at sign-in unless an invitation exists.
  for (const page of [settings, team]) assert.doesNotMatch(page, /is the last thing not built/);
  assert.doesNotMatch(settings, /adding the seat works, and it is claimed when they sign in/);
  // 1.59.1 removed the standing notice from Settings entirely — a warning about normal operation. The invitation's
  // behaviour is asserted where it is held: `invite_staff()` in the database and `store.inviteStaff()` below.
  assert.doesNotMatch(settings, /className="notice warn"/);
  assert.match(team, /holds a seat while it waits/);

  // The screen calls the function; it does not write the table, and it does not invent a token.
  assert.match(team, /await store\.inviteStaff\(\{/);
  assert.match(team, /await store\.revokeInvite\(row\.id\)/);
  assert.match(writes, /supabase\.rpc\('invite_staff', \{/);
  assert.match(writes, /p_invite: invitePayload\(\{ clinicId: clinicId\(\), fields \}\)/);
  assert.match(writes, /supabase\.rpc\('revoke_invite', \{/);
  assert.match(store, /claimInvite\(supabase, token\)/);
  assert.doesNotMatch(store, /\.from\('invites'\)\.(insert|update|upsert|delete)/);

  // Nothing is queued: an invitation the operator believes in is one the server confirmed.
  const body = writes.slice(writes.indexOf('async function inviteStaff'), writes.indexOf('return {\n    savePatient'));
  assert.doesNotMatch(body, /enqueue\(/);
  assert.match(body, /Nothing was queued/);

  // And the database is not merely described in the client: it is where the rules live.
  assert.match(sql, /create or replace function public\.invite_staff\(p_request_id uuid, p_invite jsonb\)/);
  assert.match(sql, /create or replace function public\.revoke_invite\(p_request_id uuid, p_clinic uuid, p_invite uuid\)/);
  assert.match(sql, /revoke insert, update, delete on public\.invites from anon, authenticated/);
  assert.match(sql, /drop function if exists public\.invite_staff\(uuid, text, text, text\)/);
  // The branch-aware overload was the second door; both are shut, because an overload skips the seat limit.
  assert.match(sql, /drop function if exists public\.invite_staff\(uuid, text, text, text, uuid\)/);
});

test('signup no longer turns an invitation link away', () => {
  const signup = source('src/pages/Signup.jsx');
  assert.doesNotMatch(signup, /claims are temporarily paused/);
  assert.doesNotMatch(signup, /Clinic invitation claims/);
  assert.match(signup, /rememberInviteToken\(token\)/);
  // The invitation is honoured, but not by creating a clinic: the invitee has no clinic-name field.
  assert.match(signup, /\{inviteToken \? null : \(/);
});
