import { useState } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { ArrowLeft, Ticket } from 'lucide-react';
import { useStore } from '../lib/store.jsx';
import { workspaceReturnTo } from '../lib/workspace-navigation.js';
import { Card, EmptyState } from '../components/ui.jsx';
import { useKit } from '../components/uikit/KitContext.jsx';
import TokenForm from '../components/TokenForm.jsx';

export default function TokenWorkspace() {
  const location = useLocation();
  return <TokenWorkspaceContent key={location.key} />;
}
function TokenWorkspaceContent() {
  const { Button } = useKit();
  const store = useStore();
  const location = useLocation();
  const navigate = useNavigate();
  const [defaults, setDefaults] = useState(location.state?.defaults ?? {});
  const [version, setVersion] = useState(0);
  const returnTo = workspaceReturnTo(location.state?.returnTo, '/app/queue');
  const back = () => navigate(returnTo, { replace: true });
  const invalid = (defaults.patient_id && !store.patients.some((p) => p.id === defaults.patient_id)) || (defaults.doctor_id && !store.doctors.some((d) => d.id === defaults.doctor_id));
  if (invalid) return <div className="page"><Card><div className="card-body"><EmptyState icon={Ticket} title="Token screen could not be opened" description="The patient or doctor is unavailable." action={<Button icon={ArrowLeft} onClick={back}>Go back</Button>} /></div></Card></div>;
  return <TokenForm key={version} defaults={defaults} baseline={version === 0 ? location.state?.baseline : undefined} onClose={back} onNext={(next) => { setDefaults(next); setVersion((v) => v + 1); }}
    onRegister={(draft, baseline) => navigate('/app/patients/new', { state: { returnTo: '/app/queue', continuation: { flow: 'token-workspace', defaults: draft, baseline, returnTo } } })} />;
}
