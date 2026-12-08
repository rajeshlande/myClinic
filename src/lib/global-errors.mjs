/**
 * The failures nobody is looking at.
 *
 * Every save the person actually pressed has a handler: `explainError()` turns the
 * database's answer into a sentence, the store shows it, the toast shows it, the
 * sync bar keeps it on screen until it is dealt with. What had no surface at all was
 * everything else — a promise nobody awaited, a listener that threw, a background
 * refresh that failed after the screen had already decided it was fine. In a browser
 * those leave one line in a console the receptionist will never open.
 *
 * This module gives them a place to land:
 *
 *   · `installGlobalErrorHandlers()` listens for `unhandledrejection` and `error`,
 *     filters what is provably not ours (an extension's script, a ResizeObserver
 *     loop warning, an abort we caused ourselves), and records the rest;
 *   · `noteFault()` is the same entry point for code that caught something on
 *     purpose and has nowhere to put it;
 *   · subscribers get told, so the app can say "that failed" once instead of never;
 *   · `diagnosticsText()` in `errors.mjs` already prints the ring, so anything copied
 *     for support carries these too.
 *
 * Deliberate choices:
 *
 *   No `preventDefault()`. The console line the browser prints is the developer's
 *   copy of the same event; suppressing it to look tidy would trade a real signal
 *   for cosmetics.
 *
 *   Every stored string goes through `scrub()`. A diagnostics block gets pasted into
 *   a support thread, and an error message is the one place a patient's phone number
 *   can arrive without anybody choosing it.
 *
 *   No React. This is subscribed to by a component and tested in Node, so it holds no
 *   hooks, no context and no timers beyond the dedupe window check.
 */

import { explainError, rememberError } from './errors.mjs';

/** How many faults are kept. Enough to see a pattern, few enough to read. */
export const MAX_FAULTS = 12;

/** The same failure repeating inside this window is one fault, not twenty. */
export const DEDUPE_MS = 10_000;

/**
 * Things that arrive as errors and are not this app's bugs.
 *
 * Each one is here because it is *known* noise, not because it is inconvenient: the
 * ResizeObserver warning fires when a layout pass writes and measures in one frame,
 * `Script error.` is what a cross-origin script reports with no detail, and an
 * AbortError is a request this app aborted on purpose (the licence timeout, a
 * cancelled load, a navigation).
 */
export const IGNORED = [
  /resizeobserver loop/i,
  /^script error\.?$/i,
  /abort ?error|the (?:user|operation|request) (?:was )?aborted|signal is aborted/i,
  /^loading chunk \d+ failed/i,
  /^(?:chrome|moz|safari|ms-browser)-extension:\/\//i,
  /^failed to fetch dynamically imported module/i,
];

/** Not ours: an extension's injected script reporting its own failure. */
function fromExtension(value) {
  return /(?:chrome|moz|safari|ms-browser)-extension:\/\//i.test(String(value ?? ''));
}

/**
 * Take the identifying detail out of a message before it is kept.
 *
 * Phone numbers and email addresses are the two things that reach an error string
 * without anyone deciding to put them there — a constraint name, a duplicate-key
 * value, a reply body. They are also the two things that must never appear in a
 * diagnostics block pasted into a ticket.
 */
export function scrub(value) {
  return String(value ?? '')
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[email]')
    .replace(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}(?:\.[A-Za-z0-9_-]{8,})?/g, '[token]')
    .replace(/(?:\+?\d[\s-]?){9,14}\d/g, '[number]');
}

const faults = [];
const listeners = new Set();
let lastKey = '';
let lastAt = 0;

/** A stable identity for "the same failure", used only to suppress repeats. */
function keyOf(entry) {
  return `${entry.context}|${entry.code}|${entry.message}`.toLowerCase();
}

/**
 * Record one failure.
 *
 * @param {unknown} error   anything thrown, or a string
 * @param {string} context  what the app was doing, shown to the person
 * @param {{ now?: () => number }} options  injected in tests
 * @returns {object|null} the entry, or null when it was ignored or a repeat
 */
export function noteFault(error, context = 'Background', { now = () => Date.now() } = {}) {
  try {
    const raw = String(error?.message ?? error ?? '');
    if (!raw.trim()) return null;
    if (fromExtension(raw)) return null;
    if (IGNORED.some((pattern) => pattern.test(raw.trim()))) return null;
    if (typeof error?.name === 'string' && /^AbortError$/i.test(error.name)) return null;

    // `explainError` classifies; `rememberError` keeps it for the diagnostics copy.
    const explained = explainError(error, { context });
    const entry = {
      at: new Date(now()).toISOString(),
      context: scrub(context),
      code: explained.code || '',
      message: scrub(explained.title || explained.message || raw),
      hint: scrub(explained.hint || ''),
      fix: explained.fix || 'retry',
      detail: scrub(explained.detail || raw).slice(0, 400),
    };

    const key = keyOf(entry);
    if (key === lastKey && now() - lastAt < DEDUPE_MS) return null;
    lastKey = key;
    lastAt = now();

    faults.unshift(entry);
    if (faults.length > MAX_FAULTS) faults.length = MAX_FAULTS;

    // The diagnostics ring is the durable copy — the same one the error boundary
    // prints — so a fault is copyable even after its toast has gone.
    rememberError(error, context);

    for (const listener of listeners) {
      try { listener(entry); } catch { /* a subscriber that throws must not stop the others */ }
    }
    return entry;
  } catch {
    // Recording a failure must never become one. If `error` is a hostile object
    // (a throwing getter, a cycle), the app carries on unrecorded rather than
    // failing twice for the same reason.
    return null;
  }
}

/** Newest first. A copy: callers must not reach into the ring. */
export function recentFaults() {
  return [...faults];
}

export function clearFaults() {
  faults.length = 0;
  lastKey = '';
  lastAt = 0;
}

/** @returns {() => void} unsubscribe */
export function onFault(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * Listen for the two things the browser fires when nobody caught them.
 *
 * `target` is injected so the behaviour can be tested without a browser, and so the
 * app can install this on `window` while a test installs it on a plain object.
 *
 * @param {object} target  anything with addEventListener/removeEventListener
 * @param {{ now?: () => number }} options
 * @returns {() => void} uninstall
 */
export function installGlobalErrorHandlers(target = globalThis, { now } = {}) {
  if (!target?.addEventListener || !target?.removeEventListener) return () => {};

  const onRejection = (event) => {
    // `reason` is whatever was rejected: an Error, a string, undefined.
    noteFault(event?.reason ?? 'A background task failed without saying why.', 'Background', { now });
  };
  const onError = (event) => {
    // A resource error (a missing <img>) has no `error` object and lands here too;
    // it is not a fault of the app's logic, and the surface for it is the console.
    const error = event?.error;
    if (!error) return;
    noteFault(error, 'Screen error', { now });
  };

  target.addEventListener('unhandledrejection', onRejection);
  target.addEventListener('error', onError);

  // A support call can ask for `myclinicFaults()` in the console instead of a
  // screenshot of it. Harmless in production, invaluable in a clinic.
  try { target.myclinicFaults = recentFaults; } catch { /* non-writable global */ }

  return () => {
    target.removeEventListener('unhandledrejection', onRejection);
    target.removeEventListener('error', onError);
  };
}
