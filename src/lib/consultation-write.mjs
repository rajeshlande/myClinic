/**
 * The visit write, as a client sees it (schema 32).
 *
 * Row 5 of `docs/SERVER-CONFIRMED-WRITES.md`. `ConsultationForm` used to save the chart entry, mark the
 * appointment finished and raise the invoice as three separate round trips through the queue. Any one
 * of them could fail on its own — the visit saved with no bill, the bill raised for a visit nobody
 * wrote down — and the prescription number came from `nextRxNumber(store.consultations)`, a count of
 * the rows *this browser* could see. Two doctors finishing their mornings at the same time minted the
 * same `RX/…` number, which the unique index turned into a failed save at best.
 *
 * The database decides now (`save_consultation`): it authorises the doctor, allocates both numbers under
 * a row lock, writes the chart entry, closes the appointment and raises the draft invoice — in one
 * transaction, or not at all.
 *
 * Three things this module deliberately does **not** send, because the server owns them:
 *
 *   * `rx_number` — allocated from `clinic_counters`, so it cannot collide across devices;
 *   * `rx_version` — 1 on the first save, +1 on every edit, alongside the audit row;
 *   * the appointment's `status` — closing a visit is the write's consequence, not the form's field.
 *
 * `create_invoice` is a *request*, not a record: the desk ticks "bill this visit" and the server either
 * bills it or refuses the whole save. The answer carries whichever invoice it committed, or `null` when
 * the visit was chart-only.
 */

/**
 * The payload `save_consultation` accepts.
 *
 * `investigations` is a comma-separated string in the form and a `text[]` in the database — the split
 * happens here, once, rather than in three places.
 */
export function consultationPayload(draft, { clinicId, patientId, doctorId, appointmentId, createInvoice = false, followUpOn = null } = {}) {
  const list = (value) => String(value ?? '').split(',').map((x) => x.trim()).filter(Boolean);
  const vitals = Object.fromEntries(
    Object.entries(draft?.vitals ?? {})
      .filter(([, v]) => v !== '' && v != null)
      .map(([k, v]) => [k, Number(v)]),
  );
  return {
    clinic_id: clinicId ?? null,
    patient_id: patientId ?? draft?.patient_id ?? null,
    doctor_id: doctorId ?? draft?.doctor_id ?? null,
    appointment_id: appointmentId ?? draft?.appointment_id ?? null,
    visited_on: draft?.visited_on ?? null,
    complaint: String(draft?.complaint ?? '').trim(),
    examination: String(draft?.examination ?? '').trim(),
    diagnoses: list(draft?.diagnoses),
    advice: String(draft?.advice ?? '').trim(),
    investigations: list(draft?.investigations),
    vitals,
    prescription: (draft?.prescription ?? []).filter((rx) => String(rx?.drug ?? '').trim()),
    rx_language: draft?.rx_language ?? 'en',
    // What the safety engine said, and which findings the doctor accepted.
    rx_safety: draft?.rx_safety ?? {},
    // A follow-up is recorded only when the doctor set a date: no phantom recall rows.
    follow_up_on: followUpOn || draft?.follow_up_on || null,
    follow_up_done: draft?.follow_up_done === true,
    create_invoice: createInvoice === true,
  };
}

/**
 * The recall tick alone: `{ clinic_id, id, follow_up_done }` and nothing else.
 *
 * Marking a follow-up done used to be a direct `consultations` update, which the live stop refuses — so
 * a doctor could save a visit and then be told the follow-up could not be closed. It is the same
 * function, with the visit's id and one field: the chart entry keeps its prescription number and its
 * version, because ticking a recall off does not change what was prescribed.
 */
export function followUpPayload({ clinicId, id, done = true } = {}) {
  if (!id) throw new Error('A follow-up tick needs the visit it belongs to. Reload the chart and try again.');
  return { clinic_id: clinicId ?? null, id, follow_up_done: done === true };
}

/**
 * Bill a visit that was saved without a bill: the visit id, and the request to raise one.
 *
 * The desk often writes the notes first and takes the money after the patient has stopped talking — so
 * "bill this visit" has to be available later, not only at save time. It is the same function with one
 * flag, which means the bill still lands in the same place: one invoice per appointment, numbered by the
 * counter, refused twice over if somebody presses it twice.
 */
export function visitInvoicePayload({ clinicId, id } = {}) {
  if (!id) throw new Error('Billing a visit needs the visit it belongs to. Reload the chart and try again.');
  return { clinic_id: clinicId ?? null, id, create_invoice: true };
}

