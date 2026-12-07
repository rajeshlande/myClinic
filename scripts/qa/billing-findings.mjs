// Fictional data only. Run against an unconfigured loopback demo, never a clinic.
import assert from 'node:assert/strict';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { invoiceNumber } from '../../src/lib/ids.mjs';
const { chromium } = await import(process.env.MYCLINIC_PLAYWRIGHT ? pathToFileURL(path.resolve(process.env.MYCLINIC_PLAYWRIGHT)).href : 'playwright');
const server = new URL(process.env.MYCLINIC_QA_URL || 'http://localhost:4173');
if (server.protocol !== 'http:' || !['localhost','127.0.0.1','[::1]'].includes(server.hostname)) throw new Error('Use an unconfigured demo server on loopback only.');
const base=server.origin+'/#';const b=await chromium.launch();
try {
  const c=await b.newContext({viewport:{width:390,height:844},acceptDownloads:true});const p=await c.newPage();const errors=[];p.on('pageerror',e=>errors.push(e.message));
  await p.goto(base+'/app/billing');await p.getByRole('heading',{name:'Billing & collections'}).waitFor();let original=await p.evaluate(()=>JSON.parse(localStorage.getItem('myclinic.demo.v1')));assert.equal(original?.mode,'demo');
  const dates=await p.evaluate(()=>{const d=new Date(),fmt=x=>`${x.getFullYear()}-${String(x.getMonth()+1).padStart(2,'0')}-${String(x.getDate()).padStart(2,'0')}`;const today=fmt(d);d.setDate(d.getDate()-1);return {today,yesterday:fmt(d)}});
  let owner=original.staff.find(x=>x.role==='owner'),doctor=original.staff.find(x=>x.role==='doctor');owner.fee_paise=50000;doctor.fee_paise=90000;
  const patient={id:'qa-billing-patient',full_name:'Fictional Billing Patient',code:'PT-00001',phone:'',gender:'Other',tags:[],archived:false,created_at:'2025-01-01T00:00:00Z'};
  const baseInvoice={patient_id:patient.id,doctor_id:owner.id,issued_on:dates.yesterday,created_at:dates.yesterday+'T10:00:00Z',subtotal_paise:100000,discount_paise:0,tax_paise:0,total_paise:100000,paid_paise:20000,method:'upi',payment_ref:'REF-UPI',paid_on:dates.yesterday,status:'partial',lines:[{name:'Fictional charge',category:'Consultation',qty:1,rate_paise:100000,discount:0,tax_rate:0,total:100000}],branch_id:original.activeBranchId,payment_events:[{id:'event-upi',paid_on:dates.yesterday,method:'upi',amount_paise:20000,reference:'REF-UPI'}]};
  const seed={...original,patients:[patient],appointments:[],consultations:[],invoices:[],day_closes:[],clinic:{...original.clinic,upi_id:'fictional@upi',upi_qr_on_invoices:true}};
  // Phase 2 moved Billing onto RecordList: rows are <tr> under the table shell, and the
  // one action a row offers inline is Collect.
  const rows=()=>p.locator('[aria-label="Invoices"] tbody tr, .record-card');
  const invRow=(number)=>rows().filter({hasText:number});
  async function load(s,route='/app/billing') {await p.evaluate(x=>localStorage.setItem('myclinic.demo.v1',JSON.stringify(x)),s);await p.goto(base+route);await p.reload();await p.locator('.page, .doc-page').last().waitFor()}
  async function state(){return p.evaluate(()=>JSON.parse(localStorage.getItem('myclinic.demo.v1')))}
  async function form(s=seed){await load(s,'/app/billing/new?patient=qa-billing-patient');await p.getByRole('heading',{name:'New invoice'}).waitFor()}
  const records={...seed,invoices:[{...baseInvoice,id:'qa-old',number:'QA-OLD'}, {...baseInvoice,id:'qa-void',number:'QA-VOID',issued_on:dates.today,paid_paise:0,payment_events:[],status:'void'}]};
  await load(records);await p.getByRole('heading',{name:'Billing & collections'}).waitFor();
  assert.equal(await invRow('QA-VOID').getByRole('button',{name:'Collect'}).count(),0);
  assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  await p.goto(base+'/invoice/qa-void');await p.locator('.invoice-sheet').waitFor();
  assert.equal(await p.locator('.inv-upi').count(),0);assert.equal(await p.getByRole('button',{name:'WhatsApp'}).count(),0);
  // In demo mode the sheet says "Demo only — do not pay" before it ever says "Voided
  // invoice — do not pay"; both mean the same thing here: no payment request is offered.
  assert.match(await p.locator('.invoice-sheet').innerText(),/Voided invoice — do not pay|Demo only — do not pay/);assert.doesNotMatch(await p.locator('.invoice-sheet').innerText(),/Balance due|SCAN TO PAY/);
  console.log('void invoice has no payment request, QR, message or collect action PASS');
  await p.goto(base+'/app/billing');await p.getByRole('heading',{name:'Billing & collections'}).waitFor();
  await invRow('QA-OLD').getByRole('button',{name:'Collect'}).click();
  let dialog=p.getByRole('dialog');await dialog.getByLabel('Amount received').fill('300');await dialog.getByRole('tab',{name:'Cash'}).click();await dialog.getByLabel('Reference (optional)').fill('REF-CASH');
  await dialog.getByRole('button',{name:'Record ₹300'}).click();await dialog.waitFor({state:'hidden'});
  let inv=(await state()).invoices.find(x=>x.id==='qa-old');assert.equal(inv.paid_paise,50000);assert.deepEqual(inv.payment_events.map(e=>[e.amount_paise,e.method,e.reference]),[[20000,'upi','REF-UPI'],[30000,'cash','REF-CASH']]);
  assert.match(await p.locator('body').innerText(),/Collected today\n₹300/);
  await p.goto(base+'/invoice/qa-old');await p.locator('.invoice-sheet').waitFor();let text=await p.locator('.invoice-sheet').innerText();assert.match(text,/Tracked payments/);assert.match(text,/REF-UPI/);assert.match(text,/REF-CASH/);assert.match(text,/Paid · all methods/);
  await p.goto(base+'/app/day-close');await p.getByRole('heading',{name:'Day close'}).waitFor();assert.match(await p.locator('body').innerText(),/Cash in drawer\n₹300/);
  console.log('split payments retained; today and cash-drawer tracked by event date and method PASS');
  const legacy={...seed,invoices:[{...baseInvoice,id:'qa-legacy',number:'QA-LEGACY',payment_events:undefined}]};await load(legacy);assert.match(await p.locator('body').innerText(),/Tracked receipts today/);assert.match(await p.locator('body').innerText(),/Payment history is incomplete/);
  await rows().getByRole('button',{name:'Collect'}).click();dialog=p.getByRole('dialog');await dialog.getByLabel('Amount received').fill('900');assert.match(await dialog.innerText(),/exceeds the/);assert.equal(await dialog.getByRole('button',{name:/^Record/}).isDisabled(),true);
  await dialog.getByLabel('Amount received').fill('300');await dialog.getByRole('button',{name:'Record ₹300'}).click();await dialog.waitFor({state:'hidden'});inv=(await state()).invoices[0];assert.equal(inv.paid_paise,50000);assert.equal(inv.payment_events.length,1);assert.equal(inv.payment_events[0].amount_paise,30000);assert.match(await p.locator('body').innerText(),/incomplete/);
  await p.goto(base+'/app/day-close');await p.getByRole('heading',{name:'Day close'}).waitFor();assert.match(await p.locator('body').innerText(),/cannot be used for reconciliation/);assert.equal(await p.getByRole('button',{name:/^Close (today|\d)/}).isDisabled(),true);
  console.log('legacy payment amounts remain unknown and incomplete day close is blocked PASS');
  await form();assert.equal(await p.getByLabel('Record a payment now').isChecked(),false);
  await p.getByLabel('Payment method').selectOption('credit');await p.getByRole('button',{name:/^Save ·/}).click();await p.locator('.invoice-sheet').waitFor();inv=(await state()).invoices[0];assert.equal(inv.status,'unpaid');assert.equal(inv.paid_paise,0);assert.equal(inv.method,'credit');
  await form();await p.getByLabel('Payment method').selectOption('credit');await p.getByLabel('Record a payment now').check();await p.getByLabel('Payment amount received').fill('100');assert.match(await p.locator('body').innerText(),/Clinic credit is not a received payment/);assert.equal(await p.getByRole('button',{name:'Review invoice'}).isDisabled(),true);
  await form();await p.getByLabel('Record a payment now').check();await p.getByLabel('Payment amount received').fill('100');await p.getByLabel('Payment reference (optional)').fill('REF-FIRST');await p.getByRole('button',{name:/^Save ·/}).click();await p.locator('.invoice-sheet').waitFor();inv=(await state()).invoices[0];assert.equal(inv.paid_paise,10000);assert.equal(inv.payment_events[0].reference,'REF-FIRST');assert.equal(inv.payment_events[0].paid_on,dates.today);
  console.log('new invoices unpaid by default; credit blocked; explicit initial payment tracked PASS');
  await form();await p.getByLabel('Qty',{exact:true}).fill('0');assert.match(await p.locator('body').innerText(),/whole quantity/);assert.equal(await p.getByRole('button',{name:'Review invoice'}).isDisabled(),true);
  await p.getByLabel('Qty',{exact:true}).fill('1');await p.getByLabel('Bill discount ₹').fill('invalid');assert.match(await p.locator('body').innerText(),/valid bill discount/);
  await p.getByLabel('Bill discount ₹').fill('0');await p.getByLabel('Invoice date').fill('');assert.match(await p.locator('body').innerText(),/valid invoice date/);
  await p.getByLabel('Invoice date').fill(dates.today);await p.getByLabel('Record a payment now').check();await p.getByLabel('Payment amount received').fill('9999');assert.match(await p.locator('body').innerText(),/payment cannot exceed/);
  await p.getByLabel('Payment amount received').fill('bad');assert.match(await p.locator('body').innerText(),/valid payment amount/);
  console.log('invalid quantity, date, discount and overpayment blocked PASS');
  await form();await p.getByLabel('Rate ₹').fill('100');await p.getByLabel('GST %').selectOption('18');await p.getByLabel('Bill discount ₹').fill('50');assert.match(await p.locator('body').innerText(),/Bill-level discounts with GST require review/);assert.equal(await p.getByRole('button',{name:'Review invoice'}).isDisabled(),true);
  await p.getByLabel('Bill discount ₹').fill('0');await p.getByLabel('Discount ₹',{exact:true}).fill('50');assert.match(await p.locator('body').innerText(),/₹59/);
  await p.getByRole('button',{name:'Save · ₹59'}).click();await p.locator('.invoice-sheet').waitFor();assert.match(await p.locator('.invoice-sheet').innerText(),/Line discounts/);
  console.log('bill discount with GST blocked, reviewed line discount calculates tax on line and appears on invoice PASS');
  await form();assert.equal(await p.getByLabel('Rate ₹').inputValue(),'500');await p.getByLabel('Treating doctor').selectOption(doctor.id);assert.equal(await p.getByLabel('Rate ₹').inputValue(),'900');await p.getByLabel('Rate ₹').fill('123');await p.getByLabel('Treating doctor').selectOption(owner.id);assert.equal(await p.getByLabel('Rate ₹').inputValue(),'123');
  console.log('doctor change updates untouched fee but retains manual override PASS');
  const alt={...original.branches[0],id:'qa-other-branch',name:'Fictional other branch'};let numbered={...seed,branches:[...seed.branches,alt],branchScope:seed.activeBranchId,invoices:[{...baseInvoice,id:'one',number:invoiceNumber(1,dates.today),paid_paise:0,payment_events:[],status:'unpaid'},{...baseInvoice,id:'three',number:invoiceNumber(3,dates.today),paid_paise:0,payment_events:[],status:'unpaid',branch_id:alt.id}]};
  await form(numbered);assert.match(await p.locator('.consultation-workspace-head').innerText(),new RegExp(invoiceNumber(4,dates.today).replace(/[.*+?^${}()|[\]\\]/g,'\\$&')));await p.getByRole('button',{name:/^Save ·/}).click();await p.locator('.invoice-sheet').waitFor();inv=(await state()).invoices[0];assert.equal(inv.number,invoiceNumber(4,dates.today));
  console.log('demo numbering checks all branches and skips existing gaps PASS');
  assert.deepEqual(errors,[]);console.log('mobile layout and browser errors PASS');
} finally {await b.close()}
