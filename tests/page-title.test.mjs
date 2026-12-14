import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { pageTitleFor, tabTitleFor, WORKSPACE_PAGES, OTHER_PAGES } from '../src/lib/page-title.mjs';

/**
 * The tab used to say one thing on every screen.
 *
 * Every route in the product set no `document.title` at all, so the browser tab — and the sentence a
 * screen reader announces when the view changes — was "myClinic — OPD Clinic Management Software" on the
 * queue, on a patient's chart, on an invoice, and on the booking link a patient was sent. A desk with six
 * tabs open had six identical labels.
 *
 * The two names now come from one map: the topbar's, and the tab's. This file pins both, and pins them
 * against the router, so a new screen cannot be added without the tab being able to name it.
 */

const app = await readFile(new URL('../src/App.jsx', import.meta.url), 'utf8');
const index = await readFile(new URL('../index.html', import.meta.url), 'utf8');

test('the topbar and the tab share one map, and the map is what the topbar already said', () => {
  // Frozen on purpose: these are words a person reads, and a design pass may not reword them.
  const expected = [
    ['/app/dashboard', 'Dashboard'],
    ['/app/queue', 'Token queue'],
    ['/app/appointments', 'Appointments'],
    ['/app/patients', 'Patients'],
    ['/app/consultations', 'Consultations'],
    ['/app/billing', 'Billing'],
    ['/app/day-close', 'Day close'],
    ['/app/follow-ups', 'Follow-ups'],
    ['/app/reports', 'Reports'],
    ['/app/team', 'Doctors & staff'],
    ['/app/subscription', 'Subscription'],
    ['/app/settings', 'Settings'],
  ];
  assert.deepEqual(WORKSPACE_PAGES.map(([path, title]) => [path, title]), expected);
  for (const [path, title] of expected) {
    assert.equal(pageTitleFor(path).title, title, `${path} is called ${title}`);
    assert.ok(pageTitleFor(path).subtitle.length > 10, `${path} has its sentence`);
  }
  // A record inside a section is still that section: the tab strip cannot say "abc".
  assert.equal(pageTitleFor('/app/patients/abc').title, 'Patients');
  assert.equal(pageTitleFor('/app/patients/abc/history').title, 'Patients');
  assert.equal(pageTitleFor('/app/queue/issue').title, 'Token queue');
  assert.equal(pageTitleFor('/app/billing/new').title, 'Billing');
  assert.deepEqual(pageTitleFor('/app/lists-preview'), { title: 'myClinic', subtitle: 'OPD management' });
});

test('the tab leads with the page and ends with the clinic', () => {
  assert.equal(tabTitleFor('/app/patients', 'Sunrise OPD'), 'Patients · Sunrise OPD');
  assert.equal(tabTitleFor('/app/patients'), 'Patients · myClinic', 'before the clinic has loaded');
  assert.equal(tabTitleFor('/app/patients/abc/history', 'Sunrise OPD'), 'Patients · Sunrise OPD');
  assert.equal(tabTitleFor('/book/sunrise-opd', 'Sunrise OPD'), 'Book an appointment · Sunrise OPD');
  assert.equal(tabTitleFor('/booking/REF-1', 'Sunrise OPD'), 'Your booking · Sunrise OPD');
  assert.equal(tabTitleFor('/board/sunrise-opd', 'Sunrise OPD'), 'Waiting board · Sunrise OPD');
  assert.equal(tabTitleFor('/invoice/abc', 'Sunrise OPD'), 'Invoice · Sunrise OPD');
  assert.equal(tabTitleFor('/prescription/abc', 'Sunrise OPD'), 'Prescription · Sunrise OPD');
  // The marketing page is the product's name on a search result, so it keeps a descriptive title.
  assert.match(tabTitleFor('/', 'Sunrise OPD'), /^myClinic — /);
  // A workspace screen nobody added to the map still names its section, in words, not in a slug.
  assert.equal(tabTitleFor('/app/lists-preview', 'Sunrise OPD'), 'Lists preview · Sunrise OPD');
  assert.equal(tabTitleFor('/app/some-new-screen', ''), 'Some new screen · myClinic');
});

test('no tab title is ambiguous, empty, or a paragraph', () => {
  const clinic = 'Shri Siddhivinayak Multispecialty Super Speciality Clinic';
  const routes = ["/", ...WORKSPACE_PAGES.map(([p]) => p), ...OTHER_PAGES.map(([p]) => p)];
  for (const route of routes) {
    const title = tabTitleFor(route, clinic);
    assert.ok(title.trim().length > 0, `${route} has a title`);
    assert.equal(/·\s*·/.test(title), false, `${route}: "${title}" has an empty half`);
    assert.equal(title.includes('  '), false, `${route}: "${title}" has a double space`);
    assert.ok(title.length <= 96, `${route}: "${title}" is ${title.length} characters — a tab strip cannot show that`);
  }
  // Every workspace page names itself in the tab; none of them falls through to the product name.
  for (const [path, title] of WORKSPACE_PAGES) {
    assert.equal(tabTitleFor(path, ''), `${title} · myClinic`, `${path} names itself`);
  }
});

test('every route the router can reach is a route the tab can name', () => {
  const paths = [...app.matchAll(/<Route path="([^"]+)"/g)].map((m) => m[1])
    // `/` is the marketing page, which is the product's name by design; `/app` is a redirect to the
    // dashboard and never renders a screen of its own.
    .filter((p) => !['*', '/', '/app'].includes(p));
  assert.ok(paths.length > 20, `found ${paths.length} routes`);
  for (const path of paths) {
    // `/app/patients/:id/edit` → a real path the tab is asked about. A child route inside the workspace
    // is written relative (`path="dashboard"`), so it is resolved against `/app` the way the router does.
    const concrete = (path.startsWith('/') ? path : `/app/${path}`).replace(/:[a-zA-Z]+/g, 'sample');
    const title = tabTitleFor(concrete, 'Sunrise OPD');
    assert.notEqual(title, 'myClinic — OPD clinic management', `${path} falls through to the product name in the tab`);
  }
});

test('one place sets the tab, and the page declares its language', () => {
  assert.equal([...app.matchAll(/document\.title\s*=/g)].length, 1, 'exactly one assignment to document.title');
  assert.match(app, /const next = tabTitleFor\(pathname, clinicName\)/, 'and it asks the map');
  assert.match(app, /if \(document\.title !== next\) document\.title = next/, 'and only writes when it changed');
  assert.match(index, /<html lang="en">/, 'the document says what language it is in');
});
