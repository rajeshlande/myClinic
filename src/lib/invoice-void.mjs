/**
 * Voiding a bill, as a client sees it (schema 35).
 *
 * It is the narrowest write in the set, and deliberately the hardest to reach: owner only, a reason every
 * time, and refused outright while any payment still stands against the bill. The front desk's answer is
 * *"ask the owner"*, and the owner's answer, when money has been taken, is *"reverse it first, one row at a
 * time, each with its own reason"* — because a single "void and refund" would compress two decisions into
 * one sentence, and a sentence is not an audit trail.
 *
 * Nothing here deletes anything. The bill keeps its number, its lines and its ledger rows forever; a void
 * adds a status, a reason, a person and a time.
 */

/** The payload `void_invoice` accepts. Three keys, and no fourth: the database refuses strangers. */
export function voidPayload({ clinicId, invoiceId, reason } = {}) {
  return {
    clinic_id: clinicId ?? null,
    invoice_id: invoiceId ?? null,
    reason: String(reason ?? '').trim().slice(0, 500),
  };
}

/**
 * Why a void was refused, in the words the person at the counter needs.
 *
 * The one that matters is the payment one: it is not a failure, it is an *order of operations* — reverse,
 * then void — and it should leave the owner knowing exactly which act comes next.
 */
export function describeVoidError(error) {
  const code = error?.code ?? '';
  const message = typeof error === 'string' ? error : String(error?.message ?? '');

  if (code === 'PGRST202' || /could not find the function|function .* does not exist/i.test(message)) {
    return 'This clinic’s database has not been upgraded to schema 35 yet, so no bill can be voided. Paste supabase/schema.sql in Supabase → SQL Editor, then try again — nothing was changed.';
  }
  if (/standing payment\(s\)/i.test(message)) {
    const n = message.match(/(\d+)\s+standing payment/i)?.[1] ?? '';
    const paise = message.match(/totalling\s+(\d+)\s+paise/i)?.[1];
    const money = paise ? ` (${formatPaise(Number(paise))})` : '';
    return `This bill still has ${n} payment${n === '1' ? '' : 's'} against it${money}. Reverse ${n === '1' ? 'it' : 'them'} first — one at a time, each with its own reason — then void the bill. Nothing was changed.`;
  }
  if (/only the clinic owner can void/i.test(message)) {
    return 'Only the clinic owner can void a bill. Ask the owner to do it — nothing was changed.';
  }
  if (/already void/i.test(message)) {
    return 'This bill is already void. Reload it — nothing was changed.';
  }
  if (/a void needs a reason/i.test(message)) {
    return 'A void needs a reason. Write why this bill should not exist — nothing was changed.';
  }
  if (/reason is longer than 500/i.test(message)) {
    return 'That reason is longer than 500 characters. Shorten it — nothing was changed.';
  }
  if (/not in this clinic/i.test(message)) {
    return 'That bill is not part of this clinic any more. Reload and try again — nothing was changed.';
  }
  if (/licence is read-only|license is read-only/i.test(message)) {
    return 'This clinic’s licence is read-only, so no bill can be voided. Renew the subscription first — nothing was changed.';
  }
  if (/Failed to fetch|NetworkError|load failed/i.test(message)) {
    return 'The server could not be reached, so nothing was voided. The bill is unchanged — try again when the connection is back.';
  }
  return message ? `${message} — nothing was changed.` : 'Could not void the bill. Nothing was changed.';
}

function formatPaise(paise) {
  try {
    return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 })
      .format(Math.round(paise / 100));
  } catch {
    return `${Math.round(paise / 100)}`;
  }
}

/** Read the RPC's answer: the voided bill, with its stamp. A response without an id is not a void. */
export function readVoidResponse(data) {
  const payload = Array.isArray(data) ? data[0] : data;
  const row = payload?.invoice ?? null;
  if (!row?.id || row?.status !== 'void') {
    throw new Error('The server answered without a voided bill. Reload it before trusting this screen.');
  }
  return { row, afterClose: row.post_close === true, closedDayId: row.closed_day_id ?? null };
}

/** Whether the void can be offered at all: nothing to void twice, and no money left standing. */
export function canOfferVoid(invoice) {
  if (!invoice) return { ok: false, why: 'No bill to void.' };
  if (invoice.status === 'void') return { ok: false, why: 'This bill is already void.' };
  if (Number(invoice.paid_paise || 0) > 0) {
    return { ok: false, why: 'Reverse the payments first — a void cannot take money out of the day.' };
  }
  return { ok: true, why: '' };
}
