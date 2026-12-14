import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  anonDeviceId, availabilityByDay, BOOKING_ERRORS, BOOKING_HORIZON_DAYS, bookingApi, bookingDays, bookingErrorMessage, bookingRefPrefix, bookingUrl, cleanRef, dayLabel, firstOpenDay, groupedSlots, isBookingRef, isLast4, last4Digits, leadSourceMix, makeBookingRef, manageUrl, normalizePhone, slotLabel, slotsForDay, tokenSentence, validateBooking,
} from '../src/lib/public-booking.mjs';
import { today as todayOf } from '../src/lib/dates.mjs';
import { tokenLabel } from '../src/lib/queue.mjs';

const today = todayOf();

/**
 * The public booking page is the only surface a stranger touches, so these tests
 * pin the three things a bug there would cost a clinic: which minutes are offered,
 * what a booking accepts, and who is allowed to see a booking back.
 */

const ISO = '2026-11-04';
/** 10:00 on the pinned day, so "is this slot in the past" is deterministic. */
const NOW = new Date(`${ISO}T10:00:00`);

const DOCTOR = {
  id: 'doc-a', full_name: 'Dr. Anita Rao', specialty: 'General Medicine',
  day_start: '09:00', day_end: '12:00', slot_minutes: 30,
  fee_paise: 60000, color: '#0f766e',
};

/* ------------------------------------------------------------------- days */

test('bookingDays opens exactly the clinic horizon, starting today', () => {
  const days = bookingDays({ from: ISO, count: 14 });
  assert.equal(days.length, 14);
  assert.equal(days[0].iso, '2026-11-04');
  assert.equal(days[0].isToday, true);
  assert.equal(days[1].isTomorrow, true);
  assert.equal(days[13].iso, '2026-11-17');
  assert.equal(days[0].weekday, 'Wed');
});

test('bookingDays cannot be talked into opening a year of the diary', () => {
  assert.equal(bookingDays({ from: ISO, count: 999 }).length, 60);
  assert.equal(bookingDays({ from: ISO, count: 0 }).length, BOOKING_HORIZON_DAYS);
  assert.equal(bookingDays({ from: ISO, count: 'nonsense' }).length, BOOKING_HORIZON_DAYS);
});

test('bookingDays crosses a month without losing a day', () => {
  const days = bookingDays({ from: '2026-11-28', count: 5 });
  assert.deepEqual(days.map((d) => d.iso), [
    '2026-11-28', '2026-11-29', '2026-11-30', '2026-12-01', '2026-12-02',
  ]);
});

/* ------------------------------------------------------------------ slots */

test('slotsForDay offers the doctor’s grid and marks what is already booked', () => {
  const busy = [{ iso: ISO, at: '11:00', minutes: 30 }];
  const slots = slotsForDay({ doctor: DOCTOR, iso: ISO, busy, now: NOW });
  assert.deepEqual(slots.map((s) => s.time), ['10:30', '11:00', '11:30']);
  assert.deepEqual(slots.filter((s) => s.free).map((s) => s.time), ['10:30', '11:30']);
  assert.equal(slots.find((s) => s.time === '11:00').free, false);
});

test('slotsForDay never offers a slot that starts in the next half hour', () => {
  // 10:00 now -> 09:00, 09:30 and 10:00 are gone; 10:30 is the first bookable one.
  const slots = slotsForDay({ doctor: DOCTOR, iso: ISO, now: NOW });
  assert.deepEqual(slots.map((s) => s.time), ['10:30', '11:00', '11:30']);
});

test('slotsForDay leaves a future day alone', () => {
  const slots = slotsForDay({ doctor: DOCTOR, iso: '2026-11-05', now: NOW });
  assert.equal(slots.length, 6);
  assert.ok(slots.every((s) => s.free));
});

test('a booking made earlier today still blocks its own slot', () => {
  const busy = [{ iso: ISO, at: '09:30', minutes: 30 }];
  const slots = slotsForDay({ doctor: DOCTOR, iso: ISO, busy, now: NOW });
  // 09:30 is outside the lead window, so it is not offered at all — either way the
  // patient cannot book it.
  assert.equal(slots.some((s) => s.time === '09:30' && s.free), false);
});

test('slotsForDay understands both the database shape and a raw appointment', () => {
  const fromDb = slotsForDay({ doctor: DOCTOR, iso: ISO, busy: [{ iso: ISO, at: '11:00', minutes: 30 }], now: NOW });
  const fromAppt = slotsForDay({
    doctor: DOCTOR, iso: ISO, now: NOW,
    busy: [{ scheduled_on: ISO, scheduled_at: '11:00:00', duration_minutes: 30 }],
  });
  assert.deepEqual(fromDb.map((s) => s.time), fromAppt.map((s) => s.time));
  assert.deepEqual(fromDb.filter((s) => s.free).map((s) => s.time), ['10:30', '11:30']);
});

