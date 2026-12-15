import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  ROOM_LIMIT, canCallNext, roomFullMessage, roomSeats, queueBoard, queueState, tokenLabel,
} from '../src/lib/queue.mjs';
import { ageText, boardAgeNote, boardSummary, clockText, deskColumns, isStale, publicColumns, BOARD_REFRESH_MS, BOARD_STALE_MS } from '../src/lib/waiting-board.mjs';
import * as barrel from '../src/lib/logic.mjs';

/*
 * v1.35.0 — two seats in the consulting room.
 *
 * The board used to return one `serving` per doctor while "Call next" flipped a
 * second token to `in-consult` unconditionally. The data could therefore hold two
 * people in the room and every screen showed only one. These tests hold the two
 * seats, the limit that refuses a third, and the three screens that must agree.
 */

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const read = (p) => readFileSync(join(root, p), 'utf8');
/** Comments may name a forbidden pattern without containing it. */
const code = (p) => read(p)
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/(^|[^:])\/\/.*$/gm, '$1');

const ISO = '2026-11-10';
const doctors = [
  { id: 'd1', full_name: 'Dr One', role: 'doctor', specialty: 'General Physician' },
  { id: 'd2', full_name: 'Dr Two', role: 'doctor', specialty: 'Pediatrics' },
  { id: 'fd', full_name: 'Front Desk', role: 'frontdesk' },
];
const patients = [
  { id: 'p9', full_name: 'Patient Nine' },
  { id: 'p10', full_name: 'Patient Ten' },
  { id: 'p11', full_name: 'Patient Eleven' },
  { id: 'p12', full_name: 'Patient Twelve' },
];
const appt = (id, patient_id, token_no, status, doctor_id = 'd1', at = '09:00') => ({
  id, patient_id, doctor_id, token_no, status, scheduled_on: ISO, scheduled_at: at,
});

/** T-09 talking, T-10 waiting inside the room, T-11 still at the desk. */
const twoInRoom = [
  appt('a9', 'p9', 9, 'in-consult', 'd1', '09:00'),
  appt('a10', 'p10', 10, 'in-consult', 'd1', '09:10'),
  appt('a11', 'p11', 11, 'checked-in', 'd1', '09:20'),
  appt('a12', 'p12', 12, 'booked', 'd1', '09:30'),
];
const boardOf = (appointments) => queueBoard({ appointments, patients, doctors, iso: ISO, doctorId: 'd1' });

test('the room has exactly two seats and the gate matches', () => {
  assert.equal(ROOM_LIMIT, 2);
  assert.equal(canCallNext([]), true);
  assert.equal(canCallNext([{}, {}]), false);
  assert.equal(canCallNext([{}, {}, {}]), false);
  assert.equal(canCallNext(), true, 'a missing list must not be read as a full room');
  assert.equal(canCallNext('nonsense'), true, 'a bad argument must not be read as a full room');
});

test('the refusal names the people already in the room', () => {
  assert.equal(roomFullMessage([]), '');
  assert.equal(roomFullMessage([{ token_no: 4 }]), '', 'one seat taken is not full');
  const two = roomFullMessage([{ token_no: 4 }, { token_no: 5 }]);
  assert.match(two, /Room is full — T-04 and T-05 are already in the room\./);
  assert.match(two, /Mark one as seen before calling another\./);
  // Legacy data can hold three. The message still lists every token, not just two.
  const three = roomFullMessage([{ token_no: 4 }, { token_no: 5 }, { token_no: 6 }]);
  assert.match(three, /T-04, T-05 and T-06 are already in the room/);
  assert.equal(roomFullMessage(), '');
});

test('roomSeats labels the first as Talking and the rest as Waiting in room', () => {
  assert.deepEqual(roomSeats([]), []);
  const seats = roomSeats([{ token_no: 9 }, { token_no: 10 }, { token_no: 11 }]);
  assert.equal(seats.length, 3);
  assert.deepEqual(seats.map((s) => s.label), ['Talking', 'Waiting in room', 'Waiting in room']);
  assert.deepEqual(seats.map((s) => s.primary), [true, false, false]);
  assert.deepEqual(seats.map((s) => s.tone), ['accent', 'warn', 'warn']);
  assert.equal(seats[0].appt.token_no, 9, 'the seats keep token order, not array-of-labels order');
  assert.equal(roomSeats('nonsense').length, 0);
});

