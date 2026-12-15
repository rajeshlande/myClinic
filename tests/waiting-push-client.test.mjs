import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  PING_COPY, PING_FUNCTION, PING_STORE_PREFIX, disablePing, enablePing, keyBytes, pingOffer, pushVerdict,
  readPingFlag, sendPing, writePingFlag,
} from '../src/lib/waiting-push.mjs';

/*
 * The patient's half of the ping.
 *
 * Two things are being held here, and they are different in kind.
 *
 * The first is mechanical: a VAPID public key is 65 bytes of base64url that has to become a
 * `Uint8Array` before `pushManager.subscribe()` will accept it, and the order of the four steps
 * (ask, key, subscribe, save) is what makes the feature work at all. Both are ordinary code and are
 * tested as such, with a fake runtime — no browser, no network, no push service.
 *
 * The second is a promise. This is the first screen in the product that can tell a patient "we will
 * tell you when it's your turn", and it must only say that where it is true: iOS delivers web push to
 * a Home Screen web app and to nothing else, and a permission can only be asked once. A test that
 * reads the copy is not a style test — it is the difference between a patient trusting the page and a
 * patient missing their number.
 */

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const read = (rel) => readFileSync(join(root, rel), 'utf8');

const TAB = read('src/components/WaitingRoomTab.jsx');
const QUEUE = read('src/pages/Queue.jsx');
const SW = read('public/sw.js');

/* ------------------------------------------------------------------ the key */

/** A real VAPID public key: 65 bytes, base64url. Produced by `web-push generate-vapid-keys`. */
const PUBLIC_KEY = 'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U';

test('a VAPID public key becomes 65 bytes, the way pushManager wants it', () => {
  const bytes = keyBytes(PUBLIC_KEY);
  assert.ok(bytes instanceof Uint8Array, 'keyBytes must return bytes');
  assert.equal(bytes.length, 65, 'an uncompressed P-256 point is 65 bytes: one 0x04 and two coordinates');
  assert.equal(bytes[0], 4, 'the first byte is the uncompressed-point marker');
});

test('and the same key in standard base64 is the same bytes', () => {
  const url = keyBytes(PUBLIC_KEY);
  const standard = keyBytes(PUBLIC_KEY.replace(/-/g, '+').replace(/_/g, '/'));
  assert.deepEqual([...standard], [...url], 'base64url and base64 must not be two different keys');
});

test('anything that is not a key is refused rather than half-converted', () => {
  for (const rubbish of ['', null, undefined, 'not a key at all!', 'AAAA', PUBLIC_KEY.slice(0, 40)]) {
    assert.equal(keyBytes(rubbish), null, `${JSON.stringify(rubbish)} should not become bytes`);
  }
});

/* ------------------------------------------------------------------ what the browser can do */

test('a desktop browser that has never been asked is offered the button', () => {
  assert.equal(pushVerdict({ ua: 'Mozilla/5.0 (X11; Linux x86_64) Chrome/131', hasServiceWorker: true, hasPushManager: true, hasNotification: true }), 'ask');
});

test('a browser already allowed is "ready", and one already refused is "blocked"', () => {
  const facts = { ua: 'Mozilla/5.0 (Windows NT 10.0) Chrome/131', hasServiceWorker: true, hasPushManager: true, hasNotification: true };
  assert.equal(pushVerdict({ ...facts, permission: 'granted' }), 'ready');
  assert.equal(pushVerdict({ ...facts, permission: 'denied' }), 'blocked');
});

