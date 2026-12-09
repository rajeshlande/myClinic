import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  canOfferVoid, describeVoidError, readVoidResponse, voidPayload,
} from '../src/lib/invoice-void.mjs';
import { savedCloseView } from '../src/lib/daybook.mjs';

const source = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('a void payload is the bill and why, and nothing else', () => {
  const payload = voidPayload({
    clinicId: 'c1', invoiceId: 'i1', reason: '  raised twice  ',
    paid_paise: 5000, status: 'paid', lines: [{ total: 1 }],
  });
  assert.deepEqual(Object.keys(payload).sort(), ['clinic_id', 'invoice_id', 'reason']);
  assert.equal(payload.reason, 'raised twice');
  assert.equal(payload.invoice_id, 'i1');
});

test('money still on the bill is an order of operations, not a failure', () => {
  const said = describeVoidError({ message: 'this bill still has 2 standing payment(s) totalling 250000 paise - reverse each one, then void it' });
  assert.match(said, /2 payments against it/);
  assert.match(said, /₹2,500/);
  assert.match(said, /Reverse them first/);
  assert.match(said, /Nothing was changed/);
  const one = describeVoidError({ message: 'this bill still has 1 standing payment(s) totalling 100 paise - reverse each one, then void it' });
  assert.match(one, /Reverse it first/);
});

test('the other refusals say who can do it and that nothing changed', () => {
  assert.match(describeVoidError({ message: 'only the clinic owner can void an invoice' }), /Only the clinic owner/);
  assert.match(describeVoidError({ message: 'a void needs a reason' }), /needs a reason/);
  assert.match(describeVoidError({ message: 'this bill is already void' }), /already void/);
  assert.match(describeVoidError({ code: 'PGRST202', message: 'Could not find the function' }), /schema 35/);
  assert.match(describeVoidError({ message: 'that invoice is not in this clinic' }), /not part of this clinic/);
  assert.match(describeVoidError({}), /Nothing was changed/);
});

test('a void response must actually be a void', () => {
  const ok = readVoidResponse({ invoice: { id: 'i1', status: 'void', post_close: true, closed_day_id: 'd1' } });
  assert.equal(ok.row.id, 'i1');
  assert.equal(ok.afterClose, true);
  assert.equal(ok.closedDayId, 'd1');
  assert.throws(() => readVoidResponse({ invoice: { id: 'i1', status: 'paid' } }), /without a voided bill/);
  assert.throws(() => readVoidResponse(null), /without a voided bill/);
});

test('the screen only offers a void that can actually happen', () => {
  assert.equal(canOfferVoid({ status: 'unpaid', paid_paise: 0 }).ok, true);
  assert.match(canOfferVoid({ status: 'void', paid_paise: 0 }).why, /already void/);
  assert.match(canOfferVoid({ status: 'partial', paid_paise: 500 }).why, /Reverse the payments first/);
  assert.equal(canOfferVoid(null).ok, false);
});

test('a closed day the database computed is readable, not reported as corrupt', () => {
  const row = {
    closed_on: '2026-12-09', expected_cash_paise: 25000, counted_cash_paise: 25500, variance_paise: 500,
    note: 'tea money', status: 'closed',
    totals: {
      snapshotVersion: 3, source: 'ledger', iso: '2026-12-09', branchId: 'b1',
      invoices: 2, billed: 50000, collected: 25000, cash: 25000, reversed: 0, collectedAfterClose: 100,
      byMethod: [{ method: 'cash', count: 1, amount: 25000 }],
      visits: 1, appointments: 1, noShows: 0, newPatients: 1,
    },
  };
  const view = savedCloseView(row);
  assert.ok(view, 'a v3 ledger close must not read as incomplete');
  assert.equal(view.ledger, true);
  assert.equal(view.verifiedFormat, true);
  assert.equal(view.money.total, 25000);
  assert.equal(view.totals.dues, null, 'a ledger sheet has no live balance to show');
  assert.equal(view.variance.variance, 500);
  // Anything that is not the database's own snapshot is refused.
  assert.equal(savedCloseView({ ...row, totals: { ...row.totals, source: 'screen' } }), null);
  assert.equal(savedCloseView({ ...row, totals: { ...row.totals, snapshotVersion: 2 } }), null);
  assert.equal(savedCloseView({ ...row, totals: { ...row.totals, iso: '2026-12-08' } }), null);
});

test('the day sheet reads late voids from the row stamps, and ties them to the branch', () => {
  const page = source('src/pages/DayClose.jsx');
  assert.match(page, /row\.post_close && row\.voided_at/);
  assert.match(page, /store\.activeBranchId/);
  assert.match(page, /voided after the close/);
  // The stale refusal line is gone: since 1.52.0 a live workspace closes through close_day().
  assert.doesNotMatch(page, /Live day close is temporarily disabled/);
  // A browser-built sheet still has to be complete before it can be closed.
  assert.match(page, /if \(!money\.complete\)/);
});

test('the void is the owner’s, and the screen says so', () => {
  const view = source('src/pages/InvoiceView.jsx');
  assert.match(view, /store\.role === 'owner' && !isVoid/);
  assert.match(view, /store\.voidInvoice\(invoice\.id, \{ reason: voidReason \}\)/);
  assert.match(view, /reverses each payment with its own reason first/, 'the modal explains the order');
  assert.match(view, /canOfferVoid/);
});

test('schema 35 voids by function only, and keeps the bill', () => {
  const sql = source('supabase/schema.sql');
  const start = sql.indexOf('§35 · SERVER-CONFIRMED VOID');
  assert.ok(start > 0, 'schema 35 has a section');
  const block = sql.slice(start);
  assert.match(block, /create or replace function public\.void_invoice/);
  assert.match(block, /has_role\(v_clinic, array\['owner'\]\)/, 'owner only');
  assert.match(block, /standing payment\(s\)/, 'money must come out first');
  assert.match(block, /a void needs a reason/);
  assert.match(block, /post_close = v_close is not null/, 'a late void is marked, not folded in');
  assert.match(block, /revoke insert, update, delete on public\.invoices from anon, authenticated/);
  assert.doesNotMatch(block, /delete from public\.invoices/, 'a void is never a delete');
  assert.doesNotMatch(block, /update public\.day_closes/, 'a void never rewrites a signed sheet');
});