test('every seat owns its own Consult and Done, named when two are in the room', () => {
  const one = roomSeats([{ token_no: 9 }]);
  assert.equal(one[0].token, 'T-09');
  assert.equal(one[0].consultLabel, 'Consult', 'a lone seat needs no token in the label');
  assert.equal(one[0].doneLabel, 'Done');

  const two = roomSeats([{ token_no: 9 }, { token_no: 10 }]);
  assert.deepEqual(two.map((x) => x.consultLabel), ['Consult T-09', 'Consult T-10']);
  assert.deepEqual(two.map((x) => x.doneLabel), ['Done T-09', 'Done T-10']);
  assert.equal(new Set(two.map((x) => x.consultLabel)).size, 2, 'two Consult buttons must be distinguishable');

  const three = roomSeats([{ token_no: 9 }, { token_no: 10 }, { token_no: 11 }]);
  assert.deepEqual(three.map((x) => x.consultLabel), ['Consult T-09', 'Consult T-10', 'Consult T-11']);
  assert.deepEqual(three.map((x) => x.appt.token_no), [9, 10, 11], 'labels follow the appointment, not the slot');
});

test('queueBoard reports both people in the room, in token order', () => {
  const row = boardOf(twoInRoom).rows[0];
  assert.equal(row.inRoom.length, 2);
  assert.deepEqual(row.inRoom.map((a) => a.token_no), [9, 10]);
  assert.equal(row.roomCount, 2);
  assert.equal(row.roomLimit, ROOM_LIMIT);
  assert.equal(row.canCallNext, false);
  assert.match(row.roomFull, /T-09 and T-10/);
  assert.deepEqual(row.seats.map((s) => s.label), ['Talking', 'Waiting in room']);
  // `serving` is kept as the first seat so every older reader still works.
  assert.equal(row.serving.token_no, 9);
  assert.equal(row.serving, row.inRoom[0]);
  assert.equal(row.next.token_no, 11);
  assert.equal(row.waiting.length, 1, 'only checked-in tokens are waiting');
  assert.equal(row.booked.length, 1, 'not-arrived tokens stay separate');
});

test('totals.serving counts people, not doctors with someone in the room', () => {
  const board = boardOf(twoInRoom);
  assert.equal(board.totals.serving, 2);
  assert.equal(board.totals.inRoom, 2);
  // Two doctors with one each is still two people — but the old implementation
  // reached that number for the wrong reason, so pin the single-doctor case too.
  const split = queueBoard({
    appointments: [
      appt('a9', 'p9', 9, 'in-consult', 'd1'),
      appt('a1', 'p10', 1, 'in-consult', 'd2'),
    ],
    patients, doctors, iso: ISO,
  });
  assert.equal(split.totals.serving, 2);
  assert.equal(split.rows[0].roomCount, 1);
  assert.equal(split.rows[1].roomCount, 1);
});

test('one seat free: a call fills it, completing one frees it again', () => {
  const one = [
    appt('a9', 'p9', 9, 'in-consult'),
    appt('a10', 'p10', 10, 'checked-in'),
    appt('a11', 'p11', 11, 'checked-in'),
  ];
  let row = boardOf(one).rows[0];
  assert.equal(row.roomCount, 1);
  assert.equal(row.canCallNext, true, 'the second seat is free');
  assert.equal(row.roomFull, '');
  assert.deepEqual(row.seats.map((s) => s.label), ['Talking']);

  // The desk calls T-10 in. Nothing in the board changes shape, only the count.
  row = boardOf(one.map((a) => a.id === 'a10' ? { ...a, status: 'in-consult' } : a)).rows[0];
  assert.equal(row.roomCount, 2);
  assert.equal(row.canCallNext, false, 'a third call must be refused');
  assert.deepEqual(row.seats.map((s) => s.label), ['Talking', 'Waiting in room']);
  assert.equal(row.next.token_no, 11, 'the third token stays at the desk');

  row = boardOf(one.map((a) => a.id === 'a9' ? { ...a, status: 'completed' } : a)).rows[0];
  assert.equal(row.roomCount, 0);
  assert.equal(row.canCallNext, true, 'completing the consultation frees a seat');
});

