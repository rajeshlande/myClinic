import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import {
  ArrowRight, BarChart3, BellRing, CalendarCheck, Check, ChevronRight, CreditCard, FileText, LayoutDashboard, Lock, MessageSquare, MoonStar, ShieldCheck, Smartphone, Stethoscope, Sun, Users, WifiOff, Zap, Ticket, CloudOff, Languages, KeyRound, Send, Sunset, Menu, X, Plus, Minus,
} from 'lucide-react';
import { PLANS, formatMoney } from '../lib/logic.mjs';
import { useAuth } from '../lib/auth-context.jsx';
import { applyTheme, readTheme } from '../lib/theme.js';
import { Button, Badge } from '../components/ui.jsx';
import { APP_VERSION } from '../lib/version.js';
import { FOOTER_GROUPS, isCompact } from '../lib/responsive.mjs';
import { useLayout } from '../lib/use-layout.js';
import { planNeedsSales } from '../lib/plans.mjs';

const FEATURES = [
  { icon: Ticket, title: 'Token queue for walk-ins', body: 'The front desk taps once to issue the next token — no appointment, no patient record needed first. Doctors call numbers in order, and the lounge screen shows who is next.' },
  { icon: CloudOff, title: 'Offline support', body: 'After the app and its screens have loaded, supported changes can be queued on the device and synced when the connection returns. Conflicts are surfaced for review.' },
  { icon: KeyRound, title: 'Roles that hold', body: 'Owner, doctor and front desk each see only what they run — enforced by row-level security in Postgres, not just hidden buttons. Front desk collects money; only owners void a paid bill.' },
  { icon: Languages, title: 'Prescriptions in 10 languages', body: 'Print directions in Hindi, Marathi, Tamil, Bengali and more, with medicine names left in English so the chemist reads exactly what you wrote.' },
  { icon: CalendarCheck, title: 'Appointments & booking', body: 'Slot-based booking per doctor. Booked patients and walk-ins share one queue, so the doctor sees a single ordered list instead of two registers.' },
  { icon: Users, title: 'Patient records', body: 'One chart per patient: demographics, allergies, chronic tags, prescriptions and every visit — searchable by name, phone or patient ID.' },
  { icon: Stethoscope, title: 'Consultations & prescriptions', body: 'Structured vitals, examination notes, diagnoses and a printable prescription in seconds. Last visit always visible for context.' },
  { icon: CreditCard, title: 'Billing & payments', body: 'Consultation, procedures and diagnostics on one GST-ready invoice. Part payments, UPI/card/insurance, and outstanding dues tracked per patient.' },
  { icon: Sunset, title: 'Close the day, not a notebook', body: 'Count the drawer against what the day actually collected, split by cash, UPI and card. Close the day and the figures freeze as a snapshot, so the sheet you printed at 9pm still agrees with the app tomorrow.' },
  { icon: BellRing, title: 'Follow-ups & recalls', body: 'Every consultation sets a follow-up date. myClinic surfaces who is due today and who has gone quiet, so patients come back.' },
  { icon: Send, title: 'Reminders with a paper trail', body: 'One privacy-safe message per patient — tomorrow\'s appointment, a recall, or a bill owed for a week — with WhatsApp and copy actions. The send log records what was actually sent, so nobody is chased twice.' },
  { icon: BarChart3, title: 'Reports that matter', body: 'Daily collection, monthly revenue vs footfall, payer mix, average ticket and doctor-wise performance — no spreadsheet exports needed.' },
];

const WORKFLOW = [
  { step: '01', title: 'Front desk books the slot', body: 'Search for a patient or register a new one, then choose an available slot for the doctor.' },
  { step: '02', title: 'Doctor sees the chart', body: 'Check in, then open the consultation with vitals, last visit, allergies and diagnoses already in view.' },
  { step: '03', title: 'Reception collects payment', body: 'The fee is pre-filled from the visit type and doctor. Raise the invoice, take a part payment, print or WhatsApp it.' },
  { step: '04', title: 'Follow-up comes back', body: 'A follow-up date is set during the consult and appears on the recall list exactly when it is due.' },
];

