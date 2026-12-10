import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { reminderDrafts, reminderKey } from '../src/lib/daybook.mjs';
import * as messages from '../src/lib/messages.mjs';
const now = new Date('2027-01-10T12:00:00');
const day='2027-01-10', patient={id:'p',full_name:'Fictional Person',phone:'9876501234'}, doctor={id:'d',full_name:'Doctor Example'};
const visit={id:'v',patient_id:'p',doctor_id:'d',visited_on:'2027-01-01',follow_up_on:day,follow_up_done:false};
const base={patients:[patient],doctors:[doctor],consultations:[visit],now};
const log=(status,logged_on=day)=>({draft_key:reminderKey('follow-up','v'),status,logged_on});

test('opt-out and unusable numbers never yield a sendable draft',()=>{
  for (const p of [{...patient,wa_opt_in:false},{...patient,phone:'123'}]) {
    const q=reminderDrafts({...base,patients:[p]});assert.equal(q.total,0);assert.equal(q.blocked.length,1);
  }
});
test('copied and opened remain actionable; sent and skipped have distinct windows',()=>{
  for (const status of ['copied','opened']) assert.equal(reminderDrafts({...base,log:[log(status)]}).total,1);
  assert.equal(reminderDrafts({...base,log:[log('sent')]}).total,0);
  assert.equal(reminderDrafts({...base,log:[log('skipped')]}).total,0);
  assert.equal(reminderDrafts({...base,log:[log('skipped','2027-01-09')]}).total,1);
});
test('possible bookings are flagged rather than claimed to satisfy a recall',()=>{
  const appt={id:'a',patient_id:'p',doctor_id:'d',kind:'Follow-up',status:'booked',scheduled_on:'2027-01-11',scheduled_at:'09:00'};
  const q=reminderDrafts({...base,appointments:[appt]});
  const recall=q.drafts.find(x=>x.kind==='follow-up');assert.equal(recall.possibleBooking,true);
  assert.doesNotMatch(recall.text,/will be available|same session/);
});
test('default reminder queue can surface more than forty rows',()=>{
  const q=reminderDrafts({...base,consultations:Array.from({length:45},(_,i)=>({...visit,id:`v${i}`}))});
  assert.equal(q.total,45);assert.equal(q.drafts.length,45);
});
test('blank clinical follow-up is explicit and migration restricts financial reminder roles',()=>{
  const form=readFileSync(new URL('../src/components/ConsultationForm.jsx',import.meta.url),'utf8');
  const sql=readFileSync(new URL('../supabase/schema.sql',import.meta.url),'utf8');
  assert.match(form,/follow_up_on: draft\.follow_up_on \|\| null/);
  const migration=sql.slice(sql.indexOf('do $migration22$'));
  assert.match(migration,/kind not in \('balance','invoice'\)/);
  assert.match(migration,/reminder_kind_immutable/);
  assert.match(migration,/set schema_version = 22/);
});


test('follow-up reminder writes fail closed in live mode pending server-confirmed logging',()=>{
  const page=readFileSync(new URL('../src/pages/FollowUps.jsx',import.meta.url),'utf8');
  // The refusal is in the handler, and the reason is on the control that is refused — not in a standing banner.
  // 1.59.1 removed the banner; the fail-closed guard is what the test is really about and it is untouched.
  assert.match(page,/storeRef\.current\.mode === 'live'\).*Reminder actions are temporarily disabled until logging is server-confirmed/s);
  assert.match(page,/Reminder actions are disabled in live mode/);
  assert.doesNotMatch(page,/Server-confirmed reminder logging and cross-device deduplication are not yet available/);
});
test('a recall whose Remind is dead says why in the row, not only in a tooltip',()=>{
  const page=readFileSync(new URL('../src/pages/FollowUps.jsx',import.meta.url),'utf8');
  const menu=readFileSync(new URL('../src/components/lists/RowMenu.jsx',import.meta.url),'utf8');
  // One verdict, computed once: the State cell and the disabled button share it, so the
  // cell can never disagree with the control.
  assert.match(page,/const recallState = \(consultation\) => \{/);
  assert.match(page,/const verdict = recallState\(consultation\);/);
  assert.match(page,/disabled=\{Boolean\(verdict\.reason\)\}/);
  assert.match(page,/key: 'state', header: 'Reminder', priority: 1/);
  for (const label of ['Opted out','No mobile','Booking found','Reminded recently','Held','Ready']) {
    assert.match(page,new RegExp(`'${label}'`),`the State cell can say ${label}`);
  }
  // A phone has no hover: a disabled menu item prints its reason underneath.
  assert.match(menu,/\{hint \? <span className="record-menu-hint" aria-hidden="true">\{hint\}<\/span> : null\}/);
  assert.match(menu,/aria-hidden="true">\{hint\}/,'the reason is printed, but it does not rename the item');
});

test('canMessage gives a one-word verdict for screens that cannot fit the sentence',()=>{
  const { canMessage } = messages;
  assert.equal(canMessage({ ...patient, wa_opt_in: false }).code, 'opted-out');
  assert.equal(canMessage({ ...patient, phone: '' }).code, 'no-mobile');
  assert.equal(canMessage(null).code, 'no-patient');
  assert.equal(canMessage(patient).code, '');
  assert.equal(canMessage(patient).ok, true);
});
