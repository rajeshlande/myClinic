/**
 * The roster, written by the database (schema 39) — row 7 of the rollout, staff half.
 *
 * The seat rules were always in Postgres (`staff_guard`, `seat_guard`, one owner per clinic), but the write
 * was a browser POST to `public.staff`, so the rules answered whatever the build happened to send. Now the
 * owner sends intent — a name, a role, hours, a branch — and `save_staff()` decides:
 *
 *   * a role is `doctor` or `frontdesk`; `owner` is never a value a screen may send;
 *   * the owner's own seat is edited from the account screen, not the roster;
 *   * a doctor's hours must sit inside the clinic's, checked where the hours are written;
 *   * the plan's seat limit is refused in a sentence that says what to do, with `seat_guard()` underneath;
 *   * branches go through `set_staff_branches()` in the same transaction.
 *
 * A member may still correct their own name, phone, colour and registration details — the server allows that
 * and refuses everything else, so the screen does not have to guess who is looking.
 */

import { clinicSessions, doctorSessions, normaliseDates, normaliseWeekdays, validateDoctorSessions } from './hours.mjs';
import { paiseToInput } from './money.mjs';
import { doctorFees } from './team-safety.mjs';

/** Every field a staff payload may carry. Anything else is refused by the database, not dropped here. */
export const STAFF_FIELDS = Object.freeze([
  'full_name', 'role', 'specialty', 'qualification', 'registration_no', 'phone', 'email', 'color',
  'day_start', 'day_end', 'sessions', 'closed_weekdays', 'closed_dates', 'slot_minutes',
  'fee_paise', 'follow_up_fee_paise', 'active', 'branch_ids',
]);

/** What a member may change on their own row; the database enforces the same six. */
export const SELF_FIELDS = Object.freeze(['full_name', 'phone', 'color', 'specialty', 'qualification', 'registration_no']);

/**
 * Build the payload for `save_staff()`.
 *
 * `staff_id` is absent for a new seat. `expected_updated_at` is what turns a second editor into a refusal
 * that says *reload* rather than a silent overwrite.
 */
export function staffPayload({ clinicId, staffId = null, fields = {}, expectedUpdatedAt = null } = {}) {
  if (!clinicId) throw new Error('Open a clinic before changing the roster.');
  const body = { clinic_id: clinicId };
  if (staffId) body.staff_id = staffId;
  if (expectedUpdatedAt) body.expected_updated_at = expectedUpdatedAt;
  for (const [key, value] of Object.entries(fields)) {
    if (!STAFF_FIELDS.includes(key)) continue;
    body[key] = value;
  }
  return body;
}

/** Turn the database's refusal into the sentence the owner reads. Every branch says nothing was saved. */
export function describeStaffWriteError(error) {
  const flat = String(error?.message ?? error ?? '').trim().replace(/\s+/g, ' ');

  if (/only the clinic owner can add or change staff/i.test(flat)) {
    return 'Only the clinic owner can add or change staff. Nothing was saved.';
  }
  if (/you can change your own name, phone, colour and registration details/i.test(flat)) {
    const named = flat.split('details - not ')[1];
    return `You can change your own name, phone, colour and registration details — not ${named || 'that'}. Nothing was saved.`;
  }
  if (/a clinic has one owner/i.test(flat)) {
    return 'A clinic has one owner, and transferring ownership is not built. Add this person as a doctor or the front desk — nothing was saved.';
  }
  if (/owner account is changed from your account screen/i.test(flat)) {
    return 'The owner account is changed from your account screen, not the roster. Nothing was saved.';
  }
  if (/must sit inside the clinic/i.test(flat)) {
    return "This person's hours must sit inside the clinic's hours. Shorten them, or widen the clinic hours first — nothing was saved.";
  }
  if (/plan includes \d+ (doctors|frontdesk) seat/i.test(flat)) {
    return `${flat.replace(/\s*-\s*/g, ' — ')}. Nothing was saved.`;
  }
  if (/only an owner works across more than one branch/i.test(flat)) {
    return 'Only an owner works across more than one branch. Assign one branch — nothing was saved.';
  }
  if (/choose at least one branch/i.test(flat)) {
    return 'Every seat works somewhere: choose at least one branch. Nothing was saved.';
  }
  if (/not an active branch of this clinic/i.test(flat)) {
    return 'That branch is no longer an active branch of this clinic. Reload the branch list — nothing was saved.';
  }
  if (/changed on another device/i.test(flat)) {
    return 'This staff record changed on another device. Reload the roster and review — nothing was overwritten.';
  }
  if (/unknown staff field/i.test(flat)) {
    const named = flat.match(/unknown staff field\(s\):\s*([^-]+)/i)?.[1]?.trim() ?? '';
    return `${named || 'That field'} is not a staff field, so it was refused. Nothing was saved.`;
  }
  if (/not in this clinic/i.test(flat)) {
    return 'That staff member is not in this clinic. Reload the roster — nothing was saved.';
  }
  if (/email address is not one/i.test(flat)) {
    return 'That email address is not one. Correct it or clear it — nothing was saved.';
  }
  if (/hours must be one or two sessions|day must end after/i.test(flat)) {
    return `${flat.replace(/\s*-\s*/g, ' — ')}. Nothing was saved.`;
  }
  if (/visits are 5, 10|whole number of paise|at most \d+ characters|six hex digits/i.test(flat)) {
    return `${flat.replace(/\s*-\s*/g, ' — ')}. Nothing was saved.`;
  }
  if (/\b(violates|duplicate key|permission denied)\b/i.test(flat)) {
    return `The server refused that change (${flat}). Nothing was saved — reload and try again.`;
  }
  return `Could not save this staff member: ${flat || 'the server did not answer'}. Nothing was saved.`;
}

