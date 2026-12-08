/**
 * Every request gets a deadline.
 *
 * Supabase's client hands its `fetch` to PostgREST, GoTrue and Storage, and a browser
 * `fetch` has **no default timeout**. On a clinic's congested link — a queue of
 * phones on one 4G router, a tether that has silently died — a request does not fail,
 * it waits. What that looked like from the desk: the save spinner kept turning, the
 * sync pill said "Syncing to your clinic…" and never moved, and the outbox paused
 * behind an operation whose answer was never coming. Eventually the browser gives up,
 * minutes later, and the operator has already decided the app is broken.
 *
 * So: one wrapper, one deadline, and a *distinguishable* failure. A timeout is not
 * an unreachable server — the device is online, the other end is slow — and the UI
 * says so, because "check your connection" is unhelpful advice to somebody whose
 * connection demonstrably works.
 *
 * Two rules kept this honest:
 *
 *   The caller's signal still wins. If something upstream aborts (a navigation, a
 *   cancelled load), that arrives as an AbortError, not as a fabricated timeout —
 *   otherwise every cancelled request would be reported as a slow network.
 *
 *   The timer is cleared in `finally`. A wrapper that leaks one 15-second timer per
 *   request would keep a service worker alive and grow with traffic.
 */

/** Fifteen seconds: long enough for a poor 3G round trip, short enough to notice. */
export const REQUEST_TIMEOUT_MS = 15_000;

/** How a timeout is identified once it has travelled through the app. */
export const TIMEOUT_CODE = 'REQUEST_TIMEOUT';

/**
 * The failure, in the shape the rest of the app already understands.
 *
 * `message` deliberately contains "timed out": `classifySyncError()` in `offline.js`
 * already sends anything matching /timeout|timed out/ down the retry path, so a
 * deadline reached mid-replay keeps the operation queued instead of dropping it into
 * a conflict the operator has to resolve by hand.
 */
export function requestTimeout(ms = REQUEST_TIMEOUT_MS) {
  const seconds = Math.max(1, Math.round(ms / 1000));
  const error = new Error(`The request timed out after ${seconds} seconds — the connection is too slow to answer.`);
  error.name = 'TimeoutError';
  error.code = TIMEOUT_CODE;
  error.status = 0;
  error.timeoutMs = ms;
  return error;
}

/** Did this failure come from our deadline rather than from the network being down? */
export function isTimeout(error) {
  return error?.code === TIMEOUT_CODE || error?.name === 'TimeoutError';
}

/**
 * Wrap a fetch-shaped function so every call has a deadline.
 *
 * @param {Function} fetchImpl  the real fetch (must be bound to its global)
 * @param {number} ms           the deadline
 * @returns {Function} a fetch-compatible function
 */
export function abortableFetch(fetchImpl = globalThis.fetch, ms = REQUEST_TIMEOUT_MS) {
  if (typeof fetchImpl !== 'function') return fetchImpl;

  return async function fetchWithDeadline(input, init = {}) {
    // An environment with no AbortController is one where the request cannot be
    // cancelled at all; calling through is better than refusing to work.
    if (typeof AbortController !== 'function') return fetchImpl(input, init);

    const caller = init?.signal ?? null;
    const controller = new AbortController();
    let timedOut = false;

    const timer = setTimeout(() => { timedOut = true; controller.abort(); }, ms);
    const forwardAbort = () => controller.abort(caller?.reason);
    if (caller) {
      if (caller.aborted) forwardAbort();
      else caller.addEventListener?.('abort', forwardAbort, { once: true });
    }

    try {
      return await fetchImpl(input, { ...init, signal: controller.signal });
    } catch (e) {
      // The abort we caused is ours to explain; the caller's abort is theirs.
      if (timedOut) throw requestTimeout(ms);
      throw e;
    } finally {
      clearTimeout(timer);
      caller?.removeEventListener?.('abort', forwardAbort);
    }
  };
}
