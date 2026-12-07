// Fictional demo data only. Run against a loopback Vite server.
//
// Does every list obey the same rules at every width? The design record is
// docs/LIST-VIEWS-REDESIGN-PLAN.md §10; this is the sentence that cannot drift:
//
//   1. the page never scrolls sideways, and a table that does not fit its own card is
//      a sideways scroll at one remove;
//   2. a row is one navigation target, never a grid of links;
//   3. numbers are right-aligned and tabular;
//   4. rows in one list are the same height;
//   5. on a touch device every action is at least 44px tall;
//   6. every value on a card has its label next to it.
//
//   MYCLINIC_PLAYWRIGHT=./shim.mjs MYCLINIC_QA_URL=http://localhost:5199 \
//     node scripts/qa/ui-list.mjs
//
// Set MYCLINIC_UI=boardui to measure the piloted screens instead.
//
// Known, dated exceptions live in PENDING below, each naming the phase that removes
// it. An exception that stops happening is itself reported, so the list cannot quietly
// outlive its reason.
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const { chromium } = await import(process.env.MYCLINIC_PLAYWRIGHT
  ? pathToFileURL(path.resolve(process.env.MYCLINIC_PLAYWRIGHT)).href
  : 'playwright');
const url = new URL(process.env.MYCLINIC_QA_URL || 'http://localhost:5173');
if (url.protocol !== 'http:' || !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) {
  throw Error('Only a loopback demo server is allowed');
}

// The third field is appended to the URL: Appointments shows a day board by default and
// its list is the thing this gate measures, so the gate asks for the list.
const ROUTES = [
  ['dashboard', 'Dashboard'], ['queue', 'Queue'], ['appointments', 'Appointments', '?view=list'],
  ['patients', 'Patients'], ['follow-ups', 'Follow-ups'], ['reports', 'Reports'],
  ['billing', 'Billing'], ['day-close', 'Day close'], ['consultations', 'Consultations'],
  ['team', 'Doctors & staff'], ['settings', 'Settings', '?tab=branches'],
  ['lists-preview', 'List gallery'],
];

// The four widths the plan names, plus the one between them where tables get tight.
const WIDTHS = [1440, 1180, 880, 768, 390];

const query = process.env.MYCLINIC_UI === 'boardui' ? '?ui=boardui' : '';

const PENDING = [];

/** Runs in the page. No closure over module state may leak in here. */
const inspect = () => {
  const findings = [];
  const doc = document.documentElement;
  const add = (rule, detail) => findings.push(`${rule}: ${detail}`);

  if (doc.scrollWidth > doc.clientWidth + 1) {
    add('page scrolls sideways', `scrollWidth ${doc.scrollWidth} > ${doc.clientWidth}`);
  }

  for (const list of document.querySelectorAll('.record-list')) {
    const label = list.querySelector('table')?.getAttribute('aria-label')
      ?? list.querySelector('ul')?.getAttribute('aria-label') ?? 'unnamed list';

    // Chrome's `tbody tr` descendant selector also matches the head row, so body rows
    // are taken from the table's own sections.
    const bodyRows = (table) => [...table.tBodies].flatMap((body) => [...body.rows]);

    // 1b. a table fits the card it is drawn in. RecordList budgets its columns by the
    // list's own measured width; if a budget is wrong the name column collapses or the
    // table slides under the card's edge, and both are visible failures, not opinions.
    for (const table of list.querySelectorAll('.record-table')) {
      const wrap = table.parentElement;
      const over = wrap.scrollWidth - wrap.clientWidth;
      if (over > 1) add('table scrolls inside its card', `${label} — ${over}px`);
    }

    // 2. one navigation target per row
    const rows = [
      ...[...list.querySelectorAll('.record-table')].flatMap((table) => bodyRows(table)),
      ...list.querySelectorAll('.record-card'),
    ];
    for (const row of rows) {
      const links = row.querySelectorAll('a.record-link');
      if (links.length > 1) add('two links in one row', `${label} — ${links.length}`);
      const nested = row.querySelector('a a, a button');
      if (nested) add('interactive inside the row link', `${label} — ${nested.tagName.toLowerCase()}`);
    }

    // 3. numeric cells. Only real cells: text-align on an inline span means nothing,
    // and flagging it would teach the gate to be ignored.
    for (const cell of list.querySelectorAll('td.record-num, th.record-num')) {
      const style = getComputedStyle(cell);
      if (style.textAlign !== 'right') add('numeric cell not right-aligned', `${label} — ${style.textAlign}`);
      if (!style.fontVariantNumeric.includes('tabular-nums')) add('numeric cell not tabular', `${label}`);
    }
    for (const span of list.querySelectorAll('.record-card-trailing.record-num')) {
      if (!getComputedStyle(span).fontVariantNumeric.includes('tabular-nums')) add('card amount not tabular', `${label}`);
    }

    // 4. one row height per list, per density
    for (const table of list.querySelectorAll('.record-table')) {
      // A 1px spread is fractional layout, not drift; two lines of content in one row
      // and one in another would be 8px or more.
      const heights = bodyRows(table).map((tr) => Math.round(tr.getBoundingClientRect().height));
      const spread = Math.max(...heights) - Math.min(...heights);
      if (spread > 1) {
        const names = bodyRows(table).map((tr) => `${Math.round(tr.getBoundingClientRect().height)}:${(tr.children[0]?.textContent ?? '').trim().slice(0, 16)}`);
        add('row heights differ inside one list', `${label} — ${names.join(', ')}`);
      }
    }

    // 6. every card value carries its label
    for (const value of list.querySelectorAll('.record-value')) {
      const labelEl = value.closest('.record-field')?.querySelector('.record-label');
      if (!labelEl || !labelEl.textContent.trim()) add('card value without a label', `${label} — "${value.textContent.trim().slice(0, 24)}"`);
    }
  }

  // 5. touch targets, only where the pointer is coarse
  if (window.matchMedia('(pointer: coarse)').matches) {
    const targets = [...document.querySelectorAll('.record-list button, .record-list a.record-link, .record-menu-item')];
    for (const el of targets) {
      // A row link is a stretched link: its own box is one line of text, the tap area
      // is the whole row, so that is what gets measured.
      const box = el.classList.contains('record-link')
        ? el.closest('tr, .record-card') ?? el
        : el;
      const height = box.getBoundingClientRect().height;
      if (height > 0 && height < 44) {
        const name = el.getAttribute('aria-label') || el.textContent.trim().slice(0, 24) || el.tagName;
        add('touch target under 44px', `${name} — ${Math.round(height)}px`);
      }
    }
  }

  return findings;
};

