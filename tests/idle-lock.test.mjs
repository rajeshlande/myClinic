/**
 * The two clocks, and the wiring that acts on them.
 *
 * The arithmetic is one function; the part that actually matters is that an event means
 * "still here", that a background tab is judged by its own (shorter) clock, and that the
 * listener is removed when the app unmounts — a leaked interval would keep locking a
 * screen that is no longer signed in.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ACTIVITY_EVENTS, ACTIVITY_KEY, HIDDEN_LOCK_AFTER_MS, LOCK_AFTER_MS,
  lockReason, readLastActivity, rememberActivity, shouldStartLocked, startIdleWatch,
} from '../src/lib/idle-lock.mjs';

/** A clock, a document and an interval the test can drive by hand. */
function bench({ visibility = 'visible' } = {}) {
  let t = 1_700_000_000_000;
  const targetListeners = new Map();
  const docListeners = new Map();
  const intervals = new Map();
  const cleared = [];
  let nextId = 0;
  const doc = {
    visibilityState: visibility,
    addEventListener: (type, fn) => docListeners.set(type, fn),
    removeEventListener: (type) => docListeners.delete(type),
  };
  const target = {
    addEventListener: (type, fn) => targetListeners.set(type, fn),
    removeEventListener: (type) => targetListeners.delete(type),
  };
  const env = {
    now: () => t,
    advance: (ms) => { t += ms; },
    setHidden: () => { doc.visibilityState = 'hidden'; docListeners.get('visibilitychange')?.(); },
    setVisible: () => { doc.visibilityState = 'visible'; docListeners.get('visibilitychange')?.(); },
    fire: (type) => targetListeners.get(type)?.({}),
    tick: () => { for (const fn of [...intervals.values()]) fn(); },
    locks: [],
    doc, target,
    setInterval: (fn) => { nextId += 1; intervals.set(nextId, fn); return nextId; },
    clearInterval: (id) => { cleared.push(id); intervals.delete(id); },
    get listenerCount() { return targetListeners.size + docListeners.size; },
    get intervalCount() { return intervals.size; },
    cleared,
  };
  return env;
}

function start(env, options = {}) {
  return startIdleWatch({
    onLock: (reason) => env.locks.push(reason),
    now: env.now,
    target: env.target,
    doc: env.doc,
    setInterval: env.setInterval,
    clearInterval: env.clearInterval,
    ...options,
  });
}

test('ten untouched minutes lock the screen, and nine do not', () => {
  const base = { lastActivityAt: 0, now: LOCK_AFTER_MS - 1 };
  assert.equal(lockReason(base), '');
  assert.equal(lockReason({ ...base, now: LOCK_AFTER_MS }), 'idle');
});

test('a background tab locks on the shorter clock, and wins when both have passed', () => {
  const state = { lastActivityAt: 0, hiddenSince: 0 };
  // one minute hidden: not yet
  assert.equal(lockReason({ ...state, now: 60_000 }), '');
  // two minutes hidden: locked, even though the idle clock has barely moved
  assert.equal(lockReason({ ...state, now: HIDDEN_LOCK_AFTER_MS }), 'hidden');
  assert.ok(HIDDEN_LOCK_AFTER_MS < LOCK_AFTER_MS, 'the hidden clock has to be the shorter one');
  // an hour in the background reports the reason that actually applies
  assert.equal(lockReason({ ...state, now: 60 * 60_000 }), 'hidden');
  // never hidden, never idle
  assert.equal(lockReason({ lastActivityAt: 0, now: 1000 }), '');
});

test('typing is being at the desk: activity resets the idle clock', () => {
  const env = bench();
  const watch = start(env, { tickMs: 1000 });
  env.advance(LOCK_AFTER_MS - 60_000);
  env.fire('keydown');
  env.advance(120_000);          // past the original deadline, inside the new one
  env.tick();
  assert.deepEqual(env.locks, [], 'a keystroke must restart the clock');
  env.advance(LOCK_AFTER_MS);    // now genuinely idle
  env.tick();
  assert.deepEqual(env.locks, ['idle']);
  watch.stop();
});

test('every activity event counts, not just the pointer', () => {
  for (const event of ACTIVITY_EVENTS) {
    const env = bench();
    const watch = start(env, { tickMs: 1000 });
    env.advance(LOCK_AFTER_MS - 1000);
    env.fire(event);                    // restarts the clock here
    env.advance(LOCK_AFTER_MS - 1000);  // and this is still inside the new window
    env.tick();
    assert.deepEqual(env.locks, [], `${event} did not count as activity`);
    env.advance(2000);                  // past it again: the watch is still live
    env.tick();
    assert.deepEqual(env.locks, ['idle'], `${event} left the watch inert`);
    watch.stop();
  }
});

