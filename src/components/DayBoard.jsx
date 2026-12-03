import { useMemo } from 'react';
import {
  CalendarPlus, CheckCircle2, Clock, LogIn, MessageSquare, Pencil, PlayCircle, UserX, X,
} from 'lucide-react';
import { Avatar, Badge, Button, Card, CardHead, EmptyState, IconButton } from './ui.jsx';
import { LIVE_STATUSES, buildDayBoard, intervalOf, nowMinutes, time } from '../lib/schedule.mjs';
import { formatSlotRange, statusMeta, today } from '../lib/logic.mjs';

/** Doctor columns use the scheduling engine's interval-aware slots, including
 * blocked continuations and off-grid appointments, rather than inferring free time. */
export function DayBoard({
  doctors, appointments, iso, duration = 15, now = new Date(), clinic = null,
  onNew, onEdit, onStatus, onConsult, onCancel, onPatient, onMessage,
}) {
  const board = useMemo(
    () => buildDayBoard({ doctors, appointments, iso, now, duration, clinic }),
    [doctors, appointments, iso, duration, now, clinic],
  );
  const nowM = nowMinutes(iso, now);

  if (!board.columns.length) {
    return <Card><div className="card-body"><EmptyState title="No doctors configured" description="Add a doctor under Doctors & staff to start booking slots." /></div></Card>;
  }

  return (
    <div className="stack" style={{ gap: 14 }}>
      <div className="day-board-columns">
        {board.columns.map((column) => {
          const firstBooked = column.appointments.find((a) => a.status === 'booked');
          return (
            <Card key={column.doctor.id} className="day-board-column">
              <div className="day-board-heading">
                <Avatar name={column.doctor.full_name} size="sm" tone={column.doctor.color} />
                <div className="day-board-doctor">
                  <h3 id={`schedule-doctor-${column.doctor.id}`} className="truncate">{column.doctor.full_name}</h3>
                  <span className="tiny muted">{column.doctor.specialty || 'General OPD'} · {column.stats.total} booked · {column.stats.free} free</span>
                  <span className="tiny faint">{time(column.open)}–{time(column.close)} · {column.doctor.slot_minutes || 15} min slots</span>
                </div>
                <Button size="sm" variant="subtle" icon={CalendarPlus} disabled={iso < today() || !column.slots.some((slot) => slot.state === 'free')} onClick={() => {
                  const free = column.slots.find((slot) => slot.state === 'free');
                  onNew(free?.time ?? time(column.open), column.doctor.id);
                }}>Add</Button>
              </div>
              <div className="day-board-load" title={`${column.stats.utilisation}% full`}><span style={{ width: `${column.stats.utilisation}%` }} /></div>
              <div className="day-board-slots" role="list" aria-label={`${column.doctor.full_name} schedule`}>
                {column.slots.map((slot) => (
                  <ScheduleSlot key={slot.time} slot={slot} doctor={column.doctor} iso={iso} nowM={nowM}
                    firstBooked={firstBooked?.id} onNew={onNew} onEdit={onEdit} onStatus={onStatus}
                    onConsult={onConsult} onCancel={onCancel} onPatient={onPatient} onMessage={onMessage} />
                ))}
                {!column.slots.length ? <p className="small muted">{column.closed ? `${column.closedReason || 'Closed'} — no slots available.` : 'No scheduled slots for this day.'}</p> : null}
              </div>
              {column.offGrid.length ? (
                <div className="day-board-offgrid" role="list" aria-label={`${column.doctor.full_name} off-grid bookings`}>
                  <span className="tiny faint">Off-grid bookings</span>
                  {column.offGrid.map((appt) => (
                    <ScheduleSlot key={appt.id} slot={{ appointment: appt, time: appt.scheduled_at?.slice(0, 5), start: intervalOf(appt).start }}
                      doctor={column.doctor} iso={iso} nowM={nowM} firstBooked={firstBooked?.id}
                      onNew={onNew} onEdit={onEdit} onStatus={onStatus} onConsult={onConsult}
                      onCancel={onCancel} onPatient={onPatient} onMessage={onMessage} />
                  ))}
                </div>
              ) : null}
            </Card>
          );
        })}
      </div>
      {board.summary.nextFree ? (
        <div className="row wrap" style={{ gap: 8, alignItems: 'center' }}>
          <span className="tiny muted">Next free across the clinic:</span>
          <Button size="sm" variant="subtle" icon={CalendarPlus} onClick={() => onNew(board.summary.nextFree.time, board.summary.nextFree.doctor_id)}>{board.summary.nextFree.time}</Button>
          <span className="tiny faint">· {board.summary.utilization}% of clinic time is booked</span>
        </div>
      ) : null}
    </div>
  );
}

