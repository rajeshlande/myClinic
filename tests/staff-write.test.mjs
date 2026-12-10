import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  SELF_FIELDS, STAFF_FIELDS, buildStaffPayload, canManageStaff, describeStaffWriteError,
  readStaffResponse, staffFeeInputs, staffPayload,
} from '../src/lib/staff-write.mjs';

const source = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const clinic = { sessions: [{ start: '09:00', end: '13:00' }, { start: '16:00', end: '20:00' }] };

/* ------------------------------------------------------------------ the payload */

test('a staff payload carries the clinic, the row, the version and intent', () => {
  const payload = staffPayload({
    clinicId: 'clinic-1', staffId: 'staff-1', expectedUpdatedAt: '2026-12-10T09:00:00Z',
    fields: { full_name: 'Dr Rao', role: 'doctor', active: true },
  });
  assert.deepEqual(payload, {
    clinic_id: 'clinic-1', staff_id: 'staff-1', expected_updated_at: '2026-12-10T09:00:00Z',
    full_name: 'Dr Rao', role: 'doctor', active: true,
  });
  assert.throws(() => staffPayload({ fields: {} }), /Open a clinic/);
});

test('a field that is not a staff field never reaches the wire', () => {
  const payload = staffPayload({ clinicId: 'c1', fields: { full_name: 'A', clinic_id: 'other', plan: 'chain', id: 'x' } });
  assert.deepEqual(Object.keys(payload).sort(), ['clinic_id', 'full_name']);
  assert.ok(STAFF_FIELDS.includes('branch_ids'));
  assert.equal(payload.plan, undefined);
});

/* ------------------------------------------------------------------- refusals */

test('every roster refusal says what to do, and that nothing was saved', () => {
  const owner = describeStaffWriteError({ message: 'only the clinic owner can add or change staff' });
  assert.match(owner, /Only the clinic owner/);
  assert.match(owner, /Nothing was saved/);

  const second = describeStaffWriteError({ message: 'a clinic has one owner - the roster cannot add a second, and transferring ownership is not built' });
  assert.match(second, /transferring ownership is not built/);

  const self = describeStaffWriteError({ message: 'you can change your own name, phone, colour and registration details - not role, active, fee_paise' });
  assert.match(self, /not role, active, fee_paise/);

  const hours = describeStaffWriteError({ message: "this person's hours must sit inside the clinic's hours - shorten them, or widen the clinic hours first" });
  assert.match(hours, /Shorten them, or widen the clinic hours/);

  const seats = describeStaffWriteError({ message: 'the solo plan includes 1 frontdesk seat(s) and they are all in use - deactivate someone, or move to a bigger plan' });
  assert.match(seats, /solo plan includes 1 frontdesk seat/);
  assert.match(seats, /deactivate someone, or move to a bigger plan/);

  const branches = describeStaffWriteError({ message: 'only an owner works across more than one branch' });
  assert.match(branches, /Assign one branch/);

  const stale = describeStaffWriteError({ message: 'this staff record changed on another device - reload the roster before saving' });
  assert.match(stale, /nothing was overwritten/);

  const ownerSeat = describeStaffWriteError({ message: 'the owner account is changed from your account screen, not the roster' });
  assert.match(ownerSeat, /account screen/);

  assert.match(describeStaffWriteError({}), /Nothing was saved/);
});

test('a response with no staff row is a failure, not a quiet success', () => {
  assert.throws(() => readStaffResponse({}), /cannot be confirmed/);
  const { staff, branchIds } = readStaffResponse({ staff: { id: 's1' }, branch_ids: ['b1'] });
  assert.equal(staff.id, 's1');
  assert.deepEqual(branchIds, ['b1']);
});

test('the roster is the owner’s, and a member is told what they may still fix', () => {
  assert.equal(canManageStaff('owner').ok, true);
  assert.match(canManageStaff('frontdesk').why, /You can still correct your own name and phone/);
  assert.deepEqual([...SELF_FIELDS], ['full_name', 'phone', 'color', 'specialty', 'qualification', 'registration_no']);
});

/* ------------------------------------------------------------- the form builder */

test('a doctor’s patch turns rupees into paise and hours into the legacy day pair', () => {
  const fields = buildStaffPayload({
    clinic,
    draft: {
      full_name: ' Dr Rao ', role: 'doctor', specialty: 'Paediatrics', color: '#0f766e',
      fee: '600', follow_up_fee: '300', slot_minutes: 20,
      sessions: [{ start: '09:00', end: '13:00' }], closed_weekdays: ['0'], closed_dates: ['2026-12-25'],
    },
  });
  assert.equal(fields.full_name, 'Dr Rao');
  assert.equal(fields.fee_paise, 60000);
  assert.equal(fields.follow_up_fee_paise, 30000);
  assert.equal(fields.day_start, '09:00');
  assert.equal(fields.day_end, '13:00');
  assert.deepEqual(fields.closed_weekdays, [0]);
  assert.deepEqual(fields.closed_dates, ['2026-12-25']);
  assert.equal(fields.branch_ids, undefined, 'no assignment unless one was chosen');
});

