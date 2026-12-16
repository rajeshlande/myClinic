import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  HISTORY_WINDOW_DAYS, MAX_WINDOW_ROWS, OPEN_APPOINTMENT_STATUSES, OPEN_INVOICE_STATUSES,
  cappedTables, dayBefore, historyFilter, isoDay, mergeWindowRows, olderRange, pruneForCache, reportRange, windowCutoff, windowLabel, withinWindow,
} from '../src/lib/history-window.mjs';
import { readDocument, readPatientRecord, readRange, readsInvoices } from '../src/lib/history-reads.mjs';

/*
 * How much of a clinic's history the browser holds (Phase 5, 1.91.0).
 *
 * WHY. Sign-in read every row a clinic had ever written. Seeding the real
 * `supabase/schema.sql` in PGlite with 900 patients, six consultations a day and three
 * years of activity — the harness behind PERFORMANCE-AUDIT-2026-12-15.md §3 — gives
 *
 *     consultations 9,330 KB · invoices 4,817 KB · appointments 3,745 KB · reminders 941 KB
 *     patients 518 KB · day_closes 24 KB                                  total 18.92 MB
 *
 * and a ninety-day window on the same clinic is 2.89 MB. Half the payload was clinical text
 * no screen was going to open that day.
 *
 * WHAT THESE TESTS HOLD. A date window is only safe for rows whose usefulness ends with
 * their date, and two kinds do not: money still owed, and an appointment that never
 * concluded. Those are the rows a window may not drop, and they are what most of this file
 * is about — the rest holds the two properties that make the window survivable: every
 * screen that needs older rows asks for them on demand, and the offline mirror never keeps
 * what the window excluded.
 */

const DAY = 86400000;
const NOW = new Date(2026, 11, 19);

const store = readFileSync('src/lib/store.jsx', 'utf8');
const pages = {
  Reports: readFileSync('src/pages/Reports.jsx', 'utf8'),
  PatientHistory: readFileSync('src/pages/PatientHistory.jsx', 'utf8'),
  InvoiceView: readFileSync('src/pages/InvoiceView.jsx', 'utf8'),
  PrescriptionView: readFileSync('src/pages/PrescriptionView.jsx', 'utf8'),
};

/** A stub supabase client: records the queries, answers with what a test puts here. */
function stubClient(answer = {}) {
  const calls = [];
  const make = (table) => {
    const query = { table, filters: [], range: [] };
    const chain = {
      select: () => chain,
      eq: (col, val) => { query.filters.push(['eq', col, val]); return chain; },
      gte: (col, val) => { query.range.push(['gte', col, val]); return chain; },
      lte: (col, val) => { query.range.push(['lte', col, val]); return chain; },
      order: (col, opts) => { query.order = [col, opts]; return chain; },
      maybeSingle: () => { calls.push(query); return Promise.resolve(answer.single ?? { data: null, error: null }); },
      then: (resolve, reject) => {
        calls.push(query);
        const reply = answer[table] ?? { data: [], error: null };
        return Promise.resolve(reply).then(resolve, reject);
      },
    };
    return chain;
  };
  return { calls, from: (table) => make(table) };
}

test('the window is ninety days, and says so in words a screen can print', () => {
  assert.equal(HISTORY_WINDOW_DAYS, 90);
  assert.equal(windowLabel(), 'the last 90 days');
  assert.equal(windowCutoff(NOW), isoDay(new Date(NOW.getTime() - 90 * DAY)));
  assert.equal(windowCutoff(NOW), '2026-09-20');
});

test('money still owed never ages out of the window', () => {
  const cutoff = windowCutoff(NOW);
  const old = '2023-01-05';                       // three years back
  for (const status of OPEN_INVOICE_STATUSES) {
    assert.equal(withinWindow('invoices', { status, issued_on: old }, cutoff), true,
      `${status} is still owed, whatever its date`);
  }
  for (const status of ['paid', 'void']) {
    assert.equal(withinWindow('invoices', { status, issued_on: old }, cutoff), false,
      `${status} is finished, so it can age out`);
  }
  assert.equal(withinWindow('invoices', { status: 'paid', issued_on: '2026-12-01' }, cutoff), true);
  assert.deepEqual(OPEN_INVOICE_STATUSES.slice().sort(), ['draft', 'partial', 'unpaid']);
});

