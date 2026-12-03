import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { reminderDrafts, reminderKey } from '../src/lib/daybook.mjs';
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
  assert.match(page,/storeRef\.current\.mode === 'live'/);
  assert.match(page,/Server-confirmed reminder logging and cross-device deduplication are not yet available/);
});
