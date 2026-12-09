/**
 * The patient write, as a client sees it (schema 29).
 *
 * Two jobs, both of which used to live in the form and both of which were wrong there:
 *
 *  1. **Build the payload the database accepts.** The form used to send `code` — a patient
 *     identifier it computed by reading every patient the browser had cached and adding one,
 *     which is a guess that is only correct while nobody deletes and nobody else is typing.
 *     The server allocates that number now, so the field is dropped here rather than being
 *     ignored politely: a payload that cannot carry a code cannot accidentally set one.
 *
 *  2. **Translate a failure into something a front desk can act on.** "Could not save the
 *     patient." is not an answer when the real cause is a database that has not had schema 29
 *     pasted into it yet. PostgREST answers a missing function with PGRST202, and without this
 *     the operator would be told to check the network.
 *
 * Pure functions on purpose: everything here is testable without a browser, a React tree or a
 * database, which is where the previous version's bugs were found last.
 */

/** Fields the RPC accepts. Anything else in the draft is not sent. */
export const PATIENT_FIELDS = Object.freeze([
  'full_name', 'phone', 'email', 'gender', 'dob', 'age_years', 'blood_group',
  'address', 'city', 'emergency_contact', 'tags', 'allergies', 'notes',
  'guardian_name', 'guardian_phone', 'guardian_relation',
  'wa_opt_in', 'wa_opt_out_at', 'archived',
]);

const text = (value) => String(value ?? '').trim();

/**
 * The payload for `upsert_patient`.
 *
 * `clinicId` is required: the RPC authorises the caller against the clinic in the payload, so
 * the id is never inferred from whatever row happened to be in the cache. `id` is present only
 * for an edit — an absent id means "register", and the server then allocates the code.
 */
export function patientPayload(draft, { clinicId, id } = {}) {
  if (!clinicId) throw new Error('A clinic is required before a patient can be saved.');

  const payload = { clinic_id: clinicId };
  if (id) payload.id = id;

  for (const key of PATIENT_FIELDS) {
    if (!(key in draft)) continue;
    const value = draft[key];
    if (key === 'tags') payload.tags = Array.isArray(value) ? value.map(text).filter(Boolean) : [];
    else if (key === 'archived' || key === 'wa_opt_in') payload[key] = Boolean(value);
    else if (key === 'wa_opt_out_at') payload[key] = value || null;
    else if (key === 'age_years') payload[key] = value === '' || value == null ? null : Number(value);
    else if (key === 'dob') payload[key] = value || null;
    else payload[key] = typeof value === 'string' ? value.trim() : value;
  }

  // A name is required when registering. An edit may carry only the field it changes — the
  // archive switch sends `{ archived }` and nothing else.
  if (!id && !payload.full_name) throw new Error('A patient needs a name.');
  return payload;
}

/**
 * What to tell the operator. Ordered by what they can do about it: the schema nag first,
 * because it is the only one that a re-paste fixes and the only one that looks like a bug.
 */
export function describePatientWriteError(error) {
  const code = error?.code ?? '';
  // Never `String(error)`: an error object with no message becomes "[object Object]" in front of
  // a patient, which is worse than saying nothing.
  const message = typeof error === 'string' ? error : String(error?.message ?? '');

  if (code === 'PGRST202' || /could not find the function|function .* does not exist/i.test(message)) {
    return 'This clinic’s database has not been upgraded to schema 29 yet, so patient records cannot be saved. Paste supabase/schema.sql in Supabase → SQL Editor, then try again — nothing was saved.';
  }
  if (/not allowed to write patient records/i.test(message)) {
    return 'Your account is not allowed to write patient records in this clinic. Ask the clinic owner to check your role.';
  }
  if (/licence is read-only|license is read-only/i.test(message)) {
    return 'This clinic’s licence is read-only, so patient records cannot be changed. Renew the subscription first — nothing was saved.';
  }
  if (/only a doctor or owner can (change archive status|archive a patient)/i.test(message)) {
    return 'Only a doctor or the clinic owner can archive or restore a patient.';
  }
  if (code === 'P0002' || /not in this clinic/i.test(message)) {
    return 'That patient is no longer in this clinic — it may have been removed on another device. Reload and try again.';
  }
  if (code === '23505') {
    return 'That patient code is already taken. Reload the screen and try again — the next number will be allocated to you.';
  }
  if (code === '42501') {
    return 'The database refused this change. Nothing was saved.';
  }
  if (/Failed to fetch|NetworkError|load failed/i.test(message)) {
    return 'The server could not be reached, so nothing was saved. Patient records are never kept as an offline draft — try again when the connection is back.';
  }
  // Anything unrecognised still answers the question that matters, using the server's own words.
  return message ? `${message} — nothing was saved.` : 'Could not save the patient. Nothing was saved.';
}
