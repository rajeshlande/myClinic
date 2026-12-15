import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { patientPosition, publicColumns, PATIENT_REFRESH_MS } from '../src/lib/waiting-board.mjs';

/**
 * 1.85.0 — the waiting room, for the patient in it.
 *
 * Schema 49 answers "where am I" three ways and then stops being asked; the tab then watches
 * `public_waiting_board`, because calling the claim every twenty seconds would spend a five-an-hour
 * budget in ninety. That makes `patientPosition()` the most load-bearing line in the release: it is
 * a *second* implementation of the database's arithmetic (`queue_position`, §49), and if the two
 * ever disagree the patient reads a number nobody computed.
 *
 * So the first test here is not about the tab at all. It is the arithmetic, run against the payload
 * shape the RPC actually returns, including the decision that cost the most argument: **a booked
 * token is not ahead of you.** The rest are the promises the screens make — one refusal for every
 * failure, no time promised, one assertive region, and a poll that reads the board.
 */

const ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8');
const code = (rel) => read(rel).replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

/** The payload `public_waiting_board(slug)` returns, cut down to one doctor: serving 4, 5 and 6
 *  checked in, 7 the patient, 8 handed out to somebody who has not arrived. */
const board = {
  found: true,
  doctors: [
    { id: 'dr-a', name: 'Dr A', serving: 4, in_room: [4], called: [5, 6, 7], waiting: [8], done: 3, issued: 8 },
  ],
};

test('the patient’s position is the database’s arithmetic, not a second opinion', () => {
  const mine = patientPosition(board, 7);
  assert.equal(mine.ahead, 2, 'two tokens are checked in below mine');
  assert.deepEqual(mine.next, [5, 6], 'and they are the next two to be called');
  assert.equal(mine.serving, 4, 'the room is named');
  assert.equal(mine.arrived, true);
  assert.equal(mine.inRoom, false);

  // The decision: 8 has a token and has not reached the desk, so it is not a person in the queue.
  const eight = patientPosition(board, 8);
  assert.equal(eight.arrived, false, 'a booked token is not in the room');
  assert.equal(eight.ahead, 3, 'and the three checked-in tokens below it are the whole queue');
  assert.deepEqual(eight.next, [5, 6], 'next is still the two about to be called');

  // In the room.
  assert.equal(patientPosition(board, 4).inRoom, true);

  // A number that is not in the room at all is not a position — the card says "no longer in the
  // queue" rather than inventing a count of zero.
  assert.equal(patientPosition(board, 99), null);
  assert.equal(patientPosition(board, null), null);
  assert.equal(patientPosition(board, 'x'), null);
});

test('the rule in the tab and the rule in the schema are the same sentence', () => {
  // `queue_position` (§49) counts `status = 'checked-in'` and `token_no < p_token`. The tab has to
  // agree *and* has to be seen agreeing, so both halves are read from the files they live in.
  const schema = read('supabase/schema.sql');
  const start = schema.indexOf('create or replace function public.queue_position(');
  const body = schema.slice(start, schema.indexOf('$fn$;', start));
  assert.match(body, /a\.status = 'checked-in'/);
  assert.match(body, /a\.token_no < p_token/);
  assert.doesNotMatch(body, /'booked'/, 'the database never counts a booked token either');

  const lib = code('src/lib/waiting-board.mjs');
  assert.match(lib, /const aheadOf = \(c\) => c\.next\.filter\(\(n\) => n < mine\)/,
    'the tab counts the checked-in numbers, from the column that holds them');
  assert.match(lib, /next: ahead\.slice\(0, 2\)/, 'and prints exactly two of them');
  assert.doesNotMatch(lib, /notArrived\.filter\(\(n\) => n < mine\)\.length/, 'a booked token is never added to ahead');
});

test('two doctors can both hold token 07, and the tie is broken with what the tab knows', () => {
  const ambiguous = {
    found: true,
    doctors: [
      { id: 'dr-a', name: 'Dr A', serving: 2, in_room: [2], called: [5, 6, 7], waiting: [], done: 1, issued: 7 },
      { id: 'dr-b', name: 'Dr B', serving: 9, in_room: [9], called: [7], waiting: [], done: 4, issued: 9 },
    ],
  };
  // The narrow door withholds the doctor, so the tab can be told one thing it does know: the
  // `serving` number the claim returned.
  assert.equal(patientPosition(ambiguous, 7, { serving: 9 }).doctor, 'Dr B');
  assert.equal(patientPosition(ambiguous, 7, { serving: 2 }).ahead, 2);
  // The code door names the doctor, so that settles it too.
  assert.equal(patientPosition(ambiguous, 7, { doctor: 'Dr B' }).ahead, 0);
  // With nothing to go on, the shorter queue wins — the conservative answer.
  assert.equal(patientPosition(ambiguous, 7).ahead, 0);
  // And a single holder never needs any of that.
  assert.equal(patientPosition(board, 5).doctor, 'Dr A');
});

