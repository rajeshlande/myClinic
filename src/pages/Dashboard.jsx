import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import {
  ArrowUpRight, BellRing, CalendarPlus, CheckCircle2, ChevronRight, Clock, CreditCard,
  IndianRupee, LogIn, PlayCircle, Stethoscope, TrendingUp, UserPlus, Users, Wallet, AlertTriangle,
  Ticket, Volume2, UserRound,
} from 'lucide-react';
import { useStore } from '../lib/store.jsx';
import { can } from '../lib/permissions.js';
import { useToast, Badge, Card, CardHead, Kpi, EmptyState, Avatar } from '../components/ui.jsx';
import { useKit } from '../components/uikit/KitContext.jsx';
import { PanelList, ViewAll } from '../components/lists/PanelList.jsx';
import { RowMenu } from '../components/lists/RowMenu.jsx';
import { TrendChart, BarList, Donut, WeekStrip, Columns } from '../components/Charts.jsx';
import { useWorkspaceNavigation } from '../lib/workspace-navigation.js';
import { useStartConsultation } from '../lib/consultation-navigation.js';
import {
  addDays, appointmentsForDate, categoryRevenue, currentMonth, formatMoney, formatTime, followUpDue, monthTotals, monthLabel, revenueSeries, relativeDay, statusMeta, today, doctorPerformance, footfallSeries, outstandingByPatient, shiftMonth, formatDate, queueBoard, tokenLabel, humanWait, averageWait,
} from '../lib/logic.mjs';

