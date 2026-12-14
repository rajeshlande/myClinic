import { useState } from 'react';
import { Hash } from 'lucide-react';
import { Button } from './ui.jsx';
import { bookingApi, last4Digits, tokenSentence } from '../lib/public-booking.mjs';
import { tokenLabel } from '../lib/queue.mjs';
import { today } from '../lib/logic.mjs';

/**
 * The patient's place in today's queue, claimed from a screen they already opened.
 *
 * Schema 45 hands out the number itself and nothing around it: not how many people are
 * ahead, not how long the wait is, not who else is booked. Those are the clinic's
 * business and other patients' business; the number alone is the patient's own.
 *
 * It only appears on the day of the visit. The queue is today-shaped, and a number
 * handed out on Monday for Thursday would be a number the clinic has to keep in order
 * across days it never planned for — plus one more way to be told the wrong thing at the
 * counter. The database refuses other days regardless; this just does not offer a button
 * where the answer is already known.
 *
 * Pressing twice is safe: the second answer is the first number, said as much, and no
 * second number is taken out of the queue.
 */
export default function QueueToken({ reference, phone, iso }) {
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);
  const last4 = last4Digits(phone);

  if (!reference || !iso || iso !== today()) return null;

  async function claim() {
    setBusy(true);
    try {
      setResult(await bookingApi.token(reference, last4));
    } catch (e) {
      // A rate limit, a busy page, or a database without schema 45 — "ask at the
      // counter" is the only advice true in all three, and the RPC's own wording for
      // the first of them is better than anything invented here.
      setResult({ found: true, token: false, status: 'error', message: e?.message ?? '' });
    } finally {
      setBusy(false);
    }
  }

  const sentence = result?.token ? tokenSentence(result) : (result?.message || tokenSentence(result));

  return (
    <div className="stack" style={{ gap: 6 }}>
      {result?.token ? (
        <div className="row" style={{ gap: 10, alignItems: 'baseline' }}>
          <span className="kpi-icon"><Hash size={15} /></span>
          <strong style={{ fontSize: 26, letterSpacing: '0.04em' }}>{tokenLabel(result.token_no)}</strong>
          <span className="tiny muted">today’s queue number</span>
        </div>
      ) : null}
      {sentence ? <p className="small muted" style={{ margin: 0 }}>{sentence}</p> : null}
      {result && !result.token ? (
        <p className="tiny muted" style={{ margin: 0 }}>
          Ask at the counter when you arrive — the clinic gives out numbers there too.
        </p>
      ) : null}
      {!result?.token ? (
        <Button variant="subtle" icon={Hash} loading={busy} onClick={claim} disabled={!last4 || busy}>
          Get my queue number
        </Button>
      ) : null}
    </div>
  );
}