test('an iPhone in a Safari tab is told to add the page to the Home Screen, not offered a button', () => {
  // The important one. iOS exposes none of the three APIs in a tab, so a naive check would answer
  // "unsupported" — true, and useless. 16.4 and later *do* deliver push, to a Home Screen web app.
  const verdict = pushVerdict({ ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15', maxTouchPoints: 5 });
  assert.equal(verdict, 'ios-needs-home-screen');
  assert.equal(pingOffer({ verdict, inQueue: true, hasCode: true }), false, 'no button on a phone that cannot use it');
  assert.match(PING_COPY[verdict].note, /Home Screen/, 'the sentence must name the fix');
  assert.match(PING_COPY[verdict].note, /Keep this tab open/, 'and the one thing that always works');
});

test('the same iPhone, opened from the Home Screen, can subscribe', () => {
  const verdict = pushVerdict({
    ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15',
    maxTouchPoints: 5,
    standalone: true,
    hasServiceWorker: true,
    hasPushManager: true,
    hasNotification: true,
  });
  assert.equal(verdict, 'ask');
});

test('an iPad reports itself as a Mac, and the touch points are what give it away', () => {
  const verdict = pushVerdict({ ua: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15', maxTouchPoints: 5 });
  assert.equal(verdict, 'ios-needs-home-screen', 'iPadOS 13+ is an iPad, not a laptop');
  assert.equal(pushVerdict({ ua: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15', maxTouchPoints: 0 }), 'unsupported',
    'a real Mac without the APIs is simply unsupported');
});

test('an insecure address and a browser with no APIs are both refused, and neither is offered a button', () => {
  const insecure = pushVerdict({ ua: 'Mozilla/5.0 (X11) Chrome/131', hasServiceWorker: true, hasPushManager: true, hasNotification: true, secure: false });
  assert.equal(insecure, 'insecure');
  assert.equal(pushVerdict({ ua: 'Mozilla/5.0 (X11) Firefox/120' }), 'unsupported');
  for (const verdict of [insecure, 'unsupported', 'blocked', 'ios-needs-home-screen']) {
    assert.equal(pingOffer({ verdict, inQueue: true, hasCode: true }), false, `"${verdict}" must not be a button`);
  }
});

test('the demo clinic offers nothing, because it has no function to ask', () => {
  const verdict = pushVerdict({
    ua: 'Mozilla/5.0 (X11) Chrome/131',
    hasServiceWorker: true,
    hasPushManager: true,
    hasNotification: true,
    hasBackend: false,
  });
  assert.equal(verdict, 'unsupported', 'a button that can only fail is worse than no button');
  assert.equal(PING_COPY.unsupported.note, '', 'and there is nothing to explain to a demo visitor');
});

test('the button appears only for a token that is still waiting, on a card that has its code', () => {
  assert.equal(pingOffer({ verdict: 'ask', inQueue: true, hasCode: true }), true);
  assert.equal(pingOffer({ verdict: 'ask', inQueue: false, hasCode: true }), false, 'a called token has nothing left to announce');
  assert.equal(pingOffer({ verdict: 'ask', inQueue: true, hasCode: false }), false, 'no code, no way to prove the booking');
});

/* ------------------------------------------------------------------ the flow */

/** A runtime that answers as a browser would, with every step recorded. */
function fakeRuntime({ permission = 'granted', key = PUBLIC_KEY, saved = true, existing = null, failInvoke = false, failSubscribe = false } = {}) {
  const calls = [];
  const subscription = existing ?? {
    endpoint: 'https://fcm.googleapis.com/fcm/send/abc123',
    keys: { p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM', auth: 'tBHItJI5svbpez7KI4CCXg' },
    toJSON() { return { endpoint: this.endpoint, keys: this.keys }; },
  };
  const runtime = {
    invoke: async (body) => {
      calls.push(['invoke', body?.action]);
      if (failInvoke) throw new Error('function is not deployed');
      if (body.action === 'key') return { data: { ok: true, publicKey: key } };
      return { data: { ok: true, saved } };
    },
    register: async () => {
      calls.push(['register']);
      if (failSubscribe) throw new Error('no service worker');
      return {
        pushManager: {
          getSubscription: async () => existing,
          subscribe: async (options) => {
            calls.push(['subscribe', options?.applicationServerKey?.length, options?.userVisibleOnly]);
            return subscription;
          },
        },
      };
    },
    askPermission: async () => {
      calls.push(['ask']);
      return permission;
    },
  };
  return { runtime, calls, subscription };
}

test('the happy path asks, gets the key, subscribes and saves — in that order', async () => {
  const { runtime, calls } = fakeRuntime();
  const result = await enablePing({ code: ' SUNR-4K7P2QXF ', runtime });
  assert.equal(result.state, 'on');
  assert.equal(result.endpoint, 'https://fcm.googleapis.com/fcm/send/abc123');
  assert.deepEqual(calls.map((c) => c[0]), ['ask', 'invoke', 'register', 'subscribe', 'invoke'],
    'the permission is asked before anything else: a tap is the only moment a browser will ask');
  assert.equal(calls.at(-1)[1], 'subscribe');
  const [, keyLength, userVisible] = calls.find((c) => c[0] === 'subscribe');
  assert.equal(keyLength, 65, 'the 65 bytes, not the base64url string — this is the bug that costs an afternoon');
  assert.equal(userVisible, true, 'userVisibleOnly is required by Chrome');
});

test('the code is normalised before it is sent, because the SQL upper-cases it anyway', async () => {
  const { runtime } = fakeRuntime();
  let sent = null;
  const wrapped = { ...runtime, invoke: async (body) => { if (body.action === 'subscribe') sent = body.code; return runtime.invoke(body); } };
  await enablePing({ code: ' sunr-4k7p2qxf ', runtime: wrapped });
  assert.equal(sent, 'SUNR-4K7P2QXF');
});

test('a patient who says no costs nothing: no key is asked for, nothing is subscribed', async () => {
  const { runtime, calls } = fakeRuntime({ permission: 'denied' });
  const result = await enablePing({ code: 'SUNR-4K7P2QXF', runtime });
  assert.equal(result.state, 'denied');
  assert.deepEqual(calls, [['ask']], 'a refusal must end the flow, not continue politely');
});

test('a function that is not deployed leaves the card exactly as it was', async () => {
  const { runtime } = fakeRuntime({ failInvoke: true });
  assert.equal((await enablePing({ code: 'SUNR-4K7P2QXF', runtime })).state, 'failed');
});

test('a key that is not a key is refused before anything is subscribed', async () => {
  const { runtime, calls } = fakeRuntime({ key: 'AAAA' });
  assert.equal((await enablePing({ code: 'SUNR-4K7P2QXF', runtime })).state, 'unsupported');
  assert.ok(!calls.some((c) => c[0] === 'subscribe'), 'nothing may be subscribed against a malformed key');
});

test('a booking the schema refuses is said out loud, not swallowed', async () => {
  const { runtime } = fakeRuntime({ saved: false });
  const result = await enablePing({ code: 'SUNR-4K7P2QXF', runtime });
  assert.equal(result.state, 'refused');
  assert.match(PING_COPY.refused.note, /Nothing was saved/);
});

test('a device that already has a subscription keeps it rather than making a second', async () => {
  const existing = {
    endpoint: 'https://updates.push.services.mozilla.com/wpush/v2/existing',
    keys: { p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM', auth: 'tBHItJI5svbpez7KI4CCXg' },
    toJSON() { return { endpoint: this.endpoint, keys: this.keys }; },
  };
  const { runtime, calls } = fakeRuntime({ existing });
  const result = await enablePing({ code: 'SUNR-4K7P2QXF', runtime });
  assert.equal(result.state, 'on');
  assert.equal(result.endpoint, existing.endpoint);
  assert.ok(!calls.some((c) => c[0] === 'subscribe'), 'a second subscription for the same site is a second notification');
});

test('no service worker is a failure the patient never hears about', async () => {
  const { runtime } = fakeRuntime({ failSubscribe: true });
  assert.equal((await enablePing({ code: 'SUNR-4K7P2QXF', runtime })).state, 'failed');
});

test('a booking ref shorter than the schema will accept is not even tried', async () => {
  const { runtime, calls } = fakeRuntime();
  assert.equal((await enablePing({ code: 'abc', runtime })).state, 'unsupported');
  assert.deepEqual(calls, [], 'nothing is asked of the network for a code that cannot work');
});

test('turning it off unsubscribes the device and retires the row', async () => {
  const calls = [];
  const result = await disablePing({
    code: 'SUNR-4K7P2QXF',
    endpoint: 'https://fcm.googleapis.com/fcm/send/abc123',
    runtime: {
      registration: { pushManager: { getSubscription: async () => ({ unsubscribe: async () => { calls.push('unsubscribe'); return true; } }) } },
      invoke: async (body) => { calls.push(body.action); return { data: { ok: true } }; },
    },
  });
  assert.equal(result.state, 'off');
  assert.deepEqual(calls, ['unsubscribe', 'unsubscribe'], 'the device stops listening first, then the row is retired');
});

test('the desk\'s call is fire-and-forget even when the function is missing', async () => {
  assert.equal(typeof sendPing(undefined).then, 'function', 'sendPing always answers a promise');
  const threw = sendPing(() => { throw new Error('not deployed'); });
  assert.equal((await threw).ok, false);
  const rejected = sendPing(() => Promise.reject(new Error('network')));
  assert.equal((await rejected).ok, false, 'a rejection must not become an unhandled one under the Call button');
  const fine = sendPing(() => Promise.resolve({ data: { ok: true } }));
  assert.ok(await fine, 'and a working ping is still returned to whoever asked');
});

/* ------------------------------------------------------------------ the flag */

test('the "on" flag survives a reload, and a half-written one does not count', () => {
  const store = new Map();
  const storage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };
  assert.equal(readPingFlag('sunrise', storage), null);
  writePingFlag('sunrise', { endpoint: 'https://example.test/x', at: 1 }, storage);
  assert.equal(readPingFlag('sunrise', storage)?.endpoint, 'https://example.test/x');
  store.set(`${PING_STORE_PREFIX}sunrise`, '{"at":1}');
  assert.equal(readPingFlag('sunrise', storage), null, 'an endpoint is what makes the flag mean anything');
  writePingFlag('sunrise', null, storage);
  assert.equal(readPingFlag('sunrise', storage), null);
});

test('a private window does not break the card', () => {
  const thrower = { getItem() { throw new Error('quota'); }, setItem() { throw new Error('quota'); }, removeItem() { throw new Error('quota'); } };
  assert.equal(readPingFlag('sunrise', thrower), null);
  assert.doesNotThrow(() => writePingFlag('sunrise', { endpoint: 'x' }, thrower));
});

/* ------------------------------------------------------------------ the copy, and where it is asked */

test('nothing this feature says is a promise it cannot keep', () => {
  const everything = Object.entries(PING_COPY).map(([key, value]) => [key, Object.values(value).join(' ')]);
  for (const [key, text] of everything) {
    assert.ok(!/guarantee|we will notify you|won’t miss|will not miss|assure/i.test(text), `"${key}" promises something: ${text}`);
  }
  assert.match(PING_COPY.ask.note, /one notification/, 'the ask says how many, because that is the question being answered');
  assert.match(PING_COPY.on.note, /Keep the tab open/, 'even with notifications on, the page is the thing that works');
});

test('the permission is asked from one place, and it is a tap', () => {
  // Not one call on mount, not on a timer: a browser asked on load answers "block" for the whole
  // site and cannot be asked again, which would silently cost every future patient the feature.
  const asks = [...TAB.matchAll(/requestPermission/g)];
  assert.equal(asks.length, 1, 'requestPermission must appear exactly once, inside the runtime');
  assert.match(TAB, /onClick=\{turnOnPing\}/, 'the only path to it is the button');
  assert.match(TAB, /async function turnOnPing\(\)[\s\S]{0,400}enablePing\(/, 'and that path is enablePing');
  assert.ok(!/useEffect\([^)]*requestPermission/.test(TAB), 'nothing asks on mount');
});

/* ------------------------------------------------------------------ the service worker */

test('the service worker listens for a push and shows a notification', () => {
  assert.match(SW, /self\.addEventListener\('push'/, 'without this a push arrives and nothing happens');
  assert.match(SW, /showNotification\(/, 'the notification is the point');
  assert.match(SW, /event\.waitUntil/, 'the worker must be kept alive until the card is shown');
});

test('it shows what the server said, so a wording change needs no new worker', () => {
  assert.match(SW, /typeof data\.title === 'string'/, 'the title comes from the payload');
  assert.match(SW, /typeof data\.tag === 'string'/, 'the tag comes from the payload, which is how two presses collapse into one card');
});

test('a tap opens the waiting room for that clinic, and reuses the tab if one is open', () => {
  assert.match(SW, /addEventListener\('notificationclick'/, 'a notification nobody can open is a dead end');
  assert.match(SW, /#\/book\/\$\{encodeURIComponent\(slug\)\}\/waiting/, 'the tap must land on the card, not the home page');
  assert.match(SW, /self\.clients\.matchAll/, 'an open tab is brought forward rather than duplicated');
  assert.match(SW, /self\.registration\.scope/, 'and the address is built from the scope, so a project page works');
});

test('the worker never asks the network anything for a notification', () => {
  const push = SW.slice(SW.indexOf("addEventListener('push'"), SW.indexOf("addEventListener('notificationclick'"));
  assert.ok(!/fetch\(/.test(push), 'the payload is the message; a fetch here would be a second source of truth');
});

/* ------------------------------------------------------------------ the desk */

test('the desk pings on the call, from the one place a token goes in-consult', () => {
  assert.match(QUEUE, /if \(status === 'in-consult' && row\?\.changed !== false\)/, 'only a call that actually happened');
  assert.match(QUEUE, /void sendPing\(/, 'and nothing awaits it');
  assert.match(QUEUE, new RegExp(`functions\\.invoke\\(PING_FUNCTION`), 'the function is named once, in the library');
  assert.match(read('src/lib/waiting-push.mjs'), new RegExp(`export const PING_FUNCTION = '${PING_FUNCTION}'`));
});
