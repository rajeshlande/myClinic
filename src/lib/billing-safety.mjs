import { financialYear, validISO } from './dates.mjs';
import { moneyToPaise } from './money.mjs';
import { invoiceNumber } from './ids.mjs';

// Demo-only records: existing cumulative payment amounts are not reconstructed
// into invented events. The live financial write guard remains in force.
export function paymentCoverage(invoice = {}) {
  const paid = Number(invoice.paid_paise);
  const events = Array.isArray(invoice.payment_events) ? invoice.payment_events : [];
  const ids = new Set();
  const invalid = (invoice.payment_events != null && !Array.isArray(invoice.payment_events)) || events.some((e) => !e || typeof e.id !== 'string' || !e.id || ids.has(e.id) || (ids.add(e.id), false)
    || !Number.isSafeInteger(e.amount_paise) || e.amount_paise <= 0
    || !validISO(e.paid_on) || !['cash', 'upi', 'card', 'insurance'].includes(e.method));
  const known = events.reduce((sum, e) => sum + (Number.isSafeInteger(e?.amount_paise) && e.amount_paise > 0 ? e.amount_paise : 0), 0);
  const consistent = !invalid && invoice.paid_paise != null && Number.isSafeInteger(paid) && Number.isSafeInteger(known) && paid >= 0 && known <= paid;
  return { events, known, untracked: consistent ? paid - known : null, consistent, complete: consistent && known === paid };
}

export function voidRequiresReconciliation(invoice) {
  if (invoice?.status !== 'void') return false;
  const paid = Number(invoice.paid_paise);
  return invoice.paid_paise == null || !Number.isSafeInteger(paid) || paid !== 0
    || (invoice.payment_events != null && (!Array.isArray(invoice.payment_events) || invoice.payment_events.length > 0));
}

export function trackedCollections(invoices = [], from, to) {
  const active = invoices.filter((i) => i.status !== 'void');
  const coverage = active.map(paymentCoverage);
  const voidWithPayments = invoices.filter(voidRequiresReconciliation).length;
  const complete = coverage.every((c) => c.complete) && voidWithPayments === 0;
  const events = coverage.flatMap((c) => c.consistent ? c.events : []).filter((e) => e.paid_on >= from && e.paid_on <= to);
  return { complete, amount: events.reduce((n, e) => n + e.amount_paise, 0), count: events.length,
    incompleteInvoices: coverage.filter((c) => !c.complete).length + voidWithPayments };
}

export function nextDemoInvoiceNumber(invoices = [], date) {
  if (!validISO(date)) return '';
  const prefix = `INV/${financialYear(date)}/`;
  let max = 0;
  for (const invoice of invoices) {
    const number = String(invoice.number ?? '');
    if (!number.startsWith(prefix)) continue;
    const suffix = number.slice(prefix.length);
    if (/^\d+$/.test(suffix)) {
      const seq = Number(suffix);
      if (!Number.isSafeInteger(seq) || seq >= Number.MAX_SAFE_INTEGER) return '';
      max = Math.max(max, seq);
    }
  }
  return invoiceNumber(max + 1, date);
}

export function validateInvoiceDraft({ lines, billDiscount, issuedOn, gstEnabled, payNow, partial, method, existingPaid = 0 }) {
  if (!validISO(issuedOn)) return 'Choose a valid invoice date.';
  if (!Array.isArray(lines) || !lines.length) return 'Add at least one charge.';
  let bill;
  try { bill = moneyToPaise(billDiscount || '0'); } catch { return 'Enter a valid bill discount.'; }
  let subtotalAfterLineDiscount = 0, taxable = false;
  for (const line of lines) {
    if (!line.name?.trim()) return 'Enter a description for every charge.';
    const qty = Number(line.qty);
    if (!/^\d+$/.test(String(line.qty ?? '').trim()) || !Number.isSafeInteger(qty) || qty < 1) return 'Enter a whole quantity of at least 1 for every charge.';
    if (String(line.rate ?? '').trim() === '') return 'Enter a rate for every charge.';
    let rate, discount;
    try { rate = moneyToPaise(line.rate || '0'); discount = moneyToPaise(line.discount || '0'); }
    catch { return 'Enter valid charge rates and discounts.'; }
    const gross = qty * rate;
    if (!Number.isSafeInteger(gross * 100)) return 'Charge amount is too large.';
    if (discount > gross) return 'A line discount cannot exceed its charge.';
    subtotalAfterLineDiscount += gross - discount;
    if (!Number.isSafeInteger(subtotalAfterLineDiscount)) return 'Invoice amount is too large.';
    if (gstEnabled && Number(line.tax_rate || 0) > 0) taxable = true;
  }
  if (bill > subtotalAfterLineDiscount) return 'The bill discount cannot exceed the charges.';
  if (bill > 0 && taxable) return 'Bill-level discounts with GST require review. Use reviewed line-level discounts instead.';
  if (payNow) {
    if (method === 'credit') return 'Clinic credit is not a received payment. Uncheck payment or choose the actual payment method.';
    let paid;
    try { paid = moneyToPaise(partial); } catch { return 'Enter a valid payment amount.'; }
    if (!paid) return 'Enter the payment amount received.';
    if (!Number.isSafeInteger(paid)) return 'Enter a valid payment amount.';
  }
  if (!Number.isSafeInteger(Number(existingPaid)) || Number(existingPaid) < 0) return 'Recorded payment needs review.';
  return '';
}
