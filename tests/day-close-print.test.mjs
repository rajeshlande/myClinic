import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { REPORT_STATE, dayCloseReport } from '../src/lib/day-close-report.mjs';

/*
 * The day close, on paper.
 *
 * A screen can be wrong and be corrected on the next poll. A sheet of paper cannot: it is signed,
 * filed, and read months later by somebody who was not there. Three things follow from that, and
 * they are what this file holds.
 *
 *   1. **A closed day prints the snapshot.** Not today's figures, not a re-computation — the row.
 *      Anything else turns an audit trail into a guess that looks tidy.
 *   2. **A day that is not a record says so on the paper**, in a band, before the figures, in words
 *      that survive a monochrome printer. An open day is a DRAFT; a day whose snapshot cannot be
 *      verified prints no numbers at all; a live workspace prints the same refusal the screen shows.
 *   3. **No patient is on this sheet.** Counts and amounts, never a name — the same rule the wall in
 *      the waiting room follows, for a different reason: paper is read by whoever is nearest to it,
 *      and this one is carried to an accountant.
 */

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const read = (rel) => readFileSync(join(root, rel), 'utf8');

const ISO = '2026-12-02';

/** An open day as the screen computes it (`dayTotals` + `collectionsFor` + `closeVariance`). */
function openDay({ collected = 300000, cash = 100000 } = {}) {
  const byMethod = {
    rows: [
      { method: 'cash', label: 'Cash', count: 2, amount: cash },
      { method: 'upi', label: 'UPI', count: 1, amount: collected - cash },
    ],
    used: [], count: 3, total: collected, cash, complete: true, average: Math.round(collected / 3),
  };
  return {
    currentTotals: {
      iso: ISO, billed: 500000, collected, collectedOnIssued: collected, balanceToday: 0, openToday: 0,
      invoices: 4, cash, byMethod, dues: 0, duesCount: 0,
      visits: 6, appointments: 7, seen: 6, noShows: 1, cancelled: 0, newPatients: 2,
    },
    money: byMethod,
    variance: { expected: cash, counted: cash, variance: 0, state: 'match', label: 'Drawer matches' },
  };
}

/** A closed day as schema 34 writes it: the ledger's snapshot, version 3. */
function ledgerClose({ collected = 250000, cash = 150000, counted = 150000, note = '' } = {}) {
  return {
    id: 'close-1',
    closed_on: ISO,
    status: 'closed',
    closed_at: `${ISO}T18:40:00.000Z`,
    counted_cash_paise: counted,
    expected_cash_paise: cash,
    variance_paise: counted === null ? null : counted - cash,
    note,
    totals: {
      snapshotVersion: 3, source: 'ledger', iso: ISO,
      billed: 400000, collected, cash, reversed: 0, collectedAfterClose: 0,
      invoices: 3, visits: 5, appointments: 6, noShows: 1, newPatients: 1,
      byMethod: [
        { method: 'cash', count: 2, amount: cash },
        { method: 'card', count: 1, amount: collected - cash },
      ],
    },
  };
}

const base = { clinic: { name: 'Sunrise Clinic' }, branchLabel: 'Panvel', iso: ISO, today: ISO, mode: 'demo' };

/* ------------------------------------------------------------------ what a closed day prints */

test("a closed day prints the snapshot, not what today's records would say", () => {
  const current = openDay({ collected: 999999 });
  const report = dayCloseReport({ ...base, close: ledgerClose(), ...current });
  assert.equal(report.state, REPORT_STATE.CLOSED);
  assert.equal(report.record, true);
  const collected = report.headline.find((h) => h.label === 'Collected');
  assert.equal(collected.value, 250000, 'the row is the record — current invoices must not move a printed figure');
  assert.notEqual(collected.value, 999999);
});

test('and says where the figures came from, because "computed by the database" and "saved" are not the same claim', () => {
  const report = dayCloseReport({ ...base, close: ledgerClose() });
  const source = report.facts.find((f) => f.label === 'Figures');
  assert.match(source.value, /saved at close, computed by the database/);
});

