/**
 * The `⋯` at the end of a row: everything that is not one of the two inline actions.
 *
 * Rules it keeps, so a row never becomes a toolbar:
 *
 * - one disclosure button, `aria-haspopup="menu"`, `aria-expanded` told the truth;
 * - the panel is `position: fixed` and placed from the trigger's rectangle, because a
 *   table row lives inside `.record-table-wrap { overflow-x: auto }` — which computes
 *   the other axis to `auto` too, so an absolutely positioned panel would be clipped by
 *   a 56px-tall row;
 * - the panel is portalled to `document.body`. It sits inside `.record-actions-inner`,
 *   which is `position: relative; z-index: 1` so the row's buttons stay above the
 *   stretched row link — and that makes a stacking context, so the next row's identical
 *   `z-index: 1` painted over the open panel. A portal takes the panel out of every row's
 *   stacking context, so `z-index: 60` means what it says;
 * - Escape closes and returns focus to the trigger; Arrow keys move between items; a
 *   click anywhere else closes; scrolling closes rather than leaving a panel behind;
 * - a disabled item keeps its place and prints its reason underneath, because a `title`
 *   is not available to a touch screen.
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { MoreHorizontal } from 'lucide-react';

const PANEL_WIDTH = 208;

export function RowMenu({ label = 'More actions', items = [], className = '' }) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState(null);
  const triggerRef = useRef(null);
  const panelRef = useRef(null);
  // When the panel opened. Focusing an item that sits below the fold scrolls the page,
  // and this menu closes on scroll so a fixed panel never drifts away from its row —
  // which meant the menu shut itself the instant it opened near the bottom of the
  // window. Focus is placed without scrolling, and a scroll that arrives in the same
  // breath as the open is the browser's own, not the user's.
  const openedAt = useRef(0);
  const visible = items.filter((item) => !item.hidden);
  if (!visible.length) return null;

  useLayoutEffect(() => {
    if (!open) { setPos(null); return; }
    openedAt.current = performance.now();
    const rect = triggerRef.current.getBoundingClientRect();
    const below = rect.bottom + 6;
    // Flip above when there is no room below, so the last row of a list is usable.
    const height = panelRef.current?.offsetHeight ?? 0;
    const top = height && below + height > window.innerHeight - 8 ? rect.top - height - 6 : below;
    setPos({ top: Math.max(8, top), left: Math.max(8, Math.min(rect.right - PANEL_WIDTH, window.innerWidth - PANEL_WIDTH - 8)) });
  }, [open]);

  useEffect(() => {
    if (!open) return undefined;
    const onDown = (event) => { if (!panelRef.current?.contains(event.target) && !triggerRef.current?.contains(event.target)) setOpen(false); };
    const onKey = (event) => {
      if (event.key === 'Escape') { event.stopPropagation(); setOpen(false); triggerRef.current?.focus(); return; }
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
      event.preventDefault();
      const focusable = [...(panelRef.current?.querySelectorAll('button:not(:disabled)') ?? [])];
      if (!focusable.length) return;
      const index = focusable.indexOf(document.activeElement);
      const next = event.key === 'ArrowDown' ? (index + 1) % focusable.length : (index - 1 + focusable.length) % focusable.length;
      focusable[index === -1 ? 0 : next].focus();
    };
    const close = () => {
      if (performance.now() - openedAt.current < 150) return;
      setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    window.addEventListener('resize', close);
    window.addEventListener('scroll', close, true);
    panelRef.current?.querySelector('button:not(:disabled)')?.focus({ preventScroll: true });
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', close);
      window.removeEventListener('scroll', close, true);
    };
  }, [open]);

  return (
    <span className={`record-menu ${className}`.trim()}>
      <button
        ref={triggerRef}
        type="button"
        className="icon-btn"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
      >
        <MoreHorizontal size={17} />
      </button>
      {open ? createPortal(
        <div
          ref={panelRef}
          role="menu"
          aria-label={label}
          className="record-menu-panel"
          style={pos ? { top: pos.top, left: pos.left } : { visibility: 'hidden' }}
        >
          {visible.map((item) => {
            const Icon = item.icon;
            const hint = item.disabled ? item.hint : '';
            return (
              <button
                key={item.key ?? item.label}
                type="button"
                role="menuitem"
                className={`record-menu-item${item.danger ? ' danger' : ''}`}
                disabled={item.disabled}
                title={hint || undefined}
                onClick={() => { setOpen(false); triggerRef.current?.focus(); item.onSelect?.(); }}
              >
                {Icon ? <Icon size={15} aria-hidden="true" /> : null}
                <span className="record-menu-text">
                  <span>{item.label}</span>
                  {/* The reason a disabled item cannot run, printed in the panel because a
                      `title` is not available to a phone. It is aria-hidden so the item is
                      still announced as "Open WhatsApp" (unavailable), with the reason as
                      its description from the title, rather than renamed by it. */}
                  {hint ? <span className="record-menu-hint" aria-hidden="true">{hint}</span> : null}
                </span>
              </button>
            );
          })}
        </div>,
        document.body,
      ) : null}
    </span>
  );
}
