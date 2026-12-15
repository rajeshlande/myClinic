/**
 * The waiting room as data.
 *
 * Three readers, one shape. The desk builds the board from `queueBoard()` — every row, every
 * patient, every rule — the public board (`public_waiting_board`, schema 46) answers with token
 * numbers and nothing else, and the patient's own tab (schema 49) reads *that* to find its place
 * in it. All three are reduced here to the same facts per doctor:
 *
 *   serving     the first token in the room, or null
 *   inRoom      every token in the room — the room holds two, and `serving` names one of them
 *   next        the tokens that have arrived and are waiting to be called (checked in)
 *   notArrived  the tokens handed out to patients who have not reached the desk yet
 *   expected    how many of those there are (the count the wall prints)
 *   done        how many visits are finished
 *
 * `notArrived` used to be a count and nothing else, which was enough for a wall. It is not enough
 * for a patient, who has to be able to tell "my number exists and I have not checked in" from
 * "my number is not in this room at all" — two different sentences, and the wrong one sends
 * somebody home early.
 *
 * The display never renders a patient name. That is not a style choice: the desk screen is
 * propped up on a reception tablet and the public one is a link. A token is a number somebody
 * can recognise; a name is somebody's identity on a wall.
 */

/** How often a board on a television re-asks. 15 s is inside the 1200/hour the RPC allows. */
export const BOARD_REFRESH_MS = 15000;

/** How many waiting tokens a column prints before it says "and N more". */
export const BOARD_STRIP_LIMIT = 5;

const numbers = (list) => (list ?? []).map((n) => Number(n)).filter((n) => Number.isFinite(n) && n > 0);

/** The desk's board (`queueBoard()`), which knows patients, reduced to numbers. */
export function deskColumns(board) {
  return (board?.rows ?? []).map((row) => ({
    id: row.doctor?.id ?? row.doctor?.full_name ?? 'doctor',
    name: row.doctor?.full_name ?? 'Doctor',
    specialty: row.doctor?.specialty ?? '',
    color: row.doctor?.color ?? '',
    serving: row.serving?.token_no ?? null,
    inRoom: numbers((row.inRoom ?? []).map((a) => a.token_no)),
    // `waiting` is checked-in, `booked` has not arrived. Same split as the public payload.
    next: numbers((row.waiting ?? []).map((a) => a.token_no)),
    notArrived: numbers((row.booked ?? []).map((a) => a.token_no)),
    expected: (row.booked ?? []).length,
    done: row.done ?? 0,
    issued: row.issued ?? 0,
  }));
}

/** The public board (`public_waiting_board(slug)`), which knows nothing but numbers. */
export function publicColumns(payload) {
  return (payload?.doctors ?? []).map((d) => ({
    id: d.id,
    name: d.name ?? 'Doctor',
    specialty: d.specialty ?? '',
    color: d.color ?? '',
    serving: d.serving == null ? null : Number(d.serving),
    // The room holds two (`queue_room_limit`, §42) and `serving` names only the first: a board that
    // printed one of them told the second patient they had not arrived.
    inRoom: numbers(d.in_room),
    next: numbers(d.called),
    notArrived: numbers(d.waiting),
    expected: numbers(d.waiting).length,
    done: d.done ?? 0,
    issued: d.issued ?? 0,
  }));
}

/** The totals line under the board: what the room holds, across every doctor. */
export function boardSummary(columns = []) {
  const serving = columns.filter((c) => c.serving != null || c.next.length).reduce((t, c) => t + Math.max(c.serving != null ? 1 : 0, c.next.length), 0);
  return {
    doctors: columns.length,
    serving,
    waiting: columns.reduce((t, c) => t + c.next.length, 0),
    expected: columns.reduce((t, c) => t + c.expected, 0),
    done: columns.reduce((t, c) => t + c.done, 0),
  };
}

