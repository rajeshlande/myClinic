/**
 * The lock on a shared machine.
 *
 * A clinic's front-desk computer is not a personal device. It sits in a corridor, it
 * has a queue in front of it, and the person signed in on it walks away — to call a
 * patient, to fetch a file, to the printer, at the end of a shift. Until now the
 * session stayed open and the screen stayed full of names, phone numbers, diagnoses and
 * invoices. That is the finding: `persistSession: true` with nothing between the screen
 * and the room.
 *
 * Two clocks, because there are two ways to walk away:
 *
 *   *idle*   — nobody touched anything for ten minutes. The tab may still be on screen,
 *              which is the worst case: readable from across the counter.
 *   *hidden* — the tab went to the background. A person who switches to another window
 *              is usually coming straight back, so the wait before locking is shorter
 *              than the idle clock but not zero: two minutes, not instantly, because
 *              locking on every glance at a WhatsApp tab would train people to disable it.
 *
 * What the lock is *not*: a sign-out. The session, the queued outbox and any half-typed
 * consultation survive — they have to, because unmounting a ward round to demand a
 * password is its own kind of data loss. The lock takes the pixels away and asks for the
 * password again; signing out is a separate, deliberate act.
 *
 * Pure and injectable (clock, target, interval) so the decision and the wiring are both
 * testable in Node without a browser.
 */

/** Ten untouched minutes in a visible tab. */
export const LOCK_AFTER_MS = 10 * 60 * 1000;

/** Two minutes in a background tab. Shorter than a break, longer than a glance. */
export const HIDDEN_LOCK_AFTER_MS = 2 * 60 * 1000;

/** How often the clocks are read. Coarse on purpose: this is a ten-minute decision. */
export const TICK_MS = 5000;

/**
 * Closing the browser is not a lock.
 *
 * `persistSession: true` means the next window signs itself in from the refresh token,
 * so a receptionist who shuts the laptop at lunchtime comes back to a fully open clinic
 * with no password. The stored stamp closes that hole: on boot, if the last recorded
 * activity is older than the idle clock, the first thing the app shows is the lock.
 *
 * Written rarely (one key, at most every PERSIST_EVERY_MS) because localStorage is
 * synchronous and a mousemove is not worth a disk write.
 */
export const ACTIVITY_KEY = 'myclinic.lastActivityAt';
export const PERSIST_EVERY_MS = 20_000;

/** The stored stamp, or null when there is none or it is nonsense. */
export function readLastActivity(storage = globalThis.localStorage) {
  try {
    const raw = Number(storage?.getItem(ACTIVITY_KEY));
    return Number.isFinite(raw) && raw > 0 ? raw : null;
  } catch {
    /* private mode: no memory across windows, which fails towards locking, not away */
    return null;
  }
}

export function rememberActivity(at, storage = globalThis.localStorage) {
  // Private mode: the stamp just will not survive the window. That fails *towards*
  // asking for a password on the next visit, never away from it.
  try { storage?.setItem(ACTIVITY_KEY, String(Math.round(at))); } catch { /* private mode: nothing persists */ }
}

/**
 * Should a fresh window open locked?
 *
 * No stamp means a first visit or a cleared device: nothing to protect against, so it
 * opens normally. A stamp older than the clock means the person left — the app has no
 * idea whether they are back, so it asks.
 */
export function shouldStartLocked({ storedActivityAt, now, afterMs = LOCK_AFTER_MS }) {
  if (!Number.isFinite(storedActivityAt)) return false;
  return now - storedActivityAt >= afterMs;
}

/**
 * The events that mean a person is still there.
 *
 * `mousemove` is included even though it fires constantly: a timestamp write is all it
 * does, and a receptionist reading a long list without clicking is still at the desk.
 */
export const ACTIVITY_EVENTS = ['pointerdown', 'keydown', 'wheel', 'mousemove', 'touchstart', 'focusin'];

