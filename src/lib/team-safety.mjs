import { moneyToPaise } from './money.mjs';
import { canAddSeat } from './license.mjs';
import { clinicSessions, validateSessions } from './hours.mjs';

/** An existing active seat in the same category does not consume an additional seat. */
export function staffSeatCheck({ license, usage, role, active = true, previous = null }) {
  const kind = role === 'frontdesk' ? 'frontdesk' : 'doctors';
  const previousKind = previous?.role === 'frontdesk' ? 'frontdesk' : 'doctors';
  if (!active || (previous && previous.active !== false && previousKind === kind)) return { allowed: true, message: '' };
  return canAddSeat(license, usage, kind);
}

/** Parse both fields independently; malformed or blank amounts are never free fees. */
export function doctorFees(fee, followUp) {
  const parse = (value, label) => {
    if (!String(value ?? '').trim()) throw new Error(`Enter a valid ${label}; use 0 only when it is intentionally free.`);
    try { const amount = moneyToPaise(value); if (amount > 999999999) throw new Error('too large'); return amount; }
    catch { throw new Error(`Enter a valid ${label} with up to two decimal places.`); }
  };
  return { fee: parse(fee, 'consultation fee'), followUp: parse(followUp, 'follow-up fee') };
}

export function validateStaffTransition(previous, draft) {
  if (previous?.role === 'owner' && (draft.role !== 'owner' || draft.active === false)) return 'The clinic owner cannot be deactivated or changed here.';
  if (!['owner', 'doctor', 'frontdesk'].includes(draft.role)) return 'Choose a valid staff role.';
  if (previous?.role !== 'owner' && draft.role === 'owner') return 'An owner cannot be added from this screen.';
  return '';
}

/** Demo without a login explicitly simulates the owner; a signed-in identity never falls back. */
export function teamActor(staff = [], userId = null) {
  return userId ? staff.find((row) => row.user_id === userId) ?? null
    : staff.find((row) => row.role === 'owner') ?? staff[0] ?? null;
}
export function assertDemoTeamOwner(staff, userId) {
  const actor = teamActor(staff, userId);
  if (!actor || actor.role !== 'owner' || actor.active === false) throw new Error('Only an active owner can manage staff.');
}

/** Never discard malformed configured split sessions and infer a continuous day. */
export function validatedClinicSessions(clinic) {
  const raw = clinic?.sessions;
  if (raw != null && !Array.isArray(raw)) return { ok: false, sessions: [], error: 'Invalid clinic sessions.' };
  const sessions = Array.isArray(raw) && raw.length ? raw : clinicSessions(clinic);
  return validateSessions(sessions, { label: 'Clinic hours' });
}
