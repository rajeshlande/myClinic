import { useLocation, useNavigate } from 'react-router';

export function workspaceReturnTo(value, fallback = '/app/patients') {
  if (typeof value !== 'string' || !/^\/(?:app\/(?:dashboard|queue|appointments|follow-ups|consultations|patients(?:\/[^/?#]+)?|billing)|invoice\/[^/?#]+)(?:\?[^#]*)?$/.test(value)) return fallback;
  if (/\/patients\/(?:new|[^/?#]+\/edit)|\/billing\/(?:new|[^/?#]+\/edit)/.test(value)) return fallback;
  return value;
}

export function useWorkspaceNavigation() {
  const location = useLocation();
  const navigate = useNavigate();
  const origin = workspaceReturnTo(location.pathname + location.search);
  return {
    registerPatient: (continuation = null) => navigate('/app/patients/new', { state: { returnTo: origin, continuation } }),
    editPatient: (id) => navigate(`/app/patients/${encodeURIComponent(id)}/edit`, { state: { returnTo: origin } }),
    newInvoice: (patientId = null) => navigate(`/app/billing/new${patientId ? `?patient=${encodeURIComponent(patientId)}` : ''}`, { state: { returnTo: origin } }),
    editInvoice: (id) => navigate(`/app/billing/${encodeURIComponent(id)}/edit`, { state: { returnTo: origin } }),
    newAppointment: (defaults = {}, returnTo = origin) => navigate('/app/appointments/new', { state: { returnTo: workspaceReturnTo(returnTo, '/app/appointments'), defaults } }),
    editAppointment: (id) => navigate(`/app/appointments/${encodeURIComponent(id)}/edit`, { state: { returnTo: origin } }),
    newToken: (defaults = {}) => navigate('/app/queue/issue', { state: { returnTo: origin, defaults } }),
    patientHistory: (id) => navigate(`/app/patients/${encodeURIComponent(id)}/history`, { state: { returnTo: origin } }),
  };
}