test('a 15-minute booking blocks only its own quarter hour', () => {
  const slots = slotsForDay({
    doctor: { ...DOCTOR, slot_minutes: 15 },
    iso: '2026-11-05',
    busy: [{ iso: '2026-11-05', at: '09:00', minutes: 15 }],
    now: NOW,
  });
  const free = slots.filter((s) => s.free).map((s) => s.time);
  assert.equal(free.includes('09:00'), false);
  assert.equal(free.includes('09:15'), true);
});

test('groupedSlots keeps only free slots, split into the day parts that exist', () => {
  const slots = slotsForDay({
    doctor: { ...DOCTOR, day_start: '09:00', day_end: '19:00', slot_minutes: 60 },
    iso: '2026-11-05',
    busy: [],
    now: NOW,
  });
  const groups = groupedSlots(slots);
  assert.deepEqual(groups.map((g) => g.id), ['morning', 'afternoon', 'evening']);
  assert.ok(groups.every((g) => g.slots.length > 0 && g.slots.every((s) => s.free)));
});

test('groupedSlots returns an empty list when nothing is free', () => {
  const slots = slotsForDay({
    doctor: { ...DOCTOR, day_start: '09:00', day_end: '10:00', slot_minutes: 15 },
    iso: '2026-11-05',
    busy: [{ iso: '2026-11-05', at: '09:00', minutes: 60 }],
    now: NOW,
  });
  assert.deepEqual(groupedSlots(slots), []);
});

test('availabilityByDay counts free slots per date', () => {
  const days = bookingDays({ from: ISO, count: 3 });
  const map = availabilityByDay({ doctor: DOCTOR, days, busy: [{ iso: '2026-11-05', at: '09:00', minutes: 30 }], now: NOW });
  assert.equal(map.get('2026-11-04'), 3);
  assert.equal(map.get('2026-11-05'), 5);
  assert.equal(map.get('2026-11-06'), 6);
});

test('firstOpenDay skips a fully booked day', () => {
  const days = bookingDays({ from: ISO, count: 3 });
  const busy = ['09:00', '09:30', '10:00', '10:30', '11:00', '11:30']
    .map((at) => ({ iso: '2026-11-05', at, minutes: 30 }));
  assert.equal(firstOpenDay({ doctor: DOCTOR, days, busy, now: NOW }), '2026-11-04');
});

test('firstOpenDay returns null when the horizon is full', () => {
  const days = bookingDays({ from: '2026-11-05', count: 1 });
  const busy = ['09:00', '09:30', '10:00', '10:30', '11:00', '11:30']
    .map((at) => ({ iso: '2026-11-05', at, minutes: 30 }));
  assert.equal(firstOpenDay({ doctor: DOCTOR, days, busy, now: NOW }), null);
});

/* ------------------------------------------------------------- validation */

test('a complete booking validates', () => {
  assert.deepEqual(validateBooking({ name: 'Meera Iyer', phone: '98200 11223', reason: 'Fever' }), {});
});

test('the patient form accepts the three ways Indians write a mobile number', () => {
  for (const phone of ['9820011223', '+91 98200 11223', '098200 11223']) {
    assert.deepEqual(validateBooking({ name: 'Meera Iyer', phone }), {}, phone);
  }
});

test('the patient form rejects what a desk cannot call back', () => {
  assert.ok(validateBooking({ name: 'M', phone: '9820011223' }).name);
  assert.ok(validateBooking({ name: 'Meera', phone: '' }).phone);
  assert.ok(validateBooking({ name: 'Meera', phone: '12345' }).phone);
  assert.ok(validateBooking({ name: 'Meera', phone: '9820011223999' }).phone);
  assert.ok(validateBooking({ name: 'Meera', phone: '9820011223', reason: 'x'.repeat(121) }).reason);
});

test('a name is tidied but never invented', () => {
  assert.deepEqual(validateBooking({ name: '  Meera   Iyer  ', phone: '9820011223' }), {});
});

test('normalizePhone compares digits, so the same patient matches itself', () => {
  assert.equal(normalizePhone('+91 98200 11223'), '919820011223');
  assert.equal(normalizePhone('98200-11223'), '9820011223');
  assert.equal(normalizePhone(''), '');
});

/* ------------------------------------------------------------ references */

test('a booking reference is readable out loud and unambiguous', () => {
  const ref = makeBookingRef('SUNR');
  // Schema 23: eight characters behind a four-letter clinic prefix, not six behind BK-.
  assert.match(ref, /^SUNR-[ACDEFGHJKLMNPQRTUVWXY2346789]{8}$/);
  // no 0/O/1/I/B/S/5: the characters people mis-hear on a phone call
  assert.equal(/[01OIB S5]/.test(ref.slice(5)), false);
});

