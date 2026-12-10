import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  describePaymentWriteError, paymentPayload, readPaymentResponse, reversalPayload,
} from '../src/lib/payment-write.mjs';

const source = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('a payment payload is an amount and a method — never a balance', () => {
  const payload = paymentPayload({
    clinicId: 'c1', invoiceId: 'i1', amountPaise: 25050, method: 'UPI', reference: '  UTR123  ',
    paid_paise: 999999, status: 'paid', total_paise: 0,
  });
  // The three fields a browser could use to mark a bill settled without taking a rupee.
  assert.equal('paid_paise' in payload, false);
  assert.equal('status' in payload, false);
  assert.equal('total_paise' in payload, false);
  assert.equal(payload.amount_paise, 25050);
  assert.equal(payload.method, 'upi', 'the column stores lower case');
  assert.equal(payload.reference, 'UTR123');
  assert.equal('paid_on' in payload, false, 'no date means today, decided by the server');
  assert.equal(paymentPayload({}).amount_paise, 0);
});

test('a reversal without a reason is refused here, not only in the database', () => {
  assert.throws(() => reversalPayload({ clinicId: 'c1', invoiceId: 'i1', reason: '   ' }), /Say why this payment is being reversed/);
  const named = reversalPayload({ clinicId: 'c1', invoiceId: 'i1', paymentId: 'pay1', reason: 'wrong amount' });
  assert.equal(named.payment_id, 'pay1');
  assert.equal(named.reason, 'wrong amount');
  // Naming no payment is legal: the server reverses the newest one that still stands.
  assert.equal('payment_id' in reversalPayload({ clinicId: 'c1', invoiceId: 'i1', reason: 'paid twice' }), false);
});

test('every refusal says no money was recorded', () => {
  assert.match(describePaymentWriteError({ code: 'PGRST202', message: 'Could not find the function' }), /schema 33[\s\S]*no money was recorded/);
  assert.match(describePaymentWriteError({ message: 'the payment is more than the balance (250.00 due)' }), /more than the balance[\s\S]*No money was recorded/);
  assert.match(describePaymentWriteError({ message: 'this invoice is void, so no payment can be taken against it' }), /void/);
  assert.match(describePaymentWriteError({ message: 'only the clinic owner or the front desk can record a payment' }), /no money was recorded/);
  assert.match(describePaymentWriteError({ message: 'only the clinic owner can reverse a payment' }), /Only the clinic owner can reverse a payment/);
  assert.match(describePaymentWriteError({ message: 'that payment has already been reversed' }), /already been reversed/);
  assert.match(describePaymentWriteError({ message: 'this clinic licence is read-only' }), /no money was recorded/);
  assert.match(describePaymentWriteError({ message: 'Failed to fetch' }), /Do not retake the money/);
  assert.match(describePaymentWriteError({}), /No money was recorded/);
});

test('the answer is the invoice the ledger leaves, not the sheet’s preview', () => {
  const read = readPaymentResponse({
    invoice: { id: 'i1', paid_paise: 25000, status: 'partial' },
    payment: { id: 'p1', amount_paise: 25000, method: 'upi' },
  });
  assert.equal(read.invoice.paid_paise, 25000);
  assert.equal(read.payment.id, 'p1');
  assert.equal(readPaymentResponse([{ invoice: { id: 'i1', paid_paise: 0, status: 'unpaid' }, reversal: { id: 'r1' } }]).reversal.id, 'r1');
  // A response with no invoice is not a recorded payment, and must not be shown as one.
  assert.throws(() => readPaymentResponse({ payment: { id: 'p1' } }), /without the updated invoice/);
  assert.throws(() => readPaymentResponse(null), /without the updated invoice/);
});

test('the payment sheet collects through the RPC in a live workspace, never through the queue', () => {
  const sheet = source('src/components/CollectPayment.jsx');
  const live = sheet.slice(sheet.indexOf("if (store.mode === 'live')"), sheet.indexOf('// The demo workspace has no server'));
  assert.match(live, /store\.recordPayment\(invoice\.id,/);
  assert.doesNotMatch(live, /store\.update\('invoices'/, 'a live payment is not an invoice update');
  assert.doesNotMatch(live, /paid_paise:/, 'the paid total is the ledger’s arithmetic, not the sheet’s');
  // The demo branch keeps the local path and its demo-only history field.
  assert.match(sheet.slice(sheet.indexOf('// The demo workspace has no server')), /payment_events/);
});

test('a reversal is offered to the owner only, and asks why first', () => {
  const view = source('src/pages/InvoiceView.jsx');
  assert.match(view, /store\.mode === 'live' && store\.role === 'owner' && !isVoid/);
  assert.match(view, /store\.reversePayment\(invoice\.id, \{ reason \}\)/);
  assert.match(view, /disabled=\{!reason\.trim\(\)\}/, 'the button waits for a reason');
});

test('the ledger is append-only in the database, and reaches the client through the provider', () => {
  const sql = source('supabase/schema.sql');
  const start = sql.indexOf('§33 · SERVER-CONFIRMED PAYMENTS');
  assert.ok(start > 0);
  const block = sql.slice(start);
  assert.match(block, /revoke insert, update, delete on public\.invoice_payments from anon, authenticated/);
  assert.match(block, /for update/, 'the invoice row lock is what stops two counters taking the last of a bill');
  assert.match(block, /greatest\(coalesce\(v_invoice\.paid_paise, 0\), public\.invoice_paid_total/);
  assert.match(block, /create unique index if not exists invoice_payments_one_reversal/);
  assert.doesNotMatch(block, /delete from public\.invoice_payments/, 'a payment is never deleted');

  const store = source('src/lib/store.jsx');
  assert.match(store, /recordPayment, reversePayment, raiseVisitInvoice, closeDay, voidInvoice, saveInvoice, issueInvoice, saveClinicSettings, saveStaff, remove/);
  assert.ok(store.split('\n').length <= 1300, 'store.jsx must stay inside the line budget');
});
