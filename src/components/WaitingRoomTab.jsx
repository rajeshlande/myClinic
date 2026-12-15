import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { AlertCircle, ArrowRight, CheckCircle2, Hash, Phone, RefreshCw, Ticket, Volume2, X } from 'lucide-react';
import { Button, Field, Input } from './ui.jsx';
import { bookingApi, dayLabel } from '../lib/public-booking.mjs';
import { ageText, isStale, PATIENT_REFRESH_MS, patientPosition } from '../lib/waiting-board.mjs';
import { tokenLabel } from '../lib/queue.mjs';
import { today } from '../lib/logic.mjs';

/**
 * The waiting room, for the patient in it.
 *
 * Schema 46 put the room on a television: today's token numbers, per doctor, no identity. This is
 * the same room seen by one person in it — their own number, how many are ahead, the next two
 * numbers, and which token is in the room now. Numbers only, exactly as the board is: nothing here
 * can name, phone or describe anybody, because there is nothing here to name them with.
 *
 * Three ways in, and they all land on the same card:
 *
 *   mobile + name     the way the clinic asked for; costs five attempts an hour, answers with the
 *                     token and the position and nothing else (§49's narrow door)
 *   the shared code   the `booking_ref` the front desk can send by WhatsApp or email; it may name
 *                     the doctor and the time, because it is the patient's own booking
 *   reference + last4 the door that already existed, now carrying the same three numbers
 *
 * **The poll is the board, not the claim.** Opening the claim every twenty seconds would spend a
 * five-an-hour budget in ninety seconds. So the claim happens once, and the card then re-reads
 * `public_waiting_board` — whose budget was set for a television that already polls it — and finds
 * its own number in the numbers it is allowed to have (`patientPosition`). That is also why the
 * narrow door may withhold the doctor: the token number is the key, and the doctor is not needed.
 *
 * Nothing here promises a notification. Schema 50 is the ping; until it ships, the honest sentence
 * is that this page shows the moment it is called, and the page has to be open to show it.
 */

const STORE_PREFIX = 'myclinic.waiting.v1.';

const readStored = (slug) => {
  try {
    const raw = globalThis.localStorage?.getItem(`${STORE_PREFIX}${slug}`);
    const parsed = raw ? JSON.parse(raw) : null;
    // A place in a queue is worth nothing tomorrow, and keeping yesterday's card would be a lie
    // on a screen the patient trusts.
    return parsed && parsed.iso === today() ? parsed : null;
  } catch {
    return null;
  }
};

const writeStored = (slug, card) => {
  try {
    if (card) globalThis.localStorage?.setItem(`${STORE_PREFIX}${slug}`, JSON.stringify(card));
    else globalThis.localStorage?.removeItem(`${STORE_PREFIX}${slug}`);
  } catch { /* private mode: the card simply does not survive a reload */ }
};

/** The one shape the three doors are reduced to, so the card below has one input. */
const asCard = (payload, via) => {
  if (!payload || payload.found === false) return null;
  return {
    iso: payload.iso ?? today(),
    token_no: payload.token_no ?? null,
    status: payload.status ?? 'booked',
    serving: payload.serving ?? null,
    ahead: Number(payload.ahead ?? 0),
    next: Array.isArray(payload.next) ? payload.next : [],
    doctor: payload.doctor ?? '',
    at: payload.at ?? '',
    ref: payload.ref ?? '',
    via,
    seen: false,
  };
};

