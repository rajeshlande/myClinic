import { useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import {
  CheckCircle2, Clock, CreditCard, HandCoins, LogIn, MessageSquare, PlayCircle, RotateCcw, Ticket, Timer, UserPlus, UserX, Users, Volume2, ChevronLeft, ChevronRight,
} from 'lucide-react';
import { useStore } from '../lib/store.jsx';
import { can } from '../lib/permissions.js';
import { useToast, Avatar, Badge, Card, CardHead, EmptyState, Kpi, Modal, Segmented } from '../components/ui.jsx';
import { useKit } from '../components/uikit/KitContext.jsx';
import { useWorkspaceNavigation } from '../lib/workspace-navigation.js';
import { useStartConsultation } from '../lib/consultation-navigation.js';
import CollectPayment from '../components/CollectPayment.jsx';
import MessageSheet from '../components/MessageSheet.jsx';
import { tokenMessage } from '../lib/messages.mjs';
import { appointmentInvoiceState, attendanceCounts, attendanceOf, arrivalPatch, noShowPatch } from '../lib/token-policy.mjs';
import { AttendanceBadge, AttendanceSummary, MissedTokens, PriorityBadge, attendanceActionsFor } from '../components/TokenAttendance.jsx';
import { PanelList } from '../components/lists/PanelList.jsx';
import { RecordList } from '../components/lists/RecordList.jsx';
import { RowMenu } from '../components/lists/RowMenu.jsx';
import {
  addDays, averageWait, canCallNext, formatDate, formatMoney, formatTime, humanWait, invoiceBalance, nextTokenNo, queueBoard, relativeDay, roomFullMessage, tokenLabel, today, waitedMinutes,
} from '../lib/logic.mjs';

export default function Queue() {
  const { Button } = useKit();
  const store = useStore();
  const toast = useToast();
  const navigate = useNavigate();
  const [doctorId, setDoctorId] = useState('all');
  const [date, setDate] = useState(today());
  const { registerPatient, newToken } = useWorkspaceNavigation();
  const startConsultation = useStartConsultation();
  const canWriteConsults = can(store.role ?? 'owner', 'consultation:write');
  const [payFor, setPayFor] = useState(null);
  const [msgFor, setMsgFor] = useState(null); // { patient, message }
  const [displayOpen, setDisplayOpen] = useState(false);
  const [feeFor, setFeeFor] = useState(null);
  const isToday = date === today();
  const selectedAppointments = useMemo(() => store.appointments.filter((a) => doctorId === 'all' || a.doctor_id === doctorId), [store.appointments, doctorId]);

  const board = useMemo(
    () => queueBoard({ appointments: store.appointments, patients: store.patients, doctors: store.doctors, iso: date, doctorId }),
    [store.appointments, store.patients, store.doctors, date, doctorId],
  );
  const avg = useMemo(() => averageWait(store.consultations, selectedAppointments, date), [store.consultations, selectedAppointments, date]);
  const counts = useMemo(() => attendanceCounts(selectedAppointments, date), [selectedAppointments, date]);
  const patientOf = (id) => store.patients.find((p) => p.id === id);
  const doctorOf = (id) => store.doctors.find((d) => d.id === id);
  const issueToday = (id) => {
    if (date !== today()) { toast.error('Switch to today before issuing a token.'); return; }
    newToken({ doctor_id: id });
  };

  // The billing step as data, so the same intent can be an inline button or a menu item.
  const billingIntent = (appt) => {
    const result = appointmentInvoiceState(appt, store.invoices);
    if (result.kind === 'ambiguous') return { key: 'review', label: 'Review billing', icon: CreditCard, run: () => navigate('/app/billing') };
    if (result.kind === 'one') {
      const balance = invoiceBalance(result.invoice);
      return balance > 0
        ? { key: 'collect', label: `Collect ${formatMoney(balance)}`, icon: HandCoins, run: () => setPayFor(result.invoice) }
        : { key: 'view', label: 'View invoice', icon: CreditCard, run: () => navigate(`/invoice/${result.invoice.id}`) };
    }
    return { key: 'bill', label: 'Bill', icon: CreditCard, run: () => setFeeFor(appt) };
  };

  const billingAction = (appt, variant = 'ghost') => {
    const intent = billingIntent(appt);
    return <Button size="sm" variant={variant} icon={intent.icon} onClick={intent.run}>{intent.label}</Button>;
  };

  async function setStatus(appt, status, message) {
    if (appt?.scheduled_on !== today() || !isToday) { toast.error('Historical or future queue records are read-only.'); return; }
    try {
      await store.update('appointments', appt.id, { status });
      toast.success(message);
    } catch (e) { toast.error(e.message ?? 'Could not update the queue.'); }
  }

  // Re-check this tab's current state and serialize its calls per doctor. Token issuance is the server's; the
  // attendance/status writes below are still refused in live mode, and the banner says exactly that.
  const storeRef = useRef(store);
  storeRef.current = store;
  const callingRef = useRef(new Set());

  const callIn = async (row, appt = row.next) => {
    if (!appt || !isToday || appt.scheduled_on !== today() || callingRef.current.has(row.doctor.id)) return;
    const fresh = queueBoard({
      appointments: storeRef.current.appointments,
      patients: storeRef.current.patients,
      doctors: storeRef.current.doctors,
      iso: date, doctorId: row.doctor.id,
    });
    const live = fresh.rows[0];
    const current = live?.waiting.find((a) => a.id === appt.id && a.status === 'checked-in');
    if (!current) { toast.error('This token is no longer waiting. Refresh the queue before calling.'); return; }
    if (!live || !canCallNext(live.inRoom)) {
      toast.error(roomFullMessage(live?.inRoom ?? []));
      return;
    }
    callingRef.current.add(row.doctor.id);
    try {
      const name = storeRef.current.patients.find((p) => p.id === appt.patient_id)?.full_name ?? 'patient';
      await setStatus(current, 'in-consult', `${tokenLabel(appt.token_no)} · ${name} — called in.`);
    } finally {
      callingRef.current.delete(row.doctor.id);
    }
  };

  const markDone = (appt) => {
    if (!appt) return;
    setStatus(appt, 'completed', `${tokenLabel(appt.token_no)} completed.`);
  };

  /* v1.35.4 — attendance. Every path below updates the *existing* appointment;
     none of them writes a new token number. A no-show used to vanish from the
     board, which is exactly what made the desk issue a second token. */
  const hhmm = (d = new Date()) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;

  async function applyPatch(appt, patch, message) {
    if (appt?.scheduled_on !== today() || !isToday) { toast.error('Historical or future queue records are read-only.'); return; }
    try {
      await store.update('appointments', appt.id, patch);
      toast.success(message);
    } catch (e) { toast.error(e.message ?? 'Could not update this token.'); }
  }

  function markArrived(appt) {
    const now = new Date();
    try {
      const patch = arrivalPatch(appt, { at: hhmm(now), nowMinutes: now.getHours() * 60 + now.getMinutes() });
      const late = patch.notes.includes('Arrived late');
      applyPatch(appt, patch, late
        ? `${tokenLabel(appt.token_no)} arrived late — back in the queue.`
        : `${tokenLabel(appt.token_no)} is at the desk.`);
    } catch (e) { toast.error(e.message ?? 'Could not record arrival.'); }
  }

  function markArrivedLate(appt) {
    try { applyPatch(appt, arrivalPatch(appt, { at: hhmm(), forceLate: true }),
      `${tokenLabel(appt.token_no)} is back in the queue — marked arrived late.`); }
    catch (e) { toast.error(e.message ?? 'Could not record arrival.'); }
  }

  function markNoShow(appt) {
    applyPatch(appt, noShowPatch(),
      `${tokenLabel(appt.token_no)} marked as no show — restore it with Arrived late, not a new token.`);
  }

  /**
   * One inline action per row — the next step of the visit — and everything else
   * behind ⋯. Two labelled buttons plus the menu measured 283px in a 1062px table
   * (27% of the row), and marking someone absent is not a thing to put under the
   * thumb next to "Call in": destructive and rare actions belong in the menu.
   */
  const queueActions = (appt, doctorRow) => {
    const { canArrive, canReinstate, canMiss } = attendanceActionsFor(appt);
    const items = [];
    if (appt.status === 'checked-in') items.push({ key: 'call-in', label: 'Call in', icon: PlayCircle, primary: true, run: () => callIn(doctorRow, appt) });
    if (appt.status === 'in-consult' && canWriteConsults) items.push({ key: 'consult', label: 'Consult', icon: PlayCircle, primary: true, run: () => startConsultation({ appointment: appt }) });
    if (canArrive) items.push({ key: 'arrived', label: 'Arrived', icon: LogIn, primary: true, run: () => markArrived(appt) });
    if (appt.status === 'completed') items.push({ ...billingIntent(appt), primary: true, always: true });
    if (canReinstate) items.push({ key: 'arrived-late', label: 'Arrived late', icon: RotateCcw, run: () => markArrivedLate(appt) });
    if (canMiss) items.push({ key: 'no-show', label: 'No show', icon: UserX, danger: true, run: () => markNoShow(appt) });
    if (appt.token_no) {
      items.push({
        key: 'whatsapp', label: 'Send token', icon: MessageSquare,
        disabled: ['completed', 'no-show'].includes(appt.status),
        run: () => setMsgFor({ patient: patientOf(appt.patient_id), message: tokenMessage({ clinic: store.clinic, doctor: doctorRow.doctor, patient: patientOf(appt.patient_id), appointment: appt, ahead: null, etaMinutes: null, at: '' }) }),
      });
    }

    const inline = items.filter((item) => item.primary).slice(0, 1);
    const menu = items.filter((item) => !inline.includes(item));
    return [
      ...inline.map((item) => (
        <Button key={item.key} size="sm" variant="subtle" icon={item.icon} disabled={!isToday && !item.always} onClick={item.run}>
          {item.label}
        </Button>
      )),
      menu.length
        ? <RowMenu key="menu" label={`More actions for ${tokenLabel(appt.token_no)}`} items={menu.map((item) => ({ ...item, onSelect: item.run, disabled: item.disabled || (!isToday && !item.always) }))} />
        : null,
    ].filter(Boolean);
  };

  // Both secondary lists use the same columns the token table does, at panel size: the
  // token number, who it is, and what the desk can do about it.
  const upNextColumns = [
    {
      key: 'token', header: 'Token', priority: 1, width: 'var(--col-status)', card: 'trailing',
      render: (appt) => <span className="mono strong">{tokenLabel(appt.token_no)}</span>,
    },
    {
      key: 'patient', header: 'Patient', priority: 1, card: 'title',
      render: (appt) => (
        <>
          <span>{patientOf(appt.patient_id)?.full_name ?? 'Patient'}</span>
          {/* The attendance and priority chips live in the sub-line: in a panel this narrow
              a third column becomes a labelled field of its own and doubles the row's
              height, and every row here is waiting by definition. */}
          <span className="record-sub row wrap" style={{ gap: 4 }}>
            <span>{[['checked-in', 'in-consult'].includes(appt.status) ? `waiting ${humanWait(waitedMinutes(appt))}` : 'not here yet', appt.kind].filter(Boolean).join(' · ')}</span>
            <AttendanceBadge appt={appt} /><PriorityBadge appt={appt} />
          </span>
        </>
      ),
    },
  ];

  const completedColumns = [
    {
      key: 'token', header: 'Token', priority: 1, width: 'var(--col-status)', card: 'trailing',
      render: (appt) => <span className="mono strong">{tokenLabel(appt.token_no)}</span>,
    },
    {
      key: 'patient', header: 'Patient', priority: 1, card: 'title',
      render: (appt) => (
        <>
          <span>{patientOf(appt.patient_id)?.full_name ?? 'Patient'}</span>
          <span className="record-sub">{[doctorOf(appt.doctor_id)?.full_name, formatTime(appt.scheduled_at), appt.kind].filter(Boolean).join(' · ')}</span>
        </>
      ),
    },
  ];

  const queueColumns = [
    {
      key: 'token', header: 'Token', priority: 1, width: 'var(--col-status)', card: 'trailing',
      render: (appt) => <span className="mono strong">{tokenLabel(appt.token_no)}</span>,
    },
    {
      key: 'patient', header: 'Patient', priority: 1, card: 'title',
      render: (appt) => {
        const patient = patientOf(appt.patient_id);
        const meta = [patient?.code, patient?.phone].filter(Boolean).join(' · ');
        return (
          <>
            <span>{patient?.full_name ?? 'Patient'}</span>
            {meta ? <span className="record-sub">{meta}</span> : null}
          </>
        );
      },
    },
    {
      key: 'visit', header: 'Visit', priority: 3, width: 190,
      render: (appt) => (
        <>
          <span>{appt.kind}</span>
          {appt.reason ? <span className="record-sub">{appt.reason}</span> : null}
        </>
      ),
    },
    { key: 'scheduled', header: 'Scheduled', priority: 2, width: 112, render: (appt) => <span className="mono">{formatTime(appt.scheduled_at)}</span> },
    {
      key: 'waiting', header: 'Waiting', priority: 1, numeric: true, width: 84,
      render: (appt) => {
        if (!['checked-in', 'in-consult'].includes(appt.status)) return null;
        const wait = humanWait(waitedMinutes(appt));
        return wait === '—' ? null : wait; // a card leaves the field out rather than print a dash
      },
    },
    {
      key: 'status', header: 'Status', priority: 1, width: 148,
      render: (appt) => <span className="row wrap" style={{ gap: 4 }}><AttendanceBadge appt={appt} /><PriorityBadge appt={appt} /></span>,
    },
  ];

  const rowTokens = (row) => [...row.waiting, ...row.booked, ...row.completed, ...row.missed];

  return (
    <div className="page stack" style={{ gap: 16 }}>
      <div className="page-head no-print">
        <div style={{ flex: 1, minWidth: 200 }}>
          <h2>Token queue</h2>
          <div className="sub">Front desk issues a number, the doctor calls it in — no appointment needed for walk-ins</div>
        </div>
        <div className="row wrap hero-actions" style={{ gap: 8 }}>
          <Button variant="subtle" icon={Volume2} onClick={() => setDisplayOpen(true)}>Display</Button>
          <Button variant="subtle" icon={UserPlus} onClick={() => registerPatient({ flow: 'token-workspace', defaults: { doctor_id: doctorId !== 'all' ? doctorId : undefined }, returnTo: '/app/queue' })}>Register</Button>
          <Button variant="primary" icon={Ticket} disabled={!isToday} onClick={() => issueToday(doctorId !== 'all' ? doctorId : undefined)}>Issue token</Button>
        </div>
      </div>

      <div className="row wrap no-print" style={{ gap: 10 }}>
        <div className="row" style={{ gap: 4 }}>
          <Button size="sm" variant="ghost" icon={ChevronLeft} onClick={() => setDate(addDays(date, -1))} aria-label="Previous day" />
          <div style={{ textAlign: 'center', minWidth: 120 }}>
            <div className="small strong">{relativeDay(date)}</div>
            <div className="tiny faint">{formatDate(date)}</div>
          </div>
          <Button size="sm" variant="ghost" icon={ChevronRight} onClick={() => setDate(addDays(date, 1))} aria-label="Next day" />
          {date !== today() ? <Button size="sm" variant="subtle" onClick={() => setDate(today())}>Today</Button> : null}
        </div>
        <span className="spacer" />
        <Segmented
          value={doctorId} onChange={setDoctorId} ariaLabel="Filter by doctor"
          options={[{ value: 'all', label: 'All doctors' }, ...store.doctors.filter((d) => d.role !== 'frontdesk').map((d) => ({ value: d.id, label: d.full_name.replace(/^Dr\.?\s*/i, 'Dr ') }))]}
        />
      </div>

      {!isToday ? <p role="status" className="small muted">This is a historical or future queue. Attendance actions and token issuance are available only for today.</p> : null}
      {store.mode === 'live' ? <div role="status" className="small" style={{ padding: 10, background: 'var(--warn-bg)', color: 'var(--warn-ink)' }}>Issuing a token is saved by the server, so another device sees it as soon as it refreshes — there is no live push. <strong>Called in, arrived, completed and no-show are not server-confirmed yet</strong>, so those are refused. <Button size="sm" variant="subtle" onClick={() => store.refresh()}>Refresh clinic data</Button></div> : null}
      <div className="grid kpis kpi-compactable queue-summary no-print">
        <Kpi quiet label="Tokens issued" value={board.totals.issued} icon={Ticket} meta={`${board.totals.done} completed`} accent />
        <Kpi quiet label="Waiting now" value={board.totals.waiting} icon={Users} meta={`${board.totals.serving} in the room`} />
        <Kpi quiet label="Average wait" value={avg == null ? '—' : humanWait(avg)} icon={Timer} meta="arrival → called; unavailable without timestamps" />
        <Kpi quiet label={store.mode === 'live' ? 'Next number not assigned' : 'Next to issue (demo)'} value={store.mode === 'live' ? '—' : tokenLabel(nextTokenNo(store.appointments, doctorId === 'all' ? store.doctors[0]?.id : doctorId, date))} icon={Clock} meta={doctorId === 'all' ? store.doctors.find((d) => d.role !== 'frontdesk')?.full_name ?? '' : doctorOf(doctorId)?.full_name ?? ''} />
      </div>

      <AttendanceSummary counts={counts} />

      {board.rows.length ? board.rows.map((row) => (
        <Card key={row.doctor.id} className="no-break">
          <CardHead
            className="queue-doctor-head"
            title={row.doctor.full_name} icon={Ticket}
            sub={`${row.doctor.specialty} · ${store.mode === 'live' ? 'next number not assigned' : `next demo token ${tokenLabel(row.nextToken)}`} · ${row.issued} issued for this day`}
            action={<div className="row wrap no-print queue-doctor-counts" style={{ gap: 6 }}>
              <Badge tone={row.waiting.length ? 'warn' : 'success'}>{row.waiting.length} waiting</Badge>
              {row.notArrived ? <Badge tone="info">{row.notArrived} not arrived</Badge> : null}
              {row.missed.length ? <Badge tone="danger">{row.missed.length} no show</Badge> : null}
              <Badge tone="neutral">{row.done} done</Badge>
            </div>}
          />
          <div className="card-body stack" style={{ gap: 12, paddingTop: 12 }}>
            {/* now serving + next up */}
            <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(260px, 100%), 1fr))', gap: 10 }}>
              <div className={`card pad-sm ${row.roomCount ? 'tinted' : 'subtle'}`}>
                <div className="row" style={{ gap: 8, marginBottom: 6 }}>
                  <span className="eyebrow">Now in the room</span>
                  <span className="spacer" />
                  <Badge tone={row.canCallNext ? 'neutral' : 'warn'} aria-label={`${row.roomCount} of ${row.roomLimit} seats in the room`}>{row.roomCount} / {row.roomLimit}</Badge>
                </div>
                {row.seats.length ? (
                  <div className="stack" style={{ gap: 10 }}>
                    {row.seats.map((seat) => (
                      /* One seat = one patient's information + that patient's own
                         Consult and Done. Nothing is shared between the seats. */
                      <div
                        key={seat.appt.id}
                        className="stack"
                        style={{ gap: 6, ...(seat.primary ? {} : { borderTop: '1px dashed var(--border)', paddingTop: 9 }) }}
                      >
                        <div className="row" style={{ gap: seat.primary ? 10 : 8 }}>
                          {seat.primary ? (
                            <span style={{ fontFamily: 'var(--font-display)', fontSize: '1.7rem', fontWeight: 800, letterSpacing: '-0.03em' }}>{seat.token}</span>
                          ) : (
                            <span className="mono tiny strong">{seat.token}</span>
                          )}
                          <div style={{ minWidth: 0, flex: 1 }}>
                            <div className={seat.primary ? 'small strong truncate' : 'tiny strong truncate'}>{patientOf(seat.appt.patient_id)?.full_name}</div>
                            <div className="tiny muted">
                              {seat.primary
                                ? `with ${row.doctor.full_name} · scheduled ${formatTime(seat.appt.scheduled_at)}`
                                : `Wait ${humanWait(waitedMinutes(seat.appt))} · scheduled ${formatTime(seat.appt.scheduled_at)}`}
                            </div>
                          </div>
                          <Badge tone={seat.tone}>{seat.label}</Badge>
                        </div>
                        <div className="row no-print" style={{ gap: 6, flexWrap: 'wrap' }}>
                          {canWriteConsults ? <Button
                            size="sm" variant={seat.primary ? 'primary' : 'subtle'} icon={PlayCircle}
                            aria-label={`Consult ${seat.token}`}
                            disabled={!isToday} onClick={() => startConsultation({ appointment: seat.appt })}
                          >{seat.consultLabel}</Button> : null}
                          <Button
                            size="sm" variant="subtle" icon={CheckCircle2}
                            aria-label={`Mark ${seat.token} done`}
                            disabled={!isToday} onClick={() => markDone(seat.appt)}
                          >{seat.doneLabel}</Button>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="small muted">{row.next ? 'Ready for the next patient.' : 'No one waiting.'}</p>
                )}
                {row.next && row.canCallNext && isToday ? (
                  <div className="row no-print" style={{ gap: 6, marginTop: 10, flexWrap: 'wrap' }}>
                    <Button size="sm" variant={row.roomCount ? 'subtle' : 'primary'} icon={Volume2} onClick={() => callIn(row)}>
                      {row.roomCount ? `Call ${tokenLabel(row.next.token_no)} in` : `Call ${tokenLabel(row.next.token_no)}`}
                    </Button>
                  </div>
                ) : null}
                {row.next && !row.canCallNext ? <p className="tiny muted" role="status" style={{ marginTop: 8 }}>{row.roomFull}</p> : null}
              </div>

              <div className="card pad-sm subtle">
                <div className="row" style={{ gap: 8, marginBottom: 6 }}>
                  <span className="eyebrow">Up next</span>
                  <span className="spacer" />
                  <Badge tone="info">{row.waiting.length} in queue</Badge>
                </div>
                {row.waiting.length ? (
                  <PanelList
                    label={`Up next for ${row.doctor.full_name}`}
                    columns={upNextColumns}
                    rows={row.waiting}
                    cap={3}
                    rowKey={(appt) => appt.id}
                    rowLabel={(appt) => `Open ${patientOf(appt.patient_id)?.full_name ?? 'patient'}`}
                    href={(appt) => (patientOf(appt.patient_id) ? `/app/patients/${appt.patient_id}` : null)}
                    empty={<p className="small muted">Queue is empty — issue a token when a patient arrives.</p>}
                  />
                ) : <p className="small muted">Queue is empty — issue a token when a patient arrives.</p>}
                <div className="row no-print" style={{ gap: 6, marginTop: 10, flexWrap: 'wrap' }}>
                  {row.next ? (
                    <Button
                      size="sm" variant="subtle" icon={Volume2}
                      disabled={!row.canCallNext || !isToday}
                      title={row.canCallNext ? '' : row.roomFull}
                      aria-label={row.canCallNext ? 'Call next' : `Cannot call next: ${row.roomFull}`}
                      onClick={() => callIn(row)}
                    >Call next</Button>
                  ) : null}
                  <Button size="sm" variant="ghost" icon={Ticket} disabled={!isToday} onClick={() => issueToday(row.doctor.id)}>New token</Button>
                </div>
                {row.next && !row.canCallNext ? <p className="tiny muted" role="status" style={{ marginTop: 6 }}>{row.roomFull}</p> : null}
              </div>
            </div>

            <MissedTokens tokens={row.missed} patientOf={patientOf} onArrivedLate={markArrivedLate} disabled={!isToday} />

            {/* full token table */}
            {row.waiting.length || row.booked.length || row.done || row.missed.length ? (
              <RecordList
                label={`Tokens · ${row.doctor.full_name}`}
                columns={queueColumns}
                rows={rowTokens(row)}
                rowKey={(appt) => appt.id}
                rowLabel={(appt) => {
                  const patient = patientOf(appt.patient_id);
                  const wait = ['checked-in', 'in-consult'].includes(appt.status) ? `, waiting ${humanWait(waitedMinutes(appt))}` : '';
                  return `Token ${tokenLabel(appt.token_no)}, ${patient?.full_name ?? 'patient'}, ${attendanceOf(appt).label}${wait}`;
                }}
                href={(appt) => {
                  const patient = patientOf(appt.patient_id);
                  return patient ? `/app/patients/${patient.id}` : null;
                }}
                actions={(appt) => queueActions(appt, row)}
              />
            ) : (
              <EmptyState
                icon={Ticket} title="No tokens for this doctor yet"
                description="Issue the first token when a patient walks in — booked patients can also be given a number at the desk."
                action={<Button size="sm" variant="primary" icon={Ticket} disabled={!isToday} onClick={() => issueToday(row.doctor.id)}>Issue token</Button>}
              />
            )}
          </div>
        </Card>
      )) : (
        <Card><div className="card-body"><EmptyState icon={Users} title="No doctors configured" description="Add a doctor under Doctors & staff to start issuing tokens." /></div></Card>
      )}

      {/* completed tokens, so the desk can still bill them */}
      <Card className="no-print">
        <CardHead title="Completed tokens" sub="Billing for the selected day" icon={CheckCircle2}
          action={<Badge tone="success">{board.totals.done}</Badge>} />
        <div className="card-body" style={{ paddingTop: 4 }}>
          <PanelList
            label="Completed tokens"
            columns={completedColumns}
            rows={store.appointments
              .filter((a) => a.scheduled_on === date && a.status === 'completed' && a.token_no && (doctorId === 'all' || a.doctor_id === doctorId))
              .sort((a, b) => (a.token_no ?? 0) - (b.token_no ?? 0))}
            cap={6}
            rowKey={(appt) => appt.id}
            rowLabel={(appt) => `Open ${patientOf(appt.patient_id)?.full_name ?? 'patient'}`}
            href={(appt) => (patientOf(appt.patient_id) ? `/app/patients/${appt.patient_id}` : null)}
            actions={(appt) => [billingAction(appt, 'subtle')]}
            empty={<p className="small muted">No completed tokens for this day yet.</p>}
          />
        </div>
      </Card>



      <Modal open={Boolean(feeFor)} onClose={() => setFeeFor(null)} title="Raise the fee" sub={feeFor ? `${tokenLabel(feeFor.token_no)} · ${patientOf(feeFor.patient_id)?.full_name}` : ''}
        footer={<>
          <Button variant="ghost" onClick={() => setFeeFor(null)}>Later</Button>
          <Button variant="primary" icon={CreditCard} onClick={() => { const appt = feeFor; setFeeFor(null); navigate(`/app/billing/new?patient=${encodeURIComponent(appt.patient_id)}&appointment=${encodeURIComponent(appt.id)}`, { state: { returnTo: '/app/queue' } }); }}>Create invoice</Button>
        </>}>
        <p className="small muted">
          Opens an invoice linked to this appointment. Review the patient, doctor, visit type and charges before proceeding. Live billing remains disabled.
        </p>
      </Modal>

      <CollectPayment
        invoice={payFor}
        open={Boolean(payFor)}
        onClose={() => setPayFor(null)}
        onDone={() => setPayFor(null)}
      />

      <Modal open={displayOpen} onClose={() => setDisplayOpen(false)} overlayClassName="waiting-display-overlay" title="Waiting-room display" sub="Show this on the lounge TV or a tablet at reception">
        <WaitingDisplay board={board} />
      </Modal>

      <MessageSheet
        open={Boolean(msgFor)}
        onClose={() => setMsgFor(null)}
        patient={msgFor?.patient}
        message={msgFor?.message}
      />
    </div>
  );
}

export function WaitingDisplay({ board }) {
  // Numbers are allocated per doctor, so the same number can belong to more
  // than one patient. This screen never instructs anyone to proceed on its own.
  const called = [...new Set(board.rows.flatMap((row) => row.seats.map((seat) => seat.appt.token_no)).filter((no) => no != null))];
  return (
    <div className="stack" style={{ gap: 10 }}>
      <div className="center card pad-sm tinted">
        <span className="eyebrow">Called by staff</span>
        {called.length ? called.map((no) => (
          <div key={no} style={{ fontFamily: 'var(--font-display)', fontSize: '2rem', fontWeight: 800 }}>{tokenLabel(no)}</div>
        )) : <div className="small muted">No token called</div>}
      </div>
      <div className="center card pad-sm subtle">
        <span className="eyebrow">Please wait for staff</span>
        <div className="small muted">Token numbers can be shared. Wait until staff call you personally.</div>
      </div>
      <p className="tiny faint center">This display is not automatically synchronized across devices. Refresh clinic data at the desk.</p>
    </div>
  );
}
