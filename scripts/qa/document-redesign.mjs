// Fictional demo data only. Run on an unconfigured loopback Vite server.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
const {chromium} = await import(process.env.MYCLINIC_PLAYWRIGHT ? pathToFileURL(path.resolve(process.env.MYCLINIC_PLAYWRIGHT)).href : 'playwright');
const url = new URL(process.env.MYCLINIC_QA_URL || 'http://localhost:5173');
if(url.protocol !== 'http:' || !['localhost','127.0.0.1','[::1]'].includes(url.hostname)) throw Error('Only a loopback demo server is allowed');
const template=process.env.MYCLINIC_QA_TEMPLATE || 'pad';
if(!['pad','clean','classic'].includes(template)) throw Error('Unknown prescription template');
const out=process.env.MYCLINIC_QA_OUTPUT || '/tmp/myclinic-doc-redesign';fs.mkdirSync(out,{recursive:true});
const browser=await chromium.launch();
try {
  const seedPage=await browser.newPage();await seedPage.route('**/*',r=>new URL(r.request().url()).origin===url.origin?r.continue():r.abort());
  await seedPage.goto(url.origin+'/#/app/billing',{waitUntil:'domcontentloaded'});await seedPage.getByRole('heading',{name:'Billing & collections'}).waitFor();
  const seed=await seedPage.evaluate(()=>JSON.parse(localStorage.getItem('myclinic.demo.v1')));assert.equal(seed.mode,'demo');await seedPage.close();
  seed.clinic.name='Fictional Cedar Clinic';seed.clinic.brand_color='#2356a3';seed.clinic.logo_wide_url='data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="100" height="30"><rect width="100" height="30" fill="#2356a3"/><text x="8" y="21" fill="white">CEDAR</text></svg>');seed.clinic.logo_on_documents=true;seed.clinic.upi_id='fictional@upi';seed.clinic.upi_qr_on_invoices=true;
  for (const [n,status] of [[2,'unpaid'],[30,'partial'],[2,'void'],[2,'paid']]) {
    const invoice=structuredClone(seed.invoices[0]);invoice.id=`qa-doc-${n}-${status}`;invoice.number=`QA-${n}-${status.toUpperCase()}`;invoice.status=status;
    invoice.lines=Array.from({length:n},(_,i)=>({name:`Fictional service ${String(i+1).padStart(2,'0')}`,category:'Sample service',qty:1,rate_paise:50000,discount:0,tax_rate:0,total:50000}));
    invoice.subtotal_paise=n*50000;invoice.total_paise=n*50000;invoice.discount_paise=0;invoice.tax_paise=0;invoice.paid_paise=status==='paid'?invoice.total_paise:status==='partial'?50000:0;invoice.notes='Fictional invoice note for layout test.';seed.invoices.unshift(invoice);
  }
  const rx=structuredClone(seed.consultations[0]);rx.id='qa-long-prescription';rx.rx_number='QA-RX-LONG';
  rx.prescription=Array.from({length:25},(_,i)=>({drug:`Fictional medicine ${String(i+1).padStart(2,'0')}`,dose:'1 tablet',frequency:'Twice a day',duration:'5 days',instructions:'After food'}));
  rx.advice='Fictional advice for printing verification.';seed.consultations.unshift(rx);
  const context=await browser.newContext({viewport:{width:390,height:844},colorScheme:'dark'});
  await context.route('**/*',r=>new URL(r.request().url()).origin===url.origin?r.continue():r.abort());
  await context.addInitScript(({s,template})=>{localStorage.setItem('myclinic.demo.v1',JSON.stringify(s));localStorage.setItem('myclinic.theme','dark');localStorage.setItem('myclinic.prescription-template',template)}, {s:seed,template});
  const page=await context.newPage();page.setDefaultTimeout(15000);const errors=[];page.on('pageerror',e=>errors.push(e.message));
  for (const [n,status] of [[2,'unpaid'],[30,'partial'],[2,'void'],[2,'paid']]) {
    await page.goto(`${url.origin}/#/invoice/qa-doc-${n}-${status}`,{waitUntil:'domcontentloaded'});await page.locator('.invoice-sheet').waitFor();
    if (n===2 && status==='unpaid') { await page.evaluate(()=>{window.__printCalls=0;window.print=()=>window.__printCalls++}); await page.getByRole('button',{name:'Print / PDF'}).click();await page.waitForFunction(()=>window.__printCalls===1); }
    assert.equal(await page.locator('.invoice-sheet .doc-logo').count(),1);assert.equal(await page.locator('.document-demo').count(),1);assert.equal(await page.locator('.inv-upi-code').count(),0);
    assert.match(await page.locator('.invoice-sheet').innerText(),/DEMO · NOT SERVER-CONFIRMED · NOT FOR PAYMENT/);
    if(status==='void') assert.match(await page.locator('.invoice-sheet').innerText(),/Void/);
    await page.emulateMedia({media:'print'});assert.equal(await page.locator('.doc-table tbody tr').count(),n);await page.evaluate(()=>document.fonts.ready);
    await page.pdf({path:`${out}/invoice-${n}-${status}.pdf`,format:'A4',printBackground:true,preferCSSPageSize:true});
    if(n===2 && status==='unpaid') {await page.screenshot({path:`${out}/invoice-print.png`,fullPage:true});}
    await page.emulateMedia({media:'screen'});
  }
  await page.goto(`${url.origin}/#/prescription/${seed.consultations[1].id}`,{waitUntil:'domcontentloaded'});await page.locator('.rx-document').waitFor();await page.emulateMedia({media:'print'});await page.pdf({path:`${out}/prescription.pdf`,format:'A4',printBackground:true,preferCSSPageSize:true});
  await page.emulateMedia({media:'screen'});await page.goto(`${url.origin}/#/prescription/qa-long-prescription`,{waitUntil:'domcontentloaded'});await page.locator('.rx-document').waitFor();assert.equal(await page.locator('.rx-document').getAttribute('data-rx-template'),template);await page.emulateMedia({media:'print'});await page.pdf({path:`${out}/prescription-long.pdf`,format:'A4',printBackground:true,preferCSSPageSize:true});
  await page.emulateMedia({media:'screen'});await page.goto(`${url.origin}/#/app/reports`,{waitUntil:'domcontentloaded'});await page.locator('.workspace-print-document').waitFor();await page.emulateMedia({media:'print'});assert.equal(await page.locator('.workspace-print-header').isVisible(),true);await page.pdf({path:`${out}/report.pdf`,format:'A4',printBackground:true,preferCSSPageSize:true});
  await page.emulateMedia({media:'screen'});await page.goto(`${url.origin}/#/app/patients/${seed.patients[0].id}`,{waitUntil:'domcontentloaded'});await page.locator('.patient-chart-print').waitFor();await page.emulateMedia({media:'print'});await page.pdf({path:`${out}/chart.pdf`,format:'A4',printBackground:true,preferCSSPageSize:true});
  await page.emulateMedia({media:'screen'});await page.getByRole('tab',{name:/Billing/}).click();await page.emulateMedia({media:'print'});assert.ok(await page.locator('button.li-main:visible').count()>0);await page.pdf({path:`${out}/chart-billing.pdf`,format:'A4',printBackground:true,preferCSSPageSize:true});
  assert.deepEqual(errors,[]);console.log('Fictional invoice, prescription, report and current-tab chart PDFs generated without page errors.');await context.close();
} finally {await browser.close()}
