import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { createServer } from './helpers/vite-server.mjs';
import { readFileSync } from 'node:fs';

// Load JSX the same way as the application, without adding a browser test dependency.
const server = await createServer({ server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' });
after(async () => { await server.close(); });

const { sortRows, pageWindow, pageSize, PAGE_SIZE, PAGE_SIZE_COARSE } =
  await server.ssrLoadModule('/src/lib/list-view.mjs');
const { RecordList } = await server.ssrLoadModule('/src/components/lists/RecordList.jsx');
const { RowMenu } = await server.ssrLoadModule('/src/components/lists/RowMenu.jsx');
const { PanelList } = await server.ssrLoadModule('/src/components/lists/PanelList.jsx');

const el = React.createElement;
const render = (props) => renderToStaticMarkup(el(MemoryRouter, null, el(RecordList, props)));

/* ------------------------------------------------------------------ the rules */

test('one page size for every list, smaller on coarse pointers', () => {
  assert.equal(pageSize(false), PAGE_SIZE);
  assert.equal(pageSize(true), PAGE_SIZE_COARSE);
  assert.equal(PAGE_SIZE, 20);
  assert.equal(PAGE_SIZE_COARSE, 10);
});

test('sortRows reads numbers largest first, strings in numeric collation', () => {
  const rows = [
    { id: 'a', name: 'PT-10', amount: 900 },
    { id: 'b', name: 'PT-2', amount: 4500 },
    { id: 'c', name: 'Priya', amount: 0 },
  ];
  assert.deepEqual(sortRows(rows, 'name', { name: (row) => row.name }).map((row) => row.id), ['c', 'b', 'a'],
    'PT-2 sorts before PT-10, and a name sorts before a code');
  assert.deepEqual(sortRows(rows, 'amount', { amount: (row) => row.amount }).map((row) => row.id), ['b', 'a', 'c']);
});

test('most recent first means the newest row, not the oldest', () => {
  // ISO dates are strings, so a plain string comparator sorted them ascending and every
  // list labelled "Most recent first" showed its oldest record at the top.
  const visits = [
    { id: 'old', on: '2026-11-01' },
    { id: 'new', on: '2026-12-01' },
    { id: 'mid', on: '2026-11-15' },
  ];
  assert.deepEqual(sortRows(visits, 'recent', { recent: (row) => row.on }).map((row) => row.id), ['new', 'mid', 'old']);
  assert.deepEqual(sortRows(visits, 'due', { due: (row) => row.on }).map((row) => row.id), ['old', 'mid', 'new'], 'due soonest is the other direction');
  assert.deepEqual(
    sortRows([{ id: 'a', v: 2 }, { id: 'b', v: 9 }, { id: 'c', v: null }], 'visits', { visits: (row) => row.v }).map((row) => row.id),
    ['b', 'a', 'c'],
    'a count still reads largest first',
  );
});

test('sortRows is stable, sinks missing values, and leaves an unknown sort alone', () => {
  const rows = [
    { id: 'a', due: null },
    { id: 'b', due: '2026-11-08' },
    { id: 'c', due: '2026-11-08' },
  ];
  assert.deepEqual(sortRows(rows, 'due', { due: (row) => row.due }).map((row) => row.id), ['b', 'c', 'a'],
    'equal keys keep their order; a missing date goes last');
  const untouched = sortRows(rows, 'nonsense', { due: (row) => row.due });
  assert.equal(untouched, rows, 'an unknown sort must not silently reorder the list');
});

test('pageWindow clamps, counts and words the footer', () => {
  assert.deepEqual(pageWindow(10, 12), { from: 1, to: 10, more: 2, hasMore: true, label: '1–10 of 12' });
  assert.deepEqual(pageWindow(20, 12), { from: 1, to: 12, more: 0, hasMore: false, label: '12 of 12' });
  assert.equal(pageWindow(0, 0).label, 'No results');
  assert.equal(pageWindow(50, 12).to, 12, 'a shrinking list cannot claim to show 50 rows');
});

/* ------------------------------------------------------------------ the shells */

const columns = [
  { key: 'number', header: 'Invoice', priority: 1, card: 'title' },
  { key: 'patient', header: 'Patient', priority: 1, card: 'sub' },
  { key: 'issued', header: 'Issued', priority: 2 },
  { key: 'method', header: 'Method', priority: 3 },
  { key: 'total', header: 'Total', priority: 1, numeric: true, card: 'trailing' },
];
const rows = Array.from({ length: 12 }, (_, index) => ({
  id: `i${index}`,
  number: `INV-${String(index + 1).padStart(4, '0')}`,
  patient: `Patient ${index + 1}`,
  issued: '8 Nov 2026',
  method: 'UPI',
  total: '₹1,000',
}));
// A page size of 10 over 12 rows so the footer has something to say: the default is
// 20, which would show every row and make the paging assertions meaningless.
const base = {
  label: 'Invoices', columns, rows, paging: { size: 10 },
  href: (row) => `/invoice/${row.id}`, rowLabel: (row) => `Invoice ${row.number}`,
};

test('the table shell is a real table with one link per row', () => {
  const html = render({ ...base, shell: 'table', maxPriority: 2 });
  assert.match(html, /<table[^>]*aria-label="Invoices"/);
  assert.equal((html.match(/<th /g) ?? []).length, 4, 'three columns at priority 2, plus the actions header');
  assert.doesNotMatch(html, /<th[^>]*>Method</, 'a priority-3 column is not rendered at 880px');
  assert.equal((html.match(/<a class="record-link"/g) ?? []).length, 10, 'one link per visible row — never one per cell');
  assert.match(html, /aria-label="Invoice INV-0001"/);
  assert.match(html, /<th[^>]*class="record-num"/, 'the numeric column is right-aligned by class');
  assert.match(html, /1–10 of 12/);
  assert.match(html, /Show 2 more/);
});

test('priority 3 returns when there is room', () => {
  const html = render({ ...base, shell: 'table', maxPriority: 3 });
  assert.match(html, /<th[^>]*>Method</);
});

test('the card shell labels every value it shows', () => {
  const html = render({ ...base, shell: 'cards' });
  assert.match(html, /<ul class="record-cards" aria-label="Invoices">/);
  assert.equal((html.match(/<li class="record-card">/g) ?? []).length, 10);
  assert.match(html, /<dt class="record-label">Issued<\/dt>/, 'a card value without its label is an unlabelled number');
  assert.equal((html.match(/<a class="record-link"/g) ?? []).length, 10);
  assert.equal((html.match(/<th /g) ?? []).length, 0, 'a card shell has no table headers');
});

test('actions sit beside the link, never inside it', () => {
  const html = render({ ...base, shell: 'table', actions: () => [el('button', { key: 'c' }, 'Collect')] });
  assert.match(html, /record-actions-inner/);
  assert.doesNotMatch(html, /<a class="record-link"[^>]*>[^<]*<button/, 'a button inside the row link would be unreachable by keyboard');
});

test('empty and busy states render instead of a table', () => {
  const empty = render({ ...base, rows: [], shell: 'table', empty: el('p', null, 'No invoices here') });
  assert.match(empty, /No invoices here/);
  assert.doesNotMatch(empty, /<table/);
  const busy = render({ ...base, rows: [], busy: true });
  assert.match(busy, /aria-busy="true"/);
  assert.match(busy, /record-skeleton/);
});

test('a total row is a real tfoot, and a summary table does not page', () => {
  const html = render({
    ...base,
    shell: 'table',
    paging: false,
    foot: { number: 'Total', total: '₹12,000' },
  });
  assert.match(html, /<tfoot>/);
  assert.match(html, /<tfoot>.*Total.*₹12,000/s);
  assert.equal((html.match(/<a class="record-link"/g) ?? []).length, 12, 'paging={false} shows every row');
  assert.doesNotMatch(html, /record-foot/, 'a summary table does not say "12 of 12"');
  assert.doesNotMatch(html, /Show \d+ more/);
});

test('the card shell states the total once, labelled', () => {
  const html = render({ ...base, shell: 'cards', paging: false, foot: { total: '₹12,000' } });
  assert.match(html, /<div class="record-total">/);
  assert.match(html, /record-label">Total<\/span> ₹12,000/);
  assert.doesNotMatch(html, /<tfoot>/);
});

test('a card omits an empty field instead of printing a dash', () => {
  const html = render({
    ...base,
    // Every field on the first card is blank, so it earns no field grid at all; the
    // second keeps both of its own.
    rows: [{ ...rows[0], issued: '', method: '' }, { ...rows[1], issued: '9 Nov 2026' }],
    shell: 'cards',
  });
  assert.equal((html.match(/record-label">Issued</g) ?? []).length, 1, 'only the row that has a date shows the field');
  assert.equal((html.match(/record-fields/g) ?? []).length, 1, 'the empty card has no empty field grid at all');
});

test('a card shows every priority, because a card has no columns to run out of room for', () => {
  const html = render({ ...base, shell: 'cards' });
  assert.match(html, /record-label">Issued</, 'priority 2');
  assert.match(html, /record-label">Method</, 'priority 3');
});

test('a cell knows which columns survived the budget', () => {
  const columns = [
    { key: 'number', header: 'Invoice', priority: 1, card: 'title', render: (row, ctx) => `${row.number}${ctx.has('issued') ? '' : ' · no date column'}` },
    { key: 'issued', header: 'Issued', priority: 2 },
  ];
  const wide = render({ ...base, columns, shell: 'table', maxPriority: 2 });
  const narrow = render({ ...base, columns, shell: 'table', maxPriority: 1 });
  assert.equal((wide.match(/no date column/g) ?? []).length, 0, 'nothing is folded into the title while its column is on screen');
  assert.equal((narrow.match(/no date column/g) ?? []).length, 10, 'the title carries it once the column is gone');
});

test('a row with nowhere to go is text, not a link to nowhere', () => {
  const html = render({ ...base, shell: 'table', href: () => null });
  assert.equal((html.match(/<a /g) ?? []).length, 0);
  assert.match(html, /record-link-static/);
});

test('the overflow menu is a disclosure button until it is opened', () => {
  const html = renderToStaticMarkup(el(RowMenu, { label: 'More actions', items: [{ key: 'a', label: 'No show', onSelect() {} }] }));
  assert.match(html, /aria-haspopup="menu"/);
  assert.match(html, /aria-expanded="false"/);
  assert.match(html, /aria-label="More actions"/);
  assert.doesNotMatch(html, /role="menu"/, 'a closed menu is not in the accessibility tree');
  assert.doesNotMatch(html, /No show/, 'and its items are not focusable either');
});

test('a menu with nothing to say renders nothing at all', () => {
  assert.equal(renderToStaticMarkup(el(RowMenu, { items: [] })), '');
  assert.equal(renderToStaticMarkup(el(RowMenu, { items: [{ key: 'a', label: 'No show', hidden: true }] })), '');
});

test('an action that cannot run is shown disabled, with its reason', () => {
  // "Remind" is unavailable because the patient opted out — that is information. The
  // menu used to drop the item and look empty instead.
  const html = renderToStaticMarkup(el(RowMenu, {
    items: [{ key: 'remind', label: 'Remind', disabled: true, hint: 'Patient opted out of messages' }],
  }));
  assert.match(html, /aria-haspopup="menu"/);
});

test('the open menu is portalled, so the next row cannot paint over it', () => {
  // `.record-actions-inner` is `position: relative; z-index: 1` (it has to sit above the
  // row's stretched link), which is a stacking context — so a panel rendered inside it
  // was drawn under the buttons of every following row, and clicks landed on those
  // buttons instead. The panel has to leave the row.
  const source = readFileSync(new URL('../src/components/lists/RowMenu.jsx', import.meta.url), 'utf8');
  assert.match(source, /import \{ createPortal \} from 'react-dom';/);
  assert.match(source, /createPortal\(\s*<div[\s\S]*?document\.body,\s*\)/);
});

test('a disabled menu item prints its reason in the panel, not only in a title', () => {
  const source = readFileSync(new URL('../src/components/lists/RowMenu.jsx', import.meta.url), 'utf8');
  assert.match(source, /\{hint \? <span className="record-menu-hint" aria-hidden="true">\{hint\}<\/span> : null\}/);
  assert.match(source, /title=\{hint \|\| undefined\}/, 'the hover tooltip stays');
  assert.match(source, /className="record-menu-hint" aria-hidden="true"/, 'and it does not rename the item for assistive tech');
});

/* ------------------------------------------------------------- secondary panels */

const panelRows = Array.from({ length: 12 }, (_, i) => ({ id: `r${i}`, name: `Row ${i}`, n: i }));
const panelColumns = [{ key: 'name', header: 'Name', priority: 1, card: 'title' }];
const renderPanel = (props) => renderToStaticMarkup(el(MemoryRouter, null, el(PanelList, {
  label: 'Panel', columns: panelColumns, rows: panelRows, ...props,
})));

test('a secondary panel shows its cap, says how many more there are, and never grows unbounded', () => {
  const html = renderPanel({ cap: 5 });
  assert.match(html, /5 of 12/);
  assert.match(html, /Show 7 more/);
  // Server render has no width to measure, so the honest fallback is the card shell —
  // either way exactly five records exist in the markup.
  assert.equal((html.match(/class="record-card"/g) ?? []).length, 5);
  // Only the first five records reach the markup.
  assert.match(html, /Row 4/);
  assert.doesNotMatch(html, /Row 5/);
});

test('a panel that fits entirely has no footer at all', () => {
  const html = renderPanel({ rows: panelRows.slice(0, 3), cap: 5 });
  assert.doesNotMatch(html, /of 3/);
  assert.doesNotMatch(html, /Show \d+ more/);
  assert.match(html, /Row 2/);
});

test('every screen that grows a secondary list caps it', () => {
  // The plan's §4.2 rule, checked where it is easiest to break: the five panels that used
  // to render every record they had.
  const files = {
    'src/pages/Dashboard.jsx': [/cap=\{7\}/, /cap=\{5\}/],
    'src/pages/Queue.jsx': [/cap=\{3\}/, /cap=\{6\}/],
    'src/pages/DayClose.jsx': [/cap=\{6\}/],
    'src/pages/Team.jsx': [/cap=\{5\}/],
    'src/components/settings/BranchesTab.jsx': [/cap=\{5\}/],
  };
  for (const [file, patterns] of Object.entries(files)) {
    const source = readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
    for (const pattern of patterns) assert.match(source, pattern, `${file} caps its panel`);
    assert.match(source, /PanelList/, `${file} uses the one panel pattern`);
  }
});
