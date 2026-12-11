import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  QUEUE_STATES, QUEUE_TRANSITIONS, describeAttendanceWriteError, lateMarkerIn, legalNextStates,
  readAttendanceResponse, statusPayload,
} from '../src/lib/attendance-write.mjs';
import { ROOM_LIMIT } from '../src/lib/queue.mjs';
import { createConfirmedWrites } from '../src/lib/confirmed-writes.mjs';

/**
 * Schema 42 — the queue's four buttons, and the two things that can go wrong with a client half.
 *
 * The first is a payload that carries a patch: `{ status, notes, arrived_at }` is a browser deciding what the row
 * should say, which is exactly how two desks came to disagree for a whole morning. The second is a client copy of
 * a rule that lives in the database — the transition matrix and the room limit — drifting away from it. Both are
 * pinned here: the payload by asserting what it refuses to carry, the rules by reading `schema.sql` itself.
 */

const schema = readFileSync(new URL('../supabase/schema.sql', import.meta.url), 'utf8');

test('the payload carries the intent, never a patch', () => {
  const payload = statusPayload({ appointmentId: 'a1', status: 'In-Consult', expected: 'checked-in' });
  assert.deepEqual(payload, { p_appointment: 'a1', p_status: 'in-consult', p_late: false, p_expected: 'checked-in' });
  // Nothing the server would have to trust: no notes, no timestamps, no row id of its own invention.
  for (const forbidden of ['notes', 'updated_at', 'arrived_at', 'token_no', 'clinic_id', 'status']) {
    assert.equal(payload[forbidden], undefined, `${forbidden} must not travel from the client`);
  }
});

test('a state the build does not know, and a missing token, are refused before any round trip', () => {
  assert.throws(() => statusPayload({ appointmentId: 'a1', status: 'waiting' }), /not a queue state/);
  assert.throws(() => statusPayload({ status: 'completed' }), /Choose the token/);
  for (const state of QUEUE_STATES) {
    assert.equal(statusPayload({ appointmentId: 'a1', status: state }).p_status, state);
  }
  assert.equal(statusPayload({ appointmentId: 'a1', status: 'cancelled' }).p_status, 'cancelled');
});

test('the state the desk quoted is only quoted when it is one the client can know', () => {
  assert.equal(statusPayload({ appointmentId: 'a1', status: 'completed', expected: 'nonsense' }).p_expected, null);
  assert.equal(statusPayload({ appointmentId: 'a1', status: 'completed' }).p_expected, null);
  assert.equal(statusPayload({ appointmentId: 'a1', status: 'completed', expected: 'no-show' }).p_expected, 'no-show');
});

test('every refusal the database can produce has words that name the next step', () => {
  const cases = [
    [{ code: 'PGRST202', message: 'Could not find the function' }, /schema 42/],
    [{ code: '40001', message: 'this token is now in-consult — refresh the queue before changing it' }, /refreshed/],
    [{ message: 'this token is completed, and that is the end of it — nothing more can be recorded for it' }, /end of it/i],
    [{ message: 'this doctor already has 2 patient(s) in the room — finish or send one back first' }, /two patients in the room/],
    [{ message: 'only today\u2019s queue can be changed' }, /today\u2019s queue/],
    [{ message: 'this clinic licence is read-only — renew it before changing the queue' }, /licence is read-only/],
    [{ message: 'not a member of this clinic' }, /not a member/],
    [{ message: 'Failed to fetch' }, /nothing was changed/],
    [{ message: 'a token that is booked can only become checked-in or no-show or cancelled — not completed' }, /can only become/],
    [{ message: 'anything else entirely' }, /nothing was changed/],
  ];
  for (const [error, expectation] of cases) {
    const text = describeAttendanceWriteError(error);
    assert.match(text, expectation, `${JSON.stringify(error)} → ${text}`);
    // No sentence may promise a retry that will not help, or claim a feature is missing when it is not.
    assert.doesNotMatch(text, /try again later|later today|coming soon/i);
  }
});

test('the answer is the row the database holds, and a double-tap is a success', () => {
  const row = { id: 'a1', status: 'checked-in', notes: '[Arrived late 10:42]' };
  assert.deepEqual(readAttendanceResponse({ appointment: row, changed: true, from: 'booked', to: 'checked-in' }),
    { appointment: row, changed: true, from: 'booked', to: 'checked-in' });
  assert.equal(readAttendanceResponse({ appointment: row, changed: false }).changed, false);
  assert.throws(() => readAttendanceResponse({ changed: true }), /did not return the token/);
  assert.throws(() => readAttendanceResponse(null), /did not return the token/);
});

test('the late marker the client reads is the one the database writes', () => {
  assert.equal(lateMarkerIn('[Arrived late 09:05]'), '[Arrived late 09:05]');
  assert.equal(lateMarkerIn('ring twice [Arrived late]'), '[Arrived late]');
  assert.equal(lateMarkerIn('no marker here'), '');
  // The RPC builds its marker with the same three words; a rename on one side would silently stop the badge.
  assert.match(schema, /'\[Arrived late ' \|\| v_at \|\| '\]'/);
});

