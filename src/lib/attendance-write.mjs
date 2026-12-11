/**
 * The queue's four buttons, as a client sees them (schema 42).
 *
 * Row 12 of `docs/SERVER-CONFIRMED-WRITES.md`, and the last one. What was wrong before this file existed:
 *
 *  `Queue.jsx` marked a patient arrived, called in, done or absent by patching the appointment row through
 *  the queue — `{ status: 'in-consult' }` into a cache, then a local write, then a background attempt. The
 *  desk's screen therefore said a token was called in whether or not the database ever heard about it, and
 *  two desks pressing the same button were both right. The state machine that decides what may follow what
 *  lived in a `filter()` over an array the browser had built.
 *
 *  It lives in `set_appointment_status()` now. This module sends the *intent* — which state the desk means —
 *  and never a patch: no `notes`, no timestamps, no computed lateness, nothing the server would have to
 *  trust. It also sends what the desk was looking at (`expected`), so a stale board is refused instead of
 *  quietly overwriting somebody else's call-in.
 *
 * Pure functions on purpose: no React, no browser, no database — the rule every `*-write.mjs` here follows.
 */

import { LATE_MARK } from './token-policy.mjs';

/**
 * What may follow what — the client's copy of the state machine in `set_appointment_status()`.
 *
 * It is here to *render* a menu and to keep the demo workspace honest, never to decide a move in a live clinic:
 * the database refuses an illegal transition whatever this table says, and a test reads both copies so they
 * cannot drift apart quietly. `completed` and `cancelled` are final; a no-show can be reinstated, which is the
 * move a front desk needs most.
 */
export const QUEUE_TRANSITIONS = Object.freeze({
  booked: Object.freeze(['checked-in', 'no-show', 'cancelled']),
  'checked-in': Object.freeze(['in-consult', 'no-show', 'cancelled']),
  'in-consult': Object.freeze(['completed', 'checked-in']),
  'no-show': Object.freeze(['checked-in']),
  completed: Object.freeze([]),
  cancelled: Object.freeze([]),
});

/** The legal next states from where a row is now. Unknown states are final. */
export const legalNextStates = (from) => QUEUE_TRANSITIONS[String(from ?? 'booked').toLowerCase()] ?? Object.freeze([]);

/** The six states the database's check constraint allows, in the order a visit moves through them. */
export const QUEUE_STATES = Object.freeze(['booked', 'checked-in', 'in-consult', 'completed', 'no-show']);

/**
 * Build the arguments for `set_appointment_status`.
 *
 * Note what is absent: `notes`, `updated_at`, `status`-by-patch. The late marker is written by the database
 * (from `late` and from a reinstatement), so a browser clock cannot relabel a patient, and the room limit is
 * counted by the database, so a payload cannot claim a seat.
 */
export function statusPayload({ appointmentId, status, late = false, expected = null } = {}) {
  const wanted = String(status ?? '').trim().toLowerCase();
  if (!QUEUE_STATES.includes(wanted) && wanted !== 'cancelled') {
    throw new Error('That is not a queue state this build knows. Refresh the queue and try again.');
  }
  if (!appointmentId) throw new Error('Choose the token to change.');
  return {
    p_appointment: appointmentId,
    p_status: wanted,
    p_late: Boolean(late),
    // Only a state the desk actually saw may be quoted; anything else would be a guess pretending to be one.
    p_expected: QUEUE_STATES.includes(String(expected ?? '').toLowerCase()) ? String(expected).toLowerCase() : null,
  };
}

/**
 * What the desk is told when the database refuses a move.
 *
 * Every sentence names the one thing that is true and the one thing to do next, and none of them says
 * "try again later" — a refusal here is a fact about this token, not a mood of the network.
 */
export function describeAttendanceWriteError(error) {
  const code = error?.code ?? '';
  const message = typeof error === 'string' ? error : String(error?.message ?? '');

  if (code === 'PGRST202' || /could not find the function|function .* does not exist/i.test(message)) {
    return 'This clinic’s database has not been upgraded to schema 42 yet, so the queue cannot be updated. Paste supabase/schema.sql in Supabase → SQL Editor, then refresh — nothing was changed.';
  }
  if (/refresh the queue/i.test(message)) {
    return 'Somebody changed this token while your board was open, so your press was not applied. The queue has been refreshed — check the row and press again.';
  }
  if (/end of it/i.test(message)) {
    return `${capitalise(message)} A completed or cancelled token is what the day's numbers are made of.`;
  }
  if (/already has \d+ patient/i.test(message)) {
    return 'This doctor already has two patients in the room. Send one back to the queue or finish a visit, then call the next patient in.';
  }
  if (/only today/i.test(message)) {
    return 'This token is not in today’s queue, and yesterday’s board is a record, not a queue. Nothing was changed.';
  }
  if (/licence is read-only|license is read-only/i.test(message)) {
    return 'This clinic’s licence is read-only, so the queue cannot be changed. Renew the subscription first — nothing was changed.';
  }
  if (/not a member of this clinic/i.test(message)) {
    return 'Your account is not a member of this clinic, so it cannot change this queue.';
  }
  if (/Failed to fetch|NetworkError|load failed/i.test(message)) {
    return 'The server could not be reached, so nothing was changed. The queue is confirmed by the server — try again when the connection is back.';
  }
  if (/can only become/i.test(message)) {
    return `${capitalise(message)}. Nothing was changed.`;
  }
  return message ? `${message} — nothing was changed.` : 'The queue could not be updated. Nothing was changed.';
}

const capitalise = (text) => String(text ?? '').charAt(0).toUpperCase() + String(text ?? '').slice(1);

/**
 * Read the RPC's answer: the row the database now holds, and whether it moved.
 *
 * `changed: false` is a success, not a failure — it is the double-tap on a slow phone, and the screen must
 * not shout at a front desk for pressing a button twice.
 */
export function readAttendanceResponse(data) {
  const payload = data && typeof data === 'object' ? data : {};
  const appointment = payload.appointment && typeof payload.appointment === 'object' ? payload.appointment : null;
  if (!appointment?.id) {
    throw new Error('The server did not return the token it changed, so the screen was not updated. Refresh the queue to see where it stands.');
  }
  return {
    appointment,
    changed: payload.changed !== false,
    from: String(payload.from ?? ''),
    to: String(payload.to ?? appointment.status ?? ''),
  };
}

/**
 * The late marker a row carries, if any — read from the database's own row, never inferred locally.
 * Exported so a test can pin that the client and the SQL write the same text.
 */
export function lateMarkerIn(notes = '') {
  const match = new RegExp(`\\[${LATE_MARK}(?: \\d{2}:\\d{2})?\\]`).exec(String(notes ?? ''));
  return match?.[0] ?? '';
}
