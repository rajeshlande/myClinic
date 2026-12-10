import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  SECTION_LABELS, SETTINGS_SECTIONS, buildClinicPatch, canEditSettings, clinicSettingsPayload,
  describeSettingsWriteError, readSettingsResponse,
} from '../src/lib/settings-write.mjs';

const source = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

/* ------------------------------------------------------------- what travels */

test('a settings payload carries one section, the clinic, and the version it read', () => {
  const payload = clinicSettingsPayload({
    clinicId: 'clinic-1', section: 'billing', patch: { gst_enabled: true, gst_rate: 12 },
    expectedUpdatedAt: '2026-12-10T10:00:00Z',
  });
  assert.deepEqual(payload, {
    clinic_id: 'clinic-1', gst_enabled: true, gst_rate: 12, expected_updated_at: '2026-12-10T10:00:00Z',
  });
});

test('a field from another tab does not travel with this save', () => {
  // The 1.51.x profiles bug, in the other direction: a component holding extra state must not be able to
  // write a column the person never touched on this screen.
  const payload = clinicSettingsPayload({
    clinicId: 'clinic-1', section: 'billing', patch: { gst_rate: 12, consultation_fee_paise: 1, name: 'x' },
  });
  assert.deepEqual(Object.keys(payload).sort(), ['clinic_id', 'gst_rate']);
});

test('no clinic means no save, and every section has a label for the toast', () => {
  assert.throws(() => clinicSettingsPayload({ section: 'clinic', patch: {} }), /Open a clinic/);
  for (const section of Object.keys(SETTINGS_SECTIONS)) assert.ok(SECTION_LABELS[section], section);
});

/* --------------------------------------------------------------- refusals */

test('every refusal says what happened and that nothing was saved', () => {
  const owner = describeSettingsWriteError({ message: 'only the clinic owner can change clinic settings' });
  assert.match(owner, /Only the clinic owner/);
  assert.match(owner, /Nothing was saved/);

  const stale = describeSettingsWriteError({ message: 'these settings changed on another device - reload and review before saving' });
  assert.match(stale, /Reload and review/);
  assert.match(stale, /nothing was overwritten/);

  const unknown = describeSettingsWriteError({ message: 'unknown setting(s): plan - the plan, the ids and the timestamps are not settings' });
  assert.match(unknown, /plan is not a clinic setting/);
  assert.doesNotMatch(unknown, /the ids and the timestamps/, 'the refusal is explained, not quoted');

  const prefix = describeSettingsWriteError({ message: 'the invoice prefix cannot change once a bill has been issued - it would split the numbering series' });
  assert.match(prefix, /split one numbering series into two/);

  assert.match(describeSettingsWriteError({ message: 'a GSTIN is 15 characters, like 27ABCDE1234F1Z5' }), /27ABCDE1234F1Z5/);
  assert.match(describeSettingsWriteError({ message: 'clinic hours must be one or two sessions, 15 minutes or longer' }), /one or two sessions/);
  assert.match(describeSettingsWriteError({ message: 'a UPI ID looks like clinic@bank' }), /clinic@bank/);
  assert.match(describeSettingsWriteError({ message: 'a follow-up window is 3 to 45 days' }), /3 to 45 days/);
  assert.match(describeSettingsWriteError({ message: 'closed date must be a real date' }), /real date/);
  // An unknown failure is still a sentence, never an empty toast.
  assert.match(describeSettingsWriteError({}), /Nothing was saved/);
});

test('a response with no clinic is a failure, not a quiet success', () => {
  assert.throws(() => readSettingsResponse({}), /cannot be confirmed/);
  assert.throws(() => readSettingsResponse(null), /cannot be confirmed/);
  assert.equal(readSettingsResponse({ clinic: { id: 'c1', name: 'QA' } }).clinic.name, 'QA');
});

test('the owner edits settings and the front desk only reads them', () => {
  assert.equal(canEditSettings('owner').ok, true);
  assert.equal(canEditSettings('frontdesk').ok, false);
  assert.match(canEditSettings('doctor').why, /Only the clinic owner/);
  assert.match(canEditSettings(undefined).why, /Only the clinic owner/);
});

/* ------------------------------------------------------ the patch builders */

test('the clinic section turns typed rupees into paise and hours into sessions', () => {
  const patch = buildClinicPatch({
    section: 'clinic',
    clinic: {
      name: ' Sunrise ', clinic_type: 'General Practice', phone: '9876543210', email: 'a@b.c',
      address: 'Panvel', gstin: '', brand_color: '#0f766e', fee: '600', follow_up_fee: '300',
      follow_up_days: 21, slot_minutes: 20, sessions: [{ start: '09:30', end: '13:00' }, { start: '17:00', end: '20:30' }],
      closed_weekdays: ['0'], closed_dates: ['2026-12-25'],
    },
  });
  assert.equal(patch.consultation_fee_paise, 60000);
  assert.equal(patch.follow_up_fee_paise, 30000);
  assert.equal(patch.open_time, '09:30');
  assert.equal(patch.close_time, '20:30');
  assert.equal(patch.name, 'Sunrise');
  assert.deepEqual(patch.closed_weekdays, [0]);
  assert.deepEqual(patch.closed_dates, ['2026-12-25']);
});

