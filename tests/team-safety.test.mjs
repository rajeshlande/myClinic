import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { doctorFees, staffSeatCheck, validateStaffTransition, teamActor, assertDemoTeamOwner, validatedClinicSessions } from '../src/lib/team-safety.mjs';
import { inviteDefaults, inviteState } from '../src/lib/invites.mjs';
import { availableSlots } from '../src/lib/schedule.mjs';

const license = { status: 'active', plan: 'growth' };
const usage = { doctors: 5, frontdesk: 0, branches: 1 };
test('full plan permits existing same-kind edit but blocks new, reactivated and transferred seats', () => {
  const check = (previous, role = 'doctor', active = true) => staffSeatCheck({license, usage, previous, role, active}).allowed;
  assert.equal(check({role:'doctor',active:true}), true);
  assert.equal(check({role:'doctor',active:false}), false);
  assert.equal(check(null), false);
  assert.equal(check({role:'frontdesk',active:true}), false);
  assert.equal(check({role:'doctor',active:true}, 'doctor', false), true);
});
test('both fees must be valid; free must be explicit', () => {
  assert.deepEqual(doctorFees('500.25','0'), {fee:50025,followUp:0});
  for (const bad of ['', 'oops', '-2', '2.345', '10000000']) {
    assert.throws(() => doctorFees(bad,'10'));
    assert.throws(() => doctorFees('10',bad));
  }
});
test('owner cannot be demoted, deactivated, or created by role escalation', () => {
  assert.match(validateStaffTransition({role:'owner'},{role:'owner',active:false}),/owner/);
  assert.match(validateStaffTransition({role:'owner'},{role:'doctor',active:true}),/owner/);
  assert.match(validateStaffTransition({role:'doctor'},{role:'owner',active:true}),/owner/);
  assert.equal(validateStaffTransition({role:'owner'},{role:'owner',active:true}),'');
});
test('signed-in unknown actor never falls back to an owner; inactive or doctor cannot manage', () => {
  const staff = [{user_id:'u1',role:'owner',active:true},{user_id:'u2',role:'doctor',active:true}];
  assert.equal(teamActor(staff,'unknown'),null);
  assert.throws(() => assertDemoTeamOwner(staff,'unknown'),/owner/);
  assert.throws(() => assertDemoTeamOwner(staff,'u2'),/owner/);
  assert.throws(() => assertDemoTeamOwner([{role:'owner',active:false}],null),/owner/);
  assert.doesNotThrow(() => assertDemoTeamOwner(staff,'u1'));
});
test('demo doctor inherits split clinic hours and supplied details; no break slots', () => {
  const clinic = {sessions:[{start:'09:00',end:'13:00'},{start:'16:00',end:'20:00'}],open_time:'09:00',close_time:'20:00'};
  const doctor = inviteDefaults({role:'doctor',email:'doc@example.test',specialty:' Cardiology ',qualification:' MBBS ',clinic});
  assert.equal(doctor.specialty,'Cardiology'); assert.equal(doctor.qualification,'MBBS');
  assert.deepEqual(doctor.sessions,clinic.sessions);
  const slots = availableSlots({doctor,clinic,iso:'2030-01-07',duration:15});
  assert.ok(slots.some(s => s.time === '09:00'));
  assert.ok(!slots.some(s => s.time === '14:00'));
  assert.ok(slots.some(s => s.time === '16:00'));
});
test('expired invitations are not pending, and invitations are the last thing still refused', () => {
  assert.equal(inviteState({expires_at:'2020-01-01T00:00:00Z'},new Date(2026, 0, 1)),'expired');
  const store = readFileSync(new URL('../src/lib/store.jsx',import.meta.url),'utf8');
  assert.match(store,/const inviteStaff[\s\S]*?throw new Error\('Live invitations are temporarily disabled/);
  assert.match(store,/const claimPendingInvite[\s\S]*?temporarily paused/);
  // 1.57.0 moved branch assignment onto set_staff_branches(); the roster saves. Invitations remain the one
  // route still refused, and the invite claim is still not something a browser can call directly.
  assert.match(store,/supabase\.rpc\('set_staff_branches'/);
  assert.doesNotMatch(store,/supabase\.rpc\('accept_invite'/);
});

test('invalid configured split sessions cannot silently become a continuous work day', () => {
  assert.equal(validatedClinicSessions({sessions:[{start:'09:00',end:'13:00'},{start:'bad',end:'20:00'}],open_time:'09:00',close_time:'20:00'}).ok,false);
  assert.equal(validatedClinicSessions({sessions:'broken',open_time:'09:00',close_time:'20:00'}).ok,false);
  assert.equal(validatedClinicSessions({sessions:[],open_time:'09:00',close_time:'20:00'}).ok,true);
});
