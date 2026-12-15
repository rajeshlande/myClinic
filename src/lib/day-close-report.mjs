/**
 * The day close sheet, as data.
 *
 * The screen needs to be interactive — pick a day, type a counted amount, reopen, copy. A printed
 * sheet needs the opposite: one day, one set of figures, and a line for somebody to sign. So the
 * sheet's content is decided here, once, by a pure function, and the page that prints it only lays
 * it out. `tests/day-close-print.test.mjs` drives this file with no browser at all.
 *
 * Three rules, and they are the whole reason this is a module rather than JSX:
 *
 * **A closed day prints what was closed.** The snapshot on the `day_closes` row is the record —
 * `savedCloseView()` rehydrates it and refuses anything inconsistent. Later payments, later voids
 * and tomorrow's invoices cannot move a printed figure, which is the point of closing a day at all.
 *
 * **A day that is not a record says so, on the paper.** An open day prints a DRAFT; a day whose
 * snapshot cannot be verified prints no figures at all; a live workspace prints the same sentence
 * the screen shows, because the screen refuses to present client-computed numbers as final
 * accounting and a sheet of paper is *more* final than a screen, not less.
 *
 * **No patient is on this sheet.** It is a financial record that sits on a counter, gets carried to
 * an accountant and copied into a filing cabinet. The billing checks are printed as counts and
 * amounts — "3 visits without a linked invoice, ₹4,500" — and the names stay in Billing, behind a
 * sign-in. That is the same rule the waiting-room board follows for a different reason: paper is
 * read by whoever is nearest to it.
 */
import { closeVariance, savedCloseView } from './daybook.mjs';

/** What this sheet is. Only the first two are a *record*; the rest are a screen on paper. */
export const REPORT_STATE = {
  CLOSED: 'closed',
  REOPENED: 'reopened',
  OPEN: 'open',
  LIVE: 'live',
  UNREADABLE: 'unreadable',
  HISTORICAL: 'historical',
  INCOMPLETE: 'incomplete',
};

/** The sentence each refused state prints, so the paper never says nothing at all. */
const REFUSAL = {
  [REPORT_STATE.LIVE]:
    'Live day close, figures and printed sheets are unavailable until accounting is server-confirmed. '
    + 'No final numbers are shown.',
  [REPORT_STATE.UNREADABLE]:
    'This closed day’s saved snapshot is incomplete or inconsistent. Its figures cannot be printed '
    + 'safely, and no current figures have been substituted for them. Review the original records.',
  [REPORT_STATE.HISTORICAL]:
    'This is an open day in the past. Its figures would be reconstructed from current records rather '
    + 'than from an as-of-day ledger, so they are not printed. Close the day it belongs to, on the day.',
  [REPORT_STATE.INCOMPLETE]:
    'This day’s payment history is incomplete, so its figures include tracked payments only and cannot '
    + 'be reconciled. The screen at Day close will not copy or export them, and a sheet of paper is more '
    + 'final than a screen — so none are printed here. Complete the payment record and print it again.',
};

/**
 * Everything the sheet prints, from the same inputs the screen has.
 *
 * `close` is the `day_closes` row (or null). `currentTotals` / `money` / `variance` are what the
 * screen computed for an open day; they are ignored the moment a snapshot exists, because the
 * snapshot is the record.
 */