/** `14:32` — the clock a television shows, from this device's own clock. */
export function clockText(date = new Date()) {
  const d = date instanceof Date ? date : new Date(date);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** `Monday 14 Dec` — read at a distance, so no reliance on order-of-fields. */
export function boardDayLabel(date = new Date()) {
  const d = date instanceof Date ? date : new Date(date);
  const day = d.toLocaleDateString('en-IN', { weekday: 'long' });
  const rest = d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
  return `${day} ${rest}`;
}

/**
 * How stale the numbers are, in words. A board that has stopped refreshing has to say so
 * rather than keep showing yesterday's queue as if it were live.
 */
export function ageText(updatedAt, now = Date.now()) {
  if (updatedAt == null) return '';
  const then = updatedAt instanceof Date ? updatedAt.getTime() : Number(updatedAt);
  if (!Number.isFinite(then)) return '';
  const seconds = Math.max(0, Math.round((now - then) / 1000));
  if (seconds < 5) return 'just now';
  if (seconds < 90) return `${seconds} s ago`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  return `${hours} h ago`;
}

/** Past this the board is not "live" any more, and the screen says so instead of pretending. */
export const BOARD_STALE_MS = 90_000;

export function isStale(updatedAt, now = Date.now()) {
  if (updatedAt == null) return false;
  const then = updatedAt instanceof Date ? updatedAt.getTime() : Number(updatedAt);
  if (!Number.isFinite(then)) return false;
  return now - then > BOARD_STALE_MS;
}

/**
 * The line under the board that says how old its numbers are — as data, so the one sentence a
 * waiting room reads can be tested without a browser.
 *
 * `polling` is the whole argument, and getting it wrong made the board lie. The public board
 * re-asks every 15 s, so a board whose numbers have not moved in `BOARD_STALE_MS` really has
 * stopped updating and must say so. The desk's board does not poll: it is handed the queue the
 * desk is working from, and it is redrawn when that queue changes. With no polling, a quiet
 * clinic — the normal state of a clinic at 2 p.m. — produced "This screen has stopped updating —
 * ask at the desk." on the lounge television every ninety seconds, sending patients to a desk
 * that was working perfectly. A quiet queue is not a broken screen, so the age still shows and
 * the alarm does not.
 *
 * Returns the sentence and whether it is the alarm, so a caller can style one and print the
 * other without repeating the condition.
 */
export function boardAgeNote({ updatedAt = null, now = Date.now(), polling = true, refreshing = false, emptyNote = '' } = {}) {
  if (polling && isStale(updatedAt, now)) {
    return { stale: true, text: 'This screen has stopped updating — ask at the desk.' };
  }
  if (updatedAt == null) return { stale: false, text: emptyNote };
  const from = `Numbers from ${ageText(updatedAt, now)}`;
  // No poller, no promise about updates: say what the numbers follow instead of implying a clock.
  return { stale: false, text: polling ? `${from}${refreshing ? ' · refreshing' : ' · updates by itself'}` : `${from} · follows this desk` };
}

/** How often a patient's tab re-asks. 20 s while visible: 180 calls an hour against the 600 the
 *  caller budget allows, and none at all while the tab is in the background. */
export const PATIENT_REFRESH_MS = 20000;

/**
 * Where the patient's own token sits in the room — from the public board alone.
 *
 * This is the third reader of `publicColumns`, and what put it here is the budget. The claim
 * (§49) answers once and costs one of five attempts an hour; the board answers 600 times an hour
 * per caller, because a television already polls it. So the tab opens the claim once and then
 * finds its own number in numbers it is allowed to have.
 *
 * The rule is the database's own, word for word (`queue_position`, §49):
 *
 *   ahead  checked-in tokens numbered below mine — never a `booked` token, which is a patient who
 *          has not arrived and would inflate the count all morning and deflate it all afternoon
 *   next   the two lowest of those, i.e. the next two to be called
 *
 * **The one thing the board cannot tell us is which doctor.** A token number is per doctor, so two
 * doctors can both have a 07. The narrow door deliberately withholds the doctor's name, so the tab
 * breaks the tie with what it does know: the `serving` number the claim returned, then the doctor's
 * name if the code door gave one, then the shortest queue. Every candidate agrees on the token
 * number; only the count can differ, and only in a clinic where two doctors run separate queues.
 */
export function patientPosition(payload, tokenNo, { serving = null, doctor = null } = {}) {
  const mine = Number(tokenNo);
  if (!Number.isFinite(mine) || mine <= 0) return null;

  const columns = publicColumns(payload);
  const holdsMine = (c) => c.inRoom.includes(mine) || c.serving === mine
    || c.next.includes(mine) || c.notArrived.includes(mine);
  const matches = columns.filter(holdsMine);
  if (!matches.length) return null;

  const aheadOf = (c) => c.next.filter((n) => n < mine);
  const chosen = (matches.length === 1 ? matches[0] : null)
    ?? (serving != null ? matches.find((c) => c.serving === serving) : null)
    ?? (doctor ? matches.find((c) => c.name === doctor) : null)
    ?? matches.slice().sort((a, b) => aheadOf(a).length - aheadOf(b).length)[0];

  const ahead = aheadOf(chosen);
  return {
    doctorId: chosen.id,
    doctor: chosen.name,
    serving: chosen.serving,
    ahead: ahead.length,
    next: ahead.slice(0, 2),
    inRoom: chosen.inRoom.includes(mine),
    arrived: chosen.inRoom.includes(mine) || chosen.next.includes(mine),
  };
}
