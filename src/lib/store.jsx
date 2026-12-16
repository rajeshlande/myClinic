import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getSupabase, supabaseConfigured } from './supabase.js';
import { useClient } from './use-client.js';
import { makeDemoWorkspace } from './demo-data.js';
import { recallInviteToken, rememberInviteError } from './invites.mjs';
import { claimInvite, describeAcceptError } from './invite-write.mjs';
import { nextId } from './logic.mjs';
import { createConfirmedWrites } from './confirmed-writes.mjs';
import { teamActor, assertDemoTeamOwner, validateStaffTransition } from './team-safety.mjs';
import { affectedFutureAppointments } from './settings-safety.mjs';
import { nextDemoInvoiceNumber } from './billing-safety.mjs';
import { DEFAULT_PLAN, planLabel, planLimits } from './plans.mjs';
import { currentPlan } from './current-plan.mjs';
import {
  ROLE_OWNER, ensureBranchState, normaliseBranchName, uniqueBranchCode,
  validateAssignments, visibleBranchIds,
} from './branch-config.mjs';
import {
  ALL_BRANCH_SCOPE, BRANCH_SCOPE_TABLES, branchScopeLabel, branchScopeOptions,
  canSwitchBranches, resolveBranchScope, rowsForBranchScope, visibleBranches,
} from './branch-scope.mjs';
import { rememberError } from './errors.mjs';
import { noteFault } from './global-errors.mjs';
// The context object and the hook: a file with no other imports, so reading the store cannot pull this
// module onto the marketing page's critical path. store-context.js carries the whole why.
import { StoreContext } from './store-context.js';
import { bootPlan } from './session-identity.mjs';
import { useWarmStart } from './use-warm-start.js';
import { clinicSlug } from './booking-slug.mjs';
import { TRIAL_DAYS, seatUsage } from './license.mjs';
import { changePlanLive, renewLive, startTrialLive } from './license-writes.mjs';
import {
  assertCanWrite, demoPlanChange, demoRenewal, demoTrial,
  resolveLicense, seatUsageCounts, writeGate, licenceDisagreement, reconcileWriteGate, canWriteFromRow,
} from './licensing-adapter.js';
import { medicineFromDirectoryRow } from './medicines.mjs';
import { MIN_QUERY_LENGTH } from './drug-search.mjs';
import {
  TABLES, mergeFields, readCache, readAnyCache, writeCache, purgeExpiredCache, readOutbox, writeOutbox, enqueue,
  unsealOfflineWork, hasSealedWork,
  newClientId, replayOutbox, readSyncMeta, writeSyncMeta,
  assertFinalWriteAvailable, containsGuardedWrites, CONFIRM_FIRST_TABLES, readConflicts, writeConflicts, mergeReplayedOutbox,
} from './offline.js';
import { FLUSH_INTERVAL_MS, SLOW_COOLDOWN_MS, flushGuard, syncStateAfterFlush, supabaseOutboxDb } from './offline-queue.js';
import { mergeRemoteRow, mirrorState, readDemoSnapshot } from './offline-cache.js';
import { HISTORY_WINDOW_DAYS, MAX_WINDOW_ROWS, cappedTables, historyFilter, mergeWindowRows, pruneForCache, windowCutoff } from './history-window.mjs';
import { readDocument, readPatientRecord, readRange } from './history-reads.mjs';

/**
 * Write the signed-in user's own profile row if it is missing.
 *
 * `profiles.id` is the auth user id and the row is otherwise the user's own, which
 * is exactly what the `profiles_self` policy allows them to insert. Returns null
 * (rather than throwing) when the database refuses: the app still works without
 * a profile row, it just cannot remember preferences.
 */
async function createOwnProfile(user) {
  if (!user?.id) return null;
  const supabase = await getSupabase();
  if (!supabase) return null;
  const seed = {
    id: user.id,
    full_name: String(user.user_metadata?.full_name ?? '').slice(0, 80),
  };
  const { data, error } = await supabase.from('profiles').upsert(seed, { onConflict: 'id' }).select().single();
  if (error) {
    rememberError(error, 'Create the account profile row');
    return null;
  }
  return data ?? null;
}

const emptyState = {
  clinic: null, profile: null, staff: [], patients: [], appointments: [], consultations: [],
  invoices: [], day_closes: [], reminders: [], invites: [], subscription: null,
  branches: [], staffBranches: [], activeBranchId: null, branchScope: null,
};

/** Tables whose rows are tagged with the active branch (schema 20 + day close in 21). */
const BRANCH_TABLES = new Set(BRANCH_SCOPE_TABLES);