test('an appointment that never concluded never ages out, and one that did can', () => {
  const cutoff = windowCutoff(NOW);
  const old = '2023-01-05';
  for (const status of OPEN_APPOINTMENT_STATUSES) {
    assert.equal(withinWindow('appointments', { status, scheduled_on: old }, cutoff), true,
      `${status} is still the desk's problem, whatever its date`);
  }
  for (const status of ['completed', 'cancelled', 'no-show']) {
    assert.equal(withinWindow('appointments', { status, scheduled_on: old }, cutoff), false);
  }
});

test('clinical rows are windowed by their own date and nothing else', () => {
  const cutoff = windowCutoff(NOW);
  assert.equal(withinWindow('consultations', { visited_on: '2026-12-01' }, cutoff), true);
  assert.equal(withinWindow('consultations', { visited_on: '2026-01-01' }, cutoff), false);
  assert.equal(withinWindow('reminders', { logged_on: '2026-01-01' }, cutoff), false);
  assert.equal(withinWindow('day_closes', { closed_on: '2026-12-18' }, cutoff), true);
  // A row with no date at all is not silently kept: it cannot be shown to be in the window.
  assert.equal(withinWindow('consultations', {}, cutoff), false);
  // Tables with no date column are never windowed.
  assert.equal(withinWindow('patients', { created_at: '2020-01-01' }, cutoff), true);
});

test('the filter the store sends is the rule above, per table', () => {
  const cutoff = '2026-09-20';
  assert.equal(historyFilter('consultations', cutoff), 'visited_on.gte.2026-09-20');
  assert.equal(historyFilter('invoices', cutoff),
    'issued_on.gte.2026-09-20,status.in.(draft,unpaid,partial)');
  assert.equal(historyFilter('appointments', cutoff),
    'scheduled_on.gte.2026-09-20,status.in.(booked,checked-in,in-consult)');
  assert.equal(historyFilter('patients', cutoff), null, 'a patient list is never shortened');
  assert.equal(historyFilter('invites', cutoff), null);
});

test('store.jsx windows every dated read at sign-in, and leaves the small tables whole', () => {
  const start = store.indexOf('const readsMoney');
  const end = store.indexOf(']);', start);
  const fanOut = store.slice(start, end);
  for (const table of ['appointments', 'consultations', 'invoices', 'day_closes', 'reminders']) {
    assert.match(fanOut, new RegExp(`historyFilter\\('${table}', cutoff\\)`),
      `${table} is read through the window`);
  }
  for (const table of ['staff', 'patients', 'invites', 'branches', 'staff_branches']) {
    assert.doesNotMatch(fanOut, new RegExp(`from\\('${table}'\\)[^\\n]*historyFilter`),
      `${table} is small and must stay whole`);
  }
  assert.match(fanOut, /const cutoff = windowCutoff\(\);/);
});

