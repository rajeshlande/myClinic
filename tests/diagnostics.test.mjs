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
  assert.match(patientWriteLine({ probe: 'missing', writable: true }).text, /missing schema 29/);
  assert.match(patientWriteLine({ probe: 'ready', writable: false, license: { reason: 'trial ended' } }).text, /read-only.*trial ended/);
  assert.match(patientWriteLine({ probe: 'ready', writable: false }).text, /read-only/);
  assert.equal(patientWriteLine({ probe: 'ready', writable: true }).tone, 'ok');
  assert.match(patientWriteLine({ probe: 'unknown', writable: true }).text, /not checked/);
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

test('the tab probes the server instead of guessing, and writes nothing', () => {
  const tab = source('src/components/settings/AboutTab.jsx');
  assert.match(tab, /supabase\.rpc\('app_schema_version'\)/);
  assert.match(tab, /supabase\.rpc\('upsert_patient', \{ p_request_id: null, p_patient: \{\} \}\)/,
    'the probe is a null request id, which the function refuses before writing');
  assert.doesNotMatch(tab, /\.from\('patients'\)/, 'a diagnostic must not touch the table');
  assert.doesNotMatch(tab, /saved_by|clinic\.name|profile\.email/, 'nothing identifying is read for the copy line');
});
