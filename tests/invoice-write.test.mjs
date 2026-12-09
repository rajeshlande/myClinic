import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  canEditInvoice, canIssueInvoice, describeInvoiceWriteError, invoicePayload, issuePayload, readInvoiceResponse,
} from '../src/lib/invoice-write.mjs';

const source = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('a bill payload never carries the number, the totals or the status', () => {
  const payload = invoicePayload({
    clinicId: 'c1', patientId: 'p1', issuedOn: '2026-12-10',
    lines: [{ service_id: 'svc-dressing', name: '  Wound dressing ', category: 'Procedure', qty: '2', rate_paise: '40000', discount: '0', tax_rate: '0', total: 1 }],
    discountPaise: 0, notes: '  dressing x2  ', issue: true,
    number: 'INV/26-27/0001', total_paise: 1, status: 'paid', paid_paise: 1, branch_id: 'b1', subtotal_paise: 1,
  });
  for (const key of ['number', 'total_paise', 'status', 'paid_paise', 'branch_id', 'subtotal_paise']) {
    assert.equal(key in payload, false, `${key} is the database's, not the screen's`);
  }
  assert.equal(payload.issue, true);
  assert.equal(payload.lines[0].name, 'Wound dressing');
  assert.equal(payload.lines[0].qty, 2);
  assert.equal(payload.lines[0].rate_paise, 40000);
  assert.equal('total' in payload.lines[0], false, 'a line total is computed, not sent');
  assert.equal(payload.notes, 'dressing x2');
});

test('an edit does not carry the issue flag', () => {
  // A draft is issued by its own act; sending `issue` on an edit would quietly mean "issue it".
  const edit = invoicePayload({ clinicId: 'c1', invoiceId: 'i1', patientId: 'p1', issuedOn: '2026-12-10', lines: [{ name: 'x' }], issue: true });
  assert.equal('issue' in edit, false);
  assert.equal(edit.invoice_id, 'i1');
});

test('issuing is the bill and nothing else', () => {
  assert.deepEqual(issuePayload({ clinicId: 'c1', invoiceId: 'i1', issue: true, totals: 5 }), { clinic_id: 'c1', invoice_id: 'i1' });
});

test('the refusals name what was not done', () => {
  assert.match(describeInvoiceWriteError({ code: 'PGRST202', message: 'Could not find the function' }), /schema 36[\s\S]*nothing was saved/);
  assert.match(describeInvoiceWriteError({ message: 'unknown bill field(s): total_paise - the number, the totals and the status are the database\'s' }), /nothing was saved/);
  assert.match(describeInvoiceWriteError({ message: 'this bill would come to 50 paise but 100 paise has already been taken against it - reverse a payment first, or raise the total' }), /₹0\.50[\s\S]*₹1\.00[\s\S]*Reverse a payment first, or raise the total/);
  assert.match(describeInvoiceWriteError({ message: 'only the clinic owner can change a bill that has been saved' }), /Only the clinic owner/);
  assert.match(describeInvoiceWriteError({ message: 'a bill needs at least one line' }), /at least one charge/);
  assert.match(describeInvoiceWriteError({ message: 'this bill is still a draft - issue it before taking money against it' }), /Issue it first/);
  assert.match(describeInvoiceWriteError({ message: 'that appointment already has a bill' }), /already has a bill/);
  assert.match(describeInvoiceWriteError({}), /nothing was saved/i);
});

test('a draft is not a bill, and says so', () => {
  const draft = readInvoiceResponse({ invoice: { id: 'i1', status: 'draft', number: 'DRAFT/abc12345', total_paise: 80000 } });
  assert.equal(draft.draft, true);
  assert.equal(draft.number, null, 'a draft has no bill number to show');
  const issued = readInvoiceResponse({ invoice: { id: 'i1', status: 'unpaid', number: 'INV/26-27/0007' } });
  assert.equal(issued.draft, false);
  assert.equal(issued.number, 'INV/26-27/0007');
  assert.throws(() => readInvoiceResponse({ invoice: { status: 'unpaid' } }), /without a bill/);
});

