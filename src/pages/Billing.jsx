import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import {
  CreditCard, Download, IndianRupee, Plus, Wallet, Search, ChevronRight, HandCoins, FileText, Receipt, TrendingUp,
} from 'lucide-react';
import { useStore } from '../lib/store.jsx';
import { useToast, Avatar, Badge, Card, CardHead, EmptyState, Kpi, SearchInput, Tabs } from '../components/ui.jsx';
import { useKit } from '../components/uikit/KitContext.jsx';
import CollectPayment from '../components/CollectPayment.jsx';
import { useWorkspaceNavigation } from '../lib/workspace-navigation.js';
import { paymentCoverage, trackedCollections } from '../lib/billing-safety.mjs';
import {
  PAYMENT_METHODS, currentMonth, downloadFile, formatDate, formatMoney, invoiceBalance, invoiceStatus,
  monthLabel, sumBy, toCSV, today,
} from '../lib/logic.mjs';

export default function Billing() {
  const { Button, Select } = useKit();
  const store = useStore();
  const toast = useToast();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [tab, setTab] = useState('all');
  const [query, setQuery] = useState('');
  const [method, setMethod] = useState('all');
  const { newInvoice, editInvoice } = useWorkspaceNavigation();
  const [payFor, setPayFor] = useState(null);
  // Long lists are paged: 80 invoice rows is a 10,000px column on a phone.
  const pageSize = () => (typeof window !== 'undefined' && window.matchMedia('(max-width: 700px)').matches ? 12 : 80);
  const [shown, setShown] = useState(pageSize);

  useEffect(() => {
    if (params.get('new') === '1') {
      const patient = params.get('patient');
      navigate(`/app/billing/new${patient ? `?patient=${encodeURIComponent(patient)}` : ''}`, { replace: true, state: { returnTo: '/app/billing' } });
    }
  }, [params, navigate]);

  const patientOf = (id) => store.patients.find((p) => p.id === id);
  const doctorOf = (id) => store.doctors.find((d) => d.id === id);
  const month = currentMonth();

  const monthInvoices = useMemo(() => store.invoices.filter((i) => i.status !== 'void' && i.issued_on.startsWith(month)), [store.invoices, month]);
  const billed = sumBy(monthInvoices, (i) => i.total_paise);
  const monthReceipts = trackedCollections(store.invoices, `${month}-01`, today());
  const outstanding = useMemo(() => store.invoices.filter((i) => i.status !== 'void').reduce((s, i) => s + invoiceBalance(i), 0), [store.invoices]);
  const todayReceipts = trackedCollections(store.invoices, today(), today());

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return store.invoices
      .filter((i) => {
        if (tab === 'unpaid') return invoiceBalance(i) > 0 && i.status !== 'void';
        if (tab === 'paid') return i.status === 'paid';
        if (tab === 'today') return i.issued_on === today();
        if (tab === 'month') return i.issued_on.startsWith(month);
        return true;
      })
      .filter((i) => method === 'all' || i.method === method)
      .filter((i) => {
        if (!q) return true;
        const patient = patientOf(i.patient_id);
        return [i.number, patient?.full_name, patient?.phone, patient?.code].join(' ').toLowerCase().includes(q);
      })
      .sort((a, b) => `${b.issued_on}${b.created_at ?? ''}`.localeCompare(`${a.issued_on}${a.created_at ?? ''}`));
  }, [store.invoices, tab, method, query, month]); // eslint-disable-line react-hooks/exhaustive-deps

  const exportCsv = () => {
    const csv = toCSV(rows, [
      { label: 'Invoice', key: 'number' },
      { label: 'Date', key: 'issued_on' },
      { label: 'Patient', value: (i) => patientOf(i.patient_id)?.full_name ?? '' },
      { label: 'Patient ID', value: (i) => patientOf(i.patient_id)?.code ?? '' },
      { label: 'Doctor', value: (i) => doctorOf(i.doctor_id)?.full_name ?? '' },
      { label: 'Charges', value: (i) => (i.lines ?? []).map((l) => `${l.name} x${l.qty}`).join('; ') },
      { label: 'Total', value: (i) => (Number(i.total_paise) / 100).toFixed(2) },
      { label: 'Paid', value: (i) => (Number(i.paid_paise) / 100).toFixed(2) },
      { label: 'Balance', value: (i) => (invoiceBalance(i) / 100).toFixed(2) },
      { label: 'Last recorded method', key: 'method' },
      { label: 'Payment history', value: (i) => { const c = paymentCoverage(i); return c.consistent ? c.events.map((e) => `${e.paid_on} ${e.method} ${(e.amount_paise / 100).toFixed(2)}${e.reference ? ` ref ${e.reference}` : ''}`).join('; ') : 'INCONSISTENT'; } },
      { label: 'History completeness', value: (i) => paymentCoverage(i).complete ? 'complete' : 'incomplete — reconcile' },
      { label: 'Status', key: 'status' },
    ]);
    downloadFile(`myclinic-invoices-${today()}.csv`, csv);
    toast.success(`${rows.length} invoices exported.`);
  };

  return (
    <div className="page stack" style={{ gap: 16 }}>
      <div className="page-head">
        <div style={{ flex: 1, minWidth: 200 }}>
          <h2>Billing &amp; collections</h2>
          <div className="sub">{monthLabel(month)} · {store.branchScopeLabel ?? 'Main branch'} · {store.invoices.length} invoices in this view</div>
        </div>
        <Button variant="subtle" icon={Download} onClick={exportCsv}>Export</Button>
        <Button variant="primary" icon={Plus} onClick={() => newInvoice()}>New invoice</Button>
      </div>
      <div className="grid kpis kpi-compactable">
        <Kpi label={todayReceipts.complete ? 'Collected today' : 'Tracked receipts today'} value={formatMoney(todayReceipts.amount)} icon={IndianRupee} meta={`${monthLabel(month)} · ${formatMoney(monthReceipts.amount, { compact: true })} tracked${todayReceipts.complete ? '' : ' · incomplete history'}`} accent />
        <Kpi label="Billed this month" value={formatMoney(billed, { compact: billed >= 100000 })} icon={Receipt} meta={`${monthInvoices.length} invoices`} />
        <Kpi label="Outstanding" value={formatMoney(outstanding, { compact: outstanding >= 100000 })} icon={Wallet} meta={`${store.invoices.filter((i) => i.status !== 'void' && invoiceBalance(i) > 0).length} open`} />
        <Kpi label="Average ticket" value={formatMoney(monthInvoices.length ? Math.round(billed / monthInvoices.length) : 0)} icon={TrendingUp} meta="per invoice this month" />
      </div>

      {!todayReceipts.complete ? <p className="small muted" role="status">Payment history is incomplete for {todayReceipts.incompleteInvoices} invoice(s). Tracked receipts are partial, not total collections; reconcile older payments before relying on these figures.</p> : null}

      <div className="row wrap page-titlebar" style={{ gap: 10 }}>
        <div style={{ flex: 1, minWidth: 220 }}><SearchInput value={query} onChange={setQuery} placeholder="Search invoice number or patient" /></div>
        <Select value={method} onChange={(e) => setMethod(e.target.value)} style={{ maxWidth: 170 }} aria-label="Last recorded payment method">
          <option value="all">All last methods</option>
          {PAYMENT_METHODS.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
        </Select>
      </div>

      <Tabs
        ariaLabel="Invoice status"
        value={tab} onChange={setTab}
        tabs={[
          { value: 'all', label: 'All invoices', count: store.invoices.length },
          { value: 'unpaid', label: 'Unpaid', count: store.invoices.filter((i) => invoiceBalance(i) > 0 && i.status !== 'void').length },
          { value: 'paid', label: 'Paid' },
          { value: 'today', label: 'Today' },
          { value: 'month', label: 'This month' },
        ]}
      />

      <Card>
        <CardHead title={`${rows.length} invoice${rows.length === 1 ? '' : 's'}`} sub={`${formatMoney(sumBy(rows.filter((i) => i.status !== 'void'), (i) => i.total_paise))} billed · ${formatMoney(sumBy(rows.filter((i) => i.status !== 'void'), (i) => i.paid_paise))} paid against these invoices`} icon={CreditCard}
          action={<Badge tone="brand">{formatMoney(rows.filter((i) => i.status !== 'void').reduce((s, i) => s + invoiceBalance(i), 0), { compact: true })} due</Badge>} />
        <div className="card-body" style={{ paddingTop: 8 }}>
          {rows.length ? rows.slice(0, shown).map((inv) => {
            const patient = patientOf(inv.patient_id);
            const meta = invoiceStatus(inv);
            return (
              <div key={inv.id} className="list-item invoice-row" style={{ cursor: 'default' }}>
                <button className="invoice-main" onClick={() => navigate(`/invoice/${inv.id}`)}>
                  <Avatar name={patient?.full_name ?? 'Patient'} size="sm" />
                  <span className="li-main">
                    <span className="li-title mono">{inv.number}</span>
                    <span className="li-sub">{patient?.full_name ?? 'Patient'} · {formatDate(inv.issued_on)} · {Number(inv.paid_paise || 0) > 0 ? `Last method: ${PAYMENT_METHODS.find((m) => m.id === inv.method)?.label ?? inv.method}` : 'No payment recorded'}</span>
                  </span>
                </button>
                <span className="invoice-meta">
                  <span className="strong mono small">{formatMoney(inv.total_paise)}</span>
                  <Badge tone={meta.tone}>{meta.label}</Badge>
                  <button className="icon-btn plain sm invoice-open" aria-label="Open invoice" onClick={() => navigate(`/invoice/${inv.id}`)}><ChevronRight size={15} /></button>
                </span>
                <div className="invoice-actions no-print">
                  {inv.status !== 'void' ? <Button size="sm" variant="ghost" onClick={() => editInvoice(inv.id)}>Edit</Button> : null}
                  {inv.status !== 'void' && invoiceBalance(inv) > 0 ? <Button size="sm" variant="subtle" icon={HandCoins} onClick={() => setPayFor(inv)}>Collect</Button> : null}
                </div>
              </div>
            );
          }) : (
            <EmptyState icon={FileText} title="No invoices here" description="Raise an invoice from a consultation or directly from this screen."
              action={<Button size="sm" variant="primary" icon={Plus} onClick={() => newInvoice()}>New invoice</Button>} />
          )}
          {rows.length > shown ? (
            <div className="list-more">
              <Button variant="subtle" onClick={() => setShown((n) => n + pageSize())}>Show {Math.min(pageSize(), rows.length - shown)} more</Button>
              <span className="tiny faint">{rows.length - shown} left of {rows.length}</span>
            </div>
          ) : null}
        </div>
      </Card>

      <CollectPayment
        invoice={payFor}
        open={Boolean(payFor)}
        onClose={() => setPayFor(null)}
        onDone={() => setPayFor(null)}
      />
    </div>
  );
}
