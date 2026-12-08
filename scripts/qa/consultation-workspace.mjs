// Optional browser workflow regression; fictional demo data and disposable contexts only.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { today } from '../../src/lib/dates.mjs';
const moduleName = process.env.MYCLINIC_PLAYWRIGHT ? pathToFileURL(path.resolve(process.env.MYCLINIC_PLAYWRIGHT)).href : 'playwright';
const { chromium, firefox, webkit } = await import(moduleName);
const engineName = process.env.MYCLINIC_QA_ENGINE || 'chromium';
const engine = { chromium, firefox, webkit }[engineName];
assert.ok(engine, `Unknown browser engine: ${engineName}`);
const base = new URL(process.env.MYCLINIC_QA_URL || 'http://localhost:5173');
if (base.protocol !== 'http:' || !['localhost', '127.0.0.1', '[::1]'].includes(base.hostname)) throw new Error('Use an unconfigured demo server on loopback only.');
const b = await engine.launch();
console.log(`${engineName} ${b.version()}: fictional consultation workflow`);
const initial = await b.newPage();
await initial.goto(`${base.origin}/#/app/dashboard`, { waitUntil: 'networkidle' });
const baseSeed = await initial.evaluate(() => JSON.parse(localStorage.getItem('myclinic.demo.v1')));
await initial.close();
assert.equal(baseSeed?.mode, 'demo', 'Never run this on a live clinic.');

function fixture({ status = 'in-consult', role = 'owner' } = {}) {
  const s = structuredClone(baseSeed);
  const patient = structuredClone(s.patients[0]);
  const duplicate = structuredClone(patient);
  patient.id = 'qa-patient-1'; patient.code = 'QA-001'; patient.full_name = 'Fictional Same Name';
  duplicate.id = 'qa-patient-2'; duplicate.code = 'QA-002'; duplicate.full_name = 'Fictional Same Name';
  patient.allergies = ''; duplicate.allergies = '';
  s.patients = [patient, duplicate, ...s.patients];
  if (role !== 'owner') {
    for (const staff of s.staff) if (staff.role === 'owner') staff.role = role;
    s.staff[0].role = role;
  }
  const appointment = structuredClone(s.appointments[0]);
  appointment.id = 'qa-workspace-appointment'; appointment.patient_id = duplicate.id;
  appointment.doctor_id = s.staff.find((staff) => staff.role !== 'frontdesk')?.id ?? s.staff[0].id;
  appointment.scheduled_on = today(); appointment.scheduled_at = '10:00';
  appointment.status = status; appointment.reason = 'Fictional workspace reason'; appointment.token_no = 77;
  s.appointments = [appointment];
  return s;
}
async function makePage(seed, width = 1440) {
  const context = await b.newContext({ viewport: { width, height: 900 } });
  await context.addInitScript((value) => {
    if (!localStorage.getItem('myclinic.demo.v1')) localStorage.setItem('myclinic.demo.v1', JSON.stringify(value));
  }, seed);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  return { context, page, errors };
}
async function state(page) { return page.evaluate(() => JSON.parse(localStorage.getItem('myclinic.demo.v1'))); }
async function assertWorkspace(page, { linked = true } = {}) {
  await page.locator('.consultation-workspace').waitFor();
  assert.equal(await page.getByRole('heading', { name: 'Consultation notes', exact: true }).count(), 1);
  assert.equal(await page.getByRole('dialog').count(), 0);
  assert.match(await page.locator('.consultation-workspace-head p').innerText(), /QA-002/);
  assert.equal(await page.getByLabel('Presenting complaint *').inputValue(), linked ? 'Fictional workspace reason' : '');
  assert.equal(new URL(page.url()).hash.includes('appointment=qa-workspace-appointment'), linked);
  assert.equal(await page.locator('.topbar [aria-label="Branch view"]').isDisabled(), true);
}