test('the browser publishes what it is holding, so a screen can say so', () => {
  assert.match(store, /historyWindow: \{\s*\n\s*days: HISTORY_WINDOW_DAYS,\s*\n\s*since: cutoff,/);
  assert.match(store, /historyWindow: state\.historyWindow \?\? \{ days: HISTORY_WINDOW_DAYS, since: windowCutoff\(\) \}/);
});

test('the offline mirror keeps the window, whatever a page loaded on demand', () => {
  const state = {
    clinic: { id: 'c1' },
    patients: [{ id: 'p1', created_at: '2019-01-01' }],
    consultations: [
      { id: 'new', visited_on: '2026-12-01' },
      { id: 'old', visited_on: '2024-02-02' },
    ],
    appointments: [
      { id: 'missed', scheduled_on: '2024-02-02', status: 'booked' },
      { id: 'done', scheduled_on: '2024-02-02', status: 'completed' },
    ],
    invoices: [
      { id: 'owed', issued_on: '2024-02-02', status: 'partial' },
      { id: 'settled', issued_on: '2024-02-02', status: 'paid' },
    ],
  };
  const pruned = pruneForCache(state, NOW);
  assert.deepEqual(pruned.consultations.map((r) => r.id), ['new']);
  assert.deepEqual(pruned.appointments.map((r) => r.id), ['missed']);
  assert.deepEqual(pruned.invoices.map((r) => r.id), ['owed']);
  assert.equal(pruned.patients.length, 1, 'a returning patient is still found offline');
  assert.equal(pruned.clinic.id, 'c1');
  // every write of the mirror goes through it
  const writes = store.match(/writeCache\([^)]*\)/g) ?? [];
  assert.ok(writes.length >= 3, 'sign-in, flush and licence writes all touch the mirror');
  for (const call of writes) assert.match(call, /pruneForCache\(/, `unpruned mirror write: ${call}`);
});

test('a merge is additive, idempotent, and keeps the order sign-in used', () => {
  const held = [{ id: 'a', visited_on: '2026-12-10' }, { id: 'b', visited_on: '2026-12-01' }];
  const merged = mergeWindowRows(held, [
    { id: 'b', visited_on: '2026-12-01' },            // already here
    { id: 'c', visited_on: '2026-12-15' },            // older than the window, newly fetched
  ], 'consultations');
  assert.deepEqual(merged.map((r) => r.id), ['c', 'a', 'b'], 'newest first, no duplicate');
  assert.equal(mergeWindowRows(held, [], 'consultations'), held, 'nothing added, same array');
  assert.equal(mergeWindowRows(held, [{ id: 'a' }], 'consultations'), held, 'all known, same array');
  assert.deepEqual(
    mergeWindowRows([{ id: 'x', scheduled_on: '2026-12-02' }], [{ id: 'y', scheduled_on: '2026-12-01' }], 'appointments')
      .map((r) => r.id),
    ['y', 'x'], 'appointments are ascending, as sign-in reads them');
});

test('a report asks for its own month and the five before it, and never for the future', () => {
  assert.deepEqual(reportRange('2026-12'), { from: '2026-07-01', to: '2026-12-31' });
  assert.deepEqual(reportRange('2026-03'), { from: '2025-10-01', to: '2026-03-31' });
  assert.deepEqual(reportRange('2024-02'), { from: '2023-09-01', to: '2024-02-29' }, 'a leap year ends on the 29th');
  assert.equal(reportRange('nonsense'), null);
});

test('a report asks only for what the device cannot already answer', () => {
  const window = reportRange('2026-12', 5);          // 2026-07-01 .. 2026-12-31
  assert.deepEqual(olderRange(window, '2026-09-20'), { from: '2026-07-01', to: '2026-09-19' },
    'a six-month trend reaches past a ninety-day window, so only the months before it are fetched');
  assert.equal(olderRange(reportRange('2026-12', 2), '2026-09-20'), null,
    'a report whose whole range is inside the window costs no request');
  assert.equal(olderRange(window, '2026-06-01'), null, 'the window covers every month of it');
  assert.deepEqual(olderRange(reportRange('2026-11', 5), '2026-09-20'),
    { from: '2026-06-01', to: '2026-09-19' }, 'only the part before the window, up to the day before it');
  assert.deepEqual(olderRange(reportRange('2026-06', 5), '2026-09-20'),
    { from: '2026-01-01', to: '2026-06-30' }, 'a wholly old report is asked for in full');
  assert.deepEqual(olderRange(reportRange('2026-01', 5), '2026-09-20'),
    { from: '2025-08-01', to: '2026-01-31' }, 'a wholly old month is asked for in full');
  assert.equal(olderRange(window, null), null, 'no window known, no request invented');
  assert.equal(dayBefore('2026-03-01'), '2026-02-28');
  assert.equal(dayBefore('2024-03-01'), '2024-02-29');
});

test('the reads skip money for a role the policy refuses, and never pay for it', async () => {
  assert.equal(readsInvoices('owner'), true);
  assert.equal(readsInvoices('frontdesk'), true);
  assert.equal(readsInvoices('doctor'), false);

  const client = stubClient();
  await readRange(client, 'c1', { from: '2026-07-01', to: '2026-12-31', role: 'doctor' });
  const tables = client.calls.map((c) => c.table).sort();
  assert.deepEqual(tables, ['appointments', 'consultations'], 'a doctor report never asks for invoices');
  assert.equal(client.calls.some((c) => c.table === 'invoices'), false);

  const client2 = stubClient();
  await readRange(client2, 'c1', { from: '2026-07-01', to: '2026-12-31', role: 'owner' });
  assert.equal(client2.calls.filter((c) => c.table === 'invoices').length, 1);
  for (const call of client2.calls) {
    assert.deepEqual(call.filters[0], ['eq', 'clinic_id', 'c1'], 'a read is always scoped to the clinic');
    assert.equal(call.range.length, 2, 'both ends of the period are sent');
  }
});

test('a failed load is reported, not drawn as an empty clinic', async () => {
  const failing = stubClient({ consultations: { data: null, error: { message: 'network down' } } });
  const range = await readRange(failing, 'c1', { from: '2026-07-01', to: '2026-12-31', role: 'owner' });
  assert.equal(range.error, 'network down');
  assert.equal(range.consultations, 0);

  const record = await readPatientRecord(failing, 'c1', 'p1', { role: 'owner' });
  assert.equal(record.error, 'network down');

  const doc = await readDocument(stubClient({ single: { data: null, error: { message: 'nope' } } }), 'c1', 'invoices', 'i1');
  assert.equal(doc.error, 'nope');
  assert.equal(doc.row, null);
});

test('a patient record is read without a date bound, and a document by id', async () => {
  const client = stubClient({ consultations: { data: [{ id: 'v1' }], error: null } });
  const record = await readPatientRecord(client, 'c1', 'p1', { role: 'owner' });
  assert.equal(record.consultations, 1);
  const consult = client.calls.find((c) => c.table === 'consultations');
  assert.deepEqual(consult.filters, [['eq', 'clinic_id', 'c1'], ['eq', 'patient_id', 'p1']]);
  assert.equal(consult.range.length, 0, 'no window: the whole record is the point');
  assert.deepEqual(consult.order, ['visited_on', { ascending: false }]);

  const single = stubClient({ single: { data: { id: 'i1', number: 'INV-1' }, error: null } });
  const doc = await readDocument(single, 'c1', 'invoices', 'i1');
  assert.equal(doc.row.number, 'INV-1');
  assert.deepEqual(single.calls[0].filters, [['eq', 'clinic_id', 'c1'], ['eq', 'id', 'i1']]);
});

test('every screen that can outlive the window asks for what it is missing', () => {
  assert.match(pages.Reports, /store\.loadRange\(/, 'a report fetches the months it draws');
  assert.match(pages.Reports, /reportRange/, 'and the range comes from the shared rule');
  assert.match(pages.Reports, /could not be loaded from the server/, 'and says so when the server refuses');
  assert.match(pages.PatientHistory, /store\.loadPatientHistory\(/, 'a clinical record is the whole record');
  assert.match(pages.InvoiceView, /store\.loadInvoice\(/, 'a bill opened from an old link is fetched by id');
  assert.match(pages.PrescriptionView, /store\.loadConsultation\(/, 'and so is a prescription');
  for (const [name, src] of Object.entries(pages)) {
    assert.doesNotMatch(src, /supabase\.from\(/, `${name} must not query the database itself`);
  }
});

test('every windowed read has a ceiling, and a table that hits it is named', () => {
  for (const table of ['appointments', 'consultations', 'invoices', 'day_closes', 'reminders']) {
    assert.ok(MAX_WINDOW_ROWS[table] >= 4000, `${table} ceiling is a backstop, not a page size`);
    assert.match(store, new RegExp(`historyFilter\\('${table}', cutoff\\)[^\\n]*\\.limit\\(MAX_WINDOW_ROWS\\.${table}\\)`),
      `${table} is capped`);
  }
  const atCeiling = { data: new Array(MAX_WINDOW_ROWS.invoices).fill({}) };
  const below = { data: new Array(10).fill({}) };
  assert.deepEqual(cappedTables([['invoices', atCeiling], ['reminders', below]]), ['invoices']);
  assert.match(store, /capped: cappedTables\(/);
  assert.match(pages.Reports, /historyWindow\?\.capped/, 'a report over a capped table says so');
});

test('the provider exposes the readers, and nothing reads older history any other way', () => {
  assert.match(store, /loadRange, loadPatientHistory, loadInvoice, loadConsultation,/);
  assert.match(store, /import \{ readDocument, readPatientRecord, readRange \} from '\.\/history-reads\.mjs';/);
  assert.doesNotMatch(store, /\.range\(\d/, 'a window is a date bound, not an offset page');
  // The store keeps its line budget: the reads live in their own module.
  assert.ok(store.split('\n').length <= 1300, 'store.jsx must stay inside the line budget');
});
