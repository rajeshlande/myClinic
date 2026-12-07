import { useLocation, useNavigate, useParams } from 'react-router';
import { ArrowLeft, CalendarClock } from 'lucide-react';
import { useStore } from '../lib/store.jsx';
import { workspaceReturnTo } from '../lib/workspace-navigation.js';
import { Card, EmptyState } from '../components/ui.jsx';
import { useKit } from '../components/uikit/KitContext.jsx';
import AppointmentForm from '../components/AppointmentForm.jsx';
import { today } from '../lib/dates.mjs';

export default function AppointmentWorkspace() {
  const { Button } = useKit();
  const { id } = useParams();
  const location = useLocation();
  return <AppointmentWorkspaceContent key={`${id ?? 'new'}:${location.key}`} id={id} />;
}
function AppointmentWorkspaceContent({ id }) {
  const store = useStore();
  const location = useLocation();
  const navigate = useNavigate();
  const appointment = id ? store.appointments.find((a) => a.id === id) : null;
  const defaults = location.state?.defaults ?? {};
  const returnTo = workspaceReturnTo(location.state?.returnTo, '/app/appointments');
  const back = () => navigate(returnTo, { replace: true });
  const invalid = (id && (!appointment || !appointment.patient_id || !store.patients.some((p) => p.id === appointment.patient_id))) || (defaults.patient_id && !store.patients.some((p) => p.id === defaults.patient_id)) || (defaults.doctor_id && !store.doctors.some((d) => d.id === defaults.doctor_id));
  if (invalid || (appointment && (appointment.status !== 'booked' || appointment.scheduled_on < today()))) return <div className="page"><Card><div className="card-body"><EmptyState icon={CalendarClock} title="Appointment could not be opened" description="The appointment, patient or doctor is unavailable, or this appointment can no longer be rescheduled." action={<Button icon={ArrowLeft} onClick={back}>Go back</Button>} /></div></Card></div>;
  // A registration continuation carries edited fields in state, never the URL.
  const editing = appointment && location.state?.resume ? { ...appointment, ...defaults, id: appointment.id } : appointment;
  return <AppointmentForm appointment={editing} defaults={defaults} baseline={location.state?.baseline} onClose={back}
    onRegister={(draft, baseline) => navigate('/app/patients/new', { state: { returnTo: '/app/appointments', continuation: { flow: 'appointment-workspace', appointmentId: id ?? null, defaults: draft, baseline, returnTo } } })}
    onCreated={(saved) => {
      if (returnTo.split('?')[0] === '/app/appointments' && saved?.scheduled_on) navigate(`/app/appointments?date=${encodeURIComponent(saved.scheduled_on)}`, { replace: true });
      else back();
    }} />;
}
