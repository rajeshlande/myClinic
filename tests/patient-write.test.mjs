import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describePatientWriteError, patientPayload, PATIENT_FIELDS } from '../src/lib/patient-write.mjs';

const source = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const clinicId = '11111111-1111-4111-8111-111111111111';

/* ------------------------------------------------------------------ the payload */

test('the payload never carries a patient code — the database allocates it', () => {
  const payload = patientPayload({ code: 'PT-00099', full_name: ' Meera Iyer ' }, { clinicId });
  assert.equal(payload.code, undefined, 'a caller-supplied code must not leave the browser');
  assert.equal(payload.full_name, 'Meera Iyer');
  assert.equal(payload.clinic_id, clinicId);
  assert.equal(payload.id, undefined, 'no id means "register", which is what allocates the code');
  // The form used to compute this from whatever the browser had cached; nothing may reintroduce it.
  assert.ok(!PATIENT_FIELDS.includes('code'));
});

test('a patient needs a clinic and, when registering, a name', () => {
  assert.throws(() => patientPayload({ full_name: 'X' }), /clinic is required/i);
  assert.throws(() => patientPayload({ full_name: '   ' }, { clinicId }), /needs a name/i);
  assert.throws(() => patientPayload({}, { clinicId }), /needs a name/i);
  // An edit may carry only the field it changes: the archive switch sends exactly this.
  assert.deepEqual(patientPayload({ archived: true }, { clinicId, id: 'abc' }), {
    clinic_id: clinicId, id: 'abc', archived: true,
  });
  // An edit is allowed to carry one field, but it must still say which row it edits.
  assert.equal(patientPayload({ phone: '9000000000' }, { clinicId, id: 'abc' }).phone, '9000000000');
});

test('fields are normalised for the column types the schema declares', () => {
  const payload = patientPayload({
    full_name: ' Aarav ', phone: ' 98200 00000 ', email: '',
    dob: '', age_years: '', blood_group: '',
    tags: [' Chronic', '', 'Senior '],
    guardian_name: ' Priya Joshi ', guardian_phone: ' 9876543210 ', guardian_relation: ' Mother ',
    wa_opt_in: false, wa_opt_out_at: '', archived: false,
    notes: '  keeps a copy of the scan  ',
  }, { clinicId });

  assert.equal(payload.phone, '98200 00000');
  assert.equal(payload.dob, null, 'an empty date is null, not the empty string');
  assert.equal(payload.age_years, null);
  assert.deepEqual(payload.tags, ['Chronic', 'Senior'], 'blank tags are dropped, not stored');
  assert.equal(payload.guardian_name, 'Priya Joshi');
  assert.equal(payload.wa_opt_in, false);
  assert.equal(payload.wa_opt_out_at, null);
  assert.equal(payload.archived, false);
  assert.equal(payload.notes, 'keeps a copy of the scan');
  // Unknown keys never reach the RPC: a stale form must not send a column the function rejects.
  const withJunk = patientPayload({ full_name: 'A', something_new: 1 }, { clinicId });
  assert.equal(withJunk.something_new, undefined);
});

test('an age is a number, so a numeric string cannot arrive as text', () => {
  assert.equal(patientPayload({ full_name: 'A', age_years: '41' }, { clinicId }).age_years, 41);
  assert.equal(patientPayload({ full_name: 'A', age_years: null }, { clinicId }).age_years, null);
});

/* ------------------------------------------------------------------ the messages */

test('a database without schema 29 is named as such, not blamed on the network', () => {
  // This is the failure a clinic owner actually hits: the app was deployed before the SQL was
  // pasted. Anything vaguer sends them looking for a problem that is not there.
  const missing = describePatientWriteError({ code: 'PGRST202', message: 'Could not find the function public.upsert_patient(p_patient, p_request_id)' });
  assert.match(missing, /schema 29/);
  assert.match(missing, /supabase\/schema\.sql/);
  assert.match(missing, /nothing was saved/i);
  assert.match(describePatientWriteError(new Error('function public.upsert_patient(uuid, jsonb) does not exist')), /schema 29/);
});

test('every refusal says what happened to the record', () => {
  const cases = [
    [{ message: 'not allowed to write patient records in this clinic' }, /check your role/i],
    [{ message: 'this clinic licence is read-only - renew it before writing patient records' }, /read-only/i],
    [{ message: 'only a doctor or owner can change archive status' }, /doctor or the clinic owner/i],
    [{ code: 'P0002', message: 'that patient is not in this clinic' }, /no longer in this clinic/i],
    [{ code: '23505', message: 'duplicate key value violates unique constraint' }, /already taken/i],
    [{ code: '42501', message: 'permission denied' }, /refused this change/i],
    [{ message: 'TypeError: Failed to fetch' }, /could not be reached/i],
    [{ message: 'purple' }, /purple/],
    [{}, /Could not save the patient/i],
  ];
  for (const [error, expected] of cases) {
    const message = describePatientWriteError(error);
    assert.match(message, expected, JSON.stringify(error));
    // Every one of them says something about the record's fate, because that is the question
    // the person in front of the patient is actually asking.
    assert.ok(/saved|refused|reached|taken|disabled|clinic/i.test(message), message);
  }
});

