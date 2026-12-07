import { useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router';
import { ArrowLeft, CheckCircle2, Stethoscope } from 'lucide-react';
import { useStore } from '../lib/store.jsx';
import { consultationReturnTo, resolveConsultationContext } from '../lib/consultation-navigation.js';
import { Card, EmptyState } from '../components/ui.jsx';
import { useKit } from '../components/uikit/KitContext.jsx';
import ConsultationForm from '../components/ConsultationForm.jsx';
import VisitNextSteps from '../components/VisitNextSteps.jsx';

export default function ConsultationWorkspace() {
  const [params] = useSearchParams();
  // A different route context must never reuse a draft or saved state for the
  // previous patient if navigation within this route is approved.
  return <ConsultationWorkspaceContent key={params.toString()} />;
}

function ConsultationWorkspaceContent() {
  const { Button } = useKit();
  const store = useStore();
  const navigate = useNavigate();
  const location = useLocation();
  const [params] = useSearchParams();
  const [saved, setSaved] = useState(null);
  const [nextOpen, setNextOpen] = useState(false);
  const returnTo = consultationReturnTo(location.state?.returnTo);
  const back = () => navigate(returnTo, { replace: true });
  const appointmentId = params.get('appointment');
  const patientId = params.get('patient');
  // Fail closed on stale or mismatched links; never substitute a different patient.
  const { appointment, patient, badLink } = resolveConsultationContext({
    appointments: store.appointments, patients: store.patients, appointmentId, patientId,
  });
  if (badLink) {
    return <div className="page"><Card><div className="card-body"><EmptyState icon={Stethoscope} title="Consultation could not be opened" description="The patient or appointment is unavailable or does not match. Return to the chart or queue and try again." action={<Button variant="primary" icon={ArrowLeft} onClick={back}>Go back</Button>} /></div></Card></div>;
  }

  if (saved) {
    return (
      <div className="page narrow stack" style={{ gap: 14 }}>
        <Card><div className="card-body stack" style={{ gap: 10 }}>
          <CheckCircle2 size={24} aria-hidden="true" />
          <h1>Consultation saved</h1>
          <p className="small muted">Continue to the prescription, billing or follow-up actions, or return to your previous screen.</p>
          <div className="row wrap" style={{ gap: 8 }}>
            <Button variant="subtle" onClick={() => setNextOpen(true)}>Show next steps</Button>
            <Button variant="primary" onClick={back}>Return</Button>
          </div>
        </div></Card>
        <VisitNextSteps open={nextOpen} onClose={() => setNextOpen(false)} visit={saved.visit} invoice={saved.invoice} tokenNo={appointment?.token_no ?? null} />
      </div>
    );
  }

  return <ConsultationForm appointment={appointment} patient={patient} onClose={back} onSaved={(visit, invoice) => { setSaved({ visit, invoice: invoice ?? null }); setNextOpen(true); }} />;
}
