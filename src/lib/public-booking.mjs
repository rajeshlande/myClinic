/**
 * Public booking — the one screen a patient sees without an account.
 *
 * Two data paths behind one contract:
 *
 *   demo   the sample clinic in localStorage, so the flow can be walked end to end
 *          without a backend, and the booking appears in the app immediately
 *   live   security-definer RPCs on Supabase (`public_clinic_profile`,
 *          `public_booking_busy`, `public_book`, `public_booking_lookup`,
 *          `public_cancel_booking`, `public_booking_token`) granted to `anon`
 *
 * What crosses the wire from the database is deliberately small: the clinic's
 * public profile, *busy intervals* (a time and a length — never who), and the
 * booking the reference belongs to. No patient list, no names, no diagnoses.
 *
 * Slot availability is computed by the same engine the front desk uses
 * (`availableSlots` in schedule.mjs), so an online booking and a walk-in can never
 * disagree about what is free. The database enforces the same rule again with a
 * unique (doctor, date, time) constraint inside an advisory lock, so two patients
 * tapping the last slot at 11pm cannot both win.
 */
import { addDays, slugify, timeToMinutes, today } from './logic.mjs';
import { availableSlots, groupSlots, isoDate } from './schedule.mjs';
import { makeDemoWorkspace } from './demo-data.js';
import { whatsappLink } from './daybook.mjs';
// The queue's own two rules, so the number a patient sees online is the number the desk
// prints: one past the highest on that doctor's day, and `T-04` not `T-4`.
import { nextTokenNo, tokenLabel } from './queue.mjs';

export const BOOKING_HORIZON_DAYS = 14;
/** A patient cannot book a slot that starts sooner than this. */
export const BOOKING_LEAD_MINUTES = 30;
export const BOOKING_SLUG_FALLBACK = 'sunrise-opd';
/** Longest address the database will store (`clinics_slug_format`). */
export const BOOKING_SLUG_MAX = 40;
const DEMO_KEY = 'myclinic.demo.v1';

/* ------------------------------------------------------------------ helpers */

/**
 * The one rule a clinic name (or what an owner types) becomes in a URL.
 *
 * It mirrors `public.clinic_slug()` in schema.sql, and `tests/booking-link.test.mjs`
 * pins both to the same examples: a link shown in Settings has to be the link the
 * database answers on, so the two rules cannot be allowed to drift.
 *
 * Deliberately returns '' rather than a made-up slug. A clinic with no address is
 * a clinic whose link does not work yet, and pretending otherwise is how the
 * booking page came to hand out a link to the demo clinic.
 */
export function clinicSlug(value = '') {
  const raw = String(value ?? '').trim();
  const slug = slugify(raw).slice(0, BOOKING_SLUG_MAX).replace(/-+$/, '');
  // A name with no ASCII letters still gets an address, because the database mints
  // one anyway (`clinic_slug()` falls back to the literal 'clinic'). Nothing at all
  // is different: that is a clinic with no address, and saying so is the point.
  return slug || (raw ? 'clinic' : '');
}

/**
 * The address Settings should offer for a clinic: the saved slug if the database
 * has one, otherwise what the name would become — never the demo clinic's slug.
 */
export function bookingSlugFor(clinic = {}) {
  const saved = clinicSlug(clinic.slug ?? '');
  if (saved) return saved;
  return clinicSlug(clinic.name ?? '');
}

export function bookingUrl(slug) {
  const clean = String(slug || '').trim();
  if (typeof window === 'undefined') return `#/book/${clean}`;
  const { origin, pathname } = window.location;
  return `${origin}${pathname}#/book/${clean}`;
}

export function manageUrl(ref) {
  if (typeof window === 'undefined') return `#/booking/${ref}`;
  const { origin, pathname } = window.location;
  return `${origin}${pathname}#/booking/${ref}`;
}

/** Digits only — how a phone number is stored and compared. */
export function normalizePhone(value) {
  return String(value || '').replace(/[^\d]/g, '');
}

/**
 * The days a patient may choose from, starting today.
 * `count` is capped at the clinic's horizon so a link cannot be used to probe
 * a year of the diary.
 */
export function bookingDays({ from = today(), count = BOOKING_HORIZON_DAYS } = {}) {
  const total = Math.max(1, Math.min(Number(count) || BOOKING_HORIZON_DAYS, 60));
  return Array.from({ length: total }, (_, i) => {
    const iso = addDays(from, i);
    const date = new Date(`${iso}T12:00:00`);
    return {
      iso,
      day: date.getDate(),
      weekday: date.toLocaleDateString('en-IN', { weekday: 'short' }),
      month: date.toLocaleDateString('en-IN', { month: 'short' }),
      isToday: i === 0,
      isTomorrow: i === 1,
    };
  });
}

/**
 * Slots for one doctor on one day, with the past removed.
 *
 * `busy` is what the database hands over online: [{ iso, at: 'HH:MM', minutes }].
 * The demo passes appointments instead, and they are folded into the same shape
 * so the two paths cannot drift.
 */
export function slotsForDay({ doctor, iso, busy = [], now = new Date(), duration = null, clinic = null }) {
  const minutes = Math.max(5, Number(duration || doctor?.slot_minutes || 15));
  const appointments = busy
    .filter((b) => (b.iso ?? b.scheduled_on) === iso)
    .map((b, i) => ({
      id: `busy-${i}`,
      doctor_id: doctor?.id,
      scheduled_on: iso,
      scheduled_at: String(b.at ?? b.scheduled_at ?? '00:00').slice(0, 5),
      duration_minutes: Number(b.minutes ?? b.duration_minutes ?? minutes),
      status: b.status ?? 'booked',
    }));

  const nowIso = isoDate(now);
  const nowMinutes = now.getHours() * 60 + now.getMinutes();
  const earliest = iso === nowIso ? nowMinutes + BOOKING_LEAD_MINUTES : 0;

  // The patient sees exactly what the desk sees: both of the clinic's sessions,
  // the doctor's own window inside one of them, and no slots at all on a day the
  // clinic or that doctor is closed.
  return availableSlots({ appointments, doctor, iso, duration: minutes, clinic })
    .filter((slot) => slot.start >= earliest)
    .map((slot) => ({ time: slot.time, start: slot.start, end: slot.end, free: slot.free }));
}

