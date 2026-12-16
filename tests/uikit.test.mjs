import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

/**
 * The control kit, and the two things that would quietly undo it.
 *
 * Phase 3+ renders piloted screens through BoardUI by swapping the controls a page
 * reads, not by copying the page. These tests keep that honest: a migrated page must
 * take its controls from the kit and may not import the classic ones behind its back,
 * and the printable views must stay outside the provider — the print path is the one
 * thing BoardUI is never allowed to touch.
 */
const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');

// Every page migrated so far. Adding a page here is the last step of migrating it.
const MIGRATED = [
  'Billing', 'Patients', 'Team', 'Queue', 'Appointments', 'FollowUps', 'Reports',
  'Dashboard', 'PatientDetail', 'PatientHistory', 'Consultations', 'DayClose', 'Subscription',
  'AppointmentWorkspace', 'ConsultationWorkspace', 'PatientWorkspace', 'InvoiceWorkspace', 'TokenWorkspace',
];

// The forms those workspaces render. They are components, so the print rule below
// still applies to them: a form that saves money or a prescription reads the kit.
const MIGRATED_FORMS = ['AppointmentForm', 'ConsultationForm', 'PatientForm', 'InvoiceForm', 'TokenForm', 'HoursEditor'];

test('every migrated page takes its controls from the kit', () => {
  for (const page of MIGRATED) {
    const source = read(`../src/pages/${page}.jsx`);
    assert.match(source, /import \{ useKit \} from '\.\.\/components\/uikit\/KitContext\.jsx'/,
      `${page} does not import the kit`);
    for (const control of ['Button', 'Field', 'Input', 'Select', 'Textarea']) {
      if (!new RegExp(`<${control}[\\s>]`).test(source)) continue;
      assert.match(source, new RegExp(`const \\{[^}]*\\b${control}\\b[^}]*\\} = useKit\\(\\)`),
        `${page} renders <${control}> without reading it from the kit`);
      const classic = /import \{([^}]*)\} from '\.\.\/components\/ui\.jsx';/.exec(source);
      if (classic) {
        assert.ok(!new RegExp(`\\b${control}\\b`).test(classic[1]),
          `${page} still imports ${control} from ui.jsx`);
      }
    }
  }
});

test('every migrated form takes its controls from the kit too', () => {
  for (const form of MIGRATED_FORMS) {
    const source = read(`../src/components/${form}.jsx`);
    assert.match(source, /import \{ useKit \} from '\.\/uikit\/KitContext\.jsx'/,
      `${form} does not import the kit`);
    for (const control of ['Button', 'Field', 'Input', 'Select', 'Textarea']) {
      if (!new RegExp(`<${control}[\\s>]`).test(source)) continue;
      assert.match(source, new RegExp(`const \\{[^}]*\\b${control}\\b[^}]*\\} = useKit\\(\\)`),
        `${form} renders <${control}> without reading it from the kit`);
    }
  }
});

test('the kit is chosen once, at the shell, and defaults to the classic controls', () => {
  const app = read('../src/App.jsx');
  // the provider wraps the app shell, not the public pages and not the print views
  // 1.90.0 wrapped the shell in the page boundary so the chunk can arrive without a blank frame; the
  // provider is still exactly here, once, around the shell and nothing else.
  assert.match(app, /<Route path="\/app" element=\{<Page><DataGate><KitProvider><AppLayout \/><\/KitProvider><\/DataGate><\/Page>\}>/);
  assert.equal((app.match(/<KitProvider>/g) ?? []).length, 1, 'one provider, in the shell');
  const context = read('../src/components/uikit/KitContext.jsx');
  assert.match(context, /createContext\(classicKit\)/, 'the default kit must be the classic one');
  assert.match(context, /const BoardUiProvider = lazy\(/, 'the BoardUI kit must be lazily loaded');
  assert.match(context, /useUiPilot\(\)/, 'the kit must follow the pilot flag');
});

test('the printable views never reach the BoardUI kit', () => {
  for (const view of ['InvoiceView', 'PrescriptionView']) {
    const source = read(`../src/pages/${view}.jsx`);
    assert.doesNotMatch(source, /useKit|KitContext|boardui|BoardUi/,
      `${view} is a print view and must stay out of the kit`);
  }
  // ...and the print stylesheets are owned by the app, not by Tailwind's layers
  const css = read('../src/boardui.css');
  assert.match(css, /@layer theme, base, components, utilities;/, 'the layer order must stay pinned');
});

test('the pilot marker exists on the provider only', () => {
  const provider = read('../src/components/uikit/BoardUiProvider.jsx');
  assert.match(provider, /className="ui-pilot"/);
  assert.match(provider, /display: 'contents'/, 'the marker must not add a box to the layout');
});
