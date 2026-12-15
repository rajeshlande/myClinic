/**
 * The ping, from the patient's side.
 *
 * The waiting room polls, and the poll is enough: the card is complete without this file. What a
 * notification adds is the one case a poll cannot cover — the phone is in a pocket, the screen is
 * off, and the number is called. That is what this is for, and only that.
 *
 * Three rules, and they decide the shape of everything below.
 *
 * **The permission is asked on a tap.** A browser that is asked on load answers "block" for the
 * whole site, and the question can never be asked again. So the card shows a button, and the button
 * is the only place `Notification.requestPermission()` is ever called from. A patient who never taps
 * is never asked, and their page works exactly as it did before.
 *
 * **Nothing here promises a notification.** iOS will not deliver one to a Safari tab at all — 16.4
 * and later deliver to a Home Screen web app, and to nothing else. So the honest sentence is a
 * verdict, not a hope: `ios-needs-home-screen` renders as "keep this tab open", and no button is
 * offered, because a button that cannot work is a lie with an icon on it.
 *
 * **Every failure is silent.** A ping is a courtesy on top of a page that already works. If the
 * function is not deployed, the keys are not set, the push service is down or the patient is in a
 * private window, the card is unchanged and the patient is told nothing — except when they tapped,
 * where the honest answer is "couldn't turn this on" rather than an unchanged button.
 *
 * The logic is separate from the browser on purpose: `enablePing` takes the runtime it needs
 * (registration, permission, invoke) so the whole flow can be driven in node without a browser, and
 * `pushVerdict` is a pure function of a handful of facts. `tests/waiting-push-client.test.mjs` runs
 * both.
 */

/** The Edge Function's name, in one place. */
export const PING_FUNCTION = 'waiting-push';

/** Where the "on" flag for a clinic's card lives. One key per clinic, like the card itself. */
export const PING_STORE_PREFIX = 'myclinic.ping.v1.';

/**
 * The base64url public key, as the `Uint8Array` that `pushManager.subscribe()` requires.
 *
 * The VAPID public key is 65 bytes — an uncompressed P-256 point — carried as base64url. Passing the
 * string straight through, which type-checks and throws at runtime, is the classic way to spend an
 * afternoon on this. Returns `null` for anything that is not a key, so the caller can decide.
 */
export function keyBytes(base64url) {
  const text = String(base64url ?? '').trim().replace(/-/g, '+').replace(/_/g, '/');
  if (!text) return null;
  const padded = text + '='.repeat((4 - (text.length % 4)) % 4);
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(padded)) return null;
  let raw = '';
  try {
    raw = typeof atob === 'function' ? atob(padded) : Buffer.from(padded, 'base64').toString('binary');
  } catch {
    return null;
  }
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) bytes[i] = raw.charCodeAt(i);
  // A VAPID public key is 65 bytes; anything else did not come from `web-push generate-vapid-keys`.
  return bytes.length === 65 ? bytes : null;
}

/** iPadOS 13 reports itself as a Mac. The touch points are what give it away. */
function isIos({ ua = '', maxTouchPoints = 0 } = {}) {
  if (/iPad|iPhone|iPod/.test(ua)) return true;
  return /Macintosh/.test(ua) && Number(maxTouchPoints) > 1;
}

/**
 * What this browser can actually do, as one word.
 *
 *   ready                   permission already granted; the button says "on" and can be turned off
 *   ask                     everything is in place; the button is the only ask
 *   ios-needs-home-screen   iOS in a Safari tab: no web push, and no prompt to give either
 *   blocked                 the patient said no before; nothing may ask again
 *   insecure                http:// — push needs a secure context
 *   unsupported             no service worker, no PushManager, no Notification, or no backend to call
 */
export function pushVerdict({
  ua = '',
  maxTouchPoints = 0,
  hasServiceWorker = false,
  hasPushManager = false,
  hasNotification = false,
  hasBackend = true,
  secure = true,
  standalone = false,
  permission = 'default',
} = {}) {
  // The demo clinic has no function to call, so it must not offer a button that could only fail.
  if (!hasBackend) return 'unsupported';
  if (!secure) return 'insecure';
  if (!hasServiceWorker || !hasPushManager || !hasNotification) {
    // An iPhone in a tab has none of the three, and saying "unsupported" there would be true and
    // useless. The patient needs to know what to do, not that a browser lacks an API.
    return isIos({ ua, maxTouchPoints }) && !standalone ? 'ios-needs-home-screen' : 'unsupported';
  }
  if (isIos({ ua, maxTouchPoints }) && !standalone) return 'ios-needs-home-screen';
  if (permission === 'denied') return 'blocked';
  if (permission === 'granted') return 'ready';
  return 'ask';
}