// Appointment entry points retain explicit appointment context. The patient chart
// retains the patient but must not guess an appointment.
for (const source of ['dashboard', 'queue', 'appointments', 'consultations', 'patient']) {
  const { context, page, errors } = await makePage(fixture({ status: source === 'patient' ? 'checked-in' : 'in-consult' }));
  if (source === 'patient') {
    await page.goto(`${base.origin}/#/app/patients/qa-patient-2`, { waitUntil: 'networkidle' });
    await page.getByRole('button', { name: 'New consultation', exact: true }).click();
  } else {
    await page.goto(`${base.origin}/#/app/${source}`, { waitUntil: 'networkidle' });
    if (source === 'dashboard') await page.locator('tbody tr').filter({ hasText: 'Fictional Same Name' }).getByRole('button', { name: 'Write notes', exact: true }).click();
    if (source === 'queue') await page.getByRole('button', { name: 'Consult T-77' }).click();
    if (source === 'appointments') {
      await page.getByRole('tab', { name: 'List', exact: true }).click();
      await page.locator('[aria-label="Appointments"] tbody tr').filter({ hasText: 'Fictional Same Name' }).getByRole('button', { name: 'Write notes', exact: true }).click();
    }
    if (source === 'consultations') await page.locator('.panel-list tbody tr').filter({ hasText: 'Fictional Same Name' }).getByRole('button', { name: 'Write notes', exact: true }).click();
  }
  await assertWorkspace(page, { linked: source !== 'patient' });
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  assert.match(page.url(), new RegExp(`#/app/${source === 'patient' ? 'patients/qa-patient-2' : source}$`));
  assert.deepEqual(errors, []);
  await context.close();
  console.log(`${source}: correct patient${source === 'patient' ? ', no guessed appointment' : '/appointment'} and return PASS`);
}

// A dirty route must remain open after rejected link, Back and unload navigation.
{
  const { context, page, errors } = await makePage(fixture());
  await page.goto(`${base.origin}/#/app/consultations`, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'New consultation', exact: true }).first().click();
  await page.getByLabel('Patient *').selectOption('qa-patient-2');
  await page.getByLabel('Presenting complaint *').fill('Fictional unsaved note');
  for (const action of ['sidebar', 'back']) {
    const dialog = page.waitForEvent('dialog');
    if (action === 'sidebar') await page.getByRole('link', { name: 'Patients', exact: true }).first().click();
    else page.goBack({ waitUntil: 'commit' }).catch(() => {});
    const prompt = await dialog;
    assert.match(prompt.message(), /unsaved consultation notes/i);
    await prompt.dismiss();
    await page.waitForTimeout(250);
    assert.match(page.url(), /\/consultations\/new/);
    assert.equal(await page.getByLabel('Presenting complaint *').inputValue(), 'Fictional unsaved note');
  }
  const unloading = await page.evaluate(() => {
    const event = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  });
  assert.equal(unloading, true);
  // Native reload prompting was directly observed in Chromium only; headless
  // Firefox/WebKit may suppress beforeunload dialogs and are not proof of it.
  if (engineName === 'chromium') {
    const unloadDialog = page.waitForEvent('dialog');
    const reload = page.reload({ waitUntil: 'commit', timeout: 5000 }).catch(() => null);
    const unloadPrompt = await unloadDialog;
    assert.equal(unloadPrompt.type(), 'beforeunload');
    await unloadPrompt.dismiss();
    await reload;
    assert.equal(await page.getByLabel('Presenting complaint *').inputValue(), 'Fictional unsaved note');
  }
  let dialog = page.waitForEvent('dialog');
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  let prompt = await dialog; await prompt.dismiss();
  assert.equal(await page.getByLabel('Presenting complaint *').inputValue(), 'Fictional unsaved note');
  dialog = page.waitForEvent('dialog');
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  prompt = await dialog; await prompt.accept();
  await page.waitForURL('**/#/app/consultations');
  assert.deepEqual(errors, []);
  await context.close();
  console.log('dirty navigation and beforeunload guard PASS');
}

// Duplicate names must select by ID. Switching a dirty note asks before clearing it.
{
  const { context, page, errors } = await makePage(fixture());
  await page.goto(`${base.origin}/#/app/consultations/new`, { waitUntil: 'networkidle' });
  await page.getByLabel('Patient *').selectOption('qa-patient-2');
  await page.getByLabel('Presenting complaint *').fill('Fictional duplicate-name note');
  let dialog = page.waitForEvent('dialog');
  const change = page.getByLabel('Patient *').selectOption('qa-patient-1');
  let prompt = await dialog; await prompt.dismiss(); await change;
  assert.match(await page.locator('.consultation-workspace-head p').innerText(), /QA-002/);
  assert.equal(await page.getByLabel('Patient *').inputValue(), 'qa-patient-2');
  assert.equal(await page.getByLabel('Presenting complaint *').inputValue(), 'Fictional duplicate-name note');
  dialog = page.waitForEvent('dialog');
  const change2 = page.getByLabel('Patient *').selectOption('qa-patient-1');
  prompt = await dialog; await prompt.accept(); await change2;
  assert.match(await page.locator('.consultation-workspace-head p').innerText(), /QA-001/);
  assert.equal(await page.getByLabel('Presenting complaint *').inputValue(), '');
  await page.getByLabel('Patient *').selectOption('qa-patient-2');
  await page.getByLabel('Presenting complaint *').fill('Fictional unique selection save');
  await page.getByRole('button', { name: 'Save notes', exact: true }).click();
  await page.getByRole('dialog', { name: 'Visit saved — what next?' }).waitFor();
  const records = (await state(page)).consultations.filter((visit) => visit.complaint === 'Fictional unique selection save');
  assert.equal(records.length, 1);
  assert.equal(records[0].patient_id, 'qa-patient-2');
  assert.deepEqual(errors, []);
  await context.close();
  console.log('duplicate-name patient selection, patient switch and Save notes PASS');
}

