import { useEffect, useRef, useState } from 'react';
import { Maximize2, Minimize2 } from 'lucide-react';
import { tokenLabel } from '../lib/logic.mjs';
import { BOARD_STRIP_LIMIT, ageText, boardDayLabel, clockText, isStale } from '../lib/waiting-board.mjs';

/**
 * The waiting-room board, sized for a room.
 *
 * It is one component because it is one surface: the desk opens it on the lounge TV from the
 * queue, and the same board answers at `/board/:slug` from the public booking link. What
 * differs is only where the numbers come from — `deskColumns()` or `publicColumns()`, both
 * reducing to token numbers — so the thing on the wall cannot drift from the thing the desk
 * is working from.
 *
 * Rules this screen keeps, because it is read by strangers in a waiting room:
 *  - no patient name, phone, reference or reason is rendered, ever (there is nothing to render:
 *    neither reader puts one in the payload the board is built from);
 *  - the same number can belong to two doctors, so a token is always under a doctor's name and
 *    the footer tells the patient to wait for a personal call;
 *  - it says how old its numbers are, and stops calling itself live when it has gone quiet.
 */
export default function WaitingBoardView({
  clinic = '',
  columns = [],
  dayIso = null,
  updatedAt = null,
  loading = false,
  error = '',
  emptyNote = 'No tokens have been issued today.',
  refreshing = false,
}) {
  const shellRef = useRef(null);
  const [full, setFull] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  // The clock and the age of the numbers move even when nothing else does: a board that has
  // frozen has to look frozen.
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 10_000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    const onChange = () => setFull(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);

  const toggleFullscreen = async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await (shellRef.current ?? document.documentElement).requestFullscreen?.();
    } catch {
      // A browser that refuses full screen (an old tablet, an embedded webview) still shows
      // the board; nothing about the queue depends on this succeeding.
    }
  };

  const stale = isStale(updatedAt, now);
  const day = dayIso ? boardDayLabel(`${dayIso}T09:00:00`) : boardDayLabel(new Date());

  return (
    <div className="waitboard" ref={shellRef}>
      <header className="waitboard-head">
        <div className="waitboard-id">
          <div className="waitboard-clinic">{clinic || 'Waiting room'}</div>
          <div className="waitboard-day">{day} · Waiting room</div>
        </div>
        <div className="waitboard-clock" aria-hidden="true">{clockText(new Date(now))}</div>
        <button type="button" className="waitboard-full" onClick={toggleFullscreen}
          aria-label={full ? 'Leave full screen' : 'Show full screen'}>
          {full ? <Minimize2 size={18} /> : <Maximize2 size={18} />}
        </button>
      </header>

      {error ? (
        <div className="waitboard-empty">
          <b>{error}</b>
          <span>The numbers on this screen are unavailable. Ask at the desk.</span>
        </div>
      ) : loading && !columns.length ? (
        <div className="waitboard-empty"><b>Loading the queue…</b></div>
      ) : !columns.length ? (
        <div className="waitboard-empty">
          <b>No doctors on the board right now.</b>
          <span>Ask at the desk.</span>
        </div>
      ) : (
        <div className={`waitboard-grid cols-${Math.min(columns.length, 4)}`}>
          {columns.map((col) => {
            const shown = col.next.slice(0, BOARD_STRIP_LIMIT);
            const more = col.next.length - shown.length;
            return (
              <section className="waitboard-col" key={col.id}>
                <div className="waitboard-doc">
                  {/* The doctor's colour lives in a swatch beside the name, not in a bar along the
                      top edge: an accent border drawn over a rounded card is the shape that makes
                      a screen look machine-made (impeccable's border-accent-on-rounded rule), and
                      on a television the swatch reads at a glance without competing with the token
                      that is the point of the card. */}
                  <b>
                    <span className="waitboard-swatch" aria-hidden="true"
                      style={{ background: col.color || 'var(--wb-accent)' }} />
                    <span className="waitboard-doc-name">{col.name}</span>
                  </b>
                  {col.specialty ? <span>{col.specialty}</span> : null}
                </div>
                <div className="waitboard-now">
                  <span className="waitboard-eyebrow">Now serving</span>
                  <div className={`waitboard-token ${col.serving == null ? 'is-idle' : ''}`}>
                    {col.serving == null ? tokenLabel(null) : tokenLabel(col.serving)}
                  </div>
                </div>
                <div className="waitboard-strip">
                  <span className="waitboard-eyebrow">Called next</span>
                  {shown.length ? (
                    <div className="waitboard-chips">
                      {shown.map((no) => <span className="waitboard-chip" key={no}>{tokenLabel(no)}</span>)}
                      {more > 0 ? <span className="waitboard-chip more">+{more}</span> : null}
                    </div>
                  ) : <div className="waitboard-none">None waiting</div>}
                </div>
                <div className="waitboard-col-foot">
                  <span>{col.expected} yet to arrive</span>
                  <span>{col.done} seen</span>
                </div>
              </section>
            );
          })}
        </div>
      )}

      <footer className="waitboard-foot">
        <span className="waitboard-wait">Please wait in the lounge until staff call you by name. A token number on its own is not a call.</span>
        <span className={`waitboard-age ${stale ? 'is-stale' : ''}`}>
          {stale
            ? 'This screen has stopped updating — ask at the desk.'
            : updatedAt
              ? `Numbers from ${ageText(updatedAt, now)}${refreshing ? ' · refreshing' : ' · updates by itself'}`
              : emptyNote}
        </span>
      </footer>
    </div>
  );
}
