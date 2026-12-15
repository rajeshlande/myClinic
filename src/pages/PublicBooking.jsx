import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router';
import {
  AlertCircle, ArrowLeft, ArrowRight, CalendarDays, Check, CheckCircle2, Clock, Copy,
  MapPin, MessageSquare, Phone, Ticket,
} from 'lucide-react';
import { useToast, Button, Field, Input, Spinner, Textarea } from '../components/ui.jsx';
import QueueToken from '../components/QueueToken.jsx';
import PublicTabs from '../components/PublicTabs.jsx';
import WaitingRoomTab from '../components/WaitingRoomTab.jsx';
import { formatMoney, initials } from '../lib/logic.mjs';
import {
  availabilityByDay, BOOKING_HORIZON_DAYS, BOOKING_SLUG_FALLBACK, bookingApi, bookingDays, cleanRef, dayLabel, groupedSlots, isBookingRef, rememberBookingPhone, SAMPLE_SLUG, sampleBookingApi, slotLabel, slotsForDay, validateBooking, whatsappShare,
} from '../lib/public-booking.mjs';

/**
 * /book/:slug — the only screen in the product that works without an account.
 *
 * Deliberately store-free: it talks to the booking API (demo workspace or the
 * security-definer RPCs) and never loads the clinic's workspace, so nothing about
 * the practice leaks into a page a stranger can open.
 */
