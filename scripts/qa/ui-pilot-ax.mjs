// Fictional demo data only. Run against a loopback Vite server.
//
// What a screen reader is actually told — the one thing screenshots and axe cannot
// show. Walks each piloted screen in both modes, pulls Chromium's own accessibility
// tree over CDP, and compares the controls (role + accessible name + state) that a
// screen reader would announce.
//
// axe answers "is this legal ARIA". This answers "does it say the same thing as
// before", which is the question a UI migration has to answer.
//
//   MYCLINIC_PLAYWRIGHT=./shim.mjs MYCLINIC_QA_URL=http://localhost:5199 \
//     node scripts/qa/ui-pilot-ax.mjs
//
// This is a REPORT, not a gate: a migration may legitimately change a role (a native
// <select> becoming a list box cannot keep role=combobox by accident), so the diff is
// printed for review rather than failed on. It exits non-zero only when a screen
// cannot be measured at all.
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const { chromium } = await import(process.env.MYCLINIC_PLAYWRIGHT
  ? pathToFileURL(path.resolve(process.env.MYCLINIC_PLAYWRIGHT)).href
  : 'playwright');
const url = new URL(process.env.MYCLINIC_QA_URL || 'http://localhost:5173');
if (url.protocol !== 'http:' || !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) {
  throw Error('Only a loopback demo server is allowed');
}

const ROUTES = [
  ['dashboard', 'Dashboard'],
  ['queue', 'Queue'],
  ['appointments', 'Appointments'],
  ['patients', 'Patients'],
  ['follow-ups', 'Follow-ups'],
  ['reports', 'Reports'],
  ['billing', 'Billing'],
  ['team', 'Team'],
  ['day-close', 'Day close'],
  ['subscription', 'Subscription'],
  ['consultations', 'Consultations'],
  ['settings', 'Settings'],
  ['appointments/new', 'Appointment form'],
  ['consultations/new', 'Consultation form'],
  ['patients/new', 'Patient form'],
  ['queue/issue', 'Token form'],
  ['billing/new', 'Invoice form'],
];

// Roles a screen reader reads as a control rather than as prose. Text nodes are
// ignored on purpose: they are checked by the pixel/geometry pass, not here.
const CONTROL_ROLES = new Set([
  'button', 'link', 'textbox', 'searchbox', 'combobox', 'checkbox', 'radio',
  'switch', 'tab', 'spinbutton', 'slider', 'menuitem', 'menuitemcheckbox',
  'menuitemradio', 'option', 'listbox', 'treeitem',
]);
const STATE = ['disabled', 'expanded', 'checked', 'selected', 'required', 'invalid', 'pressed'];

const control = (node) => ({
  role: node.role.value,
  name: (node.name?.value ?? '').replace(/\s+/g, ' ').trim(),
  state: Object.fromEntries(STATE
    .map((key) => [key, node.properties?.find((p) => p.name === key)?.value?.value])
    .filter(([, value]) => value !== undefined && value !== false)),
});

const axControls = async (page) => {
  const cdp = await page.context().newCDPSession(page);
  const { nodes } = await cdp.send('Accessibility.getFullAXTree');
  await cdp.detach();
  const exposed = nodes.filter((node) => !node.ignored && node.role?.value);
  const controls = exposed.filter((node) => CONTROL_ROLES.has(node.role.value)).map(control);
  return {
    controls,
    // A control with no name is announced as bare "button"; both modes must have none.
    unnamed: controls.filter((c) => !c.name).length,
    // Everything else the reader walks through, as a volume check.
    textNodes: exposed.filter((node) => !CONTROL_ROLES.has(node.role.value)).length,
  };
};

const signature = (c) => `${c.role}:${c.name}${Object.keys(c.state).length
  ? ` [${Object.entries(c.state).map(([k, v]) => `${k}=${v}`).join(' ')}]`
  : ''}`;

// Multiset difference: what classic announces that the pilot does not, and vice versa.
const diff = (from, to) => {
  const pool = new Map();
  for (const c of to) pool.set(signature(c), (pool.get(signature(c)) ?? 0) + 1);
  const out = [];
  for (const c of from) {
    const key = signature(c);
    const left = pool.get(key) ?? 0;
    if (left > 0) pool.set(key, left - 1);
    else out.push(key);
  }
  return out;
};

const browser = await chromium.launch(
  process.env.MYCLINIC_CHROME_PATH ? { executablePath: process.env.MYCLINIC_CHROME_PATH } : {},
);
const rows = [];
let unmeasurable = 0;

for (const [route, label] of ROUTES) {
  const measured = {};
  for (const mode of ['classic', 'pilot']) {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    try {
      const query = mode === 'pilot' ? '?ui=boardui' : '';
      await page.goto(new URL(`/#/app/${route}${query}`, url).href, { waitUntil: 'networkidle' });
      await page.waitForTimeout(1200);
      measured[mode] = await axControls(page);
    } catch (error) {
      console.log(`!! ${label} (${mode}) could not be measured: ${error.message}`);
      unmeasurable += 1;
    } finally {
      await page.close();
    }
  }
  const { classic, pilot } = measured;
  if (!classic || !pilot) continue;
  rows.push({
    label,
    controls: `${classic.controls.length}/${pilot.controls.length}`,
    unnamed: `${classic.unnamed}/${pilot.unnamed}`,
    textNodes: `${classic.textNodes}/${pilot.textNodes}`,
    classicOnly: diff(classic.controls, pilot.controls),
    pilotOnly: diff(pilot.controls, classic.controls),
  });
}

await browser.close();

console.log('\nAccessibility tree, classic / pilot\n');
const head = ['screen', 'controls', 'unnamed', 'text nodes', 'classic only', 'pilot only'];
const widths = [16, 10, 9, 11, 58, 58];
const line = (cells) => cells.map((cell, i) => String(cell).padEnd(widths[i])).join(' ').trimEnd();
console.log(line(head));
console.log(widths.map((w) => '─'.repeat(w)).join(' '));
for (const row of rows) {
  console.log(line([
    row.label,
    row.controls,
    row.unnamed,
    row.textNodes,
    row.classicOnly.length ? row.classicOnly.join(' | ') : '—',
    row.pilotOnly.length ? row.pilotOnly.join(' | ') : '—',
  ]));
}

const totalClassic = rows.reduce((n, r) => n + Number(r.controls.split('/')[0]), 0);
const totalPilot = rows.reduce((n, r) => n + Number(r.controls.split('/')[1]), 0);
const unnamed = rows.reduce((n, r) => n + Number(r.unnamed.split('/')[0]) + Number(r.unnamed.split('/')[1]), 0);
console.log(`\n${rows.length} screens · ${totalClassic} controls classic vs ${totalPilot} pilot · ${unnamed} unnamed\n`);

if (unmeasurable) {
  console.log(`${unmeasurable} measurement(s) failed\n`);
  process.exitCode = 1;
}
