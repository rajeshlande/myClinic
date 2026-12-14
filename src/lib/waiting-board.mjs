/**
 * The waiting room as data.
 *
 * Two readers, one shape. The desk builds the board from `queueBoard()` — every row, every
 * patient, every rule — and the public board (`public_waiting_board`, schema 46) answers with
 * token numbers and nothing else. Both are reduced here to the same four facts per doctor:
 *
 *   serving   the token in the room, or null
 *   next      the tokens that have arrived and are waiting to be called (checked in)
 *   expected  how many have a token but have not arrived yet (a count, never numbers)
 *   done      how many visits are finished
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
    // `waiting` is checked-in, `booked` has not arrived. Same split as the public payload.
    next: numbers((row.waiting ?? []).map((a) => a.token_no)),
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
    next: numbers(d.called),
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
