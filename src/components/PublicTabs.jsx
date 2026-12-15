import { useRef } from 'react';
import { useNavigate } from 'react-router';
import { CalendarDays, Ticket } from 'lucide-react';

/**
 * The two things the public page can be: booking, and the room you are waiting in.
 *
 * Short labels on purpose — "Book" and "My token" hold one line at 390 px, where "Book an
 * appointment" wrapped and made the tab bar taller than the header above it.
 *
 * A real `tablist`, not two links wearing a tab's clothes. That distinction is the reason
 * `PublicBooking.jsx` carries a comment refusing one for its date toggles: a tab must *disclose a
 * panel* — `aria-selected`, `aria-controls`, one panel visible at a time, arrow keys between them —
 * and a row of buttons that navigates is a nav, not a tablist. These two do disclose panels, and
 * both panels exist in the same page, so every promise the role makes is one the markup keeps.
 *
 * The URL is still the tab's address (`/book/<slug>` and `/book/<slug>/waiting`), so a tab can be
 * sent to a patient, bookmarked, and reached with the back button — which is most of why anyone
 * wanted tabs here. The panel ids are fixed rather than generated, because there are exactly two
 * and a `useId` would put a colon in an `aria-controls` for no benefit.
 */
export const PANEL_IDS = { book: 'pub-panel-book', waiting: 'pub-panel-waiting' };

export default function PublicTabs({ slug, active }) {
  const navigate = useNavigate();
  const refs = useRef({});

  const tabs = [
    { key: 'book', label: 'Book', icon: CalendarDays, to: `/book/${encodeURIComponent(slug)}` },
    { key: 'waiting', label: 'My token', icon: Ticket, to: `/book/${encodeURIComponent(slug)}/waiting` },
  ];

  /**
   * Arrow keys move between tabs and select as they go — the automatic-activation pattern, which
   * is right here because switching tabs costs nothing (both panels are already in the page and
   * neither fetches on mount). Home and End go to the ends.
   */
  function onKeyDown(event, index) {
    const { key } = event;
    let next = null;
    if (key === 'ArrowRight') next = (index + 1) % tabs.length;
    else if (key === 'ArrowLeft') next = (index - 1 + tabs.length) % tabs.length;
    else if (key === 'Home') next = 0;
    else if (key === 'End') next = tabs.length - 1;
    if (next == null) return;
    event.preventDefault();
    const target = tabs[next];
    refs.current[target.key]?.focus?.();
    if (target.key !== active) navigate(target.to);
  }

  return (
    <div className="pub-tabs" role="tablist" aria-label="This clinic’s page">
      {tabs.map((tab, index) => {
        const Icon = tab.icon;
        const selected = tab.key === active;
        return (
          <button
            key={tab.key}
            type="button"
            role="tab"
            id={`pub-tab-${tab.key}`}
            aria-selected={selected}
            aria-controls={PANEL_IDS[tab.key]}
            // Roving tabindex: one stop for the pair, arrows inside it.
            tabIndex={selected ? 0 : -1}
            className={`pub-tab ${selected ? 'selected' : ''}`}
            onClick={() => { if (!selected) navigate(tab.to); }}
            onKeyDown={(event) => onKeyDown(event, index)}
            ref={(node) => { refs.current[tab.key] = node; }}
          >
            <Icon size={15} />
            {tab.label}
          </button>
        );
      })}
    </div>
  );
}
