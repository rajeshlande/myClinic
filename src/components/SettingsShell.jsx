/**
 * The settings shell: a title, a rail of grouped sections, and the pane that holds one.
 *
 * The rail is the redesign's one structural change. Nine sections across the top of the
 * page did not fit 1440px — "Plan & data" and "Branches" sat past the right edge with
 * nothing telling a person they were there — and a front-desk seat, which sees only four
 * of the nine, was offered the same strip as the owner. Grouped vertically, the eye lands
 * on the group it needs and every section is reachable without a horizontal scroll.
 *
 * `role="tablist"` is kept, and vertical: the sections are still tabs over one panel, and
 * every existing link, test and QA script addresses them by that role and their names.
 */
import { useEffect, useRef } from 'react';
import { ShieldCheck } from 'lucide-react';

export default function SettingsShell({ groups, activeTab, onSelect, roleLabel, roleBlurb, notice, children }) {
  // On a phone the rail is a scrolling strip, so the section you are reading may be
  // off the edge of it. Whenever the section changes — including on first paint — the
  // selected chip is brought to the middle, so the strip always says where you are.
  const railRef = useRef(null);
  useEffect(() => {
    const chip = railRef.current?.querySelector('[role="tab"][aria-selected="true"]');
    chip?.scrollIntoView({ block: 'nearest', inline: 'center' });
  }, [activeTab]);

  // A vertical tablist still has to answer the arrow keys.
  function onKeyDown(event) {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    const tabs = [...event.currentTarget.querySelectorAll('[role="tab"]')];
    if (!tabs.length) return;
    const here = tabs.indexOf(event.target.closest('[role="tab"]'));
    const index = here < 0 ? 0 : here;
    const next = event.key === 'Home' ? 0
      : event.key === 'End' ? tabs.length - 1
        : (index + (event.key === 'ArrowDown' ? 1 : -1) + tabs.length) % tabs.length;
    event.preventDefault();
    tabs[next].focus();
    tabs[next].click();
  }

  return (
    <div className="page settings-page stack" style={{ gap: 14 }}>
      {notice}

      <div className="settings-shell">
        <div
          ref={railRef}
          className="settings-rail" role="tablist" aria-label="Settings sections"
          aria-orientation="vertical" onKeyDown={onKeyDown}
        >
          {groups.map((group) => (
            <div className="settings-rail-group" key={group.label}>
              {/* The group name is a signpost, not a heading: the tabs keep their exact
                  names, which is what every link and test addresses them by. */}
              <div className="settings-rail-label" aria-hidden="true">{group.label}</div>
              {group.items.map((item) => {
                const Icon = item.icon;
                const selected = item.value === activeTab;
                return (
                  <button
                    key={item.value}
                    type="button"
                    role="tab"
                    id={`settings-tab-${item.value}`}
                    aria-selected={selected}
                    aria-controls="settings-panel"
                    tabIndex={selected ? 0 : -1}
                    className="settings-rail-item"
                    onClick={() => onSelect(item.value)}
                  >
                    {Icon ? <Icon size={15} strokeWidth={2.1} /> : null}
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </div>
          ))}

          {/* Who is looking at this screen, and what that seat may change. It used to be
              a full-width bar above the tabs; it belongs with the navigation. */}
          <div className="settings-rail-foot" title={roleBlurb}>
            <ShieldCheck size={14} />
            <div>
              <div className="settings-rail-foot-line">Signed in as <strong>{roleLabel}</strong></div>
              <div className="settings-rail-foot-blurb">{roleBlurb}</div>
            </div>
          </div>
        </div>
        <div
          className="settings-pane" id="settings-panel" role="tabpanel"
          aria-labelledby={`settings-tab-${activeTab}`} tabIndex={-1}
        >
          {children}
        </div>
      </div>
    </div>
  );
}
