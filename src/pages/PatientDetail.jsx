import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import {
  ArrowLeft, CalendarPlus, CreditCard, FileText, Pencil, Phone, Mail, MapPin, ShieldAlert, Stethoscope, Trash2, Activity, Pill, Printer, ChevronRight, HeartPulse, Wallet, Clock, HandCoins, Receipt,
} from 'lucide-react';
import { useStore } from '../lib/store.jsx';
import { DocumentFooter, PrintIdentity, WorkspacePrintHeader } from '../components/DocumentChrome.jsx';
import { safeColor } from '../lib/token-slip.mjs';
import { can } from '../lib/permissions.js';
import { logChartOpen } from '../lib/audit.mjs';
import { useToast, Avatar, Badge, Card, CardHead, EmptyState, Modal, Tabs, Progress } from '../components/ui.jsx';
import { useKit } from '../components/uikit/KitContext.jsx';
import { useWorkspaceNavigation } from '../lib/workspace-navigation.js';
import { useStartConsultation } from '../lib/consultation-navigation.js';
import CollectPayment from '../components/CollectPayment.jsx';
import { RecordList } from '../components/lists/RecordList.jsx';
import { RowMenu } from '../components/lists/RowMenu.jsx';
import { appointmentInvoiceForVisit, upcomingPatientAppointments } from '../lib/patient-chart.mjs';
import {
  ageLabel, formatDate, formatMoney, formatTime, invoiceBalance, invoiceStatus,
  lastVisit, patientVisits, relativeDay, statusMeta, today,
} from '../lib/logic.mjs';

