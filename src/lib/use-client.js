import { useCallback, useEffect, useState } from 'react';
import { getSupabase, supabaseConfigured } from './supabase.js';
import { noteFault } from './global-errors.mjs';

/**
 * The Supabase client, for a provider that has to hold it (Phase 6, 1.91.1).
 *
 * Two things the store needs and no screen does:
 *
 *   `db()`    — the client, awaited at the point of use. Every call site that needs it is already
 *               inside an async function, so this is the honest shape: the wait is visible.
 *   `client`  — the same value as state, for the two structures the provider builds *once* rather
 *               than calls: the server-confirmed write gateway (`createConfirmedWrites`) and the
 *               outbox adapter (`supabaseOutboxDb`). They are memoised on it, so they are rebuilt
 *               when the chunk lands instead of being built around a null.
 *
 * It lives here rather than in the provider because `store.jsx` has a line budget, and the budget is
 * a ratchet: 1.49.0 extracted the write gateway for exactly this reason.
 *
 * **A demo build never fetches anything.** The effect returns before asking when there is no project
 * or no session — which is why a stranger on the marketing page downloads no Supabase at all, and why
 * `scripts/qa/public-boot.mjs` can assert it in a request log.
 */
export function useClient(session) {
  const [client, setClient] = useState(null);
  const db = useCallback(() => getSupabase(), []);

  useEffect(() => {
    if (!supabaseConfigured || !session) return undefined;
    let alive = true;
    getSupabase()
      .then((c) => { if (alive && c) setClient(c); })
      // A chunk that will not load is a real fault, not a quiet nothing: the workspace falls back to
      // its cached copy and the next attempt happens on the next render of this effect.
      .catch((error) => noteFault(error, 'Loading the database client'));
    return () => { alive = false; };
  }, [session]);

  return { client, db };
}