/**
 * Every sentence this feature is allowed to say to a patient.
 *
 * Written down in one place because the temptation, on the screen where somebody is waiting to be
 * called, is to say something reassuring rather than something true. "We'll notify you" is not true
 * on an iPhone tab, and "you will not miss your turn" is not true anywhere.
 */
export const PING_COPY = {
  ask: {
    label: 'Notify me when it’s my turn',
    note: 'The clinic will send one notification with your token number when it is called. You can turn this off here.',
  },
  on: {
    label: 'Notifications are on',
    note: 'One notification will arrive when your token is called. Keep the tab open if you would rather watch the room.',
    action: 'Turn off',
  },
  waiting: { label: 'Turning on notifications…', note: '' },
  'ios-needs-home-screen': {
    label: '',
    note: 'An iPhone only sends these to a page added to the Home Screen. Keep this tab open — the room updates on its own and calls your number here.',
  },
  blocked: {
    label: '',
    note: 'Notifications are turned off for this site in your browser. Keep this tab open — the room updates on its own.',
  },
  insecure: { label: '', note: 'Notifications need the secure address of this page. Keep this tab open — it updates on its own.' },
  unsupported: { label: '', note: '' },
  saved: { label: 'Notifications are on', note: '', action: 'Turn off' },
  failed: { label: 'Notify me when it’s my turn', note: 'We could not turn notifications on just now. The page still updates on its own.' },
  refused: { label: '', note: 'Nothing was saved — this booking may have closed. The page still updates on its own.' },
};

/**
 * Whether the card shows the ping row at all.
 *
 * `inQueue` is the card's own verdict that this token is still waiting: a number already called, a
 * visit that is over or a booking that is cancelled has nothing to be notified about, and offering
 * it there would be asking a patient for a permission we would never use.
 */
export function pingOffer({ verdict, inQueue, hasCode }) {
  if (!inQueue || !hasCode) return false;
  // 'blocked' is not offered: a browser that has been answered "no" will not ask again, so a button
  // there is an affordance that does nothing. The card says how to change it instead.
  return verdict === 'ask' || verdict === 'ready';
}

/** Is this clinic's card marked "on"? Endpoint or nothing — the flag alone is enough to draw the button. */
export function readPingFlag(slug, storage = globalThis.localStorage) {
  try {
    const raw = storage?.getItem(`${PING_STORE_PREFIX}${slug}`);
    const parsed = raw ? JSON.parse(raw) : null;
    return parsed && typeof parsed.endpoint === 'string' ? parsed : null;
  } catch {
    return null;
  }
}

export function writePingFlag(slug, value, storage = globalThis.localStorage) {
  try {
    if (value) storage?.setItem(`${PING_STORE_PREFIX}${slug}`, JSON.stringify(value));
    else storage?.removeItem(`${PING_STORE_PREFIX}${slug}`);
  } catch { /* private mode: the button simply forgets, and the subscription is still live on the server */ }
}

/**
 * Turn the ping on: ask once, subscribe the device, tell the function which booking it belongs to.
 *
 * `runtime` is what the browser supplies, so this file needs no browser to be tested:
 *   register()      → a ServiceWorkerRegistration
 *   askPermission() → 'granted' | 'denied' | 'default'
 *   invoke(body)    → { ok, saved, publicKey }
 *
 * Returns `{ state }` — 'on' | 'denied' | 'failed' | 'refused' | 'unsupported' — and never throws.
 * The order matters and is the whole point: permission first (a tap is the only moment it can be
 * asked), then the subscription, then the function. Asking the function for its key first would be
 * a request the patient did not need us to make.
 */