test('the prefix comes from the clinic, not from a constant', () => {
  assert.equal(bookingRefPrefix({ slug: 'sunrise-opd' }), 'SUNR');
  assert.equal(bookingRefPrefix({ slug: 'lakeside' }), 'LAKE');
  assert.equal(bookingRefPrefix({ name: 'Dr Rao Clinic' }), 'DRRA');
  assert.equal(bookingRefPrefix({ slug: '--' }), 'CLIN', 'a symbol-only slug still gets a prefix');
  assert.equal(bookingRefPrefix(null), 'CLIN');
  assert.match(makeBookingRef(bookingRefPrefix({ slug: 'sunrise-opd' })), /^SUNR-/);
});

test('references never collide across a thousand draws', () => {
  const seen = new Set();
  for (let i = 0; i < 1000; i += 1) seen.add(makeBookingRef('SUNR'));
  assert.ok(seen.size > 995, `expected near-unique refs, got ${seen.size}`);
});

test('isBookingRef accepts what a patient pastes and refuses the rest', () => {
  // what the database issues now
  assert.equal(isBookingRef('SUNR-4K7P2QXF'), true);
  assert.equal(isBookingRef(' sunr-4k7p2qxf '), true);
  assert.equal(isBookingRef('SUNR-4K7P2QX'), false, 'seven characters is not a schema 23 reference');
  assert.equal(isBookingRef('SUNR-4K7P2QXFZ'), false);
  assert.equal(isBookingRef('SUNR-4K7P2QF'), false, 'I and O are never issued');
  // what the database issued before schema 23 — those patients still hold theirs
  assert.equal(isBookingRef('BK-4K7P2Q'), true);
  assert.equal(isBookingRef(' bk-4k7p2q '), true);
  assert.equal(isBookingRef('BK-4K7P2'), false, 'five characters was never a valid one');
  assert.equal(isBookingRef('BK-LWGJ44'), true, 'six characters was the old length');
  assert.equal(isBookingRef('BK-4K7P2QQ'), false);
  assert.equal(isBookingRef('4K7P2Q'), false);
  assert.equal(isBookingRef(''), false);
});

test('a visitor gets one stable anonymous device key, and it is never an identity', () => {
  globalThis.localStorage = memoryStorage();
  const first = anonDeviceId();
  assert.match(first, /^[0-9a-f-]{36}$/i, 'a UUID, so the server can hash it as a key');
  assert.equal(anonDeviceId(), first, 'stable across calls, or every request would get a fresh budget');
  // a corrupted value is replaced rather than sent
  globalThis.localStorage.setItem('myclinic.anon.device', 'not-a-uuid');
  const replaced = anonDeviceId();
  assert.match(replaced, /^[0-9a-f-]{36}$/i);
  assert.notEqual(replaced, 'not-a-uuid');
  // and with no storage at all it returns empty rather than throwing in private mode
  globalThis.localStorage = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); } };
  assert.equal(anonDeviceId(), '');
});

test('the last four digits are read out of whatever shape the number arrives in', () => {
  assert.equal(last4Digits('+91 98200 11223'), '1223');
  assert.equal(last4Digits('9820011223'), '1223');
  assert.equal(last4Digits('022-1234-5678'), '5678');
  assert.equal(last4Digits(''), '');
  assert.equal(isLast4('1223'), true);
  assert.equal(isLast4(' 1223 '), true);
  assert.equal(isLast4('223'), false);
  assert.equal(isLast4('12a3'), false);
  assert.equal(isLast4(''), false);
});

test('cleanRef upper-cases and strips spaces from a pasted reference', () => {
  assert.equal(cleanRef(' bk-4k7p 2q '), 'BK-4K7P2Q');
});

/* ----------------------------------------------------------- lead sources */

test('leadSourceMix counts the month and falls back to walk-in', () => {
  const mix = leadSourceMix({
    month: '2026-11',
    appointments: [
      { scheduled_on: '2026-11-04', source: 'online' },
      { scheduled_on: '2026-11-04', source: 'online' },
      { scheduled_on: '2026-11-05', source: 'phone' },
      { scheduled_on: '2026-11-06' },
      { scheduled_on: '2026-11-07', source: 'walk-in' },
      { scheduled_on: '2026-12-01', source: 'online' },
    ],
  });
  const byId = Object.fromEntries(mix.map((m) => [m.id, m.count]));
  assert.equal(byId.online, 2);
  assert.equal(byId.phone, 1);
  assert.equal(byId['walk-in'], 2);
  assert.equal(mix.reduce((n, m) => n + m.count, 0), 5);
  const online = mix.find((m) => m.id === 'online');
  assert.equal(Math.round(online.share * 100), 40);
  // busiest first, and the December booking is not in November's mix
  assert.ok(mix[0].count >= mix[1].count);
  assert.equal(mix.at(-1).id, 'referral');
  assert.equal(mix.find((m) => m.id === 'online').label, 'Booked online');
});

