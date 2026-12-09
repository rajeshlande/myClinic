/**
 * The three writes the database confirms — patients (29), tokens (30), bookings (31).
 *
 * These lived in the provider until 1.49.0, and the line-budget ratchet in the test suite stopped it:
 * `store.jsx` must stay under 1300 lines, because a provider that absorbs every feature is how a
 * 2,000-line component gets written. These are not provider-shaped anyway — each is "send this, trust
 * only the answer", with React state kept at the edge by `persistLocal`.
 *
 * Everything that touches the outside world is injected, so every refusal the database can produce is
 * testable with no network and no browser.
 *
 * The rule they share, and the reason they exist: **nothing is queued**. A queued clinical write is a
 * record the operator believes in and the server may never have confirmed.
 */

import { describePatientWriteError, patientPayload } from './patient-write.mjs';
import { describeTokenWriteError, readTokenResponse, tokenPayload } from './token-write.mjs';
import { appointmentPayload, describeAppointmentWriteError, readAppointmentResponse } from './appointment-write.mjs';
import { today } from './logic.mjs';

/**
 * @param {{
 *   mode: string,
 *   supabase: object|null,
 *   getState: () => object,
 *   persistLocal: (fn: (prev: object) => object) => void,
 *   create: Function,
 *   update: Function,
 *   getServerCanWrite: () => boolean|null,
 *   newClientId: () => string,
 *   isOnline?: () => boolean,
 * }} deps
 */
export function createConfirmedWrites({
  mode, supabase, getState, persistLocal, create, update, getServerCanWrite, newClientId,
  isOnline = () => globalThis.navigator?.onLine !== false,
}) {
  const clinicId = () => getState().clinic?.id;
  const readOnly = () => getServerCanWrite() === false;

  /**
   * Save one patient (schema 29).
   *
   * In a live workspace this is the only way a patient row may be written: one RPC that authorises,
   * allocates the code, commits and answers with the row. Nothing is queued, so nothing can be replayed
   * twice, and the screen is told the truth — either the server committed the row and we keep *its*
   * version, or the operator is told why it did not. Demo mode keeps the local path: the demo workspace
   * is fictional and has no server to confirm anything.
   */
  async function savePatient(draft, { id } = {}) {
    if (mode !== 'live') {
      if (id) {
        await update('patients', id, draft);
        return { ...(getState().patients ?? []).find((row) => row.id === id), ...draft, id };
      }
      return create('patients', draft);
    }
    if (!supabase) throw new Error('This build has no Supabase project configured, so a patient cannot be saved.');
    if (!isOnline()) {
      throw new Error('Patient records are saved by the server, so this one was not saved while you are offline. Nothing was queued.');
    }
    // The server said no already; say so before the round trip, in the same words the RPC uses.
    if (readOnly()) {
      throw new Error('That patient was not saved: this clinic’s licence is read-only. Renew the subscription first.');
    }

    const { data, error } = await supabase.rpc('upsert_patient', {
      p_request_id: newClientId(),
      p_patient: patientPayload(draft, { clinicId: clinicId(), id }),
    });
    if (error) throw new Error(describePatientWriteError(error));

    const row = Array.isArray(data) ? data[0] : data;
    if (!row?.id || !row?.code) {
      throw new Error('The server answered without the saved patient. Reload before continuing — do not retype the form.');
    }
    persistLocal((prev) => ({
      ...prev,
      patients: [row, ...(prev.patients ?? []).filter((p) => p.id !== row.id)],
    }));
    return row;
  }

  /**
   * Issue one token (schema 30).
   *
   * The number, the slot and "this patient already has one today" are decided by the database, under a
   * row lock, inside one transaction. Nothing here guesses and nothing is queued: either the server
   * committed a token and we print *its* number, or the desk is told why not. `existing: true` means the
   * patient already holds a number today, so no second slip is printed.
   */
  async function issueToken({ patientId, doctorId, kind, reason, priority, durationMinutes } = {}) {
    if (mode !== 'live') {
      return create('appointments', {
        patient_id: patientId, doctor_id: doctorId, kind, reason: String(reason ?? '').trim(),
        scheduled_on: today(), status: 'checked-in',
        notes: priority === 'urgent' ? 'Priority token' : '',
      });
    }
    if (!supabase) throw new Error('This build has no Supabase project configured, so a token cannot be issued.');
    if (!clinicId()) throw new Error('Open a clinic before issuing a token.');
    if (!isOnline()) {
      throw new Error('Tokens are confirmed by the server, so none was issued while you are offline. Nothing was queued.');
    }
    if (readOnly()) {
      throw new Error('No token was issued: this clinic’s licence is read-only. Renew the subscription first.');
    }

    const { data, error } = await supabase.rpc('issue_token_confirmed', {
      p_request_id: newClientId(),
      p_token: tokenPayload({
        clinicId: clinicId(), patientId, doctorId, kind, reason, priority, durationMinutes,
      }),
    });
    if (error) throw new Error(describeTokenWriteError(error));

    const { existing, row } = readTokenResponse(data);
    persistLocal((prev) => ({
      ...prev,
      appointments: [row, ...(prev.appointments ?? []).filter((a) => a.id !== row.id)],
    }));
    return { existing, row };
  }

  /**
   * Book or reschedule one appointment (schema 31).
   *
   * One call, one transaction. The server re-authorises the patient and the doctor, locks the doctor's
   * day, refuses an overlap with another *booked* appointment and answers with the row it committed — so
   * a booking the desk can see is a booking the database has. `id` present means reschedule.
   */
  async function bookAppointment(draft, { id } = {}) {
    if (mode !== 'live') {
      if (id) {
        await update('appointments', id, draft);
        return { rescheduled: true, row: { ...(getState().appointments ?? []).find((r) => r.id === id), ...draft, id } };
      }
      return { rescheduled: false, row: await create('appointments', draft) };
    }
    if (!supabase) throw new Error('This build has no Supabase project configured, so an appointment cannot be booked.');
    if (!clinicId()) throw new Error('Open a clinic before booking an appointment.');
    if (!isOnline()) {
      throw new Error('Appointments are confirmed by the server, so nothing was booked while you are offline. Nothing was queued.');
    }
    if (readOnly()) {
      throw new Error('Nothing was booked: this clinic’s licence is read-only. Renew the subscription first.');
    }

    const { data, error } = await supabase.rpc('book_appointment', {
      p_request_id: newClientId(),
      p_appointment: appointmentPayload(draft, { clinicId: clinicId(), id }),
    });
    if (error) throw new Error(describeAppointmentWriteError(error));

    const { rescheduled, row } = readAppointmentResponse(data);
    persistLocal((prev) => ({
      ...prev,
      appointments: [row, ...(prev.appointments ?? []).filter((a) => a.id !== row.id)],
    }));
    return { rescheduled, row };
  }

  return { savePatient, issueToken, bookAppointment };
}
