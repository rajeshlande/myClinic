import { useLocation, useNavigate, useParams } from 'react-router';
import { ArrowLeft, History, FileText } from 'lucide-react';
import { useStore } from '../lib/store.jsx';
import { workspaceReturnTo } from '../lib/workspace-navigation.js';
import { Card, EmptyState, Badge } from '../components/ui.jsx';
import { useKit } from '../components/uikit/KitContext.jsx';
import { formatDate, patientVisits } from '../lib/logic.mjs';

export default function PatientHistory() {
  const { Button } = useKit();
  const { id } = useParams();
  const store = useStore();
  const navigate = useNavigate();
  const location = useLocation();
  const patient = store.patients.find((p) => p.id === id);
  const back = () => navigate(workspaceReturnTo(location.state?.returnTo, '/app/consultations'), { replace: true });
  if (!patient) return <div className="page"><Card><div className="card-body"><EmptyState icon={History} title="Patient history could not be opened" description="The patient is unavailable." action={<Button onClick={back}>Go back</Button>} /></div></Card></div>;
  const visits = patientVisits(store.consultations, patient.id);
  return <div className="page consultation-workspace">
    <header className="consultation-workspace-head"><Button variant="ghost" icon={ArrowLeft} onClick={back}>Back</Button><div><h1>Patient history</h1><p className="small muted">{patient.full_name} · {patient.code}</p></div></header>
    <Card><div className="card-body stack">
      <div className="row wrap"><strong>{visits.length} previous visit{visits.length === 1 ? '' : 's'}</strong><span className="spacer" /><Button variant="subtle" onClick={() => navigate(`/app/patients/${encodeURIComponent(id)}`)}>Open patient chart</Button></div>
      {visits.length ? visits.map((v) => <div key={v.id} className="card pad stack" style={{ gap: 7 }}>
        <div className="row wrap" style={{ gap: 8 }}><strong>{formatDate(v.visited_on)}</strong><Badge>{store.doctors.find((d) => d.id === v.doctor_id)?.full_name ?? 'Doctor'}</Badge><span className="spacer" /><Button size="sm" variant="ghost" icon={FileText} onClick={() => navigate(`/prescription/${encodeURIComponent(v.id)}`)}>Prescription</Button></div>
        <div className="small"><strong>Complaint:</strong> {v.complaint || '—'}</div>
        <div className="small muted">Diagnosis: {(v.diagnoses ?? []).join(', ') || 'not recorded'} · {(v.prescription ?? []).length} medicines</div>
        {v.follow_up_on ? <div className="tiny muted">Follow-up: {formatDate(v.follow_up_on)}{v.follow_up_done ? ' · done' : ''}</div> : null}
      </div>) : <EmptyState icon={History} title="No consultation history yet" description="Previous visits will appear here." />}
    </div></Card>
  </div>;
}
