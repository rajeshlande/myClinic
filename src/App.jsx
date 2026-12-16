import { Suspense, lazy, useEffect } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router';
import { useAuth } from './lib/auth-context.jsx';
import { useStore } from './lib/store-context.js';
import { tabTitleFor } from './lib/page-title.mjs';
import { Spinner } from './components/ui.jsx';
import { RequireCapability } from './components/RequireCapability.jsx';

/*
 * ── What is eager, and what is a chunk (1.90.0) ──────────────────────────────────────────────────────
 *
 * MEASURED, then split. The initial download was **471 KB gzipped** of JavaScript, of which the entry
 * chunk was 254 KB — every screen in the product, plus react-aria, lucide and the QR encoder, on the
 * critical path of a visitor reading the marketing page (PERFORMANCE-AUDIT-2026-12-15.md §2, Lighthouse's
 * "353 KiB of unused JavaScript"). Almost none of it belongs to the first screen they see.
 *
 * So the rule is: **a screen is a chunk unless a stranger's first paint needs it.**
 *
 *   Landing          eager — it is the LCP route; deferring it would trade one download for one round trip
 *   everything else  lazy — every one of these is opened by tapping something, so the download can start
 *                    when the tap happens, and the shell stays on screen while it lands
 *
 * The shell (auth context, store, toast provider, error boundary) stays eager in `src/main.jsx`: it is
 * mounted for every route, and the error boundary has to exist before any chunk can fail.
 *
 * The correctness risk of this phase is a chunk that fails to arrive: a lazy route in a clinical app must
 * fail into a sentence, not a white screen. Two things cover that — `ErrorBoundary` already wraps the whole
 * app in `main.jsx` and catches a rejected import, and every route below sits inside a `Suspense` whose
 * fallback is the product's own spinner (`<Loading/>`), never a blank frame.
 */
import Landing from './pages/Landing.jsx';

/**
 * The store is a chunk, not part of the entry (1.93.0 — Phase 9).
 *
 * The data layer is 62 KB of source: indexes over patients, appointments, invoices and the day book,
 * with the offline mirror and the confirmed-write gateway behind it. Until 1.93.0 it was imported
 * statically here, so a stranger reading the marketing page downloaded and evaluated all of it — a page
 * with no clinic behind it — and that was most of the entry chunk's 77.0 KB gzipped.
 *
 * `loadShell()` is called during render for a route that has a clinic, so the fetch starts at the same
 * moment the old static import would have been parsed, and a workspace load pays a chunk that is
 * already cached after the first visit. The public pages never call it at all.
 */
let shellPromise = null;
const loadShell = () => (shellPromise ??= import('./lib/store-shell.jsx'));
const StoreShell = lazy(loadShell);

const Login = lazy(() => import('./pages/Login.jsx'));
const Signup = lazy(() => import('./pages/Signup.jsx'));
const ForgotPassword = lazy(() => import('./pages/ForgotPassword.jsx'));
const ResetPassword = lazy(() => import('./pages/ResetPassword.jsx'));
const Join = lazy(() => import('./pages/Join.jsx'));
const Onboarding = lazy(() => import('./pages/Onboarding.jsx'));
const Setup = lazy(() => import('./pages/Setup.jsx'));
const Privacy = lazy(() => import('./pages/Privacy.jsx'));
const Dashboard = lazy(() => import('./pages/Dashboard.jsx'));
const Queue = lazy(() => import('./pages/Queue.jsx'));
const Appointments = lazy(() => import('./pages/Appointments.jsx'));
const Patients = lazy(() => import('./pages/Patients.jsx'));
const PatientDetail = lazy(() => import('./pages/PatientDetail.jsx'));
const Consultations = lazy(() => import('./pages/Consultations.jsx'));
const ConsultationWorkspace = lazy(() => import('./pages/ConsultationWorkspace.jsx'));
const PatientWorkspace = lazy(() => import('./pages/PatientWorkspace.jsx'));
const InvoiceWorkspace = lazy(() => import('./pages/InvoiceWorkspace.jsx'));
const AppointmentWorkspace = lazy(() => import('./pages/AppointmentWorkspace.jsx'));
const TokenWorkspace = lazy(() => import('./pages/TokenWorkspace.jsx'));
const PatientHistory = lazy(() => import('./pages/PatientHistory.jsx'));
const Billing = lazy(() => import('./pages/Billing.jsx'));
const FollowUps = lazy(() => import('./pages/FollowUps.jsx'));
const DayClose = lazy(() => import('./pages/DayClose.jsx'));
const Team = lazy(() => import('./pages/Team.jsx'));
const Reports = lazy(() => import('./pages/Reports.jsx'));
const Settings = lazy(() => import('./pages/Settings.jsx'));
const Subscription = lazy(() => import('./pages/Subscription.jsx'));

