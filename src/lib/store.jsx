import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { supabase, supabaseConfigured } from './supabase.js';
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
import { bootPlan } from './session-identity.mjs';
import { useWarmStart } from './use-warm-start.js';
import { clinicSlug } from './public-booking.mjs';
import { TRIAL_DAYS, seatUsage } from './license.mjs';
import {
  assertCanWrite, assertPlanIsLocal, demoPlanChange, demoRenewal, demoTrial,
  resolveLicense, seatUsageCounts, writeGate, licenceDisagreement, reconcileWriteGate, canWriteFromRow,
} from './licensing-adapter.js';
import {
  CENTRAL_SYNC_INTERVAL_MS, centralHostLabel, centralStateFromResult,
  centralSubscriptionRow, centralSyncConfig, getOrCreateCentralDeviceId, maskEmail, probeCentralReadiness,
  readCachedCentralSubscription, readCentralDeviceId, resolveCentralIdentity, syncCentralSubscription,
} from './central-sync.mjs';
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

const StoreContext = createContext(null);

const emptyState = {
  clinic: null, profile: null, staff: [], patients: [], appointments: [], consultations: [],
  invoices: [], day_closes: [], reminders: [], invites: [], subscription: null,
  branches: [], staffBranches: [], activeBranchId: null, branchScope: null,
};

/** Tables whose rows are tagged with the active branch (schema 20 + day close in 21). */
const BRANCH_TABLES = new Set(BRANCH_SCOPE_TABLES);


