import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  appointmentPayload, describeAppointmentWriteError, readAppointmentResponse,
} from '../src/lib/appointment-write.mjs';

const source = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('a booking payload cannot carry a status or a token number', () => {
  const payload = appointmentPayload({
    patient_id: 'p1', doctor_id: 'd1', scheduled_on: '2026-12-10', scheduled_at: '10:30:00',
    duration_minutes: '20', kind: 'Follow-up', source: 'phone',
    reason: '  BP review  ', notes: ' call before ', status: 'completed', token_no: 7,
  }, { clinicId: 'c1' });
  // The two fields that would let a browser skip the clinic's workflow or join the queue.
  assert.equal('status' in payload, false);
  assert.equal('token_no' in payload, false);
  assert.equal('id' in payload, false, 'no id means create, not reschedule');
  assert.equal(payload.scheduled_at, '10:30', 'HH:MM from the form reaches a time column');
  assert.equal(payload.duration_minutes, 20);
  assert.equal(payload.reason, 'BP review');
  assert.equal(appointmentPayload({}, { clinicId: 'c1', id: 'a1' }).id, 'a1');
});

test('"that slot is taken" reads as a choice, not a failure', () => {
  const told = describeAppointmentWriteError({
    code: '23P01',
    message: 'that time is already taken for this doctor (10:00 for 20 minutes) - choose another slot',
  });
  assert.match(told, /another patient already has this doctor/);
  assert.match(told, /10:00 for 20 minutes/);
  assert.match(told, /nothing was booked/);
  // And the schema gap names itself rather than blaming the network.
  assert.match(describeAppointmentWriteError({ code: 'PGRST202', message: 'Could not find the function' }), /schema 31/);
  assert.match(describeAppointmentWriteError({ message: 'this clinic licence is read-only' }), /licence is read-only/);
  assert.match(describeAppointmentWriteError({ message: 'that date is in the past' }), /has passed/);
  assert.match(describeAppointmentWriteError({ message: 'this is a walk-in token, not a booked appointment' }), /walk-in token/);
  assert.match(describeAppointmentWriteError({}), /Could not save the appointment/);
});

test('the answer says whether the appointment was created or moved', () => {
  const created = readAppointmentResponse({ rescheduled: false, appointment: { id: 'a', scheduled_on: '2026-12-10', scheduled_at: '10:30:00' } });
  assert.equal(created.rescheduled, false);
  assert.equal(readAppointmentResponse([{ rescheduled: true, appointment: { id: 'a', scheduled_on: '2026-12-10', scheduled_at: '10:30:00' } }]).rescheduled, true);
  assert.throws(() => readAppointmentResponse({ appointment: { id: 'a' } }), /without the saved appointment/);
  assert.throws(() => readAppointmentResponse(null), /without the saved appointment/);
});

test('the form books through the RPC, never through the queue', () => {
  const form = source('src/components/AppointmentForm.jsx');
  assert.doesNotMatch(form, /store\.create\('appointments'/);
  assert.doesNotMatch(form, /store\.update\('appointments'/);
  assert.match(form, /store\.bookAppointment\(payload, \{ id: appointment\?\.id \}\)/);
  // A status sent from the browser is a workflow the database did not agree to.
  assert.doesNotMatch(form, /status: current\?\.status/);
});

test('the booking write sends a request id and refuses early on a read-only licence', () => {
  // Moved out of the provider in 1.49.0 (the line-budget ratchet); the claims move with it.
  const store = source('src/lib/confirmed-writes.mjs');
  const start = store.indexOf('async function bookAppointment');
  assert.ok(start > 0, 'bookAppointment must be defined');
  const body = store.slice(start);
  assert.match(body, /rpc\('book_appointment', \{/);
  assert.match(body, /p_request_id: newClientId\(\)/);
  assert.match(body, /if \(readOnly\(\)\)/, 'the licence refusal is checked before the round trip');
  assert.doesNotMatch(body, /enqueue\(/, 'a queued booking is a phantom appointment');
});