test('the existing one-token board is unchanged (older clients and seeds)', () => {
  const row = boardOf([
    appt('a9', 'p9', 9, 'completed'),
    appt('a10', 'p10', 10, 'in-consult'),
    appt('a11', 'p11', 11, 'checked-in'),
    appt('a12', 'p12', 12, 'booked'),
  ]).rows[0];
  assert.equal(row.serving.token_no, 10);
  assert.equal(row.inRoom.length, 1);
  assert.equal(row.seats.length, 1);
  assert.equal(row.seats[0].label, 'Talking');
  assert.equal(row.next.token_no, 11);
  assert.equal(row.waiting.length, 1);
  assert.equal(row.booked.length, 1);
  assert.equal(row.completed.length, 1);
  assert.equal(row.issued, 4);
  assert.equal(row.nextToken, 13);
  assert.equal(row.canCallNext, true);
  assert.equal(queueState({ status: 'in-consult' }).label, 'In the room');
  assert.equal(tokenLabel(9), 'T-09');
});

test('the four new names are in the barrel, by identity', () => {
  assert.equal(barrel.ROOM_LIMIT, ROOM_LIMIT);
  assert.equal(barrel.canCallNext, canCallNext);
  assert.equal(barrel.roomFullMessage, roomFullMessage);
  assert.equal(barrel.roomSeats, roomSeats);
});

/* -------------------------------------------------------------- page ratchets --
 * A rule that lives only in a test is a rule that will drift. These hold the
 * three screens to the board: the card must render the seats (not a single
 * `serving`), every call-in path must go through the guarded function, and the
 * display and dashboard must read the whole room.
 */