// Invalid dose patterns and high-severity alerts must still block a save.
{
  const { context, page, errors } = await makePage(fixture());
  await page.goto(`${base.origin}/#/app/consultations/new`, { waitUntil: 'networkidle' });
  await page.getByLabel('Patient *').selectOption('qa-patient-2');
  await page.getByLabel('Presenting complaint *').fill('Fictional safety verification');
  await page.getByLabel('Medicine 1', { exact: true }).fill('Fictional Duplicate Medicine');
  await page.getByRole('button', { name: 'Add drug', exact: true }).click();
  await page.getByLabel('Medicine 2', { exact: true }).fill('Fictional Duplicate Medicine');
  await page.getByText('Same molecule prescribed twice').waitFor();
  await page.getByRole('button', { name: 'Save notes', exact: true }).click();
  assert.equal((await state(page)).consultations.filter((v) => v.complaint === 'Fictional safety verification').length, 0);
  await page.getByLabel('I have reviewed this and want to prescribe anyway (recorded)').check();
  await page.getByLabel('Dose pattern for drug 1, morning-afternoon-night').fill('1-x-1');
  await page.getByRole('button', { name: 'Save notes', exact: true }).click();
  assert.match(await page.locator('.consultation-workspace').innerText(), /write the dose pattern as 1-0-1/i);
  assert.equal((await state(page)).consultations.filter((v) => v.complaint === 'Fictional safety verification').length, 0);
  await page.getByLabel('Dose pattern for drug 1, morning-afternoon-night').fill('1-0-1');
  await page.getByRole('button', { name: 'Save notes', exact: true }).click();
  await page.getByRole('dialog', { name: 'Visit saved — what next?' }).waitFor();
  const visits = (await state(page)).consultations.filter((v) => v.complaint === 'Fictional safety verification');
  assert.equal(visits.length, 1);
  assert.equal(visits[0].prescription[0].pattern, '1-0-1');
  assert.ok(visits[0].rx_safety.acknowledged.some((id) => id.startsWith('duplicate-salt:')));
  assert.deepEqual(errors, []); await context.close();
  console.log('prescription dose-pattern and safety acknowledgement guards PASS');
}

// Keyboard shortcut saves without raising an invoice.
{
  const { context, page, errors } = await makePage(fixture());
  await page.goto(`${base.origin}/#/app/consultations/new`, { waitUntil: 'networkidle' });
  await page.getByLabel('Patient *').selectOption('qa-patient-2');
  await page.getByLabel('Presenting complaint *').fill('Fictional keyboard save');
  const priorInvoices = (await state(page)).invoices.length;
  await page.getByLabel('Presenting complaint *').press('Control+Enter');
  await page.getByRole('dialog', { name: 'Visit saved — what next?' }).waitFor();
  const s = await state(page);
  assert.equal(s.consultations.filter((v) => v.complaint === 'Fictional keyboard save').length, 1);
  assert.equal(s.invoices.length, priorInvoices);
  assert.deepEqual(errors, []); await context.close();
  console.log('Ctrl+Enter saves notes without billing PASS');
}

