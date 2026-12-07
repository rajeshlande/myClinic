// Isolated synthetic demo-only browser regression. Never point this at live data.
import assert from 'node:assert/strict';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { addDays, today } from '../../src/lib/dates.mjs';
const moduleName=process.env.MYCLINIC_PLAYWRIGHT ? pathToFileURL(path.resolve(process.env.MYCLINIC_PLAYWRIGHT)).href : 'playwright';
const {chromium}=await import(moduleName);
const base=new URL(process.env.MYCLINIC_QA_URL || 'http://localhost:5173');
if(base.protocol!=='http:' || !['localhost','127.0.0.1','[::1]'].includes(base.hostname)) throw new Error('Use an unconfigured demo server on loopback only.');
const browser=await chromium.launch();const initial=await browser.newPage();await initial.goto(`${base.origin}/#/app/queue`,{waitUntil:'networkidle'});
const seed=await initial.evaluate(()=>JSON.parse(localStorage.getItem('myclinic.demo.v1')));assert.equal(seed?.mode,'demo');await initial.close();
const [d1,d2]=seed.staff.filter(x=>x.role!=='frontdesk' && x.active!==false);const day=today();
function fixture(){
  const s=structuredClone(seed);const patients=Array.from({length:5},(_,i)=>({...structuredClone(s.patients[i]),id:`qa-q-p${i}`,code:`QA-${i}`,full_name:`Fictional Queue Patient ${i}`}));
  s.patients=[...patients,...s.patients];const make=(id,patient,doctor,status,n,extra={})=>({...structuredClone(s.appointments[0]),id,patient_id:patient,doctor_id:doctor,scheduled_on:day,scheduled_at:'09:00',token_no:n,status,kind:'Follow-up',notes:'',reason:'',...extra});
  s.appointments=[make('qa-qa',patients[0].id,d1.id,'checked-in',1),make('qa-priority',patients[1].id,d1.id,'checked-in',2,{notes:'Priority token'}),make('qa-booked',patients[2].id,d1.id,'booked',3),make('qa-complete',patients[3].id,d2.id,'completed',1),make('qa-old',patients[4].id,d1.id,'checked-in',4,{scheduled_on:addDays(day,-1)}),make('qa-noshow',patients[4].id,d2.id,'no-show',3,{notes:'x'.repeat(1000)})];s.invoices=[];return s;
}
async function open(s, width=1440){const context=await browser.newContext({viewport:{width,height:900}});await context.addInitScript(x=>{if(!localStorage.getItem('myclinic.demo.v1'))localStorage.setItem('myclinic.demo.v1',JSON.stringify(x));},s);const page=await context.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));await page.goto(`${base.origin}/#/app/queue`,{waitUntil:'networkidle'});return {context,page,errors};}
const state=p=>p.evaluate(()=>JSON.parse(localStorage.getItem('myclinic.demo.v1')));
{
  const {context,page,errors}=await open(fixture());
  await page.getByRole('button',{name:'Issue token',exact:true}).first().click();
  await page.getByPlaceholder('Phone number, name or patient ID').fill('Fictional Queue Patient 0');
  await page.getByRole('button',{name:/Fictional Queue Patient 0/}).click();
  await page.getByLabel('Doctor *').selectOption(d2.id);
  const notice=await page.locator('[role=alert]').first().innerText();assert.ok(notice.includes(d1.full_name));assert.ok(!notice.includes(d2.full_name));
  await page.getByRole('button',{name:'Use T-01'}).click();await page.getByRole('heading',{name:'Existing token'}).waitFor();
  const svg=decodeURIComponent((await page.locator('.token-slip-preview img').getAttribute('src')).split(',').slice(1).join(','));
  assert.ok(svg.includes(d1.full_name));assert.ok(!svg.includes(d2.full_name));
  assert.ok(svg.includes('Please wait for your number'));assert.ok(!svg.includes('patients are ahead'));
  assert.deepEqual(errors,[]);await context.close();console.log('Existing token uses recorded doctor and does not invent an ETA PASS');
}
{
  const {context,page,errors}=await open(fixture(),390);
  const card=page.locator('section.no-break').filter({hasText:d2.full_name});
  await card.getByRole('button',{name:'New token',exact:true}).click();
  await page.getByRole('heading',{name:'Issue a token'}).waitFor();assert.equal(await page.getByLabel('Doctor *').inputValue(),d2.id);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth > innerWidth),false);
  assert.deepEqual(errors,[]);await context.close();console.log('Doctor-card token form defaults to that doctor, mobile layout PASS');
}
{
  const {context,page,errors}=await open(fixture());
  await page.getByRole('button',{name:'Previous day'}).click();
  assert.ok(await page.getByText(/historical or future queue/i).isVisible());
  assert.equal(await page.getByRole('button',{name:'Call next'}).isDisabled(),true);
  assert.equal(await page.getByRole('button',{name:'Issue token',exact:true}).first().isDisabled(),true);
  assert.equal((await state(page)).appointments.find(a=>a.id==='qa-old').status,'checked-in');
  assert.deepEqual(errors,[]);await context.close();console.log('Historical attendance and issue actions are disabled PASS');
}
{
  const {context,page,errors}=await open(fixture());
  const card=page.locator('section.no-break').filter({hasText:d1.full_name});
  assert.ok(await card.getByText('Priority · staff review').first().isVisible());
  const priority=card.locator('tr').filter({hasText:'Fictional Queue Patient 1'});await priority.getByRole('button',{name:'Call in',exact:true}).click();
  assert.equal((await state(page)).appointments.find(a=>a.id==='qa-priority').status,'in-consult');
  assert.equal((await state(page)).appointments.find(a=>a.id==='qa-qa').status,'checked-in');
  await page.getByRole('button',{name:'Display',exact:true}).click();const dialog=page.getByRole('dialog',{name:'Waiting-room display'});await dialog.waitFor();
  const copy=await dialog.innerText();assert.ok(copy.includes('T-02'));assert.ok(!copy.includes('Fictional Queue Patient'));assert.ok(!copy.includes(d1.full_name));assert.ok(copy.includes('Token numbers can be shared')); assert.ok(!copy.includes('Please proceed'));assert.ok(copy.includes('Please wait for staff'));
  const bg=await page.locator('.waiting-display-overlay').evaluate(el=>getComputedStyle(el).backgroundColor);assert.ok(!bg.includes('0.55'),bg);
  assert.deepEqual(errors,[]);await context.close();console.log('Manual priority selection and token-only opaque display PASS');
}
{
  const {context,page,errors}=await open(fixture());
  await page.getByRole('tab',{name:d1.full_name.replace(/^Dr\.?\s*/i,'Dr ')}).click();
  const issued=page.locator('.kpi').filter({hasText:'Tokens issued'});assert.equal((await issued.locator('.kpi-value').innerText()).trim(),'3');
  const waiting=page.locator('.kpi').filter({hasText:'Waiting now'});assert.equal((await waiting.locator('.kpi-value').innerText()).trim(),'2');
  const avg=page.locator('.kpi').filter({hasText:'Average wait'});assert.equal((await avg.locator('.kpi-value').innerText()).trim(),'—');
  assert.deepEqual(errors,[]);await context.close();console.log('Doctor-filtered totals and unavailable wait time PASS');
}
{
  const {context,page,errors}=await open(fixture());
  // Two tables hold this patient now (the token table and the completed-tokens panel), so
  // the row has to be found inside the token table by name.
  await page.locator('[aria-label^="Tokens ·"] tr').filter({hasText:'Fictional Queue Patient 3'}).getByRole('button',{name:'Bill',exact:true}).click();
  await page.getByRole('dialog').getByRole('button',{name:'Create invoice'}).click();
  await page.getByRole('heading',{name:'New invoice'}).waitFor();
  assert.equal(await page.getByLabel('Treating doctor').inputValue(),d2.id);
  assert.equal(await page.getByLabel('Treating doctor').isDisabled(),true);
  assert.equal(await page.getByLabel('Rate ₹').first().inputValue(),String(d2.follow_up_fee_paise / 100));
  assert.ok(page.url().includes('appointment=qa-complete'));
  await page.getByRole('button',{name:/^Save ·/}).click();await page.waitForURL('**/#/invoice/**');
  const invoices=(await state(page)).invoices.filter(i=>i.appointment_id==='qa-complete');assert.equal(invoices.length,1);assert.equal(invoices[0].doctor_id,d2.id);
  assert.deepEqual(errors,[]);await context.close();console.log('Queue billing preserves appointment, doctor and follow-up price PASS');
}
{
  const s=fixture();
  s.invoices=[{id:'qa-unrelated',patient_id:'qa-q-p3',appointment_id:'another-visit',issued_on:day,status:'unpaid',total_paise:40000,paid_paise:0}];
  const {context,page,errors}=await open(s);
  const row=page.locator('[aria-label^="Tokens ·"] tr').filter({hasText:'Fictional Queue Patient 3'});
  assert.equal(await row.getByRole('button',{name:'Review billing'}).count(),1);
  assert.equal(await row.getByRole('button',{name:/^Collect/}).count(),0);
  await page.goto(`${base.origin}/#/app/billing/new?patient=qa-q-p0&appointment=qa-complete`,{waitUntil:'networkidle'});
  await page.getByText('Invoice could not be opened').waitFor();
  assert.deepEqual(errors,[]);await context.close();console.log('Ambiguous invoice and mismatched appointment fail closed PASS');
}
{
  const s=fixture();
  s.appointments.unshift({...s.appointments[0],id:'qa-duplicate',doctor_id:d2.id,token_no:4});
  const {context,page,errors}=await open(s);
  await page.getByRole('button',{name:'Issue token',exact:true}).first().click();
  await page.getByPlaceholder('Phone number, name or patient ID').fill('Fictional Queue Patient 0');
  await page.getByRole('button',{name:/Fictional Queue Patient 0/}).click();
  await page.getByText(/Multiple tokens need manual review/).waitFor();
  assert.equal(await page.getByRole('button',{name:/^Use T-/}).count(),0);
  assert.deepEqual(errors,[]);await context.close();console.log('Multiple existing tokens require manual review PASS');
}
{
  const {context,page,errors}=await open(fixture());
  const card=page.locator('section.no-break').filter({hasText:d2.full_name});
  await card.getByRole('button',{name:'Mark T-03 arrived late'}).click();
  await page.getByText(/attendance note is full/i).waitFor();
  const a=(await state(page)).appointments.find(x=>x.id==='qa-noshow');assert.equal(a.status,'no-show');assert.equal(a.notes.length,1000);
  assert.deepEqual(errors,[]);await context.close();console.log('Full late-arrival note fails without erasing existing notes PASS');
}
await browser.close();
