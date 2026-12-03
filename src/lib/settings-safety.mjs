import { appointmentHoursError } from './schedule.mjs';
import { today } from './dates.mjs';

/** Existing future bookings are not cancelled or rescheduled by a settings change. */
export function affectedFutureAppointments({ clinic, patch, staff = [], appointments = [], on = today() }) {
  const next = { ...clinic, ...patch };
  const changed = ['sessions', 'open_time', 'close_time', 'closed_weekdays', 'closed_dates']
    .some((key) => key in patch && JSON.stringify(clinic?.[key] ?? null) !== JSON.stringify(next[key] ?? null));
  if (!changed) return [];
  return appointments.filter((a) => {
    if (!a.scheduled_on || a.scheduled_on < on || ['cancelled', 'completed'].includes(a.status)) return false;
    const doctor = staff.find((s) => s.id === a.doctor_id);
    if (!doctor) return true; // unknown context needs human review
    const args = { doctor, iso: a.scheduled_on, start: String(a.scheduled_at ?? '').slice(0, 5), duration: a.duration_minutes ?? 15 };
    return !appointmentHoursError({ ...args, clinic }) && Boolean(appointmentHoursError({ ...args, clinic: next }));
  });
}

/** A strict quiet-hours interval; it does not automatically send messages. */
export function validQuietHours(value) {
  const match = /^\s*(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})\s*$/.exec(String(value ?? ''));
  return Boolean(match && Number(match[1]) < 24 && Number(match[3]) < 24 && Number(match[2]) < 60 && Number(match[4]) < 60);
}
