import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { doctorFees, staffSeatCheck, validateStaffTransition, teamActor, assertDemoTeamOwner, validatedClinicSessions } from '../src/lib/team-safety.mjs';
import { inviteDefaults, inviteState, pendingInvites } from '../src/lib/invites.mjs';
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
test('expired and withdrawn invitations are not pending, and the claim goes through the function', () => {
  assert.equal(inviteState({expires_at:'2020-01-01T00:00:00Z'},new Date(2026, 0, 1)),'expired');
  // 1.58.0: a withdrawn invitation is marked, not deleted, and it is not pending any more.
  assert.equal(inviteState({revoked_at:'2026-01-01T00:00:00Z',expires_at:'2027-01-01T00:00:00Z'},new Date(2026, 0, 2)),'revoked');
  assert.equal(pendingInvites([{revoked_at:'2026-01-01T00:00:00Z',expires_at:'2027-01-01T00:00:00Z'}],new Date(2026, 0, 2)).length,0);
  const store = readFileSync(new URL('../src/lib/store.jsx',import.meta.url),'utf8');
  const write = readFileSync(new URL('../src/lib/invite-write.mjs',import.meta.url),'utf8');
  const writes = readFileSync(new URL('../src/lib/confirmed-writes.mjs',import.meta.url),'utf8');
  // 1.57.0 moved branch assignment onto set_staff_branches(); 1.58.0 moved the invitation onto invite_staff() and
  // the claim onto accept_invite() — both called from the one module that shapes their payloads, never from a
  // screen, and never by writing public.invites directly.
  assert.match(store,/supabase\.rpc\('set_staff_branches'/);
  assert.match(writes,/supabase\.rpc\('invite_staff', \{/);
  assert.match(writes,/supabase\.rpc\('revoke_invite', \{/);
  assert.match(write,/supabase\.rpc\('accept_invite', \{ p_token: token \|\| null \}/);
  assert.doesNotMatch(store,/supabase\.rpc\('accept_invite'/);
  assert.doesNotMatch(store,/\.from\('invites'\)\.insert/);
  assert.doesNotMatch(store,/temporarily paused/);
});

test('invalid configured split sessions cannot silently become a continuous work day', () => {
  assert.equal(validatedClinicSessions({sessions:[{start:'09:00',end:'13:00'},{start:'bad',end:'20:00'}],open_time:'09:00',close_time:'20:00'}).ok,false);
  assert.equal(validatedClinicSessions({sessions:'broken',open_time:'09:00',close_time:'20:00'}).ok,false);
  assert.equal(validatedClinicSessions({sessions:[],open_time:'09:00',close_time:'20:00'}).ok,true);
});
