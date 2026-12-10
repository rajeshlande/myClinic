import test from 'node:test';
import assert from 'node:assert/strict';
import { availableSlots, appointmentHoursError } from '../src/lib/schedule.mjs';
import { affectedFutureAppointments, validQuietHours } from '../src/lib/settings-safety.mjs';
import { readFileSync } from 'node:fs';
import { assertFinalWriteAvailable, containsGuardedWrites, CONFIRM_FIRST_TABLES, GUARDED_FINAL_TABLES } from '../src/lib/offline.js';
const source = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const clinic = { sessions: [{start:'09:00',end:'20:00'}], closed_weekdays: [], closed_dates: [] };
const doctor = { id:'doctor', sessions:[{start:'09:00',end:'19:00'}] };
const appointment = {id:'a',doctor_id:'doctor',scheduled_on:'2030-06-05',scheduled_at:'18:00',duration_minutes:30,status:'booked'};
const narrowed = {sessions:[{start:'09:00',end:'17:00'}]};
test('clinic hours bound doctor slots and whole appointment intervals', () => {
  const next = {...clinic,...narrowed};
  const slots = availableSlots({doctor, clinic:next, iso:'2030-06-05',duration:30});
  assert.equal(slots.some(s => s.time === '18:00'), false);
  assert.ok(slots.some(s => s.time === '16:30'));
  assert.ok(appointmentHoursError({doctor,clinic:next,iso:'2030-06-05',start:'16:45',duration:30}));
  assert.equal(appointmentHoursError({doctor,clinic:next,iso:'2030-06-05',start:'16:30',duration:30}), '');
});
test('future bookings affected by hour or closure changes are reported, not mutated', () => {
  const args = {clinic,staff:[doctor],appointments:[appointment],on:'2030-06-01'};
  assert.deepEqual(affectedFutureAppointments({...args,patch:narrowed}),[appointment]);
  assert.deepEqual(affectedFutureAppointments({...args,patch:{closed_dates:['2030-06-05']}}),[appointment]);
  assert.deepEqual(affectedFutureAppointments({...args,patch:{name:'Other'}}),[]);
  assert.deepEqual(affectedFutureAppointments({...args,appointments:[{...appointment,status:'cancelled'}],patch:narrowed}),[]);
  assert.equal(appointment.status,'booked');
});
test('quiet hours require real times', () => {
  for (const input of ['21:00-08:00','9:30-18:15']) assert.equal(validQuietHours(input),true);
  for (const input of ['', '25:00-08:00','21:60-08:00','nope']) assert.equal(validQuietHours(input),false);
});
test('live clinic changes and legacy queued clinic writes are held', () => {
  assert.throws(()=>assertFinalWriteAvailable('live','clinics'),/temporarily disabled/);
  assert.doesNotThrow(()=>assertFinalWriteAvailable('demo','clinics'));
  assert.equal(containsGuardedWrites([{table:'clinics'}]),true);
});

/* ------------------------------------------- the one table allowed through, and why */

test('only updateNow may write a guarded table live, and only for clinics', () => {
  // Anything exempted must also be guarded: the exemption is an exception to the stop, not a way of
  // quietly deleting a table from it. If a table leaves GUARDED_FINAL_TABLES, that is another decision.
  for (const table of CONFIRM_FIRST_TABLES) assert.ok(GUARDED_FINAL_TABLES.includes(table), `${table} is exempted but not guarded`);
  assert.deepEqual([...CONFIRM_FIRST_TABLES], ['clinics'], 'a settings row is the only shape that qualifies today');
  // The exemption is invisible to the queue-backed path, which still refuses outright.
  assert.throws(() => assertFinalWriteAvailable('live', 'clinics'), /temporarily disabled/);
});

test('the exemption lives in updateNow and nowhere else', () => {
  const store = source('src/lib/store.jsx');
  const body = store.slice(store.indexOf('const updateNow'), store.indexOf('const saveBookingSlug'));
  assert.match(body, /CONFIRM_FIRST_TABLES\.includes\(target\)/);
  // updateNow must stay confirm-first: offline refused, the version read, the version checked on
  // write, and the row the server returned kept. A queue entry here would undo the whole argument.
  assert.match(body, /!navigator\.onLine \|\| !supabase/);
  assert.match(body, /\.eq\('updated_at', current\.updated_at\)/);
  assert.match(body, /\.select\(\)\.maybeSingle\(\)/);
  assert.doesNotMatch(body, /enqueue\(/);
  // The generic queue-backed path keeps its guard untouched.
  const generic = store.slice(store.indexOf('const update = useCallback'), store.indexOf('const updateNow'));
  assert.match(generic, /assertFinalWriteAvailable\(mode, target\)/);
});

test('settings tells the owner what is paused instead of refusing the whole screen', () => {
  const settings = source('src/pages/Settings.jsx');
  assert.doesNotMatch(settings, /Live clinic settings are temporarily disabled/);
  // 1.56.0: live saves go through schema 38's function, and the demo workspace keeps the provider's path
  // because its hours-vs-appointments check lives there.
  assert.match(settings, /await store\.saveClinicSettings\(\{ section, patch, expectedUpdatedAt: store\.clinic\?\.updated_at \}\)/);
  assert.match(settings, /await store\.updateNow\('clinic', store\.clinic\.id, patch\)/);
  // 1.58.0: the invitation is the server's too, so the notice names it as a thing that saves rather than a
  // thing that does not.
  assert.match(settings, /staff records and invitations are saved by the server, and only by the clinic owner/);
  assert.match(settings, /An invitation holds a seat while it waits and is claimed by the person it names/);
  assert.doesNotMatch(settings, /is the last thing not built/);
});
