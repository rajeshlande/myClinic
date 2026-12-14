import { useId, useMemo, useRef, useState } from 'react';
import { ArrowLeft, CalendarClock, UserPlus, AlertTriangle, Check, ChevronLeft, ChevronRight, Sparkles, Sun, Sunrise, Sunset, Clock } from 'lucide-react';
import { useStore } from '../lib/store.jsx';
import { useWorkspaceGuard } from '../lib/use-workspace-guard.js';
import { useToast, IconButton, Avatar, Badge } from './ui.jsx';
import { useKit } from './uikit/KitContext.jsx';
import {
  APPOINTMENT_TYPES, addDays, formatMoney, formatSlotRange, relativeDay, today, validateAppointment,
} from '../lib/logic.mjs';
import { appointmentHoursError, availableSlots, detectClashes, explainConflict, explainSameDayClash, groupSlots, nowMinutes, sameDayClash, suggestNext } from '../lib/schedule.mjs';
import { doctorSessions } from '../lib/hours.mjs';

export default function AppointmentForm({ onClose, appointment, defaults = {}, onCreated, onRegister, baseline }) {
  const { Button, Field, Input, Select, Textarea } = useKit();
  const store = useStore();
  const toast = useToast();
  const patientSearchId = useId();
  const patientErrorId = `${patientSearchId}-error`;
  const doctors = store.doctors.filter((d) => d.active !== false);
  const [draft, setDraft] = useState(() => {
    const value = {
      patient_id: '', doctor_id: doctors[0]?.id ?? '', scheduled_on: today(), scheduled_at: '',
      duration_minutes: store.clinic?.slot_minutes ?? 15, kind: 'New consultation',
      source: 'walk-in', reason: '', notes: '', ...defaults, ...(appointment ?? {}),
    };
    value.scheduled_at = String(value.scheduled_at ?? '').slice(0, 5);
    return value;
  });
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const [query, setQuery] = useState('');
  const savingRef = useRef(false);
  const storeRef = useRef(store);
  storeRef.current = store;
  const initialDraft = useRef(baseline ?? draft);
  const allowLeave = useWorkspaceGuard(draft, savingRef, { initialValue: initialDraft.current });

  const set = (key) => (e) => setDraft((d) => ({ ...d, [key]: e.target?.value ?? e }));
  const doctor = doctors.find((d) => d.id === draft.doctor_id);
  // Interval-aware: a 30-minute visit blocks both 15-minute rows it covers.
  const slots = useMemo(() => {
    if (!doctor) return [];
    return availableSlots({
      appointments: store.appointments.filter((a) => a.id !== appointment?.id),
      doctor,
      iso: draft.scheduled_on,
      duration: Number(draft.duration_minutes) || 15,
      // Both of the clinic's sessions, the doctor's window, and the day offs.
      clinic: store.clinic,
    });
  }, [doctor, draft.scheduled_on, draft.duration_minutes, store.appointments, appointment, store.clinic]);
  const groups = useMemo(
    () => groupSlots(slots, { sessions: doctor ? doctorSessions(doctor, store.clinic) : null }),
    [slots, doctor, store.clinic],
  );
  const freeCount = slots.filter((s) => s.free).length;
  const clashes = useMemo(() => detectClashes(store.appointments, draft), [store.appointments, draft]);

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    const active = store.patients.filter((p) => !p.archived);
    const pool = q
      ? active.filter((p) => [p.full_name, p.phone, p.code].join(' ').toLowerCase().includes(q))
      : active.slice(0, 6);
    return pool.slice(0, 8);
  }, [store.patients, query]);

  const selectedPatient = store.patients.find((p) => p.id === draft.patient_id);
  const fee = draft.kind === 'Follow-up' ? (doctor?.follow_up_fee_paise ?? store.clinic?.follow_up_fee_paise) : (doctor?.fee_paise ?? store.clinic?.consultation_fee_paise);

  async function submit() {
    if (savingRef.current) return;
    const found = validateAppointment(draft);
    const fresh = storeRef.current;
    const current = appointment && fresh.appointments.find((a) => a.id === appointment.id);
    const freshDoctor = fresh.doctors.find((d) => d.id === draft.doctor_id && d.active !== false);
    if (appointment && (!current || current.status !== 'booked' || current.scheduled_on < today())) {
      toast.error('Only current or future booked appointments can be rescheduled.'); return;
    }
    if (draft.scheduled_on < today()) found.scheduled_on = 'Choose today or a future date.';
    if (draft.patient_id && !fresh.patients.some((p) => p.id === draft.patient_id)) found.patient_id = 'Choose an available patient.';
    if (draft.doctor_id && !freshDoctor) found.doctor_id = 'Choose an available doctor.';
    if (!found.scheduled_on && !found.scheduled_at && freshDoctor) {
      const hoursError = appointmentHoursError({ doctor: freshDoctor, clinic: fresh.clinic, iso: draft.scheduled_on, start: draft.scheduled_at, duration: draft.duration_minutes });
      if (hoursError) found.scheduled_at = hoursError;
      const conflicts = detectClashes(fresh.appointments, draft);
      if (conflicts.length) found.scheduled_at = explainConflict(conflicts[0]);
      // One live appointment per patient per day (schema 46). The database refuses it; saying
      // so here costs nothing and names the booking that is in the way.
      const twice = sameDayClash(fresh.appointments, { patient_id: draft.patient_id, scheduled_on: draft.scheduled_on, id: appointment?.id });
      if (twice) found.patient_id = explainSameDayClash(twice);
    }
    setErrors(found);
    if (Object.keys(found).length) return;
    savingRef.current = true;
    setSaving(true);
    try {
      const payload = {
        patient_id: draft.patient_id,
        doctor_id: draft.doctor_id,
        scheduled_on: draft.scheduled_on,
        scheduled_at: draft.scheduled_at,
        duration_minutes: Number(draft.duration_minutes),
        kind: draft.kind,
        source: draft.source,
        reason: draft.reason.trim(),
        notes: draft.notes.trim(),
      };
      // Both paths go through the database now (schema 31): it re-authorises the patient and the
      // doctor, locks the doctor's day and refuses an overlap with another booked appointment. The
      // status is not sent — a booking is not a workflow transition.
      const { row: saved } = await store.bookAppointment(payload, { id: appointment?.id });
      toast.success(appointment
        ? 'Appointment updated.'
        : `Booked ${relativeDay(saved.scheduled_on ?? payload.scheduled_on)} at ${String(saved.scheduled_at ?? payload.scheduled_at).slice(0, 5)}.`);
      allowLeave();
      onCreated?.(saved);
    } catch (e) {
      toast.error(e.message ?? 'Could not save the appointment.');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  return (
    <div className="page consultation-workspace">
      <header className="consultation-workspace-head">
        <Button variant="ghost" icon={ArrowLeft} onClick={onClose} type="button">Back</Button>
        <div><h1>{appointment ? 'Reschedule appointment' : 'New appointment'}</h1><p className="small muted">{doctor?.full_name ?? 'Doctor'} · {formatMoney(fee ?? 0)} {draft.kind === 'Follow-up' ? 'follow-up fee' : 'consultation fee'}</p></div>
      </header>
      <div className="consultation-workspace-body card pad stack" inert={saving}>
      <div className="stack">
        <Field label="Patient *" htmlFor={selectedPatient ? undefined : patientSearchId} error={errors.patient_id} messageId={patientErrorId}>
          {selectedPatient ? (
            <div className="appt" style={{ background: 'var(--surface-2)' }}>
              <Avatar name={selectedPatient.full_name} />
              <div className="who">
                <b>{selectedPatient.full_name}</b>
                <span className="tiny muted">{selectedPatient.code} · {selectedPatient.phone || 'no phone'}</span>
              </div>
              <Button size="sm" variant="ghost" onClick={() => setDraft((d) => ({ ...d, patient_id: '' }))}>Change</Button>
            </div>
          ) : (
            <>
              <Input id={patientSearchId} value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search by name, phone or patient ID" autoComplete="off" aria-invalid={errors.patient_id ? true : undefined} aria-describedby={errors.patient_id ? patientErrorId : undefined} />
              <div className="stack" style={{ gap: 2, maxHeight: 190, overflowY: 'auto', marginTop: 4 }}>
                {matches.map((p) => (
                  <button key={p.id} type="button" className="list-item" onClick={() => { setDraft((d) => ({ ...d, patient_id: p.id })); setErrors((e) => ({ ...e, patient_id: undefined })); }}>
                    <Avatar name={p.full_name} size="sm" />
                    <span className="li-main">
                      <span className="li-title">{p.full_name}</span>
                      <span className="li-sub">{p.code} · {p.phone || 'no phone'}</span>
                    </span>
                  </button>
                ))}
                {!matches.length ? (
                  <button type="button" className="list-item" onClick={() => { if (savingRef.current) return; allowLeave(); onRegister(draft, initialDraft.current); }}>
                    <span className="kpi-icon" style={{ width: 30, height: 30 }}><UserPlus size={14} /></span>
                    <span className="li-main"><span className="li-title">Register a new patient</span><span className="li-sub">No match for “{query}”</span></span>
                  </button>
                ) : null}
              </div>
            </>
          )}
        </Field>

        <div className="form-grid" style={{ position: 'relative', zIndex: 1, minWidth: 0, gap: 12 }}>
          <Field label="Doctor *" error={errors.doctor_id}>
            <Select value={draft.doctor_id} onChange={set('doctor_id')} error={errors.doctor_id}>
              {doctors.map((d) => <option key={d.id} value={d.id}>{d.full_name} — {d.specialty}</option>)}
            </Select>
          </Field>
          <Field label="Visit type">
            <Select value={draft.kind} onChange={set('kind')}>{APPOINTMENT_TYPES.map((t) => <option key={t}>{t}</option>)}</Select>
          </Field>
          <Field label="Date *" error={errors.scheduled_on}>
            <Input type="date" value={draft.scheduled_on} min={today()} onChange={set('scheduled_on')} error={errors.scheduled_on} />
          </Field>
          <Field label="Duration">
            <Select value={draft.duration_minutes} onChange={set('duration_minutes')}>
              {[10, 15, 20, 30, 45, 60].map((m) => <option key={m} value={m}>{m} minutes</option>)}
            </Select>
          </Field>
          <Field label="Source">
            <Select value={draft.source} onChange={set('source')}>
              <option value="walk-in">Walk-in</option>
              <option value="phone">Phone</option>
              <option value="online">Online</option>
              <option value="referral">Referral</option>
            </Select>
          </Field>
        </div>

        <Field
          label="Time"
          error={errors.scheduled_at}
          hint={doctor ? `${doctor.day_start}–${doctor.day_end} · ${freeCount} of ${slots.length} slots free` : ''}
        >
          {/* day stepper + quick jumps */}
          <div className="slot-toolbar">
            <div className="row" style={{ gap: 2 }}>
              <IconButton icon={ChevronLeft} label="Previous day" size={14} className="plain sm" onClick={() => setDraft((d) => ({ ...d, scheduled_on: addDays(d.scheduled_on, -1), scheduled_at: '' }))} />
              <span className="small mono strong">{formatSlotDate(draft.scheduled_on)}</span>
              <IconButton icon={ChevronRight} label="Next day" size={14} className="plain sm" onClick={() => setDraft((d) => ({ ...d, scheduled_on: addDays(d.scheduled_on, 1), scheduled_at: '' }))} />
            </div>
            <span className="spacer" />
            <Button
              size="sm" variant="ghost" icon={Sparkles} type="button"
              onClick={() => {
                const next = suggestNext({
                  doctors, appointments: store.appointments.filter((a) => a.id !== appointment?.id),
                  iso: draft.scheduled_on, duration: Number(draft.duration_minutes) || 15,
                  doctorId: draft.doctor_id, clinic: store.clinic, from: nowMinutes(draft.scheduled_on),
                });
                if (next) setDraft((d) => ({ ...d, scheduled_at: next.time, doctor_id: next.doctor_id }));
              }}
            >
              Next free
            </Button>
          </div>

          {slots.length ? (
            <div className="slot-groups">
              {groups.map((group) => {
                // Session groups are named by their own window ("9:00 AM – 1:00 PM"),
                // so the icon follows the clock rather than a fixed three-slot day.
                const Icon = group.id === 'morning' ? Sunrise
                  : group.id === 'afternoon' ? Sun
                    : group.id === 'evening' ? Sunset : Clock;
                return (
                  <div key={group.id} className="slot-group">
                    <span className="slot-group-label"><Icon size={12} /> {group.label}</span>
                    <div className="slot-picker">
                      {group.slots.map((slot) => {
                        const active = draft.scheduled_at === slot.time;
                        return (
                          <button
                            key={slot.time} type="button" disabled={!slot.free}
                            className={`pick ${active ? 'active' : ''} ${slot.free ? '' : 'taken'}`}
                            onClick={() => { setDraft((d) => ({ ...d, scheduled_at: slot.time })); setErrors((er) => ({ ...er, scheduled_at: undefined })); }}
                            title={slot.free ? `Book ${formatSlotRange(slot.time, Number(draft.duration_minutes) || 15)}` : 'Already booked'}
                            aria-pressed={active}
                          >
                            <span className="pick-time">{slot.time}</span>
                            {!slot.free ? <span className="pick-note">booked</span> : null}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <p className="small muted" style={{ margin: 0 }}>
              {slots.closed
                ? `${slots.reason || 'The clinic is closed that day'} — no slots are offered. Pick another day, or open Settings → Working hours to change the day off.`
                : `This doctor has no working hours inside the clinic's sessions for that day. Add them under Doctors & staff, or widen the clinic's hours in Settings.`}
            </p>
          )}
        </Field>

        <div className="form-grid" style={{ position: 'relative', zIndex: 1, minWidth: 0, gap: 12 }}>
          <Field label="Reason for visit" className="span-2">
            <Input value={draft.reason} onChange={set('reason')} placeholder="e.g. fever since 2 days, BP review" />
          </Field>
          <Field label="Front-desk notes" className="span-2">
            <Textarea value={draft.notes} onChange={set('notes')} rows={2} placeholder="Insurance details, mobility needs, referral source…" />
          </Field>
        </div>

        {clashes.length && draft.scheduled_at ? (
          <div className="row small" style={{ color: 'var(--warn)', background: 'var(--warn-bg)', padding: '8px 11px', borderRadius: 5, gap: 8 }}>
            <AlertTriangle size={14} /> {explainConflict(clashes[0])}
          </div>
        ) : selectedPatient && doctor ? (
          <div className="row small" style={{ color: 'var(--muted)', background: 'var(--surface-2)', padding: '9px 11px', borderRadius: 5, flexWrap: 'wrap', gap: 8 }}>
            <CalendarClock size={14} />
            <span>{relativeDay(draft.scheduled_on)} · {formatSlotRange(draft.scheduled_at, Number(draft.duration_minutes))}</span>
            <span className="spacer" />
            <Badge tone="brand">{formatMoney(fee ?? 0)}</Badge>
          </div>
        ) : null}
      </div>
      </div>
      <div className="consultation-workspace-actions">
        <Button variant="ghost" onClick={onClose} disabled={saving} type="button">Cancel</Button>
        <Button variant="primary" onClick={submit} loading={saving} type="button" icon={Check}>{appointment ? 'Save' : 'Confirm booking'}</Button>
      </div>
    </div>
  );
}

function formatSlotDate(iso) {
  if (!iso) return '—';
  return new Date(`${iso}T12:00:00`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });
}
