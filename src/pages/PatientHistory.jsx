import { useEffect, useState } from 'react';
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
  // Phase 5 (1.91.0): the store holds the last HISTORY_WINDOW_DAYS. A clinical record is
  // the one screen where the whole history is the point, so opening it asks the server for
  // this patient's every visit — and says so while it does, instead of quietly showing the
  // window as if it were the record.
  const [loadingRecord, setLoadingRecord] = useState(store.mode === 'live');
  const [recordNote, setRecordNote] = useState('');
  const cappedNote = (store.historyWindow?.capped ?? []).includes('consultations')
    ? 'This device\u2019s copy of the visits is at its row ceiling — the record below may be short.' : '';
  useEffect(() => {
    let cancelled = false;
    store.loadPatientHistory(id).then((result) => {
      if (cancelled) return;
      setLoadingRecord(false);
      setRecordNote(result?.error ? `The server could not return the full record — ${result.error}. Showing what this device holds.` : '');
    });
    return () => { cancelled = true; };
  }, [id, store.mode, store.loadPatientHistory]); // eslint-disable-line react-hooks/exhaustive-deps
  const back = () => navigate(workspaceReturnTo(location.state?.returnTo, '/app/consultations'), { replace: true });
  if (!patient) return <div className="page"><Card><div className="card-body"><EmptyState icon={History} title="Patient history could not be opened" description="The patient is unavailable." action={<Button onClick={back}>Go back</Button>} /></div></Card></div>;
  const visits = patientVisits(store.consultations, patient.id);
  return <div className="page consultation-workspace">
    <header className="consultation-workspace-head"><Button variant="ghost" icon={ArrowLeft} onClick={back}>Back</Button><div><h1>Patient history</h1><p className="small muted">{patient.full_name} · {patient.code}</p></div></header>
    <Card><div className="card-body stack">
      <div className="row wrap"><strong>{visits.length} previous visit{visits.length === 1 ? '' : 's'}</strong>{loadingRecord ? <span className="small muted" role="status">Loading the full record from the server…</span> : null}<span className="spacer" /><Button variant="subtle" onClick={() => navigate(`/app/patients/${encodeURIComponent(id)}`)}>Open patient chart</Button></div>
      {recordNote || cappedNote ? <p className="small muted" role="status">{recordNote || cappedNote}</p> : null}
      {visits.length ? visits.map((v) => <div key={v.id} className="card pad stack" style={{ gap: 7 }}>
        <div className="row wrap" style={{ gap: 8 }}><strong>{formatDate(v.visited_on)}</strong><Badge>{store.doctors.find((d) => d.id === v.doctor_id)?.full_name ?? 'Doctor'}</Badge><span className="spacer" /><Button size="sm" variant="ghost" icon={FileText} onClick={() => navigate(`/prescription/${encodeURIComponent(v.id)}`)}>Prescription</Button></div>
        <div className="small"><strong>Complaint:</strong> {v.complaint || '—'}</div>
        <div className="small muted">Diagnosis: {(v.diagnoses ?? []).join(', ') || 'not recorded'} · {(v.prescription ?? []).length} medicines</div>
        {v.follow_up_on ? <div className="tiny muted">Follow-up: {formatDate(v.follow_up_on)}{v.follow_up_done ? ' · done' : ''}</div> : null}
      </div>) : <EmptyState icon={History} title="No consultation history yet" description="Previous visits will appear here." />}
    </div></Card>
  </div>;
}