/** Slots grouped into Morning / Afternoon / Evening, empty groups dropped. */
export function groupedSlots(slots) {
  return groupSlots(slots.filter((s) => s.free));
}

/** The first day in the horizon that has at least one free slot. */
export function firstOpenDay({ doctor, days, busy, now = new Date() }) {
  for (const day of days) {
    const slots = slotsForDay({ doctor, iso: day.iso, busy, now });
    if (slots.some((s) => s.free)) return day.iso;
  }
  return null;
}

/** Free-slot count per day, for the "3 slots" hint under each date chip. */
export function availabilityByDay({ doctor, days, busy, now = new Date(), clinic = null }) {
  const map = new Map();
  for (const day of days) {
    const slots = slotsForDay({ doctor, iso: day.iso, busy, now, clinic });
    map.set(day.iso, slots.filter((s) => s.free).length);
  }
  return map;
}

/* --------------------------------------------------------------- validation */

export const REF_REASON_MAX = 120;

export function validateBooking({ name = '', phone = '', reason = '' } = {}) {
  const errors = {};
  const cleanName = String(name).trim().replace(/\s+/g, ' ');
  if (cleanName.length < 2) errors.name = 'Tell us the patient’s name.';
  else if (cleanName.length > 80) errors.name = 'That name is too long.';

  const digits = normalizePhone(phone);
  if (!digits) errors.phone = 'A mobile number is needed to confirm the appointment.';
  else if (digits.length === 10) { /* Indian mobile, no country code */ }
  else if (digits.length === 12 && digits.startsWith('91')) { /* +91 … */ }
  else if (digits.length === 11 && digits.startsWith('0')) { /* 0… */ }
  else errors.phone = 'Enter a 10-digit mobile number.';

  if (String(reason).length > REF_REASON_MAX) errors.reason = `Keep it under ${REF_REASON_MAX} characters.`;

  return errors;
}

/** The reference alphabet: no 0/O/1/I/B/S/5, so it survives being read down a phone. */
export const BOOKING_REF_ALPHABET = 'ACDEFGHJKLMNPQRTUVWXY2346789';

/**
 * The first four characters of a clinic's slug, exactly as `clinic_booking_prefix()`
 * in schema 23 derives them from it. Used by the demo workspace so its references
 * look like the ones the database really mints; the live path never needs it.
 */
export function bookingRefPrefix(clinic) {
  const raw = String(clinic?.slug || clinic?.name || '');
  const letters = raw.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4);
  return letters || 'CLIN';
}

/**
 * A reference a human can read out loud: SUNR-4K7P2QXF.
 *
 * Schema 23: the reference is a credential, so it is eight characters (28^8 ≈ 3.8e11
 * per clinic) rather than six, and it carries the clinic's prefix. The database
 * draws it with gen_random_bytes; the browser's Math.random is only used for the
 * demo workspace, where the booking is fictional and never leaves the device.
 */
export function makeBookingRef(prefix = 'BK', random = Math.random) {
  let out = '';
  for (let i = 0; i < 8; i += 1) out += BOOKING_REF_ALPHABET[Math.floor(random() * BOOKING_REF_ALPHABET.length)];
  return `${String(prefix || 'BK').toUpperCase()}-${out}`;
}

/**
 * What a patient may paste. Two shapes are valid, because references issued before
 * schema 23 must keep working: the legacy `BK-` + 6, and `PREFIX-` + 8.
 */
export function isBookingRef(value) {
  const ref = cleanRef(value);
  return /^[A-Z0-9]{2,6}-[ACDEFGHJKLMNPQRTUVWXY2346789]{8}$/.test(ref)
    || /^BK-[ACDEFGHJKLMNPQRTUVWXY2346789]{6}$/.test(ref);
}

/** The last four digits of a phone number, which is the second half of a reference. */
export function last4Digits(phone) {
  return String(phone ?? '').replace(/[^0-9]/g, '').slice(-4);
}

export function isLast4(value) {
  return /^[0-9]{4}$/.test(String(value ?? '').replace(/[^0-9]/g, ''));
}

/**
 * The booking page and the manage page are two screens of one flow, and since schema
 * 23 opening a booking costs the phone's last four digits. Remembering them for the
 * tab means the patient who just booked is not asked to type the number they entered
 * a second ago, while a patient opening the link elsewhere still has to prove the
 * number. sessionStorage, not localStorage: it dies with the tab.
 */
const LAST4_KEY = (ref) => `myclinic.booking.last4.${cleanRef(ref)}`;

export function rememberBookingPhone(ref, phone) {
  const digits = last4Digits(phone);
  if (!ref || !isLast4(digits)) return;
  try { globalThis.sessionStorage?.setItem(LAST4_KEY(ref), digits); } catch { /* storage is blocked in private mode */ }
}

export function rememberedBookingPhone(ref) {
  if (!ref) return '';
  try { return globalThis.sessionStorage?.getItem(LAST4_KEY(ref)) ?? ''; } catch { return ''; /* storage is blocked in private mode */ }
}

/**
 * The device token the database counts against (SEC-09). Not an identity — nothing is
 * authorised by it — just a stable string so one browser cannot spend another browser's
 * attempt budget, and so a cleared cache is the first thing a script has to do. Since
 * schema 48 the server also counts the address the edge saw, separately, so rotating this
 * value alone no longer buys a fresh budget — the two dimensions are paired on purpose.
 * This only ever leaves the device as a key; nothing is authorised by it.
 */