test('leadSourceMix survives a month with nothing in it', () => {
  const mix = leadSourceMix({ month: '2026-11', appointments: [] });
  assert.equal(mix.length, 4);
  assert.ok(mix.every((m) => m.count === 0 && m.share === 0));
});

/* ------------------------------------------------------------- formatting */

test('slotLabel reads a 12-hour clock without a leading zero', () => {
  assert.equal(slotLabel('09:00'), '9:00 am');
  assert.equal(slotLabel('12:00'), '12:00 pm');
  assert.equal(slotLabel('13:30'), '1:30 pm');
  assert.equal(slotLabel('00:15'), '12:15 am');
});

test('dayLabel is the long form a patient expects', () => {
  assert.equal(dayLabel('2026-11-04'), 'Wednesday, 4 November');
  assert.equal(dayLabel(''), '—');
  assert.equal(dayLabel(null), '—');
});

/* ------------------------------------------------------------------- urls */

test('the public links point at the hash router, not the app shell', () => {
  assert.match(bookingUrl('sunrise-opd'), /#\/book\/sunrise-opd$/);
  assert.match(manageUrl('BK-4K7P2Q'), /#\/booking\/BK-4K7P2Q$/);
});

/* ------------------------------------------------------------------ errors */

test('the database’s refusal tokens become sentences a patient can act on', () => {
  assert.equal(bookingErrorMessage('booking:slot_taken'), 'That slot was taken a moment ago.');
  // Schema 17 answers `booking:already` with no time. An older database still
  // sends `booking:already:16:30`, and that time is somebody else's appointment —
  // so the sentence is the same either way and the detail is dropped.
  assert.equal(bookingErrorMessage('booking:already'), BOOKING_ERRORS.already);
  assert.equal(bookingErrorMessage('booking:already:16:30'), BOOKING_ERRORS.already);
  assert.doesNotMatch(bookingErrorMessage('booking:already:16:30'), /16:30/);
  assert.match(bookingErrorMessage('booking:toomany'), /Three online bookings/);
  assert.match(bookingErrorMessage('booking:phone'), /10-digit/);
  // schema 12 emits these two when the clinic or the doctor is closed that day;
  // before this they fell through to "Could not book that slot."
  assert.match(bookingErrorMessage('booking:dayoff'), /clinic is closed that day/);
  assert.match(bookingErrorMessage('booking:leave'), /doctor is away that day/);
  // anything unrecognised is passed through rather than swallowed
  assert.equal(bookingErrorMessage('network down'), 'network down');
  assert.equal(bookingErrorMessage(undefined), 'Could not book that slot.');
});

/* ----------------------------------------------------------------- demo flow */

/**
 * The demo workspace is the path a reviewer actually walks: no backend, one
 * clinic, a booking appended to localStorage. These tests give the module a
 * localStorage of its own so the same code that runs in the browser runs here.
 */
function memoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: (k) => { map.delete(k); },
    clear: () => map.clear(),
    get length() { return map.size; },
    key: (i) => [...map.keys()][i] ?? null,
  };
}

async function demoClinic() {
  globalThis.localStorage = memoryStorage();
  globalThis.window = { dispatchEvent: () => true };
  const profile = await bookingApi.profile('sunrise-opd');
  return profile;
}

test('the demo clinic is published at its slug and nowhere else', async () => {
  const profile = await demoClinic();
  assert.equal(profile.enabled, true);
  assert.equal(profile.clinic.slug, 'sunrise-opd');
  assert.equal(profile.clinic.booking_horizon_days, 14);
  assert.ok(profile.doctors.length >= 1);
  // the front desk is not bookable, and no phone/email of patients leaks
  assert.ok(profile.doctors.every((d) => d.id && d.full_name));
  assert.equal(await bookingApi.profile('no-such-clinic'), null);
});

test('a demo no-show remains busy until it is explicitly cancelled', async () => {
  const profile = await demoClinic();
  const doctor = profile.doctors[0];
  const workspace = JSON.parse(globalThis.localStorage.getItem('myclinic.demo.v1'));
  const iso = bookingDays({ count: 3 })[2].iso;
  workspace.appointments = [{ id: 'synthetic-missed', doctor_id: doctor.id, scheduled_on: iso, scheduled_at: '09:00', duration_minutes: 15, status: 'no-show' }];
  globalThis.localStorage.setItem('myclinic.demo.v1', JSON.stringify(workspace));
  assert.ok((await bookingApi.busy(profile.clinic.slug, doctor.id)).some((b) => b.iso === iso && b.at === '09:00'));
  workspace.appointments[0].status = 'cancelled';
  globalThis.localStorage.setItem('myclinic.demo.v1', JSON.stringify(workspace));
  assert.equal((await bookingApi.busy(profile.clinic.slug, doctor.id)).length, 0);
});