export default function Landing({ anchor }) {
  const navigate = useNavigate();
  const { configured } = useAuth();
  const [theme, setTheme] = useState(readTheme());
  const [menuOpen, setMenuOpen] = useState(false);
  const [planTab, setPlanTab] = useState(0);
  const layout = useLayout();
  const compact = isCompact(layout);

  // A phone menu that stays open across a scroll or an Escape press is a trap.
  useEffect(() => {
    if (!menuOpen) return;
    const close = (e) => { if (e.key === 'Escape') setMenuOpen(false); };
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [menuOpen]);

  useEffect(() => {
    if (!compact) setMenuOpen(false);
  }, [compact]);

  useEffect(() => {
    if (anchor === 'pricing') {
      const el = document.getElementById('pricing');
      if (el) setTimeout(() => el.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60);
    }
  }, [anchor]);

  // The marketing page has exactly one way into the demo workspace: the footer's
  // "Open Demo" button. Everything else on this page is the product — plans, sign
  // up, the deployment guide — so a visitor never lands in sample data by accident.
  //
  // It always goes to the workspace, whether or not this deployment is configured.
  // On a live build a signed-out visitor has no session, so the store runs in demo
  // mode against localStorage and the shell labels the screen "Demo data" — sending
  // them to /login instead means the published site has a demo door that opens onto
  // a sign-in form. "Sign in" is the button for signing in.
  const enterDemo = () => navigate('/app/dashboard');
  const startFree = () => navigate(configured ? '/signup' : '/pricing');

  return (
    <div className="marketing">
      <nav className="mk-nav">
        <Link to="/" className="brand" style={{ padding: 0, textDecoration: 'none', color: 'inherit' }}>
          <span className="brand-mark"><Stethoscope size={19} strokeWidth={2.3} /></span>
          <div>
            <div className="brand-name">myClinic</div>
            <div className="brand-sub">OPD management</div>
          </div>
        </Link>
        <div className="mk-links">
          <a href="#features">Features</a>
          <a href="#workflow">How it works</a>
          <a href="#pricing">Pricing</a>
          <a href="#security">Security</a>
        </div>
        <div className="spacer" />
        <button className="icon-btn plain" aria-label="Toggle theme" onClick={() => { const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'; applyTheme(next); setTheme(next); }}>
          {theme === 'dark' || document.documentElement.dataset.theme === 'dark' ? <Sun size={17} /> : <MoonStar size={17} />}
        </button>
        <Button variant="ghost" className="mk-signin" onClick={() => navigate('/login')}>Sign in</Button>
        <Button variant="primary" onClick={() => navigate('/signup')}>Start free</Button>
        <button
          type="button"
          className="mk-menu-btn"
          aria-label={menuOpen ? 'Close menu' : 'Open menu'}
          aria-expanded={menuOpen}
          aria-controls="mk-menu"
          onClick={() => setMenuOpen((v) => !v)}
        >
          {menuOpen ? <X size={18} /> : <Menu size={18} />}
        </button>

        {menuOpen ? (
          <div className="mk-menu" id="mk-menu">
            {[
              ['#features', 'Features'],
              ['#workflow', 'How it works'],
              ['#pricing', 'Pricing'],
              ['#security', 'Security'],
            ].map(([href, label]) => (
              <a key={href} href={href} onClick={() => setMenuOpen(false)}>{label}</a>
            ))}
            <Link to="/setup" onClick={() => setMenuOpen(false)}>Deployment guide</Link>
            <Link to="/book/sunrise-multispecialty" onClick={() => setMenuOpen(false)}>Patient booking page</Link>
          </div>
        ) : null}
      </nav>

      <header className="mk-hero">
        <div className="stack" style={{ gap: 20 }}>
          <span className="eyebrow">OPD, end to end</span>
          <h1 className="mk-h1">Your clinic day, from first token to signed prescription</h1>
          <p className="mk-sub">
            Appointments, walk-in queues, consultations, prescriptions and billing in one workspace
            for the front desk and the doctor. The prescription on this page is one it printed.
          </p>
          <div className="mk-cta">
            <Button variant="primary" size="lg" icon={ArrowRight} onClick={startFree}>
              {configured ? 'Start free' : 'See plans & pricing'}
            </Button>
          </div>
        </div>

        <PrescriptionCrop />
      </header>

      {/* Five labels, not ten. The strip used to list every module, which is what the six cards
          below are for — reading it top to bottom was reading the same list twice. What stays is
          what a front desk cannot infer from "clinic software": the parts that change the day. */}
      <div className="mk-strip" role="region" aria-label="Product features" tabIndex={0}>
        {['Token queue', 'Offline PWA', 'Waiting-room screen', 'GST invoices', 'Installable app'].map((chip) => (
          <span key={chip} className="mk-feature-label">{chip}</span>
        ))}
      </div>

      <section className="mk-section" id="features">
        <div className="stack" style={{ gap: 8, marginBottom: 24, maxWidth: 640 }}>
          <span className="eyebrow">The platform</span>
          <h2 style={{ fontSize: 'clamp(1.5rem, 1.1rem + 1.4vw, 2.1rem)' }}>One clinic, from the first token to the closed day</h2>
          <p className="muted">Every module talks to the others. A booking becomes a consultation, a consultation becomes an invoice, an invoice becomes a follow-up — and the day closes with the drawer counted.</p>
        </div>
        <div className={`mk-cards${compact ? ' compact' : ''}`}>
          {FEATURES.map((f) => (
            <FeatureCard key={f.title} feature={f} compact={compact} />
          ))}
        </div>
      </section>

      <section className="mk-section" id="workflow" style={{ paddingTop: 0 }}>
        <div className="grid two" style={{ gap: 28, alignItems: 'start' }}>
          <div className="stack" style={{ gap: 18 }}>
            <span className="eyebrow">One afternoon, one clinic</span>
            <h2 style={{ fontSize: 'clamp(1.4rem, 1.1rem + 1vw, 1.9rem)' }}>From the door to the follow-up in four steps</h2>
            <div className="timeline" style={{ marginTop: 6 }}>
              {WORKFLOW.map((w) => (
                <div className="timeline-item" key={w.step}>
                  <span className="timeline-dot" />
                  <div>
                    <div className="row" style={{ gap: 8, marginBottom: 3 }}>
                      <span className="badge brand">{w.step}</span>
                      <strong style={{ fontSize: '0.94rem' }}>{w.title}</strong>
                    </div>
                    <p className="small muted">{w.body}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
          <div className="card pad feature">
            <div className="stack" style={{ gap: 14 }}>
              <div className="row"><span className="kpi-icon" style={{ background: 'var(--brand-500)', color: '#fff' }}><Zap size={16} /></span><strong>What changes on day one</strong></div>
              {[
                ['Walk-ins get a number in one tap', 'Tokens restart daily, per doctor, in order.'],
                ['Front desk stops double-booking', 'Slots are enforced per doctor, per day.'],
                ['Doctors stop asking “what did we give last time?”', 'The full chart loads with the appointment.'],
                ['Collections reconcile themselves', 'Every invoice records who paid, how and when.'],
                ['Recalls happen on time', 'A follow-up date is set inside the consultation.'],
                ['You see the month as it happens', 'Revenue, footfall and dues update live.'],
              ].map(([title, body]) => (
                <div className="row" key={title} style={{ alignItems: 'flex-start', gap: 9 }}>
                  <span style={{ marginTop: 2, color: 'var(--success)' }}><Check size={15} strokeWidth={3} /></span>
                  <div>
                    <div className="small strong">{title}</div>
                    <div className="tiny muted">{body}</div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      <section className="mk-section" id="pricing" style={{ paddingTop: 0 }}>
        <div className="stack" style={{ gap: 8, marginBottom: 22, maxWidth: 620 }}>
          <span className="eyebrow">Pricing</span>
          <h2 style={{ fontSize: 'clamp(1.5rem, 1.1rem + 1.4vw, 2.1rem)' }}>Priced per clinic, not per patient</h2>
          <p className="muted">Start on Solo. Move up when you add a second doctor or a second branch. Annual billing saves two months.</p>
        </div>
        {compact ? (
          <div className="mk-plan-tabs" role="tablist" aria-label="Plans">
            {PLANS.map((plan, i) => (
              <button
                key={plan.id}
                type="button"
                role="tab"
                aria-selected={i === Math.min(planTab, PLANS.length - 1)}
                className={i === Math.min(planTab, PLANS.length - 1) ? 'on' : ''}
                onClick={() => setPlanTab(i)}
              >
                {plan.name}
              </button>
            ))}
          </div>
        ) : null}
        <div className="mk-cards" style={{ gridTemplateColumns: compact ? 'minmax(0, 1fr)' : 'repeat(auto-fit, minmax(262px, 1fr))' }}>
          {(compact ? PLANS.filter((_, i) => i === Math.min(planTab, PLANS.length - 1)) : PLANS).map((plan) => (
            <article key={plan.id} className={`price-card ${plan.popular ? 'popular' : ''}`}>
              {plan.popular ? <span className="badge brand" style={{ position: 'absolute', top: -11, left: 20 }}>Most chosen</span> : null}
              <div>
                <h3>{plan.name}</h3>
                <p className="tiny muted">{plan.tagline}</p>
              </div>
              <div className="row" style={{ alignItems: 'baseline', gap: 6 }}>
                <span className="price-amount">{formatMoney(plan.price_paise)}</span>
                <span className="tiny muted">/ month</span>
              </div>
              <Badge tone="neutral">{plan.limits}</Badge>
              <ul>
                {plan.features.map((f) => <li key={f}><Check size={13} strokeWidth={3} /> {f}</li>)}
              </ul>
              <Button variant={plan.popular ? 'primary' : 'subtle'} block onClick={() => navigate(configured ? '/signup' : '/setup')}>
                {configured ? (planNeedsSales(plan.id) ? 'Talk to us' : 'Start 14-day trial') : 'Connect a project'}
              </Button>
            </article>
          ))}
        </div>
        <p className="tiny faint" style={{ marginTop: 14 }}>Prices exclude GST. Clinic data stays yours — export everything as CSV at any time, on any plan.</p>
      </section>

      <section className="mk-section" id="security" style={{ paddingTop: 0 }}>
        <div className="grid three">
          {[
            { icon: ShieldCheck, title: 'Your clinic is isolated', body: 'Every row belongs to a clinic and is protected by row-level security. A second clinic can never query your patients, even with a crafted request.' },
            { icon: Lock, title: 'No PHI in the URL', body: 'Patients, notes and invoices live behind authenticated sessions. Sample data is fictional and clearly labelled.' },
            { icon: WifiOff, title: 'Offline-friendly shell', body: 'The service worker caches the app shell for use after it has loaded. Offline access depends on what has been cached.' },
            { icon: Smartphone, title: 'Installable everywhere', body: 'Add myClinic to the home screen on Android, iOS, or a clinic tablet. Works in portrait at the reception desk.' },
            { icon: MessageSquare, title: 'Reminders that respect privacy', body: 'Reminder templates carry the time and doctor only — never the diagnosis.' },
            { icon: FileText, title: 'Audit-friendly records', body: 'Immutable invoice numbers, GST lines and created/updated timestamps on every clinical record.' },
          ].map((item) => (
            <div className="mk-card" key={item.title}>
              <span className="ic"><item.icon size={18} /></span>
              <h3>{item.title}</h3>
              <p className="small muted">{item.body}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="mk-section" style={{ paddingTop: 0 }}>
        <div className="mk-final card pad">
          <div className="stack" style={{ gap: 8 }}>
            <h2 style={{ color: '#fff', fontSize: 'clamp(1.3rem, 1rem + 1vw, 1.8rem)' }}>Tomorrow morning starts here</h2>
            <p style={{ color: 'rgba(255,255,255,0.78)', maxWidth: '56ch' }} className="small">
              Register a walk-in, issue a token, write the note, raise the bill and close the day — the whole path on one screen. The demo in the footer is loaded with six months of fictional patients if you would rather look first.
            </p>
          </div>
          <div className="row wrap" style={{ gap: 8 }}>
            <Button size="lg" onClick={() => navigate(configured ? '/signup' : '/pricing')} icon={ArrowRight} style={{ background: '#fff', color: '#08403c', borderColor: 'transparent' }}>
              {configured ? 'Start free' : 'See plans'}
            </Button>
            <Button size="lg" variant="ghost" style={{ color: '#fff' }} onClick={() => navigate('/setup')} icon={ChevronRight}>Connect Supabase</Button>
          </div>
        </div>
      </section>

      <footer className="mk-footer">
        <div className="mk-footer-inner">
          <div className="mk-footer-brand">
            <div className="row" style={{ gap: 9 }}>
              <span className="brand-mark" style={{ width: 32, height: 32, borderRadius: 5 }}><Stethoscope size={16} /></span>
              <div>
                <div className="brand-name">myClinic</div>
                <div className="tiny faint">OPD management software</div>
              </div>
            </div>
            <p className="small muted mk-footer-pitch">
              Appointments, token queues, patient records, billing and follow-ups — for a single-doctor
              OPD or a multi-branch group. Built for a clinic desk, not a boardroom.
            </p>
            <div className="row wrap" style={{ gap: 8 }}>
              <Button size="sm" variant="primary" icon={LayoutDashboard} onClick={enterDemo}>Open Demo</Button>
            </div>
          </div>

          <nav className="mk-footer-links" aria-label="Footer">
            {FOOTER_GROUPS.map((group) => (
              <div className="mk-footer-col" key={group.title}>
                <h3>{group.title}</h3>
                {group.links.map((link) => (link.href
                  ? <a key={link.label} href={link.href}>{link.label}</a>
                  : <Link key={link.label} to={link.to}>{link.label}</Link>
                ))}
              </div>
            ))}
          </nav>
        </div>

        <div className="mk-footer-bar">
          <span>© {new Date().getFullYear()} myClinic · OPD management software</span>
          <span className="mk-footer-ver">v{APP_VERSION}</span>
          <span className="spacer" />
          <span className="tiny faint">Made for Indian OPDs · GST-ready · Offline support</span>
        </div>
      </footer>
    </div>
  );
}

/**
 * A feature is a card on a desk and a collapsed row on a phone: twelve bodies
 * of copy is a lot of scrolling when the screen is 390px wide.
 */
function FeatureCard({ feature, compact }) {
  const [open, setOpen] = useState(false);
  const Icon = feature.icon;

  if (!compact) {
    return (
      <article className="mk-card">
        <span className="ic"><Icon size={18} /></span>
        <h3>{feature.title}</h3>
        <p className="small muted">{feature.body}</p>
      </article>
    );
  }

  return (
    <article className={`mk-card mk-card-fold${open ? ' open' : ''}`}>
      <button type="button" className="mk-card-head" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        <span className="ic"><Icon size={17} /></span>
        <span className="mk-card-title">{feature.title}</span>
        <span className="mk-card-chev" aria-hidden="true">{open ? <Minus size={16} /> : <Plus size={16} />}</span>
      </button>
      {open ? <p className="small muted mk-card-body">{feature.body}</p> : null}
    </article>
  );
}

/* Direction B, chosen 2026-12-14. The hero shows the product rather than a drawing of it: a
   prescription laid out exactly as the app prints one, and clipped by the frame so it reads as a
   document on a desk rather than a screenshot of software. It is real markup, not an image, so it
   stays sharp at any width, follows the theme, and can be read by a test. The patient is
   fictional and the sheet is marked aria-hidden, because a screen reader announcing invented
   clinical data is the one thing a decorative mock must not do. */
function PrescriptionCrop() {
  const LINES = [
    ['Tab. Paracetamol 650 mg', 'after food', '1-1-1', '3 d'],
    ['Syr. Dextromethorphan', 'at night', '0-0-1', '5 d'],
    ['Steam inhalation', 'twice daily', '', '5 d'],
  ];
  return (
    <figure className="rx-crop-fig">
      <div className="rx-crop" role="img" aria-label="A prescription printed by myClinic: three medicines with directions, signed by the doctor">
        <div className="rx-crop-sheet" aria-hidden="true">
          <div className="rx-crop-head">
            <div>
              <div className="rx-crop-clinic">Sunrise Clinic</div>
              <div className="rx-crop-kind">OPD · consultation</div>
            </div>
            <div className="rx-crop-token">
              <span className="tiny muted">Token</span>
              <b className="mono">17</b>
            </div>
          </div>

          <div className="rx-crop-doctor">
            <b>Dr. A. Kulkarni</b>
            <span className="tiny muted">MBBS, MD · Reg. 2011/44821</span>
          </div>

          <div className="rx-crop-meta">
            {[['Name', 'M. J.'], ['Age / Sex', '34 / F'], ['Date', '14 Dec 2026']].map(([k, v]) => (
              <div key={k}><span className="tiny muted">{k}</span><b className="small">{v}</b></div>
            ))}
          </div>

          <div className="rx-crop-complaint">
            <span className="tiny muted">Complaint</span>
            <b className="small">Fever 3 days, dry cough</b>
          </div>

          <div className="rx-crop-rx">
            <span className="rx-crop-mark">℞</span>
            {LINES.map(([drug, when, dose, days], i) => (
              <div className="rx-crop-line" key={drug}>
                <span className="rx-crop-n mono">{i + 1}</span>
                <div>
                  <b className="small">{drug}</b>
                  <span className="tiny muted">{[when, dose, days].filter(Boolean).join(' · ')}</span>
                </div>
              </div>
            ))}
          </div>

          <div className="rx-crop-sign">
            <span className="rx-crop-name">A. Kulkarni</span>
            <span className="tiny muted">Signed · 10:41</span>
          </div>
        </div>
      </div>
      <figcaption className="rx-crop-cap tiny muted">
        The sheet myClinic prints · sample data, fictional patient
      </figcaption>
    </figure>
  );
}