test('a section that cannot be built says why instead of saving half of it', () => {
  assert.throws(() => buildClinicPatch({ section: 'clinic', clinic: { name: '', fee: '600', follow_up_fee: '300' } }), /Enter a clinic name/);
  assert.throws(() => buildClinicPatch({ section: 'clinic', clinic: { name: 'A', fee: '600' } }), /Enter both fees/);
  assert.throws(() => buildClinicPatch({ section: 'clinic', clinic: { name: 'A', fee: '600', follow_up_fee: '300', follow_up_days: 90, sessions: [{ start: '09:00', end: '20:00' }] } }), /follow-up/i);
  assert.throws(() => buildClinicPatch({ section: 'clinic', clinic: { name: 'A', fee: '600', follow_up_fee: '300', follow_up_days: 15 } }), /Clinic hours/i);
  assert.throws(() => buildClinicPatch({ section: 'upi', clinic: { upi_id: 'clinic at bank' } }), /valid UPI ID/);
  assert.throws(() => buildClinicPatch({ section: 'nope', clinic: {} }), /Choose a settings section/);
  assert.deepEqual(buildClinicPatch({ section: 'billing', clinic: { gst_enabled: false, gst_rate: '12' } }),
    { gst_enabled: false, gst_rate: 12 });
  assert.deepEqual(buildClinicPatch({ section: 'upi', clinic: { upi_id: 'clinic@bank', upi_payee_name: ' Sunrise ' } }),
    { upi_id: 'clinic@bank', upi_payee_name: 'Sunrise', upi_qr_on_invoices: true });
});

/* ------------------------------------------------------------------ the database */

test('schema 38 is the one door to the clinic row', () => {
  const sql = source('supabase/schema.sql');
  const start = sql.indexOf('§38 · CLINIC SETTINGS, SAVED BY THE OWNER');
  assert.ok(start > 0, 'the migration is in the file');
  const block = sql.slice(start, sql.indexOf('end $migration38$;', start));
  assert.match(block, /create or replace function public\.save_clinic_settings\(p_request_id uuid, p_settings jsonb\)/);
  assert.match(block, /security definer set search_path = public/);
  assert.match(block, /not public\.has_role\(v_clinic, array\['owner'\]\)/);
  assert.match(block, /unknown setting\(s\)/);
  assert.match(block, /changed on another device/);
  // The prefix is frozen by a real query, not by a comment.
  assert.match(block, /from public\.invoices i where i\.clinic_id = v_clinic and i\.status <> 'draft'/);
  // The one rule that keeps the numbering series single.
  assert.match(block, /cannot change once a bill has been issued/);
  // The booking address keeps its proven function.
  assert.match(block, /public\.set_clinic_slug\(v_clinic, coalesce\(p_settings->>'slug', ''\)\)/);
  // Replay is a lookup, not a second write.
  assert.match(block, /insert into public\.write_requests \(clinic_id, request_id, rpc, result\)/);
  // And the direct write is gone, so an old build cannot skip all of it.
  assert.match(block, /revoke insert, update, delete on public\.clinics from anon, authenticated/);
  assert.match(block, /drop policy if exists clinics_owner_write on public\.clinics/);
  assert.match(block, /insert into public\.schema_migrations \(version, name, app_version, summary\)\s*values \(38, 'server-confirmed-clinic-settings', '1\.56\.0'/);
  assert.match(block, /set schema_version = 38/);
  // A settings save never deletes the clinic, and never touches the licence.
  assert.doesNotMatch(block, /delete from public\.clinics/);
  assert.doesNotMatch(block, /clinic_subscriptions/);
});

test('the screen saves settings through the server, not through the table', () => {
  const settings = source('src/pages/Settings.jsx');
  assert.match(settings, /await store\.saveClinicSettings\(\{ section, patch, expectedUpdatedAt: store\.clinic\?\.updated_at \}\)/);
  assert.match(settings, /Only the clinic owner can change clinic settings|canEditSettings\(role\)/);
  assert.doesNotMatch(settings, /Live clinic settings are temporarily disabled/);
  // The provider hands it out; confirmed-writes owns the RPC.
  const store = source('src/lib/store.jsx');
  assert.match(store, /saveInvoice, issueInvoice, saveClinicSettings, saveStaff, remove/);
  const writes = source('src/lib/confirmed-writes.mjs');
  assert.match(writes, /supabase\.rpc\('save_clinic_settings', \{/);
  assert.match(writes, /p_settings: clinicSettingsPayload\(\{ clinicId: clinicId\(\), section, patch, expectedUpdatedAt \}\)/);
  // Nothing is queued: a settings save that is not confirmed did not happen.
  const body = writes.slice(writes.indexOf('async function saveClinicSettings'), writes.indexOf('return {\n    savePatient'));
  assert.doesNotMatch(body, /enqueue\(/);
  assert.match(body, /Nothing was queued/);
});

test('nothing is refused any more, so nothing is announced any more', () => {
  // Schema 38 did settings, 39 the roster and branches, 40 the invitation. The Settings screen used to carry a
  // standing notice listing what the server saves — true, but drawn in the warning colour, which is a warning
  // about normal operation. It is gone (1.59.1), and what it promised is asserted where it is held: the function.
  const settings = source('src/pages/Settings.jsx');
  assert.doesNotMatch(settings, /className="notice warn"/);
  assert.doesNotMatch(settings, /is the last thing not built/);
  assert.doesNotMatch(settings, /notice=/);
  assert.match(source('src/components/SettingsShell.jsx'), /export default function SettingsShell\(\{ groups, activeTab, onSelect, roleLabel, roleBlurb, children \}\)/);
  assert.doesNotMatch(settings, /Creating branches and changing staff are still paused/);
  assert.doesNotMatch(settings, /Clinic profile, fees, hours, branding, booking link and tax settings save only with an online/);
});
