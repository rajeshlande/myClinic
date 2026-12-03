import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { workspaceReturnTo } from '../src/lib/workspace-navigation.js';
const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');

test('patient and invoice workspace return paths cannot leave the app', () => {
  assert.equal(workspaceReturnTo('/app/patients/p1'), '/app/patients/p1');
  assert.equal(workspaceReturnTo('/invoice/inv-1', '/app/billing'), '/invoice/inv-1');
  for (const value of ['https://evil.test', '//evil.test', '/app/patients/new', '/app/billing/inv/edit', '/app/../login', null]) assert.equal(workspaceReturnTo(value), '/app/patients');
});

test('patient and invoice editors are routed and capability guarded, not dialogs', () => {
  const app = read('src/App.jsx');
  for (const route of ['patients/new', 'patients/:id/edit']) assert.ok(app.includes(`path="${route}" element={<RequireCapability capability="patient:write">`));
  for (const route of ['billing/new', 'billing/:id/edit']) assert.ok(app.includes(`path="${route}" element={<RequireCapability capability="invoice:create">`));
  for (const file of ['src/components/PatientForm.jsx', 'src/components/InvoiceForm.jsx']) {
    const form = read(file);
    assert.doesNotMatch(form, /<Modal/);
    assert.match(form, /useWorkspaceGuard/);
    assert.match(form, /savingRef\.current/);
  }
});

test('invoice editing keeps recorded payments and refuses totals below them', () => {
  const form = read('src/components/InvoiceForm.jsx');
  assert.match(form, /totals\.total < Number\(invoice\.paid_paise/);
  assert.match(form, /const \{ paid_paise: _paid, \.\.\.editPayload \} = payload/);
  assert.match(form, /store\.update\('invoices', invoice\.id, editPayload\)/);
  assert.match(read('src/pages/InvoiceWorkspace.jsx'), /invoice\.status === 'void'/);
});

test('patient registration continues the token or appointment workflow', () => {
  assert.match(read('src/components/TokenForm.jsx'), /flow: 'token'/);
  assert.match(read('src/components/AppointmentForm.jsx'), /flow: 'appointment'.*appointmentId/);
  assert.match(read('src/pages/PatientWorkspace.jsx'), /resumePatientFlow/);
  assert.match(read('src/components/AppLayout.jsx'), /resumeFlow\.patientId/);
});