test('the method table adds up to the collected total, which is the one thing an accountant checks', () => {
  const report = dayCloseReport({ ...base, close: ledgerClose({ collected: 250000, cash: 150000 }) });
  assert.equal(report.methods.total.amount, 250000);
  assert.equal(report.methods.total.count, 3);
  assert.equal(report.methods.rows.length, 2);
  assert.equal(report.methods.rows.reduce((sum, r) => sum + r.amount, 0), 250000);
});

test('a ledger close has no dues line, because a live balance is a later question', () => {
  const report = dayCloseReport({ ...base, close: ledgerClose() });
  assert.ok(!report.headline.some((h) => /dues/i.test(h.label)), 'no invented zero');
  assert.equal(report.headline.length, 3);
});

test('the drawer prints expected, counted and the difference, with the sentence for whichever it is', () => {
  const short = dayCloseReport({ ...base, close: ledgerClose({ cash: 150000, counted: 145000 }) });
  assert.equal(short.cash.expected, 150000);
  assert.equal(short.cash.counted, 145000);
  assert.equal(short.cash.variance, -5000);
  assert.equal(short.cash.state, 'short');

  const uncounted = dayCloseReport({ ...base, close: ledgerClose({ counted: null }) });
  assert.equal(uncounted.cash.state, 'uncounted');
  assert.equal(uncounted.cash.counted, null, 'a drawer nobody counted is not a zero');
});

test('a browser-computed (v2) snapshot is printed as the record, and labelled as one', () => {
  const close = {
    closed_on: ISO, status: 'closed', closed_at: `${ISO}T18:00:00.000Z`,
    counted_cash_paise: 100000, expected_cash_paise: 100000, variance_paise: 0, note: 'late card',
    totals: {
      snapshotVersion: 2, iso: ISO, cancelled: 0, billed: 300000, collected: 200000, collectedOnIssued: 200000,
      balanceToday: 0, openToday: 0, invoices: 2, cash: 100000, dues: 40000, duesCount: 1,
      visits: 4, newPatients: 1, appointments: 4, seen: 4, noShows: 0,
      byMethod: [{ method: 'cash', label: 'Cash', count: 1, amount: 100000 }, { method: 'upi', label: 'UPI', count: 1, amount: 100000 }],
    },
  };
  const report = dayCloseReport({ ...base, close });
  assert.equal(report.state, REPORT_STATE.CLOSED);
  assert.equal(report.note, 'late card', 'the note written at the closure travels with it');
  assert.ok(report.warnings.some((w) => /computed by the app in the browser/.test(w.text)),
    'a v2 close is still the record, but it is not a ledger figure and the paper says so');
  assert.match(report.facts.find((f) => f.label === 'Figures').value, /^saved at close$/);
  assert.ok(report.headline.some((h) => h.label === 'Dues at close'), 'a v2 close did record dues');
});

test('a reopened day prints the figures that were saved, and says the day is open again', () => {
  const close = { ...ledgerClose(), status: 'reopened' };
  const report = dayCloseReport({ ...base, close });
  assert.equal(report.state, REPORT_STATE.REOPENED);
  assert.equal(report.record, true);
  assert.ok(report.warnings.some((w) => /reopened/.test(w.text)));
});

/* ------------------------------------------------------------------ what a day that is not a record prints */

test('an open day prints a DRAFT and says the figures will move', () => {
  const report = dayCloseReport({ ...base, ...openDay() });
  assert.equal(report.state, REPORT_STATE.OPEN);
  assert.equal(report.record, false);
  assert.ok(report.warnings.some((w) => w.tone === 'warn' && /Not closed yet/.test(w.text)));
  assert.equal(report.headline.find((h) => h.label === 'Collected').value, 300000);
  assert.ok(report.headline.some((h) => h.label === 'Current dues'), 'an open day labels dues as current, not as-at-close');
  assert.deepEqual(report.signatures, ['Prepared by'], 'one line to sign when nothing was closed');
});

test('an incomplete payment history prints no figures, because the screen will not copy them either', () => {
  // The screen disables copy and export here — there is nothing to reconcile against. Paper is more
  // final than a screen, so the sheet refuses too, and says why rather than printing a smaller number.
  const day = openDay();
  day.money = { ...day.money, complete: false };
  const report = dayCloseReport({ ...base, ...day });
  assert.equal(report.state, REPORT_STATE.INCOMPLETE);
  assert.equal(report.headline.length, 0);
  assert.match(report.blockedText, /payment history is incomplete/);
  assert.match(report.blockedText, /Complete the payment record and print it again/);
});

