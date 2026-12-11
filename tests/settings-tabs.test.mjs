import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';

/**
 * Settings: one panel per tab.
 *
 * v1.30.0 moved the eight tab panels out of `src/pages/Settings.jsx` into
 * `src/components/settings/<Tab>Tab.jsx`. The markup was moved verbatim and the
 * state, the save handlers and the slug derivation stayed on the page, so the
 * split is invisible to a clinic. These tests guard the three ways it could stop
 * being invisible: a tab losing its panel, the page quietly changing which tab it
 * opens on (or in which order), and the page growing back into a monolith.
 */
const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const page = read('../src/pages/Settings.jsx');
const tabsDir = new URL('../src/components/settings/', import.meta.url);

const TABS = [
  ['clinic', 'ClinicTab'],
  ['branding', 'BrandingTab'],
  ['billing', 'BillingTab'],
  ['account', 'AccountTab'],
  ['appearance', 'AppearanceTab'],
  ['sync', 'SyncTab'],
  ['about', 'AboutTab'],
  ['plan', 'PlanDataTab'],
  ['branches', 'BranchesTab'],
  ['activity', 'ActivityTab'],
];

const component = (name) => read(`../src/components/settings/${name}.jsx`);
const lines = (text) => text.replace(/\n$/, '').split('\n').length;
/** Comments are documentation, not UI — hidden strings may appear in a rationale. */
const uiOnly = (text) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');

test('every tab id the page can show has a panel of its own', () => {
  for (const [id, name] of TABS) {
    assert.ok(existsSync(new URL(`${name}.jsx`, tabsDir)), `${name}.jsx is missing`);
    // the panel is selected by tab id, exactly as before the split
    assert.match(page, new RegExp(`^    ${id}: <${name} `, 'm'), `panels[${id}] no longer builds <${name}>`);
    // and the tab is still offered to somebody: owner-only tabs are inside canEdit
    assert.match(page, new RegExp(`value: '${id}'`), `no tab entry offers ${id}`);
  }
  // nothing else is rendered by id — a stray panel with no tab would be dead markup.
  // Read inside the `panels` object only: the pilot map below it renders the same
  // tab ids and must not be mistaken for extra tabs.
  const block = /const panels = \{([\s\S]*?)\n \};/.exec(page);
  assert.ok(block, 'the panels object is missing');
  const rendered = [...block[1].matchAll(/^    (\w+): </gm)].map((m) => m[1]).sort();
  assert.deepEqual(rendered, TABS.map(([id]) => id).sort());
});

test('the tab list, its order and the tab it opens on are unchanged', () => {
  // The section is read from `?tab=` so a link can land on one, and the clinic tab is what
  // a bare /app/settings opens on.
  assert.match(page, /searchParams\.get\('tab'\) \|\| 'clinic'/, 'Settings must still open on the clinic tab');
  const order = [...page.matchAll(/value: '(\w+)'/g)].map((m) => m[1]);
  assert.deepEqual(order, ['clinic', 'branding', 'billing', 'account', 'appearance', 'sync', 'about', 'plan', 'branches', 'activity']);
  // a front-desk seat gets my account, appearance, sync and about — nothing else
  const ownerOnly = [...page.matchAll(/\.\.\.\(canEdit \? \[([\s\S]*?)\] : \[\]\)/g)]
    .flatMap((m) => [...m[1].matchAll(/value: '(\w+)'/g)].map((x) => x[1]));
  assert.deepEqual(ownerOnly, ['clinic', 'branding', 'billing', 'plan', 'branches', 'activity'],
    'clinic, branding, billing, plan, branches and the activity log must stay inside canEdit');
});

