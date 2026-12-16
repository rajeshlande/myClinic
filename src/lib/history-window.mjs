/**
 * How much of a clinic's history this browser holds.
 *
 * WHY (Phase 5, 1.91.0). Sign-in read every row the clinic had ever written. On a
 * three-year clinic that is ~19 MB of JSON — measured, not estimated: seeding the real
 * `supabase/schema.sql` in PGlite with 900 patients, six consultations a day, three
 * years of invoices and a realistic money mix gives
 *
 *     consultations 9,330 KB · invoices 4,817 KB · appointments 3,745 KB · reminders 941 KB
 *     patients 518 KB · day_closes 24 KB                            total 18.92 MB
 *
 * and 52% of it was clinical text no screen was going to open that day. A window of
 * ninety days on the same clinic is 2.89 MB, which is the budget this file defines.
 *
 * WHAT A WINDOW MAY NOT DROP. A date window is only safe for rows whose usefulness ends
 * with their date. Two kinds do not:
 *
 *   · money still owed. An unpaid invoice from eight months ago is the *reason* the
 *     front desk opens Billing. Paid and void invoices age out; draft, unpaid and
 *     partial ones never do.
 *   · an appointment that never concluded. `booked` on a past date is a no-show the desk
 *     still has to chase; `checked-in`/`in-consult` are a patient in the building. Only
 *     the terminal statuses (completed, cancelled, no-show) age out.
 *
 * Everything else ages out by date and is fetched again on demand when a screen actually
 * asks for it (`store.loadRange`, `loadPatientHistory`, `loadInvoice`, `loadConsultation`).
 * The database is still the authority: RLS decides what those reads return.
 */

/** Days of full history the browser holds at sign-in. */
export const HISTORY_WINDOW_DAYS = 90;

/** An appointment in one of these states has not concluded, whatever its date. */
export const OPEN_APPOINTMENT_STATUSES = ['booked', 'checked-in', 'in-consult'];

/** An invoice in one of these states is still owed, whatever its date. */
export const OPEN_INVOICE_STATUSES = ['draft', 'unpaid', 'partial'];

/**
 * A ceiling on rows per windowed read, as a backstop and not a page size.
 *
 * A ninety-day window on a busy single-site clinic is a few thousand consultations, so these
 * numbers are several times the busiest realistic day count and should never be reached. They
 * exist so that a runaway table cannot turn sign-in back into an unbounded read. A table that
 * comes back exactly at its ceiling is reported to the screen (`historyWindow.capped`) instead
 * of being silently short.
 */
export const MAX_WINDOW_ROWS = {
  appointments: 20000,
  consultations: 20000,
  invoices: 20000,
  day_closes: 4000,
  reminders: 8000,
};

/** The date column each table is windowed on. */
export const WINDOW_DATE_FIELD = {
  appointments: 'scheduled_on',
  consultations: 'visited_on',
  invoices: 'issued_on',
  day_closes: 'closed_on',
  reminders: 'logged_on',
};

