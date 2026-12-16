import { REQUEST_TIMEOUT_MS, abortableFetch } from './http.mjs';

const url = import.meta.env.VITE_SUPABASE_URL?.trim();
const key = import.meta.env.VITE_SUPABASE_ANON_KEY?.trim();

/** True when real Supabase credentials are present at build time. */
export const supabaseConfigured = Boolean(url && key && /^https:\/\//.test(url) && !/service_role|sb_secret/i.test(key));

/**
 * The deadline applies to PostgREST, GoTrue and Storage at once, because the client
 * passes this `fetch` to all three. `globalThis.fetch` is bound before it is wrapped:
 * calling it unbound throws "Illegal invocation" in a browser, which would have made
 * every request fail instantly and looked exactly like the outage this is meant to fix.
 */
const requestTimeoutMs = (() => {
  const asked = Number(import.meta.env.VITE_REQUEST_TIMEOUT_MS);
  return Number.isFinite(asked) && asked >= 1000 ? asked : REQUEST_TIMEOUT_MS;
})();

/**
 * The client, built the first time something actually needs it.
 *
 * WHY (Phase 6, 1.91.1). This module used to `import { createClient } from '@supabase/supabase-js'`
 * and build a client at module scope, which put 214 KB (54.6 KB gzipped) of PostgREST, Realtime,
 * Storage and GoTrue on the critical path of every route — including the marketing page a stranger
 * reads before deciding whether to sign up. The import is now dynamic, so Vite puts the SDK in its
 * own chunk and the public routes never request it: measured with Playwright's request log in
 * `perf/`-style probes and asserted in `tests/deferred-client.test.mjs`.
 *
 * The seam is one async function, deliberately. A proxy object that looks synchronous and awaits
 * inside was rejected: it hides a wait in an API that does not admit to one, which is the class of
 * bug this app spent three releases removing. Callers that need the client `await` it, and every one
 * of them was already inside an async function.
 *
 * It is memoised, so the second caller waits for nothing, and a failed load clears the memo so a
 * laptop that came back online can try again instead of being stuck on a rejected promise.
 */
let client = null;
let loading = null;

export function getSupabase() {
  if (!supabaseConfigured) return Promise.resolve(null);
  if (client) return Promise.resolve(client);
  if (!loading) {
    loading = import('@supabase/supabase-js')
      .then(({ createClient }) => {
        client = createClient(url, key, {
          auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'pkce' },
          global: { fetch: abortableFetch(globalThis.fetch.bind(globalThis), requestTimeoutMs) },
        });
        return client;
      })
      .catch((error) => { loading = null; throw error; });
  }
  return loading;
}

/** Friendly copy for common Supabase auth errors (never logs credentials). */
export function authErrorMessage(error) {
  const msg = String(error?.message ?? error ?? 'Something went wrong.');
  if (/invalid login credentials/i.test(msg)) return 'That email and password do not match an account.';
  if (/email not confirmed/i.test(msg)) return 'Confirm your email address from the link we sent, then sign in.';
  if (/user already registered/i.test(msg)) return 'An account already exists for this email. Try signing in instead.';
  if (/password should be at least/i.test(msg)) return 'Use a password with at least 8 characters.';
  if (/rate limit|too many/i.test(msg)) return 'Too many attempts. Wait a minute and try again.';
  if (/failed to fetch|network/i.test(msg)) return 'Cannot reach the server. Check your connection and try again.';
  return msg;
}