/**
 * Should the screen be locked by now, and why?
 *
 * Returned as a reason rather than a boolean so the copy can say which happened, and so
 * a test can prove the two clocks independently.
 *
 * @param {{ lastActivityAt: number, now: number, hiddenSince?: number|null,
 *           afterMs?: number, hiddenAfterMs?: number }} state
 * @returns {''|'hidden'|'idle'} '' means stay unlocked
 */
export function lockReason({
  lastActivityAt,
  now,
  hiddenSince = null,
  afterMs = LOCK_AFTER_MS,
  hiddenAfterMs = HIDDEN_LOCK_AFTER_MS,
}) {
  if (Number.isFinite(hiddenSince) && now - hiddenSince >= hiddenAfterMs) return 'hidden';
  if (now - lastActivityAt >= afterMs) return 'idle';
  return '';
}

/**
 * Watch for a person who has gone, and call `onLock(reason)` once when they have.
 *
 * Everything the function touches is injectable, which is what makes the *wiring* —
 * not just the arithmetic — testable: `target` needs `addEventListener`, `doc` needs
 * `visibilityState`, and `now` is a clock.
 *
 * `onLock` fires at most once per start; the caller resets by calling `touch()` after a
 * successful unlock, which is also what an unlock does implicitly.
 *
 * @returns {{ stop: () => void, touch: () => void, check: () => string }}
 */
export function startIdleWatch({
  onLock,
  now = () => Date.now(),
  target = globalThis,
  doc = globalThis.document,
  afterMs = LOCK_AFTER_MS,
  hiddenAfterMs = HIDDEN_LOCK_AFTER_MS,
  tickMs = TICK_MS,
  setInterval: setIntervalFn = globalThis.setInterval,
  clearInterval: clearIntervalFn = globalThis.clearInterval,
  storage = globalThis.localStorage,
  persistEveryMs = PERSIST_EVERY_MS,
} = {}) {
  let lastActivityAt = now();
  let lastPersist = 0;
  let hiddenSince = null;
  let stopped = false;
  let locked = false;

  const touch = () => {
    lastActivityAt = now();
    // Remember across windows, but not on every mousemove.
    if (storage && lastActivityAt - lastPersist >= persistEveryMs) {
      lastPersist = lastActivityAt;
      rememberActivity(lastActivityAt, storage);
    }
  };

  const check = () => {
    if (stopped || locked) return '';
    const reason = lockReason({ lastActivityAt, now: now(), hiddenSince, afterMs, hiddenAfterMs });
    if (!reason) return '';
    locked = true;
    // The thresholds travel with the reason so the copy cannot claim a different clock
    // from the one that just fired (a QA build shortens it; the sentence must follow).
    onLock?.(reason, { afterMs, hiddenAfterMs });
    return reason;
  };

  const onVisibility = () => {
    const state = doc?.visibilityState;
    if (state === 'hidden') {
      // The clock starts now; if they never come back the interval still catches it.
      if (hiddenSince == null) hiddenSince = now();
      return;
    }
    // Back in front of the screen: was it away long enough to matter?
    const reason = check();
    if (reason) return;
    // A short hop to another tab counts as being at the desk.
    touch();
    hiddenSince = null;
  };

  const onActivity = () => {
    if (stopped || locked) return;
    touch();
    hiddenSince = null;
  };

  for (const event of ACTIVITY_EVENTS) target?.addEventListener?.(event, onActivity, { passive: true });
  doc?.addEventListener?.('visibilitychange', onVisibility);

  const timer = setIntervalFn(() => {
    // While hidden the interval must not 'touch' anything: that is the whole point.
    if (doc?.visibilityState === 'hidden' && hiddenSince == null) hiddenSince = now();
    check();
  }, tickMs);

  return {
    touch,
    check,
    stop() {
      stopped = true;
      if (storage) rememberActivity(lastActivityAt, storage);
      clearIntervalFn(timer);
      for (const event of ACTIVITY_EVENTS) target?.removeEventListener?.(event, onActivity);
      doc?.removeEventListener?.('visibilitychange', onVisibility);
    },
  };
}