/* The workspace shell — sidebar, tab bar, command palette, licence banner, and through `KitContext` the
 * react-aria components behind the kit. None of it exists on the marketing page, the auth screens or a
 * patient's booking link, so none of it is in their download. */
const AppLayout = lazy(() => import('./components/AppLayout.jsx'));
const KitProvider = lazy(() => import('./components/uikit/KitContext.jsx').then((m) => ({ default: m.KitProvider })));

const InvoiceView = lazy(() => import('./pages/InvoiceView.jsx'));
const PrescriptionView = lazy(() => import('./pages/PrescriptionView.jsx'));
const DayCloseReport = lazy(() => import('./pages/DayCloseReport.jsx'));
// The public booking pages are split out: they are the only screens an
// unauthenticated visitor can reach, and staff never need them in the app bundle.
const PublicBooking = lazy(() => import('./pages/PublicBooking.jsx'));
const BoardSpike = lazy(() => import('./pages/BoardSpike.jsx')); // spike branch only
const ListsPreview = lazy(() => import('./pages/ListsPreview.jsx')); // list redesign review route
const BookingManage = lazy(() => import('./pages/BookingManage.jsx'));
// The waiting room on a public link (schema 46): the same board the desk puts on the lounge
// TV, reduced to token numbers and rendered read-only.
const WaitingBoard = lazy(() => import('./pages/WaitingBoard.jsx'));

function ScrollToTop() {
  const { pathname } = useLocation();
  useEffect(() => { window.scrollTo({ top: 0, behavior: 'instant' }); }, [pathname]);
  return null;
}

/**
 * What the tab says. Every screen used to be called "myClinic — OPD Clinic Management Software", which
 * made a desk with six tabs open unreadable and made a screen reader announce the same sentence on every
 * navigation. `tabTitleFor` is the one place that decides; this effect is the one place that sets it.
 *
 * It runs on the pathname, not on render, so a poll or a save cannot rename the tab — and the comparison
 * before the assignment keeps it from touching `document.title` when nothing changed, which is what a
 * screen reader would otherwise re-announce.
 */
function DocumentTitle({ clinicName = '' }) {
  const { pathname } = useLocation();
  useEffect(() => {
    const next = tabTitleFor(pathname, clinicName);
    if (document.title !== next) document.title = next;
  }, [pathname, clinicName]);
  return null;
}

/** Inside the store, so the tab can name the clinic. Outside it, the page name alone. */
function WorkspaceTitle() {
  const store = useStore();
  return <DocumentTitle clinicName={store?.clinic?.name ?? ''} />;
}

function Loading({ label = 'Opening your clinic…' }) {
  return (
    <div style={{ minHeight: '100dvh', display: 'grid', placeItems: 'center', gap: 10, color: 'var(--muted)' }}>
      <div className="stack" style={{ alignItems: 'center', gap: 10 }}>
        <Spinner size={26} />
        <span className="small">{label}</span>
      </div>
    </div>
  );
}

/**
 * The boundary around a screen that may still be arriving.
 *
 * One per route, with the product's own spinner as the fallback — so a slow chunk looks like the app
 * thinking, not like the app broken. Inside the workspace the boundary that matters is the one around
 * `<Outlet/>` in `AppLayout`, which keeps the sidebar and the tab bar on screen while the page lands; this
 * one covers the routes that render without a shell (auth, onboarding, privacy, setup).
 */
function Page({ children, label = 'Opening your clinic…' }) {
  return <Suspense fallback={<Loading label={label} />}>{children}</Suspense>;
}

/** Blocks the app shell until clinic data is loaded (or sends to onboarding). */
function DataGate({ children }) {
  const store = useStore();
  const { user } = useAuth();
  if (!store.ready) return <Loading />;
  if (store.mode === 'live' && !user) return <Navigate to="/login" replace />;
  if (store.needsOnboarding) return <Navigate to="/onboarding" replace />;
  return children;
}

