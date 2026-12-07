import { useLocation, useNavigate, useParams } from 'react-router';
import { ArrowLeft, Users } from 'lucide-react';
import { useStore } from '../lib/store.jsx';
import { workspaceReturnTo } from '../lib/workspace-navigation.js';
import { Card, EmptyState } from '../components/ui.jsx';
import { useKit } from '../components/uikit/KitContext.jsx';
import PatientForm from '../components/PatientForm.jsx';

export default function PatientWorkspace() {
  const { id } = useParams();
  return <PatientWorkspaceContent key={id ?? 'new'} id={id} />;
}
function PatientWorkspaceContent({ id }) {
  const { Button } = useKit();
  const store = useStore();
  const navigate = useNavigate();
  const location = useLocation();
  const patient = id ? store.patients.find((p) => p.id === id) : null;
  const returnTo = workspaceReturnTo(location.state?.returnTo);
  const continuation = location.state?.continuation;
  const back = (saved = null) => {
    if (!id && continuation && ['token-workspace', 'appointment-workspace'].includes(continuation.flow)) {
      const isAppointment = continuation.flow === 'appointment-workspace';
      const path = isAppointment && continuation.appointmentId ? `/app/appointments/${encodeURIComponent(continuation.appointmentId)}/edit` : isAppointment ? '/app/appointments/new' : '/app/queue/issue';
      const defaults = { ...(continuation.defaults ?? {}), ...(saved?.id ? { patient_id: saved.id } : {}) };
      navigate(path, { replace: true, state: { defaults, baseline: continuation.baseline, resume: true, returnTo: workspaceReturnTo(continuation.returnTo, isAppointment ? '/app/appointments' : '/app/queue') } });
    } else if (!id && saved?.id) navigate(`/app/patients/${encodeURIComponent(saved.id)}`, { replace: true });
    else navigate(returnTo, { replace: true });
  };
  if (id && !patient) return <div className="page"><Card><div className="card-body"><EmptyState icon={Users} title="Patient could not be opened" description="The patient is unavailable." action={<Button icon={ArrowLeft} onClick={() => back()}>Go back</Button>} /></div></Card></div>;
  return <PatientForm patient={patient} onClose={() => back()} onCreated={back} />;
}
