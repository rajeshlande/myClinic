// Synthetic demo-only regression; never use a configured/live clinic.
import assert from 'node:assert/strict';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { today,addDays } from '../../src/lib/dates.mjs';
const base=new URL(process.env.MYCLINIC_QA_URL || 'http://localhost:5173');
if(base.protocol!=='http:' || !['localhost','127.0.0.1','[::1]'].includes(base.hostname)) throw new Error('Use an unconfigured demo server on loopback only.');
const name=process.env.MYCLINIC_PLAYWRIGHT ? pathToFileURL(path.resolve(process.env.MYCLINIC_PLAYWRIGHT)).href : 'playwright';
const {chromium}=await import(name);const browser=await chromium.launch();const initial=await browser.newPage();
await initial.goto(`${base.origin}/#/app/follow-ups`,{waitUntil:'networkidle'});const seed=await initial.evaluate(()=>JSON.parse(localStorage.getItem('myclinic.demo.v1')));assert.equal(seed?.mode,'demo');await initial.close();
const doctors=seed.staff.filter(x=>x.role!=='frontdesk' && x.active!==false), day=today(), tomorrow=addDays(day,1);
function fixture(n=3){const s=structuredClone(seed);s.patients=Array.from({length:n},(_,i)=>({...s.patients[i%s.patients.length],id:`qa-fu-p${i}`,full_name:`Fictional Followup ${i}`,phone:'9876501234',wa_opt_in:true}));s.appointments=[];s.consultations=[];s.invoices=[];s.reminders=[];return s}
function visit(id,i,extra={}){return {...seed.consultations[0],id,patient_id:`qa-fu-p${i}`,doctor_id:doctors[1].id,visited_on:addDays(day,-10),follow_up_on:tomorrow,follow_up_done:false,diagnoses:['Fictional diagnosis'],...extra}}
async function open(s,width=1440){const context=await browser.newContext({viewport:{width,height:900}});await context.addInitScript(x=>{if(!localStorage.getItem('myclinic.demo.v1'))localStorage.setItem('myclinic.demo.v1',JSON.stringify(x));window.__links=[];window.open=()=>({opener:null,location:{set href(value){window.__links.push(value)}},close(){}});Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async(text)=>{window.__copied=text}}})},s);const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));await page.goto(`${base.origin}/#/app/follow-ups`,{waitUntil:'networkidle'});return {context,page,errors}}
const state=p=>p.evaluate(()=>JSON.parse(localStorage.getItem('myclinic.demo.v1')));
// The queue and the recall list are record lists (Phase 3): a row is a <tr> in a table,
// its inline action is one button, and everything else is behind the row's ⋯.
const queueRows=p=>p.locator('[aria-label="Reminder queue"] tbody tr');
const recallRow=(p,name)=>p.locator('[aria-label="Recalls"] tbody tr').filter({hasText:name});
// Open the row's ⋯ and activate one item. The panel is `position: fixed` and the list
// re-renders under it, so Playwright's scroll-into-view can close it again mid-click;
// dispatching the click on the item itself keeps the test about behaviour, not scrolling.
// Open a row's ⋯ and activate one item. The panel closes on scroll (so it never drifts
// away from its row), and Playwright scrolls to reach elements below the fold — so the
// trigger is clicked until `aria-expanded` is true, then the item is activated directly.
// The panel is portalled to <body> and closes on scroll, so Playwright's own click-scroll
// can open it and shut it again in the same breath. Open it, then check the panel is still
// there a moment later before trusting it.
async function openMenu(p,rowLoc){const trigger=rowLoc.locator('.record-menu button').first();for(let i=0;i<8;i++){await trigger.scrollIntoViewIfNeeded();await p.waitForTimeout(200);await trigger.click();await p.waitForTimeout(200);if(await trigger.getAttribute('aria-expanded')==='true'&&await p.locator('.record-menu-panel').count())return;await p.keyboard.press('Escape').catch(()=>{});}throw Error('row menu did not open');}
async function pick(p,rowLoc,label){await openMenu(p,rowLoc);await p.getByRole('menuitem',{name:label,exact:true}).evaluate((el)=>el.click());}
async function finish(c,e){assert.deepEqual(e,[]);await c.close()}
{
 const s=fixture();s.consultations=[visit('qa-v',0)];const {context,page,errors}=await open(s);
 await pick(page,recallRow(page,'Fictional Followup 0'),'Book appointment');
 assert.equal(await page.getByLabel('Doctor *').inputValue(),doctors[1].id);assert.equal(await page.getByLabel('Date *').inputValue(),tomorrow);assert.equal(await page.getByLabel('Visit type').inputValue(),'Follow-up');
 await finish(context,errors);console.log('Book carries the patient, treating doctor, advised date and follow-up type PASS');
}
{
 const s=fixture();s.patients[0].wa_opt_in=false;s.consultations=[visit('qa-v',0)];const {context,page,errors}=await open(s);
 assert.equal(await queueRows(page).count(),0);assert.ok(await page.getByText(/opted out of WhatsApp/).isVisible());
 assert.equal(await page.getByRole('button',{name:'Remind'}).isDisabled(),true);assert.equal(await page.evaluate(()=>window.__links.length),0);
 await finish(context,errors);console.log('Opt-out blocks queue and recall composer PASS');
}
{
 const s=fixture();s.consultations=[visit('qa-v',0)];const {context,page,errors}=await open(s);
 const row=queueRows(page);await pick(page,row,'Open WhatsApp');
 assert.equal(await page.evaluate(()=>window.__links.length),1);assert.equal((await state(page)).reminders[0].status,'opened');
 assert.equal(await row.count(),1);
 await row.locator('.record-menu button').first().click();
 assert.equal(await page.getByRole('menuitem',{name:'Mark sent',exact:true}).isEnabled(),true);
 await page.getByRole('menuitem',{name:'Mark sent',exact:true}).click();
 assert.equal((await state(page)).reminders[0].status,'sent');assert.equal(await row.count(),0);
 await finish(context,errors);console.log('Opened remains actionable; manually marked sent is suppressed PASS');
}
{
 const s=fixture();s.consultations=[visit('qa-v',0)];const {context,page,errors}=await open(s);
 await page.evaluate(()=>{window.open=()=>null;Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async()=>{throw Error('blocked')}}})});
 await pick(page,queueRows(page),'Open WhatsApp');await page.getByText(/Nothing was copied or logged/).waitFor();
 assert.equal((await state(page)).reminders.length,0);assert.equal(await queueRows(page).count(),1);
 await finish(context,errors);console.log('Failed popup and clipboard do not produce a false log PASS');
}
{
 const s=fixture();s.consultations=[visit('qa-v',0)];const {context,page,errors}=await open(s);
 await page.getByRole('button',{name:'Remind'}).click();const modal=page.getByRole('dialog',{name:'Reminder message'});
 assert.doesNotMatch(await modal.locator('pre').innerText(),/will be available|same session/);await modal.getByRole('button',{name:'Copy message'}).click();
 assert.equal((await state(page)).reminders[0].status,'copied');assert.equal(await queueRows(page).count(),1);
 await finish(context,errors);console.log('Recall composer uses the shared log and does not invent doctor availability PASS');
}
{
 const s=fixture();s.consultations=[visit('qa-v',0)];s.appointments=[{...seed.appointments[0],id:'qa-booked',patient_id:'qa-fu-p0',doctor_id:doctors[1].id,scheduled_on:tomorrow,scheduled_at:'09:00',status:'booked',kind:'Follow-up'}];
 const {context,page,errors}=await open(s);const row=queueRows(page).filter({hasText:'Follow-up'}).first();
 // The state column says "Review" and the actions say why they cannot run — a disabled
 // menu item keeps its reason instead of vanishing.
 assert.match(await row.innerText(),/Review/);
 await openMenu(page,row);
 assert.equal(await page.getByRole('menuitem',{name:'Open WhatsApp',exact:true}).isDisabled(),true);
 // The reason is printed under the item, so a phone gets it without a hover.
 assert.match(await page.getByRole('menuitem',{name:'Open WhatsApp',exact:true}).evaluate((el)=>el.title),/existing booking/);
 assert.match(await page.getByRole('menuitem',{name:'Open WhatsApp',exact:true}).innerText(),/existing booking/);
 await page.keyboard.press('Escape');
 assert.equal(await recallRow(page,'Fictional Followup 0').getByRole('button',{name:'Remind'}).isDisabled(),true);
 await finish(context,errors);console.log('Possible existing booking requires review; recall is not automatically closed PASS');
}
{
 const s=fixture(45);s.consultations=s.patients.map((_,i)=>visit(`v${i}`,i));const {context,page,errors}=await open(s);
 // The queue pages six at a time; the recall list below pages twenty. Counts finish with
 // "Show 3 more", so the label is matched loosely and scoped to the queue's own footer.
 const queue=page.locator('.record-list').filter({has:page.locator('[aria-label="Reminder queue"]')});
 const more=queue.locator('.record-foot').getByRole('button',{name:/Show \d+ more/});
 for(let i=0;i<12&&await more.count();i++){await more.first().click();await page.waitForTimeout(60)}
 assert.equal(await queueRows(page).count(),45);await finish(context,errors);console.log('All 45 queued reminders are reachable PASS');
}
{
 const s=fixture(11);s.consultations=s.patients.map((_,i)=>visit(`l${i}`,i,{visited_on:addDays(day,-100-i),follow_up_on:null}));s.consultations.push(visit('up',0));
 const {context,page,errors}=await open(s,390);assert.equal((await page.locator('.kpi').filter({hasText:'Gone quiet'}).locator('.kpi-value').innerText()).trim(),'10');
 await page.getByRole('tab',{name:'30 days'}).click();assert.equal(await page.locator('.kpi').filter({hasText:'Next 30 days'}).count(),1);
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
 await finish(context,errors);console.log('Lapsed count, range label and mobile layout PASS');
}
{
 const s=fixture();const {context,page,errors}=await open(s);await page.goto(`${base.origin}/#/app/consultations`);
 await page.getByRole('button',{name:'New consultation',exact:true}).first().click();await page.getByLabel('Patient *').selectOption({index:1});
 await page.getByLabel('Presenting complaint *').fill('Fictional no recall');assert.equal(await page.getByLabel('Follow-up on').inputValue(),'');
 await page.getByRole('button',{name:'Save notes',exact:true}).click();await page.getByRole('dialog',{name:'Visit saved — what next?'}).waitFor();
 const saved=(await state(page)).consultations.find(c=>c.complaint==='Fictional no recall');assert.equal(saved.follow_up_on,null);
 await finish(context,errors);console.log('Blank follow-up date saves no recall PASS');
}
{
 const s=fixture();const {context,page,errors}=await open(s);await page.goto(`${base.origin}/#/app/consultations`);
 await page.getByRole('button',{name:'New consultation',exact:true}).first().click();await page.getByLabel('Patient *').selectOption({index:1});
 await page.getByLabel('Presenting complaint *').fill('Fictional explicit recall');await page.getByLabel('Follow-up on').fill(tomorrow);
 await page.getByRole('button',{name:'Save notes',exact:true}).click();await page.getByRole('dialog',{name:'Visit saved — what next?'}).waitFor();
 assert.equal((await state(page)).consultations.find(c=>c.complaint==='Fictional explicit recall').follow_up_on,tomorrow);
 await finish(context,errors);console.log('Explicit clinician-selected recall date is preserved PASS');
}
await browser.close();