export default function Dashboard() {
  const { Button } = useKit();
  const store = useStore();
  const toast = useToast();
  const navigate = useNavigate();
  const { registerPatient, newAppointment, newToken } = useWorkspaceNavigation();
  const startConsultation = useStartConsultation();
  const t = today();
  const month = currentMonth();

  // Who is looking decides what is on the page: a doctor sees the clinic's work,
  // the front desk sees its money. Both see today's diary.
  const role = store.role ?? 'owner';
  const canReadConsults = can(role, 'consultation:read');
  const canWriteConsults = can(role, 'consultation:write');
  const canSeeMoney = can(role, 'clinic:reports:money');

  const totals = useMemo(() => monthTotals({
    invoices: canSeeMoney ? store.invoices : [],
    consultations: store.consultations, patients: store.patients, appointments: store.appointments,
    month, canSeeConsultations: canReadConsults,
  }), [store.invoices, store.consultations, store.patients, store.appointments, month, canSeeMoney, canReadConsults]);
  const prev = useMemo(() => monthTotals({
    invoices: canSeeMoney ? store.invoices : [],
    consultations: store.consultations, patients: store.patients, appointments: store.appointments,
    month: shiftMonth(month, -1), canSeeConsultations: canReadConsults,
  }), [store.invoices, store.consultations, store.patients, store.appointments, month, canSeeMoney, canReadConsults]);

  const todayAppts = useMemo(() => appointmentsForDate(store.appointments, t), [store.appointments, t]);
  const seenToday = todayAppts.filter((a) => a.status === 'completed').length;
  const queue = todayAppts.filter((a) => ['booked', 'checked-in', 'in-consult'].includes(a.status));
  const waited = todayAppts.filter((a) => a.status === 'checked-in');

  const collectedToday = useMemo(() => store.invoices.filter((i) => i.issued_on === t && i.status !== 'void').reduce((sum, i) => sum + Number(i.paid_paise || 0), 0), [store.invoices, t]);
  const dues = useMemo(() => [...outstandingByPatient(store.invoices).entries()].reduce((s, [, v]) => s + v, 0), [store.invoices]);
  const duesCount = useMemo(() => [...outstandingByPatient(store.invoices).values()].filter((v) => v > 0).length, [store.invoices]);

  const revSeries = useMemo(() => revenueSeries({ invoices: store.invoices, month, count: 6 }), [store.invoices, month]);
  const footfall = useMemo(() => footfallSeries({
    consultations: store.consultations, appointments: store.appointments, month, count: 6,
    canSeeConsultations: canReadConsults,
  }), [store.consultations, store.appointments, month, canReadConsults]);
  const cats = useMemo(() => categoryRevenue({ invoices: store.invoices, month }).slice(0, 5), [store.invoices, month]);
  // The panel shows five and says how many more; the count in the header is the real
  // number, not the number that happens to fit.
  // Two panels, one anatomy: the same compact row the screen's own list uses.
  const opdColumns = [
    {
      key: 'patient', header: 'Patient', priority: 1, card: 'title',
      render: (appt) => (
        <>
          <span className="row" style={{ gap: 6, alignItems: 'center', minWidth: 0 }}>
            {appt.token_no ? <span className="badge brand tiny" style={{ flex: 'none' }}>{tokenLabel(appt.token_no)}</span> : null}
            <span className="truncate">{patientOf(appt.patient_id)?.full_name ?? 'Patient'}</span>
          </span>
          <span className="record-sub">
            {[formatTime(appt.scheduled_at), appt.kind, doctorOf(appt.doctor_id)?.full_name, appt.reason].filter(Boolean).join(' · ')}
          </span>
        </>
      ),
    },
    { key: 'status', header: 'Status', priority: 1, width: 100, render: (appt) => <Badge tone={statusMeta(appt.status).tone}>{statusMeta(appt.status).label}</Badge> },
  ];

  const opdActions = (appt) => {
    const name = patientOf(appt.patient_id)?.full_name ?? 'this patient';
    return [
      appt.status === 'booked'
        ? <Button key="in" size="sm" variant="subtle" icon={LogIn} onClick={() => setStatus(appt, 'checked-in', 'checked in')}>Check in</Button>
        : null,
      canWriteConsults && appt.status === 'checked-in'
        ? <Button key="start" size="sm" variant="primary" icon={PlayCircle} onClick={() => startConsultation({ appointment: appt })}>Start</Button>
        : null,
      canWriteConsults && appt.status === 'in-consult'
        ? <Button key="notes" size="sm" variant="primary" icon={CheckCircle2} onClick={() => startConsultation({ appointment: appt })}>Write notes</Button>
        : null,
      <RowMenu
        key="more"
        label={`More actions for ${name}`}
        items={[
          { key: 'chart', label: 'Open patient chart', icon: UserRound, onSelect: () => navigate(`/app/patients/${appt.patient_id}`) },
          { key: 'calendar', label: 'Open calendar', icon: CalendarPlus, onSelect: () => navigate('/app/appointments') },
        ]}
      />,
    ].filter(Boolean);
  };

  // One column, because the panel is always narrow: the date is in the sub-line, where the
  // primary list puts it when the Due column is not available. Two columns here printed the
  // same date twice in every card.
  const recallColumns = [
    {
      key: 'patient', header: 'Patient', priority: 1, card: 'title',
      render: (consultation) => {
        const days = consultation.follow_up_on < t;
        return (
          <>
            <span>{patientOf(consultation.patient_id)?.full_name ?? 'Patient'}</span>
            <span className="record-sub">
              {[(consultation.diagnoses ?? [])[0] ?? 'follow-up', `due ${relativeDay(consultation.follow_up_on)}`, days ? 'overdue' : null].filter(Boolean).join(' · ')}
            </span>
          </>
        );
      },
    },
  ];

  const recalls = useMemo(() => store.profile?.reminders_enabled === false ? [] : followUpDue(store.consultations, { withinDays: 7 }), [store.consultations, store.profile?.reminders_enabled]);
  const performers = useMemo(() => doctorPerformance({ appointments: store.appointments, consultations: store.consultations, invoices: store.invoices, doctors: store.doctors, month }), [store.appointments, store.consultations, store.invoices, store.doctors, month]);

  const board = useMemo(() => queueBoard({ appointments: store.appointments, patients: store.patients, doctors: store.doctors, iso: t }), [store.appointments, store.patients, store.doctors, t]);
  const avgWait = useMemo(() => averageWait(store.consultations, store.appointments, t), [store.consultations, store.appointments, t]);
  const nextToken = useMemo(() => {
    const firstDoctor = board.rows[0];
    return firstDoctor ? tokenLabel(firstDoctor.nextToken) : 'T-01';
  }, [board]);

  const week = useMemo(() => Array.from({ length: 7 }, (_, i) => {
    const iso = addDays(t, i - 3);
    return {
      label: new Date(`${iso}T12:00:00`).toLocaleDateString('en-IN', { weekday: 'narrow' }),
      dateLabel: new Date(`${iso}T12:00:00`).toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'short' }),
      value: store.appointments.filter((a) => a.scheduled_on === iso && a.status !== 'cancelled').length,
      today: iso === t,
    };
  }), [store.appointments, t]);

  const revenueDelta = prev.collected ? (totals.collected - prev.collected) / prev.collected : null;
  const collectedRate = totals.billed ? Math.round((totals.collected / totals.billed) * 100) : 0;

  // Check-in is the same server-confirmed move the queue uses (schema 42): the database decides it, and the
  // refusal is said on the row that was pressed.
  async function setStatus(appt, status, label) {
    try {
      await store.setAppointmentStatus(appt, { status });
      toast.success(`${store.patients.find((p) => p.id === appt.patient_id)?.full_name ?? 'Patient'} · ${label}`);
    } catch (e) { toast.error(e.message ?? 'Could not update the appointment.'); }
  }

  const patientOf = (id) => store.patients.find((p) => p.id === id);
  const doctorOf = (id) => store.doctors.find((d) => d.id === id);

  return (
    <div className="page stack" style={{ gap: 16 }}>
      {/* day overview */}
      <div className="page-head">
        <div style={{ flex: 1, minWidth: 220 }}>
          <span className="eyebrow">{formatDate(t, { weekday: true })} · {monthLabel(month)}</span>
          <h2>Today's clinic</h2>
          <div className="sub">
            {queue.length ? `${queue.length} patient${queue.length > 1 ? 's' : ''} still to be seen` : 'The queue is clear.'}
            {recalls.length ? ` · ${recalls.length} follow-up${recalls.length > 1 ? 's' : ''} due this week` : ''}
            {canSeeMoney && duesCount ? ` · ${duesCount} invoice${duesCount > 1 ? 's' : ''} unpaid` : ''}.
          </div>
        </div>
        <div className="row wrap hero-actions" style={{ gap: 8 }}>
          <Button variant="subtle" icon={UserPlus} onClick={() => registerPatient()}>Register patient</Button>
          <Button variant="subtle" icon={CalendarPlus} onClick={() => newAppointment()}>Book appointment</Button>
          <Button variant="primary" icon={Ticket} onClick={() => newToken()}>Issue token</Button>
        </div>
      </div>

      {/* KPIs */}
      <div className="grid kpis kpi-compactable">
        <Kpi quiet label="Today’s appointments" value={todayAppts.length} icon={CalendarPlus} meta={`${seenToday} seen · ${queue.length} waiting`} />
        {canSeeMoney ? (
          <>
            <Kpi quiet label="Paid on invoices issued this month" value={formatMoney(totals.collected, { compact: totals.collected >= 100000 })} icon={IndianRupee}
              trend={revenueDelta == null ? null : { dir: revenueDelta >= 0 ? 'up' : 'down', label: `${revenueDelta >= 0 ? '▲' : '▼'} ${Math.abs(Math.round(revenueDelta * 100))}% vs last month` }}
              meta={`${formatMoney(collectedToday, { compact: Math.abs(collectedToday) >= 10000000 })} on invoices issued today`} accent />
            <Kpi quiet label="Outstanding dues" value={formatMoney(dues, { compact: dues >= 100000 })} icon={Wallet} meta={`${duesCount} open invoice${duesCount === 1 ? '' : 's'}`} />
          </>
        ) : (
          <Kpi quiet label="Waiting now" value={waited.length} icon={Users} meta={`${seenToday} seen today`} />
        )}
        <Kpi quiet label="Visits this month" value={totals.visits} icon={Stethoscope} meta={`${totals.newPatients} new patients`} />
      </div>

      {/* live token strip */}
      <Card className="pad token-strip" style={{ background: 'var(--brand-50)', borderColor: 'var(--brand-100)' }}>
        <div className="row wrap" style={{ gap: 14 }}>
          <div className="row" style={{ gap: 9 }}>
            <span className="kpi-icon" style={{ background: 'var(--brand-500)', color: 'var(--brand-on-fill)' }}><Ticket size={16} /></span>
            <div>
              <div className="eyebrow">Token queue</div>
              <div className="small strong">{board.totals.waiting} waiting · {board.totals.serving} in the room · {board.totals.done} done</div>
            </div>
          </div>
          <span className="spacer" />
          {board.rows.filter((r) => r.inRoom.length || r.next).slice(0, 2).map((r) => (
            <div key={r.doctor.id} className="token-doctor row">
              <span className="token-doctor-name small">{r.doctor.full_name.replace(/^Dr\.?\s*/i, 'Dr ')}</span>
              {/* Both people in the room, not just the first — the count above counts them all. */}
              <span className="token-number mono strong small">{r.inRoom.length ? r.inRoom.map((a) => tokenLabel(a.token_no)).join(' · ') : tokenLabel(r.next?.token_no)}</span>
              <Badge tone={r.inRoom.length ? 'accent' : 'warn'}>{r.inRoom.length ? 'In room' : 'Next'}</Badge>
            </div>
          ))}
          <div className="token-strip-actions row wrap" style={{ gap: 6, minWidth: 0 }}>
            <Badge tone="neutral">Avg wait {avgWait == null ? '—' : humanWait(avgWait)}</Badge>
            <Button size="sm" variant="subtle" icon={Volume2} onClick={() => navigate('/app/queue')}>Open queue</Button>
            <Button size="sm" variant="primary" icon={Ticket} onClick={() => newToken()}>Issue token</Button>
          </div>
        </div>
      </Card>

      <div className="split">
        {/* Queue */}
        <div className="stack" style={{ gap: 16 }}>
          <Card>
            <CardHead
              title="Today’s OPD queue" icon={Clock}
              sub={`${waited.length} checked in · ${todayAppts.filter((a) => a.status === 'booked').length} yet to arrive`}
              action={queue.length ? <ViewAll to="/app/appointments">Full calendar</ViewAll> : null}
            />
            <div className="card-body" style={{ paddingTop: 4 }}>
              {todayAppts.length ? (
                <>
                  <PanelList
                    label="Today’s OPD queue"
                    columns={opdColumns}
                    rows={queue}
                    cap={7}
                    rowLabel={(appt) => `Open ${patientOf(appt.patient_id)?.full_name ?? 'patient'}`}
                    href={(appt) => (patientOf(appt.patient_id) ? `/app/patients/${appt.patient_id}` : null)}
                    actions={opdActions}
                    empty={(
                      <EmptyState icon={CheckCircle2} title="Queue is clear" description="Every booked patient has been seen. New walk-ins will appear here the moment reception checks them in." />
                    )}
                  />
                  {seenToday ? (
                    <div className="row tiny muted" style={{ marginTop: 10, gap: 6 }}>
                      <CheckCircle2 size={13} style={{ color: 'var(--success)' }} />
                      {seenToday} completed today{canSeeMoney ? ` · ${formatMoney(collectedToday)} paid on today’s invoices` : ''}
                    </div>
                  ) : null}
                </>
              ) : (
                <EmptyState icon={CalendarPlus} title="No appointments today" description="The day is empty. Book a patient or register a walk-in." action={<Button size="sm" variant="primary" icon={CalendarPlus} onClick={() => newAppointment()}>Book appointment</Button>} />
              )}
            </div>
          </Card>

          {canSeeMoney ? (
          <Card>
            <CardHead title="Revenue vs billed" sub="Last six months · paid amounts grouped by invoice issue month" icon={TrendingUp}
              action={<div className="legend"><span><i className="swatch" style={{ background: 'var(--brand-500)' }} />Paid on invoices</span><span><i className="swatch" style={{ background: 'var(--chart-secondary)' }} />Billed</span></div>} />
            <div className="card-body">
              <TrendChart series={revSeries} valueKey="collected" secondaryKey="billed" height={190} />
              <div className="row wrap" style={{ gap: 18, marginTop: 6 }}>
                <div><span className="eyebrow">Billed</span><div className="strong mono">{formatMoney(totals.billed)}</div></div>
                <div><span className="eyebrow">Paid on invoices</span><div className="strong mono">{formatMoney(totals.collected)}</div></div>
                <div><span className="eyebrow">Paid rate on invoices</span><div className="strong mono">{collectedRate}%</div></div>
                <span className="spacer" />
                <Button size="sm" variant="ghost" icon={ChevronRight} onClick={() => navigate('/app/reports')}>Reports</Button>
              </div>
            </div>
          </Card>
          ) : null}

          {/* Under the chart it describes, folded away. As a paragraph above the KPIs it read as a
              warning about the KPIs, which are the numbers a person actually closes the day on. */}
          {canSeeMoney ? (
            <details className="note-disclosure">
              <summary>How the chart above is counted</summary>
              <p className="small muted">Chart amounts group invoice balances by issue date, not payment date, and a method mix may reflect only the latest method. These are billed figures, not a record of what came into the drawer.</p>
            </details>
          ) : null}

          <div className="grid two">
            <Card>
              <CardHead title="Footfall" sub="Visits per month" icon={Users} />
              <div className="card-body"><Columns series={footfall} height={140} /></div>
            </Card>
            <Card>
              <CardHead title="This week" sub="Booked appointments" icon={CalendarPlus} />
              <div className="card-body"><WeekStrip days={week} /></div>
            </Card>
          </div>
        </div>

        {/* Right rail */}
        <div className="stack" style={{ gap: 16 }}>
          {canReadConsults ? (
          <Card>
            <CardHead
              title="Follow-ups due" icon={BellRing}
              sub={store.profile?.reminders_enabled === false ? 'Hidden in your preferences' : 'Recalls set inside consultations · next 7 days'}
              action={recalls.length ? <><Badge tone="warn">{recalls.length}</Badge><ViewAll to="/app/follow-ups">View all</ViewAll></> : <Badge tone="success">0</Badge>}
            />
            <div className="card-body" style={{ paddingTop: 4 }}>
              <PanelList
                label="Follow-ups due"
                columns={recallColumns}
                rows={recalls}
                cap={5}
                rowLabel={(consultation) => `Open ${patientOf(consultation.patient_id)?.full_name ?? 'patient'}`}
                href={(consultation) => (patientOf(consultation.patient_id) ? `/app/patients/${consultation.patient_id}` : null)}
                empty={(
                  <EmptyState
                    icon={CheckCircle2}
                    title={store.profile?.reminders_enabled === false ? 'Recalls are hidden' : 'Nothing due this week'}
                    description={store.profile?.reminders_enabled === false
                      ? 'Dashboard recall reminders are hidden in your preferences. Follow-ups remain available on the Follow-ups page.'
                      : 'Follow-up dates set during consultations show up here automatically.'}
                  />
                )}
              />
            </div>
          </Card>
          ) : null}

          {canSeeMoney ? (
            <Card>
              <CardHead title="Revenue mix" sub={monthLabel(month)} icon={CreditCard} />
              <div className="card-body">
                <Donut
                  items={cats.map((c) => ({ label: c.category, value: c.amount }))}
                  centerValue={formatMoney(totals.collected, { compact: true })}
                  centerLabel="paid on invoices"
                />
              </div>
            </Card>
          ) : null}

          {canReadConsults && canSeeMoney ? (
          <Card>
            <CardHead title="Doctor performance" sub={monthLabel(month)} icon={Stethoscope}
              action={<Button size="sm" variant="ghost" icon={ChevronRight} onClick={() => navigate('/app/team')}>Team</Button>} />
            <div className="card-body" style={{ paddingTop: 8 }}>
              <BarList
                items={performers.filter((d) => d.role !== 'frontdesk').map((d) => ({
                  label: d.full_name.replace(/^Dr\.?\s*/i, 'Dr '),
                  value: d.collected,
                  color: d.color,
                }))}
                format={(v) => formatMoney(v, { compact: true })}
              />
              <div className="row tiny muted" style={{ marginTop: 12, gap: 6 }}>
                <AlertTriangle size={12} />
                {performers.reduce((s, d) => s + d.noShows, 0)} no-shows this month
              </div>
            </div>
          </Card>
          ) : null}

<Card className="pad feature">
            <div className="row" style={{ gap: 8, marginBottom: 8 }}>
              <span className="kpi-icon"><UserPlus size={15} /></span>
              <strong className="small">Quick register</strong>
            </div>
            <p className="tiny muted" style={{ marginBottom: 10 }}>Walk-in at the desk? Register and book in one flow.</p>
            <div className="stack" style={{ gap: 7 }}>
              <Button size="sm" variant="primary" icon={Ticket} block onClick={() => newToken()}>Issue token</Button>
              <Button size="sm" variant="subtle" icon={UserPlus} block onClick={() => registerPatient()}>New patient</Button>
              <Button size="sm" variant="subtle" icon={CalendarPlus} block onClick={() => newAppointment()}>Book appointment</Button>
              {canSeeMoney ? <Button size="sm" variant="ghost" icon={CreditCard} block onClick={() => navigate('/app/billing/new')}>Raise invoice</Button> : null}
            </div>
          </Card>
        </div>
      </div>


    </div>
  );
}
