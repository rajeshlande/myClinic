import { assertFinalWriteAvailable } from '../src/lib/offline.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { validateInvoiceDraft, paymentCoverage, trackedCollections, nextDemoInvoiceNumber } from '../src/lib/billing-safety.mjs';
import { collectionsFor } from '../src/lib/daybook.mjs';
import { invoiceMessage } from '../src/lib/messages.mjs';
const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
const line = {name:'Consultation',qty:'1',rate:'100',discount:'0',tax_rate:0};
const draft = { lines:[line], billDiscount:'0', issuedOn:'2026-11-10', gstEnabled:true, payNow:false, partial:'', method:'cash' };
const event = (id,amount,method,date) => ({id,amount_paise:amount,method,paid_on:date,reference:`ref-${id}`});

test('invoice inputs are validated, including credit and payment amount', () => {
  assert.equal(validateInvoiceDraft(draft),'');
  for (const qty of ['0','-1','1.5','abc','']) assert.match(validateInvoiceDraft({...draft,lines:[{...line,qty}]}),/quantity/);
  for (const discount of ['bad','-1','1.234']) assert.match(validateInvoiceDraft({...draft,billDiscount:discount}),/discount/);
  assert.match(validateInvoiceDraft({...draft,issuedOn:''}),/date/);
  assert.match(validateInvoiceDraft({...draft,payNow:true,partial:'bad'}),/payment/);
  assert.match(validateInvoiceDraft({...draft,payNow:true,partial:'50',method:'credit'}),/credit/);
  assert.match(validateInvoiceDraft({...draft,lines:[{...line,discount:'101'}]}),/discount/);
  assert.match(validateInvoiceDraft({...draft,lines:[{...line,name:''}]}),/description/);
  assert.match(validateInvoiceDraft({...draft,lines:[{...line,rate:''}]}),/rate/);
  assert.match(read('src/pages/InvoiceView.jsx'),/Line discounts/);
});

test('bill-level discount with GST is blocked without guessing a tax rule', () => {
  assert.match(validateInvoiceDraft({...draft,lines:[{...line,tax_rate:18}],billDiscount:'50'}),/GST require review/);
  assert.equal(validateInvoiceDraft({...draft,lines:[{...line,tax_rate:18,discount:'50'}]}),'');
  assert.equal(validateInvoiceDraft({...draft,lines:[{...line,tax_rate:18}],billDiscount:'50',gstEnabled:false}),'');
});

test('demo invoice number scans all visible records by fiscal year, not a count', () => {
  assert.equal(nextDemoInvoiceNumber([{number:'INV/26-27/0001'},{number:'INV/26-27/0003'},{number:'INV/25-26/9999'}],'2026-10-01'),'INV/26-27/0004');
  assert.equal(nextDemoInvoiceNumber([],''),'');
  assert.equal(nextDemoInvoiceNumber([{number:'INV/26-27/99999999999999999'}],'2026-10-01'),'');
  assert.match(read('src/lib/store.jsx'), /nextDemoInvoiceNumber\(stateRef\.current\.invoices/);
});

test('payment coverage never invents legacy events and detects inconsistencies', () => {
  assert.deepEqual(paymentCoverage({paid_paise:50000}).untracked,50000);
  assert.equal(paymentCoverage({}).consistent,false);
  const old={paid_paise:50000,payment_events:[event('one',30000,'cash','2026-11-10')]};
  assert.equal(paymentCoverage(old).untracked,20000); assert.equal(paymentCoverage(old).complete,false);
  const full={paid_paise:50000,payment_events:[event('one',20000,'upi','2026-11-09'),event('two',30000,'cash','2026-11-10')]};
  assert.equal(paymentCoverage(full).complete,true);
  assert.equal(paymentCoverage({...full,paid_paise:40000}).consistent,false);
  assert.equal(paymentCoverage({...full,payment_events:[full.payment_events[0],full.payment_events[0]]}).consistent,false);
  assert.equal(paymentCoverage({...full,payment_events:'broken'}).consistent,false);
});

test('tracked collections count the date and method of each actual tracked event', () => {
  const inv={status:'partial',paid_paise:50000,payment_events:[event('one',20000,'upi','2026-11-09'),event('two',30000,'cash','2026-11-10')]};
  assert.deepEqual(trackedCollections([inv],'2026-11-10','2026-11-10'),{complete:true,amount:30000,count:1,incompleteInvoices:0});
  const day=collectionsFor({invoices:[inv],iso:'2026-11-10'});assert.equal(day.total,30000);assert.equal(day.cash,30000);assert.equal(day.complete,true);
  const unknown=collectionsFor({invoices:[{...inv,payment_events:undefined}],iso:'2026-11-10'});assert.equal(unknown.total,0);assert.equal(unknown.complete,false);
  assert.equal(trackedCollections([{status:'void',paid_paise:100}], '2026-11-10','2026-11-10').complete,false);
  assert.equal(trackedCollections([{status:'void',paid_paise:0,payment_events:[event('one',100,'cash','2026-11-10')]}], '2026-11-10','2026-11-10').complete,false);
  assert.equal(trackedCollections([{status:'void',paid_paise:0}], '2026-11-10','2026-11-10').complete,true);
});

test('void invoice requests no payment, QR or WhatsApp', () => {
  const msg=invoiceMessage({clinic:{name:'Fiction',upi_id:'fake@upi'},patient:{full_name:'Fiction'},invoice:{id:'i',status:'void',number:'V',total_paise:10000}});
  assert.match(msg.text,/voided/);assert.doesNotMatch(msg.text,/Balance due|Pay by UPI/);
  const view=read('src/pages/InvoiceView.jsx');assert.match(view,/!isVoid && !isDraft && !settled/);assert.match(view,/open=\{msgOpen && !isVoid\}/);
});

test('a live day close goes to the database, and the direct write stays guarded', () => {
  // The guard is still the backstop for any build that writes the row itself (schema 34 revokes the
  // grant as well), but the screen no longer refuses: it asks close_day().
  assert.throws(() => assertFinalWriteAvailable('live', 'day_closes'), /was not saved.*Nothing was queued/s);
  const page = read('src/pages/DayClose.jsx');
  assert.match(page, /store\.closeDay\(\{/);
  assert.doesNotMatch(page, /Day close is unavailable until payment history is complete and server-confirmed/);
  // The demo workspace still computes its own sheet, and still needs complete history to do it.
  assert.match(page, /if \(!money\.complete\)/);
});