test('the queue card renders the seats, not one hard-coded serving row', () => {
  const q = code('src/pages/Queue.jsx');
  assert.match(q, /row\.seats\.map\(/, 'the room card must iterate the seats');
  assert.match(q, /seat\.label/, 'the Talking / Waiting in room labels come from the lib');
  assert.match(q, /row\.roomCount \/ row\.roomLimit|roomCount.*roomLimit/, 'the N / 2 badge');
  assert.match(q, /row\.roomFull/, 'the inline reason when the room is full');
  assert.match(q, /seat\.primary \?/, 'the first seat is the large one');
  assert.doesNotMatch(q, /row\.serving \?/, 'no single-serving room card is left');
});

test('each seat renders its own Consult and Done on its own appointment', () => {
  const q = code('src/pages/Queue.jsx');
  assert.match(q, /seat\.consultLabel/, 'Consult labels come from roomSeats()');
  assert.match(q, /seat\.doneLabel/, 'Done labels come from roomSeats()');
  assert.match(q, /startConsultation\(\{ appointment: seat\.appt \}\)/, 'Consult opens this seat, not seats[0]');
  assert.match(q, /markDone\(seat\.appt\)/, 'Done completes this seat, not seats[0]');
  assert.doesNotMatch(q, /startConsultation\(\{ appointment: row\.seats\[0\] \}\)/, 'no shared Consult for the first seat only');
  assert.doesNotMatch(q, /row\.seats\.length > 1 \? `Done/, 'no token-naming rule left inline in JSX');
  // Both buttons live inside the seat map, not in a row beneath it.
  const mapAt = q.indexOf('row.seats.map((seat) => (');
  const callAt = q.indexOf('onClick={() => callIn(row)}');
  assert.ok(mapAt > -1 && callAt > mapAt, 'the seats map comes before the shared call-in button');
  assert.ok(q.indexOf('startConsultation({ appointment: seat.appt })') > mapAt && q.indexOf('startConsultation({ appointment: seat.appt })') < callAt,
    'the per-seat Consult is inside the seats block');
});

test('every control that calls a patient in goes through the guarded callIn', () => {
  const q = code('src/pages/Queue.jsx');
  // The token table no longer wires the click inline: its Call in is an action
  // descriptor (`run: () => callIn(doctorRow, appt)`) so the same intent can sit in
  // the ⋯ menu. Same guard, three entry points.
  const clicks = [...q.matchAll(/onClick=\{\(\) => callIn\(/g)].length;
  const runs = [...q.matchAll(/run: \(\) => callIn\(/g)].length;
  assert.equal(clicks + runs, 3, 'the room card, Up next and the token row all use callIn');
  assert.match(q, /canCallNext\(live\.inRoom\)/, 'the limit is re-read from fresh state');
  assert.match(q, /callingRef\.current/, 'a double click cannot write twice');
  assert.doesNotMatch(q, /setStatus\(appt, 'in-consult', 'Called in\.'\)/, 'no unguarded write left');
  assert.match(q, /disabled=\{!row\.canCallNext \|\| !isToday\}/, 'Call next is disabled when full');
});

test('the display is a room-sized board, not a card, and it is the same board the public link serves', () => {
  const q = code('src/pages/Queue.jsx');
  const display = q.slice(q.indexOf('export function WaitingDisplay('));
  // One component, two readers: the desk feeds it deskColumns(board), the public page feeds it
  // publicColumns(payload) of public_waiting_board. If they ever fork, the wall and the desk
  // can disagree — which is exactly what a waiting room cannot afford.
  assert.match(display, /WaitingBoardView/, 'the display renders the shared board');
  assert.match(display, /deskColumns\(board\)/, 'from the queue the desk is already holding');
  assert.match(display, /publicHref/, 'and it offers the link to put on the television');
  assert.doesNotMatch(display, /patientOf|patient_id|full_name/, 'the display never reaches for a patient');
  assert.doesNotMatch(display, /Token numbers can be shared/, 'the old three-line card is gone');

  const view = code('src/components/WaitingBoardView.jsx');
  assert.match(view, /Please wait in the lounge until staff call you by name/, 'never direct a waiting patient in before a call');
  assert.match(view, /Now serving/, 'the token in the room is the largest thing on the board');
  assert.match(view, /requestFullscreen/, 'a tablet or television can take the whole screen');
  assert.match(view, /boardAgeNote/, 'a board that has gone quiet says so, from one tested line');
  assert.doesNotMatch(view, /patientOf|full_name|phone|booking_ref|reason/, 'nothing but numbers and doctor names');
  assert.match(view, /Called next/, 'the waiting strip is part of the same board');

  // The numbers the board prints come from one reducer, tested directly below.
  const lib = read('src/lib/waiting-board.mjs');
  assert.match(lib, /export function deskColumns/);
  assert.match(lib, /export function publicColumns/);
  assert.doesNotMatch(lib, /patient_id/, 'the reducer never carries a patient forward');
  assert.doesNotMatch(lib, /patientOf|reason|booking_ref/, 'nor a reason or a reference');

  const d = code('src/pages/Dashboard.jsx');
  assert.match(d, /board\.totals\.serving/, 'the "N in the room" count reads the total');
  assert.match(d, /r\.inRoom\.length \? r\.inRoom\.map/, 'the strip lists both tokens');
});

test('desk, wall and the patient’s own tab are three readers of one reducer', () => {
  // The plan for schema 49 named this as the risk: a third screen that reduces the room its own way
  // would let the wall and the phone disagree about the same queue. So the patient's card does not
  // count anything itself — it asks `patientPosition`, which is `publicColumns` plus arithmetic.
  const lib = code('src/lib/waiting-board.mjs');
  assert.match(lib, /export function publicColumns/, 'the one reducer the wall uses');
  assert.match(lib, /export function deskColumns/, 'and the desk');
  assert.match(lib, /export function patientPosition/, 'and now the tab');
  const position = lib.slice(lib.indexOf('export function patientPosition'));
  assert.match(position, /publicColumns\(payload\)/, 'the tab reads the same columns, not the payload');
  assert.doesNotMatch(position, /payload\.doctors/, 'it never walks the raw payload behind the reducer');

  const panel = code('src/components/WaitingRoomTab.jsx');
  assert.match(panel, /patientPosition\(board, card\.token_no/, 'the card asks it for the position');
  assert.doesNotMatch(panel, /\.next\.filter\(|notArrived|\bcalled\b\s*:/, 'and counts nothing itself');
});

test('the public board is a route of its own: read-only, and it cannot book', () => {
  const app = code('src/App.jsx');
  assert.match(app, /path="\/board" element=\{<WaitingBoard \/>\}/, 'the bare link is a route, not a crash');
  assert.match(app, /path="\/board\/:slug"/, 'the clinic link is a route');
  assert.match(app, /const PUBLIC_SCREEN =/, 'the public screen is one list');
  assert.ok(app.includes('|board(\\/|$)'), 'and that list knows about /board');

  const page = code('src/pages/WaitingBoard.jsx');
  assert.match(page, /bookingApi\.board\(slug\)/, 'it reads public_waiting_board');
  assert.match(page, /publicColumns/, 'and renders the shared board');
  assert.match(page, /BOARD_REFRESH_MS/, 'it updates itself');
  assert.doesNotMatch(page, /navigate\(|useNavigate|Button|bookingApi\.book\(|bookingApi\.token\(/,
    'no book, no create-token, no button that writes');

  const api = code('src/lib/public-booking.mjs');
  assert.match(api, /public_waiting_board/, 'the api calls the RPC by name');
  assert.match(api, /async board\(slug\)/, 'and it is one method');

  // The booking page may point at the board, and only at the board.
  const booking = code('src/pages/PublicBooking.jsx');
  assert.match(booking, /\/board\/\$\{encodeURIComponent\(profile\.clinic\.slug\)\}/, 'the booking link shows the board');
  assert.doesNotMatch(booking, /board.*(Book now|Confirm appointment)/, 'without becoming a second way to book');
});

test('one patient, one appointment a day — said in the words the desk reads', async () => {
  const { sameDayClash, explainSameDayClash } = await import('../src/lib/schedule.mjs');
  const appts = [
    { id: 'a1', patient_id: 'p1', scheduled_on: ISO, scheduled_at: '10:00', status: 'booked', token_no: 5 },
    { id: 'a2', patient_id: 'p2', scheduled_on: ISO, scheduled_at: '10:15', status: 'booked', token_no: 6 },
  ];
  assert.equal(sameDayClash(appts, { patient_id: 'p1', scheduled_on: ISO })?.id, 'a1', 'the second booking is found');
  assert.equal(sameDayClash(appts, { patient_id: 'p1', scheduled_on: ISO, id: 'a1' }), null, 'a reschedule of the same row is not a clash');
  assert.equal(sameDayClash(appts, { patient_id: 'p3', scheduled_on: ISO }), null, 'another patient is not a clash');
  assert.equal(sameDayClash(appts, { patient_id: 'p1', scheduled_on: '2026-11-11' }), null, 'another day is not a clash');
  assert.equal(sameDayClash([{ ...appts[0], status: 'cancelled' }], { patient_id: 'p1', scheduled_on: ISO }), null,
    'a cancelled booking is not a queue: cancel, then book');
  assert.match(explainSameDayClash(appts[0]), /token 05 at 10:00/, 'the sentence names the booking in the way');
  assert.match(explainSameDayClash(appts[0]), /One visit a day/, 'and the rule');

  // The database's refusal is translated too, not printed raw (schema 46, errcode 53400).
  const { describeAppointmentWriteError } = await import('../src/lib/appointment-write.mjs');
  const { describeTokenWriteError } = await import('../src/lib/token-write.mjs');
  const refusal = { code: '53400', message: 'one-visit-per-day: this patient already has token 05 at 10:00 on 14 Dec — cancel that booking before making another' };
  assert.match(describeAppointmentWriteError(refusal), /token 05 at 10:00/, 'the booking is named');
  assert.match(describeAppointmentWriteError(refusal), /Nothing was booked/, 'and the outcome is stated');
  assert.doesNotMatch(describeAppointmentWriteError(refusal), /one-visit-per-day/, 'the token is not shown to a person');
  assert.match(describeTokenWriteError(refusal), /No second token was issued/);

  // The desk is never made to wait for the round trip to hear it.
  const form = code('src/components/AppointmentForm.jsx');
  assert.match(form, /sameDayClash\(fresh\.appointments/, 'the form checks before it writes');
});

test('the board reducer: two readers, one shape, and only numbers come out of the second', () => {
  const desk = deskColumns(boardOf(twoInRoom));
  assert.equal(desk.length, 1, 'one doctor, one column');
  assert.equal(desk[0].name, 'Dr One', 'the doctor is named: a token belongs to somebody');
  assert.equal(desk[0].serving, 9, 'the first in the room is now serving');
  assert.deepEqual(desk[0].next, [11], 'checked-in tokens are the ones called next');
  assert.equal(desk[0].expected, 1, 'a booked token is counted, never printed');
  assert.equal(JSON.stringify(desk).includes('Patient'), false, 'no patient name reaches the board');

  const pub = publicColumns({
    doctors: [{ id: 'd1', name: 'Dr One', specialty: 'General Physician', serving: 7, in_room: [7], called: [8, 9], waiting: [10], done: 3, issued: 6 }],
  });
  assert.deepEqual(pub[0], {
    id: 'd1', name: 'Dr One', specialty: 'General Physician', color: '', serving: 7,
    inRoom: [7], next: [8, 9], notArrived: [10], expected: 1, done: 3, issued: 6,
  });
  assert.deepEqual(publicColumns(null), [], 'no payload is an empty board, not a crash');
  assert.deepEqual(publicColumns({ found: false }), [], 'a closed clinic renders nothing');

  const sum = boardSummary(pub);
  assert.equal(sum.waiting, 2);
  assert.equal(sum.done, 3);

  // The clock and the honesty line are data, so they can be pinned without a browser.
  assert.equal(clockText(new Date(2026, 11, 14, 9, 5)), '09:05');
  assert.equal(ageText(1_000, 1_000), 'just now');
  assert.equal(ageText(1_000, 1_000 + 12_000), '12 s ago');
  assert.equal(ageText(1_000, 1_000 + 300_000), '5 min ago');
  assert.equal(isStale(1_000, 1_000 + 30_000), false, 'a fresh board is not stale');
  assert.equal(isStale(1_000, 1_000 + 120_000), true, 'two minutes of silence is stale');
  assert.equal(isStale(null), false, 'no timestamp is not a claim of staleness');
  assert.ok(BOARD_REFRESH_MS >= 10_000 && BOARD_REFRESH_MS <= 60_000, 'the poll interval is a television interval');
});

test('the limit is one constant, not a number repeated in the screens', () => {
  const q = code('src/pages/Queue.jsx');
  assert.doesNotMatch(q, /roomLimit:\s*2|< 2\b/, 'the screen must not invent its own limit');
  assert.equal((read('src/lib/queue.mjs').match(/export const ROOM_LIMIT = 2;/g) ?? []).length, 1);
});

/* ------------------------------------------------------------------ a quiet queue
 *
 * Stage D's critique of the board found the one sentence on it that was not true. The public
 * board re-asks every 15s, so going quiet past `BOARD_STALE_MS` really is a fault and it says so.
 * The desk's board does not poll — it is handed the queue the desk is working from — and a queue
 * that stops changing on a quiet afternoon was being reported on the lounge television as a
 * screen that had died. These pin the difference, because the failure is invisible to whoever
 * writes it: it only appears in a room full of patients, ninety seconds after the last token.
 */
test('a quiet queue is not a dead screen: the age line knows which board it is on', () => {
  const t0 = 1_000_000;

  // The public board polls. Its last answer being old is a real fault, and it says so.
  const silent = { updatedAt: t0, now: t0 + BOARD_STALE_MS + 1 };
  assert.deepEqual(boardAgeNote(silent), { stale: true, text: 'This screen has stopped updating — ask at the desk.' });
  assert.equal(boardAgeNote({ updatedAt: t0, now: t0 + BOARD_STALE_MS }).stale, false, 'the threshold is not off by one');

  // The desk's board does not. Six hours of an unchanged queue is a clinic with nothing new to say.
  for (const gap of [BOARD_STALE_MS + 1, 20 * 60_000, 6 * 3_600_000]) {
    const note = boardAgeNote({ updatedAt: t0, now: t0 + gap, polling: false });
    assert.equal(note.stale, false, `the desk board claimed to be stale after ${gap} ms`);
    assert.doesNotMatch(note.text, /stopped updating|ask at the desk/, 'and told the room to go and ask');
    assert.match(note.text, /follows this desk/, 'it says what the numbers follow instead');
  }

  // Fresh numbers on either board: the age, and a promise only where the promise is kept.
  assert.deepEqual(boardAgeNote({ updatedAt: t0, now: t0 + 5_000 }),
    { stale: false, text: 'Numbers from 5 s ago · updates by itself' });
  assert.deepEqual(boardAgeNote({ updatedAt: t0, now: t0 + 5_000, refreshing: true }),
    { stale: false, text: 'Numbers from 5 s ago · refreshing' });
  assert.deepEqual(boardAgeNote({ updatedAt: t0, now: t0 + 5_000, polling: false, refreshing: true }),
    { stale: false, text: 'Numbers from 5 s ago · follows this desk' },
    'a board that does not poll never claims to be refreshing');

  // No numbers at all is the empty note, not a claim about staleness.
  assert.deepEqual(boardAgeNote({ updatedAt: null, emptyNote: 'Nothing today.' }), { stale: false, text: 'Nothing today.' });
  assert.deepEqual(boardAgeNote({}), { stale: false, text: '' });
  assert.deepEqual(boardAgeNote(), { stale: false, text: '' }, 'and no argument is an empty board, not a crash');

  // The wiring: the desk opts out, the public board does not have to.
  assert.match(code('src/pages/Queue.jsx'), /polling=\{false\}/, 'the desk board declares that it is not a poller');
  assert.doesNotMatch(code('src/pages/WaitingBoard.jsx'), /polling=\{false\}/, 'the public board polls, and keeps the alarm');
});

/*
 * The veto, part one: the shape the board is built from is closed.
 *
 * A design pass cannot put a patient on the wall without changing this test, because a field it
 * could read would have to be a key here first. `serving`, `next`, `expected`, `done` and `issued`
 * are numbers; `name` and `specialty` are the doctor's, and the doctor is who a token belongs to.
 */
test('a column is eleven keys, and none of them can hold a patient', () => {
  // `notArrived` is the tenth, added by schema 49. It was a count and nothing else, which a wall can
  // live with and a patient cannot: the card has to tell "my number has been handed out and I am not
  // checked in" from "my number is not in this room", and those are two different sentences. It is
  // numbers, like everything else here — the names of the people holding them never reach the board.
  const keys = ['id', 'name', 'specialty', 'color', 'serving', 'inRoom', 'next', 'notArrived', 'expected', 'done', 'issued'];
  assert.deepEqual(Object.keys(deskColumns(boardOf(twoInRoom))[0]).sort(), [...keys].sort());
  const pub = publicColumns({ doctors: [{ id: 'd1', name: 'Dr One', specialty: 'General Physician', serving: 7, in_room: [7, 9], called: [8], waiting: [10, 11], done: 1, issued: 3 }] });
  assert.deepEqual(Object.keys(pub[0]).sort(), [...keys].sort());
  assert.deepEqual(pub[0].inRoom, [7, 9], 'the room holds two, and both are published');
  assert.deepEqual(pub[0].next, [8], 'only checked-in tokens are called next');
  assert.deepEqual(pub[0].notArrived, [10, 11], 'and the ones who have not arrived are numbers, never names');
  assert.equal(pub[0].expected, 2, 'the count the wall prints is still the count');
  for (const key of ['serving', 'expected', 'done', 'issued']) {
    assert.equal(typeof pub[0][key], 'number', `${key} is a number`);
  }
  assert.ok(pub[0].next.every((n) => typeof n === 'number'), 'and the tokens are numbers');
});

/*
 * The veto, part two: the board is rendered, and every word it prints is accounted for.
 *
 * `tests/design-waivers.test.mjs` says a waiver has to be read on the line the detector reads;
 * this says the same about a sentence. The allowed vocabulary below is the whole of what a
 * waiting room may be told, and anything else that appears on that screen has to be added here on
 * purpose — which is the moment somebody asks whether it belongs on a wall.
 */
test('the board prints nothing but numbers, doctor names, and sentences listed here', async () => {
  const { createServer } = await import('./helpers/vite-server.mjs');
  const React = (await import('react')).default;
  const { renderToStaticMarkup } = await import('react-dom/server');
  const server = await createServer({ server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' });
  try {
    const { default: WaitingBoardView } = await server.ssrLoadModule('/src/components/WaitingBoardView.jsx');
    const el = React.createElement;

    // The sentences the board owns, and the only ones it may own.
    const OWN_SENTENCES = [
      '· Waiting room',
      'Now serving',
      'Called next',
      'None waiting',
      'yet to arrive',
      'seen',
      'Please wait in the lounge until staff call you by name. A token number on its own is not a call.',
      'This screen has stopped updating — ask at the desk.',
      'Numbers from',
      '· updates by itself',
      '· refreshing',
      '· follows this desk',
      'The numbers on this screen are unavailable. Ask at the desk.',
      'No doctors on the board right now.',
      'Ask at the desk.',
      'Loading the queue…',
      'No tokens have been issued today.',
    ];
    // Everything else on the screen is either one of these words or came from the payload.
    const fromData = ['Sunrise', 'Clinic', 'Dr', 'One', 'General', 'Physician', 'Monday', 'Dec'];
    // `ageText()` is the board's only formatter, and these are all the words it can produce.
    const fromFormatting = ['just', 'now', 's', 'min', 'h', 'ago'];

    const words = (html) => html
      .replace(/<[^>]*>/g, ' ')
      .replace(/&amp;/g, '&')
      .split(/\s+/)
      .map((w) => w.trim())
      .filter(Boolean)
      .map((w) => w.replace(/^[·—–,.;:]+|[·—–,.;:]+$/g, ''))
      .filter(Boolean);

    const allowed = new Set([
      ...words(OWN_SENTENCES.join(' ')).map((w) => w.toLowerCase()),
      ...fromData.map((w) => w.toLowerCase()),
      ...fromFormatting,
    ]);
    const isNumber = (w) => /^[0-9]+$/.test(w) || /^T-[0-9]+$/.test(w) || /^\+[0-9]+$/.test(w) || /^[0-9]{2}:[0-9]{2}$/.test(w);

    const columns = [{
      id: 'd1', name: 'Dr One', specialty: 'General Physician', color: '', serving: 9, next: [10, 11], expected: 2, done: 3, issued: 9,
    }];
    const full = renderToStaticMarkup(el(WaitingBoardView, {
      clinic: 'Sunrise Clinic', columns, dayIso: '2026-12-14', updatedAt: Date.now(), polling: false,
    }));
    const strange = words(full).filter((w) => !isNumber(w) && !allowed.has(w.toLowerCase()));
    assert.deepEqual(strange, [], `the board printed words no one agreed to: ${strange.join(' | ')}`);

    // The three states a stranger can land on, rendered rather than described.
    const empty = renderToStaticMarkup(el(WaitingBoardView, { clinic: 'Sunrise Clinic', columns: [], loading: true }));
    assert.match(empty, /Loading the queue…/);
    const none = renderToStaticMarkup(el(WaitingBoardView, { columns: [], dayIso: '2026-12-14', updatedAt: Date.now() }));
    assert.match(none, /No doctors on the board right now/);
    const broken = renderToStaticMarkup(el(WaitingBoardView, { columns, updatedAt: Date.now(), error: 'This clinic has not switched its waiting room on yet.' }));
    assert.match(broken, /This clinic has not switched its waiting room on yet/);
    assert.match(broken, /The numbers on this screen are unavailable. Ask at the desk./);

    // And the veto that matters most: a payload carrying a patient still prints nothing of it.
    const poisoned = [{
      id: 'd1', name: 'Dr One', specialty: 'General Physician', color: '', serving: 9, next: [10], expected: 1, done: 0, issued: 9,
      patient_name: 'Asha Rao', full_name: 'Asha Rao', phone: '98200 11223', booking_ref: 'SUNR-4K7P2QXF', reason: 'fever since yesterday',
      patient_id: 'p9',
    }];
    const html = renderToStaticMarkup(el(WaitingBoardView, { clinic: 'Sunrise Clinic', columns: poisoned, dayIso: '2026-12-14', updatedAt: Date.now() }));
    for (const secret of ['Asha', 'Rao', '98200', 'SUNR-4K7P2QXF', 'fever']) {
      assert.equal(html.includes(secret), false, `the board rendered "${secret}" from a field it does not own`);
    }
  } finally {
    await server.close();
  }
});