test('the builder refuses before the round trip what the database would refuse after it', () => {
  assert.throws(() => buildStaffPayload({ clinic, draft: { full_name: '', role: 'doctor' } }), /Add the person/);
  assert.throws(() => buildStaffPayload({ clinic, draft: { full_name: 'Two', role: 'owner' } }), /one owner/);
  // Fees and hours are checked before the round trip; 05:00 is outside the clinic's sessions.
  assert.throws(() => buildStaffPayload({ clinic, draft: { full_name: 'Night', role: 'doctor', sessions: [{ start: '05:00', end: '07:00' }] } }),
    /consultation fee/i);
  assert.throws(() => buildStaffPayload({
    clinic, draft: { full_name: 'Night', role: 'doctor', fee: '600', follow_up_fee: '300', sessions: [{ start: '05:00', end: '07:00' }] },
  }), /hours/i);
});

test('the roster money inputs come from one place', () => {
  assert.deepEqual(staffFeeInputs({ fee_paise: 60000, follow_up_fee_paise: 25000 }), { fee: '600', follow_up_fee: '250' });
  assert.deepEqual(staffFeeInputs({}), { fee: '0', follow_up_fee: '0' });
});

/* ------------------------------------------------------------------ the database */

test('schema 39 is the one door to the roster', () => {
  const sql = source('supabase/schema.sql');
  const start = sql.indexOf('§39 · THE ROSTER, WRITTEN BY THE OWNER');
  assert.ok(start > 0, 'the migration is in the file');
  const block = sql.slice(start, sql.indexOf('end $migration39$;', start));
  assert.match(block, /create or replace function public\.save_staff\(p_request_id uuid, p_staff jsonb\)/);
  assert.match(block, /security definer set search_path = public/);
  // Ownership is not a dropdown, in the database or anywhere else.
  assert.match(block, /if v_role = 'owner' then/);
  assert.match(block, /a clinic has one owner/);
  assert.match(block, /owner account is changed from your account screen/);
  // The clinic's hours bound the person's hours, where they are written.
  assert.match(block, /not public\.sessions_cover\(/);
  // The seat limit is refused in words, and seat_guard() remains underneath it.
  assert.match(block, /plan includes % % seat\(s\) and they are all in use/);
  // A member keeps their own six fields and nothing else.
  assert.match(block, /v_self_keys text\[\] := array\['full_name', 'phone', 'color', 'specialty', 'qualification', 'registration_no'\]/);
  // Branches still go through the one function that owns the rule.
  assert.match(block, /perform public\.set_staff_branches\(v_row\.id, v_branches\)/);
  // Replay is a lookup, and the direct write is gone.
  assert.match(block, /insert into public\.write_requests \(clinic_id, request_id, rpc, result\)/);
  assert.match(block, /revoke insert, update, delete on public\.staff from anon, authenticated/);
  assert.match(block, /insert into public\.schema_migrations \(version, name, app_version, summary\)\s*values \(39, 'server-confirmed-staff', '1\.57\.0'/);
  assert.match(block, /set schema_version = 39/);
  // Nothing here deletes a person or touches the licence.
  assert.doesNotMatch(block, /delete from public\.staff/);
  assert.doesNotMatch(block, /clinic_subscriptions \(clinic_id, plan/);
});

test('the roster screen saves through the server, and the demo keeps its own path', () => {
  const team = source('src/pages/Team.jsx');
  assert.match(team, /await store\.saveStaff\(\{/);
  assert.match(team, /expectedUpdatedAt: editing\?\.updated_at \?\? null/);
  // The builder is shared, so the demo and the live path cannot disagree about fees or hours.
  assert.match(team, /fields = buildStaffPayload\(\{ draft, editing, clinic: store\.clinic \}\)/);
  assert.match(team, /await store\.update\('staff', editing\.id, fields\)/);
  // 1.58.0 sent the invitation through the server too, so the screen calls the function instead of refusing.
  assert.match(team, /await store\.inviteStaff\(\{/);
  assert.doesNotMatch(team, /Invitations are not built yet/);
  assert.doesNotMatch(team, /Live staff and invitation changes are temporarily disabled/);

  const writes = source('src/lib/confirmed-writes.mjs');
  assert.match(writes, /supabase\.rpc\('save_staff', \{/);
  assert.match(writes, /p_staff: staffPayload\(\{ clinicId: clinicId\(\), staffId, fields, expectedUpdatedAt \}\)/);
  const body = writes.slice(writes.indexOf('async function saveStaff'), writes.indexOf('return {\n    savePatient'));
  assert.doesNotMatch(body, /enqueue\(/);
  assert.match(body, /Nothing was queued/);
});

test('branches are created and assigned by the functions that own their rules', () => {
  const store = source('src/lib/store.jsx');
  assert.match(store, /supabase\.rpc\('create_branch', \{ p_clinic: current\.clinic\?\.id, p_name: clean \}\)/);
  assert.match(store, /supabase\.rpc\('set_staff_branches', \{ p_staff: staffId, p_branch_ids: branchIds \}\)/);
  assert.doesNotMatch(store, /Live branch creation is temporarily disabled/);
  assert.doesNotMatch(store, /Live staff branch changes are temporarily disabled/);
  // The screen no longer decides who may add a branch; the function does.
  assert.match(source('src/components/settings/BranchesTab.jsx'), /const canAdd = owner && \(cap === null \|\| active\.length < cap\);/);
});
