/**
 * The payment write, as a client sees it (schema 33).
 *
 * Row 4 of `docs/SERVER-CONFIRMED-WRITES.md`, and the only one where being wrong costs money instead of
 * a duplicate record. Until now `CollectPayment` wrote `paid_paise` back over the invoice row — a number,
 * overwritten in place — and the history of who took what, by which method, on which day lived in
 * `payment_events`, a field that exists only in the demo workspace. A live payment had nowhere to go, and
 * the write stop refused it.
 *
 * The database decides now (`record_payment`): it re-authorises the seat against the clinic, locks the
 * invoice row so two counters cannot both take the last ₹500 of a bill, appends one ledger row, and
 * recomputes the invoice from the ledger. A reversal is a second row (`reverse_payment`), owner-only,
 * with a reason — nothing is ever edited or deleted, so the day's cash can always be explained.
 *
 * What this module deliberately does not send: `paid_paise`, `status`, `paid_on` on the invoice. Those are
 * the ledger's answers, not the form's inputs. A client that could send them could mark a bill settled
 * without taking a rupee.
 */

/** The payload `record_payment` accepts. */
export function paymentPayload({ clinicId, invoiceId, amountPaise, method = 'cash', reference = '', paidOn = null } = {}) {
  const amount = Math.trunc(Number(amountPaise) || 0);
  return {
    clinic_id: clinicId ?? null,
    invoice_id: invoiceId ?? null,
    amount_paise: amount,
    method: String(method || 'cash').toLowerCase(),
    reference: String(reference ?? '').trim().slice(0, 60),
    ...(paidOn ? { paid_on: paidOn } : {}),
  };
}

/** The payload `reverse_payment` accepts. A reason is required — by the client and by the database. */
export function reversalPayload({ clinicId, invoiceId, paymentId = null, reason } = {}) {
  const why = String(reason ?? '').trim().slice(0, 200);
  if (!why) throw new Error('Say why this payment is being reversed — the database refuses a reversal without a reason.');
  return {
    clinic_id: clinicId ?? null,
    invoice_id: invoiceId ?? null,
    ...(paymentId ? { payment_id: paymentId } : {}),
    reason: why,
  };
}

/**
 * What the counter is told when the database refuses a payment.
 *
 * The one message that will appear in ordinary use is the balance: a screen opened ten minutes ago shows
 * a bigger balance than the bill has now, because somebody at the other counter took it. That must read as
 * *"check the balance"*, not as a failure — and every message says plainly that no money was recorded,
 * because the operator's next move (asking the patient to pay again) depends on it entirely.
 */
export function describePaymentWriteError(error) {
  const code = error?.code ?? '';
  const message = typeof error === 'string' ? error : String(error?.message ?? '');

  if (code === 'PGRST202' || /could not find the function|function .* does not exist/i.test(message)) {
    return 'This clinic’s database has not been upgraded to schema 33 yet, so a payment cannot be recorded. Paste supabase/schema.sql in Supabase → SQL Editor, then try again — no money was recorded.';
  }
  if (/more than the balance/i.test(message)) {
    return `${message.replace(/^.*more than the balance/i, 'That is more than the balance')} — check the invoice again. No money was recorded.`;
  }
  if (/invoice is void/i.test(message)) {
    return 'That invoice is void, so no payment can be taken against it. Nothing was recorded.';
  }
  if (/dated in the future/i.test(message)) {
    return 'A payment cannot be dated in the future. Use today’s date — no money was recorded.';
  }
  if (/payment method this clinic accepts|is not a payment method/i.test(message)) {
    return 'That payment method is not one this clinic accepts. Choose cash, UPI, card, insurance or credit — no money was recorded.';
  }
  if (/only the clinic owner or the front desk/i.test(message)) {
    return 'Only the clinic owner or the front desk can record a payment. Ask them to take it — no money was recorded.';
  }
  if (/only the clinic owner can reverse/i.test(message)) {
    return 'Only the clinic owner can reverse a payment. Every reversal keeps both rows and the reason, so it is the owner’s call — nothing was changed.';
  }
  if (/needs a reason/i.test(message)) {
    return 'A reversal needs a reason. Nothing was changed.';
  }
  if (/already been reversed/i.test(message)) {
    return 'That payment has already been reversed — no money was taken back twice.';
  }
  if (/no payment to reverse/i.test(message)) {
    return 'There is no payment left to reverse on this invoice. Reload the bill to see what was taken.';
  }
  if (/a payment must be more than zero|payment is required/i.test(message)) {
    return 'Enter an amount above zero — no money was recorded.';
  }
  if (/unknown payment field|unknown reversal field/i.test(message)) {
    return `${message.replace(/^.*unknown (payment|reversal) field\(s\)/i, 'This screen sent a field the database does not know')} — no money was recorded.`;
  }
  if (/licence is read-only|license is read-only/i.test(message)) {
    return 'This clinic’s licence is read-only, so no payment can be recorded. Renew the subscription first — no money was recorded.';
  }
  if (/not in this clinic/i.test(message)) {
    return 'That invoice is no longer in this clinic — it may have been removed on another device. Reload before taking money.';
  }
  if (/Failed to fetch|NetworkError|load failed/i.test(message)) {
    return 'The server could not be reached, so no payment was recorded. Do not retake the money — check the invoice first, then try again.';
  }
  return message ? `${message} — no money was recorded.` : 'Could not record the payment. No money was recorded.';
}

/**
 * Read the RPC's answer: the invoice as the ledger leaves it, plus the row that was written.
 *
 * The invoice is what the screen must show — its `paid_paise` and `status` are the database's arithmetic,
 * not the sheet's preview. A response that carries neither is not a recorded payment, and saying so is
 * better than showing a settled bill that was never settled.
 */
export function readPaymentResponse(data) {
  const payload = Array.isArray(data) ? data[0] : data;
  const invoice = payload?.invoice ?? null;
  if (!invoice?.id || invoice.paid_paise == null || !invoice.status) {
    throw new Error('The server answered without the updated invoice. Reload the bill before taking any more money.');
  }
  return { invoice, payment: payload?.payment ?? null, reversal: payload?.reversal ?? null };
}
