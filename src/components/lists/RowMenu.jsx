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
 * - Escape closes and returns focus to the trigger; Arrow keys move between items; a
 *   click anywhere else closes; scrolling closes rather than leaving a panel behind.
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { MoreHorizontal } from 'lucide-react';

const PANEL_WIDTH = 208;

export function RowMenu({ label = 'More actions', items = [], className = '' }) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState(null);
  const triggerRef = useRef(null);
  const panelRef = useRef(null);
  const enabled = items.filter((item) => !item.disabled && !item.hidden);
  if (!enabled.length) return null;

  useLayoutEffect(() => {
    if (!open) { setPos(null); return; }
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
    const close = () => setOpen(false);
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    window.addEventListener('resize', close);
    window.addEventListener('scroll', close, true);
    panelRef.current?.querySelector('button:not(:disabled)')?.focus();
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
      {open ? (
        <div
          ref={panelRef}
          role="menu"
          aria-label={label}
          className="record-menu-panel"
          style={pos ? { top: pos.top, left: pos.left } : { visibility: 'hidden' }}
        >
          {enabled.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.key ?? item.label}
                type="button"
                role="menuitem"
                className={`record-menu-item${item.danger ? ' danger' : ''}`}
                onClick={() => { setOpen(false); triggerRef.current?.focus(); item.onSelect?.(); }}
              >
                {Icon ? <Icon size={15} aria-hidden="true" /> : null}
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>
      ) : null}
    </span>
  );
}
