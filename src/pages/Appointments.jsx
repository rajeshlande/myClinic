import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import {
  CalendarDays, CalendarPlus, CheckCircle2, ChevronLeft, ChevronRight, LayoutGrid, List, LogIn, MessageSquare, Pencil, PlayCircle, RotateCcw, Search, UserX, X,
} from 'lucide-react';
import { useStore } from '../lib/store.jsx';
import { can } from '../lib/permissions.js';
import { useToast, Avatar, Badge, Card, CardHead, EmptyState, IconButton, Modal, SearchInput, Segmented, Tabs } from '../components/ui.jsx';
import { useKit } from '../components/uikit/KitContext.jsx';
import { useWorkspaceNavigation } from '../lib/workspace-navigation.js';
import { useStartConsultation } from '../lib/consultation-navigation.js';
import { DayBoard, WeekGrid } from '../components/DayBoard.jsx';
import { RecordList } from '../components/lists/RecordList.jsx';
import { RowMenu } from '../components/lists/RowMenu.jsx';
import MessageSheet from '../components/MessageSheet.jsx';
import { appointmentMessage } from '../lib/messages.mjs';
import {
  addDays, appointmentMatchesQuery, appointmentsForDate, formatDate, formatSlotRange, relativeDay,
  statusMeta, today,
} from '../lib/logic.mjs';
import { LIVE_STATUSES, appointmentHoursError, buildDayBoard, detectClashes, nowMinutes, suggestNext, weekByDoctor, weekLoad } from '../lib/schedule.mjs';

