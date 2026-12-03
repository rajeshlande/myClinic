import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
test('appointment, token and clinical history routes are capability guarded', () => {
  const app = read('src/App.jsx');
  for (const [path, capability] of [['appointments/new', 'appointment:write'], ['appointments/:id/edit', 'appointment:write'], ['queue/issue', 'appointment:token'], ['patients/:id/history', 'consultation:read']]) assert.ok(app.includes(`path="${path}" element={<RequireCapability capability="${capability}">`));
});
test('appointment and token editors protect changes and transfer in-progress drafts on registration', () => {
  for (const name of ['AppointmentForm', 'TokenForm']) {
    const form = read(`src/components/${name}.jsx`);
    assert.doesNotMatch(form, /<Modal/);
    assert.match(form, /useWorkspaceGuard/);
    assert.match(form, /onRegister\(.*initialDraft\.current/);
    assert.match(form, /savingRef\.current/);
  }
  assert.match(read('src/pages/PatientWorkspace.jsx'), /baseline: continuation\.baseline/);
});
test('history has an accessible route, no orphaned modal and uses current patient identity', () => {
  const page = read('src/pages/PatientHistory.jsx');
  assert.match(page, /patientVisits\(store\.consultations, patient\.id\)/);
  assert.match(read('src/pages/Consultations.jsx'), /patientHistory\(patient\.id\)/);
  assert.doesNotMatch(read('src/pages/Consultations.jsx'), /className="overlay"/);
});