export function StoreProvider({ children, session }) {
  const [mode, setMode] = useState(supabaseConfigured && session ? 'live' : 'demo');
  const [state, setState] = useState(emptyState);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');
  const [savedAt, setSavedAt] = useState(null);
  const [needsOnboarding, setNeedsOnboarding] = useState(false);

  // ---- offline / sync surface -------------------------------------------------
  const [online, setOnline] = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine));
  const [pending, setPending] = useState([]);          // outbox, mirrored for the UI
  const [conflicts, setConflicts] = useState([]);      // needs a human
  const [syncState, setSyncState] = useState('idle');  // idle | syncing | offline | error
  const [lastSyncedAt, setLastSyncedAt] = useState(() => readSyncMeta().lastSyncedAt ?? null);
  const [usingCache, setUsingCache] = useState(false);
  // ---- keyless central auto-sync ---------------------------------------------
  // `centralSubscription` is the row Central's public RPC returned (or the sealed
  // cached one). While Central is configured it REPLACES the local subscription
  // as the source of `license`, because the whole point is that the plan is not
  // the clinic's to edit. `null` means "not verified yet", which reads as
  // read-only rather than as a free upgrade.
  const centralCfg = useMemo(() => centralSyncConfig(import.meta.env), []);
  const centralEnabled = centralCfg.enabled && mode === 'live';
  const [centralSubscription, setCentralSubscription] = useState(null);
  const [centralState, setCentralState] = useState({ state: 'idle', verdict: null, syncedAt: null, error: '' });
  // The readiness probe's last answer, kept so the card still shows it after a
  // re-render. Guarded by a clock, not by a boolean: Central rate-limits per IP.
  const [centralProbe, setCentralProbe] = useState(null);
  const centralProbeAt = useRef(0);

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
    if (!token || !supabase) return null;
    try {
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

      const results = await Promise.all([
        supabase.from('staff').select('*').eq('clinic_id', clinic.id).order('created_at'),
        supabase.from('patients').select('*').eq('clinic_id', clinic.id).order('created_at', { ascending: false }),
        supabase.from('appointments').select('*').eq('clinic_id', clinic.id).order('scheduled_on'),
        supabase.from('consultations').select('*').eq('clinic_id', clinic.id).order('visited_on', { ascending: false }),
        supabase.from('invoices').select('*').eq('clinic_id', clinic.id).order('issued_on', { ascending: false }),
        optional(supabase.from('day_closes').select('*').eq('clinic_id', clinic.id).order('closed_on', { ascending: false })),
        optional((mine.role === 'doctor'
          ? supabase.from('reminders').select('*').eq('clinic_id', clinic.id).neq('kind', 'balance').neq('kind', 'invoice')
          : supabase.from('reminders').select('*').eq('clinic_id', clinic.id)).order('logged_on', { ascending: false })),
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
      };
      setState(next);
      hasWorkspace.current = true;
      writeCache(session.user.id, clinic.id, next);      // scoped + TTL'd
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
      if (userId && next.clinic?.id) writeCache(userId, next.clinic.id, next);
      return next;
    });
  }, [userId]);

  // Built once — and only when there is a client to build it around. A demo
  // workspace runs with no Supabase project at all, so `supabase` is null there and
  // an adapter built eagerly would throw on the first render.
  const outboxDb = useMemo(() => (supabase ? supabaseOutboxDb(supabase) : null), []);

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
   * Central's view alone, which is how a clinic could be told "renews soon" while every write was
   * being refused. `null` means it has not been read; that is never treated as a refusal.
   */
  const [serverCanWrite, setServerCanWrite] = useState(null);
  const clinicIdForLicense = state.clinic?.id ?? null;
  useEffect(() => {
    if (mode !== 'live' || !supabase || !clinicIdForLicense) { setServerCanWrite(null); return; }
    let cancelled = false;
    (async () => {
      try {
        // A plain read of the row staff may already see. Deliberately **not** `license_state()`:
        // that function inserts a trial row when one is missing, so asking it a question changes
        // the answer (and once minted a licence for a clinic that had none — 1.47.6).
        const { data, error } = await supabase.from('clinic_subscriptions')
          .select('status, current_period_end, trial_ends_at')
          .eq('clinic_id', clinicIdForLicense)
          .maybeSingle();
        if (cancelled || error) return;
        setServerCanWrite(canWriteFromRow(data ?? null));
      } catch {
        // Offline or an older database: leave it unread, which never blocks a write.
      }
    })();
    return () => { cancelled = true; };
  }, [mode, clinicIdForLicense]);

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
  const { savePatient, issueToken, bookAppointment, saveConsultation, setFollowUpDone, recordPayment, reversePayment, raiseVisitInvoice, closeDay, voidInvoice, saveInvoice, issueInvoice, saveClinicSettings, saveStaff, inviteStaff, revokeInvite } = useMemo(() => createConfirmedWrites({
    mode,
    supabase,
    getState: () => stateRef.current,
    persistLocal,
    create,
    update,
    getServerCanWrite: () => serverCanWriteRef.current,
    newClientId,
  }), [mode, persistLocal, create, update]);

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
    const plan = currentPlan({ license: resolveLicense({ ...licenseInputRef.current, now: new Date() }), centralSync: { enabled: centralEnabled, ...centralState }, clinic: current.clinic });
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
  }, [mode, persistLocal, session, centralEnabled, centralState, loadLive]);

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
  // Defence in depth: every write path funnels through create/update/remove, so a
  // lapsed subscription is blocked here as well as in Postgres. Pages already
  // wrap these calls in try/catch and surface the message in a toast.
  // With Central configured, the licence comes from Central — never from the
  // clinic's own row, which the clinic could otherwise edit.
  const [licenseClock, setLicenseClock] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setLicenseClock(Date.now()), 30000);
    return () => clearInterval(timer);
  }, []);
  const licenseInput = { subscription: state.subscription, central: { enabled: centralEnabled, subscription: centralSubscription } };
  licenseInputRef.current = licenseInput;
  const license = useMemo(() => resolveLicense({ ...licenseInput, now: new Date(licenseClock) }),
    [centralEnabled, centralSubscription, state.subscription, licenseClock]);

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
      else if (userId && clinicId) writeCache(userId, clinicId, next);
      return next;
    });
    return row;
  }, [mode, userId]);


  const changePlan = useCallback(async ({ plan, interval = 'monthly', billing = {} }) => {
    assertPlanIsLocal(centralEnabled);
    if (mode !== 'demo') throw new Error('Live subscription changes are temporarily disabled pending payment and server-authorization safeguards. No change was saved.');
    assertDemoTeamOwner(stateRef.current.staff, session?.user?.id);
    return applyLicense(demoPlanChange({ current: stateRef.current.subscription, plan, interval, billing, usage: seatUsageCounts(stateRef.current.staff, stateRef.current.branches) }));
  }, [mode, applyLicense, centralEnabled, session]);

  const renewSubscription = useCallback(async ({ reference = '', months = null } = {}) => {
    assertPlanIsLocal(centralEnabled);
    if (mode !== 'demo') throw new Error('Live subscription renewal is temporarily disabled pending payment verification and reconciliation. No renewal was recorded.');
    assertDemoTeamOwner(stateRef.current.staff, session?.user?.id);
    return applyLicense(demoRenewal({ current: stateRef.current.subscription, months, reference }));
  }, [mode, applyLicense, centralEnabled, session]);

  /**
   * Which email Central should match this clinic on.
   *
   * A doctor or a receptionist can sign in to the same clinic, and their own
   * address is not the one the licence was sold against. So the owner's row on
   * this clinic wins, then the clinic's address, then the billing address, and
   * only then whoever is signed in. `url`-only licences work with an empty
   * string here, which is why this never throws when it finds nothing.
   */
  const centralIdentity = useCallback(() => resolveCentralIdentity({
    staff: stateRef.current.staff ?? [],
    clinic: stateRef.current.clinic ?? null,
    subscription: stateRef.current.subscription ?? null,
    sessionEmail: session?.user?.email ?? '',
  }), [session]);

  /**
   * Ask Central — keyless, clientless, and with nothing of ours attached.
   *
   * The call is a plain `fetch` to the central project's public RPC; no second
   * Supabase client exists, so this clinic's session JWT cannot travel to a
   * project that has no business holding it. The result decides the licence, and
   * the sealed lease keeps the clinic open if the network disappears.
   */
  const syncCentralNow = useCallback(async ({ silent = false } = {}) => {
    if (mode !== 'live' || !centralCfg.enabled) return null;
    const clinicId = stateRef.current.clinic?.id;
    if (!clinicId) return null;

    const storage = typeof localStorage !== 'undefined' ? localStorage : undefined;
    if (!silent) setCentralState((prev) => ({ ...prev, state: 'syncing', error: '' }));

    let result = null;
    try {
      result = await syncCentralSubscription({
        config: centralCfg,
        clinicId,
        email: centralIdentity().email,
        origin: typeof window !== 'undefined' ? window.location.origin : '',
        storage,
        now: new Date(),
      });
    } catch (e) {
      setCentralState(centralStateFromResult({ allowed: false, ok: false, reason: e.message ?? 'Central Auto-Sync failed.' }));
      return null;
    }

    if (result?.subscriptionRow) setCentralSubscription(result.subscriptionRow);
    setCentralState(centralStateFromResult(result));
    return result;
  }, [mode, centralCfg, centralIdentity]);

  /**
   * "Is the central project there, and does the RPC exist?" — the zero-side-effect
   * probe, never a subscription verdict. Guarded to one attempt per ten seconds
   * because Central rate-limits per IP, and the guard lives here rather than in
   * the button so a second caller cannot walk around it.
   */
  const probeCentral = useCallback(async () => {
    const now = Date.now();
    if (now - centralProbeAt.current < 10000) {
      return {
        ok: false, syncReady: false, schemaVersion: null, httpStatus: null, throttled: true,
        error: 'Wait a few seconds — Central rate-limits probes per IP.',
      };
    }
    centralProbeAt.current = now;
    const result = await probeCentralReadiness(centralCfg);
    setCentralProbe({ ...result, at: new Date().toISOString() });
    return result;
  }, [centralCfg]);

  /**
   * Boot sequence: the sealed cache first (zero flicker, and the clinic is
   * writable within a frame), then the real question to Central.
   */
  const centralBootedFor = useRef('');
  useEffect(() => {
    if (!centralEnabled || !ready) return undefined;
    const clinicId = state.clinic?.id;
    if (!clinicId) return undefined;
    if (centralBootedFor.current === clinicId) return undefined;
    centralBootedFor.current = clinicId;

    const storage = typeof localStorage !== 'undefined' ? localStorage : undefined;
    let cancelled = false;
    (async () => {
      const deviceId = getOrCreateCentralDeviceId(storage);
      const cached = await readCachedCentralSubscription({
        clinicId,
        origin: typeof window !== 'undefined' ? window.location.origin : '',
        email: centralIdentity().email,
        deviceId,
        storage,
      }).catch(() => null);
      if (cancelled) return;
      if (cached?.lease) setCentralSubscription(centralSubscriptionRow(cached.lease, { clinicId }));
      await syncCentralNow({ silent: true }).catch((e) => noteFault(e, 'Checking the subscription'));
    })().catch((e) => noteFault(e, 'Checking the subscription'));

    return () => { cancelled = true; };
  }, [centralEnabled, ready, state.clinic, centralIdentity, syncCentralNow]);

  /**
   * Re-sync on the three moments that matter: the network came back, the tab was
   * brought forward, and every half hour in a tab left open all day. The cleanup
   * removes exactly what the effect added — the same file adds two listeners and
   * one interval, so it removes two listeners and clears one interval.
   */
  useEffect(() => {
    if (!centralEnabled) return undefined;
    const check = () => { syncCentralNow({ silent: true }).catch((e) => noteFault(e, 'Checking the subscription')); };
    const onVisible = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') check();
    };
    const timer = setInterval(check, CENTRAL_SYNC_INTERVAL_MS);
    if (typeof window !== 'undefined') window.addEventListener('online', check);
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(timer);
      if (typeof window !== 'undefined') window.removeEventListener('online', check);
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisible);
    };
  }, [centralEnabled, syncCentralNow]);

  /**
   * Everything the diagnostic card prints, resolved once per render: no key, no
   * pepper, no full seal ever enters this object. The identity is the interesting
   * part — Central's row is dual-pinned on email *and* origin, so the card names
   * the field that produced the address it will send.
   */
  const centralDiagnostics = useMemo(() => {
    const identity = centralIdentity();
    return {
      configured: centralCfg.enabled,
      error: centralCfg.error,
      host: centralHostLabel(centralCfg.url),
      mode,
      ready,
      email: identity.email,
      emailMasked: maskEmail(identity.email),
      emailSource: identity.source,
      origin: typeof window !== 'undefined' ? window.location.origin : '',
      deviceId: readCentralDeviceId(typeof localStorage !== 'undefined' ? localStorage : undefined),
      probe: centralProbe,
    };
  }, [centralCfg, centralIdentity, centralProbe, mode, ready]);

  const startTrial = useCallback(async () => {
    assertPlanIsLocal(centralEnabled);
    if (mode !== 'demo') throw new Error('Live trials are temporarily disabled pending server-authorization safeguards.');
    assertDemoTeamOwner(stateRef.current.staff, session?.user?.id);
    return applyLicense(demoTrial({ current: stateRef.current.subscription }));
  }, [mode, applyLicense, centralEnabled, session]);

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
  const currentStaff = useMemo(() => teamActor(state.staff ?? [], session?.user?.id), [state.staff, session]);
  const role = currentStaff?.role ?? null;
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
    create, update, updateNow, savePatient, issueToken, bookAppointment, saveConsultation, setFollowUpDone, recordPayment, reversePayment, raiseVisitInvoice, closeDay, voidInvoice, saveInvoice, issueInvoice, saveClinicSettings, saveStaff, remove, demoInvoiceNumber, createClinic, saveBookingSlug, inviteStaff, revokeInvite,
    createBranch, assignStaffBranches, setActiveBranch, setBranchScope,
    refresh, resetDemo, enterDemo: bootDemo,
    // drug directory (schema 14) — searched on the server, always optional
    searchDrugDirectory,
    // licensing
    license, licenseSeats, licenseUsage, writable, licenceNotice, serverCanWrite,
    changePlan, renewSubscription, startTrial,
    // keyless central auto-sync (no licence key, no key pair, no Edge Function)
    centralSync: { enabled: centralEnabled, ...centralState },
    centralDiagnostics,
    syncCentralNow, probeCentral,
  }), [ready, error, savedAt, mode, needsOnboarding, state, session, online, pending, conflicts,
    syncState, lastSyncedAt, usingCache, flush, resolveConflict, dismissConflict,
    create, update, updateNow, savePatient, issueToken, bookAppointment, saveConsultation, setFollowUpDone, recordPayment, reversePayment, raiseVisitInvoice, closeDay, voidInvoice, saveInvoice, issueInvoice, saveClinicSettings, saveStaff, remove, demoInvoiceNumber, createClinic, saveBookingSlug, inviteStaff, revokeInvite,
    createBranch, assignStaffBranches, setActiveBranch, setBranchScope,
    resetDemo, bootDemo, refresh, searchDrugDirectory,
    currentStaff, role, allowedBranchIds, scopedRows, branchScope, branchOptions, switchable,
    dayCloseData, dayCloseScope, legacyBranchId,
    license, licenseSeats, licenseUsage, writable, licenceNotice, serverCanWrite,
    changePlan, renewSubscription, startTrial,
    centralEnabled, centralState, centralDiagnostics, syncCentralNow, probeCentral]);

  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>;
}

export function useStore() {
  const ctx = useContext(StoreContext);
  if (!ctx) throw new Error('useStore must be used inside <StoreProvider>');
  return ctx;
}
