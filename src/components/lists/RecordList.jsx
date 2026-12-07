import { useState } from 'react';
import { Link } from 'react-router';
import { useKit } from '../uikit/KitContext.jsx';
import { useMediaQuery } from '../../lib/use-media-query.js';
import { pageSize, pageWindow } from '../../lib/list-view.mjs';

/**
 * One record list, rendered as a table or as cards, from one column spec.
 *
 * The design record is docs/LIST-VIEWS-REDESIGN-PLAN.md. The short version:
 *
 * - a column declares what it *is* (`header`, `priority`, `numeric`, `card`), and the
 *   list decides how to show it at the current width;
 * - priority 1 is always visible, 2 from 880px, 3 from 1180px — a field never
 *   disappears without a breakpoint explaining why;
 * - there is exactly one navigation target per row (`href`), rendered as a link whose
 *   accessible name is `rowLabel(row)`; `actions` are siblings above it, never nested;
 * - numbers are right-aligned and tabular wherever they appear.
 *
 * `shell` and `maxPriority` exist so a test — and the preview gallery — can ask for a
 * specific rendering instead of depending on the viewport.
 */

const DASH = <span className="faint">—</span>;

const isEmpty = (value) => value === null || value === undefined || value === '';

/** The card's title line keeps the amount; it does not keep a placeholder dash. */
const trailingValue = (column, row) => !isEmpty(column.render ? column.render(row) : row[column.key]);

const cell = (column, row) => {
  const value = column.render ? column.render(row) : row[column.key];
  return value === null || value === undefined || value === '' ? DASH : value;
};

export function RecordList({
  label,
  heading,
  columns = [],
  rows = [],
  rowKey = (row) => row.id,
  rowLabel,
  href,
  actions,
  toolbar = null,
  sort = null,
  paging = {},
  empty = null,
  density = 'comfortable',
  busy = false,
  shell,
  maxPriority,
  className = '',
}) {
  const { Button, Select } = useKit();
  const coarse = useMediaQuery('(pointer: coarse)');
  const wide = useMediaQuery('(min-width: 1180px)');
  const mid = useMediaQuery('(min-width: 880px)');

  const view = shell ?? (mid ? 'table' : 'cards');
  const depth = maxPriority ?? (wide ? 3 : 2);
  const size = paging.size ?? pageSize(coarse);
  const [shown, setShown] = useState(size);

  const over = pageWindow(shown, rows.length);
  const visible = rows.slice(0, Math.max(0, Math.min(shown, rows.length)));
  const columnsAt = columns.filter((column) => (column.priority ?? 1) <= depth);

  // The page usually owns the card title; `heading` is for the gallery and for a
  // screen that wants the count next to the list itself.
  const head = heading || sort || toolbar ? (
    <div className="record-head">
      {heading ? (
        <h3 className="record-heading">
          {heading}
          <span className="record-count">{rows.length}</span>
        </h3>
      ) : null}
      {sort ? (
        <Select
          aria-label={`Sort ${label.toLowerCase()}`}
          value={sort.value}
          onChange={(event) => sort.onChange(event.target.value)}
          className="record-sort"
        >
          {sort.options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
        </Select>
      ) : null}
      {toolbar ? <div className="record-toolbar">{toolbar}</div> : null}
    </div>
  ) : null;

  if (busy) {
    return (
      <div className={`record-list ${className}`.trim()} aria-busy="true">
        {head}
        <div className="record-skeletons" aria-hidden="true">
          {[0, 1, 2].map((key) => <div key={key} className="record-skeleton" />)}
        </div>
      </div>
    );
  }

  const titleOf = (row) => {
    const column = columnsAt.find((candidate) => candidate.card === 'title');
    if (!column) return null;
    const content = cell(column, row);
    return href
      ? <Link className="record-link" to={href(row)} aria-label={rowLabel ? rowLabel(row) : undefined}>{content}</Link>
      : <span className="record-link-static">{content}</span>;
  };

  const card = (
    <>
      <ul className="record-cards" aria-label={label}>
        {visible.map((rowItem) => {
          const title = columnsAt.find((column) => column.card === 'title');
          const sub = columnsAt.find((column) => column.card === 'sub');
          const trailing = columnsAt.find((column) => column.card === 'trailing');
          const fields = columnsAt.filter((column) => {
            const role = column.card ?? 'field';
            return role === 'field';
          });
          return (
            <li key={rowKey(rowItem)} className="record-card">
              {title || trailing ? (
                <div className="record-card-head">
                  <div className="record-card-title">{titleOf(rowItem)}</div>
                  {trailingValue(trailing, rowItem) ? (
                    <span className={`record-card-trailing${trailing.numeric ? ' record-num' : ''}`}>{cell(trailing, rowItem)}</span>
                  ) : null}
                </div>
              ) : null}
              {sub ? <div className="record-sub">{cell(sub, rowItem)}</div> : null}
              {fields.length ? (
                <dl className="record-fields">
                  {fields.map((column) => (
                    <div key={column.key} className="record-field">
                      <dt className="record-label">{column.header}</dt>
                      <dd className={`record-value${column.numeric ? ' record-num' : ''}`}>{cell(column, rowItem)}</dd>
                    </div>
                  ))}
                </dl>
              ) : null}
              {actions ? <div className="record-card-actions">{actions(rowItem)}</div> : null}
            </li>
          );
        })}
      </ul>
    </>
  );

  const table = (
    <div className="record-table-wrap">
      <table className={`record-table${density === 'compact' ? ' compact' : ''}`} aria-label={label}>
        <thead>
          <tr>
            {columnsAt.map((column) => (
              <th
                key={column.key}
                scope="col"
                className={column.numeric ? 'record-num' : undefined}
                style={column.width ? { width: column.width } : undefined}
              >
                {column.header}
              </th>
            ))}
            {/* aria-label, not a visually hidden span: an absolutely positioned
                .sr-only inside a horizontally scrolling wrapper is not clipped by it,
                so it widened the page by 230px at 390px wide. */}
            {actions ? <th scope="col" aria-label="Actions" className="record-actions-head" /> : null}
          </tr>
        </thead>
        <tbody>
          {visible.map((rowItem) => (
            <tr key={rowKey(rowItem)}>
              {columnsAt.map((column) => (
                <td key={column.key} className={column.numeric ? 'record-num' : undefined}>
                  {column.card === 'title' ? titleOf(rowItem)
                    : column.card === 'sub' ? <span className="record-sub">{cell(column, rowItem)}</span>
                      : cell(column, rowItem)}
                </td>
              ))}
              {actions ? <td className="record-actions"><div className="record-actions-inner">{actions(rowItem)}</div></td> : null}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );

  return (
    <div className={`record-list ${className}`.trim()}>
      {head}
      {rows.length === 0
        ? (empty ?? <p className="small muted">Nothing to show yet.</p>)
        : (view === 'table' ? table : card)}
      {rows.length ? (
        <div className="record-foot">
          <span className="tiny muted">{over.label}</span>
          {over.hasMore ? (
            <Button size="sm" variant="subtle" onClick={() => setShown((current) => current + size)}>
              Show {Math.min(size, over.more)} more
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
