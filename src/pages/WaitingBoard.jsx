import { useEffect, useMemo, useRef, useState } from 'react';
import { useParams } from 'react-router';
import WaitingBoardView from '../components/WaitingBoardView.jsx';
import { bookingApi } from '../lib/public-booking.mjs';
import { BOARD_REFRESH_MS, publicColumns } from '../lib/waiting-board.mjs';

/**
 * /board/:slug — the waiting room, on a screen the clinic does not control.
 *
 * Store-free like the booking page: it calls `public_waiting_board`, which answers with token
 * numbers and nothing else, and it renders no button that could book anything. There is no
 * "take a token" here on purpose — the booking page is where a patient books, and this page
 * exists to be *looked at*, from a television in the lounge or a link sent on WhatsApp.
 *
 * It re-asks every 15 s while the tab is visible, and when the answers stop arriving it says
 * so instead of leaving a stale queue on the wall looking live.
 */
export default function WaitingBoard() {
  const { slug: routeSlug } = useParams();
  const slug = String(routeSlug ?? '').trim();
  const [payload, setPayload] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [updatedAt, setUpdatedAt] = useState(null);
  const aliveRef = useRef(true);

  const load = useRef(null);
  load.current = async (quiet = false) => {
    if (!slug) {
      setLoading(false);
      setError('This link is missing the clinic’s address. Ask the clinic for the full link.');
      return;
    }
    if (!quiet) setRefreshing(true);
    try {
      const data = await bookingApi.board(slug);
      if (!aliveRef.current) return;
      if (data && data.found) {
        setPayload(data);
        setUpdatedAt(Date.now());
        setError('');
      } else if (data?.slow) {
        // Rate-limited: keep whatever is on the screen, and be honest about why it is old.
        setError('');
      } else if (data?.unmigrated) {
        setPayload(null);
        setError('This clinic has not switched its waiting room on yet.');
      } else {
        setPayload(null);
        setError('This clinic is not showing its waiting room right now.');
      }
    } catch (e) {
      if (!aliveRef.current) return;
      // A single failed poll must not blank a board that is already up: the numbers stay,
      // the footer grows older, and the stale note appears on its own.
      setError((prev) => (payload ? prev : (e?.message ?? 'Could not reach the clinic.')));
    } finally {
      if (aliveRef.current) { setLoading(false); setRefreshing(false); }
    }
  };

  useEffect(() => {
    aliveRef.current = true;
    load.current?.(false);
    const tick = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      load.current?.(true);
    };
    const timer = setInterval(tick, BOARD_REFRESH_MS);
    const onVisible = () => { if (document.visibilityState === 'visible') load.current?.(true); };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      aliveRef.current = false;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug]);

  const columns = useMemo(() => publicColumns(payload), [payload]);
  const clinicName = payload?.clinic?.name ?? '';

  return (
    <div className="pub pub-board">
      <main className="pub-board-main">
        <WaitingBoardView
          clinic={clinicName}
          columns={columns}
          dayIso={payload?.board_date ?? null}
          updatedAt={updatedAt}
          loading={loading}
          refreshing={refreshing}
          error={error}
          emptyNote="The queue for today has not started."
        />
      </main>
      <footer className="pub-board-foot">
        <span>This screen shows today’s token numbers only — no names, and no way to book from here.</span>
        <span>Bookings are made at the clinic, or on the clinic’s booking link.</span>
      </footer>
    </div>
  );
}
