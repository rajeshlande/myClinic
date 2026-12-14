/**
 * The writes the database confirms — patients (29), tokens (30), bookings (31), visits (32), payments (33),
 * the day close (34), the void (35), the bill written by hand (36), the correction (37), clinic settings (38),
 * the roster (39), the invitation (40), and the queue's own four buttons (42).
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
import {
  consultationPayload, describeConsultationWriteError, followUpPayload, readConsultationResponse,
  visitInvoicePayload, describeVisitInvoiceError,
} from './consultation-write.mjs';
import {
  describePaymentWriteError, paymentPayload, readPaymentResponse, reversalPayload,
} from './payment-write.mjs';
import { dayClosePayload, describeDayCloseWriteError, readDayCloseResponse } from './dayclose-write.mjs';
import { describeVoidError, readVoidResponse, voidPayload } from './invoice-void.mjs';
import {
  describeInvoiceWriteError, invoicePayload, issuePayload, readInvoiceResponse,
} from './invoice-write.mjs';
import { clinicSettingsPayload, describeSettingsWriteError, readSettingsResponse } from './settings-write.mjs';
import { describeStaffWriteError, readStaffResponse, staffPayload } from './staff-write.mjs';
import {
  describeInviteWriteError, describeWithdrawError, invitePayload, readInviteResponse, readWithdrawResponse,
} from './invite-write.mjs';
import {
  describeAttendanceWriteError, legalNextStates, readAttendanceResponse, statusPayload,
} from './attendance-write.mjs';
import { inviteMailBody, readInviteSendResponse } from './invite-mail.mjs';
import { today } from './logic.mjs';
import { withLateNote } from './token-policy.mjs';

/** HH:MM on this device, used only by the demo path — with no server there is no other clock to ask. */
const nowHHMM = (d = new Date()) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;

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

  /**
   * Save one visit — chart entry, prescription number, appointment status and, when the desk asked for
   * it, the draft invoice (schema 32).
   *
   * One call, one transaction. The three-round-trip version this replaces could leave a visit with no
   * bill or a bill with no visit, and it minted the prescription number from a count of the rows this
   * browser could see. The server allocates both numbers under a row lock and answers with the row it
   * committed, so what the chart shows is what the database holds.
   */
  async function saveConsultation(draft, { patientId, doctorId, appointmentId, createInvoice = false } = {}) {
    if (mode !== 'live') {
      const row = await create('consultations', draft);
      if (appointmentId) await update('appointments', appointmentId, { status: 'completed' });
      return { row, invoice: null, localInvoice: createInvoice };
    }
    if (!supabase) throw new Error('This build has no Supabase project configured, so a consultation cannot be saved.');
    if (!clinicId()) throw new Error('Open a clinic before saving a consultation.');
    if (!isOnline()) {
      throw new Error('Consultations are confirmed by the server, so nothing was saved while you are offline. Nothing was queued.');
    }
    if (readOnly()) {
      throw new Error('Nothing was saved: this clinic’s licence is read-only. Renew the subscription first.');
    }

    const { data, error } = await supabase.rpc('save_consultation', {
      p_request_id: newClientId(),
      p_consultation: consultationPayload(draft, {
        clinicId: clinicId(), patientId, doctorId, appointmentId, createInvoice,
      }),
    });
    if (error) throw new Error(describeConsultationWriteError(error));

    const { row, invoice } = readConsultationResponse(data);
    persistLocal((prev) => ({
      ...prev,
      consultations: [row, ...(prev.consultations ?? []).filter((c) => c.id !== row.id)],
      // The visit closes its appointment; mirror that here so the day view agrees with the chart.
      appointments: (prev.appointments ?? []).map((a) => (a.id === row.appointment_id && ['booked', 'checked-in', 'in-consult'].includes(a.status)
        ? { ...a, status: 'completed' } : a)),
      invoices: invoice
        ? [invoice, ...(prev.invoices ?? []).filter((i) => i.id !== invoice.id)]
        : prev.invoices,
    }));
    return { row, invoice };
  }

  /**
   * Tick a follow-up off (or back on) — the same RPC, one field (schema 32).
   *
   * This was the loose end of the visit: notes saved by the server, and the recall they created still
   * refused by the write stop. It is the same transaction-safe call, so the tick is confirmed, audited
   * (the audit trigger records who ticked it) and cannot quietly disagree with the chart.
   */
  async function setFollowUpDone(id, done = true) {
    if (mode !== 'live') {
      await update('consultations', id, { follow_up_done: done });
      return { ...(getState().consultations ?? []).find((c) => c.id === id), follow_up_done: done };
    }
    if (!supabase) throw new Error('This build has no Supabase project configured, so a follow-up cannot be closed.');
    if (!clinicId()) throw new Error('Open a clinic before closing a follow-up.');
    if (!isOnline()) {
      throw new Error('Follow-ups are confirmed by the server, so none was closed while you are offline. Nothing was queued.');
    }
    if (readOnly()) {
      throw new Error('Nothing was changed: this clinic’s licence is read-only. Renew the subscription first.');
    }

    const { data, error } = await supabase.rpc('save_consultation', {
      p_request_id: newClientId(),
      p_consultation: followUpPayload({ clinicId: clinicId(), id, done }),
    });
    if (error) throw new Error(describeConsultationWriteError(error));

    const { row } = readConsultationResponse(data);
    persistLocal((prev) => ({
      ...prev,
      consultations: [row, ...(prev.consultations ?? []).filter((c) => c.id !== row.id)],
    }));
    return row;
  }

  /**
   * Move one token to the next state of the visit — arrived, called in, completed, absent (schema 42).
   *
   * The last refused write in the app, and the one a front desk presses all day. The desk says which state it
   * means and which state it was looking at; the database decides whether the move is legal, whether the token
   * is today's and this clinic's, whether the room has space, and whether somebody else got there first. The
   * screen then keeps *that* row, so a stale board is corrected by the answer rather than by a refresh.
   *
   * Nothing here computes a note, a time or a seat: a computed patch is the thing that made two desks disagree.
   */
  async function setAppointmentStatus(appointment, { status, late = false } = {}) {
    const appointmentId = typeof appointment === 'string' ? appointment : appointment?.id;
    const expected = typeof appointment === 'string' ? null : appointment?.status ?? null;

    if (mode !== 'live') {
      if (!appointmentId) throw new Error('Choose the token to change.');
      const current = (getState().appointments ?? []).find((row) => row.id === appointmentId);
      if (!current) throw new Error('That token is no longer on this board. Refresh the queue.');
      // The demo workspace has no server to decide a state machine, so it keeps the shape of one: the same
      // legal moves (`QUEUE_TRANSITIONS`, pinned against the SQL by a test), the same late marker, and the same
      // refusal when a move is not one of them.
      const legal = legalNextStates(current.status);
      if (status === current.status) return { ...current, changed: false };
      if (!legal.includes(status)) {
        throw new Error(`A token that is ${current.status} can only become ${legal.join(' or ') || 'nothing more'} — not ${status}. Nothing was changed.`);
      }
      const notes = status === 'checked-in' && (late || current.status === 'no-show')
        ? withLateNote(current.notes, nowHHMM())
        : current.notes;
      await update('appointments', appointmentId, { status, notes });
      return { ...current, status, notes, changed: true };
    }

    if (!supabase) throw new Error('This build has no Supabase project configured, so the queue cannot be updated.');
    if (!isOnline()) {
      throw new Error('The queue is confirmed by the server, so nothing was changed while you are offline. Nothing was queued.');
    }
    if (readOnly()) {
      throw new Error('Nothing was changed: this clinic’s licence is read-only. Renew the subscription first.');
    }

    const { data, error } = await supabase.rpc(
      'set_appointment_status',
      statusPayload({ appointmentId, status, late, expected }),
    );
    if (error) throw new Error(describeAttendanceWriteError(error));

    const { appointment: row, changed } = readAttendanceResponse(data);
    persistLocal((prev) => ({
      ...prev,
      appointments: [row, ...(prev.appointments ?? []).filter((a) => a.id !== row.id)],
    }));
    return { ...row, changed };
  }

  /**
   * Record one payment against an invoice (schema 33).
   *
   * The database locks the invoice, appends a ledger row and recomputes the bill from the ledger. The
   * screen is told the invoice it now owes — never the sheet's own preview — because the number the
   * operator believes was collected has to be the number the day close will count.
   */
  async function recordPayment(invoiceId, { amountPaise, method, reference, paidOn } = {}) {
    if (mode !== 'live') {
      const invoice = (getState().invoices ?? []).find((i) => i.id === invoiceId);
      if (!invoice) throw new Error('That invoice is no longer open. Reload the billing list.');
      const paid = Math.min(Number(invoice.paid_paise || 0) + Math.trunc(Number(amountPaise) || 0), Number(invoice.total_paise || 0));
      await update('invoices', invoiceId, {
        paid_paise: paid,
        status: paid >= Number(invoice.total_paise || 0) ? 'paid' : paid > 0 ? 'partial' : 'unpaid',
        method: method ?? invoice.method,
        payment_ref: String(reference ?? '').trim().slice(0, 60),
      });
      return { invoice: { ...invoice, paid_paise: paid }, payment: null };
    }
    if (!supabase) throw new Error('This build has no Supabase project configured, so a payment cannot be recorded.');
    if (!clinicId()) throw new Error('Open a clinic before taking a payment.');
    if (!isOnline()) {
      throw new Error('Payments are confirmed by the server, so none was recorded while you are offline. Nothing was queued — check the bill before retaking the money.');
    }
    if (readOnly()) {
      throw new Error('No payment was recorded: this clinic’s licence is read-only. Renew the subscription first.');
    }

    const { data, error } = await supabase.rpc('record_payment', {
      p_request_id: newClientId(),
      p_payment: paymentPayload({ clinicId: clinicId(), invoiceId, amountPaise, method, reference, paidOn }),
    });
    if (error) throw new Error(describePaymentWriteError(error));

    const { invoice, payment } = readPaymentResponse(data);
    persistLocal((prev) => ({
      ...prev,
      invoices: [invoice, ...(prev.invoices ?? []).filter((i) => i.id !== invoice.id)],
    }));
    return { invoice, payment };
  }

  /**
   * Reverse one payment — the owner's correction (schema 33).
   *
   * Nothing is edited or deleted: a reversal is a second ledger row naming the payment it undoes, with a
   * reason and a name. `paymentId` omitted means "the newest payment still standing", which is the
   * mistake the desk just made rather than one from last week.
   */
  async function reversePayment(invoiceId, { paymentId = null, reason } = {}) {
    if (mode !== 'live') {
      const invoice = (getState().invoices ?? []).find((i) => i.id === invoiceId);
      if (!invoice) throw new Error('That invoice is no longer open. Reload the billing list.');
      await update('invoices', invoiceId, { paid_paise: 0, status: 'unpaid' });
      return { invoice: { ...invoice, paid_paise: 0, status: 'unpaid' }, reversal: null };
    }
    if (!supabase) throw new Error('This build has no Supabase project configured, so a payment cannot be reversed.');
    if (!clinicId()) throw new Error('Open a clinic before reversing a payment.');
    if (!isOnline()) {
      throw new Error('Reversals are confirmed by the server, so none was recorded while you are offline. Nothing was queued.');
    }
    if (readOnly()) {
      throw new Error('No reversal was recorded: this clinic’s licence is read-only.');
    }

    const { data, error } = await supabase.rpc('reverse_payment', {
      p_request_id: newClientId(),
      p_reversal: reversalPayload({ clinicId: clinicId(), invoiceId, paymentId, reason }),
    });
    if (error) throw new Error(describePaymentWriteError(error));

    const { invoice, reversal } = readPaymentResponse(data);
    persistLocal((prev) => ({
      ...prev,
      invoices: [invoice, ...(prev.invoices ?? []).filter((i) => i.id !== invoice.id)],
    }));
    return { invoice, reversal };
  }

  /**
   * Raise the bill for a visit that was saved without one (schema 32).
   *
   * The visit's own transaction does the billing, so this is not a second way to write an invoice — it is
   * the same one, asked later. One invoice per appointment: pressing it twice returns the bill that exists
   * rather than taking the patient's money twice.
   */
  async function raiseVisitInvoice(consultationId) {
    if (mode !== 'live') {
      return null;
    }
    if (!supabase) throw new Error('This build has no Supabase project configured, so a bill cannot be raised.');
    if (!clinicId()) throw new Error('Open a clinic before raising a bill.');
    if (!isOnline()) {
      throw new Error('Bills are confirmed by the server, so none was raised while you are offline. Nothing was queued.');
    }
    if (readOnly()) {
      throw new Error('No bill was raised: this clinic’s licence is read-only.');
    }

    const { data, error } = await supabase.rpc('save_consultation', {
      p_request_id: newClientId(),
      p_consultation: visitInvoicePayload({ clinicId: clinicId(), id: consultationId }),
    });
    // Not the clinical-notes wording: a front desk seat reaching this button was being told it
    // could not "write clinical notes", which is true and useless at a bill.
    if (error) throw new Error(describeVisitInvoiceError(error));

    const { row, invoice } = readConsultationResponse(data);
    persistLocal((prev) => ({
      ...prev,
      consultations: [row, ...(prev.consultations ?? []).filter((c) => c.id !== row.id)],
      invoices: invoice ? [invoice, ...(prev.invoices ?? []).filter((i) => i.id !== invoice.id)] : prev.invoices,
    }));
    return invoice;
  }

  /**
   * Close one drawer (schema 34).
   *
   * The desk sends the cash it counted and, if the drawer does not match, why. Everything else — billed,
   * collected, the method split, late money, visits — is computed by the database from the ledger under a
   * per-(clinic, branch, day) lock. The screen shows what came back, not what it calculated.
   */
  async function closeDay({ branchId, closedOn, countedCashPaise = null, note = '' } = {}) {
    if (mode !== 'live') {
      // The demo workspace computes its own sheet: it has no ledger to ask.
      return null;
    }
    if (!supabase) throw new Error('This build has no Supabase project configured, so the day cannot be closed.');
    if (!clinicId()) throw new Error('Open a clinic before closing a day.');
    if (!isOnline()) {
      throw new Error('Day closes are confirmed by the server, so nothing was closed while you are offline. Nothing was queued.');
    }
    if (readOnly()) {
      throw new Error('Nothing was closed: this clinic’s licence is read-only. Renew the subscription first.');
    }

    const { data, error } = await supabase.rpc('close_day', {
      p_request_id: newClientId(),
      p_close: dayClosePayload({ clinicId: clinicId(), branchId, closedOn, countedCashPaise, note }),
    });
    if (error) throw new Error(describeDayCloseWriteError(error));

    const { row } = readDayCloseResponse(data);
    persistLocal((prev) => ({
      ...prev,
      day_closes: [row, ...(prev.day_closes ?? []).filter((d) => d.id !== row.id)],
    }));
    return row;
  }

  /**
   * Void a bill (schema 35).
   *
   * Owner only, and refused while any payment still stands: the money has to come out first, one reversal
   * at a time, each with its own reason. The bill is not deleted — it keeps its number and its ledger rows,
   * and gains a reason, a person and a time. If the day it belongs to was already closed, the void is
   * stamped after that close and the signed sheet is left alone.
   */
  async function voidInvoice(invoiceId, { reason } = {}) {
    if (mode !== 'live') {
      const invoice = (getState().invoices ?? []).find((i) => i.id === invoiceId);
      if (!invoice) throw new Error('That invoice is no longer open. Reload the billing list.');
      if (Number(invoice.paid_paise || 0) > 0) {
        throw new Error('This bill still has money against it. Reverse the payment first, then void the bill.');
      }
      const patch = { status: 'void', paid_paise: 0, void_reason: String(reason ?? '').trim().slice(0, 500), voided_at: new Date().toISOString() };
      await update('invoices', invoiceId, patch);
      return { invoice: { ...invoice, ...patch }, rejection: null };
    }
    if (!supabase) throw new Error('This build has no Supabase project configured, so a bill cannot be voided.');
    if (!clinicId()) throw new Error('Open a clinic before voiding a bill.');
    if (!isOnline()) {
      throw new Error('Voids are confirmed by the server, so nothing was voided while you are offline. Nothing was queued.');
    }
    if (readOnly()) {
      throw new Error('No bill was voided: this clinic’s licence is read-only. Renew the subscription first.');
    }

    const { data, error } = await supabase.rpc('void_invoice', {
      p_request_id: newClientId(),
      p_void: voidPayload({ clinicId: clinicId(), invoiceId, reason }),
    });
    if (error) throw new Error(describeVoidError(error));

    const { row, afterClose } = readVoidResponse(data);
    persistLocal((prev) => ({
      ...prev,
      invoices: [row, ...(prev.invoices ?? []).filter((i) => i.id !== row.id)],
    }));
    return { invoice: row, afterClose };
  }

  /**
   * Write a bill by hand (schema 36).
   *
   * The screen sends the lines; the database prices them, decides the number and allocates it — and, when
   * the desk has not issued it yet, saves it as a draft that counts nowhere and takes no money. The same
   * call edits a draft; an issued bill is refused until slice 2 exists.
   */
  async function saveInvoice({
    invoiceId = null, patientId, doctorId = null, appointmentId = null,
    issuedOn, lines = [], discountPaise = 0, notes = '', issue = false,
  } = {}) {
    if (mode !== 'live') {
      // The demo workspace keeps its own arithmetic: there is no server to ask.
      const body = {
        patient_id: patientId ?? null,
        doctor_id: doctorId || null,
        appointment_id: appointmentId ?? null,
        issued_on: issuedOn,
        lines,
        discount_paise: discountPaise,
        notes,
      };
      if (invoiceId) {
        await update('invoices', invoiceId, body);
        return { invoice: { ...(getState().invoices ?? []).find((i) => i.id === invoiceId), ...body }, draft: false };
      }
      const created = await create('invoices', { ...body, status: issue ? 'unpaid' : 'draft' });
      return { invoice: created, draft: !issue };
    }
    if (!supabase) throw new Error('This build has no Supabase project configured, so no bill can be written.');
    if (!clinicId()) throw new Error('Open a clinic before writing a bill.');
    if (!isOnline()) {
      throw new Error('Bills are confirmed by the server, so none was written while you are offline. Nothing was queued.');
    }
    if (readOnly()) {
      throw new Error('No bill was written: this clinic’s licence is read-only. Renew the subscription first.');
    }

    const { data, error } = await supabase.rpc('save_invoice', {
      p_request_id: newClientId(),
      p_invoice: invoicePayload({
        clinicId: clinicId(), invoiceId, patientId, doctorId, appointmentId, issuedOn, lines, discountPaise, notes, issue,
      }),
    });
    if (error) throw new Error(describeInvoiceWriteError(error));

    const { row, draft } = readInvoiceResponse(data);
    persistLocal((prev) => ({
      ...prev,
      invoices: [row, ...(prev.invoices ?? []).filter((i) => i.id !== row.id)],
    }));
    return { invoice: row, draft };
  }

  /**
   * Issue a draft (schema 36): the moment a bill gets its number and starts being a bill.
   *
   * Nothing else about it changes — the lines, the total and the day stay as the desk left them; only the
   * number, the status and its place in the day's takings arrive.
   */
  async function issueInvoice(invoiceId) {
    if (mode !== 'live') {
      const invoice = (getState().invoices ?? []).find((i) => i.id === invoiceId);
      if (!invoice) throw new Error('That bill is no longer open. Reload the billing list.');
      // The demo workspace has no counter row: a draft there keeps whatever number it was given, or takes a
      // plain sequence marker so the screen never shows a bill with no number at all.
      const number = invoice.number && !String(invoice.number).startsWith('DRAFT/')
        ? invoice.number
        : `INV/${String(invoice.issued_on ?? '').slice(0, 4)}/${String(invoice.id).slice(0, 4).toUpperCase()}`;
      await update('invoices', invoiceId, { number, status: 'unpaid' });
      return { invoice: { ...invoice, number, status: 'unpaid' } };
    }
    if (!supabase) throw new Error('This build has no Supabase project configured, so a bill cannot be issued.');
    if (!clinicId()) throw new Error('Open a clinic before issuing a bill.');
    if (!isOnline()) {
      throw new Error('Issuing a bill is confirmed by the server, so nothing was issued while you are offline. Nothing was queued.');
    }
    if (readOnly()) {
      throw new Error('No bill was issued: this clinic’s licence is read-only.');
    }

    const { data, error } = await supabase.rpc('issue_invoice', {
      p_request_id: newClientId(),
      p_invoice: issuePayload({ clinicId: clinicId(), invoiceId }),
    });
    if (error) throw new Error(describeInvoiceWriteError(error));

    const { row } = readInvoiceResponse(data);
    persistLocal((prev) => ({
      ...prev,
      invoices: [row, ...(prev.invoices ?? []).filter((i) => i.id !== row.id)],
    }));
    return { invoice: row };
  }

  /**
   * Save clinic settings (schema 38).
   *
   * The live path is the RPC and nothing else: no queue entry, no optimistic row, no direct table update —
   * `insert/update/delete on public.clinics` is revoked from every seat, so this is the only door. The
   * version the screen read is sent with the change, so two owners editing at once is a refusal that says
   * *reload*, not a silent overwrite.
   *
   * Demo keeps its own path: the demo workspace is fictional and has no server to ask, and Settings calls
   * `updateNow()` there because its hours-vs-appointments check lives in the provider.
   */
  async function saveClinicSettings({ section, patch, expectedUpdatedAt = null } = {}) {
    if (mode !== 'live') {
      throw new Error('Settings are saved by the server in a live workspace; the demo workspace uses its own path.');
    }
    if (!supabase) throw new Error('This build has no Supabase project configured, so no settings can be saved.');
    if (!clinicId()) throw new Error('Open a clinic before saving settings.');
    if (!isOnline()) {
      throw new Error('Settings are confirmed by the server, so nothing was saved while you are offline. Nothing was queued.');
    }

    const { data, error } = await supabase.rpc('save_clinic_settings', {
      p_request_id: newClientId(),
      p_settings: clinicSettingsPayload({ clinicId: clinicId(), section, patch, expectedUpdatedAt }),
    });
    if (error) throw new Error(describeSettingsWriteError(error));

    const { clinic } = readSettingsResponse(data);
    persistLocal((prev) => ({ ...prev, clinic: { ...(prev.clinic ?? {}), ...clinic } }));
    return { clinic };
  }

  /**
   * Save one roster row (schema 39).
   *
   * The live path is the RPC and nothing else: `insert/update/delete on public.staff` is revoked from every
   * seat, so this is the only door, and the seat limit, the ownership rule and the hours-inside-the-clinic
   * rule are answered by the database rather than by whichever build is open.
   *
   * Demo keeps the provider's own path — the demo roster is fictional and has no server to ask.
   */
  async function saveStaff({ staffId = null, fields = {}, expectedUpdatedAt = null } = {}) {
    if (mode !== 'live') {
      throw new Error('The roster is saved by the server in a live workspace; the demo workspace uses its own path.');
    }
    if (!supabase) throw new Error('This build has no Supabase project configured, so no staff change can be saved.');
    if (!clinicId()) throw new Error('Open a clinic before changing the roster.');
    if (!isOnline()) {
      throw new Error('Staff changes are confirmed by the server, so nothing was saved while you are offline. Nothing was queued.');
    }

    const { data, error } = await supabase.rpc('save_staff', {
      p_request_id: newClientId(),
      p_staff: staffPayload({ clinicId: clinicId(), staffId, fields, expectedUpdatedAt }),
    });
    if (error) throw new Error(describeStaffWriteError(error));

    const { staff, branchIds } = readStaffResponse(data);
    persistLocal((prev) => ({
      ...prev,
      staff: [staff, ...(prev.staff ?? []).filter((row) => row.id !== staff.id)],
      // The assignments are the function's answer, not a guess: an old assignment it retired must go quiet.
      staffBranches: branchIds.length
        ? [
          ...(prev.staffBranches ?? []).filter((row) => row.staff_id !== staff.id),
          ...branchIds.map((branchId) => ({ staff_id: staff.id, branch_id: branchId, active: true })),
        ]
        : (prev.staffBranches ?? []),
    }));
    return { staff, branchIds };
  }

  /**
   * Send an invitation (schema 40) — the last refusal of the rollout.
   *
   * A pending invitation holds a plan seat, so the seat limit is decided here rather than at the door. The
   * token and the expiry come back from the database; the screen only ever copies what it was given, which is
   * why an invitation link cannot be invented by a build.
   */
  async function inviteStaff(fields = {}) {
    if (mode !== 'live') {
      throw new Error('An invitation is sent by the server; the demo workspace adds a local seat instead.');
    }
    if (!supabase) throw new Error('This build has no Supabase project configured, so no invitation can be sent.');
    if (!clinicId()) throw new Error('Open a clinic before inviting staff.');
    if (!isOnline()) {
      throw new Error('Invitations are sent by the server, so nothing was sent while you are offline. Nothing was queued.');
    }
    if (readOnly()) {
      throw new Error('No invitation was sent: this clinic’s licence is read-only. Renew the subscription first.');
    }

    const { data, error } = await supabase.rpc('invite_staff', {
      p_request_id: newClientId(),
      p_invite: invitePayload({ clinicId: clinicId(), fields }),
    });
    if (error) throw new Error(describeInviteWriteError(error));

    const { invite, branchId } = readInviteResponse(data);
    persistLocal((prev) => ({
      ...prev,
      invites: [invite, ...(prev.invites ?? []).filter((row) => row.id !== invite.id)],
    }));
    return { invite, branchId };
  }

  /**
   * Post the invitation to the address it names (schema 43).
   *
   * Not a database write: the mail is sent by the `send-invite` Edge Function, which holds the credential and
   * records the delivery in `invites.sent_at`. The screen keeps the row the server stamped, so "sent" is a fact
   * about a delivery rather than a claim about a button. A refusal throws the sentence to show at the control that
   * was pressed — copy-the-link stays, and it always works.
   */
  async function sendInviteEmail(invite) {
    const id = typeof invite === 'string' ? invite : invite?.id;
    if (mode !== 'live') {
      throw new Error('The demo workspace has no mail server, so nothing is emailed. Add the seat instead.');
    }
    if (!supabase) throw new Error('This build has no Supabase project configured, so no invitation can be sent.');
    if (!id) throw new Error('Choose the invitation to send.');
    if (!isOnline()) {
      throw new Error('An invitation is emailed by the server, so nothing was sent while you are offline. Nothing was queued.');
    }

    // `functions.invoke` resolves with an error rather than throwing, and the refusal's JSON body rides on
    // `error.context`; `readInviteSendResponse` reads both shapes and throws one sentence.
    const result = await supabase.functions.invoke('send-invite', { body: inviteMailBody(id) });
    const row = await readInviteSendResponse(result);
    persistLocal((prev) => ({
      ...prev,
      invites: [row, ...(prev.invites ?? []).filter((r) => r.id !== row.id)],
    }));
    return row;
  }

  /**
   * Withdraw an invitation (schema 40). The row is marked, not deleted — the token stops working and the
   * fact that it was sent stays where an audit can see it.
   */
  async function revokeInvite(inviteId) {
    if (mode !== 'live') {
      throw new Error('An invitation is withdrawn by the server; the demo workspace has no invitation to withdraw.');
    }
    if (!supabase) throw new Error('This build has no Supabase project configured, so no invitation can be withdrawn.');
    if (!inviteId) throw new Error('Choose the invitation to withdraw.');
    if (!clinicId()) throw new Error('Open a clinic before withdrawing an invitation.');
    if (!isOnline()) {
      throw new Error('Invitations are withdrawn by the server, so nothing changed while you are offline. Nothing was queued.');
    }

    const { data, error } = await supabase.rpc('revoke_invite', {
      p_request_id: newClientId(),
      p_clinic: clinicId(),
      p_invite: inviteId,
    });
    if (error) throw new Error(describeWithdrawError(error));

    const invite = readWithdrawResponse(data);
    persistLocal((prev) => ({
      ...prev,
      invites: (prev.invites ?? []).map((row) => (row.id === invite.id ? { ...row, ...invite } : row)),
    }));
    return invite;
  }

  return {
    savePatient, issueToken, bookAppointment, saveConsultation, setFollowUpDone, setAppointmentStatus,
    recordPayment, reversePayment, raiseVisitInvoice, closeDay, voidInvoice, saveInvoice, issueInvoice,
    saveClinicSettings, saveStaff, inviteStaff, revokeInvite, sendInviteEmail,
  };
}
