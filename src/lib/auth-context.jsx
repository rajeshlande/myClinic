import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { supabase, supabaseConfigured, authErrorMessage } from './supabase.js';
import { clearAllCache, pendingWork } from './offline.js';
import { confirmEnrolment, presentCode, readMfaState, removeFactor, startEnrolment } from './mfa.mjs';
import { PendingWorkError } from './sign-out.mjs';
import { nextSession } from './session-identity.mjs';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [session, setSession] = useState(null);
  const [loading, setLoading] = useState(supabaseConfigured);
  const [error, setError] = useState('');
  // SEC-07. `mfa` is what the account has and what this session has proved; the decisions
  // on top of it live in src/lib/mfa-policy.mjs so they can be tested without a server.
  const [mfa, setMfa] = useState({ live: false, factors: [], currentLevel: 'aal1', nextLevel: 'aal1' });
  const refreshMfa = useCallback(async () => {
    const next = await readMfaState();
    setMfa(next);
    return next;
  }, []);

  useEffect(() => {
    if (!supabase) { setLoading(false); return; }
    let alive = true;
    supabase.auth.getSession().then(({ data }) => {
      if (!alive) return;
      setSession(data.session ?? null);
      setLoading(false);
    });
    supabase.auth.getSession().then(() => { if (alive) refreshMfa(); });
    const { data: sub } = supabase.auth.onAuthStateChange((event, next) => {
      // Supabase re-issues the token when a tab comes forward, and hands back a new object each time.
      // Setting that straight into state re-ran the workspace loader and blanked the app to a spinner on
      // every tab switch; `nextSession` keeps the object we already have when the person is the same.
      setSession((prev) => nextSession(prev, event, next));
      // A new token can mean a new assurance level: refresh rather than assume.
      if (next) refreshMfa();
    });
    return () => { alive = false; sub.subscription.unsubscribe(); };
  }, []);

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
      const { error: e } = await supabase.auth.signInWithPassword({ email, password });
      if (e) throw e;
    }),
    signUp: (email, password, fullName) => run(async () => {
      const { data, error: e } = await supabase.auth.signUp({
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
      if (supabase) {
        const { error: e } = await supabase.auth.signOut();
        if (e) throw e;
      }
      // The cached clinic snapshot and the outbox hold patients, notes and
      // invoices. Signing out has to take them off the device, not just off the
      // screen — this is a shared reception machine more often than not.
      await clearAllCache({ force: discardPending });
    }),
    resetPassword: (email) => run(async () => {
      const { error: e } = await supabase.auth.resetPasswordForEmail(email, {
        redirectTo: `${window.location.origin}${window.location.pathname}#/reset-password`,
      });
      if (e) throw e;
    }),
    updatePassword: (password) => run(async () => {
      const { error: e } = await supabase.auth.updateUser({ password });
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
  }), [session, loading, error, run, mfa, refreshMfa]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}