test('a demo booking becomes a real appointment the diary can see', async () => {
  const profile = await demoClinic();
  const doctor = profile.doctors[0];
  const busy = await bookingApi.busy(profile.clinic.slug, doctor.id);
  const days = bookingDays({ count: 3 });
  const free = days
    .flatMap((d) => slotsForDay({ doctor, iso: d.iso, busy }).map((s) => ({ iso: d.iso, ...s })))
    .find((s) => s.free);
  assert.ok(free, 'expected a free slot in the demo diary');

  const result = await bookingApi.book({
    slug: profile.clinic.slug, doctorId: doctor.id, iso: free.iso, time: free.time,
    name: 'Kavya Menon', phone: '98200 11999', reason: 'Fever',
  });
  assert.match(result.ref, /^SUNR-[ACDEFGHJKLMNPQRTUVWXY2346789]{8}$/);
  assert.equal(result.iso, free.iso);
  assert.equal(result.doctor, doctor.full_name);

  // the slot is gone from the public grid, and the reference opens the booking
  const after = await bookingApi.busy(profile.clinic.slug, doctor.id);
  const again = slotsForDay({ doctor, iso: free.iso, busy: after }).find((s) => s.time === free.time);
  assert.equal(again.free, false);

  const looked = await bookingApi.lookup(result.ref, '1999');
  assert.equal(looked.patient_first, 'Kavya');
  assert.equal(looked.status, 'booked');
  assert.equal(looked.at, free.time);
});

test('a second tap on the same slot returns the reference already issued', async () => {
  const profile = await demoClinic();
  const doctor = profile.doctors[0];
  const busy = await bookingApi.busy(profile.clinic.slug, doctor.id);
  const free = bookingDays({ count: 3 })
    .flatMap((d) => slotsForDay({ doctor, iso: d.iso, busy }).map((s) => ({ iso: d.iso, ...s })))
    .find((s) => s.free);
  const device = 'cccccccc-5555-4555-8555-000000000003';
  const payload = {
    slug: profile.clinic.slug, doctorId: doctor.id, iso: free.iso, time: free.time,
    name: 'Meera Iyer', phone: '9820011233', clientId: device,
  };
  const first = await bookingApi.book(payload);
  const second = await bookingApi.book(payload);
  assert.equal(second.ref, first.ref);
  assert.equal(second.duplicate, true);

  // A second tap from a device that is not the one that booked is refused — the
  // phone number alone no longer opens the reference (schema 17).
  await assert.rejects(
    () => bookingApi.book({ ...payload, clientId: 'dddddddd-6666-4666-8666-000000000004' }),
    /already an appointment/,
  );
});

test('the same patient cannot book two times with one doctor on one day', async () => {
  const profile = await demoClinic();
  const doctor = profile.doctors[0];
  const busy = await bookingApi.busy(profile.clinic.slug, doctor.id);
  const free = bookingDays({ count: 3 })
    .flatMap((d) => slotsForDay({ doctor, iso: d.iso, busy }).map((s) => ({ iso: d.iso, ...s })))
    .filter((s) => s.free)
    .slice(0, 2);
  assert.equal(free.length, 2, 'need two free slots to prove the rule');
  const base = { slug: profile.clinic.slug, doctorId: doctor.id, name: 'Meera Iyer', phone: '9820011233' };
  await bookingApi.book({ ...base, iso: free[0].iso, time: free[0].time });
  if (free[0].iso === free[1].iso) {
    await assert.rejects(
      () => bookingApi.book({ ...base, iso: free[1].iso, time: free[1].time }),
      /already an appointment for this number/,
    );
  }
});

test('cancelling releases the slot and keeps the record', async () => {
  const profile = await demoClinic();
  const doctor = profile.doctors[0];
  const busy = await bookingApi.busy(profile.clinic.slug, doctor.id);
  const free = bookingDays({ count: 3 })
    .flatMap((d) => slotsForDay({ doctor, iso: d.iso, busy }).map((s) => ({ iso: d.iso, ...s })))
    .find((s) => s.free);
  const booked = await bookingApi.book({
    slug: profile.clinic.slug, doctorId: doctor.id, iso: free.iso, time: free.time,
    name: 'Rohit Sharma', phone: '9820044556',
  });

  // Schema 23: the reference alone neither opens nor cancels a booking.
  assert.equal(await bookingApi.lookup(booked.ref), null);
  assert.deepEqual(await bookingApi.cancel(booked.ref), { cancelled: false, status: 'missing' });
  assert.deepEqual(await bookingApi.cancel(booked.ref, '0000'), { cancelled: false, status: 'missing' });

  const result = await bookingApi.cancel(booked.ref, '4556');
  assert.deepEqual(result, { cancelled: true, status: 'cancelled' });

  const after = await bookingApi.lookup(booked.ref, '4556');
  assert.equal(after.status, 'cancelled');
  assert.equal(typeof after.patient_first, 'string');

  // the slot is bookable again — the record stayed, the time did not
  const busyAfter = await bookingApi.busy(profile.clinic.slug, doctor.id);
  const reopened = slotsForDay({ doctor, iso: free.iso, busy: busyAfter }).find((s) => s.time === free.time);
  assert.equal(reopened.free, true);

  // cancelling twice is not an error, it just does nothing
  assert.deepEqual(await bookingApi.cancel(booked.ref, '4556'), { cancelled: false, status: 'cancelled' });
});