const DEVICE_KEY = 'myclinic.anon.device';

export function anonDeviceId() {
  try {
    const stored = globalThis.localStorage?.getItem(DEVICE_KEY);
    if (stored && /^[0-9a-f-]{36}$/i.test(stored)) return stored;
    const minted = globalThis.crypto?.randomUUID?.()
      ?? `${Date.now().toString(16)}-${Math.random().toString(16).slice(2, 14)}`;
    globalThis.localStorage?.setItem(DEVICE_KEY, minted);
    return minted;
  } catch {
    // No storage (private mode, or a sandboxed frame): the request still has the
    // reference, so the per-reference limit applies even without a device key.
    return '';
  }
}

export function forgetBookingPhone(ref) {
  try { globalThis.sessionStorage?.removeItem(LAST4_KEY(ref)); } catch { /* storage is blocked in private mode */ }
}

/** Normalise what a patient typed or pasted into a link. */
export function cleanRef(value) {
  return String(value || '').trim().toUpperCase().replace(/\s+/g, '');
}

/* ------------------------------------------------------------ lead sources */

export const LEAD_SOURCES = [
  { id: 'walk-in', label: 'Walk-in' },
  { id: 'phone', label: 'Phone call' },
  { id: 'online', label: 'Booked online' },
  { id: 'referral', label: 'Referral' },
];

/**
 * Where the diary came from this month. Used by Reports and by the dashboard's
 * booking card; `share` is 0..1 so the bar list can render it directly.
 */
export function leadSourceMix({ appointments = [], month }) {
  const list = appointments.filter((a) => String(a.scheduled_on || '').startsWith(month));
  const buckets = new Map();
  for (const appt of list) {
    const id = LEAD_SOURCES.some((s) => s.id === appt.source) ? appt.source : 'walk-in';
    buckets.set(id, (buckets.get(id) ?? 0) + 1);
  }
  const total = list.length || 1;
  return LEAD_SOURCES
    .map((source) => ({ ...source, count: buckets.get(source.id) ?? 0, share: (buckets.get(source.id) ?? 0) / total }))
    .sort((a, b) => b.count - a.count);
}

/* ------------------------------------------------------------------- demo */

