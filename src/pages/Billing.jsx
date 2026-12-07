import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import {
  CreditCard, Download, IndianRupee, Plus, Wallet, HandCoins, FileText, Receipt, TrendingUp,
} from 'lucide-react';
import { useStore } from '../lib/store.jsx';
import { useToast, Avatar, Badge, Card, CardHead, EmptyState, Kpi, SearchInput, Tabs } from '../components/ui.jsx';
import { useKit } from '../components/uikit/KitContext.jsx';
import { RecordList } from '../components/lists/RecordList.jsx';
import { SORT_OPTIONS, sortRows } from '../lib/list-view.mjs';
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
  const [sort, setSort] = useState('recent');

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
      // Ordered below, so the filter and the sort stay separate decisions.
      .slice();
  }, [store.invoices, tab, method, query, month]); // eslint-disable-line react-hooks/exhaustive-deps

  // `recent` is issue order, `amount` the invoice total, `due` what is still owed.
  const sorted = useMemo(() => sortRows(rows, sort, {
    recent: (invoice) => `${invoice.issued_on}${invoice.created_at ?? ''}`,
    name: (invoice) => patientOf(invoice.patient_id)?.full_name ?? '',
    amount: (invoice) => Number(invoice.total_paise || 0),
    due: (invoice) => invoiceBalance(invoice),
  }), [rows, sort]); // eslint-disable-line react-hooks/exhaustive-deps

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

  // Columns follow the plan §4.1. The total column carries what is still owed beneath
  // it: an invoice row whose status says "Part paid" is useless to the desk without the
  // number it will collect.
/** The label the method column shows, or null when nothing has been paid yet. */
const methodLabel = (invoice) => {
  if (Number(invoice.paid_paise || 0) <= 0) return null;
  return PAYMENT_METHODS.find((entry) => entry.id === invoice.method)?.label ?? invoice.method;
};

  const columns = [
    {
      // Issued and Last method are the first columns to go at narrower widths; the title
      // keeps them as a sub-line rather than leaving a band of white space.
      key: 'number', header: 'Invoice', priority: 1, card: 'title', width: 140,
      render: (invoice, context) => {
        const folded = [
          context?.has('issued') ? null : formatDate(invoice.issued_on),
          context?.has('method') ? null : methodLabel(invoice),
        ].filter(Boolean).join(' · ');
        return (
          <>
            <span className="mono">{invoice.number}</span>
            {folded ? <span className="record-sub">{folded}</span> : null}
          </>
        );
      },
    },
    { key: 'patient', header: 'Patient', priority: 1, card: 'sub', render: (invoice) => patientOf(invoice.patient_id)?.full_name ?? 'Patient' },
    { key: 'issued', header: 'Issued', priority: 2, width: 120, render: (invoice) => formatDate(invoice.issued_on) },
    {
      key: 'method', header: 'Last method', priority: 3, width: 150,
      render: (invoice) => {
        if (Number(invoice.paid_paise || 0) <= 0) return null;
        return methodLabel(invoice);
      },
    },
    {
      key: 'total', header: 'Total', priority: 1, numeric: true, width: 'var(--col-num)', card: 'trailing',
      render: (invoice) => {
        const balance = invoiceBalance(invoice);
        return (
          <>
            <span className="mono">{formatMoney(invoice.total_paise)}</span>
            {balance > 0 && invoice.status !== 'void' ? <span className="record-sub">{formatMoney(balance)} due</span> : null}
          </>
        );
      },
    },
    {
      key: 'status', header: 'Status', priority: 1, width: 'var(--col-status)',
      render: (invoice) => {
        const status = invoiceStatus(invoice);
        return <Badge tone={status.tone}>{status.label}</Badge>;
      },
    },
  ];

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
          <RecordList
            label="Invoices"
            columns={columns}
            rows={sorted}
            rowKey={(invoice) => invoice.id}
            rowLabel={(invoice) => {
              const patient = patientOf(invoice.patient_id);
              const status = invoiceStatus(invoice);
              const balance = invoiceBalance(invoice);
              return `Invoice ${invoice.number}, ${patient?.full_name ?? 'patient'}, ${formatMoney(invoice.total_paise)}${balance > 0 && invoice.status !== 'void' ? `, ${formatMoney(balance)} due` : ''}, ${status.label}`;
            }}
            href={(invoice) => `/invoice/${invoice.id}`}
            sort={{ value: sort, onChange: setSort, options: SORT_OPTIONS }}
            toolbar={(
              <>
                <SearchInput value={query} onChange={setQuery} placeholder="Search invoice number or patient" />
                <Select value={method} onChange={(e) => setMethod(e.target.value)} aria-label="Last recorded payment method">
                  <option value="all">All last methods</option>
                  {PAYMENT_METHODS.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
                </Select>
              </>
            )}
            actions={(invoice) => [
              invoice.status !== 'void' && invoiceBalance(invoice) > 0
                ? <Button key="collect" size="sm" variant="subtle" icon={HandCoins} onClick={() => setPayFor(invoice)}>Collect</Button>
                : null,
              invoice.status !== 'void'
                ? <Button key="edit" size="sm" variant="ghost" onClick={() => editInvoice(invoice.id)}>Edit</Button>
                : null,
            ].filter(Boolean)}
            empty={<EmptyState icon={FileText} title="No invoices here" description="Raise an invoice from a consultation or directly from this screen."
              action={<Button size="sm" variant="primary" icon={Plus} onClick={() => newInvoice()}>New invoice</Button>} />}
          />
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
