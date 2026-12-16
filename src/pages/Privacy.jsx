/**
 * The privacy notice at collection (SEC-12).
 *
 * A page, not a paragraph in a footer. The audit's finding was that the public booking form
 * asked for a name, a phone number and a reason for the visit — clinical information — behind
 * one sentence: *"By confirming you agree to be contacted about this appointment."* Under
 * DPDP 2023 that is a notice that states neither purpose, nor retention, nor rights.
 *
 * The wording is deliberately concrete: what is collected, why, for how long, who else sees
 * it, and what a person can ask for. It also says the thing most notices leave out — that the
 * *clinic* is the data fiduciary and this software is the tool it runs on, because that
 * decides who a patient writes to.
 *
 * Static markup on purpose: this page must render with no store, no session and no network.
 */
import { Link } from 'react-router';
import { ArrowLeft, Building2, Database, FileClock, FileCode2, Lock, Mail, ShieldCheck, Users } from 'lucide-react';

const COLLECTED = [
  ['Who you are and how to reach you', 'Name, phone number, and optionally email, date of birth, sex, address and blood group.'],
  ['Why you are coming in', 'The complaint or reason you type when booking. This is health information, and it is the most sensitive thing on the form.'],
  ['What happens at the clinic', 'Notes, prescriptions, investigations and bills that the clinic records during and after your visit.'],
  ['Who else is on the record, for a child', 'A parent or guardian’s name, relationship and phone number, because consent for a patient under 18 is given by them.'],
  ['What the software records about its own use', 'Who created or changed a record and when, and each time a patient’s chart is opened. This exists so the clinic can answer "who wrote this" — it is not used to profile you.'],
  ['How fast the software runs on the clinic’s device', 'The software measures its own speed: three numbers per page load (how long the main content took to appear, how long a tap took to respond, and how much the screen jumped), the screen by name — “patients”, never which patient — and the version. It stays on that device, it is capped at the last 120 page loads and 14 days, and nobody receives it.'],
];

const PURPOSES = [
  'To book, move and remind you about an appointment.',
  'To keep the medical record your doctor writes, and to give it back to you or to another doctor when you ask.',
  'To bill you and to keep the accounts the clinic is required to keep.',
  'To run the clinic — staffing, queue, follow-ups — without sharing your record with anyone outside it.',
];

const NOT_DONE = [
  'No advertising, no sale of data, no sharing with a data broker.',
  'No analytics or tracking scripts anywhere, and no measurement ever leaves a device: the speed numbers above are kept in the browser and sent nowhere, by any route.',
  'No clinical record is cached in the browser beyond the working day (12 hours), and sign-out wipes it.',
];

