import test from 'node:test';
import assert from 'node:assert/strict';
import { canAutoPriceConsultation, consultationDateRange, linkedConsultationInvoices } from '../src/lib/consultation-screen.mjs';
import { validateConsultation } from '../src/lib/validation.mjs';
import { feeForVisit } from '../src/lib/invoicing.mjs';

test('inclusive local date bounds exclude future dates and handle year changes', () => {
  assert.deepEqual(consultationDateRange('today', '2027-01-02'), {from:'2027-01-02',to:'2027-01-02'});
  assert.deepEqual(consultationDateRange('week', '2027-01-02'), {from:'2026-12-27',to:'2027-01-02'});
  assert.deepEqual(consultationDateRange('month', '2027-01-02'), {from:'2027-01-01',to:'2027-01-02'});
});

test('nested vital values are validated, including malformed, nonfinite and boundary values', () => {
  const validate = vitals => validateConsultation({complaint:'Synthetic complaint', vitals});
  assert.deepEqual(validate({temperature_c:'98.6',pulse_bpm:'78',spo2:'98',bp_systolic:'120',bp_diastolic:'80',weight_kg:'64.5'}), {});
  const bad = validate({temperature_c:'200',pulse_bpm:'999',spo2:'999',bp_systolic:'abc',weight_kg:'Infinity'});
  for (const field of ['temperature_c','pulse_bpm','spo2','bp_systolic','weight_kg']) assert.ok(bad[field], field);
  assert.ok(validate({spo2:'0'}).spo2);
  assert.ok(validate({pulse_bpm:'1e2'}).pulse_bpm);
  assert.deepEqual(validate({temperature_c:'90',pulse_bpm:'220',spo2:'100'}), {});
  assert.ok(validateConsultation({complaint:'a',temperature_c:'200'}).temperature_c, 'legacy flat input');
});

test('only known non-void same-patient consultation or appointment invoices match', () => {
  const visit={id:'v1',appointment_id:'a1',patient_id:'p1'};
  const invoices=[{id:'explicit',patient_id:'p1',consultation_id:'v1'}, {id:'appointment',patient_id:'p1',appointment_id:'a1'}, {id:'other-patient',patient_id:'p2',appointment_id:'a1'}, {id:'void',status:'void',patient_id:'p1',appointment_id:'a1'}, {id:'unlinked',patient_id:'p1'}];
  assert.deepEqual(linkedConsultationInvoices(visit,invoices).map(i=>i.id), ['explicit','appointment']);
  assert.deepEqual(linkedConsultationInvoices({id:'v2',patient_id:'p1'},invoices), []);
});

test('current appointment kind, not a future follow-up date, determines the fee', () => {
  const doctor={fee_paise:60000,follow_up_fee_paise:30000};
  assert.equal(feeForVisit({doctor,kind:'Consultation'}),60000);
  assert.equal(feeForVisit({doctor,kind:'Follow-up'}),30000);
});

test('automatic consultation fee requires a known supported appointment kind', () => {
  for (const kind of ['New consultation','Follow-up','Teleconsultation']) assert.equal(canAutoPriceConsultation(kind),true);
  for (const kind of [undefined,'Procedure','Report review','unknown']) assert.equal(canAutoPriceConsultation(kind),false);
});