/* ------------------------------------------------------------------ the wiring */

test('savePatient is one RPC and no queue', () => {
  // 1.49.0 moved the write out of the provider into `confirmed-writes.mjs` (the line-budget ratchet),
  // so the pin moved with it. Every claim below is about the write itself, not about where it lives.
  const store = source('src/lib/confirmed-writes.mjs');
  const body = store.slice(store.indexOf('async function savePatient'), store.indexOf('async function issueToken'));
  assert.ok(body.length > 400, 'savePatient exists');
  assert.match(body, /supabase\.rpc\('upsert_patient'/, 'the only live write is the function');
  assert.match(body, /p_request_id: newClientId\(\)/, 'every attempt carries its own idempotency key');
  assert.match(body, /p_patient: patientPayload\(draft, \{ clinicId: clinicId\(\), id \}\)/);
  assert.match(body, /describePatientWriteError\(error\)/, 'a failure is translated, not swallowed');
  assert.match(body, /persistLocal\([\s\S]*?patients: \[row,/, 'the row the server returned is what the screen keeps');
  assert.match(body, /!isOnline\(\)/, 'offline is refused, not queued');
  assert.doesNotMatch(body, /enqueue\(/, 'a patient must never enter the outbox');
  assert.doesNotMatch(body, /\.from\('patients'\)\s*\.\s*(insert|update|upsert)/, 'no direct table write');
  // The demo workspace is fictional and has no server, so it keeps the local path.
  assert.match(body, /if \(mode !== 'live'\)/);
});

test('the patient screens go through savePatient, and stop inventing a code', () => {
  const form = source('src/components/PatientForm.jsx');
  assert.match(form, /await store\.savePatient\(payload, patient \? \{ id: patient\.id \} : \{\}\)/);
  assert.doesNotMatch(form, /store\.(create|update)\('patients'/, 'no other patient write path in the form');
  assert.doesNotMatch(form, /\bcode: nextCode/, 'the form must not send a code');
  assert.match(form, /allocated by the server on save/);

  const detail = source('src/pages/PatientDetail.jsx');
  assert.match(detail, /await store\.savePatient\(\{ archived: !restoring \}, \{ id: patient\.id \}\)/);
});

test('the stop still holds on the queue-backed path for patients', () => {
  // savePatient is a new door, not a hole: the generic create/update/remove path for a patient
  // in a live workspace still refuses, which is what the durability suite asserts directly.
  const offline = source('src/lib/offline.js');
  assert.match(offline, /'patients', 'appointments', 'consultations', 'invoices', 'day_closes', 'staff', 'clinics'/);
  const layout = source('src/components/AppLayout.jsx');
  // The banner has to be true in both directions: it names what is still closed, and it no
  // longer implies that a patient record cannot be saved — that would send the desk looking
  // for a workaround to a problem that no longer exists.
  assert.doesNotMatch(layout, /Clinical and billing actions are temporarily disabled/);
  assert.doesNotMatch(layout, /patient-record and billing actions are temporarily disabled/);
  // Each of these moved out of the banner in the commit that gave it a server path: "appointments"
  // became unusable as a word when tokens started working (1.48.1), and "bookings" left in 1.49.2 when
  // `book_appointment()` took over AppointmentForm (1.49.0 shipped the write and forgot the sentence —
  // which is the one direction this banner is not allowed to drift in).
  // "consultations" left in 1.50.0 when `save_consultation()` took over ConsultationForm (schema 32),
  // and "payments" left in 1.51.0 when `record_payment()` took over CollectPayment (schema 33). What stays
  // in the banner is what neither covers: a bill typed by hand, and the day close.
  // "day closes" left in 1.52.0 when `close_day()` took over the day sheet (schema 34). What stays is the
  // one billing shape no slice has covered: a bill typed by hand.
  // Slice 3 (1.55.1): the strip is gone. It existed to name the writes that were refused, and since
  // schema 37 there are none left in billing or clinical work — so a strip claiming otherwise would be a
  // lie in the one direction this banner was never allowed to drift. What replaces it is not a sentence:
  // it is the queue guard below and the SQL lock, both still asserted.
  assert.doesNotMatch(layout, /Changing a bill is the owner's act/);
  assert.doesNotMatch(layout, /Do not use this build for patient care or billing/);
  assert.doesNotMatch(layout, /still being built/, 'nothing is half-built and left on screen as if it were');
  assert.doesNotMatch(layout, /GUARDED_FINAL_TABLES/);
  const offlineGuard = source('src/lib/offline.js');
  assert.match(offlineGuard, /GUARDED_FINAL_TABLES = Object\.freeze\(\[([^\]]*'invoices')([^\]]*'staff')/);
  // 1.58.0 invited the last refusal in; 1.59.1 removed the standing notice that used to describe the rollout.
  // The banner rule is unchanged and now has nothing to name: no strip, no half-built claim, no warning about
  // normal operation.
  assert.doesNotMatch(source('src/pages/Settings.jsx'), /is the last thing not built/);
  assert.doesNotMatch(source('src/pages/Settings.jsx'), /className="notice warn"/);
});
