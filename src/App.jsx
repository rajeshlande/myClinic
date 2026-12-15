import { Suspense, lazy, useEffect } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router';
import { useAuth } from './lib/auth-context.jsx';
import { StoreProvider, useStore } from './lib/store.jsx';
import { tabTitleFor } from './lib/page-title.mjs';
import { Spinner } from './components/ui.jsx';
import { RequireCapability } from './components/RequireCapability.jsx';

import Landing from './pages/Landing.jsx';
import Login from './pages/Login.jsx';
import Signup from './pages/Signup.jsx';
import ForgotPassword from './pages/ForgotPassword.jsx';
import ResetPassword from './pages/ResetPassword.jsx';
import Join from './pages/Join.jsx';
import Onboarding from './pages/Onboarding.jsx';
import Setup from './pages/Setup.jsx';
import Privacy from './pages/Privacy.jsx';
import AppLayout from './components/AppLayout.jsx';
import { KitProvider } from './components/uikit/KitContext.jsx';
import Dashboard from './pages/Dashboard.jsx';
import Queue from './pages/Queue.jsx';
import Appointments from './pages/Appointments.jsx';
import Patients from './pages/Patients.jsx';
import PatientDetail from './pages/PatientDetail.jsx';
import Consultations from './pages/Consultations.jsx';
import ConsultationWorkspace from './pages/ConsultationWorkspace.jsx';
import PatientWorkspace from './pages/PatientWorkspace.jsx';
import InvoiceWorkspace from './pages/InvoiceWorkspace.jsx';
import AppointmentWorkspace from './pages/AppointmentWorkspace.jsx';
import TokenWorkspace from './pages/TokenWorkspace.jsx';
import PatientHistory from './pages/PatientHistory.jsx';
import Billing from './pages/Billing.jsx';
import FollowUps from './pages/FollowUps.jsx';
import DayClose from './pages/DayClose.jsx';
import Team from './pages/Team.jsx';
import Reports from './pages/Reports.jsx';
import Settings from './pages/Settings.jsx';
import Subscription from './pages/Subscription.jsx';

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

export default function App() {
  const { pathname } = useLocation();
  if (PUBLIC_SCREEN.test(pathname)) return <PublicScreen />;
  return <ClinicApp />;
}

function ClinicApp() {
  const { session, loading } = useAuth();
  if (loading) return <Loading />;

  return (
    <StoreProvider session={session}>
      <ScrollToTop />
      <WorkspaceTitle />
      <Routes>
        <Route path="/" element={<Landing />} />
        <Route path="/pricing" element={<Landing anchor="pricing" />} />
        <Route path="/login" element={<Login />} />
        <Route path="/signup" element={<Signup />} />
        <Route path="/forgot-password" element={<ForgotPassword />} />
        <Route path="/reset-password" element={<ResetPassword />} />
        {/* Where an emailed staff invitation lands (schema 43): the code is exchanged for a session before this
            renders, so the person sets a password they have never had and the claim happens with it. */}
        <Route path="/join" element={<Join />} />
        <Route path="/setup" element={<Setup />} />
        {/* The notice at collection (SEC-12): public, store-free, no session needed. */}
        <Route path="/privacy" element={<Privacy />} />
        <Route path="/onboarding" element={<Onboarding />} />
        <Route path="/boardui-spike" element={<BoardSpike />} />

        <Route path="/app" element={<DataGate><KitProvider><AppLayout /></KitProvider></DataGate>}>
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
    </StoreProvider>
  );
}