export default function Appointments() {
  const { Button, Select } = useKit();
  const store = useStore();
  const toast = useToast();
  const storeRef = useRef(store);
  storeRef.current = store;
  const actionRef = useRef(false);
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [date, setDate] = useState(params.get('date') || today());
  const [doctorId, setDoctorId] = useState('all');
  // `?view=list` is a real address, not just a segmented control: the list is the view a
  // front desk keeps open on a second monitor, and the QA gate needs a URL that reaches
  // it without clicking.
  const [view, setView] = useState(params.get('view') === 'list' ? 'list' : 'day');
  const [msgFor, setMsgFor] = useState(null); // { patient, message }
  const [status, setStatus] = useState('all');
  const [query, setQuery] = useState('');
  const { newAppointment, editAppointment } = useWorkspaceNavigation();
  const startConsultation = useStartConsultation();
  const canWriteConsults = can(store.role ?? 'owner', 'consultation:write');
  const [cancelFor, setCancelFor] = useState(null);
  const [lastCleared, setLastCleared] = useState(null);

  useEffect(() => {
    if (params.get('new') === '1') navigate('/app/appointments/new', { replace: true, state: { returnTo: '/app/appointments', defaults: {} } });
  }, [params, navigate]);

  const doctorsShown = useMemo(
    () => (doctorId === 'all' ? store.doctors.filter((d) => d.active !== false) : store.doctors.filter((d) => d.id === doctorId)),
    [store.doctors, doctorId],
  );

  const dayAppts = useMemo(() => appointmentsForDate(store.appointments, date, doctorId), [store.appointments, date, doctorId]);
  const board = useMemo(
    () => buildDayBoard({ doctors: doctorsShown, appointments: store.appointments, iso: date, duration: store.clinic?.slot_minutes ?? 15, clinic: store.clinic }),
    [doctorsShown, store.appointments, date, store.clinic],
  );

  const filtered = useMemo(() => {
    const base = status === 'all' ? dayAppts : dayAppts.filter((a) => status === 'checked-in' ? LIVE_STATUSES.includes(a.status) : a.status === status);
    return base.filter((a) => appointmentMatchesQuery(a, store.patients, query));
  }, [dayAppts, status, query, store.patients]);

  // Patient joined onto each appointment once, so the board and list share it.
  const decorated = useMemo(() => store.appointments.map((a) => ({
    ...a,
    patient: store.patients.find((p) => p.id === a.patient_id) ?? null,
  })), [store.appointments, store.patients]);

  const patientOf = (id) => store.patients.find((p) => p.id === id);
  const doctorOf = (id) => store.doctors.find((d) => d.id === id);
  const nextFree = useMemo(
    () => date < today() ? null : suggestNext({ doctors: doctorsShown, appointments: store.appointments, iso: date, duration: store.clinic?.slot_minutes ?? 15, from: nowMinutes(date), clinic: store.clinic }),
    [doctorsShown, store.appointments, date, store.clinic],
  );

  const week = useMemo(() => weekLoad({ doctors: doctorsShown, appointments: store.appointments, startIso: addDays(date, -3), clinic: store.clinic }),
    [doctorsShown, store.appointments, date, store.clinic]);
  const weekRows = useMemo(() => weekByDoctor({ doctors: doctorsShown, appointments: store.appointments, startIso: addDays(date, -3), clinic: store.clinic }),
    [doctorsShown, store.appointments, date, store.clinic]);

  async function setApptStatus(appt, next, label) {
    if (actionRef.current) return;
    const current = storeRef.current.appointments.find((a) => a.id === appt.id);
    if (!current || current.status !== 'booked' || current.scheduled_on !== today() || !['checked-in', 'no-show'].includes(next)) {
      toast.error('Attendance can only be updated for today’s booked appointments.'); return;
    }
    actionRef.current = true;
    try {
      await storeRef.current.update('appointments', current.id, { status: next });
      setLastCleared(next === 'no-show' ? { ...current, clearedStatus: next, from: current.status } : null);
      toast.success(label);
    } catch (e) { toast.error(e.message ?? 'Could not update.'); }
    finally { actionRef.current = false; }
  }

  async function undoStatus(appt) {
    if (actionRef.current) return;
    const fresh = storeRef.current;
    const current = fresh.appointments.find((a) => a.id === appt.id);
    if (!current || !['cancelled', 'no-show'].includes(current.status) || (appt.clearedStatus && current.status !== appt.clearedStatus) || current.scheduled_on < today()) {
      toast.error('This appointment cannot be restored. Review the current record.'); return;
    }
    if (detectClashes(fresh.appointments, current).length) {
      toast.error('The slot is now occupied. Book a different slot instead of restoring this appointment.'); return;
    }
    const doctor = fresh.doctors.find((d) => d.id === current.doctor_id && d.active !== false);
    const hoursError = appointmentHoursError({ doctor, clinic: fresh.clinic, iso: current.scheduled_on, start: String(current.scheduled_at ?? '').slice(0, 5), duration: current.duration_minutes });
    if (hoursError) { toast.error('The appointment is outside current working hours. Book a different slot.'); return; }
    actionRef.current = true;
    try {
      await fresh.update('appointments', current.id, { status: appt.from ?? 'booked' });
      setLastCleared(null);
      toast.info('Appointment restored.');
    } catch (e) { toast.error(e.message ?? 'Could not update.'); }
    finally { actionRef.current = false; }
  }

  async function confirmCancel() {
    if (!cancelFor || actionRef.current) return;
    const current = storeRef.current.appointments.find((a) => a.id === cancelFor.id);
    if (!current || current.scheduled_on < today() || ['cancelled', 'completed'].includes(current.status)) {
      toast.error('This appointment cannot be cancelled. Review the current record.'); return;
    }
    actionRef.current = true;
    try {
      await storeRef.current.update('appointments', current.id, { status: 'cancelled' });
      setLastCleared({ ...current, clearedStatus: 'cancelled', from: current.status });
      toast.info('Appointment cancelled.');
      setCancelFor(null);
    } catch (e) { toast.error(e.message ?? 'Could not cancel.'); }
    finally { actionRef.current = false; }
  }

  const openNew = (slot, doctor) => {
    newAppointment({ scheduled_on: date, scheduled_at: slot ?? nextFree?.time ?? '', doctor_id: doctor ?? nextFree?.doctor_id ?? (doctorId !== 'all' ? doctorId : doctorsShown[0]?.id ?? ''), duration_minutes: store.clinic?.slot_minutes ?? 15 });
  };

  // One day is read in time order, so this list offers no sort control at all: the
  // shortlist of orders that would make sense here is empty.
  const listRows = useMemo(
    () => [...filtered].sort((a, b) => String(a.scheduled_at ?? '').localeCompare(String(b.scheduled_at ?? ''))),
    [filtered],
  );

  const columns = [
    {
      key: 'time', header: 'Time', priority: 1, width: 76,
      render: (appt) => <span className="mono" title={formatSlotRange(appt.scheduled_at, appt.duration_minutes ?? 15)}>{String(appt.scheduled_at ?? '').slice(0, 5)}</span>,
    },
    {
      // The reason is what the doctor reads first; the type and the doctor fold in here
      // once their own columns stop fitting.
      key: 'patient', header: 'Patient', priority: 1, card: 'title',
      render: (appt, context) => {
        const meta = [
          appt.reason || 'no reason noted',
          context?.has('kind') ? null : appt.kind,
          context?.has('doctor') ? null : doctorOf(appt.doctor_id)?.full_name,
        ].filter(Boolean).join(' · ');
        return (
          <>
            <span>{patientOf(appt.patient_id)?.full_name ?? 'Patient'}</span>
            <span className="record-sub">{meta}</span>
          </>
        );
      },
    },
    { key: 'kind', header: 'Visit type', priority: 2, width: 150, render: (appt) => appt.kind },
    { key: 'doctor', header: 'Doctor', priority: 2, width: 160, render: (appt) => doctorOf(appt.doctor_id)?.full_name ?? null },
    {
      key: 'status', header: 'Status', priority: 1, width: 110,
      render: (appt) => {
        const meta = statusMeta(appt.status);
        return <Badge tone={meta.tone}>{meta.label}</Badge>;
      },
    },
  ];

  /** The row's next step, inline. Everything else is one disclosure away. */
  const rowActions = (appt) => {
    const todayAction = appt.scheduled_on === today();
    const inline = [
      appt.status === 'booked' ? (
        <Button key="checkin" size="sm" variant="subtle" icon={LogIn} disabled={!todayAction} onClick={() => setApptStatus(appt, 'checked-in', 'Patient checked in.')}>Check in</Button>
      ) : null,
      canWriteConsults && appt.status === 'checked-in' && todayAction ? (
        <Button key="start" size="sm" variant="primary" icon={PlayCircle} onClick={() => startConsultation({ appointment: appt })}>Start</Button>
      ) : null,
      canWriteConsults && appt.status === 'in-consult' && todayAction ? (
        <Button key="notes" size="sm" variant="primary" icon={CheckCircle2} onClick={() => startConsultation({ appointment: appt })}>Write notes</Button>
      ) : null,
      appt.status === 'completed' ? (
        <Button key="chart" size="sm" variant="subtle" onClick={() => navigate(`/app/patients/${appt.patient_id}`)}>Chart</Button>
      ) : null,
      ['cancelled', 'no-show'].includes(appt.status) ? (
        <Button key="undo" size="sm" variant="ghost" icon={RotateCcw} disabled={appt.scheduled_on < today()} onClick={() => undoStatus(appt)}>Undo</Button>
      ) : null,
    ].filter(Boolean);

    const patient = patientOf(appt.patient_id);
    const doctor = doctorOf(appt.doctor_id);
    const rest = [
      {
        key: 'reschedule', label: 'Reschedule', icon: Pencil,
        onSelect: () => editAppointment(appt.id),
        hidden: appt.status !== 'booked',
        disabled: appt.scheduled_on < today(),
      },
      {
        key: 'noshow', label: 'Mark no-show', icon: UserX,
        onSelect: () => setApptStatus(appt, 'no-show', 'Marked as a no-show.'),
        hidden: appt.status !== 'booked',
        disabled: !todayAction,
      },
      {
        key: 'cancel', label: 'Cancel & release slot', icon: X, danger: true,
        onSelect: () => setCancelFor(appt),
        hidden: appt.status !== 'no-show',
        disabled: appt.scheduled_on < today(),
      },
      {
        key: 'whatsapp', label: 'Send on WhatsApp', icon: MessageSquare,
        onSelect: () => setMsgFor({
          patient, message: appointmentMessage({ clinic: store.clinic, doctor, patient, appointment: appt }),
        }),
      },
    ];

    return [
      ...inline.slice(0, 1),
      <RowMenu key="more" label={`More actions for ${patient?.full_name ?? 'this appointment'}`} items={rest} />,
    ];
  };

  return (
    <div className="page stack" style={{ gap: 16 }}>
      {/* ── command bar ─────────────────────────────────────────────── */}
      <div className="sched-bar">
        <div className="row" style={{ gap: 4 }}>
          <IconButton icon={ChevronLeft} label="Previous day" onClick={() => setDate(addDays(date, -1))} />
          <button className="date-pill" onClick={() => setDate(today())} title="Jump to today">
            <span className="strong">{relativeDay(date)}</span>
            <span className="tiny faint">{formatDate(date, { weekday: true })}</span>
          </button>
          <IconButton icon={ChevronRight} label="Next day" onClick={() => setDate(addDays(date, 1))} />
        </div>

        <div className="row wrap appt-cmd-row" style={{ gap: 8 }}>
          <Select value={doctorId} onChange={(e) => setDoctorId(e.target.value)} style={{ minWidth: 148, maxWidth: 200 }} aria-label="Filter by doctor">
            <option value="all">All doctors</option>
            {store.doctors.map((d) => <option key={d.id} value={d.id}>{d.full_name}</option>)}
          </Select>
          <Segmented
            ariaLabel="Appointment view"
            value={view}
            onChange={setView}
            options={[
              { value: 'day', label: 'Day', icon: LayoutGrid },
              { value: 'week', label: 'Week', icon: CalendarDays },
              { value: 'list', label: 'List', icon: List },
            ]}
          />
          <Button variant="primary" icon={CalendarPlus} onClick={() => openNew()}>
            New
          </Button>
        </div>
      </div>

      {/* ── KPI strip ──────────────────────────────────────────────── */}
      <div className="sched-kpis">
        {[
          { id: 'total', label: 'Scheduled', value: board.summary.total, tone: 'neutral', hint: `${board.summary.booked} still to arrive` },
          { id: 'live', label: 'In clinic', value: board.summary.live, tone: 'brand', hint: 'checked in or in consult' },
          { id: 'done', label: 'Completed', value: board.summary.done, tone: 'success', hint: 'notes closed' },
          { id: 'free', label: 'Free slots', value: board.columns.reduce((n, c) => n + c.stats.free, 0), tone: 'warn', hint: `next at ${nextFree?.time ?? '—'}` },
          { id: 'load', label: 'Utilisation', value: `${board.summary.utilization}%`, tone: 'neutral', hint: 'of booked clinic time' },
        ].map((kpi) => (
          <div key={kpi.id} className="kpi-tile">
            <div className="sched-kpi-copy">
              <span className="tiny faint">{kpi.label}</span>
              <span className={`kpi-num tone-${kpi.tone}`}>{kpi.value}</span>
              <span className="tiny faint truncate">{kpi.hint}</span>
            </div>
          </div>
        ))}
      </div>

      {/* ── week strip ─────────────────────────────────────────────── */}
      <div className="weekstrip">
        {week.map((day) => {
          const active = day.iso === date;
          return (
            <button
              key={day.iso} onClick={() => setDate(day.iso)} className={`weekstrip-day ${active ? 'active' : ''} ${day.isToday ? 'today' : ''}`}
              aria-current={active ? 'date' : undefined}
            >
              <span className="tiny faint">{day.weekday}</span>
              <span className="ws-num">{day.day}</span>
              <span className="ws-meter"><span style={{ width: `${Math.min(100, day.utilization)}%` }} /></span>
              <span className="tiny" style={{ color: day.total ? 'var(--brand-600)' : 'var(--faint)' }}>
                {day.columns.length && day.columns.every((c) => c.closed) ? (day.total ? `${day.total} appt · closed` : 'closed') : day.total ? `${day.total} appt` : 'free'}
              </span>
            </button>
          );
        })}
      </div>

      {/* ── filters ────────────────────────────────────────────────── */}
      {view !== 'week' ? (
        <div className="row wrap appt-filters" style={{ gap: 10 }}>
          <Tabs
            ariaLabel="Appointment status"
            value={status} onChange={setStatus}
            tabs={[
              { value: 'all', label: 'All', count: dayAppts.length },
              { value: 'booked', label: 'Booked', count: board.summary.booked },
              { value: 'checked-in', label: 'In clinic', count: board.summary.live },
              { value: 'completed', label: 'Completed', count: board.summary.done },
              { value: 'no-show', label: 'Missed', count: board.summary.missed },
            ]}
          />
          <span className="spacer" />
          <div style={{ width: 'min(280px, 100%)' }}>
            <SearchInput value={query} onChange={setQuery} placeholder="Find a patient in this day" />
          </div>
        </div>
      ) : null}

      {/* ── undo strip ─────────────────────────────────────────────── */}
      {lastCleared && lastCleared.scheduled_on === date ? (
        <div className="undo-strip no-print" role="status">
          <RotateCcw size={14} />
          <span className="small">
            <b>{patientOf(lastCleared.patient_id)?.full_name ?? 'Patient'}</b> {lastCleared.clearedStatus === 'no-show' ? 'marked as a no-show' : 'cancelled'}
            {lastCleared.clearedStatus === 'no-show' ? ' — slot remains reserved until cancelled' : lastCleared.scheduled_at ? ` — ${formatSlotRange(lastCleared.scheduled_at, lastCleared.duration_minutes ?? 15)} was released` : ''}
          </span>
          <span className="spacer" />
          <Button size="sm" variant="subtle" icon={RotateCcw} onClick={() => undoStatus(lastCleared)}>Undo</Button>
          <IconButton icon={X} label="Dismiss" size={13} className="plain sm" onClick={() => setLastCleared(null)} />
        </div>
      ) : null}

      {/* ── views ──────────────────────────────────────────────────── */}
      {view === 'day' && !query && status === 'all' ? (
        <DayBoard
          doctors={doctorsShown}
          appointments={decorated}
          iso={date}
          duration={store.clinic?.slot_minutes ?? 15}
          clinic={store.clinic}
          onNew={openNew}
          onEdit={(a) => editAppointment(a.id)}
          onStatus={setApptStatus}
          onConsult={canWriteConsults ? (a) => startConsultation({ appointment: a }) : null}
          onCancel={(a) => setCancelFor(a)}
          onPatient={(id) => navigate(`/app/patients/${id}`)}
          onMessage={(a) => setMsgFor({
            patient: patientOf(a.patient_id),
            message: appointmentMessage({
              clinic: store.clinic, doctor: doctorOf(a.doctor_id), patient: patientOf(a.patient_id), appointment: a,
            }),
          })}
        />
      ) : null}

      {view === 'week' ? (
        <WeekGrid
          rows={weekRows}
          days={week}
          selectedDoctorId={doctorId === 'all' ? null : doctorId}
          onPick={(iso, docId) => { setDate(iso); setDoctorId(docId); setView('day'); }}
        />
      ) : null}

      {(view === 'list' || view === 'day') && (view === 'list' || query || status !== 'all') ? (
        <RecordList
          label="Appointments"
          className="appt-list-card"
          rows={listRows}
          columns={columns}
          href={(appt) => `/app/patients/${appt.patient_id}`}
          rowLabel={(appt) => `${patientOf(appt.patient_id)?.full_name ?? 'Patient'} at ${String(appt.scheduled_at ?? '').slice(0, 5)}`}
          actions={rowActions}
          empty={(
            <EmptyState
              icon={Search} title="Nothing matches this filter"
              description="Clear the search or switch back to All to see the whole day."
              action={<Button size="sm" variant="subtle" onClick={() => { setQuery(''); setStatus('all'); }}>Clear filters</Button>} />
          )}
        />
      ) : null}

      {/* ── dialogs ────────────────────────────────────────────────── */}


      <MessageSheet
        open={Boolean(msgFor)}
        onClose={() => setMsgFor(null)}
        patient={msgFor?.patient}
        message={msgFor?.message}
      />

      <Modal
        open={Boolean(cancelFor)} onClose={() => setCancelFor(null)} title="Cancel this appointment?"
        footer={(
          <>
            <Button variant="ghost" onClick={() => setCancelFor(null)}>Keep it</Button>
            <Button variant="danger" onClick={confirmCancel}>Cancel appointment</Button>
          </>
        )}
      >
        <p className="small muted">
          {cancelFor ? `${patientOf(cancelFor.patient_id)?.full_name ?? 'This patient'} at ${formatSlotRange(cancelFor.scheduled_at, cancelFor.duration_minutes ?? 15)} will be marked cancelled and the slot released. The record stays in the patient’s history.` : ''}
        </p>
      </Modal>
    </div>
  );
}
