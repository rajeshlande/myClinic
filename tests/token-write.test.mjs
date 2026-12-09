import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describeTokenWriteError, readTokenResponse, tokenPayload } from '../src/lib/token-write.mjs';

const source = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('a token payload cannot carry a number or a slot', () => {
  const payload = tokenPayload({
    clinicId: 'c1', patientId: 'p1', doctorId: 'd1',
    kind: 'Follow-up', reason: '  fever 2 days  ', priority: 'urgent', durationMinutes: 20,
  });
  // The two fields that made two desks collide. Their absence is the fix, not a detail.
  assert.equal('token_no' in payload, false);
  assert.equal('scheduled_at' in payload, false);
  assert.deepEqual(payload, {
    clinic_id: 'c1', patient_id: 'p1', doctor_id: 'd1',
    kind: 'Follow-up', reason: 'fever 2 days', priority: 'urgent', duration_minutes: 20,
  });
});

test('unknown visit types and priorities fall back rather than reaching the database', () => {
  const payload = tokenPayload({ kind: 'Surgery', priority: 'asap', durationMinutes: -5 });
  assert.equal(payload.kind, 'New consultation');
  assert.equal(payload.priority, 'normal');
  assert.equal(payload.duration_minutes, 15);
  assert.equal(tokenPayload().reason, '');
});

test('a database without schema 30 is named, not blamed on the network', () => {
  const told = describeTokenWriteError({ code: 'PGRST202', message: 'Could not find the function' });
  assert.match(told, /schema 30/);
  assert.match(told, /no token was issued/);
  assert.doesNotMatch(told, /network|Offline/i);
  assert.match(describeTokenWriteError({ message: 'this clinic licence is read-only - renew it' }), /licence is read-only/);
  assert.match(describeTokenWriteError({ code: '42501', message: 'patient does not belong to this clinic' }), /not in this clinic/);
  // Unrecognised refusals still answer the question that matters.
  assert.match(describeTokenWriteError({ message: 'boom' }), /no token was issued/);
  assert.match(describeTokenWriteError({}), /Could not issue the token/);
});

test('a new token and an existing token are told apart', () => {
  const fresh = readTokenResponse({ existing: false, token: { id: 'a', token_no: 7 } });
  assert.equal(fresh.existing, false);
  assert.equal(fresh.row.token_no, 7);
  const prior = readTokenResponse([{ existing: true, token: { id: 'a', token_no: 3 } }]);
  assert.equal(prior.existing, true);
  assert.equal(prior.row.token_no, 3);
  // Never print a number the server did not commit.
  assert.throws(() => readTokenResponse({ existing: false, token: { id: 'a' } }), /without a token number/);
  assert.throws(() => readTokenResponse(null), /without a token number/);
});

test('the form writes through the RPC and computes no number', () => {
  const form = source('src/components/TokenForm.jsx');
  const start = form.indexOf('async function issue()');
  const body = form.slice(start, form.indexOf('function showExisting'));
  assert.doesNotMatch(body, /store\.create\('appointments'/);
  assert.doesNotMatch(body, /token_no:/);
  assert.match(body, /store\.issueToken\(/);
  // "already has one today" is a real answer, not an error path.
  assert.match(body, /existing/);
});

test('the token write sends a request id and refuses early on a read-only licence', () => {
  // 1.49.0 moved the write out of the provider (line budget), so the pin moved with it. The claim is the
  // same one: the call carries a request id, and a licence the server already refused is not retried.
  const store = source('src/lib/confirmed-writes.mjs');
  const start = store.indexOf('async function issueToken');
  assert.ok(start > 0, 'issueToken must be defined');
  const body = store.slice(start, store.indexOf('async function bookAppointment'));
  assert.match(body, /rpc\('issue_token_confirmed', \{/);
  assert.match(body, /p_request_id: newClientId\(\)/);
  assert.match(body, /if \(readOnly\(\)\)/, 'the licence refusal is checked before the round trip');
  assert.match(body, /describeTokenWriteError/);
  // It must not go through the queue: a queued token is a number the desk already printed.
  assert.doesNotMatch(body, /enqueue\(/);
});