/**
 * What is said when the *bill* for a visit is refused (schema 32, `create_invoice`).
 *
 * A refusal here is not the same thing as a refusal to save a chart entry, and saying the
 * wrong one is what kept this path switched off: `save_consultation` is the doctor's and the
 * owner's function, and the front desk bills through `save_invoice` instead. A desk seat
 * that pressed "Bill" on a consultation was being told it could not "write clinical notes",
 * which is true and useless.
 */
export function describeVisitInvoiceError(error) {
  const code = error?.code ?? '';
  const message = typeof error === 'string' ? error : String(error?.message ?? '');

  if (code === 'PGRST202' || /could not find the function|function .* does not exist/i.test(message)) {
    return 'This clinic’s database has not been upgraded to schema 32 yet, so a bill cannot be raised from a visit. Paste supabase/schema.sql in Supabase → SQL Editor, then try again — no bill was raised.';
  }
  if (/only a doctor or the clinic owner/i.test(message)) {
    return 'Only the treating doctor or a clinic owner can raise the bill from the visit. The front desk can raise it from Billing → New invoice — no bill was raised.';
  }
  if (/read-only|read only/i.test(message)) {
    return 'No bill was raised: this clinic’s licence is read-only. Renew the subscription first — nothing was saved.';
  }
  if (/not in this clinic|does not belong/i.test(message)) {
    return 'That visit no longer belongs to this clinic, so no bill was raised. Reload the chart and try again.';
  }
  return `${message.replace(/\s+/g, ' ').trim() || 'The server refused that request'} — no bill was raised.`;
}

/**
 * What the doctor is told when the database refuses the visit.
 *
 * Every message ends by saying the visit was **not** saved, because the worst outcome here is a doctor
 * who assumes the notes are in the chart because the toast was dismissed. `23P01`-style conflicts are
 * not reachable on this path — the visit upserts onto its appointment — so a refusal is either an
 * upgrade problem, a licence problem or a payload problem, and each is worth its own sentence.
 */
export function describeConsultationWriteError(error) {
  const code = error?.code ?? '';
  const message = typeof error === 'string' ? error : String(error?.message ?? '');

  if (code === 'PGRST202' || /could not find the function|function .* does not exist/i.test(message)) {
    return 'This clinic’s database has not been upgraded to schema 32 yet, so a consultation cannot be saved. Paste supabase/schema.sql in Supabase → SQL Editor, then try again — nothing was saved.';
  }
  if (/unknown consultation field/i.test(message)) {
    return `${message.replace(/^.*unknown consultation field\(s\)/i, 'This form sent a field the database does not know')} — nothing was saved. Upgrade the app to the version that matches this database.`;
  }
  if (/only a doctor or the clinic owner/i.test(message)) {
    return 'Only a doctor or the clinic owner can write clinical notes. Ask an owner or the treating doctor to save this visit — nothing was saved.';
  }
  if (/licence is read-only|license is read-only/i.test(message)) {
    return 'This clinic’s licence is read-only, so a consultation cannot be saved. Renew the subscription first — nothing was saved.';
  }
  if (/patient does not belong to this clinic/i.test(message)) {
    return 'That patient is not in this clinic any more. Search for them again — nothing was saved.';
  }
  if (/doctor does not belong to this clinic/i.test(message)) {
    return 'That doctor is not on this clinic’s team any more. Reload and choose again — nothing was saved.';
  }
  if (/not in this clinic/i.test(message)) {
    return 'That visit or appointment is no longer in this clinic — it may have been removed on another device. Reload before retyping anything.';
  }
  if (/duplicate key|already exists/i.test(message)) {
    return 'A visit for this appointment was saved a moment ago from another device. Reload the chart before saving again — nothing was saved twice.';
  }
  if (/Failed to fetch|NetworkError|load failed/i.test(message)) {
    return 'The server could not be reached, so nothing was saved. Clinical notes are never kept as an offline draft — keep this screen open and try again when the connection is back.';
  }
  return message ? `${message} — nothing was saved.` : 'Could not save the consultation. Nothing was saved.';
}

/**
 * Read the RPC's answer: the stored visit, plus the invoice it raised (or `null` when chart-only).
 *
 * The visit row is what the screen must display — not the form's draft. The server owns the prescription
 * number and the version, so echoing the draft back would show a number the chart does not have.
 */
export function readConsultationResponse(data) {
  const payload = Array.isArray(data) ? data[0] : data;
  const row = payload?.consultation ?? null;
  if (!row?.id || !row?.patient_id || !row?.rx_number) {
    throw new Error('The server answered without the saved consultation. Reload the chart before continuing — do not retype the notes.');
  }
  return { row, invoice: payload?.invoice ?? null };
}