test('an unknown reference opens nothing', async () => {
  await demoClinic();
  assert.equal(await bookingApi.lookup('BK-ZZZZZZ'), null);
  assert.deepEqual(await bookingApi.cancel('BK-ZZZZZZ'), { cancelled: false, status: 'missing' });
});

test('a clinic that has closed online booking answers with its phone number only', async () => {
  globalThis.localStorage = memoryStorage();
  globalThis.window = { dispatchEvent: () => true };
  const { makeDemoWorkspace } = await import('../src/lib/demo-data.js');
  const workspace = makeDemoWorkspace();
  workspace.clinic = { ...workspace.clinic, booking_enabled: false };
  globalThis.localStorage.setItem('myclinic.demo.v1', JSON.stringify(workspace));

  const profile = await bookingApi.profile(workspace.clinic.slug);
  assert.equal(profile.enabled, false);
  assert.deepEqual(profile.doctors, []);
  assert.ok(profile.clinic.phone);
  assert.equal(profile.clinic.booking_note, undefined);
});

/* ------------------------------------------- schema 17: the reference is not a phone */

test('a phone number is not a credential: the "already booked" refusal names no time and no reference', () => {
  // The database used to answer `booking:already:16:30` — the victim's slot — and
  // hand the booking reference to whoever supplied the phone and the time.
  const neutral = bookingErrorMessage('booking:already');
  assert.match(neutral, /already an appointment for this number/i);
  assert.doesNotMatch(neutral, /\d{1,2}:\d{2}/, 'no appointment time in the refusal');

  // An older database still sends the time. It must not reach the screen either.
  const legacy = bookingErrorMessage('booking:already:16:30');
  assert.equal(legacy, neutral);
  assert.doesNotMatch(legacy, /\d{1,2}:\d{2}/);
});

test('the device that booked can collect its reference again; another device learns nothing', async () => {
  const profile = await demoClinic();
  const doctor = profile.doctors[0];
  const busy = await bookingApi.busy(profile.clinic.slug, doctor.id);
  const free = bookingDays({ count: 3 })
    .flatMap((d) => slotsForDay({ doctor, iso: d.iso, busy }).map((s) => ({ iso: d.iso, ...s })))
    .find((s) => s.free);
  assert.ok(free, 'expected a free slot in the demo diary');

  const payload = {
    slug: profile.clinic.slug, doctorId: doctor.id, iso: free.iso, time: free.time,
    name: 'Anita Rao', phone: '98333 22110', reason: 'Cough',
  };
  const mine = 'aaaaaaaa-3333-4333-8333-000000000001';
  const first = await bookingApi.book({ ...payload, clientId: mine });
  assert.match(first.ref, /^SUNR-[ACDEFGHJKLMNPQRTUVWXY2346789]{8}$/);

  // the same device retries (a double tap, or a flaky connection) — same reference
  const retry = await bookingApi.book({ ...payload, clientId: mine });
  assert.equal(retry.ref, first.ref);
  assert.equal(retry.duplicate, true);

  // a different device with the same phone number and the same slot gets nothing
  await assert.rejects(
    () => bookingApi.book({ ...payload, clientId: 'bbbbbbbb-4444-4444-8444-000000000002' }),
    (error) => {
      assert.equal(error.code, 'already-booked');
      assert.doesNotMatch(error.message, /16:30|BK-/);
      return true;
    },
  );
});

/* ------------------------------------------------------------------- token */

/**
 * Schema 45: the number, and nothing but the number.
 *
 * These tests exist because the number is the first thing the public page has ever
 * been allowed to *write* on the patient's behalf. Everything that could go wrong
 * with that is pinned here: the wrong phone gets nothing, the second press is not a
 * second number, a booking for tomorrow is not given one, and a cancelled booking
 * never gets one back.
 */
