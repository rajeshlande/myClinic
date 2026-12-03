import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { appointmentHoursError, availableSlots, buildDayBoard, detectClashes, weekByDoctor } from '../src/lib/schedule.mjs';
const iso = '2027-02-10';
const doc = { id: 'd1', day_start: '09:00', day_end: '17:00', sessions: [{start:'09:00',end:'12:00'}, {start:'16:00',end:'17:00'}], slot_minutes:15 };
const clinic = { closed_dates: [], closed_weekdays: [] };
const appt = (id, at, status='booked', duration=15) => ({id,doctor_id:'d1',scheduled_on:iso,scheduled_at:at,duration_minutes:duration,status});

test('complete appointment interval must fit an open session and closure rules', () => {
  assert.equal(appointmentHoursError({doctor:doc,clinic,iso,start:'09:00',duration:15}), '');
  assert.match(appointmentHoursError({doctor:doc,clinic,iso,start:'11:45',duration:30}), /whole visit/);
  assert.match(appointmentHoursError({doctor:doc,clinic,iso,start:'14:00',duration:15}), /whole visit/);
  assert.match(appointmentHoursError({doctor:doc,clinic:{...clinic,closed_dates:[iso]},iso,start:'09:00',duration:15}), /choose another date/i);
  assert.match(appointmentHoursError({doctor:doc,clinic,iso,start:'99:99',duration:15}), /valid start/);
});

test('extended edited appointments still conflict and cancelled slots alone release', () => {
  const rows = [appt('a','09:00'),appt('b','09:30'),appt('c','10:00','no-show'),appt('d','10:15','cancelled')];
  assert.deepEqual(detectClashes(rows,{...rows[0],duration_minutes:45}).map(x=>x.id),['b']);
  const slots=availableSlots({doctor:doc,clinic,iso,appointments:rows});
  assert.equal(slots.find(s=>s.time==='10:00').free,false);
  assert.equal(slots.find(s=>s.time==='10:15').free,true);
  assert.equal(detectClashes(rows,appt('new','10:00')).length,1);
});

test('clinic holidays are closed in both day and per-doctor week boards', () => {
  const closed={...clinic,closed_dates:[iso]}; const now=new Date('2027-02-01T08:00:00');
  const board=buildDayBoard({doctors:[doc],iso,clinic:closed,now});
  assert.equal(board.columns[0].closed,true);assert.equal(board.columns[0].stats.free,0);assert.equal(board.summary.nextFree,null);
  const cell=weekByDoctor({doctors:[doc],startIso:iso,clinic:closed,now})[0].cells[0];
  assert.equal(cell.closed,true);assert.equal(cell.free,0);
});

test('no-show reservation matches the existing index, public RPC and demo busy filtering', () => {
  const schema=readFileSync(new URL('../supabase/schema.sql',import.meta.url),'utf8');
  const pub=readFileSync(new URL('../src/lib/public-booking.mjs',import.meta.url),'utf8');
  assert.match(schema,/on public\.appointments \(doctor_id, scheduled_on, scheduled_at\) where status <> 'cancelled'/);
  const demoBusy=pub.slice(pub.indexOf('function demoBusy('),pub.indexOf('function demoBook('));
  assert.match(demoBusy,/a\.status !== 'cancelled'/);
});
