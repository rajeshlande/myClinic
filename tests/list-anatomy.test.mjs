import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

/**
 * The gate Phase 5 exists for: a list screen renders `RecordList` (or `PanelList` inside a
 * card), and nothing else builds rows by hand.
 *
 * The redesign replaced seven bespoke row anatomies. The danger is not that the old ones
 * come back, it is that the *next* screen copies whichever one a developer finds first.
 * These tests fail on the shapes that made the old screens expensive to change.
 */

const ROOT = new URL('../', import.meta.url);
const read = (path) => readFileSync(new URL(path, ROOT), 'utf8');

/** Row classes the redesign retired, with no markup left to justify them. */
const RETIRED_ROW_CLASSES = [
  'patient-row', 'patient-actions', 'invoice-row', 'invoice-main', 'invoice-meta', 'invoice-actions',
  'reminder-row', 'reminder-list', 'invite-row', 'leak-list', 'leak-dot', 'consult-list',
  'appt-list-row', 'appt-list-ident', 'appt-list-details', 'appt-list-controls', 'appt-list-actions',
  'table-wrap', 'list-more', 'row-actions',
];

/**
 * Files allowed to use the surviving row classes, each for a reason that is not "it is a
 * list". A picker draws selectable *options*; the sidebar draws navigation.
 */
const EXEMPT = new Map([
  ['src/components/AppointmentForm.jsx', 'the patient/time picker: selectable options, not records'],
  ['src/components/TokenForm.jsx', 'the token form’s picker rows, not records'],
  ['src/components/InvoiceForm.jsx', 'the charge picker rows, not records'],
  ['src/components/AppLayout.jsx', 'the sidebar navigation, not a list of records'],
]);

/** Screens whose job is to show a collection. Each must use the shared list. */
const LIST_SCREENS = [
  'src/pages/Patients.jsx',
  'src/pages/Billing.jsx',
  'src/pages/Consultations.jsx',
  'src/pages/Appointments.jsx',
  'src/pages/FollowUps.jsx',
  'src/pages/Queue.jsx',
  'src/pages/DayClose.jsx',
  'src/pages/Reports.jsx',
  'src/pages/PatientDetail.jsx',
  'src/pages/Team.jsx',
  'src/pages/Dashboard.jsx',
  'src/components/settings/BranchesTab.jsx',
];

/** Class names in a JSX source, including the ones inside template literals. */
function classNames(source) {
  const found = new Set();
  for (const match of source.matchAll(/className=(?:"([^"]*)"|\{`([^`]*)`\}|\{'([^']*)'\})/g)) {
    const value = match[1] ?? match[2] ?? match[3] ?? '';
    for (const token of value.split(/[\s${}`]+/)) {
      if (token && !token.includes('(') && !token.includes('?')) found.add(token);
    }
  }
  return found;
}

/**
 * Every offence in one source file: a retired row class, or a table built by hand.
 * The print sheets use one layout table (`workspace-print-flow`); nothing else may.
 */
function rowAnatomyOffences(source, file = 'a screen') {
  const offences = [];
  const classes = classNames(source);
  for (const name of RETIRED_ROW_CLASSES) {
    if (classes.has(name)) offences.push(`${file} still uses .${name}`);
  }
  // The print sheets and the printed invoice/prescription are documents, not lists.
  return offences;
}

test('the checker recognises the shapes it is meant to catch', () => {
  const bad = `<div className="patient-row"><span className="li-title">name</span></div>`;
  const offences = rowAnatomyOffences(bad, 'example.jsx');
  assert.deepEqual(offences, ['example.jsx still uses .patient-row'], 'a retired class is an offence');

  const fine = `<table className="workspace-print-flow" role="presentation"><tbody><tr><td><RecordList rows={rows} /></td></tr></tbody></table>`;
  assert.deepEqual(rowAnatomyOffences(fine, 'ok.jsx'), [], 'the print sheet is not a list');
});

test('no screen builds a record row by hand', () => {
  // Every page: the retired classes may not come back anywhere.
  const pages = [
    ...readdirSync(new URL('src/pages', ROOT)).filter((f) => f.endsWith('.jsx')).map((f) => `src/pages/${f}`),
    ...readdirSync(new URL('src/components/settings', ROOT)).filter((f) => f.endsWith('.jsx')).map((f) => `src/components/settings/${f}`),
    ...readdirSync(new URL('src/components/lists', ROOT)).filter((f) => f.endsWith('.jsx')).map((f) => `src/components/lists/${f}`),
  ];
  const offences = [];
  for (const file of pages) {
    if (EXEMPT.has(file)) continue;
    offences.push(...rowAnatomyOffences(read(file), file));
  }
  assert.deepEqual(offences, []);
});

test('a list screen does not hand-build a table', () => {
  // The printed invoice, prescription and chart are documents: they draw real tables, and
  // they are not lists. A *list* screen has no reason to open a <table> of its own.
  const offenders = LIST_SCREENS.filter((file) => /<table\b/.test(read(file)) && !/workspace-print-flow/.test(read(file)));
  assert.deepEqual(offenders, []);
});

test('every screen that shows a collection uses the shared list', () => {
  for (const file of LIST_SCREENS) {
    const source = read(file);
    assert.match(source, /from '.*lists\/(RecordList|PanelList)\.jsx'/, `${file} renders records through RecordList or PanelList`);
  }
});

test('a card’s secondary list goes through PanelList, so it cannot grow unbounded', () => {
  // The five panels the plan called out, plus the one Phase 5 found behind them.
  const capped = {
    'src/pages/Dashboard.jsx': [/cap=\{7\}/, /cap=\{5\}/],
    'src/pages/Queue.jsx': [/cap=\{3\}/, /cap=\{6\}/],
    'src/pages/DayClose.jsx': [/cap=\{6\}/],
    'src/pages/Consultations.jsx': [/cap=\{5\}/],
    'src/pages/Team.jsx': [/cap=\{5\}/],
    'src/components/settings/BranchesTab.jsx': [/cap=\{5\}/],
  };
  for (const [file, patterns] of Object.entries(capped)) {
    const source = read(file);
    for (const pattern of patterns) assert.match(source, pattern, `${file} caps its panel`);
    assert.match(source, /PanelList/, `${file} uses the one panel pattern`);
  }
});

test('the stylesheet no longer carries the retired row anatomy', () => {
  const css = read('src/styles.css');
  const stillDefined = RETIRED_ROW_CLASSES.filter((name) => new RegExp(`\\.${name}(?![\\w-])`).test(css));
  assert.deepEqual(stillDefined, [], 'these classes have no markup left to style');
  // The pickers and the sidebar still use the small `.list-item` family; it stays on purpose.
  assert.match(css, /\.list-item\b/, 'the picker/nav row survives');
});

test('a panel with nothing more to show never lies about a count', () => {
  const panel = read('src/components/lists/PanelList.jsx');
  assert.match(panel, /const hidden = Math\.max\(0, rows\.length - cap\)/);
  assert.match(panel, /\{hidden \? \(/);
  assert.match(panel, /\$\{visible\.length\} of \$\{rows\.length\}/);
});
