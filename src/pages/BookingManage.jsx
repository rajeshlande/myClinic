import { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router';
import {
  AlertCircle, ArrowLeft, CalendarDays, CheckCircle2, Clock, MapPin, Phone, ShieldCheck,
  Stethoscope, XCircle,
} from 'lucide-react';
import { useToast, Badge, Button, ConfirmDialog, Input, Spinner } from '../components/ui.jsx';
import QueueToken from '../components/QueueToken.jsx';
import {
  bookingApi, cleanRef, dayLabel, forgetBookingPhone, isBookingRef, isLast4, publicStatus,
  rememberedBookingPhone, rememberBookingPhone, slotLabel,
} from '../lib/public-booking.mjs';

/**
 * /booking/:ref — the patient's own view of one appointment.
 *
 * Since schema 23 the reference is not a credential on its own: it names one booking
 * (globally, not just within a clinic), but opening it also costs the last four digits
 * of the phone the booking was made with. So this page asks for those four digits
 * before it looks anything up — nothing is sent to the database until they are typed,
 * and a wrong number and a wrong reference answer identically.
 *
 * A patient who booked in this tab is not asked: the confirmation page remembers the
 * four digits it already has, for the life of the tab only.
 */
export default function BookingManage() {
  const { ref: rawRef } = useParams();
  const ref = cleanRef(rawRef);
  const toast = useToast();

  const [last4, setLast4] = useState(() => rememberedBookingPhone(ref));
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [booking, setBooking] = useState(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [working, setWorking] = useState(false);
  // A lookup is only worth running once there are four digits, and only once per
  // value: `asked` stops a re-render from firing the same RPC twice.
  const asked = useRef('');

  const ready = isLast4(last4);

  useEffect(() => {
    if (!ready || asked.current === `${ref}:${last4}`) return;
    asked.current = `${ref}:${last4}`;
    let alive = true;
    setLoading(true);
    setError('');
    bookingApi.lookup(ref, last4)
      .then((data) => {
        if (!alive) return;
        setBooking(data);
        // Only a booking this number really opened is remembered.
        if (data) rememberBookingPhone(ref, last4);
      })
      .catch((e) => alive && setError(e.message ?? 'Could not open that booking.'))
      .finally(() => alive && setLoading(false));
    return () => { alive = false; };
  }, [ref, last4, ready]);

  async function cancel() {
    setWorking(true);
    try {
      const result = await bookingApi.cancel(ref, last4);
      if (result?.cancelled) {
        setBooking((b) => ({ ...b, status: 'cancelled' }));
        toast.success('Appointment cancelled.');
      } else if (result?.status === 'past') {
        toast.error('That appointment has already passed — call the clinic.');
      } else {
        toast.error('This booking cannot be cancelled here.');
      }
      setConfirmOpen(false);
    } catch (e) {
      toast.error(e.message ?? 'Could not cancel.');
    } finally {
      setWorking(false);
    }
  }

  function changeNumber() {
    forgetBookingPhone(ref);
    asked.current = '';
    setBooking(null);
    setError('');
    setLast4('');
  }

  const status = publicStatus(booking?.status);
  const canCancel = booking && booking.status === 'booked';

  return (
    <div className="pub">
      <header className="pub-head">
        <span className="pub-mark" style={{ background: 'var(--brand-500)' }}>M</span>
        <div className="pub-head-main">
          <strong>{booking?.clinic ?? 'Your appointment'}</strong>
          <span className="tiny muted">Reference {ref}</span>
        </div>
        {booking?.phone ? (
          <a className="icon-btn plain" aria-label="Call the clinic" href={`tel:${String(booking.phone).replace(/\s/g, '')}`}>
            <Phone size={16} />
          </a>
        ) : null}
      </header>

      <main className="pub-body stack" style={{ gap: 12 }}>
        {!ready ? (
          <form
            className="pub-card pad stack"
            style={{ gap: 12 }}
            onSubmit={(event) => { event.preventDefault(); setLast4(last4); }}
          >
            <span className="kpi-icon"><ShieldCheck size={16} /></span>
            <div>
              <h1 className="pub-h1">Confirm it’s you</h1>
              <p className="small muted" style={{ margin: '4px 0 0' }}>
                Enter the last four digits of the mobile number you booked with. The
                reference on its own no longer opens a booking, so a screenshot or a
                forwarded message tells nobody anything.
              </p>
            </div>
            <Input
              value={last4}
              onChange={(event) => setLast4(event.target.value.replace(/[^0-9]/g, '').slice(0, 4))}
              inputMode="numeric"
              autoComplete="one-time-code"
              aria-label="Last four digits of the mobile number you booked with"
              placeholder="1234"
              style={{ letterSpacing: '0.3em', maxWidth: 160 }}
            />
            {error ? <span className="err" role="alert">{error}</span> : null}
            {!isBookingRef(ref) ? (
              <p className="tiny faint" style={{ margin: 0 }}>
                That reference does not look right — check the letters and digits.
              </p>
            ) : null}
            <Button type="submit" block disabled={!ready}>Show my appointment</Button>
          </form>
        ) : loading ? (
          <div className="pub-card pad center stack" style={{ gap: 10, alignItems: 'center' }}>
            <Spinner size={22} />
            <p className="small muted" style={{ margin: 0 }}>Looking up your appointment…</p>
          </div>
        ) : error || !booking ? (
          <div className="pub-card pad stack" style={{ gap: 10 }}>
            <span className="kpi-icon danger"><AlertCircle size={16} /></span>
            <h1 className="pub-h1">No appointment found</h1>
            <p className="small muted" style={{ margin: 0 }}>
              {error || `Nothing matches the reference ${ref} with a number ending ${last4}. Check both and try again.`}
            </p>
            <div className="row wrap" style={{ gap: 8 }}>
              <Button variant="subtle" icon={ShieldCheck} onClick={changeNumber}>Try another number</Button>
              <Link className="btn ghost" to="/book"><ArrowLeft size={15} /> Book an appointment</Link>
            </div>
          </div>
        ) : (
          <div className="pub-card pad stack" style={{ gap: 14 }}>
            <div className="row" style={{ gap: 8, justifyContent: 'space-between' }}>
              <h1 className="pub-h1">Hello {booking.patient_first}</h1>
              <Badge tone={status.tone}>{status.label}</Badge>
            </div>

            <div className="pub-detail">
              <div>
                <span className="pub-detail-icon"><CalendarDays size={15} /></span>
                <div>
                  <strong className="small">{dayLabel(booking.iso)}</strong>
                  <span className="tiny muted" style={{ display: 'block' }}>
                    <Clock size={11} /> {slotLabel(booking.at)} · {booking.doctor}
                  </span>
                </div>
              </div>
              {booking.address ? (
                <div>
                  <span className="pub-detail-icon"><MapPin size={15} /></span>
                  <div><span className="small muted">{booking.address}</span></div>
                </div>
              ) : null}
              <div>
                <span className="pub-detail-icon"><Stethoscope size={15} /></span>
                <div><span className="small muted">Bring any previous prescriptions or reports.</span></div>
              </div>
            </div>

            {/* The same number the confirmation screen offers, from the screen the
                patient opened later with the reference and their own last four. */}
            <QueueToken reference={ref} phone={last4} iso={booking.iso} />

            {canCancel ? (
              <>
                <Button variant="danger" block icon={XCircle} loading={working} onClick={() => setConfirmOpen(true)}>
                  Cancel this appointment
                </Button>
                <p className="tiny faint" style={{ margin: 0 }}>
                  Cancelling frees the slot for someone else. To move to another time, cancel and book again.
                </p>
              </>
            ) : booking.status === 'cancelled' ? (
              <div className="pub-empty">
                <CheckCircle2 size={16} />
                <div>
                  <strong className="small">This appointment is cancelled</strong>
                  <p className="tiny muted" style={{ margin: '2px 0 0' }}>
                    Nothing is owed and the slot has been released.
                  </p>
                </div>
              </div>
            ) : (
              <div className="pub-empty">
                <Clock size={16} />
                <div>
                  <strong className="small">This appointment can no longer be changed here</strong>
                  <p className="tiny muted" style={{ margin: '2px 0 0' }}>
                    {booking.phone ? `Call ${booking.phone} and the desk will help.` : 'Please call the clinic.'}
                  </p>
                </div>
              </div>
            )}

            <div className="row wrap" style={{ gap: 8 }}>
              <Link className="btn subtle" to="/book"><CalendarDays size={15} /> Book another time</Link>
              {booking.phone ? (
                <a className="btn ghost" href={`tel:${String(booking.phone).replace(/\s/g, '')}`}><Phone size={15} /> Call the clinic</a>
              ) : null}
              <button type="button" className="btn ghost" onClick={changeNumber}>
                <ShieldCheck size={15} /> Use another number
              </button>
            </div>
          </div>
        )}

        <p className="pub-legal tiny faint">
          Powered by myClinic · <Link to="/">clinic software for OPD practices</Link>
        </p>
      </main>

      <ConfirmDialog
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        onConfirm={cancel}
        title="Cancel this appointment?"
        body={`${dayLabel(booking?.iso)} at ${slotLabel(booking?.at)} with ${booking?.doctor}. The slot goes back into the diary immediately.`}
        confirmLabel="Yes, cancel it"
        danger
      />
    </div>
  );
}