// Save & bill retains the appointment link, completion and exact invoice linkage.
{
  const { context, page, errors } = await makePage(fixture());
  await page.goto(`${base.origin}/#/app/consultations`, { waitUntil: 'networkidle' });
  await page.locator('.panel-list tbody tr').filter({ hasText: 'Fictional Same Name' }).getByRole('button', { name: 'Write notes', exact: true }).click();
  await assertWorkspace(page);
  await page.getByLabel('Presenting complaint *').fill('Fictional saved and billed note');
  await page.getByRole('button', { name: /Save & bill/ }).click();
  await page.getByRole('dialog', { name: 'Visit saved — what next?' }).waitFor();
  const s = await state(page);
  const visits = s.consultations.filter((v) => v.complaint === 'Fictional saved and billed note');
  const invoices = s.invoices.filter((v) => v.appointment_id === 'qa-workspace-appointment');
  assert.equal(visits.length, 1); assert.equal(visits[0].patient_id, 'qa-patient-2');
  assert.equal(visits[0].appointment_id, 'qa-workspace-appointment');
  assert.equal(s.appointments.find((a) => a.id === 'qa-workspace-appointment').status, 'completed');
  assert.equal(invoices.length, 1); assert.equal(invoices[0].patient_id, 'qa-patient-2');
  await page.getByRole('dialog').getByRole('button', { name: 'Done', exact: true }).click();
  assert.equal(await page.getByRole('heading', { name: 'Consultation saved', exact: true }).isVisible(), true);
  assert.equal(await page.getByRole('button', { name: 'Save notes', exact: true }).count(), 0);
  await page.getByRole('button', { name: 'Return', exact: true }).click();
  await page.waitForURL('**/#/app/consultations');
  assert.deepEqual(errors, []);
  await context.close();
  console.log('Save & bill, linked appointment and next steps PASS');
}

// Invalid links must not open a note for the wrong patient.
for (const query of ['appointment=missing', 'patient=missing', 'appointment=qa-workspace-appointment&patient=qa-patient-1']) {
  const { context, page, errors } = await makePage(fixture());
  await page.goto(`${base.origin}/#/app/consultations/new?${query}`, { waitUntil: 'networkidle' });
  assert.equal(await page.getByText('Consultation could not be opened').isVisible(), true);
  assert.equal(await page.locator('.consultation-workspace').count(), 0);
  assert.deepEqual(errors, []); await context.close();
}
console.log('invalid and mismatched links fail closed PASS');

// Role guard: front desk cannot author, and doctors cannot raise bills.
for (const role of ['frontdesk', 'doctor']) {
  const { context, page, errors } = await makePage(fixture({ role }));
  await page.goto(`${base.origin}/#/app/consultations/new`, { waitUntil: 'networkidle' });
  if (role === 'frontdesk') {
    await page.waitForURL('**/#/app/queue');
    assert.equal(await page.locator('.consultation-workspace').count(), 0);
    assert.equal(await page.getByRole('button', { name: 'Consult T-77' }).count(), 0);
    await page.goto(`${base.origin}/#/app/dashboard`, { waitUntil: 'networkidle' });
    assert.equal(await page.getByRole('button', { name: 'Write notes', exact: true }).count(), 0);
    await page.goto(`${base.origin}/#/app/appointments`, { waitUntil: 'networkidle' });
    assert.equal(await page.getByRole('button', { name: 'Write notes', exact: true }).count(), 0);
    await page.goto(`${base.origin}/#/app/patients/qa-patient-2`, { waitUntil: 'networkidle' });
    assert.equal(await page.getByRole('button', { name: 'New consultation', exact: true }).count(), 0);
  } else {
    assert.equal(await page.getByRole('button', { name: 'Save notes', exact: true }).count(), 1);
    assert.equal(await page.getByRole('button', { name: /Save & bill/ }).count(), 0);
  }
  assert.deepEqual(errors, []); await context.close();
  console.log(`${role} role guard PASS`);
}

// Narrow layout and scoped accessibility scan, if axe is installed separately.
for (const width of [390, 1440]) {
  const { context, page, errors } = await makePage(fixture(), width);
  await page.goto(`${base.origin}/#/app/consultations/new`, { waitUntil: 'networkidle' });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  if (process.env.MYCLINIC_AXE_JS) {
    // Runtime.evaluate, not addScriptTag — see the CSP note in src/lib/csp.mjs.
    await page.evaluate(fs.readFileSync(process.env.MYCLINIC_AXE_JS, 'utf8'));
    const violations = await page.evaluate(async () => (await window.axe.run('.consultation-workspace', { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] } })).violations.map((v) => ({ id: v.id, targets: v.nodes.map((n) => n.target) })));
    assert.deepEqual(violations, [], `accessibility at ${width}px`);
  }
  assert.deepEqual(errors, []); await context.close();
  console.log(`${width}px workspace layout${process.env.MYCLINIC_AXE_JS ? ' and scoped axe' : ''} PASS`);
}
await b.close();