test('a closed day is unaffected: the snapshot was computed when the history was complete', () => {
  const day = openDay();
  day.money = { ...day.money, complete: false };
  const report = dayCloseReport({ ...base, ...day, close: ledgerClose() });
  assert.equal(report.state, REPORT_STATE.CLOSED);
  assert.ok(report.headline.length > 0);
});

test('a saved close whose own numbers disagree prints no figures at all', () => {
  const close = ledgerClose();
  close.totals.byMethod = [{ method: 'cash', count: 1, amount: 1000 }]; // no longer adds up to `collected`
  const report = dayCloseReport({ ...base, close, ...openDay() });
  assert.equal(report.state, REPORT_STATE.UNREADABLE);
  assert.equal(report.headline.length, 0);
  assert.equal(report.methods.rows.length, 0);
  assert.match(report.blockedText, /incomplete or inconsistent/);
  assert.match(report.blockedText, /no current figures have been substituted/);
});

test('a live workspace prints the sentence the screen shows and no numbers', () => {
  const report = dayCloseReport({ ...base, mode: 'live', ...openDay() });
  assert.equal(report.state, REPORT_STATE.LIVE);
  assert.equal(report.headline.length, 0);
  assert.match(report.blockedText, /unavailable until accounting is server-confirmed/);
  assert.equal(report.demo, false);
});

test('an open day in the past is refused, because it would be a reconstruction wearing a signature', () => {
  const report = dayCloseReport({ ...base, today: '2026-12-03', ...openDay() });
  assert.equal(report.state, REPORT_STATE.HISTORICAL);
  assert.equal(report.headline.length, 0);
  assert.match(report.blockedText, /reconstructed from current records/);
});

test('a closed day in the past is not historical — it is the record, which is the whole point', () => {
  const report = dayCloseReport({ ...base, today: '2027-01-15', close: ledgerClose() });
  assert.equal(report.state, REPORT_STATE.CLOSED);
  assert.ok(report.headline.length > 0);
});

test('the demo clinic says so on its own paper', () => {
  assert.equal(dayCloseReport({ ...base, ...openDay() }).demo, true);
  assert.equal(dayCloseReport({ ...base, mode: 'live', ...openDay() }).demo, false);
});

/* ------------------------------------------------------------------ what happened after the sign */

test('money taken after the close is said on its own line, and not folded into the figures', () => {
  const report = dayCloseReport({ ...base, close: ledgerClose(), collectedAfterClose: 50000, lateVoids: 2 });
  assert.equal(report.headline.find((h) => h.label === 'Collected').value, 250000, 'the signed figure stands');
  assert.equal(report.after.length, 2);
  assert.match(report.after[0], /₹500\.00 was taken after this day was closed/);
  assert.match(report.after[1], /2 bills from this day were voided after the close/);
});

test('an open day has no "after the close" section, because nothing was closed', () => {
  const report = dayCloseReport({ ...base, ...openDay(), collectedAfterClose: 50000, lateVoids: 2 });
  assert.deepEqual(report.after, []);
});

/* ------------------------------------------------------------------ nobody is on this sheet */

test('the billing checks are counts and amounts — no patient name, phone or reason reaches the paper', () => {
  const leaks = {
    items: [
      { key: 'a', type: 'seen-not-billed', patient_name: 'Asha Patil', patient_id: 'p1', label: 'Visit today, no bill', hint: 'Marked completed, no invoice', amount: 50000 },
      { key: 'b', type: 'unpaid', patient_name: 'Rahul Deshmukh', patient_id: 'p2', label: 'Bill issued, nothing paid', hint: 'Due on this bill', amount: 120000 },
      { key: 'c', type: 'stale-dues', patient_name: 'Meera Joshi', patient_id: 'p3', label: 'Older bill', hint: 'Open 9 days', amount: 30000 },
    ],
    totals: { open: 1, openValue: 120000, leaks: 1, leakValue: 50000, staleCount: 1, staleValue: 30000 },
    clean: false,
  };
  const report = dayCloseReport({ ...base, ...openDay(), leaks });
  const printed = JSON.stringify(report);
  for (const name of ['Asha', 'Rahul', 'Meera', 'Patil', 'Deshmukh', 'Joshi']) {
    assert.ok(!printed.includes(name), `the sheet would print "${name}" — a day sheet sits on a counter`);
    assert.ok(!printed.includes('patient_name'), 'the report carries the count, not the field');
  }
  assert.deepEqual(report.checks, {
    open: 1, openValue: 120000, leaks: 1, leakValue: 50000, stale: 1, staleValue: 30000, clean: false,
  });
});

