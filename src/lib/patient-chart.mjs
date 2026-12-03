// A shared appointment ID is evidence of an appointment invoice, not proof
// that an individual consultation was billed. Ambiguities require review.
export function appointmentInvoiceForVisit(visit, visits = [], invoices = []) {
  if (!visit?.appointment_id || !visit.patient_id) return null;
  const relatedVisits = visits.filter((v) => v.patient_id === visit.patient_id && v.appointment_id === visit.appointment_id);
  const relatedInvoices = invoices.filter((i) => i.status !== 'void' && i.patient_id === visit.patient_id && i.appointment_id === visit.appointment_id);
  return relatedVisits.length === 1 && relatedInvoices.length === 1 ? relatedInvoices[0] : null;
}

export function upcomingPatientAppointments(appointments = [], on) {
  return appointments.filter((a) => a.scheduled_on >= on && ['booked', 'checked-in'].includes(a.status))
    .sort((a, b) => `${a.scheduled_on}${a.scheduled_at ?? ''}`.localeCompare(`${b.scheduled_on}${b.scheduled_at ?? ''}`));
}
