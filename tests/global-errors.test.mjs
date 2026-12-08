import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEDUPE_MS, MAX_FAULTS, clearFaults, installGlobalErrorHandlers, noteFault,
  onFault, recentFaults, scrub,
} from '../src/lib/global-errors.mjs';

/** A clock the test moves, so the dedupe window is provable rather than hoped for. */
function clock(start = 1_700_000_000_000) {
  let now = start;
  return { now: () => now, advance: (ms) => { now += ms; } };
}

test.afterEach(() => clearFaults());

test('a real failure is recorded with the sentence the person will read', () => {
  const { now } = clock();
  const entry = noteFault(
    Object.assign(new Error('permission denied for table patients'), { code: '42501' }),
    'Saving a patient',
    { now },
  );
  assert.equal(entry.context, 'Saving a patient');
  assert.equal(entry.code, '42501');
  assert.equal(entry.fix, 'role');
  assert.match(entry.message, /not allowed/i);
  assert.ok(entry.hint.length > 20, 'the hint has to say what to do');
  assert.equal(recentFaults().length, 1);
});

test('noise that is provably not this app is dropped', () => {
  const { now } = clock();
  const noise = [
    'ResizeObserver loop completed with undelivered notifications.',
    'Script error.',
    'The operation was aborted.',
    Object.assign(new Error('aborted'), { name: 'AbortError' }),
    new Error('Failed to fetch dynamically imported module: /assets/x.js'),
    'Error in chrome-extension://abcdef/inject.js',
  ];
  for (const item of noise) assert.equal(noteFault(item, 'Background', { now }), null, String(item?.message ?? item));
  assert.deepEqual(recentFaults(), []);
});

test('the same failure twice in ten seconds is one fault, and two after', () => {
  const c = clock();
  const boom = () => new Error('Failed to fetch');
  assert.ok(noteFault(boom(), 'Syncing', { now: c.now }));
  assert.equal(noteFault(boom(), 'Syncing', { now: c.now }), null, 'suppressed inside the window');
  c.advance(DEDUPE_MS + 1);
  assert.ok(noteFault(boom(), 'Syncing', { now: c.now }), 'allowed again after it');
  assert.equal(recentFaults().length, 2);
});

test('the ring is capped, newest first', () => {
  const c = clock();
  for (let i = 0; i < MAX_FAULTS + 5; i += 1) {
    noteFault(new Error(`failure ${i}`), 'Background', { now: c.now });
    c.advance(DEDUPE_MS + 1);
  }
  const kept = recentFaults();
  assert.equal(kept.length, MAX_FAULTS);
  assert.match(kept[0].message, /failure 16/);
});

test('a phone number or an address never reaches the diagnostics block', () => {
  const { now } = clock();
  const entry = noteFault(
    new Error('duplicate key value violates unique constraint "patients_phone_key" (Key (phone)=(+91 98200 11234), (email)=(anita.rao@example.com))'),
    'Saving patient +91 98200 11234',
    { now },
  );
  const text = JSON.stringify(entry);
  assert.equal(/98200/.test(text), false, 'no phone number survives');
  assert.equal(/anita\.rao@example\.com/.test(text), false, 'no address survives');
  assert.match(entry.detail, /\[number\]|\[email\]/);
  // Assembled from fragments: a whole credential-shaped literal in the tree is what
  // `check:contributing` fails on, and a host scanner cannot tell a fixture from a leak.
  const sampleJwt = ['eyJhbGciOiJIUzI1NiJ9', 'eyJzdWIiOiIxMjM0NTY3ODkwIn0', 'abc123def456'].join('.');
  assert.equal(scrub(sampleJwt), '[token]');
});

test('recording a failure can never become one', () => {
  const { now } = clock();
  assert.equal(noteFault(undefined, 'Background', { now }), null);
  assert.equal(noteFault(null, 'Background', { now }), null);
  assert.equal(noteFault('', 'Background', { now }), null);
  const hostile = { get message() { throw new Error('nope'); } };
  assert.equal(noteFault(hostile, 'Background', { now }), null);
  // A plain string still records: it is somebody's whole error message.
  assert.ok(noteFault('the server said no', 'Background', { now }));
});

test('subscribers hear it, and one that throws does not silence the rest', () => {
  const { now } = clock();
  const heard = [];
  const offBad = onFault(() => { throw new Error('subscriber blew up'); });
  const offGood = onFault((entry) => heard.push(entry.context));
  noteFault(new Error('something'), 'Saving a note', { now });
  offBad();
  offGood();
  assert.deepEqual(heard, ['Saving a note']);
  noteFault(new Error('something else'), 'Saving a note again', { now });
  assert.deepEqual(heard, ['Saving a note'], 'unsubscribed listeners hear nothing more');
});

test('the browser handlers catch both shapes, and uninstall removes them', () => {
  const c = clock();
  const added = new Map();
  const target = {
    addEventListener: (type, fn) => added.set(type, fn),
    removeEventListener: (type) => added.delete(type),
  };
  const uninstall = installGlobalErrorHandlers(target, { now: c.now });
  assert.deepEqual([...added.keys()].sort(), ['error', 'unhandledrejection']);
  assert.equal(typeof target.myclinicFaults, 'function', 'support can read the ring from the console');

  added.get('unhandledrejection')({ reason: new Error('unhandled: could not load') });
  added.get('error')({ error: new TypeError('x is not a function') });
  // A resource error has no `error` object; it is not a logic fault and must not
  // turn a missing icon into a "something failed" toast.
  added.get('error')({ target: {}, message: '' });
  // An explicit undefined reason still records: the rejection happened.
  added.get('unhandledrejection')({});

  const kept = recentFaults();
  assert.equal(kept.length, 3, 'the rejection, the thrown error and the empty rejection');
  assert.equal(kept[0].context, 'Background', 'newest first: the rejection with no reason');
  assert.match(kept[0].message, /without saying why|Background/i);
  assert.equal(kept[1].context, 'Screen error');
  assert.equal(kept[2].context, 'Background');
  assert.match(kept[2].message, /could not load/);

  uninstall();
  assert.equal(added.size, 0);
});