test('the screen knows who may change, and who may issue', () => {
  assert.equal(canEditInvoice({ status: 'draft' }, 'owner').ok, true);
  assert.match(canEditInvoice({ status: 'draft' }, 'frontdesk').why, /Only the clinic owner/);
  // 1.55.0: the owner may correct an issued bill, and the floor is what has been taken.
  const issuedEdit = canEditInvoice({ status: 'unpaid', number: 'INV/26-27/0001', paid_paise: 25000 }, 'owner');
  assert.equal(issuedEdit.ok, true);
  assert.equal(issuedEdit.issued, true);
  assert.equal(issuedEdit.floorPaise, 25000);
  assert.match(canEditInvoice({ status: 'unpaid' }, 'frontdesk').why, /Only the clinic owner can correct/);
  assert.match(canEditInvoice({ status: 'void' }, 'owner').why, /void/);
  assert.equal(canIssueInvoice({ status: 'draft', total_paise: 100 }, 'frontdesk').ok, true);
  assert.match(canIssueInvoice({ status: 'draft', total_paise: 0 }, 'owner').why, /nothing on it/);
  assert.match(canIssueInvoice({ status: 'unpaid' }, 'owner').why, /already been issued/);
});

test('the form writes through the database in a live workspace, and drafts are a choice', () => {
  const form = source('src/components/InvoiceForm.jsx');
  assert.match(form, /store\.saveInvoice\(\{/);
  assert.match(form, /issue: issueNow/);
  assert.match(form, /Save as draft/);
  assert.match(form, /canEditInvoice\(invoice, store\.role\)/);
  // The demo workspace keeps its own arithmetic; the live branch returns before it.
  assert.match(form, /if \(store\.mode === 'live'\) \{[\s\S]*?return;\n      \}\n      const payload = \{/);
});

test('schema 36 prices the bill, allocates the number, and hides a draft from money', () => {
  const sql = source('supabase/schema.sql');
  const start = sql.indexOf('§36 · SERVER-CONFIRMED BILLS, WRITTEN BY HAND');
  assert.ok(start > 0);
  const block = sql.slice(start);
  assert.match(block, /create or replace function public\.save_invoice/);
  assert.match(block, /create or replace function public\.issue_invoice/);
  assert.match(block, /create or replace function public\.allocate_invoice_number/);
  assert.match(block, /unknown bill field/);
  assert.match(block, /'DRAFT\/' \|\| left\(replace\(v_new_id::text, '-', ''\), 8\)/);
  assert.match(block, /has_role\(v_clinic, array\['owner', 'frontdesk'\]\)/);
  assert.match(block, /only the clinic owner can change a bill that has been saved/);
  assert.match(block, /i\.status not in \('void', 'draft'\)/, 'a draft is not billed');
  assert.match(block, /this bill is still a draft - issue it before taking money/);
  assert.match(block, /revoke execute on function public\.next_invoice_number/, 'the racy allocator leaves the browser');
});

test('correcting an issued bill shows the floor before anything is typed', () => {
  const form = source('src/components/InvoiceForm.jsx');
  assert.match(form, /const floorPaise = editCheck\.floorPaise \?\? 0;/);
  assert.match(form, /has already been taken against this bill\. The total cannot come to less than/);
  assert.match(form, /totals\.total < floorPaise/);
  assert.match(form, /'Save correction'/);
  // The correction is still the database's arithmetic: the screen sends lines, not totals.
  assert.match(form, /store\.saveInvoice\(\{/);
});

test('schema 37 corrects an issued bill without retyping the money', () => {
  const sql = source('supabase/schema.sql');
  const start = sql.indexOf('§37 · CORRECTING A BILL THAT HAS BEEN ISSUED');
  assert.ok(start > 0);
  const block = sql.slice(start);
  assert.match(block, /v_paid := greatest\(coalesce\(v_existing\.paid_paise, 0\), public\.invoice_paid_total\(v_existing\.id\)\)/);
  assert.match(block, /would come to % paise but % paise has already been taken/);
  assert.match(block, /v_status := case/);
  assert.match(block, /post_close = \(v_existing\.post_close or v_close is not null\)/);
  assert.match(block, /if v_existing\.status = 'draft' then/, 'a draft stays a draft');
  assert.doesNotMatch(block, /delete from public\.invoices/);
});