const only = process.env.MYCLINIC_QA_ROUTES?.split(',').map((r) => r.trim());
const browser = await chromium.launch();
const rows = [];
for (const [route, name, suffix = ''] of ROUTES.filter(([slug]) => !only || only.includes(slug))) {
  for (const width of WIDTHS) {
    const page = await browser.newPage({ viewport: { width, height: 900 }, hasTouch: width <= 768 });
    // A route's own query first, then the pilot's `?ui=boardui`, joined rather than
    // overwritten: `?view=list` and `?ui=boardui` must be able to coexist.
    const routeQuery = [suffix.replace(/^\?/, ''), query.replace(/^\?/, '')].filter(Boolean).join('&');
    await page.goto(new URL(`/#/app/${route}${routeQuery ? `?${routeQuery}` : ''}`, url).href, { waitUntil: 'networkidle' });
    // Row heights move when the webfont lands, which looks like drift if measured too
    // early: wait for the fonts, then for the list to settle.
    await page.evaluate(() => document.fonts.ready);
    // The store settles in two passes (a demo snapshot, then the scoped one), so the
    // row count moves under the first measurement. Wait until it stops moving.
    await page.waitForFunction(() => {
      const count = document.querySelectorAll('.record-list tbody tr, .record-card').length;
      const stable = window.__listCount === count;
      window.__listCount = count;
      return stable;
    }, { polling: 120, timeout: 4000 }).catch(() => {});
    // …and the reports scope settles once more after that.
    await page.waitForTimeout(400);
    const findings = await page.evaluate(inspect);
    const counts = await page.evaluate(() => ({
      lists: document.querySelectorAll('.record-list').length,
      rows: document.querySelectorAll('.record-table tbody tr, .record-card').length,
      shell: document.querySelector('.record-table') ? 'table' : document.querySelector('.record-card') ? 'cards' : 'none',
    }));
    rows.push({ route, name, width, findings, counts });
    await page.close();
  }
}
await browser.close();

const allowed = new Map(PENDING.map((entry) => [`${entry.route}|${entry.rule}`, { ...entry, hits: 0 }]));
let failures = 0;
let excused = 0;
console.log(`\nList rules, ${process.env.MYCLINIC_UI === 'boardui' ? 'BoardUI' : 'classic'} mode, ${rows.length / WIDTHS.length} screens × ${WIDTHS.length} widths\n`);
for (const { route, name, width, findings, counts } of rows) {
  const where = `${name.padEnd(14)} ${String(width).padStart(4)}px ${counts.shell.padEnd(5)} ${String(counts.rows).padStart(3)} rows`;
  const unexpected = [];
  for (const finding of findings) {
    const key = `${route}|${finding.split(':')[0]}`;
    const exception = allowed.get(key);
    if (exception) { exception.hits += 1; excused += 1; } else { unexpected.push(finding); }
  }
  if (unexpected.length) {
    failures += unexpected.length;
    console.log(`  ✗ ${where}`);
    for (const finding of unexpected.slice(0, 6)) console.log(`      ${finding}`);
  } else if (findings.length) {
    console.log(`  ~ ${where}  (${findings.length} known)`);
  } else {
    console.log(`  ✓ ${where}`);
  }
}
const visited = new Set(rows.map((row) => row.route));
for (const [key, exception] of allowed) {
  // Only call an exception stale when the screen that earns it was actually visited.
  if (!visited.has(exception.route)) continue;
  if (exception.hits) console.log(`\n  ~ excused: ${key} — ${exception.why}`);
  else { failures += 1; console.log(`\n  ✗ stale exception: ${key} no longer happens — remove it — ${exception.why}`); }
}
console.log(failures
  ? `\n✗ ${failures} finding${failures === 1 ? '' : 's'}\n`
  : `\n✓ every list obeys the same rules${excused ? ` (${excused} known)` : ''}\n`);
process.exitCode = failures ? 1 : 0;