export default function PublicBooking({ sample = false } = {}) {
  const { slug: routeSlug } = useParams();
  // One page, two sources. `sample` is the marketing page's own link (`/sample/booking`): the same screen,
  // read from the demo workspace in this browser, with every write refused. It is a prop rather than a
  // query parameter on purpose — the address a real patient is sent must never be able to become a sample.
  const api = sample ? sampleBookingApi : bookingApi;
  const location = useLocation();
  // Two panels, one page: `/book/<slug>` is the diary, `/book/<slug>/waiting` is the room. Both
  // panels are rendered and one is hidden, which is what makes the `tablist` in PublicTabs a real
  // one rather than two links in a row — see the comment there.
  const tab = /\/waiting\/?$/.test(location.pathname) ? 'waiting' : 'book';
  // `/#/book` with nothing after it is a truncated link, not a reason to show the
  // sample clinic — a real clinic's owner clicking "Open" on a clinic that has no
  // address used to land on the *demo* clinic's page and believe it was theirs.
  const [slug, setSlug] = useState(routeSlug ?? '');
  const toast = useToast();
  const navigate = useNavigate();

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [profile, setProfile] = useState(null);
  const [doctorId, setDoctorId] = useState(null);
  const [busy, setBusy] = useState([]);
  const [busyLoading, setBusyLoading] = useState(false);
  const [dayIso, setDayIso] = useState(null);
  const [time, setTime] = useState(null);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [reason, setReason] = useState('');
  const [errors, setErrors] = useState({});
  const [submitting, setSubmitting] = useState(false);
  const [confirmed, setConfirmed] = useState(null);
  const [refLookup, setRefLookup] = useState('');
  // The page replaces itself wholesale on three transitions (opening → form → confirmed → back
  // to the form). Without moving focus, a keyboard or screen-reader visitor keeps a focus ring on
  // a button that no longer exists, and hears nothing about the screen they are now on.
  const headingRef = useRef(null);
  // One id per page visit: a retried submit is the same device asking again, which
  // is how the reference is recovered. A different device gets a different id and
  // therefore learns nothing about this booking.
  const attemptRef = useRef(null);
  if (!attemptRef.current) {
    attemptRef.current = typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID()
      : `00000000-0000-4000-8000-${String(Date.now()).slice(-12).padStart(12, '0')}`;
  }

  const doctors = profile?.doctors ?? [];
  const doctor = doctors.find((d) => d.id === doctorId) ?? doctors[0] ?? null;
  const horizon = profile?.clinic?.booking_horizon_days || BOOKING_HORIZON_DAYS;
  const days = useMemo(() => bookingDays({ count: horizon }), [horizon]);

  /* ------------------------------------------------------------------- load */
  useEffect(() => {
    let alive = true;
    setLoading(true);
    setLoadError('');

    (async () => {
      // Only the demo workspace (no Supabase configured) has a clinic to fall
      // back to; a live build answers a truncated link honestly.
      const address = sample
        ? SAMPLE_SLUG
        : (routeSlug || ((await api.mode()) === 'demo' ? BOOKING_SLUG_FALLBACK : ''));
      if (!alive) return;
      if (!address) {
        setLoadError('This link is missing the clinic’s address. Ask the clinic to send the full link.');
        setLoading(false);
        return;
      }
      setSlug(address);
      const data = await api.profile(address);
      if (!alive) return;
      if (!data) { setLoadError('No clinic is published at this address.'); return; }
      setProfile(data);
      if (data.enabled === false) return;
      const first = data.doctors?.[0] ?? null;
      setDoctorId(first?.id ?? null);
    })()
      .catch((e) => alive && setLoadError(e.message ?? 'Could not reach the clinic.'))
      .finally(() => alive && setLoading(false));
    return () => { alive = false; };
  }, [routeSlug]);

  /* --------------------------------------------------- busy feed per doctor */
  useEffect(() => {
    if (!doctorId) return undefined;
    let alive = true;
    setBusyLoading(true);
    api.busy(slug, doctorId)
      .then((list) => {
        if (!alive) return;
        setBusy(list ?? []);
        // Land on the first day that actually has something free.
        const available = availabilityByDay({ doctor, days, busy: list ?? [], clinic: profile?.clinic ?? null });
        const firstOpen = days.find((d) => (available.get(d.iso) ?? 0) > 0);
        setDayIso((current) => (current && (available.get(current) ?? 0) > 0 ? current : (firstOpen?.iso ?? days[0]?.iso)));
        setTime(null);
      })
      .catch(() => alive && setBusy([]))
      .finally(() => alive && setBusyLoading(false));
    return () => { alive = false; };
  }, [doctorId, slug, days]); // eslint-disable-line react-hooks/exhaustive-deps

  // The clinic's own hours and closed days travel with the public profile, so the
  // page can say "closed on Sunday" instead of showing an empty column.
  const clinicHours = profile?.clinic ?? null;
  const availability = useMemo(
    () => (doctor ? availabilityByDay({ doctor, days, busy, clinic: clinicHours }) : new Map()),
    [doctor, days, busy, clinicHours],
  );
  const slots = useMemo(
    () => (doctor && dayIso ? slotsForDay({ doctor, iso: dayIso, busy, clinic: clinicHours }) : []),
    [doctor, dayIso, busy, clinicHours],
  );
  const groups = useMemo(() => groupedSlots(slots), [slots]);
  const hasAnySlot = [...availability.values()].some((n) => n > 0);

  /* ----------------------------------------------------------------- submit */
  async function book(event) {
    event?.preventDefault?.();
    const found = validateBooking({ name, phone, reason });
    setErrors(found);
    if (Object.keys(found).length) return;
    if (!doctor || !dayIso || !time) {
      toast.error('Pick a doctor, a date and a time first.');
      return;
    }
    setSubmitting(true);
    try {
      const result = await api.book({
        slug, doctorId: doctor.id, iso: dayIso, time, name, phone, reason, clientId: attemptRef.current,
      });
      setConfirmed({ ...result, doctorName: result.doctor ?? doctor.full_name, time });
      // Schema 23: opening the booking later costs the phone's last four digits. The
      // patient just typed the number, so hand them to the manage page for this tab.
      rememberBookingPhone(result.ref, phone);
      setTime(null);
      setBusy(await api.busy(slug, doctor.id));
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (e) {
      if (e.code === 'slot-taken') {
        toast.error('That slot was just taken — pick another.');
        setTime(null);
        setBusy(await api.busy(slug, doctor.id).catch(() => busy));
      } else {
        toast.error(e.message ?? 'Could not book that slot.');
      }
    } finally {
      setSubmitting(false);
    }
  }

  function reset() {
    setConfirmed(null);
    setTime(null);
    setReason('');
    setName('');
    setPhone('');
    setErrors({});
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function copyRef() {
    const text = confirmed?.ref ?? '';
    navigator.clipboard?.writeText(text)
      .then(() => toast.success('Reference copied.'))
      .catch(() => toast.error('Clipboard blocked — read it out instead.'));
  }

  /* ------------------------------------------------------------------- views */
  const view = confirmed ? 'confirmed' : loadError || !profile ? 'unavailable' : profile.enabled === false ? 'closed' : 'form';
  const lastView = useRef(null);
  useEffect(() => {
    // Arriving on the page is not a transition: the first paint leaves focus where the browser
    // put it. Every later swap moves focus to the new screen's heading, including "Book another"
    // going back to the form.
    if (lastView.current === null) { lastView.current = view; return; }
    if (lastView.current === view) return;
    lastView.current = view;
    headingRef.current?.focus?.();
  }, [view]);

  if (loading) {
    return (
      <Shell>
        <div className="pub-card pad center stack" style={{ gap: 10, alignItems: 'center' }}>
          <Spinner size={22} />
          <p className="small muted" style={{ margin: 0 }}>Opening the diary…</p>
        </div>
      </Shell>
    );
  }

  if (loadError || !profile) {
    return (
      <Shell>
        <div className="pub-card pad stack" style={{ gap: 10 }}>
          <span className="kpi-icon danger"><AlertCircle size={16} /></span>
          <h1 className="pub-h1" tabIndex={-1} ref={headingRef}>Booking is not available</h1>
          <p className="small muted" style={{ margin: 0 }}>{loadError || 'This link does not match a clinic.'}</p>
          <p className="tiny faint" style={{ margin: 0 }}>
            Ask the clinic for their booking link, or call them directly.
          </p>
          <Link className="btn ghost" to="/"><ArrowLeft size={15} /> Back to myClinic</Link>
        </div>
      </Shell>
    );
  }

  if (profile.enabled === false) {
    return (
      <Shell clinic={profile.clinic}>
        <div className="pub-card pad stack" style={{ gap: 10 }}>
          <span className="kpi-icon warn"><Clock size={16} /></span>
          <h1 className="pub-h1" tabIndex={-1} ref={headingRef}>Online booking is closed</h1>
          <p className="small muted" style={{ margin: 0 }}>
            {profile.clinic?.name} is not taking appointments from this page right now.
          </p>
          {profile.clinic?.phone ? (
            <a className="btn primary" href={`tel:${String(profile.clinic.phone).replace(/\s/g, '')}`}>
              <Phone size={15} /> Call {profile.clinic.phone}
            </a>
          ) : null}
        </div>
      </Shell>
    );
  }

  if (confirmed) {
    return (
      <Shell clinic={profile.clinic}>
        <div className="pub-card pad stack" style={{ gap: 14 }}>
          <span className="pub-tick"><Check size={22} strokeWidth={3} /></span>
          <div>
            <h1 className="pub-h1" tabIndex={-1} ref={headingRef}>Appointment confirmed</h1>
            <p className="small muted" style={{ margin: '4px 0 0' }}>
              {confirmed.iso ? dayLabel(confirmed.iso) : dayLabel(dayIso)} at {slotLabel(confirmed.at ?? confirmed.time)} ·{' '}
              {confirmed.doctorName}
            </p>
          </div>

          <div className="pub-ref">
            <div>
              <span className="eyebrow">Your reference</span>
              <strong className="pub-ref-code">{confirmed.ref}</strong>
            </div>
            <Button size="sm" variant="subtle" icon={Copy} onClick={copyRef}>Copy</Button>
          </div>

          <p className="small muted" style={{ margin: 0 }}>
            Show this reference at the desk. To open or cancel it later you also need the
            last four digits of {phone || 'your mobile number'} — the reference by itself
            cannot change anything.
          </p>

          {/* Schema 45: on the day itself the patient can take their place in the queue
              without queueing to ask for it. Tomorrow the button is simply not there. */}
          <QueueToken reference={confirmed.ref} phone={phone} iso={confirmed.iso ?? dayIso} />

          <div className="row wrap" style={{ gap: 8 }}>
            <a
              className="btn subtle" target="_blank" rel="noopener noreferrer"
              href={whatsappShare({ phone, clinic: profile.clinic, iso: confirmed.iso ?? dayIso, time: confirmed.at ?? confirmed.time, doctor: confirmed.doctorName, ref: confirmed.ref })}
            >
              <MessageSquare size={15} /> Send to my phone
            </a>
            <Button variant="subtle" icon={CalendarDays} onClick={() => navigate(`/booking/${confirmed.ref}`)}>
              Manage booking
            </Button>
            <Button variant="ghost" icon={ArrowRight} onClick={reset}>Book another</Button>
          </div>

          <div className="pub-foot">
            <span>{profile.clinic.name}</span>
            {profile.clinic.address ? <span className="tiny muted">{profile.clinic.address}</span> : null}
          </div>
        </div>
      </Shell>
    );
  }

  return (
    <Shell clinic={profile.clinic}>
      {sample ? (
        <p className="pub-sample" role="note">
          <strong>Sample</strong> — a fictional clinic, rendered in this browser. The diary and the times are
          real demo data; confirming is switched off, and nothing here reaches a clinic or is saved.
        </p>
      ) : null}
      {sample ? null : <PublicTabs slug={profile.clinic.slug || slug} active={tab} />}

      <div
        className="pub-card pad stack"
        style={{ gap: 18 }}
        role={sample ? undefined : 'tabpanel'}
        id={sample ? undefined : 'pub-panel-book'}
        aria-labelledby={sample ? undefined : 'pub-tab-book'}
        hidden={sample ? undefined : tab !== 'book'}
      >
        <div>
          <h1 className="pub-h1" tabIndex={-1} ref={headingRef}>Book an appointment</h1>
          <p className="small muted" style={{ margin: '4px 0 0' }}>
            {profile.clinic.clinic_type} · {doctors.length} doctor{doctors.length === 1 ? '' : 's'} · no account needed.
          </p>
        </div>

        {/* 1 — doctor */}
        <section className="pub-step">
          <StepHead n="1" title="Choose a doctor" />
          <div className="pub-doctors">
            {doctors.map((d) => (
              <button
                key={d.id} type="button"
                className={`pub-doctor ${doctor?.id === d.id ? 'selected' : ''}`}
                onClick={() => setDoctorId(d.id)}
                aria-pressed={doctor?.id === d.id}
              >
                {/* `initials()` from the library, not a fourth inline copy: this one stripped "Dr"
                    and then took UTF-16 units, so an emoji-first name rendered half a glyph and the
                    rest of the app (every Avatar) computed a different pair for the same person.
                    aria-hidden because the doctor's name is the line directly under it. */}
                <span className="pub-doc-avatar" aria-hidden="true" style={{ background: d.color || 'var(--brand-500)' }}>
                  {initials(d.full_name)}
                </span>
                <span className="pub-doc-main">
                  <strong className="small">{d.full_name}</strong>
                  <span className="tiny muted">{d.specialty}{d.qualification ? ` · ${d.qualification}` : ''}</span>
                  <span className="tiny faint">
                    {slotLabel(d.day_start)} – {slotLabel(d.day_end)} · {formatMoney(d.fee_paise)}
                  </span>
                </span>
                {doctor?.id === d.id ? <span className="pub-doc-tick"><Check size={13} strokeWidth={3} /></span> : null}
              </button>
            ))}
          </div>
        </section>

        {/* 2 — day and time */}
        <section className="pub-step">
          {/* The horizon is the clinic's own number (`booking_horizon_days`); the copy says the
              number the page is actually showing, not the default it was designed with. */}
          <StepHead n="2" title="Pick a date and time" sub={`Next ${horizon} days`} />
          {busyLoading ? (
            <div className="row" style={{ gap: 8, padding: '10px 0' }}><Spinner size={16} /><span className="small muted">Checking the diary…</span></div>
          ) : null}

          {!hasAnySlot && !busyLoading ? (
            <div className="pub-empty">
              <Clock size={16} />
              <div>
                <strong className="small">No free slots in the next {horizon} days</strong>
                <p className="tiny muted" style={{ margin: '2px 0 0' }}>
                  {profile.clinic.phone
                    ? `The diary is full. Call ${profile.clinic.phone} and the desk will fit you in.`
                    : 'The diary is full — please call the clinic.'}
                </p>
              </div>
            </div>
          ) : (
            <>
              {/* A group of toggle buttons, not a tablist: choosing a date discloses no panel —
                  the slots under it are the same list for every date. Announcing "tab 1 of 14"
                  and then serving nothing to arrow between is a promise the markup cannot keep. */}
              <div className="pub-days" role="group" aria-label="Choose a date">
                {days.map((d) => {
                  const free = availability.get(d.iso) ?? 0;
                  return (
                    <button
                      key={d.iso} type="button" aria-pressed={dayIso === d.iso}
                      className={`pub-day ${dayIso === d.iso ? 'selected' : ''} ${free ? '' : 'full'}`}
                      onClick={() => { setDayIso(d.iso); setTime(null); }}
                      disabled={!free}
                    >
                      <span className="tiny">{d.isToday ? 'Today' : d.isTomorrow ? 'Tmrw' : d.weekday}</span>
                      <strong>{d.day}</strong>
                      <span className="tiny faint">{d.month}</span>
                    </button>
                  );
                })}
              </div>

              <div className="pub-slots">
                {groups.length ? groups.map((group) => (
                  <div key={group.id} className="pub-slot-group">
                    <span className="eyebrow">{group.label}</span>
                    <div className="pub-slot-grid">
                      {group.slots.map((slot) => (
                        <button
                          key={slot.time} type="button"
                          className={`pub-slot ${time === slot.time ? 'selected' : ''}`}
                          onClick={() => setTime(slot.time)}
                          aria-pressed={time === slot.time}
                        >
                          {slotLabel(slot.time)}
                        </button>
                      ))}
                    </div>
                  </div>
                )) : (
                  <p className="small muted" style={{ margin: 0 }}>
                    {dayIso ? 'Nothing free on this day — try another date above.' : 'Choose a date above.'}
                  </p>
                )}
              </div>
            </>
          )}
        </section>

        {/* 3 — details */}
        <section className="pub-step">
          <StepHead n="3" title="Your details" sub="The desk uses this to find or create your card" />
          <form className="stack" style={{ gap: 12 }} onSubmit={book} noValidate>
            <div className="pub-form">
              <Field label="Patient name" error={errors.name}>
                <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Full name" autoComplete="name" />
              </Field>
              <Field label="Mobile number" error={errors.phone} hint="We use this to find your existing card.">
                <Input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="98200 11223" inputMode="tel" autoComplete="tel" />
              </Field>
            </div>
            <Field label="Reason for the visit" error={errors.reason} hint="Optional — the doctor sees it before you arrive.">
              <Textarea rows={2} maxLength={120} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Fever since yesterday, or a follow-up" />
            </Field>

            <div className={`pub-summary ${time ? 'ready' : ''}`} aria-live="polite">
              {time && dayIso && doctor ? (
                <>
                  <CheckCircle2 size={16} />
                  <span className="small">
                    <strong>{dayLabel(dayIso)}</strong> at {slotLabel(time)} · {doctor.full_name}
                  </span>
                </>
              ) : (
                <>
                  <CalendarDays size={16} />
                  <span className="small muted">Pick a time above to continue.</span>
                </>
              )}
            </div>

            {sample ? (
              <p className="small muted" style={{ margin: 0 }}>
                In a real clinic this button books the slot and returns a reference. On this sample it is
                switched off.
              </p>
            ) : null}
            <Button type="submit" variant="primary" size="lg" block loading={submitting} disabled={!time || sample}>
              Confirm appointment
            </Button>
            <p className="tiny faint" style={{ margin: 0 }}>
              By confirming you agree to be contacted about this appointment. Your name, number and
              the reason you typed are kept with your record — <Link to="/privacy">what is collected and why</Link>.
              No payment is taken here; you settle at the clinic.
            </p>
          </form>
        </section>

        {/* The waiting room, read-only: token numbers and nothing else. Deliberately a plain
            link and not a card with a button — there is nothing to do on that screen but look
            at it, and nothing here may look like a second way to book. */}
        {profile.clinic.slug && !sample ? (
          <p className="tiny muted" style={{ margin: 0 }}>
            Waiting at the clinic now? <Link to={`/board/${encodeURIComponent(profile.clinic.slug)}`}>See today’s token numbers</Link>
            {' '}— numbers only, nothing to fill in.
          </p>
        ) : null}

        <div className="pub-foot">
          <span>{profile.clinic.name}</span>
          {profile.clinic.address ? <span className="tiny muted"><MapPin size={11} /> {profile.clinic.address}</span> : null}
          {profile.clinic.phone ? <span className="tiny muted"><Phone size={11} /> {profile.clinic.phone}</span> : null}
          {profile.clinic.booking_note ? <span className="tiny muted">{profile.clinic.booking_note}</span> : null}
        </div>
      </div>

      {sample ? null : (
        <WaitingRoomTab slug={profile.clinic.slug || slug} clinic={profile.clinic} active={tab === 'waiting'} />
      )}

      {/* manage an existing booking, without an account — and not on a sample, where the reference
          would lead to a live lookup that can only say "not found" */}
      {sample ? null : (
      <div className="pub-card pad stack" style={{ gap: 8 }} hidden={tab !== 'book'}>
        <div className="row" style={{ gap: 8 }}>
          <span className="kpi-icon"><Ticket size={15} /></span>
          <strong className="small">Already booked?</strong>
        </div>
        <p className="tiny muted" style={{ margin: 0 }}>
          Enter the reference from your confirmation, then the last four digits of the
          mobile number you booked with — the reference alone will not open it.
        </p>
        <div className="row" style={{ gap: 8 }}>
          <Input
            value={refLookup}
            onChange={(e) => setRefLookup(e.target.value.toUpperCase())}
            placeholder="SUNR-4K7P2QXF"
            aria-label="Booking reference"
          />
          <Button
            variant="subtle" icon={ArrowRight}
            onClick={() => {
              const value = cleanRef(refLookup);
              if (!isBookingRef(value)) { toast.error('That does not look like a reference (SUNR-XXXXXXXX).'); return; }
              navigate(`/booking/${value}`);
            }}
          >
            Open
          </Button>
        </div>
      </div>
      )}

      <p className="pub-legal tiny faint">
        Powered by myClinic · <Link to="/">clinic software for OPD practices</Link>
      </p>
    </Shell>
  );
}

function Shell({ clinic, children }) {
  return (
    <div className="pub">
      <header className="pub-head">
        {clinic ? (
          <>
            <span className="pub-mark" style={{ background: clinic.brand_color || 'var(--brand-500)' }}>
              {String(clinic.name || 'C').trim()[0]?.toUpperCase()}
            </span>
            <div className="pub-head-main">
              <strong>{clinic.name}</strong>
              <span className="tiny muted">
                {clinic.clinic_type}
                {clinic.phone ? ` · ${clinic.phone}` : ''}
              </span>
            </div>
            {clinic.phone ? (
              <a className="icon-btn plain" aria-label={`Call ${clinic.name}`} href={`tel:${String(clinic.phone).replace(/\s/g, '')}`}>
                <Phone size={16} />
              </a>
            ) : null}
          </>
        ) : (
          <span className="pub-head-main"><strong>myClinic</strong><span className="tiny muted">Appointments</span></span>
        )}
      </header>
      <main className="pub-body stack" style={{ gap: 12 }}>{children}</main>
    </div>
  );
}

function StepHead({ n, title, sub }) {
  return (
    <div className="pub-step-head">
      <span className="pub-step-n">{n}</span>
      <div>
        <strong className="small">{title}</strong>
        {sub ? <span className="tiny muted" style={{ display: 'block' }}>{sub}</span> : null}
      </div>
    </div>
  );
}
