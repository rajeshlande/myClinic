import { useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { Activity, Check as CheckIcon, Plus, Stethoscope, Printer, FileText, Clock as ClockIcon, Clock, History, Receipt, UserRound } from 'lucide-react';
import { canAutoPriceConsultation, consultationDateRange, linkedConsultationInvoices } from '../lib/consultation-screen.mjs';
import { useStore } from '../lib/store.jsx';
import { can } from '../lib/permissions.js';
import { useToast, Avatar, Badge, Card, CardHead, EmptyState, SearchInput, Segmented, Kpi } from '../components/ui.jsx';
import { useKit } from '../components/uikit/KitContext.jsx';
import { RecordList } from '../components/lists/RecordList.jsx';
import { PanelList } from '../components/lists/PanelList.jsx';
import { RowMenu } from '../components/lists/RowMenu.jsx';
import { SORT_OPTIONS, sortRows } from '../lib/list-view.mjs';
import { useStartConsultation } from '../lib/consultation-navigation.js';
import { useWorkspaceNavigation } from '../lib/workspace-navigation.js';
import {
  appointmentsForDate, currentMonth, feeForVisit, formatDate, formatTime, invoiceNumber, monthLabel, today, patientVisits, followUpDue,
} from '../lib/logic.mjs';

const VISIT_COUNT_LABEL = (n) => n === 1 ? '1 visit' : `${n} visits`;

export default function Consultations() {
  const { Button, Select } = useKit();
  const store = useStore();
  const toast = useToast();
  const billingRef = useRef(false);
  const [billingId, setBillingId] = useState(null);
  // Billing belongs to the front desk and the owner; a doctor's chart has no Bill
  // button because the database would refuse the invoice behind it.
  const canBill = can(store.role ?? 'owner', 'invoice:create');
  const navigate = useNavigate();
  const [query, setQuery] = useState('');
  const [range, setRange] = useState('month');
  const [doctorId, setDoctorId] = useState('all');
  const [sort, setSort] = useState('recent');
  const startConsultation = useStartConsultation();
  const { patientHistory } = useWorkspaceNavigation();

  const { from, to } = consultationDateRange(range);

  const allRows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return store.consultations
      .filter((c) => c.visited_on >= from && c.visited_on <= to)
      .filter((c) => doctorId === 'all' || c.doctor_id === doctorId)
      .filter((c) => {
        if (!q) return true;
        const patient = store.patients.find((p) => p.id === c.patient_id);
        return [patient?.full_name, patient?.code, c.complaint, ...(c.diagnoses ?? [])].join(' ').toLowerCase().includes(q);
      })
      .sort((a, b) => `${b.visited_on}${b.created_at ?? ''}`.localeCompare(`${a.visited_on}${a.created_at ?? ''}`));
  }, [store.consultations, store.patients, from, to, doctorId, query]);

  const patientOf = (id) => store.patients.find((p) => p.id === id);
  const doctorOf = (id) => store.doctors.find((d) => d.id === id);
  const visitsOf = (patientId) => patientVisits(store.consultations, patientId).length;

  const total = allRows.length;
  const rows = useMemo(() => sortRows(allRows, sort, {
    recent: (visit) => `${visit.visited_on}${visit.created_at ?? ''}`,
    name: (visit) => patientOf(visit.patient_id)?.full_name ?? '',
    visits: (visit) => visitsOf(visit.patient_id),
  }), [allRows, sort, store.consultations, store.patients]);

  const awaiting = appointmentsForDate(store.appointments, today()).filter((a) => ['checked-in', 'in-consult'].includes(a.status));
  const followUps = followUpDue(store.consultations, { withinDays: 7 });
  const withRx = allRows.filter((r) => (r.prescription ?? []).length).length;

  // Never silently fall back to store.patients[0] — require an explicit patient.
  function openForm(patient, appointment) {
    startConsultation({ patient, appointment });
  }

  function handlePrint(visit) {
    navigate(`/prescription/${visit.id}`);
  }

  async function handleInvoice(visit) {
    if (billingRef.current) return;
    const matches = linkedConsultationInvoices(visit, store.invoices);
    if (matches.length === 1) { navigate(`/invoice/${matches[0].id}`); return; }
    if (matches.length > 1) { toast.error('Multiple invoices are associated with this visit. Review billing before creating another.'); return; }

    // Live, the database raises the bill inside the visit's own transaction (schema 32):
    // one invoice per appointment, the fee from the appointment's kind and the treating
    // doctor's own fee, the number from the clinic's counter. Nothing about the price is
    // calculated here, and pressing twice returns the bill that already exists.
    if (store.mode === 'live') {
      billingRef.current = true;
      setBillingId(visit.id);
      try {
        const invoice = await store.raiseVisitInvoice(visit.id);
        if (invoice?.id) navigate(`/invoice/${invoice.id}`);
        else toast.error('No bill was raised: this visit has no appointment to price. Raise it from Billing → New invoice.');
      } catch (e) {
        toast.error(e.message ?? 'Could not raise the bill.');
      } finally { billingRef.current = false; setBillingId(null); }
      return;
    }

    // The demo prices the bill here, so the same checks it needs still apply.
    const patient = patientOf(visit.patient_id);
    const doctor = doctorOf(visit.doctor_id);
    const appointment = store.appointments.find((a) => a.id === visit.appointment_id && a.patient_id === visit.patient_id);
    if (!patient || !doctor || !appointment || !canAutoPriceConsultation(appointment.kind)) {
      toast.error('This visit needs a manual billing review: the appointment type or any earlier standalone bill cannot be verified safely.');
      return;
    }
    const fee = feeForVisit({ doctor, clinic: store.clinic, kind: appointment.kind });
    billingRef.current = true;
    setBillingId(visit.id);
    try {
      // The visit's own transaction raises the bill, even though the notes were saved first: one function,
      // one place that numbers an invoice, one place that decides whether this visit already has one.
      const raised = await store.create('invoices', {
        number: invoiceNumber(store.invoices.length + 1, today()),
        patient_id: patient.id, doctor_id: doctor.id, appointment_id: appointment.id,
        consultation_id: visit.id, issued_on: today(),
        lines: [{ service_id: 'svc-consult', name: 'Consultation', category: 'Consultation', qty: 1, rate_paise: fee, discount: 0, tax_rate: 0, total: fee }],
        subtotal_paise: fee, discount_paise: 0, tax_paise: 0, total_paise: fee, paid_paise: 0,
        method: 'cash', status: 'unpaid', notes: `Raised from consultation ${formatDate(visit.visited_on)}`,
      });
      if (raised?.id) navigate(`/invoice/${raised.id}`);
      else toast.error('Invoice saved, but it could not be opened.');
    } catch (e) {
      toast.error(e.message ?? 'Could not create invoice.');
    } finally { billingRef.current = false; setBillingId(null); }
  }

  async function handleFollowUpDone(visit) {
    try { await store.setFollowUpDone(visit.id); }
    catch (e) { toast.error(e.message ?? 'Could not update follow-up.'); }
  }

  const rangeLabel = (r) => r === 'month' ? monthLabel(currentMonth()) : r === 'today' ? 'Today' : 'Last 7 days';

  const awaitingColumns = [
    {
      key: 'patient', header: 'Patient', priority: 1, card: 'title',
      render: (appt) => {
        const patient = patientOf(appt.patient_id);
        const visits = patient ? patientVisits(store.consultations, patient.id).length : 0;
        return (
          <>
            <span>{patient?.full_name ?? 'Patient'}</span>
            <span className="record-sub">{[formatTime(appt.scheduled_at), appt.kind, appt.reason || 'no reason noted', VISIT_COUNT_LABEL(visits)].filter(Boolean).join(' · ')}</span>
          </>
        );
      },
    },
    {
      key: 'state', header: 'State', priority: 1, width: 116,
      render: (appt) => <Badge tone={appt.status === 'in-consult' ? 'brand' : 'info'}>{appt.status === 'in-consult' ? 'In consult' : 'Checked in'}</Badge>,
    },
  ];

  const columns = [
    {
      // Date and doctor are the first things that stop fitting; the title keeps them
      // rather than leaving the column empty (see RecordList's `context.has`).
      key: 'patient', header: 'Patient', priority: 1, card: 'title',
      render: (visit, context) => {
        const doctor = doctorOf(visit.doctor_id);
        // The complaint is why the patient came in: when its column is dropped, the
        // title carries it rather than the row quietly losing the reason for the visit.
        const folded = [
          context?.has('visited') ? null : formatDate(visit.visited_on),
          context?.has('doctor') ? null : doctor?.full_name,
          context?.has('complaint') ? null : visit.complaint,
        ].filter(Boolean).join(' · ');
        return (
          <>
            <span>{patientOf(visit.patient_id)?.full_name ?? 'Patient'}</span>
            {folded ? <span className="record-sub">{folded}</span> : null}
          </>
        );
      },
    },
    { key: 'visited', header: 'Visited', priority: 1, width: 124, render: (visit) => formatDate(visit.visited_on) },
    {
      // One chip, most-specific first, with a count for the rest: two chips wrap and a
      // wrapped cell makes its row taller than its neighbours.
      key: 'diagnoses', header: 'Diagnoses', priority: 1, width: 150,
      render: (visit) => {
        const list = visit.diagnoses ?? [];
        if (!list.length) return null;
        return (
          <span className="row" style={{ gap: 4 }}>
            <span className="tag">{list[0]}</span>
            {list.length > 1 ? <span className="tiny faint">+{list.length - 1}</span> : null}
          </span>
        );
      },
    },
    { key: 'doctor', header: 'Doctor', priority: 2, width: 160, render: (visit) => doctorOf(visit.doctor_id)?.full_name ?? null },
    { key: 'complaint', header: 'Complaint', priority: 2, render: (visit) => visit.complaint || null },
    {
      key: 'visits', header: 'Visits', priority: 3, numeric: true, width: 72,
      render: (visit) => visitsOf(visit.patient_id),
    },
  ];

  const rowActions = (visit) => {
    const patient = patientOf(visit.patient_id);
    const linked = linkedConsultationInvoices(visit, store.invoices);
    const followUpOpen = Boolean(visit.follow_up_on && !visit.follow_up_done);
    return [
      // The visit's next step, inline; everything else is behind ⋯.
      <Button key="rx" size="sm" variant="subtle" icon={Printer} type="button" onClick={() => handlePrint(visit)}>Rx</Button>,
      <RowMenu
        key="more"
        label={`More actions for ${patient?.full_name ?? 'this visit'}`}
        items={[
          { key: 'history', label: 'Patient history', icon: History, onSelect: () => patient && patientHistory(patient.id), hidden: !patient },
          {
            key: 'bill',
            label: linked.length === 1 ? 'View invoice' : 'Create invoice',
            icon: Receipt,
            onSelect: () => handleInvoice(visit),
            hidden: !canBill,
            disabled: billingId != null,
          },
          { key: 'followup', label: 'Mark follow-up done', icon: CheckIcon, onSelect: () => handleFollowUpDone(visit), hidden: !followUpOpen },
        ]}
      />,
    ];
  };

  return (
    <div className="page stack" style={{ gap: 16 }}>
      <div className="row wrap page-titlebar" style={{ gap: 10, alignItems: 'center' }}>
        <div style={{ minWidth: 0, flex: 1 }}>
          <CardHead title="Consultations" sub="Notes, vitals and prescriptions" icon={Stethoscope}
            action={<Badge tone="brand">{total}</Badge>} />
        </div>
        <Button variant="primary" icon={Plus} onClick={() => openForm(null, null)}>New consultation</Button>
      </div>

      {awaiting.length ? (
        <Card>
          <CardHead title="Waiting for notes" sub="Checked in but consultation not saved" icon={Activity}
            action={<Badge tone="warn">{awaiting.length}</Badge>} />
          <div className="card-body" style={{ paddingTop: 6 }}>
            {/* A list like any other: capped, and the row is the record. */}
            <PanelList
              label="Waiting for notes"
              columns={awaitingColumns}
              rows={awaiting}
              cap={5}
              rowKey={(appt) => appt.id}
              rowLabel={(appt) => `Write notes for ${patientOf(appt.patient_id)?.full_name ?? 'patient'}`}
              href={(appt) => (patientOf(appt.patient_id) ? `/app/patients/${appt.patient_id}` : null)}
              actions={(appt) => [
                <Button key="notes" size="sm" variant="primary" icon={Stethoscope} onClick={() => openForm(patientOf(appt.patient_id), appt)} type="button">Write notes</Button>,
                <RowMenu
                  key="more"
                  label={`More actions for ${patientOf(appt.patient_id)?.full_name ?? 'this visit'}`}
                  items={[
                    { key: 'chart', label: 'Open patient chart', icon: UserRound, onSelect: () => navigate(`/app/patients/${appt.patient_id}`) },
                    { key: 'history', label: 'Previous notes', icon: FileText, onSelect: () => navigate(`/app/patients/${appt.patient_id}?tab=visits`) },
                  ]}
                />,
              ]}
            />
          </div>
        </Card>
      ) : null}

      <div className="cons-kpis">
        <Kpi label="Consultations" value={String(total)} icon={Stethoscope} />
        <Kpi label="With prescription" value={String(withRx)} icon={FileText} accent />
        <Kpi label="Overdue + due within 7d" value={String(followUps.length)} icon={ClockIcon} tone="warn" />
      </div>

      <RecordList
        label="Consultations"
        rows={rows}
        columns={columns}
        href={(visit) => (patientOf(visit.patient_id) ? `/app/patients/${visit.patient_id}` : null)}
        rowLabel={(visit) => `${patientOf(visit.patient_id)?.full_name ?? 'Patient'}, ${formatDate(visit.visited_on)}`}
        actions={rowActions}
        sort={{ value: sort, onChange: setSort, options: SORT_OPTIONS.filter((option) => ['recent', 'name', 'visits'].includes(option.value)) }}
        toolbar={(
          <>
            <div style={{ flex: 1, minWidth: 200 }}>
              <SearchInput value={query} onChange={(e) => setQuery(e)} placeholder="Search by patient, complaint or diagnosis" />
            </div>
            <Select value={doctorId} onChange={(e) => setDoctorId(e.target.value)} style={{ maxWidth: 190 }} aria-label="Doctor">
              <option value="all">All doctors</option>
              {store.doctors.map((d) => <option key={d.id} value={d.id}>{d.full_name}</option>)}
            </Select>
            <Segmented ariaLabel="Consultation date range" value={range} onChange={setRange} options={[{ value: 'today', label: 'Today' }, { value: 'week', label: '7 days' }, { value: 'month', label: 'This month' }]} />
            {followUps.length ? (
              <Button size="sm" variant="subtle" icon={Clock} onClick={() => navigate('/app/follow-ups')} type="button">{followUps.length} due</Button>
            ) : null}
          </>
        )}
        empty={(
          <EmptyState icon={Stethoscope} title={`No consultations ${range === 'today' ? 'today' : range === 'week' ? 'in the last 7 days' : rangeLabel(range).toLowerCase()}`} description="Start a consultation from the queue or a patient chart."
            action={<Button size="sm" variant="primary" icon={Plus} onClick={() => openForm(null, null)}>New consultation</Button>} />
        )}
      />

    </div>
  );
}
