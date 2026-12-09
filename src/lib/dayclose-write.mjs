/**
 * The day close, as a client sees it (schema 34) — row 6 of `docs/SERVER-CONFIRMED-WRITES.md`.
 *
 * Until now `DayClose` computed the whole sheet in the browser — billed, collected, cash, the method
 * split, visits, no-shows — and wrote that snapshot into `day_closes`. The figures were the screen's
 * opinion, and in live mode the write stop refused the close outright: a clinic could take money all day
 * and never close the drawer.
 *
 * The database decides now (`close_day`), and it is the reason schema 33 had to come first: the close is
 * a statement about money, and `invoice_payments` is the only place the money is recorded.
 *
 *   the screen sends   { clinic, branch, day, counted cash, note }
 *   the database says   billed · collected · cash · by method · taken after close · visits · tokens
 *
 * Two things this module deliberately refuses to send: `totals`, and `expected_cash_paise`. A client that
 * could write those could sign a drawer it never counted. The one number the desk does own is the cash in
 * its hand, which is the whole point of a close.
 */

/**
 * The payload `close_day` accepts.
 *
 * `countedCashPaise` is `null` when nobody counted the drawer — that is a legal close. It is *not* the
 * same as zero, which claims an empty drawer, so the two are kept distinct all the way down.
 */
export function dayClosePayload({ clinicId, branchId, closedOn, countedCashPaise = null, note = '' } = {}) {
  const counted = countedCashPaise === null || countedCashPaise === undefined ? null : Math.trunc(Number(countedCashPaise));
  return {
    clinic_id: clinicId ?? null,
    ...(branchId ? { branch_id: branchId } : {}),
    closed_on: closedOn,
    ...(counted === null || Number.isNaN(counted) ? {} : { counted_cash_paise: counted }),
    note: String(note ?? '').trim().slice(0, 500),
  };
}

/**
 * What the desk is told when the database refuses a close.
 *
 * The message that will appear in ordinary use is the variance one: somebody counted ₹5 more than the
 * ledger says and has not explained it. It must read as *"write why"*, not as a failure, and it must not
 * suggest the count was wrong — sometimes the count is the only true number in the room.
 */
export function describeDayCloseWriteError(error) {
  const code = error?.code ?? '';
  const message = typeof error === 'string' ? error : String(error?.message ?? '');

  if (code === 'PGRST202' || /could not find the function|function .* does not exist/i.test(message)) {
    return 'This clinic’s database has not been upgraded to schema 34 yet, so the day cannot be closed. Paste supabase/schema.sql in Supabase → SQL Editor, then try again — nothing was closed.';
  }
  if (/cash difference needs a note/i.test(message)) {
    return `${message.replace(/^.*the drawer is/i, 'The drawer is')} — write what you think happened, then close again. Nothing was closed.`;
  }
  if (/cash counted cannot be negative|cash counted cannot be less than nothing/i.test(message)) {
    return 'Cash counted cannot be a negative amount. Nothing was closed.';
  }
  if (/cannot be closed before it has happened|in the future/i.test(message)) {
    return 'A day cannot be closed before it has happened. Nothing was closed.';
  }
  if (/only the clinic owner or the front desk/i.test(message)) {
    return 'Only the clinic owner or the front desk can close a day. Nothing was closed.';
  }
  if (/that branch is not in this clinic/i.test(message)) {
    return 'That branch is not part of this clinic any more. Reload and pick the branch again — nothing was closed.';
  }
  if (/unknown day-close field/i.test(message)) {
    return `${message.replace(/^.*unknown day-close field\(s\)/i, 'This screen sent a field the database does not know')} — nothing was closed.`;
  }
  if (/licence is read-only|license is read-only/i.test(message)) {
    return 'This clinic’s licence is read-only, so the day cannot be closed. Renew the subscription first — nothing was closed.';
  }
  if (/Failed to fetch|NetworkError|load failed/i.test(message)) {
    return 'The server could not be reached, so nothing was closed. The day is still open — try again when the connection is back.';
  }
  return message ? `${message} — nothing was closed.` : 'Could not close the day. Nothing was closed.';
}

/**
 * Read the RPC's answer: the closed row, with the figures the database computed.
 *
 * A response without `totals.source === 'ledger'` is not a server-computed close, and showing it as one
 * would be the same mistake this migration exists to end.
 */
export function readDayCloseResponse(data) {
  const payload = Array.isArray(data) ? data[0] : data;
  const row = payload?.close ?? null;
  if (!row?.id || !row?.closed_on) {
    throw new Error('The server answered without the closed day. Reload the day sheet before trusting these figures.');
  }
  return { row, source: row.totals?.source ?? null, totals: row.totals ?? {} };
}
