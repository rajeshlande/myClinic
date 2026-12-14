/**
 * The token write, as a client sees it (schema 30).
 *
 * Row 2 of `docs/SERVER-CONFIRMED-WRITES.md`. What was wrong before this file existed:
 *
 *  `TokenForm` computed the next number itself — `nextTokenNo(appointments, doctor, today)` over
 *  whatever the browser had cached — and then wrote it through the queue. Two desks holding a board
 *  a few seconds apart both computed 7, and the database accepted both: two patients called to the
 *  same consultation, two bills, one very bad morning. The one-token-per-patient-per-day rule had
 *  the same problem in a different shape: it was enforced against a cache.
 *
 *  Both rules belong where the row is written, and both live there now (`issue_token_confirmed`).
 *  This module's job is to send a payload that *cannot* carry a number, and to translate a refusal
 *  into something the desk can act on.
 *
 * Pure functions on purpose: no React, no browser, no database — the same rule `patient-write.mjs`
 * follows, and for the same reason.
 */

/** Visit types the RPC understands. Anything else is a new consultation. */
export const TOKEN_KINDS = Object.freeze(['New consultation', 'Follow-up', 'Teleconsultation']);

/**
 * Build the payload for `issue_token_confirmed`.
 *
 * Note what is absent: `token_no`. The number is allocated under a row lock in the database, and a
 * payload that cannot carry one cannot collide with itself. `scheduled_at` is absent for the same
 * reason — the server picks the first free slot, so two devices cannot claim the same time.
 */
export function tokenPayload({ clinicId, patientId, doctorId, kind, reason, priority, durationMinutes } = {}) {
  return {
    clinic_id: clinicId ?? null,
    patient_id: patientId ?? null,
    doctor_id: doctorId ?? null,
    kind: TOKEN_KINDS.includes(kind) ? kind : 'New consultation',
    reason: String(reason ?? '').trim(),
    priority: priority === 'urgent' ? 'urgent' : 'normal',
    duration_minutes: Number.isFinite(durationMinutes) && durationMinutes > 0 ? Math.round(durationMinutes) : 15,
  };
}

/**
 * What the desk is told when the database refuses a token.
 *
 * The first branch is the one that cost the owner a week: a database without schema 30 does not
 * have this function at all, and PostgREST answers PGRST202. Without this, that arrives as "Could
 * not issue the token" and reads like a network problem.
 */
export function describeTokenWriteError(error) {
  const code = error?.code ?? '';
  const message = typeof error === 'string' ? error : String(error?.message ?? '');

  if (code === 'PGRST202' || /could not find the function|function .* does not exist/i.test(message)) {
    return 'This clinic’s database has not been upgraded to schema 30 yet, so tokens cannot be issued. Paste supabase/schema.sql in Supabase → SQL Editor, then try again — no token was issued.';
  }
  if (/licence is read-only|license is read-only/i.test(message)) {
    return 'This clinic’s licence is read-only, so no token can be issued. Renew the subscription first — no token was issued.';
  }
  // Schema 46: one live appointment per patient per day. The RPC hands back the number a
  // patient already holds, so this is the belt-and-braces branch for a row it could not see.
  if (/one-visit-per-day/i.test(message)) {
    const detail = message.replace(/^.*one-visit-per-day:\s*/i, '').trim();
    return `${detail.charAt(0).toUpperCase()}${detail.slice(1)}. No second token was issued.`;
  }
  if (/patient does not belong to this clinic/i.test(message)) {
    return 'That patient is not in this clinic any more. Search for them again — no token was issued.';
  }
  if (/doctor does not belong to this clinic/i.test(message)) {
    return 'That doctor is not available in this clinic. Choose another doctor — no token was issued.';
  }
  if (/not a member of this clinic/i.test(message)) {
    return 'Your account is not a member of this clinic, so it cannot issue tokens.';
  }
  if (/Failed to fetch|NetworkError|load failed/i.test(message)) {
    return 'The server could not be reached, so no token was issued. Tokens are never printed from a local guess — try again when the connection is back.';
  }
  return message ? `${message} — no token was issued.` : 'Could not issue the token. No token was issued.';
}

/**
 * Read the RPC's answer.
 *
 * Two outcomes, and the desk must be able to tell them apart: a **new** token (print it, send it) or
 * the number the patient **already holds** (say so, do not print a second slip). The old client had
 * no way to hear the second one from the server at all.
 */
export function readTokenResponse(data) {
  const payload = Array.isArray(data) ? data[0] : data;
  const row = payload?.token ?? null;
  if (!row?.id || !Number.isFinite(Number(row.token_no))) {
    throw new Error('The server answered without a token number. Reload before printing — do not write a number by hand.');
  }
  return { existing: payload?.existing === true, row };
}