export default function WaitingRoomTab({ slug, clinic = null, active }) {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const codeParam = (params.get('code') ?? '').trim().toUpperCase();

  const [card, setCard] = useState(() => (slug ? readStored(slug) : null));
  const [board, setBoard] = useState(null);
  const [boardAt, setBoardAt] = useState(null);
  const [trouble, setTrouble] = useState('');
  const [slow, setSlow] = useState(false);

  const [phone, setPhone] = useState('');
  const [name, setName] = useState('');
  const [code, setCode] = useState(codeParam);
  const [ref, setRef] = useState('');
  const [last4, setLast4] = useState('');
  const [busy, setBusy] = useState('');
  const [notice, setNotice] = useState('');

  const autoTried = useRef(false);

  /* --------------------------------------------------------------- the claim, once */
  function land(nextCard) {
    if (!slug) return;
    setCard(nextCard);
    writeStored(slug, nextCard);
    setNotice('');
    setSlow(false);
  }

  async function tryClaim(event) {
    event?.preventDefault?.();
    setBusy('claim');
    setNotice('');
    try {
      const answer = await bookingApi.claim(slug, phone, name);
      if (answer?.slow) { setSlow(true); return; }
      if (answer?.unmigrated) { setNotice('This clinic’s page has not been updated yet — ask at the counter for your place.'); return; }
      const found = asCard(answer, 'phone');
      if (!found) { setNotice('We could not find a place in today’s queue for that number and name.'); return; }
      land(found);
    } catch {
      setNotice('We could not reach the clinic just now. Try again, or ask at the counter.');
    } finally {
      setBusy('');
    }
  }

  async function tryCode(event) {
    event?.preventDefault?.();
    if (!code.trim()) return;
    setBusy('code');
    setNotice('');
    try {
      const answer = await bookingApi.byCode(code);
      if (answer?.slow) { setSlow(true); return; }
      if (answer?.unmigrated) { setNotice('This clinic’s page has not been updated yet — ask at the counter for your place.'); return; }
      const found = asCard(answer, 'code');
      if (!found) { setNotice('That code did not open a booking. Check it against the message the clinic sent.'); return; }
      // A code that names the doctor and the time is the patient's own booking; keep the slug it
      // belongs to so `?code=` alone can bring somebody to the right clinic.
      if (answer.slug && answer.slug !== slug) { navigate(`/book/${encodeURIComponent(answer.slug)}/waiting`); }
      land(found);
    } catch {
      setNotice('We could not reach the clinic just now. Try again, or ask at the counter.');
    } finally {
      setBusy('');
    }
  }

  async function tryRef(event) {
    event?.preventDefault?.();
    if (!ref.trim() || last4.replace(/[^0-9]/g, '').length !== 4) return;
    setBusy('ref');
    setNotice('');
    try {
      const answer = await bookingApi.token(ref, last4);
      const found = asCard(answer, 'ref');
      if (!found) { setNotice('That reference and those four digits do not open a booking.'); return; }
      land(found);
    } catch (e) {
      // A rate limit arrives as a sentence from the library; anything else is the page's problem.
      setNotice(e?.message || 'We could not reach the clinic just now. Try again, or ask at the counter.');
    } finally {
      setBusy('');
    }
  }

  // The link the desk sends carries `?code=`. It opens the card without a tap, once per link.
  useEffect(() => {
    if (autoTried.current) return;
    if (!slug || !codeParam || card) return;
    autoTried.current = true;
    tryCode();
    // `tryCode` reads `code`, which is initialised from the parameter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug, codeParam, card]);

  /* --------------------------------------------------------------- the poll: 20 s, visible only */
  useEffect(() => {
    if (!active || !slug) return undefined;
    let alive = true;
    let timer = null;
    let misses = 0;

    const schedule = (ms) => { timer = setTimeout(tick, ms); };

    async function tick() {
      if (!alive) return;
      // A tab in the background asks nothing: the room is not being looked at, and the budget is
      // the clinic's, not this patient's.
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') { schedule(PATIENT_REFRESH_MS); return; }
      try {
        const payload = await bookingApi.board(slug);
        if (!alive) return;
        if (payload?.slow) { setTrouble('slow'); schedule(PATIENT_REFRESH_MS * 4); return; }
        setBoard(payload);
        setBoardAt(Date.now());
        setTrouble(payload?.found === false ? 'gone' : '');
        misses = 0;
        schedule(PATIENT_REFRESH_MS);
      } catch {
        if (!alive) return;
        misses += 1;
        // 20 → 40 → 80 s, then stop with a sentence rather than a spinner that never ends.
        if (misses >= 5) { setTrouble('unreachable'); return; }
        schedule(Math.min(PATIENT_REFRESH_MS * 2 ** misses, 80_000));
      }
    }

    tick();
    const onVisible = () => { if (document.visibilityState === 'visible' && alive) { if (timer) clearTimeout(timer); tick(); } };
    document.addEventListener('visibilitychange', onVisible);
    return () => { alive = false; if (timer) clearTimeout(timer); document.removeEventListener('visibilitychange', onVisible); };
  }, [active, slug]);

  /* --------------------------------------------------------------- what the card says now */
  const live = useMemo(() => {
    if (!card || card.token_no == null) return null;
    // The claim's own answer is the floor: the board can move the position forward, never invent
    // a place the database did not give.
    if (!board || board.found === false) {
      return { known: false, ahead: card.ahead, next: card.next, serving: card.serving, inRoom: false, arrived: false };
    }
    const fromBoard = patientPosition(board, card.token_no, { serving: card.serving, doctor: card.doctor });
    if (!fromBoard) return { known: false, ahead: card.ahead, next: card.next, serving: card.serving, inRoom: false, arrived: false };
    return { known: true, ...fromBoard };
  }, [board, card]);

  // Remember that this token was seen in the room. It is what tells "been and gone" apart from
  // "not here yet" later, and it has to be written once, outside the render, because the card it
  // remembers is the card the next poll reads.
  useEffect(() => {
    if (!card || !live?.inRoom || card.seen) return;
    const next = { ...card, seen: true };
    setCard(next);
    writeStored(slug, next);
  }, [card, live, slug]);

  // Once the token has been in the room and is there no longer, the visit is over — the only ways
  // out of the room are being seen, being marked absent, or being cancelled, and from the patient's
  // side "no longer in the queue" is the sentence they need. The claim's `seen` alone is not enough:
  // it has to be gone from a board we could actually read.
  const seen = Boolean(card?.seen) && Boolean(live?.known) && !live?.inRoom && !live?.arrived;

  const stale = isStale(boardAt);
  const freshness = boardAt ? `Updated ${ageText(boardAt)}` : '';
  const troubleNote = trouble === 'unreachable'
    ? 'We could not reach the clinic just now — these numbers are the last ones we saw.'
    : trouble === 'gone'
      ? 'This clinic’s waiting room is closed.'
      : '';

  return (
    /* The panel stays in the page when the diary is showing: `aria-controls` promises an element,
       and a promise the markup breaks is worse than no tablist at all. The poll inside is gated on
       `active`, so a hidden panel asks the clinic nothing. */
    <div
      className="pub-card pad stack"
      style={{ gap: 16 }}
      role="tabpanel"
      id="pub-panel-waiting"
      aria-labelledby="pub-tab-waiting"
      tabIndex={-1}
      hidden={!active}
    >
      <div>
        <h1 className="pub-h1">Waiting room</h1>
        <p className="small muted" style={{ margin: '4px 0 0' }}>
          {/* Numbers, and the promise only this page can keep. */}
          Today’s queue at {clinic?.name ?? 'the clinic'}. Keep this page open — it changes as the room does, on its own.
        </p>
      </div>

      {slow ? (
        <div className="pub-note warn" role="alert">
          <AlertCircle size={15} />
          <span>Too many tries from here just now. Wait a few minutes, or ask at the counter.</span>
        </div>
      ) : null}

      {notice ? (
        <div className="pub-note" role="alert">
          <AlertCircle size={15} />
          <span>{notice}</span>
        </div>
      ) : null}

      {/* ---------------------------------------------------------------- the claim, when there is nothing claimed */}
      {!card ? (
        <div className="stack" style={{ gap: 16 }}>
          <form className="pub-step" onSubmit={tryClaim}>
            <h2 className="pub-h2">Are you here today?</h2>
            <div className="pub-form">
              <Field label="Mobile number">
                <Input
                  inputMode="numeric" autoComplete="tel" placeholder="10-digit mobile"
                  value={phone} onChange={(e) => setPhone(e.target.value)}
                />
              </Field>
              <Field label="Name as booked">
                <Input
                  autoComplete="name" placeholder="The name on the booking"
                  value={name} onChange={(e) => setName(e.target.value)}
                />
              </Field>
            </div>
            <Button type="submit" variant="primary" icon={Hash} loading={busy === 'claim'} disabled={busy !== '' || !phone || !name}>
              Find my place
            </Button>
          </form>

          <form className="pub-step" onSubmit={tryCode}>
            <h2 className="pub-h2">Or paste the code the clinic sent you</h2>
            <div className="row wrap" style={{ gap: 8 }}>
              <Input
                aria-label="The code from the clinic"
                placeholder="SUNR-4K7P2QXF" value={code}
                onChange={(e) => setCode(e.target.value.toUpperCase())}
                style={{ flex: 1, minWidth: 0 }}
              />
              <Button type="submit" variant="subtle" icon={ArrowRight} loading={busy === 'code'} disabled={busy !== '' || !code.trim()}>
                Use code
              </Button>
            </div>
          </form>

          <form className="pub-step" onSubmit={tryRef}>
            <h2 className="pub-h2">Or use your reference and the last four digits</h2>
            <div className="pub-form">
              <Field label="Reference">
                <Input placeholder="SUNR-4K7P2QXF" value={ref} onChange={(e) => setRef(e.target.value.toUpperCase())} />
              </Field>
              <Field label="Last 4 digits of your mobile">
                <Input inputMode="numeric" maxLength={4} placeholder="1234" value={last4} onChange={(e) => setLast4(e.target.value)} />
              </Field>
            </div>
            <Button type="submit" variant="subtle" icon={Ticket} loading={busy === 'ref'} disabled={busy !== '' || !ref.trim() || last4.replace(/[^0-9]/g, '').length !== 4}>
              Open my place
            </Button>
          </form>

          <p className="tiny faint" style={{ margin: 0 }}>
            Nothing here shows anyone else’s name, number or reason — the room publishes token numbers and
            counts, and so does this page.
          </p>
        </div>
      ) : null}

      {/* ---------------------------------------------------------------- the card */}
      {card ? (
        <div className="stack" style={{ gap: 14 }}>
          {card.status === 'not_today' ? (
            <div className="pub-note">
              <Ticket size={15} />
              <span>The queue is a today thing — this booking is for {dayLabel(card.iso)}. Open this page that morning.</span>
            </div>
          ) : null}

          {card.status === 'cancelled' ? (
            <div className="pub-note">
              <X size={15} />
              <span>This booking is cancelled, so it has no place in today’s queue.</span>
            </div>
          ) : null}

          {card.status === 'read_only' ? (
            <div className="pub-note">
              <AlertCircle size={15} />
              <span>The clinic is not taking changes right now. Ask at the counter for your place.</span>
            </div>
          ) : null}

          {seen && card.token_no != null ? (
            <div className="stack" style={{ gap: 6 }}>
              <div className="row" style={{ gap: 10, alignItems: 'center' }}>
                <span className="kpi-icon success"><CheckCircle2 size={16} /></span>
                <h2 className="pub-h2" style={{ margin: 0 }}>Token {tokenLabel(card.token_no)} has been seen</h2>
              </div>
              <p className="small muted" style={{ margin: 0 }}>
                Thank you — that is the end of this visit. The desk will take it from here.
              </p>
            </div>
          ) : null}

          {card.token_no != null && live?.inRoom ? (
            /* The loud state, and the only assertive region on the page: a number is being called
               for this person and they have to hear it while looking at something else. */
            <div className="pub-called" role="status" aria-live="assertive">
              <span className="pub-called-icon"><Volume2 size={20} /></span>
              <div>
                <strong className="pub-called-title">Token {tokenLabel(card.token_no)} is being called</strong>
                <span className="small">Please go in.</span>
              </div>
            </div>
          ) : null}

          {card.token_no != null && !seen && !live?.inRoom ? (
            <>
              {live?.arrived ? null : (
                <p className="small muted" style={{ margin: 0 }}>
                  Your number is {tokenLabel(card.token_no)}. The desk gives a place when you arrive — check in
                  at the counter and this page will follow you through the queue.
                </p>
              )}

              <dl className="pub-queue">
                <div>
                  <dt>Your token</dt>
                  <dd className="pub-queue-token">{tokenLabel(card.token_no)}</dd>
                </div>
                <div>
                  <dt>Tokens ahead</dt>
                  <dd>{live?.ahead ?? card.ahead}</dd>
                </div>
                <div>
                  <dt>Next up</dt>
                  <dd className="mono">{(live?.next ?? card.next)?.length ? (live?.next ?? card.next).map((n) => tokenLabel(n)).join(' · ') : '—'}</dd>
                </div>
                <div>
                  <dt>In the room now</dt>
                  <dd className="mono">{(live?.serving ?? card.serving) == null ? '—' : tokenLabel(live?.serving ?? card.serving)}</dd>
                </div>
              </dl>

              <p className="tiny muted" style={{ margin: 0 }}>
                {stale && freshness ? `${freshness} — this page has not caught up yet.` : freshness}
                {troubleNote ? ` ${troubleNote}` : ''}
              </p>
              <p className="tiny faint" style={{ margin: 0 }}>
                A token is not a promise of a time: the doctor may be called away. The desk will call your
                number when it is your turn — keep this page open to see it.
              </p>
            </>
          ) : null}

          {card.doctor ? (
            <p className="tiny muted" style={{ margin: 0 }}>
              {card.doctor}{card.at ? ` · ${card.at}` : ''}{card.ref ? ` · ${card.ref}` : ''}
            </p>
          ) : null}

          <div className="row wrap" style={{ gap: 8 }}>
            <Button
              variant="ghost" size="sm" icon={RefreshCw}
              onClick={() => { setCard(null); writeStored(slug, null); setNotice(''); }}
            >
              Use a different booking
            </Button>
            {clinic?.phone ? (
              <a className="btn ghost sm" href={`tel:${String(clinic.phone).replace(/\s/g, '')}`}>
                <Phone size={14} /> Call the clinic
              </a>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
