import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router';
import { ArrowLeft, Receipt } from 'lucide-react';
import { useStore } from '../lib/store.jsx';
import { workspaceReturnTo } from '../lib/workspace-navigation.js';
import { Button, Card, EmptyState } from '../components/ui.jsx';
import InvoiceForm from '../components/InvoiceForm.jsx';

export default function InvoiceWorkspace() {
  const { id } = useParams();
  const [params] = useSearchParams();
  return <InvoiceWorkspaceContent key={`${id ?? 'new'}:${params.toString()}`} id={id} patientId={params.get('patient')} />;
}
function InvoiceWorkspaceContent({ id, patientId }) {
  const store = useStore();
  const navigate = useNavigate();
  const location = useLocation();
  const invoice = id ? store.invoices.find((i) => i.id === id) : null;
  const patient = store.patients.find((p) => p.id === (invoice?.patient_id ?? patientId)) ?? null;
  const returnTo = workspaceReturnTo(location.state?.returnTo, '/app/billing');
  const back = () => navigate(returnTo, { replace: true });
  if ((id && (!invoice || invoice.status === 'void' || !patient)) || (patientId && !patient)) return <div className="page"><Card><div className="card-body"><EmptyState icon={Receipt} title="Invoice could not be opened" description="The invoice or patient is unavailable, or the invoice has been voided." action={<Button icon={ArrowLeft} onClick={back}>Go back</Button>} /></div></Card></div>;
  return <InvoiceForm invoice={invoice} patient={patient} onClose={back} onCreated={(saved) => navigate(id ? returnTo : `/invoice/${encodeURIComponent(saved.id)}`, { replace: true })} />;
}