export function StoreProvider({ children, session }) {
  const [mode, setMode] = useState(supabaseConfigured && session ? 'live' : 'demo');
  // The SDK as state (write gateway, outbox) and `db()` for everything else — use-client.js has the why.
  const { client, db } = useClient(session);
  const [state, setState] = useState(emptyState);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');
  const [savedAt, setSavedAt] = useState(null);
  const [needsOnboarding, setNeedsOnboarding] = useState(false);
  // Who this session is, derived once and derived *early*. The older-history readers take `role` in
  // their dependency arrays, and a dependency array is evaluated during render, so it has to exist
  // before them — declaring it beside the other memos at the end of the provider is a ReferenceError
  // ("Cannot access 'role' before initialization"), which is how 1.91.0 shipped a learnable lesson.
  const currentStaff = useMemo(() => teamActor(state.staff ?? [], session?.user?.id), [state.staff, session]);
  const role = currentStaff?.role ?? null;

  // ---- offline / sync surface -------------------------------------------------
  const [online, setOnline] = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine));
  const [pending, setPending] = useState([]);          // outbox, mirrored for the UI
  const [conflicts, setConflicts] = useState([]);      // needs a human
  const [syncState, setSyncState] = useState('idle');  // idle | syncing | offline | error
  const [lastSyncedAt, setLastSyncedAt] = useState(() => readSyncMeta().lastSyncedAt ?? null);
  const [usingCache, setUsingCache] = useState(false);
  const stateRef = useRef(state);
  stateRef.current = state;
  const licenseInputRef = useRef(null);
  const flushing = useRef(false);
  // When the last replay hit a request deadline. A ref, not state: it only decides
  // whether the next tick may try, and re-rendering for it would be noise.
  const slowUntil = useRef(0);
  const userId = session?.user?.id ?? null;

  /* ------------------------------------------------------------------ demo mode */
  // Clinical data left behind by a previous session is removed before anything
  // reads the cache: the TTL is a storage rule, not only a read rule.
  useEffect(() => { purgeExpiredCache(); }, []);

  const bootDemo = useCallback(() => {
    const cached = readDemoSnapshot();
    const next = cached ?? makeDemoWorkspace();
    // A cached demo snapshot from before schema 20 has no branch state. Server
    // backfill is authoritative in live mode; this only heals an offline demo.
    const healed = ensureBranchState(next, {
      makeId: () => `branch-${nextId()}`, now: () => new Date().toISOString(),
    });
    const demoMember = (next.staff ?? []).find((member) => member.role === ROLE_OWNER && member.active !== false)
      ?? (next.staff ?? []).find((member) => member.active !== false) ?? null;
    const demoVisible = visibleBranchIds(demoMember?.role, demoMember?.id, healed.staffBranches, healed.branches);
    Object.assign(next, {
      branches: healed.branches,
      staffBranches: healed.staffBranches,
      activeBranchId: healed.activeBranchId,
      branchScope: resolveBranchScope({
        role: demoMember?.role, scope: next.branchScope, activeBranchId: healed.activeBranchId,
        allowedBranchIds: demoVisible,
      }),
      profile: healed.profile,
    });
    if (!next.subscription) {
      const startedAt = new Date();
      next.subscription = {
        clinic_id: next.clinic?.id ?? 'demo-clinic',
        plan: next.clinic?.plan ?? DEFAULT_PLAN,
        status: 'trial',
        interval: 'monthly',
        trial_ends_at: new Date(startedAt.getTime() + TRIAL_DAYS * 86400000).toISOString(),
        current_period_end: null,
        billing_email: '',
        collection_ref: 'DEMO-TRIAL',
      };
    }
    mirrorState({ mode: 'demo', state: next });   // persist at once: offline demos survive a reload
    setState({ ...next });
    setMode('demo');
    setReady(true);
    return next;
  }, []);

  /* ------------------------------------------------------------------ live load */
  /**
   * Claim the invitation this device remembers, before onboarding is offered (schema 40).
   *
   * The token narrows the choice; `accept_invite()` decides. A refusal is remembered and shown, because the
   * alternative — falling through to "create your clinic" — is how one person ends up owning two clinics.
   */
  const claimPendingInvite = useCallback(async () => {
    const token = recallInviteToken();
    if (!token) return null;
    try {
      const supabase = await getSupabase();
      if (!supabase) return null;
      const joined = await claimInvite(supabase, token);
      if (joined) rememberInviteError('');
      return joined ?? null;
    } catch (e) {
      rememberInviteError(describeAcceptError(e));
      return null;
    }
  }, []);

  const loadLiveRef = useRef(null);

  const hasWorkspace = useRef(false);   // a clinic is on screen; DataGate splashes on `ready`, so a refresh keeps it

  const loadLive = useCallback(async ({ quiet = false, attempt = 0 } = {}) => {
    if (!session) return;
    // Phase 6 (1.91.1): the SDK arrives as a chunk. Signing in is the moment it is needed, so it is
    // awaited here and every call below is the same line it was.
    const supabase = await getSupabase();
    if (!supabase) throw new Error('This build has no database configured.');
    if (!quiet) { setError(''); if (!hasWorkspace.current) setReady(false); }
    try {
      const { data: found, error: pErr } = await supabase.from('profiles').select('*').eq('id', session.user.id).maybeSingle();
      if (pErr) throw pErr;
      // An account created before the sign-up trigger existed has no profile row.
      // Its own saves then arrive as "this record was deleted at the clinic" — for
      // a row that was never written. The row is ours and its id is known, so it is
      // created here, once per sign-in, instead of being reported as a deletion.
      const profile = found ?? await createOwnProfile(session.user);

      const { data: memberships, error: mErr } = await supabase.from('staff').select('*').eq('user_id', session.user.id);
      if (mErr) throw mErr;

      let mine = memberships?.[0];
      if (!mine && attempt === 0) {
        // No seat yet: the invitation this device remembers is claimed before onboarding is offered (schema 40).
        const claimed = await claimPendingInvite();
        if (claimed) {
          loadLiveRef.current?.({ quiet: true, attempt: 1 });
          return;
        }
      }
      if (!mine) {
        setState({ ...emptyState, profile: profile ?? null });
        setNeedsOnboarding(true);
        setUsingCache(false);
        setMode('live');
        return;
      }

      const { data: clinic, error: cErr } = await supabase.from('clinics').select('*').eq('id', mine.clinic_id).single();
      if (cErr) throw cErr;

      // Tables added by a later schema are read tolerantly: a database that has
      // not been migrated yet must not blank the clinic, it just has no rows.
      const optional = async (query) => {
        const result = await query;
        const missing = result.error && (result.error.code === '42P01'
          || /relation .* does not exist/i.test(result.error.message ?? ''));
        return missing ? { data: [], error: null, missing: true } : result;
      };

      // Money is read only by the roles the policy lets read it. `invoices_read` (schema.sql) is
      // owner + front desk; a doctor's request returns zero rows after the database has evaluated
      // the policy once per row — measured at 6,000 evaluations for nothing on a three-year clinic
      // (PERFORMANCE-AUDIT-2026-12-15.md §3.3). Skipping it is the same shape as the reminders read
      // below, and an empty result keeps the positional indices that `results[4]` and friends use.
      const readsMoney = mine.role === 'owner' || mine.role === 'frontdesk';
      // Phase 5 (1.91.0): a clinic's whole history used to arrive here — 18.92 MB of JSON on a
      // three-year clinic, measured in PERFORMANCE-AUDIT-2026-12-15.md. The browser now holds the
      // last HISTORY_WINDOW_DAYS: 2.89 MB on the same clinic. `historyFilter` keeps the two kinds of
      // row whose usefulness does not end with their date — money still owed, and an appointment
      // that never concluded — and every screen that needs older rows asks for them on demand.
      const cutoff = windowCutoff();
      const results = await Promise.all([
        supabase.from('staff').select('*').eq('clinic_id', clinic.id).order('created_at'),
        supabase.from('patients').select('*').eq('clinic_id', clinic.id).order('created_at', { ascending: false }),
        supabase.from('appointments').select('*').eq('clinic_id', clinic.id).or(historyFilter('appointments', cutoff)).order('scheduled_on').limit(MAX_WINDOW_ROWS.appointments),
        supabase.from('consultations').select('*').eq('clinic_id', clinic.id).or(historyFilter('consultations', cutoff)).order('visited_on', { ascending: false }).limit(MAX_WINDOW_ROWS.consultations),
        readsMoney
          ? supabase.from('invoices').select('*').eq('clinic_id', clinic.id).or(historyFilter('invoices', cutoff)).order('issued_on', { ascending: false }).limit(MAX_WINDOW_ROWS.invoices)
          : Promise.resolve({ data: [], error: null }),
        optional(supabase.from('day_closes').select('*').eq('clinic_id', clinic.id).or(historyFilter('day_closes', cutoff)).order('closed_on', { ascending: false }).limit(MAX_WINDOW_ROWS.day_closes)),
        optional((mine.role === 'doctor'
          ? supabase.from('reminders').select('*').eq('clinic_id', clinic.id).neq('kind', 'balance').neq('kind', 'invoice')
          : supabase.from('reminders').select('*').eq('clinic_id', clinic.id)).or(historyFilter('reminders', cutoff)).order('logged_on', { ascending: false }).limit(MAX_WINDOW_ROWS.reminders)),
        // Owners see every invitation; staff see none (the policy filters, it does
        // not error), so Team can show the pending list without a second query.
        optional(supabase.from('invites').select('*').eq('clinic_id', clinic.id).order('created_at', { ascending: false })),
        // Schema 20 tables are optional for the same reason: an unmigrated
        // database must not blank the clinic, it simply has one implicit branch.
        optional(supabase.from('branches').select('*').eq('clinic_id', clinic.id).order('created_at')),
        optional(supabase.from('staff_branches').select('*').eq('active', true)),
      ]);
      const failure = results.find((r) => r.error);
      if (failure) throw failure.error;

      // Licence: the server is authoritative. A failure here must not blank the
      // clinic, so it degrades to "read-only, unknown plan" for the banner only.
      const { data: licenseRow } = await supabase.rpc('license_state', { p_clinic: clinic.id });

      const staffRows = results[0].data ?? [];
      const branchRows = results[8].data ?? [];
      const assignmentRows = (results[9].data ?? [])
        .filter((a) => staffRows.some((member) => member.id === a.staff_id));
      const currentStaff = teamActor(staffRows, session.user.id);
      const visible = visibleBranchIds(currentStaff?.role, currentStaff?.id, assignmentRows, branchRows);
      const requested = profile?.active_branch_id;
      const activeBranchId = requested && visible.includes(requested) ? requested : (visible[0] ?? null);
      const branchScope = resolveBranchScope({
        role: currentStaff?.role,
        scope: profile?.branch_scope === 'all' ? ALL_BRANCH_SCOPE
          : profile?.branch_scope === 'branch' ? activeBranchId : null,
        activeBranchId,
        allowedBranchIds: visible,
      });

      const next = {
        clinic,
        profile: profile ?? { id: session.user.id, full_name: session.user.email, theme: 'system' },
        staff: staffRows,
        patients: results[1].data ?? [],
        appointments: results[2].data ?? [],
        consultations: results[3].data ?? [],
        invoices: results[4].data ?? [],
        day_closes: results[5].data ?? [],
        reminders: results[6].data ?? [],
        invites: results[7].data ?? [],
        branches: branchRows,
        staffBranches: assignmentRows,
        activeBranchId,
        branchScope,
        // schema 7 is what day close and the reminder log need; without it the
        // pages explain themselves instead of failing a write.
        schemaReady: !(results[5].missing || results[6].missing),
        subscription: licenseRow ?? null,
        // What this browser is holding, so a screen can say so instead of implying it has
        // the clinic's whole record. `since` is the oldest day inside the window.
        historyWindow: {
          days: HISTORY_WINDOW_DAYS,
          since: cutoff,
          // A table that came back exactly at its ceiling is short, and the screen is told so
          // rather than being left to believe it holds everything in the window.
          capped: cappedTables([['appointments', results[2]], ['consultations', results[3]], ['invoices', results[4]], ['day_closes', results[5]], ['reminders', results[6]]]),
        },
      };
      setState(next);
      hasWorkspace.current = true;
      writeCache(session.user.id, clinic.id, pruneForCache(next));      // scoped + TTL'd + windowed
      setNeedsOnboarding(false);
      setMode('live');
      setUsingCache(false);
      setLastSyncedAt(new Date().toISOString());
      writeSyncMeta({ lastSyncedAt: new Date().toISOString(), clinicId: clinic.id });
      setSyncState(navigator.onLine ? 'idle' : 'offline');
    } catch (e) {
      // Offline boot: fall back to this user's cached clinic rather than a blank screen.
      // Encrypted since SEC-05b, so the read is asynchronous; one that will not decrypt reads as no cache.
      const cached = mine ? await readCache(session.user.id, mine.clinic_id) : null;
      const anyCache = cached ?? await readAnyCache(session.user.id);

      if (anyCache?.state) {
        setState({ ...anyCache.state });
        hasWorkspace.current = true;
        setMode('live');
        setUsingCache(true);
        setSyncState('offline');
        setSavedAt(new Date(anyCache.savedAt));
      } else {
        setError(e.message ?? 'Could not load your clinic data.');
        setSyncState('error');
      }
    } finally {
      setReady(true);
    }
  }, [session, claimPendingInvite]);

  loadLiveRef.current = loadLive;

  const loadedPrincipal = useRef(null);   // the same person re-entering this effect is a refresh, not an arrival
  useEffect(() => {
    if (supabaseConfigured && session) {
      const { principal, quiet } = bootPlan(loadedPrincipal.current, session); loadedPrincipal.current = principal;
      if (!quiet) hasWorkspace.current = false;
      loadLive({ quiet });
    } else {
      loadedPrincipal.current = null;
      hasWorkspace.current = false;
      bootDemo();
    }
  }, [session, loadLive, bootDemo]);

  useWarmStart({
    enabled: supabaseConfigured && Boolean(session), userId, hasWorkspace, onFault: noteFault,
    show: (c) => { setState({ ...c.state }); setMode('live'); setUsingCache(true); setSavedAt(new Date(c.savedAt)); hasWorkspace.current = true; setReady(true); },
  });

  // The demo workspace lives in localStorage and the public booking page writes to
  // the same key — sometimes from this very document, when a reviewer opens
  // /#/book and comes back. Re-read on that signal so the appointment the patient
  // just booked is on the calendar without a reload.
  useEffect(() => {
    if (mode !== 'demo' || typeof window === 'undefined') return undefined;
    const reread = () => bootDemo();
    window.addEventListener('myclinic:demowrite', reread);
    return () => window.removeEventListener('myclinic:demowrite', reread);
  }, [mode, bootDemo]);

  // Pending work is mirrored into React state so the UI can show it. A device that was left
  // locked has its queue sealed (SEC-05b), so it is unsealed first — and if it cannot be
  // unsealed the read reports an unreadable queue rather than an empty one, because the change
  // is still there and only the key is missing.
  useEffect(() => {
    try {
      if (userId && hasSealedWork(userId)) {
        unsealOfflineWork(userId)
          .then(() => { setPending(readOutbox(userId)); setConflicts(readConflicts(userId)); })
          .catch((e) => noteFault(e, 'Unsealing the queue from a locked session'));
        return;
      }
      setPending(readOutbox(userId));
      setConflicts(readConflicts(userId));
    } catch (e) { setError(e.message); setSyncState('error'); }
  }, [userId, mode]);

  /* --------------------------------------------------------------- connectivity */
  useEffect(() => {
    const goOnline = () => { setOnline(true); setSyncState('idle'); };
    const goOffline = () => { setOnline(false); setSyncState('offline'); };
    window.addEventListener('online', goOnline);
    window.addEventListener('offline', goOffline);
    return () => { window.removeEventListener('online', goOnline); window.removeEventListener('offline', goOffline); };
  }, []);

  /* -------------------------------------------------------------- local mutation */
  const persistLocal = useCallback((updater) => {
    setState((prev) => {
      const next = typeof updater === 'function' ? updater(prev) : { ...prev, ...updater };
      mirrorState({ mode, userId, state: next });
      return next;
    });
    setSavedAt(new Date());
  }, [mode, userId]);

  /* ------------------------------------------------------------------- flushing */
  const applyRemote = useCallback((table, row) => {
    setState((prev) => {
      const next = { ...prev, [table]: mergeRemoteRow(prev[table], row) };
      if (userId && next.clinic?.id) writeCache(userId, next.clinic.id, pruneForCache(next));
      return next;
    });
  }, [userId]);

  // Built once — and only when there is a client to build it around. A demo
  // workspace runs with no Supabase project at all, and in a live one the client now arrives as a
  // chunk, so the adapter is built when it lands rather than on the first render.
  const outboxDb = useMemo(() => (client ? supabaseOutboxDb(client) : null), [client]);

  const flush = useCallback(async () => {
    const online = typeof navigator === 'undefined' ? true : navigator.onLine;
    // The outbox is read once, and only when a flush could actually happen.
    let ops;
    try { ops = mode === 'live' && userId && online ? readOutbox(userId) : []; }
    catch (e) { setError(e.message); setSyncState('error'); return; }
    if (containsGuardedWrites(ops)) {
      setSyncState('error');
      setError('This device has older clinical, billing, staff or clinic-settings changes that cannot be safely replayed. Do not clear browser data; arrange manual reconciliation before signing out.');
      return;
    }
    // Four guards, one answer, and the pill's value travels with it.
    const guard = flushGuard({
      mode, userId, online, flushing: flushing.current, queued: ops.length, cooldownUntil: slowUntil.current,
    });
    if (guard.skip) { if (guard.state) setSyncState(guard.state); return; }
    if (!outboxDb) return;                       // demo build: no client, nothing to flush with

    flushing.current = true;
    setSyncState('syncing');

    // The replay/merge machinery is a pure module so it is unit-tested; here we
    // only supply the database adapter, which now lives beside this decision in
    // offline-queue.js and takes the client rather than importing it.
    const db = outboxDb;

    try {
      const { remaining, conflicts: found, applied, stopped } = await replayOutbox({ ops, db });
      for (const { row, op } of applied) if (row && op.type !== 'delete') applyRemote(op.table, row);
      // Persist conflicts before removing their operations; if storage fails, keep
      // the original queue for recovery rather than losing the rejected changes.
      const existing = readConflicts(userId);
      const nextConflicts = [...existing, ...found.filter((f) => !existing.some((x) => x.id === f.id))];
      if (found.length) { writeConflicts(userId, nextConflicts); setConflicts(nextConflicts); }
      const merged = mergeReplayedOutbox(ops, readOutbox(userId), remaining);
      writeOutbox(userId, merged);
      setPending(merged);

      const nextState = syncStateAfterFlush({ stopped });
      setSyncState(nextState);
      // A deadline was reached: stop knocking for a while instead of re-entering the
      // loop immediately. A clean run clears the cooldown, so recovery is instant.
      slowUntil.current = nextState === 'slow' ? Date.now() + SLOW_COOLDOWN_MS : 0;
      if (!stopped) {
        setLastSyncedAt(new Date().toISOString());
        writeSyncMeta({ lastSyncedAt: new Date().toISOString() });
        // A live reload after a flush used to fail into nothing: the badge went back to
        // "idle" and the screen kept showing what it had before.
        if (applied.length) loadLive({ quiet: true }).catch((e) => noteFault(e, 'Refreshing clinic data'));
      }
    } catch (e) {
      setError(e.message ?? 'Sync failed. Changes may remain on this device.');
      setSyncState('error');
      // The badge said "Sync needs attention" and the reason lived only inside the
      // sync panel, which is a screen most people never open. Say it once, out loud.
      noteFault(e, 'Syncing to your clinic');
    } finally {
      flushing.current = false;
    }
  }, [mode, userId, applyRemote, loadLive, outboxDb]);

  // Retry whenever we come back online, on a timer, and after each local write.
  useEffect(() => {
    if (mode !== 'live') return;
    if (online) flush();
    const t = setInterval(() => { if (navigator.onLine) flush(); }, FLUSH_INTERVAL_MS);
    return () => clearInterval(t);
  }, [online, mode, flush]);

  // A preview for the fictional demo only. This is not a server allocator or a cross-tab lock.
  const demoInvoiceNumber = useCallback((date) => nextDemoInvoiceNumber(stateRef.current.invoices, date), []);

  /* --------------------------------------------------------------------- writes */
  const create = useCallback(async (table, row) => {
    if (!TABLES.includes(table)) throw new Error(`Unknown table ${table}`);
    assertFinalWriteAvailable(mode, table);
    if (mode === 'demo' && table === 'staff') {
      assertDemoTeamOwner(stateRef.current.staff, session?.user?.id);
      const message = validateStaffTransition(null, row);
      if (message) throw new Error(message);
    }
    if (table !== 'profile') assertWritable();
    const clinicId = stateRef.current.clinic?.id;
    const clientId = row.client_id ?? newClientId();
    const stamp = { created_at: new Date().toISOString(), updated_at: new Date().toISOString() };
    // `profiles` is keyed by the auth user and carries neither client_id nor
    // clinic_id, so it is written on its own shape — sending the clinic columns
    // there is a 400, not a shrug.
    const branchId = BRANCH_TABLES.has(table) ? stateRef.current.activeBranchId : null;
    const record = table === 'profile'
      ? { id: row.id ?? clientId, ...stamp, ...row }
      : {
        id: row.id ?? clientId, client_id: clientId, ...stamp, ...row,
        ...(branchId ? { branch_id: branchId } : {}), clinic_id: clinicId,
      };

    // Save the queue first; never show an optimistic change that was not persisted.
    if (mode !== 'demo') {
      enqueue(userId, {
        op_id: newClientId(), type: 'create', table, row: record, client_id: clientId,
        queued_at: new Date().toISOString(),
      });
      setPending(readOutbox(userId));
    }
    persistLocal((prev) => {
      const next = { ...prev, [table]: [record, ...(prev[table] ?? [])] };
      return mode === 'demo' && table === 'staff'
        ? ensureBranchState(next, { makeId: () => `branch-${nextId()}`, now: () => new Date().toISOString() })
        : next;
    });
    if (mode === 'demo') return record;

    if (navigator.onLine) flush();
    return record;
  }, [mode, persistLocal, userId, flush, session]);

  const update = useCallback(async (table, id, patch) => {
    const target = table === 'clinic' ? 'clinics' : table === 'profile' ? 'profiles' : table;
    assertFinalWriteAvailable(mode, target);
    // The clinic row stays editable so a lapsed clinic can still fix its details.
    if (!['profile', 'clinic'].includes(table)) assertWritable();
    const baseRow = table === 'clinic' ? stateRef.current.clinic
      : table === 'profile' ? stateRef.current.profile
        : (stateRef.current[table] ?? []).find((r) => r.id === id);
    if (mode === 'demo' && table === 'clinic') {
      assertDemoTeamOwner(stateRef.current.staff, session?.user?.id);
      const affected = affectedFutureAppointments({ clinic: baseRow, patch, staff: stateRef.current.staff, appointments: stateRef.current.appointments });
      if (affected.length) throw new Error(`${affected.length} future appointment(s) would fall outside the new clinic hours or closures. Review and reschedule them first; no settings were saved.`);
    }

    if (mode === 'demo' && table === 'staff') {
      assertDemoTeamOwner(stateRef.current.staff, session?.user?.id);
      if (!baseRow) throw new Error('Staff member not found.');
      const message = validateStaffTransition(baseRow, { ...baseRow, ...patch });
      if (message) throw new Error(message);
    }
    if (mode !== 'demo') {
      enqueue(userId, {
        op_id: newClientId(), type: 'update', table: target, id,
        patch, base: baseRow ?? null,
        queued_at: new Date().toISOString(),
      }, { coalesce: false });
      setPending(readOutbox(userId));
    }
    persistLocal((prev) => {
      if (table === 'clinic') return { ...prev, clinic: { ...prev.clinic, ...patch } };
      if (table === 'profile') return { ...prev, profile: { ...prev.profile, ...patch } };
      return { ...prev, [table]: (prev[table] ?? []).map((r) => (r.id === id ? { ...r, ...patch } : r)) };
    });
    if (mode === 'demo') return;
    if (navigator.onLine) flush();
  }, [mode, persistLocal, userId, flush, session]);

  const remove = useCallback(async (table, id) => {
    assertWritable();
    assertFinalWriteAvailable(mode, table);
    if (mode === 'demo' && table === 'staff') {
      assertDemoTeamOwner(stateRef.current.staff, session?.user?.id);
      if ((stateRef.current.staff ?? []).find((row) => row.id === id)?.role === ROLE_OWNER) throw new Error('The clinic owner cannot be removed.');
    }
    if (mode !== 'demo') {
      enqueue(userId, { op_id: newClientId(), type: 'delete', table, id, queued_at: new Date().toISOString() });
      setPending(readOutbox(userId));
    }
    persistLocal((prev) => ({ ...prev, [table]: (prev[table] ?? []).filter((r) => r.id !== id) }));
    if (mode === 'demo') return;
    if (navigator.onLine) flush();
  }, [mode, persistLocal, userId, flush, session]);

  /**
   * Save through to the database, and answer with what the server said.
   *
   * `update()` is deliberately optimistic and queued: a clinic that loses Wi-Fi
   * mid-morning must not lose the billing it is doing. But a settings screen is
   * the other kind of write — the person is standing still, watching a Save
   * button, and needs to know *now* whether it landed. Waiting on the outbox's
   * background flush meant the screen said "saved" before the server had even
   * answered, so a refused write looked like a success until the sync badge
   * turned red minutes later.
   *
   * This writes straight to PostgREST when the device is online, keeps the
   * three-way merge and a version check; missing columns fail without dropping data.
   * Offline live saves fail rather than queue; demo saves remain local.
   */
  /**
   * What the *database* says about writing (1.47.4).
   *
   * `license_state()` is the same function `clinic_can_write()` uses to refuse a write, so its
   * `can_write` is the answer the server will give — not a second opinion. The banner used to show
   * a fetched verdict alone, which is how a clinic could be told "renews soon" while every write was
   * being refused. `null` means it has not been read; that is never treated as a refusal.
   */
  const [serverCanWrite, setServerCanWrite] = useState(null);
  const clinicIdForLicense = state.clinic?.id ?? null;
  /**
   * Read the row the write path will read — and read it *again* after a licence write.
   *
   * Renewing a lapsed clinic is the one action whose whole point is that the server's
   * answer changes: before it, every write is refused; after it, none are. Leaving this
   * to the next page load would leave the clinic read-only until a reload, which reads
   * as "the renewal did not work".
   */
  const refreshServerGate = useCallback(async () => {
    const supabase = mode === 'live' ? await db() : null;
    if (mode !== 'live' || !supabase) { setServerCanWrite(null); return null; }
    const clinicId = stateRef.current.clinic?.id;
    if (!clinicId) { setServerCanWrite(null); return null; }
    try {
      // A plain read of the row staff may already see. Deliberately **not** `license_state()`:
      // that function inserts a trial row when one is missing, so asking it a question changes
      // the answer (and once minted a licence for a clinic that had none — 1.47.6).
      const { data, error } = await supabase.from('clinic_subscriptions')
        .select('status, current_period_end, trial_ends_at')
        .eq('clinic_id', clinicId)
        .maybeSingle();
      if (error) return null;
      const answer = canWriteFromRow(data ?? null);
      setServerCanWrite(answer);
      return answer;
    } catch {
      // Offline or an older database: leave it unread, which never blocks a write.
      return null;
    }
  }, [mode, db]);

  useEffect(() => {
    if (mode !== 'live' || !client || !clinicIdForLicense) { setServerCanWrite(null); return; }
    // `refreshServerGate` never rejects: it answers null when it cannot read.
    refreshServerGate();
  }, [mode, client, clinicIdForLicense, refreshServerGate]);

  /**
   * The server-confirmed writes (patients, tokens, bookings) live in `confirmed-writes.mjs`.
   *
   * They were extracted here in 1.49.0 because this provider has a line budget: the ratchet in
   * `tests/licensing-adapter.test.mjs` exists so a provider does not quietly become the whole app. The
   * licence verdict is passed as a *getter* — the early refusal must read the value at call time, not
   * the one captured when the provider last rendered.
   */
  const serverCanWriteRef = useRef(serverCanWrite);
  serverCanWriteRef.current = serverCanWrite;
  const { savePatient, issueToken, bookAppointment, saveConsultation, setFollowUpDone, setAppointmentStatus, recordPayment, reversePayment, raiseVisitInvoice, closeDay, voidInvoice, saveInvoice, issueInvoice, saveClinicSettings, saveStaff, inviteStaff, revokeInvite, sendInviteEmail } = useMemo(() => createConfirmedWrites({
    mode,
    supabase: client,
    getState: () => stateRef.current,
    persistLocal,
    create,
    update,
    getServerCanWrite: () => serverCanWriteRef.current,
    newClientId,
  }), [mode, client, persistLocal, create, update, newClientId]);

  const updateNow = useCallback(async (table, id, patch) => {
    const target = table === 'clinic' ? 'clinics' : table === 'profile' ? 'profiles' : table;
    // `updateNow` is the confirm-first path (see CONFIRM_FIRST_TABLES): read, compare, write with the
    // version it read, keep what the server returns. The generic stop is for the queue-backed write
    // path below, which this is not. Every other caller still hits assertFinalWriteAvailable.
    if (!(mode === 'live' && CONFIRM_FIRST_TABLES.includes(target))) assertFinalWriteAvailable(mode, target);
    const baseRow = table === 'clinic' ? stateRef.current.clinic
      : table === 'profile' ? stateRef.current.profile
        : (stateRef.current[table] ?? []).find((r) => r.id === id);

    if (mode !== 'live') {
      await update(table, id, patch);
      return { demo: true };
    }
    const supabase = await db();
    if (!navigator.onLine || !supabase) throw new Error('Settings require an online, server-confirmed save. Nothing was saved or queued.');

    const { data: current, error: readError } = await supabase.from(target).select('*').eq('id', id).maybeSingle();
    if (readError) throw readError;

    if (!current && table === 'profile') {
      // First write for this account's profile: create the row with the edit in it.
      const { data: created, error: createError } = await supabase.from('profiles')
        .insert({ id, ...patch }).select().single();
      if (createError) throw createError;
      persistLocal((prev) => ({ ...prev, profile: { ...(prev.profile ?? {}), ...created } }));
      return { row: created, queued: false, created: true };
    }
    if (!current) throw new Error(`That record is no longer in the database — it may have been deleted on another device.`);

    const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
    const conflict = Object.keys(patch).some((key) => !same(patch[key], baseRow?.[key]) && !same(current[key], baseRow?.[key]) && !same(patch[key], current[key]));
    if (conflict) throw new Error('Settings changed on another device. Reload and review before saving.');
    const merged = mergeFields({ table: target, base: baseRow ?? null, local: patch, remote: current });
    if (merged.conflicts.length) throw new Error('Settings conflict with another device. Reload and review.');
    if (!Object.keys(merged.patch).length) {
      if (table === 'profile') persistLocal((prev) => ({ ...prev, profile: { ...(prev.profile ?? {}), ...current } }));
      return { row: current, unchanged: true };
    }
    if (!current.updated_at) throw new Error('Cannot safely confirm this settings version. No change was saved.');
    const payload = { ...merged.patch, updated_at: new Date().toISOString() };
    const result = await supabase.from(target).update(payload).eq('id', id).eq('updated_at', current.updated_at).select().maybeSingle();
    if (result.error) throw result.error;
    if (!result.data) throw new Error('Settings changed on another device. Reload and review before saving.');

    const row = result.data;
    persistLocal((prev) => {
      if (table === 'clinic') return { ...prev, clinic: { ...prev.clinic, ...row } };
      if (table === 'profile') return { ...prev, profile: { ...(prev.profile ?? {}), ...row } };
      return { ...prev, [table]: (prev[table] ?? []).map((r) => (r.id === id ? { ...r, ...row } : r)) };
    });
    return { row, queued: false };
  }, [mode, update, persistLocal]);

  /**
   * Claim the public booking address (`slug`).
   *
   * Live it goes through `save_clinic_settings()` (schema 38), which calls `set_clinic_slug()` inside the same
   * transaction — the address another clinic already answers on is stepped around, not taken, and the owner
   * is the only seat that may claim it. Demo keeps the local write.
   */
  const saveBookingSlug = useCallback(async (desired) => {
    const clinic = stateRef.current.clinic;
    if (!clinic?.id) throw new Error('Open a clinic before setting a booking link.');
    if (mode === 'live') {
      const { clinic: saved } = await saveClinicSettings({
        section: 'booking', patch: { slug: desired || '' }, expectedUpdatedAt: clinic.updated_at,
      });
      return saved.slug;
    }
    assertFinalWriteAvailable(mode, 'clinics');
    assertDemoTeamOwner(stateRef.current.staff, session?.user?.id);
    const wanted = clinicSlug(desired || clinic.slug || clinic.name || '');
    if (!wanted) throw new Error('Give the clinic a name, or type a link name.');
    await update('clinic', clinic.id, { slug: wanted });
    return wanted;
  }, [mode, update, session, saveClinicSettings]);

  const createClinic = useCallback(async ({ clinic, owner }) => {
    if (mode === 'demo') {
      const clinicId = nextId('clinic');
      persistLocal((prev) => ensureBranchState({
        ...prev,
        clinic: { ...prev.clinic, ...clinic, id: clinicId },
        staff: [{ ...owner, id: nextId('staff'), clinic_id: clinicId, role: 'owner', user_id: 'demo-user' }, ...(prev.staff ?? [])],
        branches: [], staffBranches: [], activeBranchId: null,
      }, { makeId: () => `branch-${nextId()}`, now: () => new Date().toISOString() }));
      setNeedsOnboarding(false);
      return clinicId;
    }
    const { data, error: e } = await supabase.rpc('create_clinic', { p_clinic: clinic, p_owner: owner });
    if (e) throw e;
    await loadLive();
    return data;
  }, [mode, persistLocal, loadLive]);


  /* ------------------------------------------------------------- branches */
  /** Create a child branch. The database enforces the plan cap; demo mode does
   *  the same check locally so the UI cannot promise a branch it cannot keep. */
  const createBranch = useCallback(async ({ name } = {}) => {
    const clean = normaliseBranchName(name);
    if (!clean) throw new Error('Give the branch a name.');
    const current = stateRef.current;
    if (mode !== 'live') assertDemoTeamOwner(current.staff, session?.user?.id);

    // Live: `create_branch()` owns the plan cap, the code and the owner's assignment to it (schema 20), so
    // the screen does not get to promise a branch the database will not keep.
    if (mode === 'live') {
      if (!navigator.onLine || !supabase) throw new Error('Branches are created by the server. Nothing was created while you are offline.');
      const { data, error } = await supabase.rpc('create_branch', { p_clinic: current.clinic?.id, p_name: clean });
      if (error) {
        const flat = String(error.message ?? '').replace(/\s+/g, ' ');
        if (/allows \d+ branch/i.test(flat)) throw new Error(`${flat.replace(/\s*-\s*/g, ' — ')}. Upgrade the plan to add another.`);
        if (/only a clinic owner/i.test(flat)) throw new Error('Only the clinic owner can create a branch.');
        throw new Error(`${flat || 'The server refused that branch'}. Nothing was created.`);
      }
      persistLocal((prev) => ({ ...prev, branches: [...(prev.branches ?? []).filter((b) => b.id !== data?.id), data] }));
      await loadLive?.();
      return data;
    }
    const plan = currentPlan({ license: resolveLicense({ ...licenseInputRef.current, now: new Date() }), clinic: current.clinic });
    const cap = planLimits(plan).branches;
    const activeCount = (current.branches ?? []).filter((b) => b.active !== false).length;
    if (cap !== null && activeCount >= cap) {
      throw new Error(`The ${planLabel(plan)} plan allows ${cap} branch${cap === 1 ? '' : 'es'}. Upgrade to add another.`);
    }
    const code = uniqueBranchCode(clean, (current.branches ?? []).map((b) => b.code));
    const stamp = new Date().toISOString();
    const row = {
      id: `branch-${nextId()}`, clinic_id: current.clinic?.id, name: clean, code,
      active: true, created_at: stamp, updated_at: stamp,
    };
    persistLocal((prev) => {
      const owners = (prev.staff ?? []).filter((member) => member.role === ROLE_OWNER && member.active !== false);
      return {
        ...prev,
        branches: [...(prev.branches ?? []), row],
        staffBranches: [
          ...(prev.staffBranches ?? []),
          ...owners.map((owner) => ({
            staff_id: owner.id, branch_id: row.id, active: true,
            created_at: stamp, updated_at: stamp,
          })),
        ],
      };
    });
    return row;
  }, [mode, persistLocal, session, loadLive]);

  /** Replace one staff row's assignments in the demo only. */
  const assignStaffBranches = useCallback(async (staffId, branchIds) => {
    const current = stateRef.current;
    if (mode !== 'live') assertDemoTeamOwner(current.staff, session?.user?.id);
    if (mode === 'live') {
      if (!navigator.onLine || !supabase) throw new Error('Branch assignments are saved by the server. Nothing was changed while you are offline.');
      const { data, error } = await supabase.rpc('set_staff_branches', { p_staff: staffId, p_branch_ids: branchIds });
      if (error) {
        const flat = String(error.message ?? '').replace(/\s+/g, ' ');
        if (/more than one branch/i.test(flat)) throw new Error('Only an owner works across more than one branch. Assign one.');
        if (/at least one branch/i.test(flat)) throw new Error('Every seat works somewhere: choose at least one branch.');
        if (/only a clinic owner/i.test(flat)) throw new Error('Only the clinic owner can assign branches.');
        throw new Error(`${flat || 'The server refused that assignment'}. Nothing was changed.`);
      }
      const saved = Array.isArray(data?.branch_ids) ? data.branch_ids : branchIds;
      const stamp = new Date().toISOString();
      persistLocal((prev) => ({
        ...prev,
        staffBranches: [
          ...(prev.staffBranches ?? []).filter((a) => a.staff_id !== staffId),
          ...saved.map((branch_id) => ({ staff_id: staffId, branch_id, active: true, created_at: stamp, updated_at: stamp })),
        ],
      }));
      return saved;
    }
    if ((current.staff ?? []).find((row) => row.id === staffId)?.role === ROLE_OWNER) throw new Error('Owners always have access to all active branches.');
    const member = (current.staff ?? []).find((row) => row.id === staffId);
    const validIds = (current.branches ?? []).filter((b) => b.active).map((b) => b.id);
    const check = validateAssignments({ role: member?.role, branchIds, validBranchIds: validIds });
    if (!check.ok) throw new Error(check.message);
    const stamp = new Date().toISOString();
    persistLocal((prev) => {
      const rows = prev.staffBranches ?? [];
      const retired = rows
        .filter((a) => a.staff_id === staffId && !check.ids.includes(a.branch_id))
        .map((a) => ({ ...a, active: false, updated_at: stamp }));
      return {
        ...prev,
        staffBranches: [
          ...rows.filter((a) => a.staff_id !== staffId),
          ...retired,
          ...check.ids.map((branch_id) => ({
            staff_id: staffId, branch_id, active: true,
            created_at: stamp, updated_at: stamp,
          })),
        ],
      };
    });
  }, [mode, persistLocal, session]);

  /** Which branch new visits and invoices are tagged with. */
  const setActiveBranch = useCallback(async (branchId) => {
    if (!branchId) return;
    const current = stateRef.current;
    const member = teamActor(current.staff ?? [], session?.user?.id);
    const visible = visibleBranchIds(member?.role, member?.id, current.staffBranches, current.branches);
    if (!visible.includes(branchId)) throw new Error('You are not assigned to that branch.');
    if (mode !== 'demo') {
      const { error } = await supabase.rpc('set_active_branch', { p_branch: branchId });
      if (error) throw error;
    }
    persistLocal((prev) => ({
      ...prev,
      activeBranchId: branchId,
      branchScope: branchId,
      profile: { ...(prev.profile ?? {}), active_branch_id: branchId, branch_scope: 'branch' },
    }));
  }, [mode, persistLocal, session]);

  /** Switch the owner's view without changing the real branch new rows use. */
  const setBranchScope = useCallback(async (scope) => {
    const current = stateRef.current;
    const member = teamActor(current.staff ?? [], session?.user?.id);
    const allowed = visibleBranchIds(member?.role, member?.id, current.staffBranches, current.branches);
    const resolved = resolveBranchScope({
      role: member?.role, scope, activeBranchId: current.activeBranchId, allowedBranchIds: allowed,
    });
    if (!resolved) throw new Error('No branch is available for this account.');
    if (resolved === ALL_BRANCH_SCOPE) {
      if (!canSwitchBranches(member?.role, allowed)) throw new Error('Only an owner can view all branches.');
      if (mode !== 'demo') {
        const { error } = await supabase.rpc('set_branch_scope', { p_scope: ALL_BRANCH_SCOPE });
        if (error) throw error;
      }
      persistLocal((prev) => ({
        ...prev,
        branchScope: ALL_BRANCH_SCOPE,
        profile: { ...(prev.profile ?? {}), branch_scope: ALL_BRANCH_SCOPE },
      }));
      return resolved;
    }
    await setActiveBranch(resolved);
    return resolved;
  }, [mode, persistLocal, setActiveBranch, session]);

  const resetDemo = useCallback(() => {
    const fresh = makeDemoWorkspace();
    setState(fresh);
    mirrorState({ mode: 'demo', state: fresh });
    setMode('demo');
    setReady(true);
  }, []);

  /* ------------------------------------------------------------- conflict tools */
  const resolveConflict = useCallback(async (conflict, winner /* 'local' | 'remote' | {field: 'local'|'remote'} */) => {
    if (!conflict) return;
    try {
      if (mode === 'live' && winner !== 'remote') assertFinalWriteAvailable(mode, conflict.table);
      if (conflict.kind === 'field') {
        const patch = {};
        for (const f of conflict.fields) {
          const choice = typeof winner === 'object' ? winner[f.field] : winner;
          if (choice === 'local') patch[f.field] = f.local;
        }
        if (Object.keys(patch).length) {
          if (mode === 'demo') await update(conflict.table, conflict.remote.id, patch);
          else {
            const { data, error: e } = await supabase.from(conflict.table).update(patch).eq('id', conflict.remote.id).select().single();
            if (e) throw e;
            applyRemote(conflict.table, data);
          }
        }
      } else if (conflict.kind === 'deleted-remotely' && winner === 'recreate') {
        // "Recreate" writes the local values back as a new row. It is only offered
        // for rows the client owns the key of — `profiles`, whose primary key is the
        // signed-in user's id — because for anything else there is no whole record
        // to rebuild from an edit.
        const row = { ...(conflict.local ?? {}), id: conflict.recordId ?? session?.user?.id };
        if (!row.id) throw new Error('This device does not know the record’s id — discard the change instead.');
        if (mode === 'demo') {
          await create('profile', row);
        } else {
          const supabase = await db();
          if (!supabase) throw new Error('This build has no database configured.');
          const { data, error: e } = await supabase.from(conflict.table).upsert(row, { onConflict: 'id' }).select().single();
          if (e) throw e;
          persistLocal((prev) => (conflict.table === 'profiles'
            ? { ...prev, profile: { ...(prev.profile ?? {}), ...data } }
            : { ...prev, [conflict.table]: [data, ...(prev[conflict.table] ?? []).filter((r) => r.id !== data.id)] }));
        }
      } else if (conflict.kind === 'rejected' && winner === 'local') {
        // Re-queue the rejected change so the operator can retry after fixing access.
        enqueue(userId, {
          op_id: newClientId(), type: 'update', table: conflict.table, id: conflict.opId,
          patch: conflict.local, base: null, queued_at: new Date().toISOString(),
        });
        setPending(readOutbox(userId));
      }
      const next = readConflicts(userId).filter((x) => x.id !== conflict.id);
      writeConflicts(userId, next);
      setConflicts(next);
      setSavedAt(new Date());
    } catch (e) {
      setError(e.message ?? 'Could not apply the resolution.');
      throw e;
    }
  }, [mode, update, create, applyRemote, persistLocal, userId, session]);

  const dismissConflict = useCallback((id) => {
    const next = readConflicts(userId).filter((x) => x.id !== id);
    writeConflicts(userId, next);
    setConflicts(next);
  }, [userId]);

  const refresh = useCallback(() => loadLive({ quiet: true }), [loadLive]);

  /* ------------------------------------------------------------------ licensing */
  // Defence in depth: every write path funnels through create/update/remove, so a lapsed subscription is blocked
  // here as well as in Postgres. Pages already wrap these calls in try/catch and surface the message in a toast.
  // The licence is this clinic's own row — schema 41 removed the browser's second opinion.
  const [licenseClock, setLicenseClock] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setLicenseClock(Date.now()), 30000);
    return () => clearInterval(timer);
  }, []);
  const licenseInput = { subscription: state.subscription };
  licenseInputRef.current = licenseInput;
  const license = useMemo(() => resolveLicense({ ...licenseInput, now: new Date(licenseClock) }),
    [state.subscription, licenseClock]);

  const licenseUsage = useMemo(() => seatUsageCounts(state.staff, state.branches), [state.staff, state.branches]);

  const licenseSeats = useMemo(() => seatUsage(license, licenseUsage), [license, licenseUsage]);
  // `writable` is what a screen shows; `readOnly` is what the write path enforces.
  // A demo workspace shows itself writable and still refuses a write on a lapsed
  // sandbox trial — the one divergence, and it is deliberate (licensing-adapter.js).
  const clientGate = useMemo(() => writeGate({ mode, license }), [mode, license]);


  const gate = useMemo(() => reconcileWriteGate({ gate: clientGate, serverCanWrite }), [clientGate, serverCanWrite]);
  const writable = gate.writable;
  const licenceNotice = useMemo(() => licenceDisagreement({
    licenseStatus: license?.status, serverCanWrite, daysLeft: license?.daysLeft ?? null,
  }), [license?.status, license?.daysLeft, serverCanWrite]);
  const assertWritable = useCallback(() => {
    const currentLicense = resolveLicense({ ...licenseInputRef.current, now: new Date() });
    assertCanWrite({ readOnly: writeGate({ mode: 'live', license: currentLicense }).readOnly });
  }, []);

  /** Mirror the server's answer into local state (both modes). */
  const applyLicense = useCallback((row) => {
    if (!row) return null;
    setState((prev) => {
      const next = { ...prev, subscription: row };
      const clinicId = prev.clinic?.id;
      if (mode === 'demo') mirrorState({ mode, state: next });
      else if (userId && clinicId) writeCache(userId, clinicId, pruneForCache(next));
      return next;
    });
    return row;
  }, [mode, userId]);


  /**
   * Change the plan. Live, this is `change_plan()`: it moves the plan and the interval,
   * refuses a plan the clinic's seats do not fit, refuses entirely once a licence
   * authority is bound, and touches no date — the term is what a renewal buys.
   */
  const changePlan = useCallback(async ({ plan, interval = 'monthly', billing = {} }) => {
    if (mode === 'demo') {
      assertDemoTeamOwner(stateRef.current.staff, session?.user?.id);
      return applyLicense(demoPlanChange({ current: stateRef.current.subscription, plan, interval, billing, usage: seatUsageCounts(stateRef.current.staff, stateRef.current.branches) }));
    }
    const row = await changePlanLive(await db(), stateRef.current.clinic?.id, { plan, interval, billing });
    await refreshServerGate();
    return applyLicense(row);
  }, [mode, applyLicense, session, refreshServerGate]);

  /**
   * Record a payment and extend the term. Live, `renew_subscription()` requires a
   * reference of four characters or more, caps a self-renewal at twelve months, starts
   * from the later of today and the current end, and logs what was claimed in
   * `license_events`. It verifies nothing — the reference is the clinic's own claim,
   * and the screen says so rather than implying a payment was checked.
   */
  const renewSubscription = useCallback(async ({ reference = '', months = null } = {}) => {
    if (mode === 'demo') {
      assertDemoTeamOwner(stateRef.current.staff, session?.user?.id);
      return applyLicense(demoRenewal({ current: stateRef.current.subscription, months, reference }));
    }
    const row = await renewLive(await db(), stateRef.current.clinic?.id, { reference, months });
    // The point of a renewal is that the next write is allowed; ask the server again
    // instead of assuming, and let the banner read the same row the write path does.
    await refreshServerGate();
    return applyLicense(row);
  }, [mode, applyLicense, session, refreshServerGate]);

  /**
   * Ask the server to have the platform re-check this clinic.
   *
   * One RPC and no fetch: `request_license_refresh()` queues a row that the scheduled `license-sync` function
   * picks up, and the answer arrives the way every other licence fact does — written into `clinic_subscriptions` by
   * the server and read back by `license_state()`. Nothing here learns what the platform said, because nothing here
   * may: that is the promise of §41, and it is why the button can be offered to an owner without the browser
   * holding a secret.
   */
  const requestLicenseRefresh = useCallback(async () => {
    const supabase = mode === 'live' ? await db() : null;
    if (mode !== 'live' || !supabase) throw new Error('A licence check is only available in a live clinic.');
    const clinicId = stateRef.current.clinic?.id;
    if (!clinicId) throw new Error('Open a clinic first.');
    const { data, error: e } = await supabase.rpc('request_license_refresh', { p_clinic: clinicId });
    if (e) {
      const flat = String(e.message ?? '').replace(/\s+/g, ' ');
      if (/only the clinic owner/i.test(flat)) throw new Error('Only the clinic owner can ask for a licence check.');
      if (/licenses itself/i.test(flat)) throw new Error('This clinic licenses itself — there is nothing to check with the platform.');
      if (/errcode|rate|recently|wait/i.test(flat)) throw new Error(`${flat}. Nothing was changed.`);
      throw new Error(`${flat || 'The server refused that request'}. Nothing was changed.`);
    }
    await loadLive({ quiet: true }).catch((err) => noteFault(err, 'Reading the licence back'));
    return data ?? null;
  }, [mode, loadLive]);

  const startTrial = useCallback(async () => {
    if (mode === 'demo') {
      assertDemoTeamOwner(stateRef.current.staff, session?.user?.id);
      return applyLicense(demoTrial({ current: stateRef.current.subscription }));
    }
    const row = await startTrialLive(await db(), stateRef.current.clinic?.id);
    await refreshServerGate();
    return applyLicense(row);
  }, [mode, applyLicense, session, refreshServerGate, db]);

  /* ------------------------------------------- older history, asked for by a screen */

  /**
   * Sign-in holds the last HISTORY_WINDOW_DAYS; these four readers fetch what it does not
   * (history-reads.mjs holds the why and the three reads). Each merges what came back into
   * the store in the order the sign-in read uses, so a page written against the old shape
   * needs no change, and each returns the same summary: how many rows, and what went wrong.
   *
   * Offline or in the demo workspace they do nothing: a screen then says what it cannot
   * show rather than presenting the window as the whole record.
   */
  const mergeLoadedRows = useCallback((table, rows) => {
    const fresh = (rows ?? []).filter(Boolean);
    if (!fresh.length) return;
    setState((prev) => {
      if (!prev) return prev;
      const merged = mergeWindowRows(prev[table], fresh, table);
      return merged === prev[table] ? prev : { ...prev, [table]: merged };
    });
  }, []);

  /** The clinic this session may read, and the client to read it with — or nulls. */
  const liveClient = useCallback(async () => {
    if (mode !== 'live') return { supabase: null, clinicId: null };
    const supabase = await db();
    return { supabase, clinicId: supabase ? stateRef.current.clinic?.id ?? null : null };
  }, [mode, db]);

  const loadRange = useCallback(async (from, to) => {
    const { supabase, clinicId } = await liveClient();
    if (!clinicId) return { consultations: 0, appointments: 0, invoices: 0, error: null };
    const result = await readRange(supabase, clinicId, { from, to, role });
    for (const [table, rows] of Object.entries(result.rows ?? {})) mergeLoadedRows(table, rows);
    return { consultations: result.consultations, appointments: result.appointments, invoices: result.invoices, error: result.error };
  }, [mode, role, mergeLoadedRows]); // eslint-disable-line react-hooks/exhaustive-deps

  const loadPatientHistory = useCallback(async (patientId) => {
    const { supabase, clinicId } = await liveClient();
    if (!clinicId) return { consultations: 0, appointments: 0, invoices: 0, error: null };
    const result = await readPatientRecord(supabase, clinicId, patientId, { role });
    for (const [table, rows] of Object.entries(result.rows ?? {})) mergeLoadedRows(table, rows);
    return { consultations: result.consultations, appointments: result.appointments, invoices: result.invoices, error: result.error };
  }, [mode, role, mergeLoadedRows]); // eslint-disable-line react-hooks/exhaustive-deps

  const loadDocument = useCallback(async (table, id) => {
    const { supabase, clinicId } = await liveClient();
    if (!clinicId) return null;
    const { row } = await readDocument(supabase, clinicId, table, id);
    if (row) mergeLoadedRows(table, [row]);
    return row;
  }, [mode, mergeLoadedRows]); // eslint-disable-line react-hooks/exhaustive-deps

  const loadInvoice = useCallback((id) => loadDocument('invoices', id), [loadDocument]);
  const loadConsultation = useCallback((id) => loadDocument('consultations', id), [loadDocument]);

  /**
   * The drug directory (schema 14), searched on the server, or nothing at all.
   *
   * Three rules, because this runs while a doctor is typing:
   *
   *   • it never throws — a missing table, a missing function or an offline
   *     laptop each return `[]`, and the field keeps working from the catalogue
   *     that ships with the app;
   *   • it never blocks — the caller gets a promise it can ignore, and the local
   *     results are already on screen before this resolves;
   *   • it caches by term, so backspacing through "augmentin" does not send six
   *     queries to fetch four answers it already has.
   */
  const directoryCache = useRef(new Map());
  const searchDrugDirectory = useCallback(async (term) => {
    const query = String(term ?? '').trim();
    if (mode !== 'live' || !supabaseConfigured) return [];
    const supabase = await db();
    if (!supabase) return [];
    if (query.replace(/[^a-zA-Z0-9]/g, '').length < MIN_QUERY_LENGTH) return [];

    const key = query.toLowerCase();
    const cache = directoryCache.current;
    if (cache.has(key)) return cache.get(key);

    try {
      const { data, error } = await supabase.rpc('search_medicine_brands', { p_term: query, p_limit: 8 });
      // An older database, a project that never ran schema 14, or no network:
      // the directory is an enhancement, so its absence is not an error state.
      if (error) return [];
      const rows = (Array.isArray(data) ? data : []).map(medicineFromDirectoryRow).filter(Boolean);
      if (cache.size >= 60) cache.delete(cache.keys().next().value);
      cache.set(key, rows);
      return rows;
    } catch {
      return [];
    }
  }, [mode]);

  // Branch visibility is derived from the same assignment table the database
  // reads. Lists are filtered in one place, so reports, dashboards, billing,
  // appointments, consultations and the day book cannot drift apart.
  const allowedBranchIds = useMemo(
    () => visibleBranchIds(role, currentStaff?.id, state.staffBranches, state.branches),
    [role, currentStaff, state.staffBranches, state.branches],
  );
  const availableBranches = useMemo(() => visibleBranches(state.branches, allowedBranchIds),
    [state.branches, allowedBranchIds]);
  const branchScope = useMemo(() => resolveBranchScope({
    role, scope: state.branchScope, activeBranchId: state.activeBranchId, allowedBranchIds,
  }), [role, state.branchScope, state.activeBranchId, allowedBranchIds]);
  const legacyBranchId = availableBranches[0]?.id ?? (state.branches ?? []).find((b) => b.active !== false)?.id ?? null;
  const scopedRows = useMemo(() => ({
    appointments: rowsForBranchScope(state.appointments, branchScope, { legacyBranchId }),
    consultations: rowsForBranchScope(state.consultations, branchScope, { legacyBranchId }),
    invoices: rowsForBranchScope(state.invoices, branchScope, { legacyBranchId }),
    day_closes: rowsForBranchScope(state.day_closes, branchScope, { legacyBranchId }),
  }), [state.appointments, state.consultations, state.invoices, state.day_closes, branchScope, legacyBranchId]);
  // A cash drawer belongs to one physical branch even when an owner is looking
  // at the combined report. New day-close rows carry the real active branch id.
  const dayCloseScope = state.activeBranchId ?? allowedBranchIds[0] ?? null;
  const dayCloseData = useMemo(() => ({
    appointments: rowsForBranchScope(state.appointments, dayCloseScope, { legacyBranchId }),
    consultations: rowsForBranchScope(state.consultations, dayCloseScope, { legacyBranchId }),
    invoices: rowsForBranchScope(state.invoices, dayCloseScope, { legacyBranchId }),
    day_closes: rowsForBranchScope(state.day_closes, dayCloseScope, { legacyBranchId }),
    patients: state.patients,
  }), [state.appointments, state.consultations, state.invoices, state.day_closes, state.patients,
    dayCloseScope, legacyBranchId]);
  const branchOptions = useMemo(() => branchScopeOptions({ role, branches: state.branches, allowedBranchIds }),
    [role, state.branches, allowedBranchIds]);
  const switchable = canSwitchBranches(role, allowedBranchIds);

  const value = useMemo(() => ({
    ready, error, savedAt, mode, needsOnboarding,
    ...state,
    ...scopedRows,
    branchScope,
    branchScopeLabel: branchScopeLabel(state.branches, branchScope),
    activeBranchLabel: branchScopeLabel(state.branches, state.activeBranchId),
    visibleBranchIds: allowedBranchIds,
    branchOptions,
    canSwitchBranches: switchable,
    dayCloseData,
    dayCloseBranchLabel: branchScopeLabel(state.branches, dayCloseScope),
    doctors: (state.staff ?? []).filter((s) => s.role !== 'frontdesk'),
    frontDesk: (state.staff ?? []).filter((s) => s.role === 'frontdesk'),
    currentStaff,
    // The signed-in member's own role; in the demo workspace nobody is signed in, so
    // fall back to the owner row — never to staff[0], which is whichever person was
    // added most recently (inviting a doctor used to demote the demo user).
    role,
    // sync surface
    online, pending, conflicts, syncState, lastSyncedAt, usingCache,
    flushNow: flush, resolveConflict, dismissConflict,
    create, update, updateNow, savePatient, issueToken, bookAppointment, saveConsultation, setFollowUpDone, setAppointmentStatus, recordPayment, reversePayment, raiseVisitInvoice, closeDay, voidInvoice, saveInvoice, issueInvoice, saveClinicSettings, saveStaff, remove, demoInvoiceNumber, createClinic, saveBookingSlug, inviteStaff, revokeInvite, sendInviteEmail,
    createBranch, assignStaffBranches, setActiveBranch, setBranchScope,
    refresh, resetDemo, enterDemo: bootDemo,
    // older history, asked for by a screen instead of at sign-in (Phase 5, 1.91.0)
    loadRange, loadPatientHistory, loadInvoice, loadConsultation,
    // what this browser is holding: { days, since }
    historyWindow: state.historyWindow ?? { days: HISTORY_WINDOW_DAYS, since: windowCutoff() },
    // drug directory (schema 14) — searched on the server, always optional
    searchDrugDirectory,
    // licensing
    license, licenseSeats, licenseUsage, writable, licenceNotice, serverCanWrite,
    changePlan, renewSubscription, startTrial,
    // one RPC, no fetch: the server asks the platform and writes the answer into the licence row
    requestLicenseRefresh,
  }), [ready, error, savedAt, mode, needsOnboarding, state, session, online, pending, conflicts,
    syncState, lastSyncedAt, usingCache, flush, resolveConflict, dismissConflict,
    create, update, updateNow, savePatient, issueToken, bookAppointment, saveConsultation, setFollowUpDone, setAppointmentStatus, recordPayment, reversePayment, raiseVisitInvoice, closeDay, voidInvoice, saveInvoice, issueInvoice, saveClinicSettings, saveStaff, remove, demoInvoiceNumber, createClinic, saveBookingSlug, inviteStaff, revokeInvite, sendInviteEmail,
    createBranch, assignStaffBranches, setActiveBranch, setBranchScope,
    resetDemo, bootDemo, refresh, searchDrugDirectory,
    loadRange, loadPatientHistory, loadInvoice, loadConsultation,
    currentStaff, role, allowedBranchIds, scopedRows, branchScope, branchOptions, switchable,
    dayCloseData, dayCloseScope, legacyBranchId,
    license, licenseSeats, licenseUsage, writable, licenceNotice, serverCanWrite,
    changePlan, renewSubscription, startTrial,
    requestLicenseRefresh]);

  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>;
}

/** Re-exported for the ~20 screens that already import it from here. see store-context.js. */
export { useStore } from './store-context.js';
