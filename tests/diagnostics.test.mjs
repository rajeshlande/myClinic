import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { diagnosticText, patientWriteLine, schemaLine } from '../src/lib/diagnostics.mjs';
import { APP_VERSION, SCHEMA_VERSION, schemaStatus } from '../src/lib/version.js';

const source = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

test('the schema line says what to do about being behind', () => {
  const match = schemaLine(schemaStatus(SCHEMA_VERSION));
  assert.equal(match.tone, 'ok');
  assert.match(match.text, new RegExp(`up to date`));

  // The failure this whole tab exists for: a build that is newer than the database.
  const behind = schemaLine(schemaStatus(SCHEMA_VERSION - 1));
  assert.equal(behind.tone, 'bad');
  assert.match(behind.text, /paste supabase\/schema\.sql/);
  assert.match(behind.text, new RegExp(`${SCHEMA_VERSION - 1}.*${SCHEMA_VERSION}`));

  const ahead = schemaLine(schemaStatus(SCHEMA_VERSION + 1));
  assert.equal(ahead.tone, 'warn');
  assert.match(ahead.text, /reload/i);

  const unknown = schemaLine({ state: 'unknown', server: null, client: SCHEMA_VERSION });
  assert.equal(unknown.tone, 'warn');
  assert.match(unknown.text, /not reachable/i);
});

test('the write line distinguishes "no schema" from "no licence"', () => {
  // The two failures look identical from the desk and need opposite fixes.
  assert.match(patientWriteLine({ server: 28, client: 30, writable: true }).text, /schema 29/);
  assert.match(patientWriteLine({ server: 30, client: 30, writable: false, license: { reason: 'trial ended' } }).text, /read-only.*trial ended/);
  assert.match(patientWriteLine({ server: 30, client: 30, writable: false }).text, /read-only/);
  assert.equal(patientWriteLine({ server: 30, client: 30, writable: true }).tone, 'ok');
  assert.match(patientWriteLine({ server: null, client: 30, writable: true }).text, /not checked/);
  // A database without the function must not be reported as a licence problem: the fix order differs.
  assert.match(patientWriteLine({ server: 27, client: 30, writable: false }).text, /schema 29/);
});

test('the About tab raises no error of its own', () => {
  // 1.48.1: the tab used to call `upsert_patient()` with a null request id to discover whether the
  // function existed, which is a real 400 in the console on a page whose job is reassurance. An
  // owner read that 400 as a failed patient save and reported it as one.
  const tab = source('src/components/settings/AboutTab.jsx');
  assert.doesNotMatch(tab, /rpc\('upsert_patient'/);
  assert.doesNotMatch(tab, /setProbe/);
  // It still reads the two facts it shows, and one of them is the schema the server reports.
  assert.match(tab, /rpc\('app_schema_version'\)/);
  assert.match(tab, /patientWriteLine\(\{/);
});

test('the copied line carries no clinic, patient or email', () => {
  const line = diagnosticText({
    appVersion: APP_VERSION,
    buildId: 'abc1234',
    schema: schemaLine(schemaStatus(SCHEMA_VERSION)),
    patient: patientWriteLine({ probe: 'ready', writable: true }),
  });
  assert.match(line, new RegExp(`myClinic ${APP_VERSION.replace(/\./g, '\\.')}`));
  assert.match(line, /Database schema/);
  assert.match(line, /Patient records/);
  // A support string that carries a patient name would be a data leak with a copy button.
  assert.doesNotMatch(line, /@/, 'no email address');
  assert.doesNotMatch(line, /clinic_id|patient_id|supabase\.co/i);
});

test('the tab reads the server instead of guessing, and writes nothing', () => {
  const tab = source('src/components/settings/AboutTab.jsx');
  assert.match(tab, /supabase\.rpc\('app_schema_version'\)/);
  // 1.48.1 replaced the `upsert_patient(null, {})` probe — which answered "does it exist?" with a
  // real 400 — with facts the page already has: the schema version and the store's licence gate.
  // The ratchet now reads the other way: a diagnostic that is *expected to fail* is a diagnostic
  // that will be misreported, so this page may not call a write function at all.
  assert.doesNotMatch(tab, /supabase\.rpc\('upsert_patient'/);
  assert.doesNotMatch(tab, /supabase\.rpc\('issue_token/);
  assert.doesNotMatch(tab, /\.from\('patients'\)/, 'a diagnostic must not touch the table');
  assert.doesNotMatch(tab, /saved_by|clinic\.name|profile\.email/, 'nothing identifying is read for the copy line');
});
