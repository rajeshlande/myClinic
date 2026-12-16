import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router';
import {
  CalendarClock, CalendarDays, ClipboardList, CreditCard, LayoutDashboard, Menu, MoonStar,
  Plus, Search, Settings as SettingsIcon, Stethoscope, Sun, Users,
  ArrowRightLeft, BarChart3, X, BellRing, LogOut, ShieldCheck, CircleUser, Ticket, Sunset, Lock as LockIcon,
} from 'lucide-react';
import { useStore } from '../lib/store.jsx';
import { pageTitleFor } from '../lib/page-title.mjs';
import { useAuth } from '../lib/auth-context.jsx';
import { readTheme, saveTheme } from '../lib/theme.js';
import { appointmentMatchesQuery, formatMoney, patientSearch, relativeDay, today } from '../lib/logic.mjs';
import { can } from '../lib/permissions.js';
import { SyncBadge, SyncCenter } from './SyncCenter.jsx';
import LockScreen from './LockScreen.jsx';
import MfaGate from './MfaGate.jsx';
import { mfaState } from '../lib/mfa-policy.mjs';
import { useSignOutFlow } from './SignOutDialog.jsx';
import { readLastActivity, shouldStartLocked, startIdleWatch } from '../lib/idle-lock.mjs';
import { sealOfflineWork, unsealOfflineWork } from '../lib/offline.js';
import { noteFault } from '../lib/global-errors.mjs';
import { LicenseBanner } from './LicenseBanner.jsx';
import { licenseHeadline, licenseTone } from '../lib/license.mjs';
import { planSidebarLabel } from '../lib/plans.mjs';
import { currentPlan } from '../lib/current-plan.mjs';
import { Avatar, Button, IconButton, Modal, SearchInput, Spinner, useToast } from './ui.jsx';
import { BrandMark } from './Branding.jsx';
import BranchSwitcher from './BranchSwitcher.jsx';

const NAV = [
  { group: 'Clinic', items: [
    { to: '/app/dashboard', label: 'Dashboard', icon: LayoutDashboard },
    { to: '/app/queue', label: 'Token queue', icon: Ticket, badgeKey: 'waiting' },
    { to: '/app/appointments', label: 'Appointments', icon: CalendarDays, badgeKey: 'today' },
    { to: '/app/consultations', label: 'Consultations', icon: Stethoscope, capability: 'consultation:read' },
    { to: '/app/follow-ups', label: 'Follow-ups', icon: BellRing, badgeKey: 'followups', capability: 'consultation:read' },
  ] },
  { group: 'Records & money', items: [
    { to: '/app/patients', label: 'Patients', icon: Users },
    { to: '/app/billing', label: 'Billing', icon: CreditCard, capability: 'invoice:read' },
    { to: '/app/day-close', label: 'Day close', icon: Sunset, capability: 'day:close' },
    { to: '/app/reports', label: 'Reports', icon: BarChart3, capability: 'clinic:reports' },
  ] },
  { group: 'Clinic setup', items: [
    { to: '/app/team', label: 'Doctors & staff', icon: ClipboardList, capability: 'team:read' },
    { to: '/app/subscription', label: 'Subscription', icon: Ticket, capability: 'clinic:settings' },
    { to: '/app/settings', label: 'Settings', icon: SettingsIcon },
  ] },
];

const TABS = [
  { to: '/app/dashboard', label: 'Home', icon: LayoutDashboard },
  { to: '/app/queue', label: 'Queue', icon: Ticket, badgeKey: 'waiting' },
  { to: '/app/appointments', label: 'Calendar', icon: CalendarDays },
  { to: '/app/patients', label: 'Patients', icon: Users },
  { to: '/app/billing', label: 'Billing', icon: CreditCard, capability: 'invoice:read' },
];

// The page names live in `src/lib/page-title.mjs`, because the browser tab needs the same map and the two
// must not drift: the topbar says "Token queue", and if the tab said something else the desk would be
// reading two names for one screen.
function pageTitle(pathname) {
  const page = pageTitleFor(pathname);
  return [page.title, page.subtitle];
}

/** The content area's own spinner: the shell is already painted, so this must not be a full-screen viewport. */
function PageLoading() {
  return (
    <div style={{ minHeight: 240, display: 'grid', placeItems: 'center', gap: 10, color: 'var(--muted)' }}>
      <div className="stack" style={{ alignItems: 'center', gap: 10 }}>
        <Spinner size={24} />
        <span className="small">Opening…</span>
      </div>
    </div>
  );
}

