import { useLocation, useNavigate } from 'react-router';

// IDs only, never patient names or clinical notes, are placed in the route.
export function consultationPath({ patientId, appointmentId } = {}) {
  const params = new URLSearchParams();
  if (appointmentId) params.set('appointment', appointmentId);
  if (patientId) params.set('patient', patientId);
  const query = params.toString();
  return `/app/consultations/new${query ? `?${query}` : ''}`;
}

export function consultationReturnTo(value) {
  // Never navigate to an external origin or back into a new consultation.
  if (typeof value !== 'string' || !/^\/app\/(?:dashboard|queue|appointments|consultations|patients(?:\/[^/?#]+)?)(?:\?[^#]*)?$/.test(value)) return '/app/consultations';
  return value;
}

export function resolveConsultationContext({ appointments = [], patients = [], appointmentId = null, patientId = null } = {}) {
  const appointment = appointmentId ? appointments.find((item) => item.id === appointmentId) ?? null : null;
  const resolvedPatientId = appointment?.patient_id ?? patientId;
  const patient = resolvedPatientId ? patients.find((item) => item.id === resolvedPatientId) ?? null : null;
  const badLink = Boolean((appointmentId && !appointment)
    || (patientId && !patients.some((item) => item.id === patientId))
    || (appointment && patientId && appointment.patient_id !== patientId)
    || (resolvedPatientId && !patient));
  return { appointment, patient, badLink };
}

export function useStartConsultation() {
  const navigate = useNavigate();
  const location = useLocation();
  return ({ appointment = null, patient = null } = {}) => {
    navigate(consultationPath({ appointmentId: appointment?.id, patientId: patient?.id }), {
      state: { returnTo: consultationReturnTo(location.pathname + location.search) },
    });
  };
}
