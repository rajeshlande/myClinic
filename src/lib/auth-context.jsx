import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { getSupabase, supabaseConfigured, authErrorMessage } from './supabase.js';
import { sessionOnDevice } from './supabase-session.mjs';
import { clearAllCache, pendingWork } from './offline.js';
import { confirmEnrolment, presentCode, readMfaState, removeFactor, startEnrolment } from './mfa.mjs';
import { PendingWorkError } from './sign-out.mjs';
import { nextSession } from './session-identity.mjs';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [session, setSession] = useState(null);
  // Phase 6 (1.91.1): a device with no session on it has nothing to ask the SDK, and asking would cost
  // every stranger on the marketing page 54.6 KB gzipped of auth library. `loading` therefore starts
  // false unless there is a session *to restore* — the check that answers this lives in
  // `supabase-session.mjs` and reads the device, not the network.
  const [loading, setLoading] = useState(() => supabaseConfigured && sessionOnDevice());
  const authUnsub = useRef(null);
  const [error, setError] = useState('');
  // SEC-07. `mfa` is what the account has and what this session has proved; the decisions
  // on top of it live in src/lib/mfa-policy.mjs so they can be tested without a server.
  const [mfa, setMfa] = useState({ live: false, factors: [], currentLevel: 'aal1', nextLevel: 'aal1' });
  const refreshMfa = useCallback(async () => {
    const next = await readMfaState();
    setMfa(next);
    return next;
  }, []);

  /**
   * Start listening to auth, loading the SDK if this is the first thing to need it.
   *
   * Called from two places, and that is the point: the boot effect below (only when a session is
   * already on the device) and every action that signs somebody in or out (which is a moment the SDK
   * was always going to be needed for). One subscription, guarded by a ref, because React StrictMode
   * mounts an effect twice and two listeners would double every session update.
   */
  const attachAuth = useCallback(async () => {
    const client = await getSupabase();
    if (!client) return null;
    if (!authUnsub.current) {
      const { data: sub } = client.auth.onAuthStateChange((event, next) => {
        // Supabase re-issues the token when a tab comes forward, and hands back a new object each time.
        // Setting that straight into state re-ran the workspace loader and blanked the app to a spinner on
        // every tab switch; `nextSession` keeps the object we already have when the person is the same.
        setSession((prev) => nextSession(prev, event, next));
        // A new token can mean a new assurance level: refresh rather than assume.
        if (next) refreshMfa();
      });
      authUnsub.current = () => sub.subscription.unsubscribe();
    }
    return client;
  }, [refreshMfa]);

  useEffect(() => {
    // No project, or nothing on this device to restore: the rest of the app can render at once, and
    // the SDK is not fetched until somebody signs in.
    if (!supabaseConfigured || !sessionOnDevice()) { setLoading(false); return undefined; }
    let alive = true;
    attachAuth().then(async (client) => {
      if (!client) { if (alive) setLoading(false); return; }
      const { data } = await client.auth.getSession();
      if (!alive) return;
      setSession((prev) => nextSession(prev, 'INITIAL_SESSION', data.session ?? null));
      setLoading(false);
      refreshMfa();
    }).catch(() => { if (alive) setLoading(false); });
    return () => {
      alive = false;
      authUnsub.current?.();
      authUnsub.current = null;
    };
  }, [attachAuth, refreshMfa]);

  const run = useCallback(async (fn) => {
    setError('');
    try { return await fn(); } catch (e) { setError(authErrorMessage(e)); throw e; }
  }, []);

  const value = useMemo(() => ({
    configured: supabaseConfigured,
    session,
    user: session?.user ?? null,
    loading,
    error,
    clearError: () => setError(''),
    signIn: (email, password) => run(async () => {
      const client = await attachAuth();
      if (!client) throw new Error('This build has no database configured. Sign-in needs VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.');
      const { error: e } = await client.auth.signInWithPassword({ email, password });
      if (e) throw e;
    }),
    signUp: (email, password, fullName) => run(async () => {
      const client = await attachAuth();
      if (!client) throw new Error('This build has no database configured. Sign-up needs VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.');
      const { data, error: e } = await client.auth.signUp({
        email, password,
        // Land in the app after confirming: the router sends a brand-new owner to
        // onboarding, while an invited user has their seat claimed on first load.
        options: { data: { full_name: fullName }, emailRedirectTo: `${window.location.origin}${window.location.pathname}#/app/dashboard` },
      });
      if (e) throw e;
      return data;
    }),
    /**
     * Sign out. `{ discardPending: true }` is the caller saying the person was shown the
     * count and chose to lose it — anything else throws `PendingWorkError` and deletes
     * nothing, so no path can destroy queued work without asking.
     */
    signOut: ({ discardPending = false } = {}) => run(async () => {
      const waiting = pendingWork();
      if ((waiting.outbox || waiting.conflicts || waiting.unreadable) && !discardPending) {
        throw new PendingWorkError(waiting);
      }
      // A demo build has no client at all. It also has no session to end — but it does
      // have cached data on the device, and the lock screen offers "Sign out instead",
      // so this must clear and leave rather than throw a TypeError at somebody.
      const client = await getSupabase();
      if (client) {
        const { error: e } = await client.auth.signOut();
        if (e) throw e;
      }
      // The cached clinic snapshot and the outbox hold patients, notes and
      // invoices. Signing out has to take them off the device, not just off the
      // screen — this is a shared reception machine more often than not.
      await clearAllCache({ force: discardPending });
    }),
    resetPassword: (email) => run(async () => {
      const client = await getSupabase();
      if (!client) throw new Error('This build has no database configured, so a reset link cannot be sent.');
      const { error: e } = await client.auth.resetPasswordForEmail(email, {
        redirectTo: `${window.location.origin}${window.location.pathname}#/reset-password`,
      });
      if (e) throw e;
    }),
    updatePassword: (password) => run(async () => {
      const client = await getSupabase();
      if (!client) throw new Error('This build has no database configured.');
      const { error: e } = await client.auth.updateUser({ password });
      if (e) throw e;
    }),
    // ---- two-step verification (SEC-07)
    mfa,
    refreshMfa,
    startEnrolment: (friendlyName) => run(() => startEnrolment(friendlyName)),
    confirmEnrolment: async (factorId, code) => {
      await run(() => confirmEnrolment(factorId, code));
      return refreshMfa();
    },
    /** Present a code for a verified factor: the step-up prompt and the sign-in step. */
    presentCode: async (factorId, code) => {
      await run(() => presentCode(factorId, code));
      return refreshMfa();
    },
    removeFactor: async (factorId) => {
      await run(() => removeFactor(factorId));
      return refreshMfa();
    },
  }), [session, loading, error, run, mfa, refreshMfa, attachAuth]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}