export default function PatientDetail() {
  const { Button } = useKit();
  const { id } = useParams();
  const store = useStore();
  const toast = useToast();
  const navigate = useNavigate();
  const [tab, setTab] = useState('overview');
  const { editPatient, newInvoice, newAppointment, patientHistory } = useWorkspaceNavigation();
  const startConsultation = useStartConsultation();
  const [payFor, setPayFor] = useState(null);
  const [deleteOpen, setDeleteOpen] = useState(false);

  // What this member may see of the chart. The clinical half and the money half
  // are separate roles in this product (schema 10 enforces the same split), so a
  // front-desk member gets registration, appointments and invoices — never a note.
  const role = store.role ?? 'owner';
  const canReadConsults = can(role, 'consultation:read');
  const canWriteConsults = can(role, 'consultation:write');
  const canReadInvoices = can(role, 'invoice:read');
  const canCreateInvoice = can(role, 'invoice:create');
  const canCollect = can(role, 'invoice:collect');

  const patient = store.patients.find((p) => p.id === id);

  // SEC-03: a chart open is itself an event. The server checks the seat and the clinic —
  // this call only names the patient — and the result never gates the page, because a
  // patient must be readable even when the log is not.
  const chartId = patient?.id;
  useEffect(() => { if (chartId) logChartOpen(chartId); }, [chartId]);

  const visits = useMemo(() => (patient ? patientVisits(store.consultations, patient.id) : []), [store.consultations, patient]);
  const appts = useMemo(() => store.appointments.filter((a) => a.patient_id === id).sort((a, b) => `${b.scheduled_on}${b.scheduled_at}`.localeCompare(`${a.scheduled_on}${a.scheduled_at}`)), [store.appointments, id]);
  const invoices = useMemo(() => store.invoices.filter((i) => i.patient_id === id).sort((a, b) => b.issued_on.localeCompare(a.issued_on)), [store.invoices, id]);
  const dues = invoices.filter((i) => i.status !== 'void').reduce((s, i) => s + invoiceBalance(i), 0);

  // The chart's own lists. Same anatomy as the register they came from: the appointment is
  // the row you open, the invoice shows its status in the badge column, and the medication
  // list leads with what was prescribed.
  const visitColumns = [
    {
      key: 'visit', header: 'Visit', priority: 1, card: 'title',
      render: (visit) => (
        <>
          <span>{formatDate(visit.visited_on, { weekday: true })}</span>
          <span className="record-sub">{[doctorOf(visit.doctor_id)?.full_name ?? 'Doctor', visit.complaint].filter(Boolean).join(' · ')}</span>
        </>
      ),
    },
    { key: 'diagnoses', header: 'Diagnoses', priority: 2, render: (visit) => <span className="row wrap" style={{ gap: 4 }}>{(visit.diagnoses ?? []).map((d) => <Badge key={d} tone="info">{d}</Badge>)}</span> },
    { key: 'meds', header: 'Meds', priority: 3, numeric: true, width: 72, render: (visit) => (visit.prescription?.length ?? 0) || null },
  ];

  const prescriptionColumns = [
    {
      key: 'meds', header: 'Medication', priority: 1, card: 'title',
      render: (visit) => (
        <>
          <span>{visit.prescription.map((rx) => rx.drug).join(', ')}</span>
          <span className="record-sub">{formatDate(visit.visited_on)} · {doctorOf(visit.doctor_id)?.full_name ?? 'Doctor'}</span>
        </>
      ),
    },
    { key: 'items', header: 'Items', priority: 2, numeric: true, width: 72, render: (visit) => visit.prescription.length },
    { key: 'advice', header: 'Advice', priority: 3, width: 200, render: (visit) => <span className="record-ellipsis">{visit.advice || null}</span> },
  ];

  const invoiceColumns = [
    {
      key: 'number', header: 'Invoice', priority: 1, card: 'title',
      render: (inv) => (
        <>
          <span className="mono">{inv.number}</span>
          <span className="record-sub">{(inv.lines ?? []).map((l) => l.name).join(', ') || 'charges'}</span>
        </>
      ),
    },
    { key: 'issued', header: 'Issued', priority: 1, width: 116, render: (inv) => formatDate(inv.issued_on) },
    { key: 'amount', header: 'Amount', priority: 1, numeric: true, width: 110, card: 'trailing', render: (inv) => formatMoney(inv.total_paise) },
    { key: 'status', header: 'Status', priority: 1, width: 104, render: (inv) => <Badge tone={invoiceStatus(inv).tone}>{invoiceStatus(inv).label}</Badge> },
  ];

  const appointmentColumns = [
    {
      key: 'when', header: 'When', priority: 1, card: 'title',
      render: (a) => (
        <>
          <span>{formatDate(a.scheduled_on, { weekday: true })} · {formatTime(a.scheduled_at)}</span>
          <span className="record-sub">{[a.kind, a.reason || 'no reason noted'].filter(Boolean).join(' · ')}</span>
        </>
      ),
    },
    { key: 'doctor', header: 'Doctor', priority: 2, render: (a) => doctorOf(a.doctor_id)?.full_name ?? null },
    {
      key: 'status', header: 'Status', priority: 1, width: 112,
      render: (a) => <Badge tone={statusMeta(a.status).tone}>{statusMeta(a.status).label}</Badge>,
    },
  ];
  const lifetime = invoices.filter((i) => i.status !== 'void').reduce((s, i) => s + Number(i.total_paise || 0), 0);
  const upcoming = upcomingPatientAppointments(appts, today());
  const lastCompletedVisit = lastVisit(store.consultations, id);
  // Money still owed, oldest first — the front desk collects the oldest first.
  const openInvoices = invoices.filter((i) => i.status !== 'void' && invoiceBalance(i) > 0)
    .sort((a, b) => a.issued_on.localeCompare(b.issued_on));
  const invoiceForVisit = (visit) => appointmentInvoiceForVisit(visit, visits, invoices);
  const reviewVisits = canReadConsults && canReadInvoices ? visits.filter((v) => !invoiceForVisit(v)) : [];
  const availableTabs = ['overview', 'appointments']
    .concat(canReadConsults ? ['visits', 'prescriptions'] : [])
    .concat(canReadInvoices ? ['billing'] : []);
  const activeTab = availableTabs.includes(tab) ? tab : 'overview';

  if (!patient) {
    return (
      <div className="page">
        <Card><div className="card-body"><EmptyState icon={FileText} title="Patient not found" description="This record may have been removed, or the link is from another clinic." action={<Button variant="primary" onClick={() => navigate('/app/patients')}>All patients</Button>} /></div></Card>
      </div>
    );
  }

  const doctorOf = (docId) => store.doctors.find((d) => d.id === docId);

  async function archive() {
    try {
      if (!can(role, 'patient:archive')) throw new Error('Only a doctor or owner can change archive status.');
      const restoring = Boolean(patient.archived);
      await store.savePatient({ archived: !restoring }, { id: patient.id });
      toast.success(restoring ? 'Patient restored.' : 'Patient archived. Records are retained.');
      setDeleteOpen(false);
      navigate('/app/patients');
    } catch (e) { toast.error(e.message ?? 'Could not archive.'); }
  }

  return (
    <div className="page stack workspace-print-document patient-chart-print" style={{ gap: 16, '--document-accent': safeColor(store.clinic?.brand_color) }}>
      <table className="workspace-print-flow" role="presentation"><PrintIdentity clinic={store.clinic} title="Patient chart" detail={`${patient.full_name} · ${patient.code ?? ''} · ${activeTab} section`} demo={store.mode === 'demo'} /><tbody><tr><td>
      <WorkspacePrintHeader clinic={store.clinic} title="Patient chart" detail={`${patient.full_name} · ${patient.code ?? ''} · ${activeTab} section`} demo={store.mode === 'demo'} />
      <div className="row no-print" style={{ gap: 8 }}>
        <Button size="sm" variant="ghost" icon={ArrowLeft} onClick={() => navigate('/app/patients')}>Patients</Button>
        <span className="spacer" />
        <Button size="sm" variant="ghost" icon={Printer} onClick={() => window.print()}>Print chart</Button>
        <Button size="sm" variant="subtle" icon={Pencil} onClick={() => editPatient(patient.id)}>Edit</Button>
        {canWriteConsults && !patient.archived ? (
          <Button size="sm" variant="primary" icon={Stethoscope} onClick={() => startConsultation({ patient })}>New consultation</Button>
        ) : null}
      </div>

      {/* Identity card */}
      <Card className="pad">
        <div className="row wrap" style={{ gap: 16, alignItems: 'flex-start' }}>
          <Avatar name={patient.full_name} size="xl" />
          <div className="stack" style={{ gap: 6, flex: 1, minWidth: 200 }}>
            <div className="row wrap" style={{ gap: 8 }}>
              <h2>{patient.full_name}</h2>
              <Badge tone="brand" >{patient.code}</Badge>
              {patient.archived ? <Badge tone="neutral">Archived</Badge> : null}
            </div>
            <div className="row wrap small muted" style={{ gap: 14 }}>
              <span>{ageLabel(patient)}</span>
              {patient.blood_group ? <span className="row" style={{ gap: 4 }}><HeartPulse size={13} /> {patient.blood_group}</span> : null}
              {patient.phone ? <a className="row" href={`tel:${patient.phone.replace(/\s/g, '')}`} style={{ gap: 4, color: 'inherit' }}><Phone size={13} /> {patient.phone}</a> : null}
              {patient.email ? <a className="row" href={`mailto:${patient.email}`} style={{ gap: 4, color: 'inherit' }}><Mail size={13} /> {patient.email}</a> : null}
              {patient.city ? <span className="row" style={{ gap: 4 }}><MapPin size={13} /> {patient.city}</span> : null}
            </div>
            <div className="row wrap" style={{ gap: 6 }}>
              {(patient.tags ?? []).map((tag) => <span key={tag} className="tag warn">{tag}</span>)}
              {patient.allergies ? <span className="tag" style={{ background: 'var(--danger-bg)', color: 'var(--danger)' }}><ShieldAlert size={10} /> Allergy: {patient.allergies}</span> : null}
            </div>
            {patient.address ? <p className="tiny faint">{patient.address}</p> : null}
            {/* DPDP §9: who consented for a child. Shown, because a consent nobody can find
                is not much of a consent. */}
            {patient.guardian_name ? (
              <p className="tiny muted" style={{ margin: 0 }}>
                Guardian: <strong>{patient.guardian_name}</strong>
                {patient.guardian_relation ? ` (${patient.guardian_relation})` : ''}
                {patient.guardian_phone ? ` · ${patient.guardian_phone}` : ''}
              </p>
            ) : null}
          </div>
          <div className="stack" style={{ gap: 8, minWidth: 190 }}>
            <div className="row" style={{ gap: 8 }}>
              {!patient.archived ? <Button size="sm" variant="subtle" icon={CalendarPlus} block onClick={() => newAppointment({ patient_id: patient.id })}>Book appointment</Button> : null}
            </div>
            {canCreateInvoice ? (
              <Button size="sm" variant="subtle" icon={CreditCard} block onClick={() => newInvoice(patient.id)}>Raise invoice</Button>
            ) : null}
            {canReadInvoices
              ? (dues
                ? <Badge tone="danger"><Wallet size={11} /> {formatMoney(dues)} outstanding</Badge>
                : <Badge tone="success"><Wallet size={11} /> No dues</Badge>)
              : null}
          </div>
        </div>

        <div className="row wrap" style={{ gap: 22, marginTop: 16, borderTop: '1px solid var(--border)', paddingTop: 14 }}>
          {[
            ...(canReadConsults ? [
              ['Total visits', visits.length],
              ['Last visit', lastCompletedVisit ? formatDate(lastCompletedVisit.visited_on, { withYear: false }) : '—'],
            ] : []),
            ...(canReadInvoices ? [['Lifetime billed', formatMoney(lifetime, { compact: true })]] : []),
            ['Registered', formatDate(String(patient.created_at).slice(0, 10), { withYear: false })],
            ['Upcoming', upcoming[0] ? relativeDay(upcoming[0].scheduled_on) : 'None'],
          ].map(([label, value]) => (
            <div key={label}><span className="eyebrow">{label}</span><div className="strong mono small">{value}</div></div>
          ))}
        </div>
      </Card>

      {/* Settle known dues, or review uncertain associations without assuming a visit is unbilled. */}
      {canReadInvoices && (openInvoices.length || reviewVisits.length) ? (
        <div className={`flow-strip ${openInvoices.length ? 'due' : 'unbilled'}`}>
          <span className="flow-strip-icon">{openInvoices.length ? <Wallet size={16} /> : <Receipt size={16} />}</span>
          <div className="flow-strip-text">
            {openInvoices.length ? (
              <>
                <strong>{formatMoney(dues)} outstanding</strong>
                <span className="tiny faint">
                  Oldest unpaid: {openInvoices[0].number} · {formatDate(openInvoices[0].issued_on)}
                  {openInvoices.length > 1 ? ` · ${openInvoices.length} invoices open` : ''}
                </span>
              </>
            ) : (
              <>
                <strong>{reviewVisits.length} visit{reviewVisits.length === 1 ? '' : 's'} with billing to review</strong>
                <span className="tiny faint">
                  No unambiguous appointment invoice link. Review the billing history before creating an invoice.
                </span>
              </>
            )}
          </div>
          <span className="spacer" />
          {openInvoices.length ? (
            <>
              <Button size="sm" variant="subtle" onClick={() => setTab('billing')}>Invoices</Button>
              {canCollect ? (
                <Button size="sm" variant="primary" icon={HandCoins} onClick={() => setPayFor(openInvoices[0])}>Collect {formatMoney(invoiceBalance(openInvoices[0]))}</Button>
              ) : null}
            </>
          ) : (
            <Button size="sm" variant="subtle" onClick={() => setTab('billing')}>Review invoices</Button>
          )}
        </div>
      ) : null}

      {upcoming.length ? (
        <div className="row wrap small" style={{ background: 'var(--brand-50)', color: 'var(--brand-600)', padding: '10px 14px', borderRadius: 5, gap: 8 }}>
          <Clock size={14} />
          Next appointment {relativeDay(upcoming[0].scheduled_on)} at {formatTime(upcoming[0].scheduled_at)} with {doctorOf(upcoming[0].doctor_id)?.full_name ?? 'the doctor'}
          <span className="spacer" />
          <Button size="sm" variant="ghost" onClick={() => navigate('/app/appointments')}>View calendar</Button>
        </div>
      ) : null}

      <Tabs
        ariaLabel="Patient record sections"
        value={activeTab} onChange={setTab}
        tabs={[
          { value: 'overview', label: 'Overview' },
          ...(canReadConsults ? [
            { value: 'visits', label: 'Visits', count: visits.length },
            { value: 'prescriptions', label: 'Prescriptions' },
          ] : []),
          ...(canReadInvoices ? [{ value: 'billing', label: 'Billing', count: invoices.length }] : []),
          { value: 'appointments', label: 'Appointments', count: appts.length },
        ]}
      />

      {activeTab === 'overview' ? (
        <div className="split">
          <Card>
            <CardHead
              title={canReadConsults ? 'Clinical timeline' : 'Appointments & records'}
              sub={`${canReadConsults ? 'Most recent first' : 'Visits and records'} · showing ${Math.min(visits.length, 6)} of ${visits.length}`}
              icon={Activity}
              action={<div className="row" style={{ gap: 6 }}>
                {visits.length > 6 ? <Button size="sm" variant="ghost" onClick={() => setTab('visits')}>View all {visits.length}</Button> : null}
                {canReadConsults ? <Button size="sm" variant="subtle" onClick={() => patientHistory(patient.id)}>Patient history</Button> : null}
              </div>}
            />
            <div className="card-body" style={{ paddingTop: 14 }}>
              {!canReadConsults ? (
                <p className="small muted" style={{ margin: 0 }}>
                  Consultation notes belong to the doctors in this clinic. You can still book
                  appointments, register the patient and take payment.
                </p>
              ) : visits.length ? (
                <div className="timeline">
                  {visits.slice(0, 6).map((visit) => (
                    <div className="timeline-item" key={visit.id}>
                      <span className="timeline-dot" />
                      <div className="stack" style={{ gap: 4 }}>
                        <div className="row wrap small" style={{ gap: 8 }}>
                          <strong>{formatDate(visit.visited_on)}</strong>
                          {visit.visited_on > today() ? <Badge tone="warn">Future-dated · verify</Badge> : null}
                          <Badge tone="neutral">{doctorOf(visit.doctor_id)?.full_name ?? 'Doctor'}</Badge>
                          {(visit.diagnoses ?? []).map((d) => <Badge key={d} tone="info">{d}</Badge>)}
                        </div>
                        <p className="small muted">{visit.complaint}</p>
                        <div className="row wrap tiny faint" style={{ gap: 12 }}>
                          {visit.vitals?.bp_systolic ? <span>BP {visit.vitals.bp_systolic}/{visit.vitals.bp_diastolic}</span> : null}
                          {visit.vitals?.pulse_bpm ? <span>Pulse {visit.vitals.pulse_bpm}</span> : null}
                          {visit.vitals?.temperature_c ? <span>{visit.vitals.temperature_c}°F</span> : null}
                          {visit.vitals?.spo2 ? <span>SpO₂ {visit.vitals.spo2}%</span> : null}
                        </div>
                        <div className="row" style={{ gap: 6 }}>
                          <Button size="sm" variant="ghost" icon={FileText} onClick={() => navigate(`/prescription/${visit.id}`)}>Prescription</Button>
                          <Button size="sm" variant="ghost" icon={ChevronRight} onClick={() => setTab('visits')}>Details</Button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <EmptyState icon={Stethoscope} title="No consultations yet" description="Start the first consultation — vitals, notes and prescription in one screen."
                  action={canWriteConsults && !patient.archived ? <Button size="sm" variant="primary" icon={Stethoscope} onClick={() => startConsultation({ patient })}>Start consultation</Button> : null} />
              )}
            </div>
          </Card>

          <div className="stack" style={{ gap: 16 }}>
            {canReadConsults ? (
            <Card>
              <CardHead title="Latest vitals" sub={lastCompletedVisit ? formatDate(lastCompletedVisit.visited_on) : 'No data'} icon={HeartPulse} />
              <div className="card-body" style={{ paddingTop: 10 }}>
                {lastCompletedVisit?.vitals && Object.keys(lastCompletedVisit.vitals).length ? (
                  <div className="grid" style={{ gridTemplateColumns: 'repeat(2, 1fr)', gap: 10 }}>
                    {[
                      ['Temp', lastCompletedVisit.vitals.temperature_c, '°F'],
                      ['Pulse', lastCompletedVisit.vitals.pulse_bpm, 'bpm'],
                      ['BP', lastCompletedVisit.vitals.bp_systolic ? `${lastCompletedVisit.vitals.bp_systolic}/${lastCompletedVisit.vitals.bp_diastolic}` : null, 'mmHg'],
                      ['SpO₂', lastCompletedVisit.vitals.spo2, '%'],
                      ['Weight', lastCompletedVisit.vitals.weight_kg, 'kg'],
                      ['Height', lastCompletedVisit.vitals.height_cm, 'cm'],
                    ].filter(([, v]) => v).map(([label, value, unit]) => (
                      <div key={label} className="card pad-sm subtle">
                        <span className="tiny faint">{label}</span>
                        <div className="strong mono">{value}<span className="tiny faint"> {unit}</span></div>
                      </div>
                    ))}
                  </div>
                ) : <p className="small muted">Vitals are recorded during a consultation.</p>}
              </div>
            </Card>
            ) : null}

            {canReadInvoices ? (
            <Card>
              <CardHead title="Outstanding" sub="Billing summary" icon={Wallet} />
              <div className="card-body" style={{ paddingTop: 10 }}>
                <div className="row" style={{ gap: 10 }}>
                  <div>
                    <span className="eyebrow">Dues</span>
                    <div className="kpi-value mono" style={{ fontSize: '1.35rem', color: dues ? 'var(--danger)' : 'var(--success)' }}>{formatMoney(dues)}</div>
                  </div>
                  <span className="spacer" />
                  <div style={{ textAlign: 'right' }}>
                    <span className="eyebrow">Lifetime</span>
                    <div className="strong mono">{formatMoney(lifetime, { compact: true })}</div>
                  </div>
                </div>
                <div style={{ marginTop: 10 }}>
                  <Progress value={lifetime ? (lifetime - dues) / lifetime : 1} />
                  <p className="tiny faint" style={{ marginTop: 6 }}>{lifetime ? Math.round(((lifetime - dues) / lifetime) * 100) : 100}% of lifetime billing collected</p>
                </div>
                {canCreateInvoice ? (
                  <Button size="sm" variant="subtle" block icon={CreditCard} style={{ marginTop: 10 }} onClick={() => newInvoice(patient.id)}>Raise an invoice</Button>
                ) : null}
              </div>
            </Card>
            ) : null}

            <Card className="pad">
              <div className="row" style={{ gap: 8, marginBottom: 6 }}>
                <span className="kpi-icon"><Trash2 size={14} /></span>
                <strong className="small">Record controls</strong>
              </div>
              <p className="tiny muted" style={{ marginBottom: 10 }}>Archiving hides the patient from the active register and new-patient pickers, while retaining their records.</p>
              {can(role, 'patient:archive') ? (
                <Button size="sm" variant="danger" icon={Trash2} onClick={() => setDeleteOpen(true)}>{patient.archived ? 'Restore patient' : 'Archive patient'}</Button>
              ) : (
                <p className="tiny faint" style={{ margin: 0 }}>Only a doctor or the owner can archive or restore a patient.</p>
              )}
            </Card>
          </div>
        </div>
      ) : null}

      {activeTab === 'visits' ? (
        <div className="stack" style={{ gap: 12 }}>
          {visits.length ? visits.map((visit) => (
            <Card key={visit.id}>
              <CardHead title={formatDate(visit.visited_on, { weekday: true })} sub={`${doctorOf(visit.doctor_id)?.full_name ?? 'Doctor'} · ${(visit.diagnoses ?? []).join(', ') || 'no diagnosis'}`} icon={Stethoscope}
                action={(
                  <div className="row wrap no-print" style={{ gap: 6 }}>
                    <Button size="sm" variant="subtle" icon={Printer} onClick={() => navigate(`/prescription/${visit.id}`)}>Prescription</Button>
                    {canReadInvoices && (invoiceForVisit(visit)
                      ? <Button size="sm" variant="ghost" icon={Receipt} onClick={() => navigate(`/invoice/${invoiceForVisit(visit).id}`)}>Appointment invoice</Button>
                      : <Button size="sm" variant="ghost" onClick={() => setTab('billing')}>Review billing</Button>)}
                  </div>
                )} />
              <div className="card-body stack" style={{ gap: 10, paddingTop: 12 }}>
                {visit.visited_on > today() ? <Badge tone="warn">Future-dated · verify</Badge> : null}
                <div><span className="eyebrow">Complaint</span><p className="small">{visit.complaint}</p></div>
                {visit.examination ? <div><span className="eyebrow">Examination</span><p className="small">{visit.examination}</p></div> : null}
                {visit.advice ? <div><span className="eyebrow">Advice</span><p className="small">{visit.advice}</p></div> : null}
                {visit.prescription?.length ? (
                  <div>
                    <span className="eyebrow"><Pill size={10} /> Prescription</span>
                    <div className="stack" style={{ gap: 5, marginTop: 5 }}>
                      {visit.prescription.map((rx, i) => (
                        <div key={i} className="row small" style={{ gap: 8 }}>
                          <strong>{rx.drug}</strong>
                          <span className="muted">{rx.dose} · {rx.frequency} · {rx.duration}</span>
                          {rx.instructions ? <span className="tiny faint">({rx.instructions})</span> : null}
                        </div>
                      ))}
                    </div>
                  </div>
                ) : null}
                {visit.follow_up_on ? (
                  <div className="row small" style={{ gap: 8 }}>
                    <Badge tone={visit.follow_up_done ? 'success' : 'warn'}>Follow-up {formatDate(visit.follow_up_on, { withYear: false })}</Badge>
                    {!visit.follow_up_done ? <Button size="sm" variant="ghost" onClick={async () => { try { await store.setFollowUpDone(visit.id); toast.success('Follow-up marked done.'); } catch (e) { toast.error(e.message ?? 'Could not close the follow-up.'); } }}>Mark done</Button> : null}
                  </div>
                ) : null}
              </div>
            </Card>
          )) : <Card><div className="card-body"><EmptyState icon={Stethoscope} title="No visits recorded" /></div></Card>}
        </div>
      ) : null}

      {activeTab === 'prescriptions' ? (
        <Card>
          <CardHead title="Prescription history" sub="Every medication issued to this patient" icon={Pill} />
          <div className="card-body" style={{ paddingTop: 6 }}>
            <RecordList
              label="Prescription history"
              columns={prescriptionColumns}
              rows={visits.filter((v) => v.prescription?.length)}
              rowLabel={(visit) => `Open the prescription for ${formatDate(visit.visited_on)}`}
              actions={(visit) => [
                <Button key="open" size="sm" variant="subtle" icon={Printer} onClick={() => navigate(`/prescription/${visit.id}`)}>Open</Button>,
                <RowMenu
                  key="more"
                  label={`More actions for the prescription of ${formatDate(visit.visited_on)}`}
                  items={[
                    { key: 'visit', label: 'Open consultation', icon: FileText, onSelect: () => setTab('visits') },
                    { key: 'chart', label: 'Patient timeline', icon: Activity, onSelect: () => setTab('overview') },
                  ]}
                />,
              ]}
              empty={<EmptyState icon={Pill} title="No prescriptions yet" description="A prescription is written during a consultation." />}
            />
          </div>
        </Card>
      ) : null}

      {activeTab === 'billing' ? (
        <Card>
          <CardHead title="Invoices" sub={`${formatMoney(dues)} outstanding across ${invoices.filter((i) => invoiceBalance(i) > 0).length} invoice(s)`} icon={CreditCard}
            action={<Button size="sm" variant="primary" icon={CreditCard} onClick={() => newInvoice(patient.id)}>New invoice</Button>} />
          <div className="card-body" style={{ paddingTop: 6 }}>
            <RecordList
              label="Invoices"
              columns={invoiceColumns}
              rows={invoices}
              rowLabel={(inv) => `Open invoice ${inv.number}`}
              href={(inv) => `/invoice/${inv.id}`}
              actions={(inv) => [
                invoiceBalance(inv) > 0 && inv.status !== 'void'
                  ? <Button key="collect" size="sm" variant="subtle" icon={HandCoins} onClick={() => setPayFor(inv)}>Collect</Button>
                  : null,
                <RowMenu
                  key="more"
                  label={`More actions for invoice ${inv.number}`}
                  items={[
                    { key: 'open', label: 'Open invoice', icon: Receipt, onSelect: () => navigate(`/invoice/${inv.id}`) },
                    { key: 'print', label: 'Print / PDF', icon: Printer, onSelect: () => navigate(`/invoice/${inv.id}`) },
                  ]}
                />,
              ].filter(Boolean)}
              empty={<EmptyState icon={CreditCard} title="No invoices yet" description="Raise the first invoice for this patient." action={<Button size="sm" variant="primary" onClick={() => newInvoice(patient.id)}>Raise invoice</Button>} />}
            />
          </div>
        </Card>
      ) : null}

      {activeTab === 'appointments' ? (
        <Card>
          <CardHead title="Appointment history" sub="Booked, completed and missed visits" icon={CalendarPlus}
            action={!patient.archived ? <Button size="sm" variant="primary" icon={CalendarPlus} onClick={() => newAppointment({ patient_id: patient.id })}>Book</Button> : null} />
          <div className="card-body" style={{ paddingTop: 6 }}>
            <RecordList
              label="Appointment history"
              columns={appointmentColumns}
              rows={appts}
              empty={<EmptyState icon={CalendarPlus} title="No appointments" />}
            />
          </div>
        </Card>
      ) : null}


      <div className="workspace-print-footer"><DocumentFooter clinic={store.clinic} reference={`Patient chart · ${patient.code ?? ''} · ${activeTab} section`} note="Only the displayed chart section is included. Handle confidentially." /></div>
      </td></tr></tbody></table>
      <CollectPayment
        invoice={payFor}
        open={Boolean(payFor)}
        onClose={() => setPayFor(null)}
        onDone={() => setPayFor(null)}
      />
      <Modal open={deleteOpen} onClose={() => setDeleteOpen(false)} title={patient.archived ? 'Restore this patient?' : 'Archive this patient?'}
        footer={<><Button variant="ghost" onClick={() => setDeleteOpen(false)}>Keep record</Button><Button variant={patient.archived ? 'primary' : 'danger'} onClick={archive}>{patient.archived ? 'Restore' : 'Archive'}</Button></>}>
        <p className="small muted">
          {patient.archived ? `${patient.full_name} will return to the active patient register.` : `${patient.full_name} will be hidden from the active register. Their consultation and billing records remain available.`}
        </p>
      </Modal>
    </div>
  );
}
