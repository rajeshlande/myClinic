import { useState } from 'react';
import { Link } from 'react-router';
import { useKit } from '../uikit/KitContext.jsx';
import { useMediaQuery } from '../../lib/use-media-query.js';
import { useElementWidth } from '../../lib/use-element-width.js';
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

/**
 * Where the shells change, in the list's own pixels.
 *
 * These are the widths at which the column sets actually fit, measured with
 * scripts/qa/ui-list.mjs (which now also fails if a table scrolls inside its card):
 * the eight-column patient register needs ~980px, and anything under ~600px is a stack
 * of cards, not a table with two columns.
 */
const CARD_FLIP_AT = 600;
const DEEP_AT = 960;
const WIDE_AT = 1060;

const DASH = <span className="faint">—</span>;

const isEmpty = (value) => value === null || value === undefined || value === '';

/** The card's title line keeps the amount; it does not keep a placeholder dash. */
const trailingValue = (column, row, context) => Boolean(column) && !isEmpty(column.render ? column.render(row, context) : row[column.key]);

/** Does this cell have anything to say? Used by the card shell, which omits blanks. */
const hasValue = (column, row, context) => !isEmpty(column.render ? column.render(row, context) : row[column.key]);

const cell = (column, row, context) => {
  const value = column.render ? column.render(row, context) : row[column.key];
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
  // `false` = show every row and no footer. A five-row summary table does not need
  // "1–5 of 5"; a list that can grow past a screen does.
  paging = {},
  foot = null,
  empty = null,
  density = 'comfortable',
  busy = false,
  shell,
  maxPriority,
  className = '',
}) {
  const { Button, Select } = useKit();
  const coarse = useMediaQuery('(pointer: coarse)');
  // How many columns fit is a question about this list's own width, not the window's.
  // Until the first measurement lands (server render, or a browser without
  // ResizeObserver) the viewport is the best available guess — the same guess the CSS
  // breakpoints make, so the first frame and the settled one agree.
  const [listRef, width] = useElementWidth();
  const mid = useMediaQuery('(min-width: 880px)');
  const measured = width > 0;

  const view = shell ?? ((measured ? width >= CARD_FLIP_AT : mid) ? 'table' : 'cards');
  // Three depths: the row's identity (1), the context columns (2), and the detail that
  // needs a genuinely wide list (3). Measured, not assumed — see COLUMN_BUDGET.
  // A card has no columns to run out of room for: every priority is shown, so the card
  // shell is the information-complete one and the table is what sheds detail.
  const depth = maxPriority ?? (view === 'cards' ? 3 : measured
    ? (width >= WIDE_AT ? 3 : width >= DEEP_AT ? 2 : 1)
    : 2);
  const pageable = paging !== false;
  const size = paging.size ?? pageSize(coarse);
  const [shown, setShown] = useState(size);

  const over = pageWindow(shown, rows.length);
  const visible = pageable ? rows.slice(0, Math.max(0, Math.min(shown, rows.length))) : rows;
  const columnsAt = columns.filter((column) => (column.priority ?? 1) <= depth);
  // A cell may ask whether a column survived the budget: a row whose own date or phone
  // column was dropped at this width carries it under the title instead of leaving a
  // band of white space where a column used to be.
  const shownKeys = new Set(columnsAt.map((column) => column.key));
  const context = { depth, has: (key) => shownKeys.has(key) };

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
      {toolbar ? <div className="record-toolbar">{toolbar}</div> : null}
      {/* Sort last: it sits at the far right, after whatever the page put in the toolbar. */}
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
    </div>
  ) : null;

  if (busy) {
    return (
      <div className={`record-list ${className}`.trim()} aria-busy="true" ref={listRef}>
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
    const content = cell(column, row, context);
    // A row without a destination (a patient that no longer exists, a summary row) is
    // text, not a link — never a link to nowhere.
    const to = href ? href(row) : null;
    if (!to) return <span className="record-link-static">{content}</span>;
    return (
      <Link className="record-link" to={to} aria-label={rowLabel ? rowLabel(row) : undefined}>{content}</Link>
    );
  };

  const card = (
    <>
      <ul className="record-cards" aria-label={label}>
        {visible.map((rowItem) => {
          const title = columnsAt.find((column) => column.card === 'title');
          const sub = columnsAt.find((column) => column.card === 'sub');
          const trailing = columnsAt.find((column) => column.card === 'trailing');
          const fields = columnsAt.filter((column) => (column.card ?? 'field') === 'field');
          const hasFields = fields.some((column) => hasValue(column, rowItem, context));
          return (
            <li key={rowKey(rowItem)} className="record-card">
              {title || trailing ? (
                <div className="record-card-head">
                  <div className="record-card-title">{titleOf(rowItem)}</div>
                  {trailing && trailingValue(trailing, rowItem, context) ? (
                    <span className={`record-card-trailing${trailing.numeric ? ' record-num' : ''}`}>{cell(trailing, rowItem, context)}</span>
                  ) : null}
                </div>
              ) : null}
              {sub ? <div className="record-sub">{cell(sub, rowItem, context)}</div> : null}
              {hasFields ? (
                <dl className="record-fields">
                  {fields.map((column) => {
                    // A dash is a table's way of holding a column open. On a card it is
                    // just noise, so an empty field is left out rather than filled in.
                    if (!hasValue(column, rowItem, context)) return null;
                    return (
                      <div key={column.key} className="record-field">
                        <dt className="record-label">{column.header}</dt>
                        <dd className={`record-value${column.numeric ? ' record-num' : ''}`}>{cell(column, rowItem, context)}</dd>
                      </div>
                    );
                  })}
                </dl>
              ) : null}
              {actions ? <div className="record-card-actions">{actions(rowItem)}</div> : null}
            </li>
          );
        })}
      </ul>
      {foot ? (
        <div className="record-total">
          {columnsAt.map((column) => (foot[column.key] === undefined || foot[column.key] === null ? null : (
            <span key={column.key} className={column.numeric ? 'record-num' : undefined}>
              {/* A number needs its label; the word "Total" does not need to be called "Method". */}
              {column.numeric ? <span className="record-label">{column.header}</span> : null} {foot[column.key]}
            </span>
          )))}
        </div>
      ) : null}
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
                className={[column.numeric ? 'record-num' : '', column.card === 'title' ? 'record-title-cell' : ''].filter(Boolean).join(' ') || undefined}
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
                <td
                  key={column.key}
                  className={[column.numeric ? 'record-num' : '', column.card === 'title' ? 'record-title-cell' : ''].filter(Boolean).join(' ') || undefined}
                >
                  {column.card === 'title' ? titleOf(rowItem)
                    : column.card === 'sub' ? <span className="record-sub">{cell(column, rowItem, context)}</span>
                      : cell(column, rowItem, context)}
                </td>
              ))}
              {actions ? <td className="record-actions"><div className="record-actions-inner">{actions(rowItem)}</div></td> : null}
            </tr>
          ))}
        </tbody>
        {foot ? (
          <tfoot>
            <tr>
              {columnsAt.map((column) => (
                <td
                  key={column.key}
                  className={[column.numeric ? 'record-num' : '', column.card === 'title' ? 'record-title-cell' : ''].filter(Boolean).join(' ') || undefined}
                >
                  {foot[column.key] ?? null}
                </td>
              ))}
              {actions ? <td className="record-actions" /> : null}
            </tr>
          </tfoot>
        ) : null}
      </table>
    </div>
  );

  return (
    <div className={`record-list ${className}`.trim()} ref={listRef}>
      {head}
      {rows.length === 0
        ? (empty ?? <p className="small muted">Nothing to show yet.</p>)
        : (view === 'table' ? table : card)}
      {rows.length && pageable ? (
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
