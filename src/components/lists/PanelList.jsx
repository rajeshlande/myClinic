import { useState } from 'react';
import { Link } from 'react-router';
import { useKit } from '../uikit/KitContext.jsx';
import { RecordList } from './RecordList.jsx';

/**
 * A list inside a card on a screen that already has its own title — plan §4.2.
 *
 * The rule the plan sets: a secondary list is never unbounded. It shows `cap` rows of the
 * same row anatomy the screen's own list uses (compact density), and if there are more it
 * says so and offers them, in place. Five panels in this app grew without limit; a card
 * that is fine with three records and unreadable with forty is the bug this fixes.
 *
 * `ViewAll` is the other exit: when another screen can show the whole thing, that screen
 * is linked from the card head rather than reimplemented here.
 */
export function PanelList({
  label,
  columns = [],
  rows = [],
  cap = 5,
  rowKey = (row) => row.id,
  rowLabel,
  href,
  actions,
  empty = null,
  className = '',
}) {
  const { Button } = useKit();
  const [expanded, setExpanded] = useState(false);
  const hidden = Math.max(0, rows.length - cap);
  const visible = expanded ? rows : rows.slice(0, cap);

  return (
    <div className={`panel-list ${className}`.trim()}>
      <RecordList
        label={label}
        columns={columns}
        rows={visible}
        rowKey={rowKey}
        rowLabel={rowLabel}
        href={href}
        actions={actions}
        density="compact"
        paging={false}
        empty={empty}
      />
      {hidden ? (
        <div className="record-foot">
          <span className="tiny muted">{`${visible.length} of ${rows.length}`}</span>
          <Button
            size="sm"
            variant="subtle"
            onClick={() => setExpanded((current) => !current)}
            aria-expanded={expanded}
          >
            {expanded ? 'Show fewer' : `Show ${hidden} more`}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

/** The `View all →` exit in a card head, when another screen owns the full list. */
export function ViewAll({ to, children = 'View all', state = null }) {
  return <Link className="btn ghost sm no-print" to={to} state={state}>{children}</Link>;
}