/** `YYYY-MM-DD` for a Date or a date/timestamp string, in local time. */
export function isoDay(value) {
  if (value instanceof Date) {
    const y = value.getFullYear();
    const m = String(value.getMonth() + 1).padStart(2, '0');
    const d = String(value.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  return String(value ?? '').slice(0, 10);
}

/** The oldest day inside the window. `days` before `now`, inclusive. */
export function windowCutoff(now = new Date(), days = HISTORY_WINDOW_DAYS) {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  d.setDate(d.getDate() - days);
  return isoDay(d);
}

export function isOpenAppointment(row) {
  return OPEN_APPOINTMENT_STATUSES.includes(row?.status);
}

export function isOutstandingInvoice(row) {
  return OPEN_INVOICE_STATUSES.includes(row?.status);
}

/** True when a row's date is inside the window — or when its kind never ages out. */
export function withinWindow(table, row, cutoff) {
  const field = WINDOW_DATE_FIELD[table];
  if (!field) return true;
  if (table === 'appointments' && isOpenAppointment(row)) return true;
  if (table === 'invoices' && isOutstandingInvoice(row)) return true;
  const value = isoDay(row?.[field]);
  return value !== '' && value >= cutoff;
}

/**
 * The PostgREST filter for a table, ready for `.or(...)`: `col.gte.<cutoff>` plus the
 * exemption that belongs to that table. Kept as data so a test can read it and so the
 * store cannot drift from the pure rule above.
 */
export function historyFilter(table, cutoff) {
  const field = WINDOW_DATE_FIELD[table];
  if (!field) return null;
  const parts = [`${field}.gte.${cutoff}`];
  if (table === 'appointments') parts.push(`status.in.(${OPEN_APPOINTMENT_STATUSES.join(',')})`);
  if (table === 'invoices') parts.push(`status.in.(${OPEN_INVOICE_STATUSES.join(',')})`);
  return parts.join(',');
}

/**
 * What may go into the offline mirror.
 *
 * The mirror is written on sign-in and after every write, so it would otherwise inherit
 * whatever a page loaded on demand: open Reports once over thirteen months and the
 * encrypted mirror holds thirteen months for the rest of the shift. The mirror is the
 * one copy that lives on disk, so it is pruned to the window whatever the state holds in
 * memory. `clinic`, `staff`, `patients`, `branches` and `invites` are small and are not
 * date-windowed — a returning patient must still be found at the desk with no network.
 */
export function pruneForCache(state, now = new Date(), days = HISTORY_WINDOW_DAYS) {
  const cutoff = windowCutoff(now, days);
  const out = { ...state };
  for (const table of Object.keys(WINDOW_DATE_FIELD)) {
    if (!Array.isArray(state?.[table])) continue;
    out[table] = state[table].filter((row) => withinWindow(table, row, cutoff));
  }
  return out;
}

/** The day before a `YYYY-MM-DD`, in local time. */
export function dayBefore(day) {
  const [y, m, d] = String(day).split('-').map(Number);
  return isoDay(new Date(y, m - 1, d - 1));
}

/**
 * The part of a report's range the store does not already hold — or null when it holds all of it.
 *
 * A six-month trend reaches back further than a ninety-day window, so a report usually fetches
 * the months between its first month and the window: never the rows already in memory, and
 * never a month wholly inside the window.
 */
export function olderRange(range, since) {
  if (!range?.from || !range?.to || !since) return null;
  const to = range.to < since ? range.to : dayBefore(since);
  if (to < range.from) return null;
  return { from: range.from, to };
}

/** Which of the windowed reads came back exactly at their ceiling. */
export function cappedTables(entries) {
  return entries
    .filter(([table, result]) => {
      const limit = MAX_WINDOW_ROWS[table];
      const count = result?.data?.length ?? 0;
      return Boolean(limit) && count >= limit;
    })
    .map(([table]) => table);
}

/** The order the sign-in read puts each table in, so a merge can keep it. */
export const ROW_ORDER = {
  patients: ['created_at', 'desc'],
  appointments: ['scheduled_on', 'asc'],
  consultations: ['visited_on', 'desc'],
  invoices: ['issued_on', 'desc'],
  day_closes: ['closed_on', 'desc'],
  reminders: ['logged_on', 'desc'],
};

/**
 * Merge rows that were fetched later into a table the store already holds.
 *
 * Additive and idempotent: a row whose id is already there is left alone, and the result is
 * sorted the way the sign-in read sorts that table, so a page that was written against the
 * old shape cannot tell the difference. Returns the original array when nothing was added,
 * so a caller can skip a re-render.
 */
export function mergeWindowRows(existing, incoming, table) {
  const rows = Array.isArray(existing) ? existing : [];
  const have = new Set(rows.map((row) => row?.id));
  const added = (incoming ?? []).filter((row) => row?.id && !have.has(row.id));
  if (!added.length) return rows;
  const merged = [...added, ...rows];
  const [field, dir] = ROW_ORDER[table] ?? [];
  if (field) {
    merged.sort((a, b) => {
      const av = String(a?.[field] ?? '');
      const bv = String(b?.[field] ?? '');
      if (av === bv) return 0;
      return (av < bv ? -1 : 1) * (dir === 'desc' ? -1 : 1);
    });
  }
  return merged;
}

/** Copy for a screen that has to say what it is showing: "the last 90 days". */
export function windowLabel(days = HISTORY_WINDOW_DAYS) {
  return `the last ${days} days`;
}

/**
 * The range a report asks the server for: the selected month and the whole months
 * before it that a trend line draws. `month` is `YYYY-MM`; the end is the last day of
 * the selected month, so a report never asks for the future.
 */
export function reportRange(month, monthsBack = 5) {
  const [y, m] = String(month).split('-').map(Number);
  if (!y || !m) return null;
  const from = new Date(y, m - 1 - monthsBack, 1);
  const to = new Date(y, m, 0);          // day 0 of the next month = last of this one
  return { from: isoDay(from), to: isoDay(to) };
}