/**
 * A patient's link (`/#/book/<clinic>`, `/#/booking/<ref>`) is not part of the
 * staff workspace, so it must not wait for one.
 *
 * These three routes used to sit inside <StoreProvider> alongside the app, which
 * meant a stranger who opened a booking link at 9pm watched "Opening your clinic…"
 * while the clinic's whole workspace — patients, invoices, the diary — loaded (or
 * failed to) on their phone. They now render on their own, from the booking RPCs,
 * and nothing about the practice is fetched to show them.
 */
function PublicScreen() {
  return (
    <>
      <ScrollToTop />
      <DocumentTitle />
      <Suspense fallback={<Loading label="Opening the booking page…" />}>
        <Routes>
          <Route path="/book" element={<PublicBooking />} />
          <Route path="/book/:slug" element={<PublicBooking />} />
          {/* The waiting room is a route, not a mode: a tab can be sent to a patient, bookmarked,
              and reached with the back button. Both panel routes render the same page. */}
          <Route path="/book/:slug/waiting" element={<PublicBooking />} />
          <Route path="/booking/:ref" element={<BookingManage />} />
          {/* The marketing page's "Patient booking page" link. The same screen as `/book/:slug`, read
              from the demo workspace in this browser, with every write refused — so the one link that
              promises "this is what your patient sees" shows something instead of a refusal. */}
          <Route path="/sample/booking" element={<PublicBooking sample />} />
          <Route path="/board" element={<WaitingBoard />} />
          <Route path="/board/:slug" element={<WaitingBoard />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Suspense>
    </>
  );
}

/**
 * Every path a patient, not a member of staff, can open.
 *
 * The sample booking page (1.88.0) belongs here for a reason that is not cosmetic: everything outside this
 * list is mounted in the staff shell — a session, a store, a data gate — and `/sample/booking` has no
 * session to mount with. Left out, the route fell through to the catch-all and quietly redirected to the
 * marketing page, which is how a link that works in a demo build can answer with the wrong screen in the
 * deployed one. `tests/sample-booking.test.mjs` evaluates this pattern rather than trusting its spelling.
 */
const PUBLIC_SCREEN = /^\/(book(\/|$)|booking\/|board(\/|$)|sample(\/|$))/;

/**
 * Screens that need a clinic-less app shell, and therefore neither the store nor the data gate (1.93.0).
 *
 * These are the pages a stranger sees first: the marketing page (which is also the LCP route, and stays
 * eager for exactly that reason), its pricing anchor, and the notice at collection. None of them reads a
 * patient, an appointment or an invoice — `Landing.jsx` and `Privacy.jsx` do not call `useStore()` at all
 * — so none of them should wait for the module that can.
 *
 * The public booking screens are a sibling case with the same reasoning and their own comment above
 * `PublicScreen`: a patient opening a link at 9pm must not watch the clinic's workspace load.
 */
const STORE_FREE_SCREEN = /^\/($|pricing|privacy)$/;

export default function App() {
  const { pathname } = useLocation();
  if (PUBLIC_SCREEN.test(pathname)) return <PublicScreen />;
  if (STORE_FREE_SCREEN.test(pathname)) return <StoreFreeScreens />;
  // A staff route: start the store's chunk now, not when the boundary first renders. The promise is
  // memoised and `lazy()` has the same one, so this begins the download during this render rather than
  // one tick later, and nothing is fetched twice.
  loadShell();
  return <ClinicApp />;
}

/** The marketing page, its pricing anchor and the privacy notice — no store, no session, no gate. */
function StoreFreeScreens() {
  return (
    <>
      <ScrollToTop />
      <DocumentTitle />
      <Routes>
        <Route path="/" element={<Landing />} />
        <Route path="/pricing" element={<Landing anchor="pricing" />} />
        {/* The notice at collection (SEC-12): public, store-free, no session needed. */}
        <Route path="/privacy" element={<Page><Privacy /></Page>} />
      </Routes>
    </>
  );
}

function ClinicApp() {
  const { session, loading } = useAuth();
  if (loading) return <Loading />;

  return (
    <Page label="Opening your clinic…">
      <StoreShell session={session}>
        <ScrollToTop />
        <WorkspaceTitle />
        <Routes>
        <Route path="/login" element={<Page label="Opening the sign-in page…"><Login /></Page>} />
        <Route path="/signup" element={<Page label="Opening the sign-up page…"><Signup /></Page>} />
        <Route path="/forgot-password" element={<Page><ForgotPassword /></Page>} />
        <Route path="/reset-password" element={<Page><ResetPassword /></Page>} />
        {/* Where an emailed staff invitation lands (schema 43): the code is exchanged for a session before this
            renders, so the person sets a password they have never had and the claim happens with it. */}
        <Route path="/join" element={<Page label="Opening your invitation…"><Join /></Page>} />
        <Route path="/setup" element={<Page><Setup /></Page>} />
        <Route path="/onboarding" element={<Page><Onboarding /></Page>} />
        <Route path="/boardui-spike" element={<Page><BoardSpike /></Page>} />

        <Route path="/app" element={<Page><DataGate><KitProvider><AppLayout /></KitProvider></DataGate></Page>}>
          <Route index element={<Navigate to="/app/dashboard" replace />} />
          <Route path="dashboard" element={<Dashboard />} />
          <Route path="queue" element={<Queue />} />
          <Route path="queue/issue" element={<RequireCapability capability="appointment:token"><TokenWorkspace /></RequireCapability>} />
          <Route path="appointments" element={<Appointments />} />
          <Route path="appointments/new" element={<RequireCapability capability="appointment:write"><AppointmentWorkspace /></RequireCapability>} />
          <Route path="appointments/:id/edit" element={<RequireCapability capability="appointment:write"><AppointmentWorkspace /></RequireCapability>} />
          <Route path="patients" element={<Patients />} />
          <Route path="patients/new" element={<RequireCapability capability="patient:write"><PatientWorkspace /></RequireCapability>} />
          <Route path="patients/:id/edit" element={<RequireCapability capability="patient:write"><PatientWorkspace /></RequireCapability>} />
          <Route path="patients/:id/history" element={<RequireCapability capability="consultation:read"><PatientHistory /></RequireCapability>} />
          <Route path="patients/:id" element={<PatientDetail />} />
          <Route path="consultations" element={<RequireCapability capability="consultation:read"><Consultations /></RequireCapability>} />
          <Route path="consultations/new" element={<RequireCapability capability="consultation:write"><ConsultationWorkspace /></RequireCapability>} />
          <Route path="billing/new" element={<RequireCapability capability="invoice:create"><InvoiceWorkspace /></RequireCapability>} />
          <Route path="billing/:id/edit" element={<RequireCapability capability="invoice:create"><InvoiceWorkspace /></RequireCapability>} />
          <Route path="billing" element={<RequireCapability capability="invoice:read"><Billing /></RequireCapability>} />
          <Route path="day-close" element={<RequireCapability capability="day:close"><DayClose /></RequireCapability>} />
          <Route path="follow-ups" element={<RequireCapability capability="consultation:read"><FollowUps /></RequireCapability>} />
          <Route path="team" element={<RequireCapability capability="team:read"><Team /></RequireCapability>} />
          <Route path="reports" element={<RequireCapability capability="clinic:reports"><Reports /></RequireCapability>} />
          <Route path="subscription" element={<RequireCapability capability="clinic:settings"><Subscription /></RequireCapability>} />
          <Route path="settings" element={<Settings />} />
          <Route path="lists-preview" element={<ListsPreview />} />
        </Route>

        {/* The booking screens live in <PublicScreen>, outside this shell. */}

        {/* The printable views are routes of their own, so they carry the same
            capability as the screens that link to them. */}
        <Route path="/invoice/:id" element={<RequireCapability capability="invoice:read"><Suspense fallback={<Loading />}><InvoiceView /></Suspense></RequireCapability>} />
        <Route path="/prescription/:id" element={<RequireCapability capability="consultation:read"><Suspense fallback={<Loading />}><PrescriptionView /></Suspense></RequireCapability>} />
        {/* The day close sheet: the printable record of one day's takings, drawer and people. Same
            capability as the screen it prints, because a sheet of paper is the same data. */}
        <Route path="/day-close/:iso" element={<RequireCapability capability="day:close"><Suspense fallback={<Loading />}><DayCloseReport /></Suspense></RequireCapability>} />

        <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </StoreShell>
    </Page>
  );
}