function ScheduleSlot({ slot, doctor, iso, nowM, firstBooked, onNew, onEdit, onStatus, onConsult, onCancel, onPatient, onMessage }) {
  const appt = slot.appointment;
  if (!appt && !slot.free) {
    return <div role="listitem" className="schedule-blocked"><span className="mono">{slot.time}</span><span>Occupied</span></div>;
  }
  if (!appt) {
    return (
      <div role="listitem"><button type="button" className={`schedule-free ${slot.state === 'past' ? 'past' : ''}`}
        disabled={iso < today()} onClick={() => onNew(slot.time, doctor.id)} aria-describedby={`schedule-doctor-${doctor.id}`}>
        <span className="schedule-time mono">{slot.time}</span>
        <span>{slot.state === 'past' ? 'Past — book anyway' : 'Available slot'}</span>
        <span className="schedule-book"><CalendarPlus size={14} /> Book</span>
      </button></div>
    );
  }
  const meta = statusMeta(appt.status);
  const isNow = iso && nowM >= slot.start && nowM < slot.start + intervalOf(appt).duration;
  return (
    <div role="listitem" className={`schedule-appt ${LIVE_STATUSES.includes(appt.status) ? 'live' : ''}`}>
      <div className="schedule-appt-top">
        <Avatar name={appt.patient?.full_name} size="sm" tone={doctor.color} />
        <span className="schedule-time mono" title={formatSlotRange(appt.scheduled_at, appt.duration_minutes ?? 15)}>{slot.time}</span>
        {isNow ? <span className="tiny muted">Now</span> : null}
        <span className="spacer" /><Badge tone={meta.tone}>{meta.label}</Badge>
      </div>
      <button className="schedule-patient" type="button" onClick={() => onPatient(appt.patient_id)}>
        <b>{appt.patient?.full_name ?? 'Patient'}</b>
        <span className="tiny muted">{appt.kind}{appt.reason ? ` · ${appt.reason}` : ''}</span>
      </button>
      <div className="schedule-actions no-print">
        {appt.status === 'booked' ? <Button size="sm" variant={appt.id === firstBooked ? 'primary' : 'subtle'} icon={LogIn} disabled={iso !== today()} onClick={() => onStatus(appt, 'checked-in', 'Patient checked in.')}>Check in</Button> : null}
        {onConsult && iso === today() && appt.status === 'checked-in' ? <Button size="sm" variant="primary" icon={PlayCircle} onClick={() => onConsult(appt)}>Start</Button> : null}
        {onConsult && iso === today() && appt.status === 'in-consult' ? <Button size="sm" variant="primary" icon={CheckCircle2} onClick={() => onConsult(appt)}>Write notes</Button> : null}
        {onConsult && appt.status === 'completed' ? <Button size="sm" variant="subtle" onClick={() => onConsult(appt)}>Open note</Button> : null}
        <span className="spacer" />
        {onMessage ? <IconButton icon={MessageSquare} label="Send on WhatsApp" size={14} className="plain sm" onClick={() => onMessage(appt)} /> : null}
        {appt.status === 'booked' ? <IconButton icon={UserX} label="Mark no-show" size={14} disabled={iso !== today()} className="plain sm" onClick={() => onStatus(appt, 'no-show', 'Marked as a no-show.')} /> : null}
        {appt.status === 'booked' && iso >= today() ? <IconButton icon={Pencil} label="Reschedule" size={14} className="plain sm" onClick={() => onEdit(appt)} /> : null}
        {appt.status !== 'completed' && iso >= today() ? <IconButton icon={X} label="Cancel" size={14} className="plain sm" onClick={() => onCancel(appt)} /> : null}
      </div>
    </div>
  );
}

/**
 * Week view: doctors down the side, days across the top, one load bar per cell.
 * Clicking a cell jumps to that doctor on that day.
 */
export function WeekGrid({ rows, days, onPick, selectedDoctorId }) {
  return (
    <Card>
      <CardHead
        title="Week at a glance"
        sub="Load per doctor per day — click a cell to open that day"
        icon={Clock}
      />
      <div className="card-body" style={{ paddingTop: 8, overflowX: 'auto' }}>
        <table className="week-grid">
          <thead>
            <tr>
              <th style={{ textAlign: 'left' }}>Doctor</th>
              {days.map((d) => (
                <th key={d.iso} className={d.isToday ? 'today' : ''}>
                  <span className="wk-day">{d.weekday}</span>
                  <span className="wk-num">{d.day}</span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map(({ doctor, cells }) => (
              <tr key={doctor.id} className={selectedDoctorId === doctor.id ? 'selected' : ''}>
                <td>
                  <div className="row" style={{ gap: 7 }}>
                    <Avatar name={doctor.full_name} size="sm" tone={doctor.color} />
                    <div style={{ minWidth: 0 }}>
                      <div className="small strong truncate">{doctor.full_name}</div>
                      <div className="tiny faint truncate">{doctor.specialty}</div>
                    </div>
                  </div>
                </td>
                {cells.map((cell) => (
                  <td key={cell.iso}>
                    <button
                      type="button"
                      className={`week-cell ${cell.total ? 'has' : ''}`}
                      onClick={() => onPick(cell.iso, doctor.id)}
                      title={`${cell.total} booked · ${cell.free} free slots`}
                    >
                      <span className="week-count">{cell.total || '—'}</span>
                      <span className="week-bar">
                        <span style={{ width: `${Math.min(100, cell.utilization)}%` }} />
                      </span>
                      <span className="tiny faint">{cell.closed ? 'closed' : cell.free ? `${cell.free} free` : 'full'}</span>
                    </button>
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