export async function enablePing({ code, ua = '', runtime, timeoutMs = 12_000 } = {}) {
  const invoke = runtime?.invoke;
  if (typeof invoke !== 'function' || typeof runtime?.register !== 'function') return { state: 'unsupported' };
  if (typeof code !== 'string' || code.trim().length < 8) return { state: 'unsupported' };

  // A step that never answers must not leave a spinner forever, and the timer is cleared as soon as
  // the step does — a live timer per step would hold a page open and, in these tests, hold node open.
  const deadline = (promise) => new Promise((resolve) => {
    const timer = setTimeout(() => resolve({ timedOut: true }), timeoutMs);
    Promise.resolve(promise).then(
      (value) => { clearTimeout(timer); resolve(value); },
      () => { clearTimeout(timer); resolve({ timedOut: true, failed: true }); },
    );
  });

  try {
    const permission = typeof runtime.askPermission === 'function'
      ? await runtime.askPermission()
      : 'granted';
    if (permission !== 'granted') return { state: permission === 'denied' ? 'denied' : 'failed' };

    const answer = await deadline(invoke({ action: 'key' }));
    if (!answer || answer.timedOut) return { state: 'failed' };
    if (answer.data?.ok === false) return { state: 'failed' };
    const bytes = keyBytes(answer.data?.publicKey);
    if (!bytes) return { state: 'unsupported' };

    const registration = await deadline(runtime.register({ scope: './' }));
    if (!registration || registration.timedOut) return { state: 'failed' };

    // One device, one subscription. A phone that already has one for this site keeps it, and the
    // function is told which booking it now belongs to — a subscription is attached to a token, and
    // the token is what the next device would need to be able to hear.
    const existing = await deadline(registration.pushManager.getSubscription?.() ?? null);
    const subscription = (existing && !existing.timedOut ? existing : null)
      ?? await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes });
    if (!subscription) return { state: 'failed' };

    const json = typeof subscription.toJSON === 'function' ? subscription.toJSON() : subscription;
    const saved = await deadline(invoke({
      action: 'subscribe',
      code: String(code).trim().toUpperCase(),
      ua: String(ua).slice(0, 200),
      subscription: { endpoint: json.endpoint, keys: { p256dh: json.keys?.p256dh, auth: json.keys?.auth } },
    }));
    if (!saved || saved.timedOut) return { state: 'failed' };
    if (saved.data?.ok === false) return { state: 'failed' };
    if (saved.data?.saved !== true) {
      // The booking is not today's, has no number, or is cancelled — the function refuses all three
      // the same way, on purpose. The subscription stays on the device (nothing here can remove it
      // politely), so say so rather than pretend.
      return { state: 'refused', endpoint: json.endpoint };
    }
    return { state: 'on', endpoint: json.endpoint };
  } catch {
    return { state: 'failed' };
  }
}

/** Turn it off: the device first, then the row. A failed second half leaves a retired endpoint, not a live one. */
export async function disablePing({ code, endpoint, runtime } = {}) {
  try {
    const sub = await runtime?.registration?.pushManager?.getSubscription?.();
    await sub?.unsubscribe?.();
  } catch { /* the device refused; the row still goes */ }
  try {
    await runtime?.invoke?.({ action: 'unsubscribe', code: String(code ?? '').trim(), endpoint: String(endpoint ?? '') });
  } catch { /* nothing to say to a patient about this */ }
  return { state: 'off' };
}

/**
 * The desk's half: ask the function to drain this clinic's outbox.
 *
 * Fire-and-forget, and it *must* stay fire-and-forget. The token has been called — that is the fact
 * the patient's phone is waiting for — and a push service having a bad minute cannot be allowed to
 * turn the call-in into an error under the finger that pressed it. A failure here costs one
 * notification, and the next staff action drains the same row.
 */
export function sendPing(invoke) {
  if (typeof invoke !== 'function') return Promise.resolve({ ok: false });
  let answer;
  try {
    answer = invoke({ action: 'send' });
  } catch {
    return Promise.resolve({ ok: false });
  }
  // A rejection is answered, not re-thrown: the caller writes `void sendPing(…)` under a button that
  // has already done its job, and a rejection nobody catches is an unhandled error in the console of
  // the staff tablet, which is the sort of noise that gets real errors ignored.
  return Promise.resolve(answer).catch(() => ({ ok: false }));
}