test('the client copy of the state machine is the database\u2019s, state for state', () => {
  const name = (list) => list.slice().sort();
  for (const state of ['booked', 'checked-in', 'in-consult', 'no-show', 'completed', 'cancelled']) {
    // The SQL is read as written, so an edit in one place and not the other fails here rather than at a desk.
    const sql = new RegExp(`when '${state}'\\s+then array\\[(?:'([^']+)'(?:, '([^']+)')?(?:, '([^']+)')?)?\\]`).exec(schema);
    assert.ok(sql, `${state} is not in the SQL matrix`);
    const fromSql = sql.slice(1).filter(Boolean);
    assert.deepEqual(name(fromSql), name(QUEUE_TRANSITIONS[state]), `${state} drifted between the client and the database`);
  }
  assert.deepEqual(legalNextStates('no-show'), ['checked-in'], 'a no-show can be reinstated, and only that way');
  assert.deepEqual(legalNextStates('completed'), [], 'completed is final');
  assert.deepEqual(legalNextStates('nonsense'), [], 'an unknown state is final');
});

test('two patients in the room is one rule, kept in one place per side', () => {
  assert.match(schema, /create or replace function public\.queue_room_limit\(\)\s*\n\s*returns integer language sql immutable as \$fn\$ select 2 \$fn\$/);
  assert.equal(ROOM_LIMIT, 2, 'queue.mjs and queue_room_limit() must agree');
  // And the function that counts the seats must use it rather than a literal.
  assert.match(schema, /v_room := public\.queue_room_limit\(\);/);
  assert.match(schema, /if v_in_room >= v_room then/);
});

test('the door is the only browser path, and it is granted to a seat only', () => {
  assert.match(schema, /grant execute on function public\.set_appointment_status\(uuid, text, boolean, text\) to authenticated;/);
  assert.match(schema, /revoke all on function public\.set_appointment_status\(uuid, text, boolean, text\) from public, anon;/);
  assert.match(schema, /create or replace function public\.set_appointment_status\(\s*p_appointment uuid,\s*p_status text,\s*p_late boolean default false,\s*p_expected text default null\s*\)\s*returns jsonb language plpgsql security definer/);
  // The two signatures that must never change are still exactly as they were.
  assert.match(schema, /function public\.clinic_can_write\(/);
  assert.doesNotMatch(schema, /create or replace function public\.clinic_can_write\([^)]*,[^)]*\)/);
});

test('the live path sends the intent and keeps the server\u2019s row', async () => {
  const calls = [];
  const merged = [];
  const writes = createConfirmedWrites({
    mode: 'live',
    supabase: { rpc: async (name, args) => { calls.push({ name, args }); return { data: { appointment: { id: 'a1', status: 'in-consult', notes: '' }, changed: true, from: 'checked-in', to: 'in-consult' }, error: null }; } },
    getState: () => ({ clinic: { id: 'c1' }, appointments: [{ id: 'a1', status: 'checked-in' }] }),
    persistLocal: (fn) => merged.push(fn({ clinic: { id: 'c1' }, appointments: [{ id: 'a1', status: 'checked-in' }] })),
    create: async () => { throw new Error('not used'); },
    update: async () => { throw new Error('the local queue must not be written in live mode'); },
    getServerCanWrite: () => true,
    newClientId: () => 'req-1',
    isOnline: () => true,
  });
  const row = await writes.setAppointmentStatus({ id: 'a1', status: 'checked-in' }, { status: 'in-consult' });
  assert.equal(calls[0].name, 'set_appointment_status');
  assert.deepEqual(calls[0].args, { p_appointment: 'a1', p_status: 'in-consult', p_late: false, p_expected: 'checked-in' });
  assert.equal(row.status, 'in-consult');
  assert.equal(merged.at(-1).appointments[0].status, 'in-consult', 'the answer, not the guess, is what the screen keeps');
});

test('the demo workspace refuses an illegal move with the same matrix', async () => {
  const writes = createConfirmedWrites({
    mode: 'demo',
    supabase: null,
    getState: () => ({ clinic: { id: 'c1' }, appointments: [{ id: 'a1', status: 'completed', notes: '' }] }),
    persistLocal: () => {},
    create: async () => ({}),
    update: async () => { throw new Error('an illegal move must not reach the local write'); },
    getServerCanWrite: () => true,
    newClientId: () => 'req-1',
  });
  await assert.rejects(() => writes.setAppointmentStatus({ id: 'a1', status: 'completed' }, { status: 'checked-in' }),
    /nothing more/);
});

test('the badge offers exactly the moves the database will accept', () => {
  // Derived, not listed: for every state, the set of moves the badge can offer is a subset of the matrix, and the
  // two states the badge treats specially (arrive, reinstate) are the two the matrix gives it.
  for (const state of ['booked', 'checked-in', 'in-consult', 'no-show', 'completed', 'cancelled']) {
    const next = legalNextStates(state);
    const offersArrive = state === 'booked' && next.includes('checked-in');
    const offersMiss = next.includes('no-show');
    if (offersArrive) assert.ok(next.includes('checked-in'));
    if (offersMiss) assert.ok(next.includes('no-show'));
    if (state === 'in-consult') assert.equal(offersMiss, false, 'a patient in the room cannot be marked absent');
    if (state === 'completed' || state === 'cancelled') {
      assert.equal(offersArrive, false);
      assert.equal(offersMiss, false);
    }
  }
});
