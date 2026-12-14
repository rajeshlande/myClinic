import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  consultationPayload, describeConsultationWriteError, describeVisitInvoiceError, followUpPayload,
  readConsultationResponse,
} from '../src/lib/consultation-write.mjs';


const source = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
/** File contents, for the wiring gates below. */
const read = source;

test('a visit payload carries the chart and no number the server owns', () => {
  const payload = consultationPayload({
    complaint: '  fever 3 days ',
    examination: 'temp 101',
    diagnoses: 'Viral fever, , Dehydration ',
    advice: 'rest',
    investigations: 'CBC, Dengue NS1 ',
    vitals: { pulse: '88', temp: '', spo2: null },
    prescription: [{ drug: 'Paracetamol', pattern: '1-0-1' }, { drug: '   ' }],
    rx_language: 'mr',
    follow_up_on: '2026-12-10',
  }, { clinicId: 'c1', patientId: 'p1', doctorId: 'd1', appointmentId: 'a1', createInvoice: true });

  // The three fields the server allocates: a browser that minted them was the bug.
  assert.equal('rx_number' in payload, false, 'the prescription number is not the client’s to mint');
  assert.equal('rx_version' in payload, false, 'the version is the edit counter, not a form field');
  assert.equal('status' in payload, false, 'closing the appointment is the write’s consequence');

  assert.deepEqual(payload.diagnoses, ['Viral fever', 'Dehydration']);
  assert.deepEqual(payload.investigations, ['CBC', 'Dengue NS1'], 'a text[] column gets a list, not a comma string');
  assert.deepEqual(payload.vitals, { pulse: 88 }, 'blank vitals are absent, not zero');
  assert.equal(payload.prescription.length, 1, 'a row with no drug name is not a prescription line');
  assert.equal(payload.complaint, 'fever 3 days');
  assert.equal(payload.create_invoice, true);
});

test('a follow-up is recorded only when a date is given', () => {
  const none = consultationPayload({ follow_up_on: '', complaint: 'x' }, { clinicId: 'c1' });
  assert.equal(none.follow_up_on, null);
  assert.equal(none.follow_up_done, false);
  assert.equal(consultationPayload({ follow_up_on: '2026-12-10' }, { clinicId: 'c1' }).follow_up_on, '2026-12-10');
  // A chart-only visit does not ask for a bill.
  assert.equal(consultationPayload({}, { clinicId: 'c1' }).create_invoice, false);
});

test('a recall tick is the visit id and one field — nothing else', () => {
  assert.deepEqual(followUpPayload({ clinicId: 'c1', id: 'v1' }), { clinic_id: 'c1', id: 'v1', follow_up_done: true });
  assert.equal(followUpPayload({ clinicId: 'c1', id: 'v1', done: false }).follow_up_done, false);
  // Without the id it is not a patch, and a patch without a target must fail loudly.
  assert.throws(() => followUpPayload({ clinicId: 'c1' }), /needs the visit it belongs to/);
});

