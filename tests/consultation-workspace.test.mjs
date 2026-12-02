import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { consultationPath, consultationReturnTo, resolveConsultationContext } from '../src/lib/consultation-navigation.js';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');

test('consultation links carry IDs, never names, and constrain return destinations', () => {
  assert.equal(consultationPath(), '/app/consultations/new');
  assert.equal(consultationPath({ appointmentId: 'a/1', patientId: 'p 2' }), '/app/consultations/new?appointment=a%2F1&patient=p+2');
  for (const unsafe of ['https://bad.example', '//bad.example', '/app/consultations/new', '/app/../login', null]) assert.equal(consultationReturnTo(unsafe), '/app/consultations');
  assert.equal(consultationReturnTo('/app/patients/p-1'), '/app/patients/p-1');
  assert.equal(consultationReturnTo('/app/appointments?date=2026-12-02'), '/app/appointments?date=2026-12-02');
});

test('stale or mismatched patient and appointment links fail closed', () => {
  const patients = [{ id: 'p1' }, { id: 'p2' }];
  const appointments = [{ id: 'a1', patient_id: 'p1' }];
  const resolve = (options) => resolveConsultationContext({ patients, appointments, ...options });
  assert.equal(resolve({}).badLink, false);
  assert.equal(resolve({ patientId: 'p2' }).patient.id, 'p2');
  assert.equal(resolve({ appointmentId: 'a1' }).patient.id, 'p1');
  assert.equal(resolve({ appointmentId: 'missing' }).badLink, true);
  assert.equal(resolve({ patientId: 'missing' }).badLink, true);
  assert.equal(resolve({ appointmentId: 'a1', patientId: 'p2' }).badLink, true);
  assert.equal(resolveConsultationContext({ appointments, appointmentId: 'a1' }).badLink, true);
});

test('consultation route is guarded, renders a page and protects unsaved notes', () => {
  const app = read('../src/App.jsx');
  const form = read('../src/components/ConsultationForm.jsx');
  const main = read('../src/main.jsx');
  assert.match(app, /path="consultations\/new" element=\{<RequireCapability capability="consultation:write">/);
  assert.match(main, /createHashRouter/);
  assert.match(form, /useBlocker\(/);
  assert.match(form, /window\.addEventListener\('beforeunload'/);
  assert.match(form, /savingRef\.current/);
  assert.match(form, /p\.id === nextId/);
  assert.doesNotMatch(form, /<Modal/);
});