test('every panel is a default-exported component that takes props, not the store', () => {
  for (const [, name] of TABS) {
    const body = component(name);
    assert.match(body, new RegExp(`export default function ${name}\\(\\{`), `${name} must default-export a component`);
    // the panel reads the store through the hook, never through a module-level singleton
    assert.doesNotMatch(body, /^const store = /m, `${name} must not capture the store at module level`);
    assert.match(body, /^import .*from '\.\.\/\.\.\/lib\//m, `${name} must import from src/lib through ../../lib/`);
    assert.doesNotMatch(body, /from '\.\.\/lib\//, `${name} still has a one-level-up import (path from src/pages)`);
  }
});

test('no panel imports the page back, and the page imports every panel once', () => {
  for (const [, name] of TABS) {
    assert.doesNotMatch(component(name), /pages\/Settings/, `${name} must not import the page`);
    assert.equal(page.split(`from '../components/settings/${name}.jsx'`).length, 2, `the page imports ${name} more than once`);
  }
});

test('the shared stat tile lives in one file', () => {
  const sources = [page, ...TABS.map(([, n]) => component(n))].join('\n');
  const definitions = [...sources.matchAll(/function MiniStat\(/g)].length;
  assert.equal(definitions, 0, 'MiniStat must be defined in components/settings/MiniStat.jsx only');
  const tile = read('../src/components/settings/MiniStat.jsx');
  assert.match(tile, /export default function MiniStat/);
  for (const [, name] of TABS) {
    if (/<MiniStat/.test(component(name))) {
      assert.match(component(name), /import MiniStat from '\.\/MiniStat\.jsx'/);
    }
  }
});

test('the page is a shell: state and handlers stay, panels do not', () => {
  // the ratchet: 969 lines before the split, and it may not creep back up
  assert.ok(lines(page) < 300, `Settings.jsx is ${lines(page)} lines — the split has been undone`);
  for (const [, name] of TABS) {
    assert.ok(lines(component(name)) < 200, `${name} is ${lines(component(name))} lines — split it further`);
  }
  // the save handlers and the slug derivation are still on the page: a panel that
  // owned them would mean the tab could save without the page knowing
  for (const kept of ['async function saveClinic(', 'async function saveProfile(', 'const savedSlug =',
    'const typedSlug =', 'const followUpError =', 'const nextClosedLine =']) {
    assert.ok(page.includes(kept), `Settings.jsx lost ${kept}`);
  }
});

test('no panel was given a copy of the save logic', () => {
  for (const [, name] of TABS) {
    const body = component(name);
    // saveClinic / saveProfile stay on the page: a panel that saved on its own
    // would bypass the slug write, the validation and the error explanations
    assert.doesNotMatch(body, /store\.(updateNow|create)\(/, `${name} writes to the database directly`);
    assert.doesNotMatch(body, /setSaving\(/, `${name} owns the saving flag`);
    assert.doesNotMatch(body, /saveBookingSlug\(/, `${name} writes the booking slug itself`);
    // v1.35.6: even the plan switch no longer patches `clinics.plan` from a
    // panel — it goes through the store's subscription RPC. See §15 of the plan.
    assert.doesNotMatch(body, /store\.update\(/,
      `${name} writes to the database directly instead of using the store`);
  }
});

test('the tab folder holds only the panels the page renders', () => {
  const files = readdirSync(tabsDir).filter((f) => f.endsWith('.jsx')).sort();
  // The pilot lives in src/components/uikit/ now: this folder holds panels only.
  assert.deepEqual(files, [...TABS.map(([, n]) => `${n}.jsx`), 'MiniStat.jsx'].sort());
});

test('every panel reads its controls from the kit, so a pilot needs no second copy', () => {
  // The classic panels are still what `panels` builds: the page carries no branch of
  // its own, and the kit is chosen once at the shell (src/components/uikit/KitContext.jsx).
  assert.match(page, /account: <AccountTab /, 'the account tab must keep its classic panel');
  assert.doesNotMatch(page, /BoardUiFrame|uiPilot|ui-flag/, 'the pilot must not be re-decided per page');

  for (const [id, name] of TABS) {
    const body = component(name);
    const controls = ['Button', 'Field', 'Input', 'Select', 'Textarea']
      .filter((control) => new RegExp(`<${control}[\\s>]`).test(body));
    if (!controls.length) continue;
    assert.match(body, /from '\.\.\/uikit\/KitContext\.jsx'/, `${name} does not import the kit`);
    for (const control of controls) {
      assert.match(body, new RegExp(`const \\{[^}]*\\b${control}\\b[^}]*\\} = useKit\\(\\)`),
        `${name} renders <${control}> without reading it from the kit (tab ${id})`);
    }
    // and it may not import the classic controls behind the kit's back
    const classicImport = /import \{([^}]*)\} from '\.\.\/ui\.jsx';/.exec(body);
    if (classicImport) {
      for (const control of controls) {
        assert.ok(!new RegExp(`\\b${control}\\b`).test(classicImport[1]),
          `${name} still imports ${control} from ui.jsx`);
      }
    }
  }
});


test('About & version shows the app version and the two facts support needs', () => {
  const about = uiOnly(component('AboutTab'));
  assert.match(about, /<MiniStat label="App version" value=\{`v\$\{APP_VERSION\}`\} tone="brand" \/>/);
  assert.equal((about.match(/<MiniStat/g) ?? []).length, 1, 'exactly one stat tile');
  assert.match(about, /import \{ APP_VERSION[^}]*\} from '\.\.\/\.\.\/lib\/version\.js'/);
  // Since schema 29 two facts were added back on purpose, because they answer the two questions a
  // support call starts with: which schema the server reports, and whether a patient can be written
  // at all. Everything the clinic asked to have removed stays removed.
  assert.equal((about.match(/<MiniStat/g) ?? []).length, 1, 'still exactly one stat tile');
  assert.match(about, /Database/);
  assert.match(about, /Patient records/);
  assert.match(about, /Copy diagnostics/);
  for (const hidden of [
    'Recent problems', "What's new", 'Release notes for this workspace',
    'Your access', 'You are up to date', 'Reload this build', 'CHANGELOG',
    'ROLE_BLURB', 'ROLE_LABEL',
  ]) {
    assert.ok(!about.includes(hidden), `AboutTab still mentions ${hidden}`);
  }
});

test('Plan & data no longer prints the workspace census line', () => {
  const plan = uiOnly(component('PlanDataTab'));
  for (const hidden of [
    'myClinic v1.0', 'connected', 'demo mode', 'consultations', 'Monitor',
  ]) {
    assert.ok(!plan.includes(hidden), `PlanDataTab still mentions ${hidden}`);
  }
  // the cards that matter are still there
  for (const kept of ['Your plan', 'Your data', 'Change plan', 'Export patients (CSV)']) {
    assert.ok(plan.includes(kept), `PlanDataTab lost ${kept}`);
  }
  // v1.35.6: the switch is a real subscription change, not a legacy column edit.
  assert.match(plan, /store\.changePlan\(/);
  assert.doesNotMatch(plan, /store\.update\('clinic'/);
  assert.match(plan, /isAuthorityManaged\(store\)/);
});

test('the Settings page dropped the dead diagnostics state', () => {
  for (const gone of [
    'recentErrors', 'diagnosticsText', 'BUILD_LABEL', 'copyDiagnostics',
    'setProblems', '[problems, setProblems]',
  ]) {
    assert.ok(!page.includes(gone), `Settings.jsx still has ${gone}`);
  }
  assert.match(page, /about: <AboutTab \/>/, 'the About panel takes no props now');
});
