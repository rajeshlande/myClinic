// Synthetic, isolated browser regression; never run this against a live clinic.
import assert from 'node:assert/strict';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { addDays, today } from '../../src/lib/dates.mjs';
const moduleName = process.env.MYCLINIC_PLAYWRIGHT ? pathToFileURL(path.resolve(process.env.MYCLINIC_PLAYWRIGHT)).href : 'playwright';
const { chromium } = await import(moduleName);
const base = new URL(process.env.MYCLINIC_QA_URL || 'http://localhost:5173');
if (base.protocol !== 'http:' || !['localhost', '127.0.0.1', '[::1]'].includes(base.hostname)) throw new Error('Use an unconfigured demo server on loopback only.');
const browser = await chromium.launch();
const initial = await browser.newPage();
await initial.goto(`${base.origin}/#/app/consultations`, {waitUntil:'networkidle'});
const seed = await initial.evaluate(() => JSON.parse(localStorage.getItem('myclinic.demo.v1')));
assert.equal(seed?.mode, 'demo');
await initial.close();
const day=today(), patient=seed.patients[0], doctor=seed.staff.find(s=>s.role!=='frontdesk');
const appt={...seed.appointments[0],id:'qa-findings-appt',patient_id:patient.id,doctor_id:doctor.id,scheduled_on:day,status:'completed',kind:'New consultation'};
const visit={...seed.consultations[0],id:'qa-findings-visit',patient_id:patient.id,doctor_id:doctor.id,appointment_id:appt.id,visited_on:day,complaint:'Synthetic billing test',follow_up_on:day,follow_up_done:false};
function fixture(){const s=structuredClone(seed);s.appointments.unshift(appt);s.consultations.unshift(visit, {...visit,id:'qa-future',appointment_id:null,visited_on:addDays(day,10),complaint:'Synthetic future visit'});s.invoices=s.invoices.filter(i=>i.appointment_id!==appt.id);return s;}
async function open(s){
  const context=await browser.newContext();
  await context.addInitScript(x=>{ if (!localStorage.getItem('myclinic.demo.v1')) localStorage.setItem('myclinic.demo.v1',JSON.stringify(x)); },s);
  const page=await context.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto(`${base.origin}/#/app/consultations`,{waitUntil:'networkidle'});
  return {context,page,errors};
}
const state=p=>p.evaluate(()=>JSON.parse(localStorage.getItem('myclinic.demo.v1')));
// Phase 3: one row is one <tr>; Rx is inline, the rest is behind the row's ⋯.
const row=p=>p.locator('[aria-label="Consultations"] tbody tr');
// Open the row's ⋯ and activate one item. The panel is `position: fixed` and the list
// re-renders under it, so Playwright's scroll-into-view can close it mid-click;
// dispatching the click on the item itself keeps the test about behaviour.
// Open a row's ⋯ and activate one item. The panel closes on scroll (so it never drifts
// away from its row), and Playwright scrolls to reach elements below the fold — so the
// trigger is clicked until `aria-expanded` is true, then the item is activated directly.
// The panel is portalled to <body> and closes on scroll, so Playwright's own click-scroll
// can open it and shut it again in the same breath. Open it, then check the panel is still
// there a moment later before trusting it.
async function openMenu(p,rowLoc){const trigger=rowLoc.locator('.record-menu button').first();for(let i=0;i<8;i++){await trigger.scrollIntoViewIfNeeded();await p.waitForTimeout(200);await trigger.click();await p.waitForTimeout(200);if(await trigger.getAttribute('aria-expanded')==='true'&&await p.locator('.record-menu-panel').count())return;await p.keyboard.press('Escape').catch(()=>{});}throw Error('row menu did not open');}
async function pick(p,rowLoc,label){await openMenu(p,rowLoc);await p.getByRole('menuitem',{name:label,exact:true}).evaluate((el)=>el.click());}
{
  const {context,page,errors}=await open(fixture());
  await page.getByRole('tab',{name:'Today',exact:true}).click();
  await page.getByPlaceholder('Search by patient, complaint or diagnosis').fill('Synthetic future visit');
  assert.equal(await page.getByText('Synthetic future visit',{exact:false}).count(),0);
  await page.getByRole('tab',{name:'7 days',exact:true}).click();
  assert.equal(await page.getByText('Synthetic future visit',{exact:false}).count(),0);
  await page.getByPlaceholder('Search by patient, complaint or diagnosis').fill('');
  await page.getByRole('button',{name:/\d+ due$/}).click();
  await page.waitForURL('**/#/app/follow-ups');
  await page.getByRole('heading',{name:/Recalls/}).waitFor();
  assert.deepEqual(errors,[]);await context.close();
  console.log('Local date bounds and follow-up navigation PASS');
}
{
  const {context,page,errors}=await open(fixture());
  await page.getByPlaceholder('Search by patient, complaint or diagnosis').fill('Synthetic billing test');
  await pick(page,row(page),'Create invoice');
  await page.waitForURL('**/#/invoice/**');
  let s=await state(page);let invoices=s.invoices.filter(i=>i.appointment_id===appt.id);
  assert.equal(invoices.length,1);assert.equal(invoices[0].consultation_id,visit.id);
  assert.equal(invoices[0].total_paise,doctor.fee_paise ?? s.clinic.consultation_fee_paise ?? 50000);
  await page.goto(`${base.origin}/#/app/consultations`,{waitUntil:'networkidle'});
  await page.getByPlaceholder('Search by patient, complaint or diagnosis').fill('Synthetic billing test');
  await pick(page,row(page),'View invoice');
  await page.waitForURL('**/#/invoice/**');s=await state(page);
  assert.equal(s.invoices.filter(i=>i.appointment_id===appt.id).length,1);
  assert.deepEqual(errors,[]);await context.close();
  console.log('Visit-kind fee and existing-invoice check PASS');
}
{
  const s=fixture();s.subscription={...s.subscription,status:'read_only'};
  const {context,page,errors}=await open(s);
  await page.getByPlaceholder('Search by patient, complaint or diagnosis').fill('Synthetic billing test');
  await pick(page,row(page),'Create invoice');
  await page.getByText(/subscription is read-only, so this change was not saved/i).waitFor();
  assert.equal((await state(page)).invoices.filter(i=>i.appointment_id===appt.id).length,0);
  await pick(page,row(page),'Mark follow-up done');
  await page.getByText(/subscription is read-only, so this change was not saved/i).first().waitFor();
  assert.equal((await state(page)).consultations.find(v=>v.id===visit.id).follow_up_done,false);
  assert.deepEqual(errors,[]);await context.close();
  console.log('Billing errors surfaced without JavaScript exception PASS');
}
{
  const s=fixture();
  s.consultations.unshift({...visit,id:'qa-standalone',appointment_id:null,complaint:'Synthetic standalone visit'});
  const {context,page,errors}=await open(s);
  await page.getByPlaceholder('Search by patient, complaint or diagnosis').fill('Synthetic standalone visit');
  const before=(await state(page)).invoices.length;
  const standalone=row(page).filter({hasText:'Synthetic standalone visit'}).first();
  await standalone.waitFor();
  await pick(page,standalone,'Create invoice');
  await page.getByText(/needs a manual billing review/i).waitFor();
  assert.equal((await state(page)).invoices.length,before);
  assert.deepEqual(errors,[]);await context.close();
  console.log('Unlinked legacy visit is not automatically billed PASS');
}
{
  const {context,page,errors}=await open(fixture());
  await page.getByRole('button',{name:'New consultation',exact:true}).first().click();
  await page.getByLabel('Patient *').selectOption({index:1});
  await page.getByLabel('Presenting complaint *').fill('Synthetic vital validation');
  await page.getByPlaceholder('e.g. 98.6').fill('200');
  await page.getByPlaceholder('e.g. 78').fill('999');
  await page.getByPlaceholder('e.g. 98',{exact:true}).fill('999');
  await page.getByRole('button',{name:'Save notes',exact:true}).click();
  assert.ok(await page.getByText('Temperature must be between 90 and 110 °F.').isVisible());
  assert.ok(await page.getByText('Pulse must be between 30 and 220 bpm.').isVisible());
  assert.ok(await page.getByText('SpO₂ must be between 50 and 100%.').isVisible());
  assert.equal((await state(page)).consultations.filter(v=>v.complaint==='Synthetic vital validation').length,0);
  assert.ok(await page.getByText(/Notes are not saved as a draft/).isVisible());
  await page.getByPlaceholder('e.g. 98.6').fill('98.6');
  await page.getByPlaceholder('e.g. 78').fill('78');
  await page.getByPlaceholder('e.g. 98',{exact:true}).fill('98');
  await page.getByRole('button',{name:'Save notes',exact:true}).click();
  await page.getByRole('dialog',{name:'Visit saved — what next?'}).waitFor();
  assert.equal((await state(page)).consultations.filter(v=>v.complaint==='Synthetic vital validation').length,1);
  assert.deepEqual(errors,[]);await context.close();
  console.log('Nested vitals rejected, valid vitals saved and unsaved-note warning PASS');
}
// The prescription line: four questions on one row, and no control cut off. The
// frequency select was the reason this check exists — "Three times a day (TDS)" does
// not fit the cell it sits in at three widths out of ten, and a truncated frequency
// is a misread dose. The label is now the words only, with the abbreviation in the
// field's own label, and the pad and the words are stacked so neither can be clipped.
{
  const {context,page,errors}=await open(fixture());
  await page.getByRole('button',{name:'New consultation',exact:true}).first().click();
  for (const [width,label] of [[1440,'1440px'],[1180,'1180px'],[820,'820px'],[390,'390px']]) {
    await page.setViewportSize({width,height:1000});
    await page.waitForTimeout(250);
    const measured = await page.evaluate(() => {
      const line = document.querySelector('.rx-line');
      if (!line) return null;
      const fields = [...line.querySelectorAll('.rx-line-grid > .field')];
      const sel = line.querySelector('.rx-f-when select');
      const cs = getComputedStyle(sel);
      const span = document.createElement('span');
      span.style.cssText = `position:absolute;visibility:hidden;white-space:nowrap;font:${cs.font}`;
      const need = [...sel.options].reduce((worst, opt) => {
        span.textContent = opt.textContent.trim();
        document.body.appendChild(span);
        const w = span.getBoundingClientRect().width;
        span.remove();
        return Math.max(worst, w);
      }, 0);
      const inner = sel.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - 22;
      return {
        fields: fields.length,
        tops: fields.map((f) => Math.round(f.getBoundingClientRect().top)),
        clipped: need > inner + 1,
        need: Math.round(need), inner: Math.round(inner),
        cardH: Math.round(line.getBoundingClientRect().height),
      };
    });
    assert.ok(measured, `no prescription line at ${label}`);
    assert.equal(measured.fields, 4, `${label}: the line asks four questions`);
    assert.equal(measured.clipped, false, `${label}: the frequency select is cut off (needs ${measured.need}px, has ${measured.inner}px)`);
    // Above 900 the four questions share one row; below it the line folds to two
    // columns and only dose and duration sit side by side.
    if (width > 900) assert.equal(new Set(measured.tops).size, 1, `${label}: the four fields start on one line`);
    console.log(`Prescription line at ${label}: four fields, frequency whole, ${measured.cardH}px tall PASS`);
  }
  assert.deepEqual(errors,[]);await context.close();
}
await browser.close();
