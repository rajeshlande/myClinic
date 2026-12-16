/**
 * Is there a session on this device? — answered without loading the Supabase SDK.
 *
 * WHY (Phase 6, 1.91.1). The SDK (`@supabase/supabase-js`, 214 KB raw / 54.6 KB gzipped) used to be
 * created at module scope, so every visitor downloaded it before the marketing page painted: a
 * stranger who came to read the landing page paid for PostgREST, Realtime, Storage and GoTrue.
 *
 * Removing it from the boot path needs one question answered *before* the SDK exists: "should this
 * page even ask about a session?" On a first visit there is nothing to ask about, so the answer must
 * come from the device, not from the network. `auth-context` asks this module instead of importing
 * the client.
 *
 * What it must not become: a security boundary. This is a hint that decides whether to *start*
 * loading a chunk. Whether a token is valid is decided by GoTrue and by RLS, exactly as before —
 * `tests/no-client-authority.test.mjs` is the standing guard on that, and nothing here may weaken it.
 */

/** The key shapes the SDK persists a session under, across versions. */
const SESSION_KEYS = [/^sb-.*-auth-token/, /^supabase\.auth\.token/];

/**
 * True when this storage holds something that looks like a Supabase session.
 *
 * Scanning keys rather than computing `sb-<ref>-auth-token` on purpose: the reference is not in the
 * URL for a custom domain or a local stack, and getting that wrong would silently sign a working
 * clinic out of its own app shell. A false positive costs one chunk load; a false negative costs the
 * session.
 */
export function hasStoredSession(storage) {
  if (!storage || typeof storage.length !== 'number') return false;
  try {
    for (let i = 0; i < storage.length; i += 1) {
      const key = storage.key(i) ?? '';
      if (SESSION_KEYS.some((pattern) => pattern.test(key))) return true;
    }
  } catch {
    // Private mode, a blocked storage, a quota error: treat as "no session to restore" rather than
    // throwing on the way to first paint.
  }
  return false;
}

/** The same question, asked of this browser. Used by the auth provider, never by a test assertion. */
export function sessionOnDevice(storage = (() => { try { return globalThis.localStorage; } catch { return null; } })()) {
  return hasStoredSession(storage);
}
