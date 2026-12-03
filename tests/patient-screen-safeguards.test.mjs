import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { today, addDays, ageLabel } from '../src/lib/dates.mjs';
import { patientDate, filterPatientsByDate } from '../src/lib/patient-dates.mjs';
import { visitFrequency, appointmentVisitsSince, lastVisit, lastAppointmentVisit } from '../src/lib/patients.mjs';
import { validatePatient } from '../src/lib/validation.mjs';
import { toCSV } from '../src/lib/csv.mjs';
import { appointmentInvoiceForVisit, upcomingPatientAppointments } from '../src/lib/patient-chart.mjs';
const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');

test('the front desk last-seen filter reads completed appointment dates', () => {
  const on = today(); const a = { patient_id: 'p', status: 'completed', scheduled_on: on };
  assert.equal(patientDate({}, 'lastVisit', a), on);
  assert.equal(filterPatientsByDate([{ id: 'p' }], { field: 'lastVisit', from: on, to: on, lastVisitOf: () => a }).length, 1);
  assert.match(read('src/pages/Patients.jsx'), /visited_on: appointment\.scheduled_on/);
});

test('future consultations and completed appointments are not prior visits', () => {
  const on=today(), before=addDays(on,-1), future=addDays(on,1);
  const visits=[{patient_id:'p',visited_on:future},{patient_id:'p',visited_on:before}];
  const appointments=[{patient_id:'p',status:'completed',scheduled_on:future},{patient_id:'p',status:'completed',scheduled_on:before}];
  assert.equal(visitFrequency(visits,'p'),1); assert.equal(lastVisit(visits,'p').visited_on,before);
  assert.equal(appointmentVisitsSince(appointments,'p'),1);assert.equal(lastAppointmentVisit(appointments,'p').scheduled_on,before);
  assert.equal(lastVisit(visits.slice(0,1),'p'),null);assert.equal(lastAppointmentVisit(appointments.slice(0,1),'p'),null);
});

test('approximate age accepts zero to 130 whole years and is shown at zero', () => {
  for (const age of [-1, 131, 1.5, ' ', 'abc', Infinity]) assert.ok(validatePatient({full_name:'Fiction',age_years:age}).age_years, String(age));
  for (const age of [0, '0', 130, '', null, undefined]) assert.equal(validatePatient({full_name:'Fiction',age_years:age}).age_years, undefined, String(age));
  assert.equal(ageLabel({age_years:0, gender:'Other'}),'0 yr · O');
  assert.match(read('src/components/PatientForm.jsx'), /draft\.age_years === '' \|\| draft\.age_years == null/);
});

test('invoice association requires a unique explicit appointment link', () => {
  const v={patient_id:'p', appointment_id:'a', visited_on:'2026-01-01'};
  const i={patient_id:'p',appointment_id:'a',issued_on:'2026-01-01',status:'paid'};
  assert.equal(appointmentInvoiceForVisit(v,[v],[i]),i);
  assert.equal(appointmentInvoiceForVisit(v,[v],[{...i,appointment_id:'other'}]),null);
  assert.equal(appointmentInvoiceForVisit({...v,appointment_id:null},[v],[i]),null);
  assert.equal(appointmentInvoiceForVisit(v,[v,{...v}],[i]),null);
  assert.equal(appointmentInvoiceForVisit(v,[v],[i,{...i}]),null);
  assert.equal(appointmentInvoiceForVisit(v,[v],[{...i,status:'void'}]),null);
  assert.equal(appointmentInvoiceForVisit(v,[v],[{...i,patient_id:'other'}]),null);
});

test('same-day upcoming appointments sort by time and chart does not auto-attach one', () => {
  const appts=[{id:'late',scheduled_on:'2026-01-01',scheduled_at:'16:00',status:'booked'}, {id:'early',scheduled_on:'2026-01-01',scheduled_at:'09:00',status:'booked'}];
  assert.deepEqual(upcomingPatientAppointments(appts,'2026-01-01').map(a=>a.id),['early','late']);
  const chart=read('src/pages/PatientDetail.jsx');assert.doesNotMatch(chart,/startConsultation\(\{ patient, appointment:/);
  assert.doesNotMatch(chart,/i\.issued_on === visit\.visited_on/);
  assert.match(chart,/billing to review/);
});

test('archive status is not part of an edit payload and has a separate restore control', () => {
  const form=read('src/components/PatientForm.jsx'), list=read('src/pages/Patients.jsx'), chart=read('src/pages/PatientDetail.jsx');
  assert.match(form,/\.\.\.\(!patient \? \{ archived: false \} : \{\}\)/);
  assert.match(list,/Boolean\(p\.archived\) === showArchived/);
  assert.match(chart,/patient:archive/); assert.match(chart,/Restore patient/);
});

test('CSV neutralizes formula-like strings while keeping real numbers numeric', () => {
  const csv=toCSV([{a:'=1+1',b:'  +1',c:'\t@cmd',d:'-2',n:-2,e:'a,b\r\nc'}], ['a','b','c','d','n','e'].map(key=>({label:key,key})));
  assert.equal(csv,"a,b,c,d,n,e\n'=1+1,'  +1,'\t@cmd,'-2,-2,\"a,b\r\nc\"");
});

test('dues and financial CSV columns are role guarded, and dead menu removed', () => {
  const list=read('src/pages/Patients.jsx'); assert.match(list,/canReadInvoices \? \[\{ value: 'dues'/); assert.match(list,/canReadInvoices \? \[\{ label: 'Outstanding'/);assert.doesNotMatch(list,/More actions/);
});