export default function Privacy() {
  return (
    <div className="auth-shell" style={{ display: 'block', padding: '32px 20px 64px' }}>
      <article className="stack" style={{ gap: 22, maxWidth: 760, margin: '0 auto' }}>
        <div className="row" style={{ gap: 10 }}>
          <Link to="/" className="row small" style={{ gap: 6 }}><ArrowLeft size={14} /> Back</Link>
        </div>

        <header className="stack" style={{ gap: 8 }}>
          <span className="row" style={{ gap: 8, color: 'var(--brand-600, var(--brand-500))' }}>
            <Lock size={16} /> <span className="eyebrow">Privacy notice</span>
          </span>
          <h1 className="h2" style={{ margin: 0 }}>What this clinic records, and why</h1>
          <p className="small muted" style={{ margin: 0 }}>
            Written for a patient, not a lawyer. It applies to the clinic’s booking page, to the
            clinic’s front desk, and to the visit itself. Last updated with this release.
          </p>
        </header>

        <section className="stack" style={{ gap: 8 }}>
          <h2 className="h4 row" style={{ gap: 8, margin: 0 }}><Building2 size={16} /> Who is responsible</h2>
          <p className="small muted" style={{ margin: 0 }}>
            The <strong>clinic</strong> is the data fiduciary: it decides what is recorded and who may
            see it. myClinic is the software the clinic runs on — it stores the record in the
            clinic’s own database and does not read it. If you want a copy of your record, a
            correction, or it deleted, ask the clinic.
          </p>
        </section>

        <section className="stack" style={{ gap: 10 }}>
          <h2 className="h4 row" style={{ gap: 8, margin: 0 }}><Database size={16} /> What is collected</h2>
          <ul className="stack" style={{ gap: 8, margin: 0, paddingLeft: 18 }}>
            {COLLECTED.map(([what, detail]) => (
              <li key={what} className="small">
                <strong>{what}.</strong> <span className="muted">{detail}</span>
              </li>
            ))}
          </ul>
        </section>

        <section className="stack" style={{ gap: 10 }}>
          <h2 className="h4 row" style={{ gap: 8, margin: 0 }}><ShieldCheck size={16} /> What it is used for</h2>
          <ul className="stack" style={{ gap: 6, margin: 0, paddingLeft: 18 }}>
            {PURPOSES.map((line) => <li key={line} className="small muted">{line}</li>)}
          </ul>
          <p className="small muted" style={{ margin: 0 }}>And what is <strong>not</strong> done with it:</p>
          <ul className="stack" style={{ gap: 6, margin: 0, paddingLeft: 18 }}>
            {NOT_DONE.map((line) => <li key={line} className="small muted">{line}</li>)}
          </ul>
        </section>

        <section className="stack" style={{ gap: 8 }}>
          <h2 className="h4 row" style={{ gap: 8, margin: 0 }}><FileClock size={16} /> How long it is kept</h2>
          <p className="small muted" style={{ margin: 0 }}>
            Medical records are kept for the period the clinic is required to keep them — a
            minimum of <strong>three years</strong> from the last visit for an adult, and until the
            patient turns <strong>21</strong> for a child (or three years after the last visit,
            whichever is longer). Bills and the accounts that go with them are kept for the
            statutory period. Booking enquiries that never became a visit are removed after
            twelve months. When the retention period ends, the record is anonymised or deleted —
            and a record cannot be deleted while it is still inside its retention period, even if
            you ask, because the clinic’s obligation to keep it outlives your request. You can
            always ask for a copy.
          </p>
        </section>

        <section className="stack" style={{ gap: 8 }}>
          <h2 className="h4 row" style={{ gap: 8, margin: 0 }}><Users size={16} /> Who else sees it</h2>
          <ul className="stack" style={{ gap: 6, margin: 0, paddingLeft: 18 }}>
            <li className="small muted">
              Clinic staff, in the seats the clinic gives them: a doctor sees clinical notes, the
              front desk sees registration, appointments and bills, and only an owner can read the
              activity log.
            </li>
            <li className="small muted">
              The clinic’s database provider (Supabase), which hosts the record, and — only for a
              licence check — the clinic’s subscription service, which receives the owner’s email
              address and a device identifier. No patient data is sent to it.
            </li>
            <li className="small muted">
              Nobody else, unless the clinic is legally required to disclose it.
            </li>
          </ul>
        </section>

        <section className="stack" style={{ gap: 8 }}>
          <h2 className="h4 row" style={{ gap: 8, margin: 0 }}><Mail size={16} /> What you can ask for</h2>
          <p className="small muted" style={{ margin: 0 }}>
            Ask the clinic for a copy of your record (they can export it as a file), for a
            correction, for your consent for messages to be withdrawn, or for the record to be
            deleted once retention allows. The clinic answers within <strong>30 days</strong>. If
            you are not satisfied, you can complain to the Data Protection Board of India.
          </p>
          <p className="small muted" style={{ margin: 0 }}>
            If you are under 18, a parent or guardian gives consent for you, and the clinic records
            who they are and how to reach them.
          </p>
        </section>

        <section className="stack" style={{ gap: 8 }}>
          <h2 className="h4 row" style={{ gap: 8, margin: 0 }}><FileCode2 size={16} /> What this runs on</h2>
          <p className="small muted" style={{ margin: 0 }}>
            The software is built on open-source work — React, the Inter and Manrope typefaces,
            the icon sets, the QR encoder — under licences that require their notices to travel
            with the copy. They do: the complete list, with each package’s copyright line and
            licence text, is served beside the app.
          </p>
          <p className="small" style={{ margin: 0 }}>
            <a href={`${import.meta.env.BASE_URL}THIRD-PARTY-NOTICES.txt`} target="_blank" rel="noreferrer">
              Open the third-party notices
            </a>
            <span className="muted"> · Icons by Remix Icon (remixicon.com)</span>
          </p>
        </section>

        <p className="tiny faint" style={{ margin: 0 }}>
          This notice describes what the software collects. The clinic adds its own name and
          contact details, and must tell you if it changes anything here —{' '}
          <Link to="/book">go back to booking</Link>.
        </p>
      </article>
    </div>
  );
}
