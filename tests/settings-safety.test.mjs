import test from 'node:test';
import assert from 'node:assert/strict';
import { availableSlots, appointmentHoursError } from '../src/lib/schedule.mjs';
import { affectedFutureAppointments, validQuietHours } from '../src/lib/settings-safety.mjs';
import { assertFinalWriteAvailable, containsGuardedWrites } from '../src/lib/offline.js';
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
