import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { AlertCircle, ArrowRight, BellRing, BellOff, CheckCircle2, Hash, Phone, RefreshCw, Ticket, Volume2, X } from 'lucide-react';
import { Button, Field, Input } from './ui.jsx';
import { bookingApi, dayLabel } from '../lib/public-booking.mjs';
import { ageText, isStale, PATIENT_REFRESH_MS, patientPosition } from '../lib/waiting-board.mjs';
import { tokenLabel } from '../lib/queue.mjs';
import { today } from '../lib/logic.mjs';
import { getSupabase, supabaseConfigured } from '../lib/supabase.js';
import {
  PING_COPY, PING_FUNCTION, disablePing, enablePing, pingOffer, pushVerdict, readPingFlag, writePingFlag,
} from '../lib/waiting-push.mjs';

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
 * Nothing here promises a notification. Schema 50 is the ping, and it is offered as a button — one
 * tap, one ask, and only when the phone can actually receive one: a Safari tab on an iPhone cannot,
 * so there the card says keep the tab open rather than offering a button that would do nothing. The
 * poll below is not a fallback for the ping: it is the feature, and the ping is the case it cannot
 * cover (a phone in a pocket with the screen off).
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

  /* --------------------------------------------------------------- the ping (schema 50)
   * `verdict` is what this browser can do, decided once from a handful of facts; `flag` is whether
   * this patient has already turned it on for this clinic; `note` is the one sentence a failure is
   * allowed. All three are local — nothing here asks the clinic anything.
   */
  const [ping, setPing] = useState({ verdict: '', flag: null, busy: false, note: '' });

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

  useEffect(() => {
    const nav = globalThis.navigator ?? {};
    const verdict = pushVerdict({
      ua: nav.userAgent ?? '',
      maxTouchPoints: nav.maxTouchPoints ?? 0,
      hasServiceWorker: 'serviceWorker' in nav,
      hasPushManager: typeof globalThis.PushManager !== 'undefined',
      hasNotification: 'Notification' in globalThis,
      // The demo clinic runs on localStorage with no project behind it: there is no function to ask
      // for a key, so there is nothing to offer and nothing to explain.
      hasBackend: supabaseConfigured,
      secure: globalThis.isSecureContext !== false,
      // An iPhone delivers web push only to a page added to the Home Screen; `standalone` is how that
      // page can tell, and it is the whole difference between a button and an honest sentence.
      standalone: Boolean(globalThis.matchMedia?.('(display-mode: standalone)')?.matches)
        || nav.standalone === true,
      permission: globalThis.Notification?.permission ?? 'default',
    });
    setPing((prev) => ({ ...prev, verdict, flag: slug ? readPingFlag(slug) : null }));
  }, [slug]);

  /**
   * The runtime the ping needs, in one place.
   *
   * `register` reuses the worker `pwa.jsx` already registered and only registers one itself if there
   * is none — the public booking page is served by the same build, and it must not end up with a
   * second service worker registered against a different scope.
   */
  const pingRuntime = () => ({
    // The client arrives as a chunk (1.91.1); `invoke` stays a function so `enablePing`'s contract is
    // unchanged, and resolves to nothing at all in a build with no project.
    invoke: supabaseConfigured
      ? async (body) => {
        const supabase = await getSupabase();
        return supabase ? supabase.functions.invoke(PING_FUNCTION, { body }) : { data: null, error: null };
      }
      : null,
    register: async () => {
      // The scope the app is served from, taken from the page rather than from the build's `BASE_URL`
      // so that this file stays readable by the copy tests, and so `/`, `/repo/` and a custom domain
      // all resolve to the same worker `pwa.jsx` registered.
      const base = new URL('.', globalThis.location.href).pathname;
      const existing = await globalThis.navigator.serviceWorker.getRegistration(base);
      if (existing) return existing;
      // Same rule as the app's own registration: the worker script is never read from the HTTP cache.
      await globalThis.navigator.serviceWorker.register(`${base}sw.js`, { scope: base, updateViaCache: 'none' });
      return globalThis.navigator.serviceWorker.ready;
    },
    askPermission: () => globalThis.Notification.requestPermission(),
  });

  async function turnOnPing() {
    if (!card?.ref || ping.busy) return;
    setPing((prev) => ({ ...prev, busy: true, note: '' }));
    const result = await enablePing({
      code: card.ref,
      ua: globalThis.navigator?.userAgent ?? '',
      runtime: pingRuntime(),
    });
    if (result.state === 'on') {
      const flag = { endpoint: result.endpoint, at: Date.now() };
      writePingFlag(slug, flag);
      // `ready` as well as the flag: the permission is what the button reads, and leaving it at 'ask'
      // would keep offering "Notify me" to somebody who has just turned it on.
      setPing((prev) => ({ ...prev, busy: false, verdict: 'ready', flag, note: '' }));
    } else if (result.state === 'denied') {
      setPing((prev) => ({ ...prev, busy: false, verdict: 'blocked', note: '' }));
    } else if (result.state === 'refused') {
      setPing((prev) => ({ ...prev, busy: false, note: PING_COPY.refused.note }));
    } else {
      setPing((prev) => ({ ...prev, busy: false, note: PING_COPY.failed.note }));
    }
  }

  async function turnOffPing() {
    if (ping.busy) return;
    setPing((prev) => ({ ...prev, busy: true, note: '' }));
    await disablePing({
      code: card?.ref ?? '',
      endpoint: ping.flag?.endpoint ?? '',
      runtime: pingRuntime(),
    });
    writePingFlag(slug, null);
    setPing((prev) => ({ ...prev, busy: false, flag: null, note: '' }));
  }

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
                  <dt>In the room</dt>
                  <dd className="mono">{(live?.serving ?? card.serving) == null ? '—' : tokenLabel(live?.serving ?? card.serving)}</dd>
                </div>
              </dl>

              {/* The ping: a button, or an honest sentence, or nothing at all. Never a promise. */}
              {ping.verdict && ping.verdict !== 'unsupported' ? (
                <div className="pub-note">
                  <BellRing size={15} />
                  <span className="stack" style={{ gap: 8 }}>
                    {ping.verdict === 'ready' && ping.flag ? (
                      <>
                        <span>
                          {PING_COPY.on.note}
                        </span>
                        <span>
                          <Button variant="ghost" size="sm" icon={BellOff} loading={ping.busy} onClick={turnOffPing}>
                            {PING_COPY.on.action}
                          </Button>
                        </span>
                      </>
                    ) : pingOffer({ verdict: ping.verdict, inQueue: true, hasCode: Boolean(card.ref) }) ? (
                      <>
                        <span>{PING_COPY.ask.note}</span>
                        <span>
                          <Button variant="subtle" size="sm" icon={BellRing} loading={ping.busy} onClick={turnOnPing}>
                            {PING_COPY.ask.label}
                          </Button>
                        </span>
                      </>
                    ) : (
                      <span>{PING_COPY[ping.verdict]?.note ?? ''}</span>
                    )}
                    {ping.note ? <span className="small muted" role="alert">{ping.note}</span> : null}
                  </span>
                </div>
              ) : null}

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
