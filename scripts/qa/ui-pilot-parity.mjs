// Fictional demo data only. Run against a loopback Vite server.
//
// Walks every piloted screen twice — classic, then with ?ui=boardui — and reports
// what a UI migration can break silently: a screen that stops rendering, an axe
// violation that only appears in the pilot, a button whose label clips because the
// vendor component sizes itself differently, and console noise.
//
//   MYCLINIC_PLAYWRIGHT=./shim.mjs MYCLINIC_QA_URL=http://localhost:5199 \
//     node scripts/qa/ui-pilot-parity.mjs
//
// Exit code is non-zero if the pilot is worse than classic on any screen, so this can
// gate a migration increment.
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const { chromium } = await import(process.env.MYCLINIC_PLAYWRIGHT
  ? pathToFileURL(path.resolve(process.env.MYCLINIC_PLAYWRIGHT)).href
  : 'playwright');
const url = new URL(process.env.MYCLINIC_QA_URL || 'http://localhost:5173');
if (url.protocol !== 'http:' || !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) {
  throw Error('Only a loopback demo server is allowed');
}
const AXE = (await import('node:fs')).readFileSync(
  path.resolve('node_modules/axe-core/axe.min.js'), 'utf8',
);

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

const measure = async (page) => ({
  crash: await page.evaluate(() => document.body.innerText.includes('This screen stopped working')),
  pilotMarker: await page.evaluate(() => Boolean(document.querySelector('.ui-pilot'))),
  controls: await page.evaluate(() => document.querySelectorAll('input, select, textarea').length),
  clipped: await page.evaluate(() => [...document.querySelectorAll('button')]
    .filter((b) => b.offsetParent && b.scrollWidth > b.clientWidth + 2)
    .map((b) => (b.textContent || '').trim().slice(0, 24))),
  disabled: await page.evaluate(() => document.querySelectorAll('button:disabled, input:disabled, select:disabled, textarea:disabled').length),
  // Controls that a keyboard can actually reach. React Aria renders a hidden native
  // <select> beside each list box for form submission — it is aria-hidden and tabindex
  // -1, so counting raw tags over-reports the pilot by one per select. Excluding
  // aria-hidden subtrees and tabindex="-1" makes the two modes comparable.
  focusStops: await page.evaluate(() => [...document.querySelectorAll(
    'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
  )]
    .filter((el) => !el.closest('[aria-hidden="true"]'))
    .filter((el) => el.getAttribute('tabindex') !== '-1')
    .filter((el) => el.getClientRects().length > 0)
    .length),
  axe: await page.evaluate(async () => {
    const result = await window.axe.run(document, { runOnly: ['wcag2a', 'wcag2aa'] });
    return result.violations.map((v) => `${v.id}(${v.nodes.length})`);
  }),
});

// Right-to-left: this app is LTR-only (physical CSS properties throughout), so the
// honest check is that the pilot does not make the horizontal overflow *worse*.
const measureRtl = (page) => page.evaluate(() => {
  document.documentElement.dir = 'rtl';
  return new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => {
    const overflow = document.documentElement.scrollWidth - window.innerWidth;
    document.documentElement.dir = 'ltr';
    resolve(overflow);
  })));
});

const browser = await chromium.launch();
const results = [];
try {
  for (const mode of ['classic', 'boardui']) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    const page = await context.newPage();
    const consoleErrors = [];
    page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 120)); });
    page.on('pageerror', (e) => consoleErrors.push(`PAGEERROR ${String(e).slice(0, 120)}`));
    for (const [route, label] of ROUTES) {
      const suffix = mode === 'boardui' ? '?ui=boardui' : '';
      await page.goto(`${url.origin}/#/app/${route}${suffix}`, { waitUntil: 'networkidle' });
      await page.waitForTimeout(1200);
      // axe is injected with Runtime.evaluate, not addScriptTag: the app ships a
      // Content-Security-Policy with `script-src 'self'`, and an injected inline
      // <script> is exactly what it refuses. That is the policy working; the auditor
      // is not the audited, so it runs outside the page's CSP.
      await page.evaluate(AXE);
      const measured = await measure(page);
      const rtlOverflow = await measureRtl(page);
      results.push({ mode, route, label, ...measured, rtlOverflow, consoleErrors: consoleErrors.length });
    }
    await context.close();
  }
} finally {
  await browser.close();
}

let failed = false;
const line = (cells) => console.log(cells.join('  '));
line(['screen'.padEnd(18), 'classic'.padEnd(38), 'pilot']);
for (const [, label] of ROUTES) {
  const c = results.find((r) => r.mode === 'classic' && r.label === label);
  const b = results.find((r) => r.mode === 'boardui' && r.label === label);
  const describe = (r) => [
    r.crash ? 'CRASH' : 'ok',
    `axe:${r.axe.join(',') || 'clean'}`,
    `clip:${r.clipped.length}`,
    `dis:${r.disabled}`,
    `focus:${r.focusStops}`,
    `rtl:${r.rtlOverflow}`,
    `err:${r.consoleErrors}`,
  ].join(' ');
  line([label.padEnd(18), describe(c).padEnd(38), describe(b)]);
  // A pilot may not crash, add an axe violation, clip a button, hide or resurrect a
  // disabled control, add a focusable, or push the page wider in RTL.
  if (b.crash || b.axe.length > c.axe.length || b.clipped.length > c.clipped.length
    || b.disabled !== c.disabled || b.focusStops !== c.focusStops
    || b.rtlOverflow > Math.max(0, c.rtlOverflow) || b.consoleErrors > c.consoleErrors) {
    failed = true;
  }
  // the marker must be exactly the pilot's own state
  if (c.pilotMarker || !b.pilotMarker) failed = true;
}
console.log(failed ? '\nThe pilot is worse than classic on at least one screen.' : '\nNo regression detected across the piloted screens.');
process.exit(failed ? 1 : 0);
