// Fictional demo-only regression. Never point this at a configured/live server.
import assert from 'node:assert/strict';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { today, addDays } from '../../src/lib/dates.mjs';
const base = new URL(process.env.MYCLINIC_QA_URL || 'http://localhost:5173');
if (base.protocol !== 'http:' || !['localhost', '127.0.0.1', '[::1]'].includes(base.hostname)) throw new Error('Use an unconfigured demo server on loopback only.');
const moduleName = process.env.MYCLINIC_PLAYWRIGHT ? pathToFileURL(path.resolve(process.env.MYCLINIC_PLAYWRIGHT)).href : 'playwright';
const { chromium } = await import(moduleName);
const browser = await chromium.launch();
const first = await browser.newPage();
await first.goto(`${base.origin}/#/app/appointments`, { waitUntil: 'networkidle' });
const seed = await first.evaluate(() => JSON.parse(localStorage.getItem('myclinic.demo.v1')));
assert.equal(seed?.mode, 'demo'); await first.close();
const day=today(), future=addDays(day,4), old=addDays(day,-1);
const [doctor1,doctor2]=seed.staff.filter((d)=>d.role!=='frontdesk' && d.active!==false);
function fixture() {
  const s=structuredClone(seed);
  s.staff.forEach(d=>{d.closed_weekdays=[];d.closed_dates=[]});
  s.clinic.closed_weekdays=[];s.clinic.closed_dates=[];s.appointments=[];
  s.patients=s.patients.slice(0,4).map((p,i)=>({...p,id:`qa-ap-p${i}`,full_name:`Fictional Appointment Patient ${i}`}));
  return s;
}
function appt(id, patient, status, options={}) {
  return {...seed.appointments[0],id,patient_id:`qa-ap-p${patient}`,doctor_id:doctor1.id,scheduled_on:future,scheduled_at:'09:00',duration_minutes:15,status,notes:'',...options};
}
async function open(s, date=future, width=1440) {
  const context=await browser.newContext({viewport:{width,height:900}});
  await context.addInitScript(x=>{if(!localStorage.getItem('myclinic.demo.v1'))localStorage.setItem('myclinic.demo.v1',JSON.stringify(x));},s);
  const page=await context.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto(`${base.origin}/#/app/appointments?date=${date}`,{waitUntil:'networkidle'});
  return {context,page,errors};
}
const state=p=>p.evaluate(()=>JSON.parse(localStorage.getItem('myclinic.demo.v1')));
async function finish(context,errors){assert.deepEqual(errors,[]);await context.close()}
{
  const s=fixture();s.clinic.closed_dates=[future];const {context,page,errors}=await open(s);
  assert.equal(await page.getByRole('button',{name:/Available slot/}).count(),0);
  assert.equal((await page.locator('.kpi-tile').filter({hasText:'Free slots'}).locator('.kpi-num').innerText()).trim(),'0');
  await page.getByRole('tab',{name:'Week'}).click();assert.ok(await page.locator('.week-cell').getByText('closed').count()>=2);
  await finish(context,errors);console.log('Clinic holiday: day and week show no availability PASS');
}
{
  const s=fixture();s.clinic.closed_dates=[addDays(future,1)];const {context,page,errors}=await open(s);
  await page.getByRole('button',{name:'New',exact:true}).click();
  await page.getByRole('button',{name:/Fictional Appointment Patient 0/}).click();
  await page.getByRole('button',{name:'09:00',exact:true}).click();
  await page.getByLabel('Date *').fill(addDays(future,1));
  await page.getByRole('button',{name:'Confirm booking'}).click();
  assert.ok(await page.getByText(/choose another date/i).count());assert.equal((await state(page)).appointments.length,0);
  await page.getByLabel('Date *').fill(future);await page.getByLabel('Doctor *').selectOption(doctor2.id);
  await page.getByRole('button',{name:'Confirm booking'}).click();
  assert.ok(await page.getByText(/whole visit must fit/i).count());assert.equal((await state(page)).appointments.length,0);
  await finish(context,errors);console.log('Stale time cannot book a holiday or another doctor’s closed session PASS');
}
{
  const s=fixture();s.clinic.closed_dates=[future];const {context,page,errors}=await open(s);
  await page.getByRole('button',{name:'New',exact:true}).click();
  assert.equal(await page.getByLabel('Doctor *').inputValue(),doctor1.id);
  assert.ok(await page.getByText(/no slots are offered/i).count());
  await finish(context,errors);console.log('New form doctor and no-slot state agree PASS');
}
{
  const s=fixture();s.appointments=[appt('qa-one',0,'booked'),appt('qa-two',1,'booked',{scheduled_at:'09:30'})];
  const {context,page,errors}=await open(s);await page.goto(`${base.origin}/#/app/appointments/qa-one/edit`);
  await page.getByLabel('Duration').selectOption('45');
  const warning=await page.getByText(/slot is already reserved/i).first().innerText();assert.ok(!warning.includes('Fictional Appointment Patient 0'));
  await page.getByRole('button',{name:'Save',exact:true}).click();
  assert.equal((await state(page)).appointments.find(a=>a.id==='qa-one').duration_minutes,15);
  await finish(context,errors);console.log('Longer reschedule rejects overlap without misidentifying the patient PASS');
}
{
  const s=fixture();s.appointments=[appt('qa-cancel',0,'cancelled'),appt('qa-replacement',1,'booked')];
  const {context,page,errors}=await open(s);await page.getByRole('tab',{name:'List'}).click();
  await page.locator('[aria-label="Appointments"] tbody tr').filter({hasText:'Fictional Appointment Patient 0'}).getByRole('button',{name:'Undo'}).click();
  await page.getByText(/slot is now occupied/i).waitFor();assert.equal((await state(page)).appointments[0].status,'cancelled');
  await finish(context,errors);console.log('Undo refuses a reoccupied slot PASS');
}
{
  const s=fixture();s.appointments=[appt('qa-old',0,'booked',{scheduled_on:old})];const {context,page,errors}=await open(s,old);
  assert.equal(await page.getByRole('button',{name:'Check in'}).first().isDisabled(),true);
  assert.equal(await page.getByRole('button',{name:'Mark no-show'}).first().isDisabled(),true);
  await page.goto(`${base.origin}/#/app/appointments/qa-old/edit`);await page.getByText('Appointment could not be opened').waitFor();
  assert.equal((await state(page)).appointments[0].status,'booked');
  await finish(context,errors);console.log('Historical attendance and rescheduling blocked PASS');
}
{
  const s=fixture();s.appointments=[appt('qa-done',0,'completed')];const {context,page,errors}=await open(s);
  assert.equal(await page.getByRole('button',{name:'Reschedule'}).count(),0);
  await page.goto(`${base.origin}/#/app/appointments/qa-done/edit`);await page.getByText('Appointment could not be opened').waitFor();
  assert.equal((await state(page)).appointments[0].scheduled_on,future);
  await finish(context,errors);console.log('Completed appointments cannot be rescheduled via board or direct URL PASS');
}
{
  const s=fixture();s.appointments=[appt('qa-missed',0,'booked',{scheduled_on:day})];const {context,page,errors}=await open(s,day);
  await page.getByRole('button',{name:'Mark no-show'}).first().click();
  assert.match(await page.locator('.undo-strip').innerText(),/marked as a no-show.*slot remains reserved/s);
  await page.getByRole('tab',{name:'List'}).click();const row=page.locator('[aria-label="Appointments"] tbody tr').filter({hasText:'Fictional Appointment Patient 0'});
  await row.locator('.record-menu button').first().click();
  await page.getByRole('menuitem',{name:'Cancel & release slot',exact:true}).click();
  await page.getByRole('button',{name:'Cancel appointment',exact:true}).click();
  assert.equal((await state(page)).appointments[0].status,'cancelled');
  await finish(context,errors);console.log('No-show stays reserved until explicit cancellation PASS');
}
{
  const s=fixture();s.appointments=[appt('qa-future',0,'booked')];const {context,page,errors}=await open(s,future,390);
  assert.equal(await page.getByRole('button',{name:'Check in'}).first().isDisabled(),true);
  assert.equal(await page.getByRole('button',{name:'Mark no-show'}).first().isDisabled(),true);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  await page.getByRole('button',{name:'New',exact:true}).click();
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  await finish(context,errors);console.log('Future attendance blocked and 390px layout fits PASS');
}
await browser.close();