function tokenWorkspace({ iso = today, status = 'booked', tokenNo = null } = {}) {
  return async () => {
    const profile = await demoClinic();
    const doctor = profile.doctors[0];
    const ws = JSON.parse(globalThis.localStorage.getItem('myclinic.demo.v1'));
    ws.patients = [{
      id: 'pat-token', clinic_id: ws.clinic.id, code: 'PT-90001', full_name: 'Rekha Iyer',
      phone: '98200 47061', email: '', gender: 'Female', dob: null, age_years: 34,
      blood_group: '', address: '', city: '', emergency_contact: '', tags: [], allergies: '',
      notes: '', archived: false, created_at: new Date().toISOString(),
    }, ...(ws.patients ?? [])];
    ws.appointments = [{
      id: 'apt-token', patient_id: 'pat-token', doctor_id: doctor.id, scheduled_on: iso,
      scheduled_at: '09:00', duration_minutes: 15, status, booking_ref: 'SUNR-TKN4ME99',
      source: 'online', created_at: new Date().toISOString(), ...(tokenNo ? { token_no: tokenNo } : {}),
    }, ...(ws.appointments ?? [])];
    globalThis.localStorage.setItem('myclinic.demo.v1', JSON.stringify(ws));
    return { profile, doctor, ws };
  };
}

const highestToken = (doctorId, iso) => {
  const ws = JSON.parse(globalThis.localStorage.getItem('myclinic.demo.v1'));
  return (ws.appointments ?? []).reduce((max, a) => (a.doctor_id === doctorId
    && a.scheduled_on === iso && a.token_no ? Math.max(max, Number(a.token_no)) : max), 0);
};

test('the token label is the desk’s label, padded the same way', () => {
  assert.equal(tokenLabel(4), 'T-04');
  assert.equal(tokenLabel(12), 'T-12');
  assert.equal(tokenLabel(0), 'T-—');
  assert.equal(tokenLabel(null), 'T-—');
});

test('a booking made today takes the next number in the doctor’s own series', async () => {
  await tokenWorkspace()();
  const ws = JSON.parse(globalThis.localStorage.getItem('myclinic.demo.v1'));
  const before = highestToken(ws.appointments.find((a) => a.id === 'apt-token').doctor_id, today);
  const result = await bookingApi.token('SUNR-TKN4ME99', '47061');
  assert.equal(result.found, true);
  assert.equal(result.token, true);
  assert.equal(result.already, false);
  assert.equal(result.token_no, before + 1);
  assert.equal(result.iso, today);
});

test('the second press returns the number the first one took, and says so', async () => {
  await tokenWorkspace()();
  const first = await bookingApi.token('SUNR-TKN4ME99', '47061');
  const second = await bookingApi.token('SUNR-TKN4ME99', '47061');
  assert.equal(second.token_no, first.token_no);
  assert.equal(second.already, true);
});

test('a number already on the appointment is reported, not replaced', async () => {
  await tokenWorkspace({ tokenNo: 7 })();
  const result = await bookingApi.token('SUNR-TKN4ME99', '47061');
  assert.equal(result.token_no, 7);
  assert.equal(result.already, true);
});

test('the wrong last four is told nothing — not even that the booking exists', async () => {
  await tokenWorkspace()();
  assert.deepEqual(await bookingApi.token('SUNR-TKN4ME99', '9999'), { found: false });
  assert.deepEqual(await bookingApi.token('SUNR-XXXXXXXX', '47061'), { found: false });
  // fewer than four digits is not a thinner answer, it is the same empty answer
  assert.deepEqual(await bookingApi.token('SUNR-TKN4ME99', '47'), { found: false });
});

test('a booking for a later day is told so, and takes no number', async () => {
  const later = bookingDays({ count: 3 })[2].iso;
  await tokenWorkspace({ iso: later })();
  const result = await bookingApi.token('SUNR-TKN4ME99', '47061');
  assert.equal(result.found, true);
  assert.equal(result.token, false);
  assert.equal(result.status, 'not_today');
  assert.equal(result.token_no, undefined);
  const ws = JSON.parse(globalThis.localStorage.getItem('myclinic.demo.v1'));
  assert.equal(highestToken(ws.appointments.find((a) => a.id === 'apt-token').doctor_id, later), 0);
});

test('a cancelled booking never gets a number back', async () => {
  await tokenWorkspace({ status: 'cancelled', tokenNo: 3 })();
  const result = await bookingApi.token('SUNR-TKN4ME99', '47061');
  assert.equal(result.token, false);
  assert.equal(result.status, 'cancelled');
});

test('every answer has words a patient can act on, and none of them mention anybody else', () => {
  assert.match(tokenSentence({ found: true, token: true, token_no: 4 }), /T-04/);
  assert.match(tokenSentence({ found: true, token: true, token_no: 4, already: true }), /one you were given/);
  assert.match(tokenSentence({ found: true, token: false, status: 'not_today' }), /day of the visit/);
  assert.match(tokenSentence({ found: true, token: false, status: 'cancelled' }), /cancelled/);
  assert.match(tokenSentence({ found: true, token: false, status: 'read_only' }), /counter/);
  assert.equal(tokenSentence({ found: false }), '');
  for (const status of ['not_today', 'cancelled', 'read_only']) {
    assert.doesNotMatch(tokenSentence({ found: true, token: false, status }), /ahead|wait|queue position|minutes/i);
  }
});

