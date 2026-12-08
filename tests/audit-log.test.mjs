import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  AUDIT_COLUMNS, AUDIT_CSV_COLUMNS, auditActionLabel, auditChangeSummary, auditTableLabel,
} from '../src/lib/audit-format.mjs';
import { toCSV } from '../src/lib/csv.mjs';
import { SCHEMA_VERSION } from '../src/lib/version.js';

const schema = readFileSync(new URL('../supabase/schema.sql', import.meta.url), 'utf8');
const section = (() => {
  const start = schema.indexOf('§26 ·');
  const end = schema.indexOf('update public.app_meta', start);
  return start === -1 || end === -1 ? '' : schema.slice(start, end);
})();
const stripped = schema.replace(/--[^\n]*/g, '');

test('schema 26 is where the audit arrived, and the client still ships it', () => {
  assert.ok(SCHEMA_VERSION >= 26, `client schema ${SCHEMA_VERSION} predates the audit log`);
  assert.match(schema, /set schema_version = 26\b/);
  assert.ok(section.length > 1000, '§26 is present in schema.sql');
});

test('every audited table carries an author, and the function sets it', () => {
  for (const table of ['patients', 'appointments', 'consultations', 'invoices', 'staff', 'clinics']) {
    assert.match(section, new RegExp(`alter table public\\.${table} add column if not exists created_by`, 'i'), `${table} has created_by`);
    assert.match(section, new RegExp(`alter table public\\.${table} add column if not exists updated_by`, 'i'), `${table} has updated_by`);
    assert.match(section, new RegExp(`create trigger ${table}_attribution before insert or update on public\\.${table}`, 'i'), `${table} has an attribution trigger`);
    assert.match(section, new RegExp(`create trigger ${table}_audit after insert or update or delete on public\\.${table}`, 'i'), `${table} has an audit trigger`);
  }
});

test('attribution comes from the session, never from the row the client sent', () => {
  const body = section.slice(section.indexOf('create or replace function public.attribution'), section.indexOf('create or replace function public.audit_'));
  // INSERT: only filled when absent, so a client that sends one is not trusted...
  assert.match(body, /if tg_op = 'INSERT' then/i);
  assert.match(body, /if new\.created_by is null then\s*new\.created_by := auth\.uid\(\);/i);
  // ...UPDATE: the author is restored from the old row and the editor recorded separately.
  assert.match(body, /new\.created_by := old\.created_by/i);
  assert.match(body, /new\.updated_by := coalesce\(auth\.uid\(\), old\.updated_by\)/i);
});

test('the log is append-only in the database, not just in the UI', () => {
  assert.match(section, /create table if not exists public\.audit_events/i);
  assert.match(section, /revoke insert, update, delete on public\.audit_events from anon, authenticated/i);
  assert.match(section, /raise exception 'the audit log is append-only' using errcode = '42501'/i);
  assert.match(section, /before update or delete on public\.audit_events/i);
  // And no policy anywhere lets a seat write one.
  assert.doesNotMatch(stripped, /create policy [a-z_]+ on public\.audit_events for (insert|update|delete)/i);
});