/** Read the RPC's answer. A response with no staff row is a failure, not an empty save. */
export function readStaffResponse(data) {
  const staff = data?.staff ?? null;
  if (!staff || !staff.id) {
    throw new Error('The server did not return the saved staff member, so this save cannot be confirmed. Reload the page.');
  }
  const branchIds = Array.isArray(data?.branch_ids) ? data.branch_ids : [];
  return { staff, branchIds };
}

/** Who may change the roster: the owner. A member may still edit their own six fields, server-side. */
export function canManageStaff(role) {
  if (role === 'owner') return { ok: true, why: '' };
  return { ok: false, why: 'Only the clinic owner can add or change staff. You can still correct your own name and phone.' };
}

/**
 * Build the patch for one roster save from what the form holds.
 *
 * The screen's arithmetic, not the database's: it turns typed rupees into paise, a doctor's sessions into the
 * legacy day pair the rest of the app still reads, and refuses a doctor whose hours fall outside the clinic's
 * before the round trip. The server checks all of it again.
 */
export function buildStaffPayload({ draft = {}, editing = null, clinic = {} } = {}) {
  if (!String(draft.full_name ?? '').trim()) throw new Error('Add the person’s name.');
  const role = draft.role ?? editing?.role ?? 'doctor';
  if (role === 'owner') throw new Error('A clinic has one owner. Add this person as a doctor or the front desk.');

  let fees = { fee: 0, followUp: 0 };
  if (role !== 'frontdesk') fees = doctorFees(draft.fee, draft.follow_up_fee);

  // A doctor's hours must sit inside one of the clinic's sessions: the evening doctor cannot be booked at
  // 10 AM because the screen offered it. The database applies the same rule with sessions_cover().
  let hours = null;
  if (role !== 'frontdesk') {
    hours = validateDoctorSessions(
      doctorSessions(draft, clinic),
      clinicSessions(clinic),
      { label: `${String(draft.full_name).trim() || 'Doctor'}'s hours` },
    );
    if (!hours.ok) throw new Error(hours.error);
  }

  const fields = {
    full_name: String(draft.full_name).trim(),
    role,
    specialty: draft.specialty ?? '',
    qualification: draft.qualification ?? '',
    registration_no: draft.registration_no ?? '',
    phone: draft.phone ?? '',
    email: draft.email ?? '',
    color: draft.color,
    // The legacy pair stays written as the outer edges of the doctor's day so an older screen — and the
    // public booking page — still agrees.
    day_start: hours?.sessions?.[0]?.start ?? draft.day_start,
    day_end: hours?.sessions?.[hours.sessions.length - 1]?.end ?? draft.day_end,
    sessions: hours?.sessions ?? [],
    closed_weekdays: normaliseWeekdays(draft.closed_weekdays),
    closed_dates: normaliseDates(draft.closed_dates),
    slot_minutes: Number(draft.slot_minutes) || 15,
    fee_paise: fees.fee,
    follow_up_fee_paise: fees.followUp,
    active: draft.active !== false,
  };
  if (Array.isArray(draft.branch_ids) && draft.branch_ids.length) fields.branch_ids = draft.branch_ids;
  return fields;
}

/** The form's money inputs for one staff row, so a screen never re-derives them differently. */
export function staffFeeInputs(member = {}) {
  return { fee: paiseToInput(member.fee_paise ?? 0), follow_up_fee: paiseToInput(member.follow_up_fee_paise ?? 0) };
}