function readDemoWorkspace() {
  try {
    const raw = globalThis.localStorage?.getItem(DEMO_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    if (parsed?.clinic) return parsed;
  } catch { /* unreadable or private mode: start from a fresh demo workspace */ }
  const fresh = makeDemoWorkspace();
  writeDemoWorkspace(fresh);
  return fresh;
}

function writeDemoWorkspace(next) {
  try {
    globalThis.localStorage?.setItem(DEMO_KEY, JSON.stringify(next));
    // The app shell reads this same key. If a patient books in a tab the desk
    // already has open, the store listens for this and re-reads — otherwise a
    // booking would sit in localStorage until someone reloaded.
    globalThis.window?.dispatchEvent(new Event('myclinic:demowrite'));
  } catch { /* quota / private mode */ }
}

const publicDoctor = (d) => ({
  id: d.id,
  full_name: d.full_name,
  specialty: d.specialty,
  qualification: d.qualification,
  fee_paise: d.fee_paise,
  follow_up_fee_paise: d.follow_up_fee_paise,
  day_start: d.day_start,
  day_end: d.day_end,
  slot_minutes: d.slot_minutes,
  color: d.color,
});

function demoProfile(slug) {
  const ws = readDemoWorkspace();
  const clinic = ws.clinic;
  if (!clinic || clinic.slug !== slug) return null;
  if (clinic.booking_enabled === false) {
    return { enabled: false, clinic: { name: clinic.name, phone: clinic.phone, address: clinic.address }, doctors: [] };
  }
  return {
    enabled: true,
    clinic: {
      name: clinic.name,
      slug: clinic.slug,
      clinic_type: clinic.clinic_type,
      address: clinic.address,
      phone: clinic.phone,
      brand_color: clinic.brand_color,
      booking_note: clinic.booking_note ?? '',
      booking_horizon_days: clinic.booking_horizon_days ?? BOOKING_HORIZON_DAYS,
    },
    doctors: (ws.staff ?? []).filter((s) => s.role !== 'frontdesk' && s.active !== false).map(publicDoctor),
  };
}

function demoBusy(slug, doctorId) {
  const ws = readDemoWorkspace();
  const horizon = addDays(today(), (ws.clinic?.booking_horizon_days ?? BOOKING_HORIZON_DAYS) + 1);
  return (ws.appointments ?? [])
    .filter((a) => a.doctor_id === doctorId && a.scheduled_on >= today() && a.scheduled_on <= horizon
      && a.status !== 'cancelled')
    .map((a) => ({ iso: a.scheduled_on, at: a.scheduled_at, minutes: a.duration_minutes ?? 15 }));
}

function demoBook({ slug, doctorId, iso, time, name, phone, reason, clientId }) {
  const ws = readDemoWorkspace();
  if (!ws.clinic || ws.clinic.slug !== slug) throw new Error('This clinic is not taking online bookings.');
  if (ws.clinic.booking_enabled === false) throw new Error('This clinic is not taking online bookings.');

  const doctor = (ws.staff ?? []).find((s) => s.id === doctorId && s.role !== 'frontdesk');
  if (!doctor) throw new Error('That doctor is not available.');
  if (iso < today()) throw new Error('That date has passed.');

  const minutes = Number(doctor.slot_minutes || 15);
  const digits = normalizePhone(phone);
  const patientByPhone = (ws.patients ?? []).find((p) => normalizePhone(p.phone) === digits);
  const patientName = (id) => (ws.patients ?? []).find((p) => p.id === id);

  // The order of these refusals matches the database's (see public_book in
  // supabase/schema.sql) so the two paths cannot disagree about what a patient is
  // told when they tap twice.
  //
  // 1. One live appointment per patient per doctor per day: a repeat tap on the
  //    same slot hands back the reference already issued rather than a second row.
  if (patientByPhone) {
    const sameDay = (ws.appointments ?? []).find((a) => a.doctor_id === doctor.id
      && a.scheduled_on === iso && a.status === 'booked'
      && a.patient_id === patientByPhone.id);
    if (sameDay) {
      // Only the device that made the booking may collect the reference again
      // (schema 17). Anyone else is told that a booking exists and nothing more —
      // the phone number reaches the same row, so it must not become a credential.
      const sameDevice = Boolean(clientId) && sameDay.client_id === clientId;
      if (sameDevice && String(sameDay.scheduled_at).slice(0, 5) === time && sameDay.booking_ref) {
        return {
          ref: sameDay.booking_ref, iso, at: String(sameDay.scheduled_at).slice(0, 5),
          doctor: doctor.full_name, clinic: ws.clinic.name, minutes, duplicate: true,
        };
      }
      const e = new Error(bookingErrorMessage('booking:already'));
      e.code = 'already-booked';
      throw e;
    }
  }

  // 2. The slot itself, judged by the same engine the front desk uses.
  const slot = slotsForDay({ doctor, iso, busy: demoBusy(slug, doctorId), now: new Date() })
    .find((s) => s.time === time && s.free);
  if (!slot) { const e = new Error('That slot was taken a moment ago.'); e.code = 'slot-taken'; throw e; }

  // 3. Flood guards: three online bookings a phone per day, forty a clinic an hour.
  const onlineToday = (ws.appointments ?? []).filter((a) => a.source === 'online'
    && String(a.created_at ?? '').slice(0, 10) === today());
  if (onlineToday.filter((a) => normalizePhone(patientName(a.patient_id)?.phone) === digits
    || a.patient_id === patientByPhone?.id).length >= 3) {
    const e = new Error('Three online bookings from this number today — call the clinic for more.');
    e.code = 'too-many';
    throw e;
  }
  if (onlineToday.length >= 40) {
    const e = new Error('The booking page is busy right now. Try again in a minute, or call the clinic.');
    e.code = 'busy';
    throw e;
  }

  let patient = patientByPhone;
  if (!patient) {
    const seq = (ws.patients ?? []).length + 1;
    patient = {
      id: `pat-online-${globalThis.crypto?.randomUUID?.() ?? Date.now()}`,
      clinic_id: ws.clinic.id,
      code: `PT-${String(seq).padStart(5, '0')}`,
      full_name: String(name).trim().replace(/\s+/g, ' '),
      phone: String(phone).trim(),
      email: '',
      gender: 'Other',
      dob: null,
      age_years: null,
      blood_group: '',
      address: '',
      city: '',
      emergency_contact: '',
      tags: [],
      allergies: '',
      notes: 'Registered from the online booking page.',
      archived: false,
      created_at: new Date().toISOString(),
    };
    ws.patients = [patient, ...(ws.patients ?? [])];
  }

  const ref = makeBookingRef(bookingRefPrefix(ws.clinic));
  const appointment = {
    id: `apt-online-${globalThis.crypto?.randomUUID?.() ?? Date.now()}`,
    clinic_id: ws.clinic.id,
    patient_id: patient.id,
    doctor_id: doctor.id,
    scheduled_on: iso,
    scheduled_at: `${time}:00`.slice(0, 5),
    duration_minutes: minutes,
    kind: 'New consultation',
    status: 'booked',
    reason: String(reason || '').slice(0, REF_REASON_MAX),
    notes: '',
    source: 'online',
    booking_ref: ref,
    // Proof that this device made this booking, so a retried submit can collect
    // the reference again without the phone number becoming a credential.
    client_id: clientId ?? null,
    created_at: new Date().toISOString(),
  };
  ws.appointments = [...(ws.appointments ?? []), appointment];
  writeDemoWorkspace(ws);
  return {
    ref,
    iso,
    at: appointment.scheduled_at,
    doctor: doctor.full_name,
    clinic: ws.clinic.name,
    minutes,
  };
}

function demoLookup(ref, last4) {
  const ws = readDemoWorkspace();
  const wanted = last4Digits(last4);
  // Same rule as the RPC: the reference and the phone's last four, or nothing.
  if (!isLast4(wanted)) return null;
  const appointment = (ws.appointments ?? []).find((a) => a.booking_ref === cleanRef(ref)
    && last4Digits((ws.patients ?? []).find((p) => p.id === a.patient_id)?.phone) === wanted);
  if (!appointment) return null;
  const doctor = (ws.staff ?? []).find((s) => s.id === appointment.doctor_id);
  const patient = (ws.patients ?? []).find((p) => p.id === appointment.patient_id);
  return {
    ref: appointment.booking_ref,
    iso: appointment.scheduled_on,
    at: String(appointment.scheduled_at).slice(0, 5),
    status: appointment.status,
    doctor: doctor?.full_name ?? 'the doctor',
    clinic: ws.clinic?.name ?? 'the clinic',
    phone: ws.clinic?.phone ?? '',
    address: ws.clinic?.address ?? '',
    patient_first: String(patient?.full_name ?? '').split(' ')[0] || 'there',
  };
}

function demoCancel(ref, last4) {
  const ws = readDemoWorkspace();
  const wanted = last4Digits(last4);
  if (!isLast4(wanted)) return { cancelled: false, status: 'missing' };
  const index = (ws.appointments ?? []).findIndex((a) => a.booking_ref === cleanRef(ref)
    && last4Digits((ws.patients ?? []).find((p) => p.id === a.patient_id)?.phone) === wanted);
  if (index < 0) return { cancelled: false, status: 'missing' };
  const appointment = ws.appointments[index];
  if (appointment.status !== 'booked') return { cancelled: false, status: appointment.status };
  if (appointment.scheduled_on < today()) return { cancelled: false, status: 'past' };
  ws.appointments = ws.appointments.map((a, i) => (i === index ? { ...a, status: 'cancelled', cancelled_at: new Date().toISOString() } : a));
  writeDemoWorkspace(ws);
  return { cancelled: true, status: 'cancelled' };
}

/**
 * The queue number, in the sample clinic.
 *
 * The same shape the RPC returns, so the screens need no knowing about which one
 * answered: `{found:false}` for a wrong pair, `{token:false,status}` when the
 * booking cannot have a number yet, `{token:true,token_no,already}` when it can.
 */
/**
 * The waiting room in the demo workspace: today's tokens per doctor, numbers only — the same
 * payload `public_waiting_board` returns in a live clinic, so the board cannot tell which one
 * answered it.
 */
function demoBoard(slug) {
  const ws = readDemoWorkspace();
  if (!ws.clinic || ws.clinic.slug !== slug) return { found: false };
  if (ws.clinic.booking_enabled === false) return { found: false, enabled: false };
  const iso = today();
  const byNo = (a, b) => a.token_no - b.token_no;
  const doctors = (ws.staff ?? [])
    .filter((s) => s.role !== 'frontdesk' && s.active !== false)
    .map((s) => {
      const mine = (ws.appointments ?? [])
        .filter((a) => a.doctor_id === s.id && a.scheduled_on === iso && a.token_no != null && a.status !== 'cancelled')
        .sort(byNo);
      return {
        id: s.id,
        name: s.full_name,
        specialty: s.specialty ?? '',
        color: s.color ?? '',
        serving: mine.find((a) => a.status === 'in-consult')?.token_no ?? null,
        // The room holds two, so the demo publishes both — same payload as §49.
        in_room: mine.filter((a) => a.status === 'in-consult').map((a) => a.token_no),
        called: mine.filter((a) => a.status === 'checked-in').map((a) => a.token_no),
        waiting: mine.filter((a) => a.status === 'booked').map((a) => a.token_no),
        done: mine.filter((a) => a.status === 'completed').length,
        issued: mine.length,
        not_arrived: mine.filter((a) => a.status === 'booked').length,
      };
    });
  return { found: true, clinic: { name: ws.clinic.name, slug: ws.clinic.slug }, board_date: iso, updated_at: new Date().toISOString(), doctors };
}

/**
 * Where a token sits in the demo queue, by the database's rule (§49 `queue_position`):
 * checked-in tokens numbered below it, never the ones handed out to patients who have not
 * arrived. Written once here so the demo cannot teach a different rule from the live one.
 */
function demoPosition(ws, appointment) {
  const mine = appointment.token_no;
  if (mine == null || appointment.scheduled_on !== today()) {
    return { serving: null, ahead: 0, next: [] };
  }
  const queue = (ws.appointments ?? []).filter((a) => a.doctor_id === appointment.doctor_id
    && a.scheduled_on === appointment.scheduled_on && a.token_no != null && a.status !== 'cancelled');
  const ahead = queue
    .filter((a) => a.status === 'checked-in' && a.token_no < mine)
    .map((a) => a.token_no)
    .sort((a, b) => a - b);
  const serving = queue.filter((a) => a.status === 'in-consult').map((a) => a.token_no).sort((a, b) => a - b)[0] ?? null;
  return { serving, ahead: ahead.length, next: ahead.slice(0, 2) };
}

/**
 * The wide demo door: the reference the desk shares, with or without the clinic prefix.
 */
function demoByCode(code) {
  const ws = readDemoWorkspace();
  const wanted = String(code ?? '').toUpperCase().replace(/[^A-Z0-9-]/g, '');
  if (wanted.length < 8) return { found: false };
  const appointment = (ws.appointments ?? []).find((a) => a.booking_ref === wanted
    || (!wanted.includes('-') && String(a.booking_ref ?? '').split('-')[1] === wanted));
  if (!appointment) return { found: false };
  const doctor = (ws.staff ?? []).find((s) => s.id === appointment.doctor_id);
  const base = {
    found: true,
    ref: appointment.booking_ref,
    slug: ws.clinic?.slug ?? '',
    clinic: ws.clinic?.name ?? 'the clinic',
    doctor: doctor?.full_name ?? 'the doctor',
    iso: appointment.scheduled_on,
    at: String(appointment.scheduled_at ?? '').slice(0, 5),
  };
  if (appointment.status === 'cancelled') return { ...base, status: 'cancelled', token_no: null, serving: null, ahead: 0, next: [] };
  if (appointment.scheduled_on !== today()) return { ...base, status: 'not_today', token_no: null, serving: null, ahead: 0, next: [] };
  if (appointment.token_no == null) return { ...base, status: appointment.status ?? 'booked', token_no: null, serving: null, ahead: 0, next: [] };
  return { ...base, status: appointment.status, token_no: appointment.token_no, ...demoPosition(ws, appointment) };
}

/**
 * The narrow demo door: a mobile number and a name, answered the way the RPC answers — the token
 * and the position, and one `{ found: false }` for every kind of failure.
 */
function demoClaim(slug, phone, name) {
  const ws = readDemoWorkspace();
  if (!ws.clinic || ws.clinic.slug !== slug || ws.clinic.booking_enabled === false) return { found: false };
  const digits = String(phone ?? '').replace(/[^0-9]/g, '').slice(-10);
  const wanted = String(name ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
  if (digits.length !== 10 || !wanted) return { found: false };
  const patient = (ws.patients ?? []).find((p) => String(p.phone ?? '').replace(/[^0-9]/g, '').slice(-10) === digits
    && String(p.full_name ?? '').trim().toLowerCase().replace(/\s+/g, ' ') === wanted);
  if (!patient) return { found: false };
  const appointment = (ws.appointments ?? []).find((a) => a.patient_id === patient.id
    && a.scheduled_on === today() && a.token_no != null && a.status !== 'cancelled');
  if (!appointment) return { found: false };
  return {
    found: true,
    token_no: appointment.token_no,
    status: appointment.status,
    ...demoPosition(ws, appointment),
  };
}

function demoToken(ref, last4) {
  const ws = readDemoWorkspace();
  const wanted = last4Digits(last4);
  if (!isLast4(wanted)) return { found: false };
  const index = (ws.appointments ?? []).findIndex((a) => a.booking_ref === cleanRef(ref)
    && last4Digits((ws.patients ?? []).find((p) => p.id === a.patient_id)?.phone) === wanted);
  if (index < 0) return { found: false };
  const appointment = ws.appointments[index];
  const doctor = (ws.staff ?? []).find((s) => s.id === appointment.doctor_id);
  const base = {
    found: true,
    ref: appointment.booking_ref,
    iso: appointment.scheduled_on,
    at: String(appointment.scheduled_at).slice(0, 5),
    doctor: doctor?.full_name ?? 'the doctor',
    clinic: ws.clinic?.name ?? 'the clinic',
  };
  if (appointment.status === 'cancelled') return { ...base, token: false, status: 'cancelled' };
  // The queue is today-shaped: a number handed out for Thursday would have to be kept
  // in order for days, so it is not given at all.
  if (appointment.scheduled_on !== today()) return { ...base, token: false, status: 'not_today' };
  if (appointment.token_no) {
    return { ...base, token: true, token_no: appointment.token_no, already: true, ...demoPosition(ws, appointment) };
  }
  // Same series as the front desk: one past the highest number the doctor has that day.
  const next = nextTokenNo(ws.appointments ?? [], appointment.doctor_id, appointment.scheduled_on);
  ws.appointments = ws.appointments.map((a, i) => (i === index ? { ...a, token_no: next } : a));
  writeDemoWorkspace(ws);
  return { ...base, token: true, token_no: next, already: false };
}

/* ------------------------------------------------------------------- live */

const missingSchema = (error) => error && (error.code === 'PGRST202' || error.code === '42883'
  || /could not find the function|does not exist/i.test(error.message ?? ''));

/**
 * The Supabase client is imported lazily, and only when a live call is actually
 * made.
 *
 * `src/lib/supabase.js` reads `import.meta.env`, which exists in the bundle and in
 * Vite but not in Node — a static import here would make this whole module
 * untestable, and would pull the 214 KB client into the public page's first paint.
 * No usable client simply means "use the demo workspace", which is what a demo
 * build wants anyway.
 */
let clientPromise = null;
function client() {
  if (!clientPromise) {
    clientPromise = import('./supabase.js')
      .then((m) => (m.supabaseConfigured && m.supabase ? m.supabase : null))
      .catch(() => null);
  }
  return clientPromise;
}

/* --------------------------------------------------------------------- api */

/**
 * The sample clinic, read-only — what the marketing page links to (1.88.0).
 *
 * The landing page used to point "Patient booking page" at `/book/sunrise-multispecialty`: a slug that
 * exists only inside the demo workspace in this browser. On the deployed site there *is* a Supabase
 * client, so that link went live, found nothing, and answered "No clinic is published at this address" —
 * the one link on the marketing page that promises "this is what your patient sees" refused.
 *
 * Two honest ways out: publish a demo clinic in the real database (which then accepts *actual* bookings
 * from the public), or render the sample from the demo workspace, in the browser, read-only. This is the
 * second. Nothing here reaches a network, and every word that writes — book, cancel, claim — refuses.
 */
export const SAMPLE_SLUG = BOOKING_SLUG_FALLBACK;

const sampleRefusal = () => {
  throw new Error('This is a sample — booking is switched off here, and nothing was saved.');
};

export const sampleBookingApi = {
  async mode() { return 'sample'; },
  // The sample clinic answers on its own one address and on no other: a stranger typing a real clinic's
  // slug into the sample route must not be shown a fictional practice wearing that name.
  async profile(slug) { return demoProfile(slug === SAMPLE_SLUG ? slug : SAMPLE_SLUG); },
  async busy(slug, doctorId) { return demoBusy(SAMPLE_SLUG, doctorId); },
  async board() { return demoBoard(SAMPLE_SLUG); },
  // Reads are free: looking up a reference or reading the board discloses nothing and writes nothing.
  async lookup(ref, last4) { return demoLookup(ref, last4); },
  async token(ref, last4) { return demoToken(ref, last4); },
  async byCode(code) { return demoByCode(code); },
  // Writes refuse. A fake reference on a marketing page would be worse than no page at all.
  async book() { return sampleRefusal(); },
  async cancel() { return sampleRefusal(); },
  async claim() { return sampleRefusal(); },
};

export const bookingApi = {
  /** 'live' or 'demo' — only used for the "running on the sample clinic" hint. */
  async mode() {
    return (await client()) ? 'live' : 'demo';
  },

  async profile(slug) {
    // Mint the anonymous device key on the first thing the booking page does, so every
    // visitor has one before any lookup — in the demo too, where nothing counts it. It
    // is created here rather than inside lookup() because a patient who was given a
    // reference elsewhere would otherwise reach the counter with no caller dimension.
    anonDeviceId();
    const live = await client();
    if (!live) return demoProfile(slug);
    const { data, error } = await live.rpc('public_clinic_profile', { p_slug: slug });
    if (error) {
      if (missingSchema(error)) {
        // Schema 24 replaced the two-argument lookup; a database that still has the
        // old signature answers PGRST202 here.
        throw new Error('Online booking needs schema 24. Run supabase/schema.sql, then try again.');
      }
      throw error;
    }
    return data;
  },

  async busy(slug, doctorId) {
    const live = await client();
    if (!live) return demoBusy(slug, doctorId);
    const { data, error } = await live.rpc('public_booking_busy', { p_slug: slug, p_doctor: doctorId });
    if (error) throw error;
    return data?.busy ?? [];
  },

  async book(payload) {
    const live = await client();
    if (!live) return demoBook(payload);
    const { data, error } = await live.rpc('public_book', {
      p_slug: payload.slug,
      p_doctor: payload.doctorId,
      p_date: payload.iso,
      p_time: payload.time,
      p_name: payload.name,
      p_phone: payload.phone,
      p_reason: payload.reason ?? '',
      // Schema 17: the reference comes back only to the device that created the
      // booking. A phone number is not an identity, so the database will no
      // longer hand the reference (or the appointment time) to whoever names one.
      p_client: payload.clientId ?? null,
    });
    if (error) throw bookingError(error);
    return data;
  },

  async lookup(ref, last4) {
    const live = await client();
    if (!live) return demoLookup(ref, last4);
    // Schema 23: `p_last4` is not decoration — the RPC returns found:false without it,
    // so the reference on its own discloses nothing.
    const { data, error } = await live.rpc('public_booking_lookup', {
      p_ref: cleanRef(ref),
      p_last4: last4Digits(last4),
      // Schema 24: the caller dimension of the attempt counter. Never authorises
      // anything; it only decides whose budget this attempt comes out of.
      p_client: anonDeviceId() || null,
    });
    if (error) {
      if (missingSchema(error)) throw new Error('Online booking needs schema 8.');
      throw error;
    }
    return data && data.found ? data : null;
  },

  /**
   * The patient's place in today's queue (schema 45).
   *
   * Called only from a screen the patient already opened with the reference *and* the
   * last four digits — the RPC asks for both again and discloses nothing without them.
   * Idempotent: pressing twice returns the number the first press took, with
   * `already: true`, because a number is not something to hand out twice.
   */
  async token(ref, last4) {
    const live = await client();
    if (!live) return demoToken(ref, last4);
    const { data, error } = await live.rpc('public_booking_token', {
      p_ref: cleanRef(ref),
      p_last4: last4Digits(last4),
      p_client: anonDeviceId() || null,
    });
    if (error) {
      if (missingSchema(error)) return { found: false, unmigrated: true };
      throw bookingError(error);
    }
    return data ?? { found: false };
  },

  /**
   * Today's waiting room as a read-only board (schema 46).
   *
   * Numbers only, by construction: the RPC selects no name, phone, reference or reason, so a
   * link anybody can open publishes nothing about anybody. Called with no session at all —
   * this is the one public surface the clinic can put on a television.
   */
  async board(slug) {
    anonDeviceId();
    const live = await client();
    if (!live) return demoBoard(slug);
    const { data, error } = await live.rpc('public_waiting_board', { p_slug: slug });
    if (error) {
      if (missingSchema(error)) return { found: false, unmigrated: true };
      // `board:slow` is the RPC's own rate limit, in words the board can show.
      if (/board:slow/.test(error.message ?? '')) return { found: false, slow: true };
      throw error;
    }
    return data ?? { found: false };
  },

  /**
   * The narrow door into today's queue (schema 49): a mobile number and a name.
   *
   * Six keys come back — `found`, `token_no`, `status`, `serving`, `ahead`, `next` — and nothing
   * else: no doctor, no time, no name, no reference. That is not a thin wrapper around a bigger
   * answer; it *is* the answer, because a phone number is not a secret and a lucky guess has to be
   * worth nothing. Every failure is the same `{ found: false }`, so this cannot be used to find out
   * who is in the clinic today.
   */
  async claim(slug, phone, name) {
    anonDeviceId();
    const live = await client();
    if (!live) return demoClaim(slug, phone, name);
    const { data, error } = await live.rpc('public_queue_claim', {
      p_slug: String(slug ?? '').trim().toLowerCase(),
      p_phone: String(phone ?? '').replace(/[^0-9]/g, ''),
      p_name: String(name ?? '').trim(),
    });
    if (error) {
      if (missingSchema(error)) return { found: false, unmigrated: true };
      if (/booking:slow/.test(error.message ?? '')) return { found: false, slow: true };
      throw error;
    }
    return data ?? { found: false };
  },

  /**
   * The wide door (schema 49): the reference the front desk already shares. It may name the doctor
   * and the time, because it is the patient's own booking opened with a 28^8 credential, and it
   * carries `slug`, so a link with `?code=` needs no clinic in it.
   */
  async byCode(code) {
    anonDeviceId();
    const live = await client();
    if (!live) return demoByCode(code);
    const { data, error } = await live.rpc('public_queue_by_code', { p_code: String(code ?? '').trim() });
    if (error) {
      if (missingSchema(error)) return { found: false, unmigrated: true };
      if (/booking:slow/.test(error.message ?? '')) return { found: false, slow: true };
      throw error;
    }
    return data ?? { found: false };
  },

  async cancel(ref, last4) {
    const live = await client();
    if (!live) return demoCancel(ref, last4);
    const { data, error } = await live.rpc('public_cancel_booking', {
      p_ref: cleanRef(ref),
      p_last4: last4Digits(last4),
      p_client: anonDeviceId() || null,
    });
    if (error) {
      if (missingSchema(error)) throw new Error('Cancelling needs schema 24. Run supabase/schema.sql, then try again.');
      throw error;
    }
    return data;
  },
};

/**
 * A wa.me link the patient sends to themselves: the appointment, the reference and
 * the clinic's number. Contains nothing clinical — the reason is never included.
 */
export function whatsappShare({ phone, clinic, iso, time, doctor, ref }) {
  const text = [
    `Appointment at ${clinic?.name ?? 'the clinic'}`,
    `${dayLabel(iso)} at ${slotLabel(time)}${doctor ? ` with ${doctor}` : ''}`,
    `Reference ${ref}`,
    clinic?.address ? clinic.address : '',
    clinic?.phone ? `Clinic: ${clinic.phone}` : '',
  ].filter(Boolean).join('\n');
  return whatsappLink(phone, text) || `https://wa.me/?text=${encodeURIComponent(text)}`;
}

/**
 * The RPCs refuse with tokens rather than prose — `booking:slot_taken`,
 * `booking:already:16:30` — because the text that ends up in front of a patient is
 * written here, next to the rest of the copy, and not in plpgsql.
 */
export const BOOKING_ERRORS = {
  closed: 'This clinic is not taking online bookings right now.',
  doctor: 'That doctor is not available — pick another.',
  name: 'Enter the patient’s name.',
  phone: 'Enter a 10-digit mobile number.',
  date: 'Pick a date within the days this clinic has opened.',
  slot: 'That time is not one of the doctor’s slots.',
  past: 'That slot has already started — pick a later one.',
  toomany: 'Three online bookings from this number today — call the clinic for more.',
  busy: 'The booking page is busy right now. Try again in a minute, or call the clinic.',
  slot_taken: 'That slot was taken a moment ago.',
  retry: 'Two patients were given the same reference at once. Please book once more.',
  slow: 'Too many tries from here just now. Wait a few minutes, or call the clinic.',
  already: 'There is already an appointment for this number with that doctor that day. Call the clinic if you need its reference.',
  dayoff: 'The clinic is closed that day — pick another date.',
  leave: 'That doctor is away that day — pick another date, or another doctor.',
};

export function bookingErrorMessage(message) {
  const raw = String(message ?? '');
  const match = /booking:([a-z_]+)(?::(.+))?/.exec(raw);
  if (!match) return raw || 'Could not book that slot.';
  const [, token, detail] = match;
  // `already` arrives without a time in schema 17. An older database still sends
  // `booking:already:16:30`; the detail is dropped on the floor rather than shown,
  // because it described somebody else's appointment.
  if (token === 'already') return BOOKING_ERRORS.already;
  return BOOKING_ERRORS[token] ?? 'Could not book that slot.';
}

export function bookingError(error) {
  const message = bookingErrorMessage(error?.message);
  const e = new Error(message);
  e.code = /booking:slot_taken|duplicate|unique/i.test(`${error?.message} ${error?.code}`) ? 'slot-taken' : 'failed';
  return e;
}

/** Human description of a booking status on the public pages. */
export function publicStatus(status) {
  switch (status) {
    case 'booked': return { label: 'Confirmed', tone: 'success' };
    case 'checked-in': return { label: 'Checked in', tone: 'info' };
    case 'in-consult': return { label: 'With the doctor', tone: 'info' };
    case 'completed': return { label: 'Completed', tone: 'neutral' };
    case 'cancelled': return { label: 'Cancelled', tone: 'danger' };
    case 'no-show': return { label: 'Missed', tone: 'warn' };
    default: return { label: 'Confirmed', tone: 'neutral' };
  }
}

/** 12-hour label for a slot, e.g. '9:30 am'. */
/**
 * What to say about a `token()` answer, in the patient's words.
 *
 * Kept in the library rather than in the screens so the booking page and the manage
 * page cannot drift apart in what they promise.
 */
export function tokenSentence(result) {
  if (!result || result.found === false) return '';
  if (result.token) {
    return result.already
      ? `Your number is ${tokenLabel(result.token_no)} — the one you were given.`
      : `Your number is ${tokenLabel(result.token_no)}. Show it at the counter.`;
  }
  if (result.status === 'not_today') return 'A number is given on the day of the visit — open this page again that morning.';
  if (result.status === 'cancelled') return 'This appointment is cancelled, so it has no number.';
  if (result.status === 'read_only') return 'The clinic is not taking changes right now. Ask at the counter for a number.';
  return '';
}

export function slotLabel(hhmm) {
  const minutes = timeToMinutes(hhmm);
  const h24 = Math.floor(minutes / 60);
  const m = minutes % 60;
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${String(m).padStart(2, '0')} ${h24 < 12 ? 'am' : 'pm'}`;
}

/** Date label used on the confirmation card. */
export function dayLabel(iso) {
  if (!iso) return '—';
  const date = new Date(`${iso}T12:00:00`);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' });
}

/**
 * The link the front desk can send: the waiting room for one clinic, with the booking reference
 * in it. `origin` is empty by default because the app is served from a hash route, so the same
 * string works from `/`, `/repo/` and a custom domain.
 *
 * The code is the patient's own `booking_ref` — the reference already printed on the slip, not a
 * new secret, and the reason the tab can be opened from a WhatsApp message.
 */
export function waitingLink({ slug, code = '', origin = '' }) {
  const base = `${origin}/#/book/${encodeURIComponent(slug ?? '')}/waiting`;
  return code ? `${base}?code=${encodeURIComponent(String(code).trim())}` : base;
}

/** The WhatsApp share of that link — a patient's own queue, in their own chat. */
export function whatsappWaitingLink({ link, clinic }) {
  const text = [`Your place in the queue at ${clinic?.name ?? 'the clinic'}`, link].filter(Boolean).join('\n');
  return whatsappLink(clinic?.phone ?? '', text) || `https://wa.me/?text=${encodeURIComponent(text)}`;
}

/** The same link in an email the desk can send from its own mail app. */
export function mailtoWaitingLink({ link, clinic }) {
  const subject = encodeURIComponent(`Your place in the queue — ${clinic?.name ?? 'the clinic'}`);
  const body = encodeURIComponent([`Your place in today’s queue at ${clinic?.name ?? 'the clinic'}:`, '', link].join('\n'));
  return `mailto:?subject=${subject}&body=${body}`;
}