export default function AppLayout() {
  const store = useStore();
  const toast = useToast();
  /** The seal warning is once per session: the idle lock fires often, and this is not a nag. */
  const sealWarningShown = useRef(false);
  const { user, configured } = useAuth();
  const [signingOut, setSigningOut] = useState(false);
  const signOutFlow = useSignOutFlow({ onDone: () => { setSigningOut(false); navigate('/'); }, clinic: store.clinic?.name });
  const navigate = useNavigate();
  const location = useLocation();
  const [theme, setTheme] = useState(readTheme());
  const [menuOpen, setMenuOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [title, sub] = pageTitle(location.pathname);

  /**
   * A route change is a change of place, and focus has to be carried to the new place.
   *
   * Pressing "Patients" in the sidebar left focus on that link, so the next Tab walked on through the
   * rest of the sidebar and a screen reader had no reason to announce anything: the document title
   * changes (1.74.0), but the focus ring was still pointing at a link on the previous page. Moving focus
   * to `<main>` means the next Tab reaches the first thing on the new page, and a screen reader reads
   * its landmark and its heading.
   *
   * Two guards, both on purpose: it does not run on the first render (arriving is not a transition, and
   * stealing focus on load would skip the skip-link), and it takes `preventScroll` because `ScrollToTop`
   * owns scrolling — a focus that also jumps the viewport fights it.
   */
  const mainRef = useRef(null);
  const arrived = useRef(false);
  useEffect(() => {
    if (!arrived.current) { arrived.current = true; return; }
    mainRef.current?.focus({ preventScroll: true });
  }, [location.pathname]);

  // These actions can change data/session context without router navigation.
  // Leave the editor first so its unsaved-changes guard can run.
  const consultationWorkspace = location.pathname === '/app/consultations/new' || location.pathname === '/app/queue/issue' || /^\/app\/(?:patients|billing|appointments)\/(?:new|[^/]+\/edit)$/.test(location.pathname);

  const role = store.role ?? 'owner';
  const [syncOpen, setSyncOpen] = useState(false);
  // '' when unlocked; otherwise why it locked ('idle' | 'hidden' | 'manual'). Kept in
  // the layout because the lock has to cover the shell, the toasts and the sync pill —
  // every one of them can carry a patient's name.
  // A window that reopens from a persisted session is not a person who is present:
  // if the last activity on this device is older than the clock, start locked.
  const [locked, setLocked] = useState(() => (shouldStartLocked({
    storedActivityAt: readLastActivity(),
    now: Date.now(),
  }) ? { reason: 'idle' } : null));
  // A seat holding a verified factor must present it before any record is readable
  // (SEC-07). In a demo workspace there are no factors, so this is always false.
  const authState = useAuth();
  const mfaRequired = mfaState({ ...authState.mfa, role }).needsStepUp;
  const counts = useMemo(() => {
    const t = today();
    return {
      today: store.appointments.filter((a) => a.scheduled_on === t && !['cancelled', 'no-show', 'completed'].includes(a.status)).length,
      waiting: store.appointments.filter((a) => a.scheduled_on === t && a.token_no && ['booked', 'checked-in'].includes(a.status)).length,
      followups: store.consultations.filter((c) => c.follow_up_on && c.follow_up_on <= t && !c.follow_up_done).length,
    };
  }, [store.appointments, store.consultations]);

  useEffect(() => {
    const onKey = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setPaletteOpen(true); }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => { setMenuOpen(false); }, [location.pathname]);

  /**
   * The idle lock (SEC-06). Stopped while locked and restarted on unlock, which is what
   * gives the new session a fresh clock without a `touch()` call in two places.
   */
  useEffect(() => {
    if (locked) return undefined;
    // The two clocks come from idle-lock.mjs. `VITE_IDLE_LOCK_MS` exists so a QA run can
    // watch a ten-minute decision in ten seconds; unset, the constants apply.
    const asked = Number(import.meta.env.VITE_IDLE_LOCK_MS);
    const watch = startIdleWatch({
      onLock: (reason, clocks) => setLocked({ reason, ...clocks }),
      // A shortened clock needs a shorter tick too, or the test waits for the 5 s read.
      ...(Number.isFinite(asked) && asked >= 1000 ? { afterMs: asked, hiddenAfterMs: asked, tickMs: 500 } : {}),
    });
    return () => watch.stop();
  }, [locked]);

  /**
   * The queue goes into ciphertext the moment the machine is unattended (SEC-05b).
   *
   * The lock is the only moment when waiting is free: a save cannot be encrypted synchronously
   * (WebCrypto is async, and the save path is synchronous on purpose so a crash cannot lose a
   * change), but a lock screen is already asking a person to wait. Everything from here until
   * the password is accepted is ciphertext on disk — which is exactly the window a stolen
   * laptop is stolen in.
   */
  useEffect(() => {
    if (!locked || !store.userId) return;
    sealOfflineWork(store.userId)
      .then((result) => {
        // `sealOfflineWork` answers `{ sealed, reason }`, and the reason is the part that matters: a
        // device with no WebCrypto or no IndexedDB (a non-secure http:// origin, most often) cannot
        // encrypt the queue at all, and its own contract says the caller must say so. It was
        // dropping the answer on the floor, so the lock looked like protection and was not. Said
        // once per session: the lock is on a timer, and a toast every ten minutes is noise.
        if (result?.sealed || !result?.reason || sealWarningShown.current) return;
        sealWarningShown.current = true;
        toast.error('This device cannot encrypt unsynced work while the screen is locked. Sign out before leaving the desk.');
      })
      .catch((e) => noteFault(e, 'Sealing unsynced work while the device is locked'));
  }, [locked, store.userId, toast]);

  /** Record the unlock only after the queue is readable again — never the other way round. */
  const handleUnlocked = useCallback(async () => {
    if (store.userId) {
      try { await unsealOfflineWork(store.userId); }
      catch (e) { noteFault(e, 'Unsealing unsynced work after unlock'); }
    }
    setLocked(null);
  }, [store.userId]);

  const toggleTheme = () => {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    saveTheme(next);
    setTheme(next);
  };

  const brand = store.clinic?.name ?? 'myClinic';

  /**
   * Sign-out is one flow with two doors (here and Settings → My account). When the device
   * still holds unsynced work the auth context refuses and says how much; that refusal
   * opens the dialog that asks, rather than a wall that traps the next person at the desk.
   */
  function handleSignOut() {
    if (signingOut) return;                  // a second click must not sign out twice
    setSigningOut(true);
    signOutFlow.start();
  }

  const nav = (
    <>
      <div className="brand">
        <BrandMark clinic={store.clinic} size={34} className="brand-mark-logo" />
        <div style={{ minWidth: 0 }}>
          <div className="brand-name">myClinic</div>
          {/* No fixed width: at 12px sentence case the name fits the sidebar, and `truncate`
              is the only thing that may cut it — a hard 150px cut "Sunrise Multispeciality"
              whether or not there was room. */}
          <div className="brand-sub truncate">{brand}</div>
        </div>
      </div>

      <BranchSwitcher locked={consultationWorkspace} />

      {/* Only the links scroll. The brand above and the plan card + account row
          below stay put, so on a short screen the last link is reachable and the
          way out is always on screen. */}
      {/* A navigation landmark, not a div of links: until 1.75.0 the sidebar was the one place in the
          workspace a screen reader could not jump to, because it was not a `nav` at all — the only
          navigation landmark on the page was the phone tab bar. Two navs need two names, so this one is
          "Sections" and the tab bar keeps "Primary". */}
      <nav className="sidebar-scroll" aria-label="Sections">
      {NAV.map((section) => ({ ...section, items: section.items.filter((i) => !i.capability || can(role, i.capability)) }))
        .filter((section) => section.items.length)
        .map((section) => (
        <div className="nav-group" key={section.group}>
          <span className="nav-label">{section.group}</span>
          {section.items.map((item) => (
            <NavLink key={item.to} to={item.to} className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`} onClick={() => setMenuOpen(false)}>
              <item.icon size={17} strokeWidth={2.1} />
              <span>{item.label}</span>
              {item.badgeKey && counts[item.badgeKey] ? <span className="nav-badge">{counts[item.badgeKey]}</span> : null}
            </NavLink>
          ))}
        </div>
      ))}
      </nav>

      <div className="sidebar-foot">
        {/* The plan panel belongs to whoever can act on it. A doctor or a front-desk
            seat sees no plan box, no subscription link and no upgrade nudge — the
            clinic's billing is not their screen. */}
        {can(role, 'clinic:settings') ? (
          <div className="plan-card">
            <div className="plan-name"><CalendarClock size={13} style={{ color: 'var(--brand-500)' }} aria-hidden="true" /> {planSidebarLabel(currentPlan(store))}</div>
            <p className="tiny muted" style={{ margin: '4px 0 6px' }}>{store.mode === 'demo' ? 'Demo workspace · sample data' : 'Live workspace · Supabase synced'}</p>
            <span className={`badge ${licenseTone(store.license) === 'success' ? 'success' : licenseTone(store.license) === 'danger' ? 'danger' : 'warn'} tiny`} style={{ marginBottom: 8, display: 'inline-flex' }}>{licenseHeadline(store.license)}</span>
            <Button size="sm" variant="subtle" block onClick={() => navigate('/app/subscription')}>Manage subscription</Button>
          </div>
        ) : null}
        <div className="sidebar-account">
          <button className="user-chip" onClick={() => navigate('/app/settings')}>
            <Avatar name={store.profile?.full_name || user?.email || 'Clinic owner'} size="sm" />
            <span style={{ minWidth: 0, flex: 1 }}>
              <span className="small strong truncate" style={{ display: 'block' }}>{store.profile?.full_name || 'Clinic owner'}</span>
              <span className="tiny faint truncate" style={{ display: 'block' }}>{store.currentStaff?.role === 'owner' ? 'Owner' : store.currentStaff?.role ?? 'Member'}</span>
            </span>
            <SettingsIcon size={14} className="faint" />
          </button>
          {/* A shared front-desk machine needs a way out from where people work. The
              call is the same one Settings → My account makes; this is the second
              door to it, not a second implementation. A demo workspace has no
              session to end, so the control is absent rather than dead. */}
          {configured ? (
            <>
              <IconButton
                icon={LockIcon}
                label="Lock now"
                className="plain"
                onClick={() => setLocked({ reason: 'manual' })}
              />
              <IconButton
                icon={LogOut}
                label="Sign out"
                className="plain"
                onClick={handleSignOut}
                disabled={signingOut || consultationWorkspace}
                title={consultationWorkspace ? 'Return from the editor before signing out.' : 'Sign out'}
              />
            </>
          ) : null}
        </div>
      </div>
    </>
  );

  return (
    <>
    {/* `inert` takes the whole app out of the tab order and the accessibility tree while
        the lock is up; the CSS blurs it as well, so a half-painted overlay cannot leave a
        patient list readable from across the counter. */}
    <div className="shell" inert={locked || mfaRequired || undefined} aria-hidden={locked || mfaRequired ? 'true' : undefined}>
      {/* The first thing in the tab order, and invisible until it has focus. Twelve sidebar links, a
          brand switcher and three header controls sit in front of the page; without this a keyboard user
          pressed Tab twenty times to reach the first row of the queue, on every page, all day. */}
      <a className="skip-link" href="#main">Skip to content</a>
      <aside className="sidebar">{nav}</aside>

      <div className="main">
        {/* Mobile header */}
        <div className="mobilebar">
          <button className="icon-btn plain" aria-label="Open menu" onClick={() => setMenuOpen(true)}><Menu size={20} /></button>
          <div style={{ minWidth: 0, flex: 1 }}>
            <div className="brand-name" style={{ fontSize: '0.95rem' }}>{title}</div>
            <div className="tiny faint truncate">{store.clinic?.name}</div>
          </div>
          <IconButton icon={Ticket} label="Issue token" onClick={() => navigate('/app/queue')} className="plain" />
          <IconButton icon={Search} label="Search patients" onClick={() => setPaletteOpen(true)} className="plain" />
          <IconButton icon={theme === 'dark' ? Sun : MoonStar} label="Toggle theme" onClick={toggleTheme} className="plain" />
        </div>

        {/* Desktop header */}
        <header className="topbar" key={location.pathname}>
          <div className="topbar-title">
            <h1>{title}</h1>
            <span>{sub}</span>
          </div>
          <div className="topbar-spacer" />
          <div className="topbar-actions">
            <BranchSwitcher compact locked={consultationWorkspace} />
            <button className="searchbox" title="Search patients, invoices — ⌘K" aria-label="Search patients and invoices (⌘K)" style={{ width: 190, background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 5, padding: 0 }} onClick={() => setPaletteOpen(true)}>
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" style={{ position: 'static', marginLeft: 11, color: 'var(--faint)' }}><circle cx="11" cy="11" r="7" /><path d="m20 20-3.2-3.2" /></svg>
              <span className="small faint" style={{ textAlign: 'left', flex: 1, padding: '10px 8px' }}>Search</span>
            </button>
            <IconButton icon={theme === 'dark' ? Sun : MoonStar} label="Toggle theme" onClick={toggleTheme} />
            <Button variant="primary" icon={Plus} onClick={() => navigate('/app/appointments/new')}>New appointment</Button>
          </div>
        </header>

        <div className="page-wrap" style={{ padding: '0 20px' }}>
          <LicenseBanner />

        </div>

        {/* The page's content, as a landmark and as the focus target for a route change. Both are what
            the public booking page has done since 1.69.0 — `role`/`main` for the landmark list, and focus
            moved to the new heading so the next Tab starts where the new page starts. The workspace, which
            staff use all day, had neither. */}
        <main id="main" className="app-main" tabIndex={-1} ref={mainRef}>
          {/* The page is a chunk (1.90.0), so this is the boundary that catches it. It sits *inside* the
              shell on purpose: switching screens shows a spinner in the content area while the sidebar, the
              tab bar and the clinic's name stay exactly where they were. A boundary one level up would
              replace the whole workspace for a moment on every navigation. */}
          <Suspense fallback={<PageLoading />}>
            <Outlet />
          </Suspense>
        </main>

        <nav className="tabbar" aria-label="Primary">
          {TABS.filter((tab) => !tab.capability || can(role, tab.capability)).map((tab) => (
            <NavLink key={tab.to} to={tab.to} className={({ isActive }) => `tab ${isActive ? 'active' : ''}`}>
              <span style={{ position: 'relative', display: 'grid', placeItems: 'center' }}>
                <tab.icon size={20} strokeWidth={2.1} />
                {tab.badgeKey && counts[tab.badgeKey] ? (
                  <span style={{ position: 'absolute', top: -4, right: -9, minWidth: 18, height: 18, padding: '0 4px', borderRadius: 99, background: 'var(--brand-500)', color: '#fff', fontSize: 'var(--fs-tiny)', fontWeight: 800, display: 'grid', placeItems: 'center' }}>{counts[tab.badgeKey]}</span>
                ) : null}
              </span>
              <span>{tab.label}</span>
            </NavLink>
          ))}
        </nav>
      </div>

      {/* Mobile drawer */}
      {menuOpen ? (
        <div className="overlay" style={{ placeItems: 'stretch start', padding: 0 }} onMouseDown={(e) => { if (e.target === e.currentTarget) setMenuOpen(false); }}>
          <div style={{ width: 280, maxWidth: '86vw', height: '100%', background: 'var(--surface)', padding: '16px 12px', display: 'flex', flexDirection: 'column', gap: 4, overflowY: 'auto', animation: 'slideIn .24s var(--ease)' }}>
            <style>{'@keyframes slideIn{from{transform:translateX(-100%)}}'}</style>
            <div className="row" style={{ justifyContent: 'space-between', marginBottom: 4 }}>
              <span className="eyebrow">Menu</span>
              <IconButton icon={X} label="Close menu" onClick={() => setMenuOpen(false)} className="plain" />
            </div>
            {/* v1.35.5: one way out. The account row inside `nav` carries the
                only sign-out control — the drawer no longer repeats it or the
                Issue token / New appointment / Register patient shortcuts. */}
            {nav}
          </div>
        </div>
      ) : null}

      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} />
      <SyncBadge onOpen={() => setSyncOpen(true)} />
      <SyncCenter open={syncOpen} onClose={() => setSyncOpen(false)} />
    </div>

    {signOutFlow.dialog}
    {/* SEC-07: a session holding a second factor may not reach a record at `aal1`. This
        sits above the workspace and below the lock, so an idle machine still shows the
        lock first. */}
    {!locked && mfaRequired ? <MfaGate clinic={store.clinic} role={role} onSignOut={handleSignOut} /> : null}
    {locked ? (
      <LockScreen
        reason={locked.reason}
        afterMs={locked.afterMs}
        hiddenAfterMs={locked.hiddenAfterMs}
        clinic={store.clinic}
        onUnlocked={handleUnlocked}
        onSignOut={handleSignOut}
      />
    ) : null}
    </>
  );
}

function CommandPalette({ open, onClose }) {
  const store = useStore();
  const navigate = useNavigate();
  const [q, setQ] = useState('');
  useEffect(() => { if (!open) setQ(''); }, [open]);

  const role = store.role ?? 'owner';
  const patients = useMemo(() => patientSearch(store.patients.filter((p) => !p.archived), q).slice(0, 5), [store.patients, q]);
  // A doctor cannot open an invoice, so the palette must not surface one either —
  // in the demo workspace (and before RLS answers) the rows are still in memory.
  const canReadInvoices = can(role, 'invoice:read');
  const invoices = useMemo(() => {
    if (!q.trim() || !canReadInvoices) return [];
    const t = q.toLowerCase();
    return store.invoices.filter((i) => i.number.toLowerCase().includes(t)).slice(0, 3);
  }, [store.invoices, q, canReadInvoices]);
  const appts = useMemo(() => store.appointments.filter((a) => appointmentMatchesQuery(a, store.patients, q)).slice(0, 3), [store.appointments, store.patients, q]);

  const go = (path) => { onClose(); navigate(path); };

  return (
    <Modal open={open} onClose={onClose} title="Jump to anything" sub="Patients, invoices, appointments or a page">
      <div className="stack">
        <SearchInput value={q} onChange={setQ} placeholder="Type a name, phone, invoice number…" shortcutHint={null} />
        {!q ? (
          <div className="stack" style={{ gap: 4 }}>
            <span className="eyebrow">Quick actions</span>
            {[
              { label: 'Issue a token for a walk-in', icon: Ticket, path: '/app/queue' },
              { label: 'Book an appointment', icon: CalendarDays, path: '/app/appointments/new' },
              { label: 'Register a new patient', icon: Users, path: '/app/patients/new' },
              { label: 'Raise an invoice', icon: CreditCard, path: '/app/billing/new', capability: 'invoice:create' },
              { label: "Today's queue", icon: Stethoscope, path: '/app/appointments' },
              { label: 'Open reports', icon: BarChart3, path: '/app/reports', capability: 'clinic:reports' },
            ].filter((a) => !a.capability || can(role, a.capability)).map((a) => (
              <button key={a.label} className="list-item" onClick={() => go(a.path)}>
                <span className="kpi-icon" style={{ width: 30, height: 30 }}><a.icon size={14} /></span>
                <span className="li-main"><span className="li-title">{a.label}</span></span>
                <ArrowRightLeft size={13} className="faint" />
              </button>
            ))}
          </div>
        ) : (
          <div className="stack">
            {patients.length ? (
              <div className="stack" style={{ gap: 2 }}>
                <span className="eyebrow">Patients</span>
                {patients.map((p) => (
                  <button key={p.id} className="list-item" onClick={() => go(`/app/patients/${p.id}`)}>
                    <Avatar name={p.full_name} size="sm" />
                    <span className="li-main">
                      <span className="li-title">{p.full_name}</span>
                      <span className="li-sub">{p.code} · {p.phone || 'No phone'}</span>
                    </span>
                  </button>
                ))}
              </div>
            ) : null}
            {appts.length ? (
              <div className="stack" style={{ gap: 2 }}>
                <span className="eyebrow">Appointments</span>
                {appts.map((a) => (
                  <button key={a.id} className="list-item" onClick={() => go('/app/appointments')}>
                    <span className="kpi-icon" style={{ width: 30, height: 30 }}><CalendarDays size={14} /></span>
                    <span className="li-main">
                      <span className="li-title">{store.patients.find((p) => p.id === a.patient_id)?.full_name ?? 'Patient'}</span>
                      <span className="li-sub">{relativeDay(a.scheduled_on)} · {a.scheduled_at}</span>
                    </span>
                  </button>
                ))}
              </div>
            ) : null}
            {invoices.length ? (
              <div className="stack" style={{ gap: 2 }}>
                <span className="eyebrow">Invoices</span>
                {invoices.map((i) => (
                  <button key={i.id} className="list-item" onClick={() => go(`/invoice/${i.id}`)}>
                    <span className="kpi-icon" style={{ width: 30, height: 30 }}><CreditCard size={14} /></span>
                    <span className="li-main">
                      <span className="li-title mono">{i.number}</span>
                      <span className="li-sub">{formatMoney(i.total_paise)} · {i.status}</span>
                    </span>
                  </button>
                ))}
              </div>
            ) : null}
            {!patients.length && !appts.length && !invoices.length ? (
              <p className="small muted center" style={{ padding: 20 }}>Nothing matched “{q}”.</p>
            ) : null}
          </div>
        )}
        <div className="row tiny faint" style={{ borderTop: '1px solid var(--border)', paddingTop: 10 }}>
          <ShieldCheck size={12} /> Searches only run inside your clinic workspace.
          <span className="spacer" />
          <CircleUser size={12} /> {store.mode === 'demo' ? 'Demo data' : 'Live data'}
        </div>
      </div>
    </Modal>
  );
}