export function dayCloseReport({
  clinic = null,
  branchLabel = '',
  iso,
  today,
  mode = 'demo',
  close = null,
  closedByName = '',
  currentTotals = null,
  money = null,
  variance = null,
  leaks = null,
  note = '',
  collectedAfterClose = 0,
  lateVoids = 0,
} = {}) {
  const saved = close ? savedCloseView(close) : null;
  const isClosedNow = Boolean(close) && (close.status ?? 'closed') === 'closed';
  const historical = Boolean(today && iso && iso < today) && !isClosedNow;

  // ---- what state the paper is in
  // The screen's own rule, restated for paper: it will not copy or export a day whose payment
  // history is incomplete, so neither will this. `complete` is false when an invoice carries a paid
  // amount with no events behind it — the desk can still see a running total on screen, but there is
  // nothing to reconcile against and nothing to sign.
  const coverageComplete = (money ?? currentTotals?.byMethod ?? null)?.complete !== false;

  let state;
  if (mode === 'live') state = REPORT_STATE.LIVE;
  else if (close && !saved) state = REPORT_STATE.UNREADABLE;
  else if (isClosedNow) state = REPORT_STATE.CLOSED;
  else if (close) state = REPORT_STATE.REOPENED;
  else if (historical) state = REPORT_STATE.HISTORICAL;
  else if (!coverageComplete) state = REPORT_STATE.INCOMPLETE;
  else state = REPORT_STATE.OPEN;

  const record = state === REPORT_STATE.CLOSED || state === REPORT_STATE.REOPENED;
  const figures = record ? saved.totals : state === REPORT_STATE.OPEN ? currentTotals : null;
  const cash = record
    ? saved.variance
    : state === REPORT_STATE.OPEN
      ? (variance ?? closeVariance({ expectedPaise: currentTotals?.cash ?? 0, countedPaise: null }))
      : null;
  // An open day's method table is `collectionsFor()`, which the screen already computed as
  // `currentTotals.byMethod`. Taking it from there means the sheet and the screen cannot disagree.
  const methods = record
    ? saved.money
    : state === REPORT_STATE.OPEN ? (money ?? currentTotals?.byMethod ?? null) : null;
  const sheetNote = record ? saved.note : String(note ?? '');

  const warnings = [];
  if (REFUSAL[state]) warnings.push({ tone: 'danger', text: REFUSAL[state] });
  if (state === REPORT_STATE.OPEN) {
    warnings.push({
      tone: 'warn',
      text: 'Not closed yet. These are the figures as they stand now — they will change until the drawer is signed.',
    });
  }
  if (state === REPORT_STATE.REOPENED) {
    warnings.push({
      tone: 'warn',
      text: 'This day was closed and then reopened. The figures below are the ones that were saved; the day is open again.',
    });
  }
  // A close computed by the browser (snapshot v2, before `close_day()` existed) is still the record
  // of that day — but it is not a ledger figure, and the paper has to say which it is holding.
  if (record && !saved.ledger) {
    warnings.push({
      tone: 'warn',
      text: 'This snapshot was computed by the app in the browser, not by the database. It is what was '
        + 'closed; treat it as the day’s record, not as a ledger figure.',
    });
  }

  // ---- the four figures at the top of the sheet
  const headline = figures ? [
    {
      label: methods?.complete === false ? 'Tracked payments' : 'Collected',
      value: figures.collected,
      hint: `${methods?.count ?? 0} payment${(methods?.count ?? 0) === 1 ? '' : 's'}`,
    },
    { label: 'Billed', value: figures.billed, hint: `${figures.invoices ?? 0} invoice${(figures.invoices ?? 0) === 1 ? '' : 's'}` },
    {
      label: 'Cash in drawer',
      value: figures.cash,
      hint: cash && cash.state !== 'uncounted' ? cash.label : 'not counted',
    },
    // A ledger close (schema 34) has no live dues: the ledger knows what was billed and taken on the
    // day, and a balance is a later question. Printing ₹0 there would be a lie about a fact nobody
    // asked, so the slot is simply absent.
    figures.duesCount === null || figures.duesCount === undefined
      ? null
      : {
        // On a closed sheet the dues are a fact at the moment of closing; on an open one they are a
        // moving number, and the label has to say which it is.
        label: record ? 'Dues at close' : 'Current dues',
        value: figures.dues,
        hint: `${figures.duesCount} open bill${figures.duesCount === 1 ? '' : 's'} · includes older bills`,
      },
  ].filter(Boolean) : [];

  // ---- the method table, which is the part an accountant checks
  const rows = (methods?.rows ?? []).filter((row) => (row.count ?? 0) > 0 || (row.amount ?? 0) > 0);
  const methodRows = rows.map((row) => ({ label: row.label, count: row.count ?? 0, amount: row.amount ?? 0 }));
  const methodTotal = {
    count: methodRows.reduce((sum, row) => sum + row.count, 0),
    amount: methodRows.reduce((sum, row) => sum + row.amount, 0),
  };

  const people = figures ? [
    { label: 'Visits', value: figures.visits ?? 0 },
    { label: 'Appointments', value: figures.appointments ?? 0 },
    { label: 'Completed', value: figures.seen ?? 0 },
    { label: 'No shows', value: figures.noShows ?? 0 },
    { label: 'New patients (clinic-wide)', value: figures.newPatients ?? 0 },
  ] : [];

  // ---- the checks, as counts. The names are in Billing, behind a sign-in.
  const checks = state === REPORT_STATE.OPEN && leaks?.totals ? {
    open: leaks.totals.open ?? 0,
    openValue: leaks.totals.openValue ?? 0,
    leaks: leaks.totals.leaks ?? 0,
    leakValue: leaks.totals.leakValue ?? 0,
    stale: leaks.totals.staleCount ?? 0,
    staleValue: leaks.totals.staleValue ?? 0,
    clean: Boolean(leaks.clean),
  } : null;

  // ---- what happened after the drawer was signed (a closed day only)
  const after = [];
  if (record && Number(collectedAfterClose) > 0) {
    after.push(`${fmtPaise(collectedAfterClose)} was taken after this day was closed. It is counted on its own day, not on this sheet.`);
  }
  if (record && Number(lateVoids) > 0) {
    after.push(`${lateVoids} bill${Number(lateVoids) === 1 ? '' : 's'} from this day ${Number(lateVoids) === 1 ? 'was' : 'were'} voided after the close. The signed sheet is unchanged; the void is recorded against the bill.`);
  }

  return {
    iso: iso ?? '',
    state,
    record,
    demo: mode === 'demo',
    blocked: REFUSAL[state] ? state : '',
    warnings,
    blockedText: REFUSAL[state] ?? '',
    branchLabel: branchLabel ?? '',
    // The page formats the two timestamps; everything here is either a number or a sentence.
    closedAt: record ? (close?.closed_at ?? '') : '',
    facts: [
      { label: 'Branch', value: branchLabel || '—' },
      // A uuid on a signed sheet is worse than nothing: it names nobody, and it looks like a
      // reference somebody could look up. The page resolves the id to a person, or says it cannot.
      { label: 'Closed by', value: record ? (closedByName || 'not recorded') : 'not closed' },
      {
        label: 'Figures',
        value: record
          ? (saved.ledger ? 'saved at close, computed by the database' : 'saved at close')
          : state === REPORT_STATE.OPEN ? 'as they stand now, not yet closed' : 'not shown',
      },
    ],
    headline,
    cash: cash ? {
      expected: cash.expected ?? 0,
      counted: cash.counted ?? null,
      variance: cash.variance ?? null,
      state: cash.state ?? 'uncounted',
      label: cash.label ?? '',
    } : null,
    methods: { rows: methodRows, total: methodTotal, none: methodRows.length === 0 },
    people,
    checks,
    after,
    note: String(sheetNote ?? '').trim(),
    // Two lines on the paper, because the point of printing a day close is that somebody signs it.
    signatures: record ? ['Counted and closed by', 'Verified by'] : ['Prepared by'],
  };
}

/** Only for the two sentences above; every figure on the sheet is formatted by the page. */
function fmtPaise(paise) {
  const rupees = Math.round(Number(paise) || 0) / 100;
  return `₹${rupees.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}
