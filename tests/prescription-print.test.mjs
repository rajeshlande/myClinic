import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { supportsPrintPageNumbers } from '../src/lib/print-support.js';

function fakeDocument({ rules = [], throws = false } = {}) {
  const state = { appended: false, removed: false, inserted: '' };
  const style = {
    sheet: {
      cssRules: rules,
      insertRule(value) { state.inserted = value; if (throws) throw new Error('unsupported'); },
    },
    remove() { state.removed = true; },
  };
  return { state, doc: { head: { appendChild(node) { assert.equal(node, style); state.appended = true; } }, createElement: () => style } };
}

test('print support check requires a parsed physical page counter and always removes its probe', () => {
  const ok = fakeDocument({ rules: [{ cssRules: [{ cssText: '@top-right { content: "Page " counter(page) " of " counter(pages); }' }] }] });
  assert.equal(supportsPrintPageNumbers(ok.doc), true);
  assert.equal(ok.state.appended, true);
  assert.equal(ok.state.removed, true);
  assert.match(ok.state.inserted, /counter\(pages\)/);
  const noCounters = fakeDocument({ rules: [{ cssRules: [] }] });
  assert.equal(supportsPrintPageNumbers(noCounters.doc), false);
  assert.equal(noCounters.state.removed, true);
  const error = fakeDocument({ throws: true });
  assert.equal(supportsPrintPageNumbers(error.doc), false);
  assert.equal(error.state.removed, true);
  assert.equal(supportsPrintPageNumbers(null), false);
});

test('prescription print uses physical counters, repeating identity and a safe unsupported-browser fallback', async () => {
  const [css, view] = await Promise.all([
    readFile(new URL('../src/styles.css', import.meta.url), 'utf8'),
    readFile(new URL('../src/pages/PrescriptionView.jsx', import.meta.url), 'utf8'),
  ]);
  assert.match(css, /@page myclinic-prescription\s*\{/);
  assert.match(css, /counter\(page\).*counter\(pages\)/);
  assert.match(css, /\.rx-print-flow > thead\s*\{\s*display: table-header-group/);
  assert.match(css, /\.rx-print-unsupported \.rx-print-flow\s*\{\s*display: none/);
  assert.match(css, /\.rx-print-unsupported \.rx-print-unavailable\s*\{\s*display: block/);
  assert.match(view, /disabled=\{!printSupported\}/);
  assert.match(view, /current desktop Chrome or Edge browser/);
  assert.match(view, /rx-print-identity/);
  assert.match(view, /Prescription section/);
  assert.doesNotMatch(view, /Page \{pageIndex \+ 1\} of \{pages\.length\}/);
});


test('prescription pad styling preserves document identity, clinical content and logo preference', async () => {
  const [css, view] = await Promise.all([
    readFile(new URL('../src/styles.css', import.meta.url), 'utf8'),
    readFile(new URL('../src/pages/PrescriptionView.jsx', import.meta.url), 'utf8'),
  ]);
  assert.match(view, /logoOnDocuments\(clinic\).*logoFor\(clinic, 'wide'\).*logoFor\(clinic, 'square'\)/);
  assert.match(view, /safeColor\(clinic.brand_color\)/);
  assert.match(view, /rx-pad-letterhead/);
  assert.match(view, /rx\.notes/);
  assert.match(view, /rx\.schedule === 'H1'/);
  assert.match(view, /patientInstruction\(rx, lang\)/);
  assert.match(view, /patientInstruction\(rx, 'en'\)/);
  assert.match(view, /visit\.complaint/);
  assert.match(view, /visit\.diagnoses/);
  assert.match(view, /visit\.investigations/);
  assert.match(view, /visit\.follow_up_on/);
  assert.doesNotMatch(view, /Mon–Sat: 9:00 am/);
  assert.match(css, /\.rx-pad-letterhead\s*\{\s*display: none/);
  assert.match(css, /html:has\(\.rx-document\)\s*\{\s*background: #fff !important/);
});
