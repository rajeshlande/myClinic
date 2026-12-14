/**
 * The booking write, as a client sees it (schema 31).
 *
 * Row 3 of `docs/SERVER-CONFIRMED-WRITES.md`. `AppointmentForm` used to write through the queue, which
 * meant a booking made on a flaky connection was a booking the clinic believed in and the database had
 * never heard of — and two desks could both book 10:00 off the same calendar.
 *
 * The database decides now (`book_appointment`): the patient and doctor are re-authorised against the
 * clinic, the doctor's day is locked, and an overlap is refused. This module sends a payload that
 * cannot carry a status or a token number — a booking is not a queue entry, and a client that could
 * send `status: 'completed'` would be able to skip the clinic's own workflow.
 *
 * Sessions and hours (`bookableSessions`, `closed_dates`) stay a UI rule in `schedule.mjs`, deliberately:
 * re-implementing the scheduler in PL/pgSQL on the first pass would refuse bookings the desk considers
 * legal. The server owns what corrupts data — double-booking, cross-clinic booking, past dates — and
 * says so in `docs/SERVER-CONFIRMED-WRITES.md`.
 */

/** The payload `book_appointment` accepts. `id` present = reschedule. */
export function appointmentPayload(draft, { clinicId, id } = {}) {
  return {
    clinic_id: clinicId ?? null,
    ...(id ? { id } : {}),
    patient_id: draft?.patient_id ?? null,
    doctor_id: draft?.doctor_id ?? null,
    scheduled_on: draft?.scheduled_on ?? null,
    // `HH:MM` from the form; the column is a `time`.
    scheduled_at: String(draft?.scheduled_at ?? '').slice(0, 5),
    duration_minutes: Number(draft?.duration_minutes) || 15,
    kind: draft?.kind ?? 'New consultation',
    source: draft?.source ?? 'walk-in',
    reason: String(draft?.reason ?? '').trim(),
    notes: String(draft?.notes ?? '').trim(),
  };
}

/**
 * What the desk is told when the database refuses a booking.
 *
 * `23P01` is the exclusion violation: the slot is taken. That must read as *"pick another time"*, not
 * as a failure — it is the constraint doing its job, and it is the one message in this list the desk
 * will see in normal use on a busy morning.
 */
export function describeAppointmentWriteError(error) {
  const code = error?.code ?? '';
  const message = typeof error === 'string' ? error : String(error?.message ?? '');

  if (code === 'PGRST202' || /could not find the function|function .* does not exist/i.test(message)) {
    return 'This clinic’s database has not been upgraded to schema 31 yet, so appointments cannot be booked. Paste supabase/schema.sql in Supabase → SQL Editor, then try again — nothing was booked.';
  }
  // Schema 46: one live appointment per patient per day, refused by the trigger. The RPC's
  // detail names the booking that is in the way, so the desk is told which one to cancel.
  if (/one-visit-per-day/i.test(message)) {
    const detail = message.replace(/^.*one-visit-per-day:\s*/i, '').trim();
    const sentence = detail.charAt(0).toUpperCase() + detail.slice(1);
    return `${sentence}. Nothing was booked.`;
  }
  if (code === '23P01' || /already taken for this doctor/i.test(message)) {
    return `That slot is taken — ${message.replace(/^.*already taken for this doctor/i, 'another patient already has this doctor')}. Choose another time; nothing was booked.`;
  }
  if (/licence is read-only|license is read-only/i.test(message)) {
    return 'This clinic’s licence is read-only, so no appointment can be booked. Renew the subscription first — nothing was booked.';
  }
  if (/in the past/i.test(message)) {
    return 'That date has passed. Choose today or a later date — nothing was booked.';
  }
  if (/patient does not belong to this clinic/i.test(message)) {
    return 'That patient is not in this clinic any more. Search for them again — nothing was booked.';
  }
  if (/doctor does not belong to this clinic/i.test(message)) {
    return 'That doctor is not available in this clinic. Choose another doctor — nothing was booked.';
  }
  if (/walk-in token/i.test(message)) {
    return 'That row is a walk-in token, not a booked appointment. Use the queue for it — nothing was changed.';
  }
  if (/only a booked appointment can be rescheduled/i.test(message)) {
    return 'Only an appointment that is still booked can be moved. Reload the day — nothing was changed.';
  }
  if (/not in this clinic/i.test(message)) {
    return 'That appointment is no longer in this clinic — it may have been removed on another device. Reload and try again.';
  }
  if (/Failed to fetch|NetworkError|load failed/i.test(message)) {
    return 'The server could not be reached, so nothing was booked. Appointments are never kept as an offline draft — try again when the connection is back.';
  }
  return message ? `${message} — nothing was booked.` : 'Could not save the appointment. Nothing was booked.';
}

/** Read the RPC's answer: one appointment row, and whether it was created or moved. */
export function readAppointmentResponse(data) {
  const payload = Array.isArray(data) ? data[0] : data;
  const row = payload?.appointment ?? null;
  if (!row?.id || !row?.scheduled_on || !row?.scheduled_at) {
    throw new Error('The server answered without the saved appointment. Reload before continuing — do not retype the form.');
  }
  return { rescheduled: payload?.rescheduled === true, row };
}
