import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import { Activity, BarChart3, CalendarRange, CreditCard, Download, IndianRupee, Printer, Stethoscope, TrendingUp, Users, Wallet } from 'lucide-react';
import { useStore } from '../lib/store.jsx';
import { DocumentFooter, PrintIdentity, WorkspacePrintHeader } from '../components/DocumentChrome.jsx';
import { safeColor } from '../lib/token-slip.mjs';
import { can } from '../lib/permissions.js';
import { useToast, Badge, Card, CardHead, Kpi } from '../components/ui.jsx';
import { useKit } from '../components/uikit/KitContext.jsx';
import { RecordList } from '../components/lists/RecordList.jsx';
import { TrendChart, BarList, Donut, Columns } from '../components/Charts.jsx';
import { currentMonth, downloadFile, footfallSeries, formatMoney, inMonth, invoiceBalance, monthLabel, monthTotals, recentMonths, toCSV, today, topDiagnoses } from '../lib/logic.mjs';
import { leadSourceMix } from '../lib/public-booking.mjs';
import { olderRange, reportRange } from '../lib/history-window.mjs';
import { clinicRegistrations, reportAccess, reportCategories, reportOutcomes, reportPayments, reportUtilisation } from '../lib/report-safety.mjs';

export default function Reports() {
  const { Button, Select } = useKit();
  const store = useStore();
  const toast = useToast();
  const navigate = useNavigate();
  const [month, setMonth] = useState(currentMonth());
  // Phase 5 (1.91.0): the store holds the last ninety days. A report over an older month
  // asks the server for exactly the months it draws — the selected one and the five the
  // trend line spans — and says what it is doing while it waits. Reporting is a deliberate,
  // online act; it is not the sign-in path, and it does not grow the offline mirror.
  const [historyNote, setHistoryNote] = useState('');
  const [loadingHistory, setLoadingHistory] = useState(false);
  const range = useMemo(() => reportRange(month, 5), [month]);
  // The store names any table that arrived exactly at its row ceiling. A report over that
  // table is short, and saying so is the difference between a figure and a guess.
  const cappedNote = (store.historyWindow?.capped ?? []).length
    ? `This device's copy of ${(store.historyWindow.capped).join(', ')} is at its row ceiling — months older than the window are fetched on demand, and the figures here may be short.`
    : '';
  const [doctorId, setDoctorId] = useState('all');
  useEffect(() => {
    // Only what the device does not already hold: the current month costs no request, and an
    // older one fetches just the part before the window.
    const older = store.mode === 'live' ? olderRange(range, store.historyWindow?.since) : null;
    if (!older) { setLoadingHistory(false); setHistoryNote(''); return undefined; }
    let cancelled = false;
    setLoadingHistory(true);
    store.loadRange(older.from, older.to).then((result) => {
      if (cancelled) return;
      setLoadingHistory(false);
      setHistoryNote(result?.error ? `Older months could not be loaded from the server — ${result.error}` : '');
    });
    return () => { cancelled = true; };
  }, [range, store.mode, store.historyWindow?.since, store.loadRange]); // eslint-disable-line react-hooks/exhaustive-deps
  const role = store.role ?? 'owner';
  const canReadConsults = can(role, 'consultation:read');
  const canSeeMoney = can(role, 'clinic:reports:money');
  const canExport = can(role, 'clinic:export');
  // Doctor views are limited in this UI; actual data access still needs server enforcement.
  const selectedDoctor = role === 'doctor' ? (store.currentStaff?.id ?? '__unavailable__') : doctorId;
  const matchesDoctor = (row) => selectedDoctor === 'all' || row.doctor_id === selectedDoctor;
  const appointments = useMemo(() => store.appointments.filter(matchesDoctor), [store.appointments, selectedDoctor]); // eslint-disable-line react-hooks/exhaustive-deps
  const consultations = useMemo(() => canReadConsults ? store.consultations.filter(matchesDoctor) : [], [store.consultations, selectedDoctor, canReadConsults]); // eslint-disable-line react-hooks/exhaustive-deps
  const invoices = useMemo(() => canSeeMoney ? store.invoices.filter(matchesDoctor) : [], [store.invoices, selectedDoctor, canSeeMoney]); // eslint-disable-line react-hooks/exhaustive-deps
  const doctors = store.doctors.filter((d) => selectedDoctor === 'all' || d.id === selectedDoctor);
  const totals = useMemo(() => monthTotals({ invoices: [], consultations, patients: [], appointments, month, canSeeConsultations: canReadConsults }), [consultations, appointments, month, canReadConsults]);
  const foot = useMemo(() => footfallSeries({ consultations, appointments, month, count: 6, canSeeConsultations: canReadConsults }), [consultations, appointments, month, canReadConsults]);
  const outcomes = reportOutcomes(appointments, month);
  const sources = leadSourceMix({ appointments, month });
  const diagnoses = topDiagnoses({ consultations, month, count: 6 });
  const registrations = clinicRegistrations(store.patients, month);
  const paymentReport = reportPayments(invoices, month);
  const access = reportAccess({ role, mode: store.mode, complete: paymentReport.complete, paymentCount: paymentReport.events.length });
  const financialReady = access.finance;
  const monthInvoices = inMonth(invoices.filter((i) => i.status !== 'void'), month, 'issued_on');
  const billed = monthInvoices.reduce((n, i) => n + Number(i.total_paise), 0);
  const currentDues = invoices.filter((i) => i.status !== 'void').reduce((n, i) => n + invoiceBalance(i), 0);
  const cats = reportCategories(invoices, month);
  const assigned = new Set((store.staffBranches ?? []).filter((a) => a.active !== false && (store.branchScope === 'all' || a.branch_id === store.branchScope)).map((a) => a.staff_id));
  const utilisation = reportUtilisation({ doctors: doctors.filter((d) => assigned.has(d.id)), appointments, date: today(), clinic: store.clinic });
  const scopedDoctorLabel = selectedDoctor === 'all' ? 'All doctors' : doctors[0]?.full_name ?? 'Doctor unavailable';

  function exportMonthly() {
    if (!access.exportAllowed) { toast.error('Report export is unavailable.'); return; }
    const rows = paymentReport.events.map((e) => ({
      status: 'DEMO — not server-confirmed', branch: store.branchScopeLabel ?? '', doctor: scopedDoctorLabel,
      month, date: e.paid_on, method: e.method, amount: e.amount_paise / 100,
    }));
    const csv = toCSV(rows, [
      { label: 'Status', key: 'status' }, { label: 'Branch scope', key: 'branch' }, { label: 'Doctor scope', key: 'doctor' },
      { label: 'Reporting month', key: 'month' }, { label: 'Payment date', key: 'date' },
      { label: 'Method', key: 'method' }, { label: 'Amount INR', key: 'amount' },
    ]);
    downloadFile(`myclinic-demo-receipts-${month}.csv`, csv);
    toast.success('Demo receipt events exported.');
  }

  // Two report tables. Neither pages: they are summaries of a chosen month, and a
  // "1–8 of 8" footer under a summary table is noise. Numeric columns stay numeric.
  const doctorRows = canReadConsults ? doctors.map((d) => {
    const stats = reportOutcomes(appointments.filter((a) => a.doctor_id === d.id), month);
    return {
      id: d.id,
      name: d.full_name,
      appointments: stats.total,
      visits: inMonth(consultations.filter((c) => c.doctor_id === d.id), month).length,
      noShow: stats.noShow,
      billed: monthInvoices.filter((i) => i.doctor_id === d.id).reduce((n, i) => n + Number(i.total_paise), 0),
    };
  }) : [];

  const doctorColumns = [
    { key: 'name', header: 'Doctor', priority: 1, card: 'title' },
    { key: 'appointments', header: 'Appointments', priority: 1, numeric: true, render: (row) => row.appointments },
    { key: 'visits', header: 'Consultations', priority: 1, numeric: true, render: (row) => row.visits },
    { key: 'noShow', header: 'No-shows', priority: 2, numeric: true, render: (row) => row.noShow },
    ...(financialReady ? [{ key: 'billed', header: 'Billed on current state', priority: 2, numeric: true, card: 'trailing', render: (row) => formatMoney(row.billed) }] : []),
  ];

  const paymentDayColumns = [
    { key: 'date', header: 'Date', priority: 1, card: 'title', render: (row) => row.date },
    { key: 'count', header: 'Payments', priority: 1, numeric: true, render: (row) => row.count },
    { key: 'invoices', header: 'Invoices', priority: 2, numeric: true, render: (row) => row.invoiceCount },
    { key: 'amount', header: 'Received', priority: 1, numeric: true, card: 'trailing', render: (row) => formatMoney(row.amount) },
  ];

  return <div className="page stack workspace-print-document" style={{ gap: 16, '--document-accent': safeColor(store.clinic?.brand_color) }}>
    <table className="workspace-print-flow" role="presentation"><PrintIdentity clinic={store.clinic} title="Clinic report" detail={`${monthLabel(month)} · ${store.branchScopeLabel ?? 'Main branch'} · ${scopedDoctorLabel}`} demo={store.mode === 'demo'} /><tbody><tr><td>
    <WorkspacePrintHeader clinic={store.clinic} title="Clinic report" detail={`${monthLabel(month)} · ${store.branchScopeLabel ?? 'Main branch'} · ${scopedDoctorLabel}`} demo={store.mode === 'demo'} />
    <div className="row wrap page-titlebar no-print" style={{ gap: 10 }}>
      <div className="stack" style={{ gap: 1, flex: 1, minWidth: 180 }}><span className="eyebrow">Reporting period</span><strong>{monthLabel(month)}</strong><span className="tiny faint">{store.branchScopeLabel ?? 'Main branch'} · {scopedDoctorLabel}</span></div>
      <Select value={month} onChange={(e) => setMonth(e.target.value)} style={{ maxWidth: 170 }} aria-label="Month">{[...recentMonths(currentMonth(), 12)].reverse().map((m) => <option key={m} value={m}>{monthLabel(m)}</option>)}</Select>
      {role !== 'doctor' ? <Select value={doctorId} onChange={(e) => setDoctorId(e.target.value)} style={{ maxWidth: 180 }} aria-label="Doctor"><option value="all">All doctors</option>{store.doctors.map((d) => <option key={d.id} value={d.id}>{d.full_name}</option>)}</Select> : null}
      {canExport ? <Button variant="subtle" icon={Download} onClick={exportMonthly} disabled={!access.exportAllowed}>Export demo receipts</Button> : null}
      <Button variant="primary" icon={Printer} onClick={() => window.print()}>Print</Button>
    </div>
    {historyNote || loadingHistory || cappedNote ? <p className="small muted" role="status">{loadingHistory ? `Loading ${monthLabel(month)} and the months before it from the server…` : (historyNote || cappedNote)}</p> : null}
    {canSeeMoney ? <Card className="pad"><p className="small" role="status">{store.mode !== 'demo'
      ? 'Live financial figures and export are unavailable until server-confirmed accounting is available. No final financial numbers are shown.'
      : !paymentReport.complete ? 'Demo payment history is incomplete, inconsistent, or includes a paid void. Financial figures and export are unavailable pending review.'
        : 'Demo figures only — not server-confirmed. Receipts use recorded payment dates and methods. Billed and current dues use current invoice state; they are not historical as-of balances.'}</p></Card> : null}
    <div className="grid kpis kpi-compactable">
      {financialReady ? <><Kpi quiet label="Demo receipts in period" value={formatMoney(paymentReport.total)} icon={IndianRupee} meta={`${paymentReport.events.length} payment events`} accent /><Kpi quiet label="Billed on current invoice state" value={formatMoney(billed)} icon={CreditCard} meta={`${monthInvoices.length} invoices issued in period`} /></> : null}
      <Kpi quiet label={canReadConsults ? 'Consultations' : 'Completed appointments'} value={totals.visits} icon={Stethoscope} meta={role === 'doctor' ? 'Selected doctor' : `${registrations} clinic-wide new patients (not branch or doctor-specific)`} />
      {financialReady ? <Kpi quiet label="Current outstanding — all dates" value={formatMoney(currentDues)} icon={Wallet} meta="Not a historical as-of balance" /> : <Kpi quiet label="No-shows" value={outcomes.noShow} icon={CalendarRange} meta={`${outcomes.total} appointments`} />}
    </div>
    {financialReady ? <div className="split">
      <Card><CardHead title="Demo receipts and billed trend" sub="Receipts by payment date; billed by invoice issue date using current state" icon={TrendingUp} /><div className="card-body"><TrendChart series={paymentReport.series} height={220} /></div></Card>
      <Card><CardHead title="Recorded payment methods" sub={monthLabel(month)} icon={BarChart3} /><div className="card-body"><Donut items={paymentReport.methods.map((p) => ({ label: p.label, value: p.amount }))} centerValue={formatMoney(paymentReport.total)} centerLabel="demo receipts" size={150} /></div></Card>
    </div> : null}
    <div className="grid two" style={{ gap: 16 }}>
      {financialReady ? <Card><CardHead title="Billed by category" sub="Current invoice line totals, not receipts" icon={BarChart3} /><div className="card-body">{cats.complete ? <BarList items={cats.rows.map((c) => ({ label: c.category, value: c.amount }))} format={formatMoney} /> : <p role="status" className="small">Category totals unavailable: bill-level discounts, missing lines or mismatches require manual review. No allocation has been guessed.</p>}</div></Card> : null}
      <Card><CardHead title="Footfall" sub={canReadConsults ? 'Consultations per month' : 'Completed appointments per month'} icon={Users} /><div className="card-body"><Columns series={foot} height={150} /></div></Card>
    </div>
    {canReadConsults ? <Card><CardHead title="Doctor performance" sub={`${monthLabel(month)} · ${scopedDoctorLabel}`} icon={Stethoscope} /><div className="card-body"><RecordList label={`Doctor performance · ${monthLabel(month)}`} columns={doctorColumns} rows={doctorRows} rowKey={(row) => row.id} paging={false} density="compact" /></div></Card> : null}
    <div className="grid" style={{ gap: 16, gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))' }}>
      {canReadConsults ? <Card><CardHead title="Top diagnoses" sub={monthLabel(month)} icon={Activity} /><div className="card-body">{diagnoses.length ? <BarList items={diagnoses.map((d) => ({ label: d.diagnosis, value: d.visits }))} format={(v) => `${v} visits`} /> : <p className="small muted">No diagnoses recorded.</p>}</div></Card> : null}
      <Card><CardHead title="Appointment outcome" sub={monthLabel(month)} icon={CalendarRange} /><div className="card-body"><BarList items={[{ label: 'Completed', value: outcomes.completed }, { label: 'Booked / pending', value: outcomes.pending }, { label: 'Checked in / in consult', value: outcomes.inProgress }, { label: 'No-show', value: outcomes.noShow }, { label: 'Cancelled', value: outcomes.cancelled }, ...(outcomes.other ? [{ label: 'Other', value: outcomes.other }] : [])]} format={(v) => `${v}`} /><p className="tiny faint">{outcomes.completed} completed of {outcomes.total} total appointments, including pending and cancelled.</p></div></Card>
      <Card><CardHead title="Where the diary comes from" sub={monthLabel(month)} icon={Users} /><div className="card-body"><BarList items={sources.map((s) => ({ label: s.label, value: s.count }))} format={(v) => `${v}`} /></div></Card>
      <Card><CardHead title="Today’s estimated utilisation" sub="Assigned active doctors · configured sessions and closures" icon={TrendingUp} /><div className="card-body">{utilisation.ratio === null ? <p className="small muted">No configured capacity for the selected scope today.</p> : <><strong className="kpi-value mono">{Math.round(utilisation.ratio * 100)}%</strong><p className="tiny muted">{utilisation.occupied} of {utilisation.capacity} configured slots occupied today. Estimate; overlapping and off-grid appointments block slots.</p></>}<Button size="sm" variant="ghost" onClick={() => navigate('/app/appointments')}>Open calendar</Button></div></Card>
    </div>
    {financialReady ? <Card><CardHead title="Demo payments by date" sub={`${paymentReport.daily.length} payment days in ${monthLabel(month)}`} icon={Download} action={<Badge tone="success">{formatMoney(paymentReport.total)}</Badge>} /><div className="card-body"><RecordList label={`Demo payments by date · ${monthLabel(month)}`} columns={paymentDayColumns} rows={paymentReport.daily} rowKey={(row) => row.date} paging={false} density="compact" empty={<p className="small muted">No tracked payments in this period.</p>} /></div></Card> : null}
    <div className="workspace-print-footer"><DocumentFooter clinic={store.clinic} reference={`Report · ${monthLabel(month)} · ${store.branchScopeLabel ?? 'Main branch'} · ${scopedDoctorLabel}`} note="Report reflects the selected scope and displayed data." /></div>
    </td></tr></tbody></table>
  </div>;
}