test('only the owner reads the log, and only their own clinic', () => {
  assert.match(section, /create policy audit_events_read on public\.audit_events for select/i);
  assert.match(section, /public\.is_clinic_owner\(clinic_id\)/i);
  const trail = section.slice(section.indexOf('create or replace function public.audit_trail'));
  assert.match(trail, /if not public\.is_clinic_owner\(p_clinic\) then\s*raise exception 'only a clinic owner can read the audit log'/i);
  assert.match(trail, /least\(1000,/i, 'the read is bounded');
});

test('clinical text is named in the log but never copied into it', () => {
  const safe = section.slice(section.indexOf('create or replace function public.audit_safe_value'), section.indexOf('create or replace function public.audit_row'));
  // A whitelist, not a blacklist: a column that is not listed is recorded by name only,
  // so a column added later is protected by default rather than leaked by default.
  assert.match(safe, /p_column = any \(array\[/i);
  for (const clinical of ['allergies', 'notes', 'complaint', 'diagnoses', 'advice', 'prescription']) {
    assert.doesNotMatch(safe, new RegExp(`'${clinical}'`, 'i'), `${clinical} must not be whitelisted`);
  }
  // The whitelist does keep the columns a dispute turns on.
  for (const kept of ['status', 'total_paise', 'role', 'archived']) {
    assert.match(safe, new RegExp(`'${kept}'`, 'i'), `${kept} keeps its value`);
  }
});

test('opening a chart is logged by the server, with the seat it verified', () => {
  const fn = section.slice(section.indexOf('create or replace function public.log_chart_open'), section.indexOf('create or replace function public.audit_trail'));
  assert.match(fn, /if not public\.has_role\(p\.clinic_id, array\['owner','doctor','frontdesk'\]\) then\s*return false/i);
  assert.match(fn, /'view', auth\.uid\(\)/i);
  // It is not an invoker-rights function: the caller cannot choose the actor or the clinic.
  assert.match(fn, /security definer/i);
  assert.doesNotMatch(fn, /auth\.uid\(\) is null/i);
});

test('the registry agrees with the file', () => {
  assert.match(section, /'attribution-and-audit'/);
  assert.match(stripped, /update public\.app_meta set schema_version = 26, applied_at = now\(\)/, 'app_meta lands on 26');
});

test('a change reads as a sentence, with values where the server kept them', () => {
  assert.equal(
    auditChangeSummary({ action: 'update', changed: ['total_paise', 'status'], before: { total_paise: 50000, status: 'draft' }, after: { total_paise: 45000, status: 'paid' } }),
    'total: ₹500.00 → ₹450.00 · status: draft → paid',
  );
  assert.equal(auditChangeSummary({ action: 'view' }), 'Viewed the chart');
  assert.equal(auditChangeSummary({ action: 'insert' }), 'Created the record');
  // A clinical change has no values to show, and that is not an error.
  assert.equal(auditChangeSummary({ action: 'update', changed: ['allergies', 'notes'], before: {}, after: {} }), 'allergies · notes');
  // Timestamps are noise on a screen where the row already carries its time.
  assert.equal(
    auditChangeSummary({ action: 'update', changed: ['phone', 'updated_at', 'updated_by'], before: {}, after: {} }),
    'phone',
  );
  // Long lists are trimmed rather than wrapped.
  assert.match(
    auditChangeSummary({ action: 'update', changed: ['a_b', 'c_d', 'e_f', 'g_h', 'i_j'], before: {}, after: {} }),
    /\+2 more$/,
  );
});

test('row shapes survive what the server actually sends', () => {
  // `changed` arrives as jsonb from the RPC and as an array in a test double.
  assert.equal(auditChangeSummary({ changed: { changed: ['status'], before: {}, after: { status: 'paid' } } }), 'status: paid');
  assert.equal(auditChangeSummary({}), 'No field change');
  assert.equal(auditChangeSummary(null), 'No field change');
});

test('labels never fall through to raw column names', () => {
  assert.equal(auditTableLabel('patients'), 'Patient');
  assert.equal(auditTableLabel('consultations'), 'Consultation');
  assert.equal(auditTableLabel('some_new_table'), 'some new table');
  assert.equal(auditActionLabel('insert'), 'Created');
  assert.equal(auditActionLabel('update'), 'Changed');
  assert.equal(auditActionLabel('view'), 'Opened');
  assert.equal(AUDIT_COLUMNS[1], 'actor');
});

test('the export is a real CSV, and the spreadsheet cannot be made to execute', () => {
  const csv = toCSV([
    { at: '2026-12-02T10:00:00.000Z', actor: '=cmd|calc', actor_role: 'owner', table: 'patients', action: 'update', row_id: 'r-1', changed: ['total_paise'], before: { total_paise: 100 }, after: { total_paise: 250 } },
  ], AUDIT_CSV_COLUMNS);
  const [head, row] = csv.split('\n');
  assert.equal(head, 'When,Who,Seat,Record,Action,What changed,Record id');
  assert.match(row, /2026-12-02T10:00:00\.000Z/);
  assert.match(row, /'=cmd\|calc/, 'a formula in a name is neutralised');
  assert.match(row, /Patient,Changed/);
  assert.match(row, /r-1$/);
});