/* ------------------------------------------------------- the token on the page */

/**
 * Wiring, greped rather than rendered — the same way the rest of this suite pins a
 * screen. The failure these catch is silent: a card handed `undefined` for the phone
 * still compiles, still renders, and simply never offers the number.
 */
test('both screens that can offer the number pass the booking, the phone and the day', () => {
  const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
  const booking = read('../src/pages/PublicBooking.jsx');
  const manage = read('../src/pages/BookingManage.jsx');
  assert.match(booking, /<QueueToken reference=\{confirmed\.ref\} phone=\{phone\} iso=\{confirmed\.iso \?\? dayIso\} \/>/);
  assert.match(manage, /<QueueToken reference=\{ref\} phone=\{last4\} iso=\{booking\.iso\} \/>/);
  assert.match(booking, /import QueueToken from '\.\.\/components\/QueueToken\.jsx';/);
  assert.match(manage, /import QueueToken from '\.\.\/components\/QueueToken\.jsx';/);
});

test('the card is not drawn on a day that cannot have a number', () => {
  // Comments first: this file explains at length that it shows nothing but the number,
  // and the words it explains that with are not the words it renders.
  const card = readFileSync(new URL('../src/components/QueueToken.jsx', import.meta.url), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '')
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, '');
  // The whole offer is behind this: a booking for Thursday shows nothing at all, so
  // nobody is invited to press a button whose answer the database already knows.
  assert.match(card, /if \(!reference \|\| !iso \|\| iso !== today\(\)\) return null;/);
  // It asks the library rather than inventing a number or a place in the queue.
  assert.match(card, /await bookingApi\.token\(reference, last4\)/);
  assert.match(card, /tokenLabel\(result\.token_no\)/);
  // And it never renders a position, a wait, or a count of anybody else.
  assert.doesNotMatch(card, /ahead|waiting|wait time|minutes away/i);
});

/* ------------------------------------------------- what a hands-free pass fixed on this page */

/**
 * Stage D's `audit`/`adapt` pass over the booking page. Four things, none of them cosmetic, and
 * all of them the kind that a screenshot looks fine with:
 *
 *  - the step heading promised "Next 14 days" while the page showed the clinic's own horizon;
 *  - the page replaced itself wholesale on confirm, and left focus on a button that no longer
 *    existed, so a keyboard visitor's next Tab started from nowhere;
 *  - the day strip announced itself as a tablist and then disclosed nothing to arrow between;
 *  - the line that changes when a slot is picked said nothing to a screen reader.
 */
test('the booking page tells the truth about its horizon and moves focus with the screen it swaps to', () => {
  const src = readFileSync(new URL('../src/pages/PublicBooking.jsx', import.meta.url), 'utf8');
  // Comments explain the fixes at length; the words they explain with are not the words it renders.
  const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\{\/\*[\s\S]*?\*\/\}/g, '').replace(/^\s*\/\/.*$/gm, '');

  // The horizon is the clinic's number, and the copy follows it.
  assert.match(code, /sub=\{`Next \$\{horizon\} days`\}/);
  assert.doesNotMatch(code, /Next 14 days/, 'the heading must not outlive the default it was designed with');
  assert.match(code, /No free slots in the next \{horizon\} days/, 'and the empty state already agreed with it');

  // Focus follows the view. Every screen the page can swap to has a heading to land on, and the
  // effect runs on a transition rather than on the first paint (arriving is not a transition).
  assert.match(code, /const headingRef = useRef\(null\)/);
  assert.equal((code.match(/<h1 className="pub-h1" tabIndex=\{-1\} ref=\{headingRef\}>/g) ?? []).length, 4,
    'the form, the confirmation, the closed notice and the unavailable notice are all reachable by focus');
  assert.match(code, /headingRef\.current\?\.focus\?\.\(\)/);
  assert.match(code, /if \(lastView\.current === null\) \{ lastView\.current = view; return; \}/,
    'the first paint leaves focus where the browser put it');

  // A group of toggle buttons, because choosing a date discloses no panel.
  assert.match(code, /role="group" aria-label="Choose a date"/);
  assert.doesNotMatch(code, /role="tablist"/);
  assert.doesNotMatch(code, /role="tab"/);
  assert.match(code, /aria-pressed=\{dayIso === d\.iso\}/, 'the chosen day is pressed, the way the doctor cards are');

  // The chosen slot is announced when it changes, because it changes without the visitor moving.
  assert.match(code, /aria-live="polite"/);
});