test('and a clean day says so in a sentence rather than an empty table', () => {
  const report = dayCloseReport({
    ...base, ...openDay(), leaks: { items: [], totals: { open: 0, openValue: 0, leaks: 0, leakValue: 0, staleCount: 0, staleValue: 0 }, clean: true },
  });
  assert.equal(report.checks.clean, true);
});

test('a closed day prints no billing checks, because they are a live question and not part of the record', () => {
  const report = dayCloseReport({ ...base, close: ledgerClose(), leaks: { items: [], totals: {}, clean: true } });
  assert.equal(report.checks, null);
});

/* ------------------------------------------------------------------ the same day twice is the same sheet */

test('the report is a pure function of its inputs', () => {
  const input = { ...base, ...openDay() };
  assert.deepEqual(dayCloseReport(input), dayCloseReport(input));
});

/* ------------------------------------------------------------------ the page that prints it */

const PAGE = read('src/pages/DayCloseReport.jsx');
const SCREEN = read('src/pages/DayClose.jsx');
const APP = read('src/App.jsx');

test('the sheet is a route of its own, behind the same capability as the screen', () => {
  assert.match(APP, /const DayCloseReport = lazy\(\(\) => import\('\.\/pages\/DayCloseReport\.jsx'\)\)/);
  assert.match(APP, /<Route path="\/day-close\/:iso" element=\{<RequireCapability capability="day:close">/);
});

test('the screen offers it, on the same terms as copy and export', () => {
  assert.match(SCREEN, /onClick=\{\(\) => navigate\(`\/day-close\/\$\{iso\}`\)\} disabled=\{!canShare\}>Print sheet</);
});

test('the printable page is a page of paper: A4 sheet, repeating identity, a footer', () => {
  assert.match(PAGE, /className="print-sheet dayclose-sheet"/, 'the A4 page box');
  assert.match(PAGE, /<PrintIdentity/, 'the identity a browser repeats on page 2');
  assert.match(PAGE, /<DocumentFooter/, 'and where the paper came from');
  assert.match(PAGE, /document\.body\.dataset\.printview = 'true'/, 'print view: the shell is not part of the document');
});

test('the toolbar prints nothing, and the print dialog is preceded by the sentence it needs', () => {
  assert.match(PAGE, /className="doc-toolbar no-print"/);
  assert.match(PAGE, /toast\.info\('In print preview, select Save as PDF and check the page\. Turn off browser headers and footers\.'\)/);
  assert.match(PAGE, /setTimeout\(\(\) => window\.print\(\), 250\)/, 'the toast has to be on screen before the dialog blocks');
});

test('the page never renders a patient, and says where they are instead', () => {
  for (const forbidden of ['patient_name', 'patient?.full_name', 'patient.phone', 'patients.find']) {
    assert.ok(!PAGE.includes(forbidden), `the sheet reaches for "${forbidden}"`);
  }
  assert.match(PAGE, /Patient names, numbers and reasons are not printed on a day\s+sheet/, 'and says so where the counts are');
});

test('a band is printed before any figure, in every state that is not a record', () => {
  const band = PAGE.indexOf('dcr-band');
  const figures = PAGE.indexOf('dcr-figures');
  assert.ok(band > 0 && figures > 0 && band < figures, 'a DRAFT below the numbers is a draft nobody reads');
  assert.match(PAGE, /report\.warnings\.map\(/);
});

test('a sheet with no figures still says why it was printed at all', () => {
  assert.match(PAGE, /No figures are printed on this sheet/);
  assert.match(PAGE, /The date, the branch and the reason are recorded here/);
});
