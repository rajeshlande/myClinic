import { addDays, today } from './dates.mjs';

/** Inclusive local calendar bounds for a consultations list, not a UTC timestamp. */
export function consultationDateRange(range, on = today()) {
  return { from: range === 'today' ? on : range === 'week' ? addDays(on, -6) : `${on.slice(0, 7)}-01`, to: on };
}

/** Active invoices known to be associated with a visit. Legacy standalone bills
 * have no association and cannot be identified safely from patient or date alone. */
export function linkedConsultationInvoices(visit, invoices = []) {
  return invoices.filter((invoice) => invoice.status !== 'void' && invoice.patient_id === visit.patient_id && (
    (visit.id && invoice.consultation_id === visit.id)
    || (visit.appointment_id && invoice.appointment_id === visit.appointment_id)
  ));
}

/** No automatic fee when the appointment type is unknown or needs itemized pricing. */
export function canAutoPriceConsultation(kind) {
  return ['New consultation', 'Follow-up', 'Teleconsultation'].includes(kind);
}