test('the follow-up screens close a recall through the server, not the queue', () => {
  for (const page of ['src/pages/FollowUps.jsx', 'src/pages/Consultations.jsx', 'src/pages/PatientDetail.jsx']) {
    const text = source(page);
    assert.doesNotMatch(text, /store\.update\('consultations'/, `${page} must not write the queue`);
    assert.match(text, /store\.setFollowUpDone\(/, `${page} must close a recall through the RPC`);
  }
  const store = source('src/lib/confirmed-writes.mjs');
  const body = store.slice(store.indexOf('async function setFollowUpDone'), store.indexOf('return { savePatient'));
  assert.match(body, /rpc\('save_consultation'/);
  assert.match(body, /followUpPayload\(/);
  assert.match(body, /if \(readOnly\(\)\)/);
});

test('every refusal says the visit was not saved', () => {
  assert.match(describeConsultationWriteError({ code: 'PGRST202', message: 'Could not find the function' }), /schema 32[\s\S]*nothing was saved/);
  assert.match(describeConsultationWriteError({ message: 'this clinic licence is read-only' }), /licence is read-only.*nothing was saved/s);
  assert.match(describeConsultationWriteError({ message: 'only a doctor or the clinic owner can write a consultation' }), /only a doctor or the clinic owner/i);
  assert.match(describeConsultationWriteError({ message: 'patient does not belong to this clinic' }), /nothing was saved/);
  assert.match(describeConsultationWriteError({ message: 'doctor does not belong to this clinic' }), /nothing was saved/);
  assert.match(describeConsultationWriteError({ message: 'unknown consultation field(s): surgical_history - refusing rather than dropping them' }), /does not know.*nothing was saved/s);
  assert.match(describeConsultationWriteError({ message: 'Failed to fetch' }), /offline draft|never kept as an offline draft/);
  assert.match(describeConsultationWriteError({}), /Could not save the consultation\. Nothing was saved\./);
});

test('the answer is the stored visit and the invoice it raised, or neither', () => {
  const saved = readConsultationResponse({
    consultation: { id: 'v1', patient_id: 'p1', rx_number: 'RX/26-27/0001', rx_version: 1 },
    invoice: { id: 'i1', number: 'INV/26-27/0001' },
  });
  assert.equal(saved.row.rx_number, 'RX/26-27/0001');
  assert.equal(saved.invoice.number, 'INV/26-27/0001');
  // Chart-only visits answer with a null invoice, not a missing field.
  assert.equal(readConsultationResponse([{ consultation: { id: 'v1', patient_id: 'p1', rx_number: 'RX/26-27/0002' }, invoice: null }]).invoice, null);
  // A row without a prescription number is not the row this path committed: do not show the draft instead.
  assert.throws(() => readConsultationResponse({ consultation: { id: 'v1', patient_id: 'p1' } }), /without the saved consultation/);
  assert.throws(() => readConsultationResponse(null), /without the saved consultation/);
});

test('the visit form saves through the RPC in a live workspace, never through the queue', () => {
  const form = source('src/components/ConsultationForm.jsx');
  const live = form.slice(form.indexOf("if (store.mode === 'live')"), form.indexOf('// The demo workspace is fictional'));
  assert.match(live, /store\.saveConsultation\(payload,/);
  assert.doesNotMatch(live, /store\.create\('consultations'/);
  assert.doesNotMatch(live, /store\.create\('invoices'/);
  assert.doesNotMatch(live, /store\.update\('appointments'/);
  // The live path no longer prints its own prescription or invoice series. The demo path keeps them: a
  // fictional workspace has no counter to allocate from.
  assert.doesNotMatch(live, /nextRxNumber|invoiceNumber\(/, 'both numbers are allocated by the database in a live workspace');
  assert.match(form.slice(form.indexOf('// The demo workspace is fictional')), /rx_number: nextRxNumber\(store\.consultations\)/);
});

test('the visit write sends a request id, refuses early on a read-only licence, and never queues', () => {
  const store = source('src/lib/confirmed-writes.mjs');
  const start = store.indexOf('async function saveConsultation');
  assert.ok(start > 0, 'saveConsultation must be defined');
  const body = store.slice(start, store.indexOf('async function setFollowUpDone'));
  assert.match(body, /rpc\('save_consultation', \{/);
  assert.match(body, /p_request_id: newClientId\(\)/);
  assert.match(body, /if \(readOnly\(\)\)/, 'the licence refusal is checked before the round trip');
  assert.doesNotMatch(body, /enqueue\(/, 'a queued visit is a chart entry the server never saw');
});

test('the provider hands saveConsultation out without growing past its budget', () => {
  const store = source('src/lib/store.jsx');
  assert.match(store, /bookAppointment, saveConsultation, setFollowUpDone, setAppointmentStatus, recordPayment, reversePayment, raiseVisitInvoice, closeDay, voidInvoice, saveInvoice, issueInvoice, saveClinicSettings, saveStaff, remove/);
  assert.ok(store.split('\n').length <= 1300, 'store.jsx must stay inside the line budget');
});

test('schema 32 refuses a payload field it does not know instead of dropping it', () => {
  const sql = source('supabase/schema.sql');
  const start = sql.indexOf('create or replace function public.save_consultation');
  assert.ok(start > 0, 'save_consultation must be in the schema');
  const fn = sql.slice(start, sql.indexOf('revoke all on function public.save_consultation'));
  // The refusal is the point: a silently dropped field is a doctor's note that was never written.
  assert.match(fn, /unknown consultation field\(s\)/);
  assert.match(fn, /security definer/, 'a doctor must be able to bill in the same transaction');
  assert.match(fn, /clinic_counters/, 'both series come from the locked counter, not from count(*)');
  assert.doesNotMatch(fn, /next_invoice_number\(\)/, 'the racy legacy allocator is not used here');
  assert.match(fn, /rx_version = case when p_consultation \?\| array\[/, 'an edit bumps the version the printout and audit share, and a recall tick does not');
  assert.match(fn, /where c\.clinic_id = v_clinic and c\.kind = 'rx'/, 'the series is per clinic');
  assert.match(fn, /create_invoice/, 'the bill is raised in the same transaction, at the desk’s request');
});

/* ------------------------------------------- billing a visit that was charted first */

test('the bill for a visit is refused in billing words, not clinical ones', () => {
  // The path was switched off for two years with "Live billing is temporarily disabled".
  // One reason it stayed off: `save_consultation` is the doctor's function, so a front desk
  // seat pressing Bill was being told it could not "write clinical notes". True, useless.
  assert.match(describeVisitInvoiceError({ message: 'only a doctor or the clinic owner can write a consultation' }),
    /Only the treating doctor or a clinic owner can raise the bill/);
  assert.match(describeVisitInvoiceError({ message: 'only a doctor or the clinic owner can write a consultation' }),
    /Billing → New invoice/);
  assert.match(describeVisitInvoiceError({ message: 'this clinic licence is read-only - renew it' }),
    /licence is read-only/);
  assert.match(describeVisitInvoiceError({ code: 'PGRST202', message: 'Could not find the function' }),
    /schema 32/);
  assert.match(describeVisitInvoiceError({ message: 'that consultation is not in this clinic' }),
    /no longer belongs to this clinic/);
  // Anything else keeps the server's words and still says no bill exists.
  const other = describeVisitInvoiceError({ message: 'permission denied for function save_consultation' });
  assert.match(other, /permission denied for function save_consultation/);
  assert.match(other, /no bill was raised/);
  assert.match(describeVisitInvoiceError(null), /no bill was raised/);
});

test('the consultations list no longer refuses to bill in a live clinic', () => {
  const raw = read('src/pages/Consultations.jsx');
  const strip = (text) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  const page = strip(raw);
  // The refusal is gone, and the live branch is the server's own operation.
  assert.doesNotMatch(page, /Live billing is temporarily disabled/);
  assert.match(page, /if \(store\.mode === 'live'\) \{/);
  assert.match(page, /const invoice = await store\.raiseVisitInvoice\(visit\.id\)/);
  // Live must not price anything locally: the fee comes from the appointment kind and the
  // treating doctor's own fee, decided by the database. Boundaries are found in the raw
  // file because the comment between the two branches is what marks them.
  const from = raw.indexOf('const invoice = await store.raiseVisitInvoice(visit.id)');
  const to = raw.indexOf('// The demo prices');
  assert.ok(from > 0 && to > from, 'the live branch could not be located');
  const live = strip(raw.slice(from, to));
  assert.doesNotMatch(live, /feeForVisit|invoiceNumber|canAutoPriceConsultation/);
  // And pressing it twice cannot take the money twice: the button is held while it runs, and
  // the database returns the one invoice an appointment is allowed.
  assert.match(page, /if \(billingRef\.current\) return;/);
  assert.match(read('src/lib/confirmed-writes.mjs'), /One invoice per appointment/);
});
