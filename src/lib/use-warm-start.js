import { useEffect, useRef } from 'react';
import { readAnyCache } from './offline.js';

/**
 * Show this device's own snapshot before the network answers.
 *
 * The snapshot is scoped, TTL'd and encrypted, and it was already good enough to rescue an offline boot — but
 * only inside the `catch` branch of the loader, so a cold start on a slow line, or a browser that discarded a
 * background tab, still watched a white splash first ("Opening your clinic…", then six round trips). Reading it
 * up front puts the clinic on screen in milliseconds; the live load then replaces it quietly and clears the
 * `usingCache` flag, exactly as an offline boot does.
 *
 * It is a *warm start*, not a trust fall: it never overrides a workspace that is already loaded, it writes the
 * same cache entry the live load writes, and a snapshot that will not decrypt reads as no snapshot at all.
 *
 * @param {object}   o
 * @param {boolean}  o.enabled      live mode with a signed-in principal
 * @param {string}   o.userId       whose snapshot may be read
 * @param {{current:boolean}} o.hasWorkspace  true once a clinic is on screen; set by `show`
 * @param {Function} o.show         called with the cached entry if nothing is on screen yet
 * @param {Function} [o.onFault]    records an unexpected read failure; returns undefined when clean
 */
export function useWarmStart({ enabled, userId, hasWorkspace, show, onFault }) {
  // The callbacks are held rather than depended on: `show` is rebuilt on every render of the provider, and an
  // effect that depended on it would decrypt the snapshot again on every render to hand it to the same state.
  const latest = useRef({ show, onFault });
  latest.current = { show, onFault };
  useEffect(() => {
    if (!enabled || !userId) return undefined;
    let alive = true;
    readAnyCache(userId).then((cached) => {
      if (!alive || hasWorkspace.current || !cached?.state) return;
      latest.current.show?.(cached);
    }).catch((e) => latest.current.onFault?.(e, 'Reading this device’s saved copy'));
    return () => { alive = false; };
  }, [enabled, userId, hasWorkspace]);
}