test('the public columns carry the numbers who have not arrived, because the card has to tell them apart', () => {
  const [column] = publicColumns(board);
  assert.deepEqual(column.inRoom, [4], 'the room, which is what "being called" means');
  assert.deepEqual(column.next, [5, 6, 7], 'checked in');
  assert.deepEqual(column.notArrived, [8], 'handed out, not here yet');
  assert.equal(column.expected, 1, 'the wall still prints a count');
  assert.equal(column.serving, 4);
});

test('the second patient in the room is in the room, because the board publishes the whole room', () => {
  // Found by rendering the card, not by reading the function: §46 printed one token in the room
  // (`order by token_no limit 1`) while `queue_room_limit()` holds two, so the second patient was
  // told "you have not checked in yet" from inside the room they were being called into. §49
  // republishes the board with `in_room`, numbers only, and this is the sentence that keeps it.
  const schema = read('supabase/schema.sql');
  const mine = schema.slice(schema.indexOf('-- 2b. the board, publishing the whole room'));
  assert.match(mine, /'in_room', coalesce\(\(select jsonb_agg\(a\.token_no order by a\.token_no\)/);
  assert.match(mine, /totals_waiting, totals_serving/, 'both are counted, and two are in the room');

  const twoInRoom = {
    doctors: [{ id: 'd', name: 'Dr A', serving: 4, in_room: [4, 5], called: [6], waiting: [8], done: 3, issued: 8 }],
  };
  const second = patientPosition(twoInRoom, 5);
  assert.equal(second.inRoom, true, 'the second patient in the room is being called too');
  assert.equal(second.arrived, true, 'and has certainly arrived');
  assert.equal(patientPosition(twoInRoom, 6).inRoom, false, 'the next patient is not in the room yet');
});

test('the tab polls the board, never the claim', () => {
  const panel = code('src/components/WaitingRoomTab.jsx');
  assert.match(panel, /bookingApi\.board\(slug\)/, 'the poll reads the board');
  assert.match(panel, /PATIENT_REFRESH_MS/, 'at the interval the library owns');
  assert.equal(PATIENT_REFRESH_MS, 20000, 'twenty seconds: 180 an hour against a caller budget of 600');

  // The claim happens once, and only inside the three door handlers.
  const claims = [...panel.matchAll(/bookingApi\.claim\(/g)].length;
  assert.equal(claims, 1, 'the claim is opened once, in the narrow door');
  const pollBlock = panel.slice(panel.indexOf('async function tick()'), panel.indexOf('tick();'));
  assert.doesNotMatch(pollBlock, /bookingApi\.claim|bookingApi\.byCode|bookingApi\.token/,
    'the poll asks for nothing that costs an attempt');

  assert.match(panel, /document\.visibilityState === 'hidden'/, 'a background tab asks nothing at all');
  assert.match(panel, /PATIENT_REFRESH_MS \* 2 \*\* misses/, 'and a failing poll backs off instead of hammering');
  assert.match(panel, /misses >= 5/, 'then stops with a sentence rather than a spinner');
});

test('the three doors are in the card, and every failure is one sentence', () => {
  const panel = read('src/components/WaitingRoomTab.jsx');
  assert.match(panel, /bookingApi\.claim\(slug, phone, name\)/, 'mobile + name');
  assert.match(panel, /bookingApi\.byCode\(code\)/, 'the code the desk shares');
  assert.match(panel, /bookingApi\.token\(ref, last4\)/, 'reference + last four digits');

  // The narrow door's refusal is one sentence for a wrong name, an unknown phone, an unnumbered
  // booking and another day — the RPC already answers identically, and the copy must not undo it.
  assert.match(panel, /We could not find a place in today’s queue for that number and name\./);
  assert.doesNotMatch(panel, /no such booking|not found for that name|wrong name|no booking with/i,
    'the page never says which part was wrong');

  // The code door's refusal is about the code, not about whether a booking exists.
  assert.match(panel, /That code did not open a booking\./);
});

test('no time is ever promised, and the only assertive thing is a token being called', () => {
  const panel = read('src/components/WaitingRoomTab.jsx');
  for (const forbidden of [/ETA/i, /estimate/i, /approximately/i, /\bin \d+ min/i, /about \d+ (min|hour)/i, /will be called at/i]) {
    assert.doesNotMatch(panel, forbidden, `the card must not estimate: ${forbidden}`);
  }
  // The honest sentence instead: a token is not a promise of a time.
  assert.match(panel, /A token is not a promise of a time/);

  const assertive = [...panel.matchAll(/aria-live="assertive"/g)].length;
  assert.equal(assertive, 1, 'one assertive region, or a screen reader is shouting all visit');
  const assertiveBlock = panel.slice(panel.indexOf('aria-live="assertive"') - 400, panel.indexOf('aria-live="assertive"') + 600);
  assert.match(assertiveBlock, /is being called/, 'and it is the call, not the queue');

  // The two states are exclusive, and they were not: the first render of "being called" also printed
  // "thank you, that is the end of this visit". Being seen is a *memory* (the token was in the room)
  // read against a board that no longer holds it — not a flag set on the way in.
  assert.match(panel, /const seen = Boolean\(card\?\.seen\) && Boolean\(live\?\.known\) && !live\?\.inRoom && !live\?\.arrived/,
    'has been seen requires a board that no longer holds the token');
  assert.match(panel, /if \(!card \|\| !live\?\.inRoom \|\| card\.seen\) return;/,
    'and entering the room only remembers it');

  // Nothing promises a notification either. The ping (schema 50, 1.86.0) is a *button*, and the
  // sentence it comes with says one notification and keep the tab open — the two things that are
  // true whether or not the phone will take a push.
  assert.doesNotMatch(panel, /we will notify you|send you a notification|push notification/i);
  assert.match(panel, /keep this page open/i);
});

test('the tablist is a real one: two tabs, two panels, and the panels are both in the page', () => {
  const tabs = code('src/components/PublicTabs.jsx');
  assert.match(tabs, /role="tablist"/);
  assert.match(tabs, /role="tab"/);
  assert.match(tabs, /aria-selected=\{selected\}/);
  assert.match(tabs, /aria-controls=\{PANEL_IDS\[tab\.key\]\}/);
  assert.match(tabs, /tabIndex=\{selected \? 0 : -1\}/, 'roving tabindex: one stop for the pair');
  assert.match(tabs, /ArrowRight|ArrowLeft/, 'arrows move between them');
  assert.match(tabs, /export const PANEL_IDS = \{ book: 'pub-panel-book', waiting: 'pub-panel-waiting' \}/);

  const page = code('src/pages/PublicBooking.jsx');
  // 1.88.0 — the sample page renders the diary with no tablist above it, so the panel there must not claim
  // to be one: an `aria-labelledby` pointing at a tab that was not drawn is the same broken promise as the
  // `aria-controls` this test was written for, read backwards. On a real clinic's link both are rendered.
  assert.match(page, /id=\{sample \? undefined : 'pub-panel-book'\}/,
    'the booking panel is a panel on a real clinic, and not one on a sample');
  assert.match(page, /aria-labelledby=\{sample \? undefined : 'pub-tab-book'\}/);
  assert.match(page, /role=\{sample \? undefined : 'tabpanel'\}/);
  assert.match(page, /hidden=\{sample \? undefined : tab !== 'book'\}/, 'and it is the tab that hides it');
  assert.match(page, /<PublicTabs slug=\{[^}]+\} active=\{tab\} \/>/);
  assert.match(page, /const tab = \/\\\/waiting\\\/\?\$\/\.test\(location\.pathname\) \? 'waiting' : 'book'/,
    'the URL decides the tab, so a tab can be sent to a patient');

  // The waiting panel is rendered by its own component even when the diary is showing: a tab that
  // points `aria-controls` at an element which is not there is a broken promise.
  const waiting = code('src/components/WaitingRoomTab.jsx');
  assert.match(waiting, /role="tabpanel"/);
  assert.match(waiting, /id="pub-panel-waiting"/);
  assert.match(waiting, /hidden=\{!active\}/, 'hidden, not absent');

  // `hidden` has to beat `.stack`, which the panel also carries.
  assert.match(read('src/styles.css'), /\.pub \.pub-card\[hidden\] \{ display: none; \}/);
});

test('the route exists, and the desk can send the link the card opens', () => {
  const app = code('src/App.jsx');
  assert.match(app, /path="\/book\/:slug\/waiting" element=\{<PublicBooking \/>\}/, 'the tab is a route');
  assert.match(app, /const PUBLIC_SCREEN = \/\^\\\/\(book/, 'and it is still the public screen');

  const api = code('src/lib/public-booking.mjs');
  assert.match(api, /public_queue_claim/, 'the narrow door is the RPC by name');
  assert.match(api, /p_slug: String\(slug \?\? ''\)\.trim\(\)\.toLowerCase\(\)/);
  assert.match(api, /public_queue_by_code/, 'and so is the wide one');
  // The link the desk shares carries the reference the patient already has, and nothing new.
  assert.match(api, /export function waitingLink\(\{ slug, code = '', origin = '' \}\)/);
  assert.match(api, /`\$\{origin\}\/#\/book\/\$\{encodeURIComponent\(slug \?\? ''\)\}\/waiting`/);

  const share = read('src/components/ShareWaitingLink.jsx');
  assert.match(share, /const reference = appointment\?\.booking_ref \?\? ''/, 'the code is the booking reference');
  assert.match(share, /waitingLink\(\{ slug, code: reference \}\)/);
  assert.match(share, /whatsappWaitingLink|mailtoWaitingLink/, 'two ways to send it, both the desk’s own');
  // It writes nothing and issues nothing: the sheet is a link and three buttons.
  assert.doesNotMatch(share, /bookingApi\.|issue_token|new_booking_ref/, 'nothing new is issued');
  assert.doesNotMatch(share, /useStore|mutate\(|save_|issue_token/, 'and nothing is written to the clinic');

  const queue = code('src/pages/Queue.jsx');
  assert.match(queue, /key: 'waiting-link', label: 'Waiting-room link'/, 'the action is in the token row');
  assert.match(queue, /disabled: \['completed', 'no-show', 'cancelled'\]\.includes\(appt\.status\)/,
    'a visit that is over has nothing to watch');
  assert.match(queue, /<ShareWaitingLink/, 'and it opens the sheet');
});

test('every seeded appointment carries a reference, and the demo’s alphabet is §23’s', async () => {
  // A demo without references hides the desk's waiting-room link, which is exactly the feature
  // somebody opens the demo to try. The alphabet cannot be imported (demo-data is imported *by*
  // public-booking), so the two strings are held equal here instead of by a comment.
  const { makeDemoWorkspace, DEMO_REF_ALPHABET } = await import('../src/lib/demo-data.js');
  const { BOOKING_REF_ALPHABET } = await import('../src/lib/public-booking.mjs');
  assert.equal(DEMO_REF_ALPHABET, BOOKING_REF_ALPHABET, 'the demo mints references the app will accept');

  const workspace = makeDemoWorkspace();
  const missing = workspace.appointments.filter((a) => !a.booking_ref);
  assert.deepEqual(missing.map((a) => a.id), [], 'every appointment has one');
  const refs = workspace.appointments.map((a) => a.booking_ref);
  assert.equal(new Set(refs).size, refs.length, 'and no two are the same');
  assert.ok(refs.every((r) => /^[A-Z0-9]{2,6}-[ACDEFGHJKLMNPQRTUVWXY2346789]{8}$/.test(r)), 'all of them parse');
});

test('the demo workspace obeys the same rule as the live database', async () => {
  // The booking page is exercised without a database (`npm run dev` on a fresh checkout), and a demo
  // that counted ahead differently would teach the wrong number to the person testing it.
  const source = read('src/lib/public-booking.mjs');
  assert.match(source, /function demoPosition\(ws, appointment\)/);
  const block = source.slice(source.indexOf('function demoPosition('), source.indexOf('function demoByCode('));
  assert.match(block, /a\.status === 'checked-in' && a\.token_no < mine/, 'checked in, below mine');
  assert.match(block, /ahead\.slice\(0, 2\)/, 'two numbers');

  const api = await import('../src/lib/public-booking.mjs');
  for (const name of ['claim', 'byCode', 'board', 'token']) {
    assert.equal(typeof api.bookingApi[name], 'function', `bookingApi.${name} exists`);
  }
  // The narrow door's shape, asserted on the library rather than on the screen: six keys.
  assert.match(source, /public_queue_claim', \{\s*p_slug/, 'the narrow door sends only three fields');
});