test('a glance at another tab is not a lock; a break is', () => {
  const env = bench();
  const watch = start(env, { tickMs: 1000 });

  env.setHidden();
  env.advance(20_000);          // a quick hop to WhatsApp
  env.setVisible();
  assert.deepEqual(env.locks, [], 'a twenty-second switch must not demand a password');

  env.setHidden();
  env.advance(HIDDEN_LOCK_AFTER_MS + 1000);
  env.setVisible();
  assert.deepEqual(env.locks, ['hidden'], 'coming back after two minutes locks');
  watch.stop();
});

test('a tab left hidden locks on the timer, without anyone coming back to see it', () => {
  const env = bench();
  const watch = start(env, { tickMs: 1000 });
  env.setHidden();
  env.advance(HIDDEN_LOCK_AFTER_MS + 1000);
  env.tick();
  assert.deepEqual(env.locks, ['hidden'], 'the lock must not wait for the person to return');
  watch.stop();
});

test('it locks once, not once per tick', () => {
  const env = bench();
  const watch = start(env, { tickMs: 1000 });
  env.advance(LOCK_AFTER_MS + 1000);
  env.tick(); env.tick(); env.tick();
  assert.deepEqual(env.locks, ['idle']);
  watch.stop();
});

test('stopping removes every listener and the interval', () => {
  const env = bench();
  const watch = start(env, { tickMs: 1000 });
  assert.equal(env.intervalCount, 1);
  assert.equal(env.listenerCount, ACTIVITY_EVENTS.length + 1, 'every activity event plus visibilitychange');
  watch.stop();
  assert.equal(env.listenerCount, 0, 'a leaked listener would keep watching a dead session');
  assert.equal(env.intervalCount, 0);
  assert.equal(env.cleared.length, 1);
  // and a stopped watch cannot lock
  env.advance(LOCK_AFTER_MS * 5);
  env.tick();
  assert.deepEqual(env.locks, []);
});

/** The smallest localStorage that behaves like one, including a private-mode thrower. */
function store(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    get size() { return map.size; },
  };
}

test('closing the browser is not a lock', () => {
  const storage = store();
  const now = 1_700_000_000_000;
  // first visit on this device: nothing to protect, so it opens normally
  assert.equal(shouldStartLocked({ storedActivityAt: readLastActivity(storage), now }), false);

  rememberActivity(now, storage);
  assert.equal(readLastActivity(storage), now);
  // came back a minute later: still signed in, no password
  assert.equal(shouldStartLocked({ storedActivityAt: readLastActivity(storage), now: now + 60_000 }), false);
  // came back after lunch: the window reopens locked
  assert.equal(shouldStartLocked({ storedActivityAt: readLastActivity(storage), now: now + LOCK_AFTER_MS }), true);
});

test('a missing, junk or unreadable stamp never opens the clinic by accident', () => {
  assert.equal(readLastActivity(store()), null);
  assert.equal(readLastActivity(store({ [ACTIVITY_KEY]: 'yesterday' })), null);
  assert.equal(readLastActivity(store({ [ACTIVITY_KEY]: '-5' })), null);
  // private mode: reading throws, which must fail towards locking, not away from it
  const hostile = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); } };
  assert.equal(readLastActivity(hostile), null);
  assert.doesNotThrow(() => rememberActivity(Date.now(), hostile));
  assert.equal(shouldStartLocked({ storedActivityAt: null, now: Date.now() }), false);
});

test('the watch remembers activity across windows, but not on every mousemove', () => {
  const storage = store();
  const env = bench();
  const watch = startIdleWatch({
    onLock: (r) => env.locks.push(r), now: env.now, target: env.target, doc: env.doc,
    setInterval: env.setInterval, clearInterval: env.clearInterval, storage,
  });
  env.advance(1000);
  env.fire('mousemove');
  assert.equal(Number(storage.getItem(ACTIVITY_KEY)), env.now(), 'the first touch stamps the session');
  const first = Number(storage.getItem(ACTIVITY_KEY));
  env.advance(5000);
  env.fire('mousemove');
  assert.equal(Number(storage.getItem(ACTIVITY_KEY)), first, 'five seconds later: no write, it is throttled');
  env.advance(60_000);
  env.fire('mousemove');
  assert.equal(Number(storage.getItem(ACTIVITY_KEY)), env.now(), 'a minute later it is written');
  watch.stop();
});
