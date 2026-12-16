import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  ALLOWED_KEYS, GOOD, KEEP_DAYS, MAX_RECORDS, ROUTE_PATTERNS, VITALS_KEY, VITALS_VERSION,
  appendRecord, clearVitals, deviceClass, exportPayload, makeRecord, p75, readVitals, replaceLast,
  routePattern, startVitals, summarise, vitalsLine, writeVitals,
} from '../src/lib/vitals.mjs';

/**
 * Phase 8, and the reason its revert criterion exists.
 *
 * The whole value of a local-only measurement is the claim that the record cannot identify anybody — and a
 * claim like that is either enforced by a constructor and a list, or it is a sentence in a document that
 * will be true until somebody adds a field. So these tests do three things a reviewer should be able to
 * read in a minute: they prove the record's key set is closed, they prove a route can never be a path with
 * an id in it, and they scan the module's own source for any way to send something.
 */

const source = readFileSync(new URL('../src/lib/vitals.mjs', import.meta.url), 'utf8');

test('the record is a closed set of keys, and nothing else can get into one', () => {
  const record = makeRecord({
    href: '#/app/patients/8f14e45f-ceea-467a-9f3f-6a1b0f4e2a11', day: '2026-12-19', app: '1.92.1',
    width: 390, touch: true, lcp: 1234.6, inp: 88.2, cls: 0.04321,
  });
  assert.deepEqual(Object.keys(record).sort(), [...ALLOWED_KEYS].sort());
  // rounded: a measurement is a measurement, not a fingerprint
  assert.equal(record.lcp, 1235);
  assert.equal(record.inp, 88);
  assert.equal(record.cls, 0.043);
  // and the route is the declaration, never the id
  assert.equal(record.route, '/app/patients/:id');

  // extra fields on the way in are dropped, not carried: this is the property the whole file rests on
  const widened = makeRecord({ href: '/app/dashboard', day: '2026-12-19', app: '1.92.1', patient: 'Meera', income: 5000 });
  assert.deepEqual(Object.keys(widened).sort(), [...ALLOWED_KEYS].sort());
  assert.doesNotMatch(JSON.stringify(widened), /Meera|5000/);
});

test('a route can never carry an id, a reference or a clinic slug', () => {
  // Every shape the app actually produces, including the two that are credentials.
  const cases = [
    ['#/app/dashboard', '/app/dashboard'],
    ['#/app/patients/8f14e45f-ceea-467a-9f3f-6a1b0f4e2a11', '/app/patients/:id'],
    ['#/app/patients/8f14e45f-ceea-467a-9f3f-6a1b0f4e2a11/edit', '/app/patients/:id/edit'],
    ['#/app/patients/PT-00042/history', '/app/patients/:id/history'],
    ['#/app/appointments/31a8c9e1-0000-4000-8000-000000000000/edit', '/app/appointments/:id/edit'],
    ['#/app/billing/INV-26-27-0001/edit', '/app/billing/:id/edit'],
    ['#/invoice/INV-26-27-0001', '/invoice/:id'],
    ['#/prescription/RX-26-27-0001', '/prescription/:id'],
    ['#/day-close/2026-12-19', '/day-close/:iso'],
    ['#/book/sunrise-clinic', '/book/:slug'],
    ['#/book/sunrise-clinic/waiting', '/book/:slug/waiting'],
    ['#/booking/S8K2M4QP', '/booking/:ref'],
    ['#/board/sunrise-clinic', '/board/:slug'],
    ['#/app/settings', '/app/settings'],
    ['', '/'],
    ['#/', '/'],
    ['#/app/settings/', '/app/settings'],
    ['#/', '/'],
  ];
  for (const [input, expected] of cases) {
    assert.equal(routePattern(input), expected, `${input} should be ${expected}`);
  }

  // A query string carries the reference on a hash router too.
  assert.equal(routePattern('#/book/sunrise?ref=S8K2M4QP'), '/book/:slug');
  assert.equal(routePattern('https://myclinic.example/#/booking/S8K2M4QP?patient=Meera'), '/booking/:ref');

  // Anything the app does not declare is `/other`, whatever it contains — an allowlist cannot leak what
  // it does not match, which is why there is no "strip the id" rule anywhere in this module.
  for (const unknown of [
    '#/patients/8f14e45f-ceea-467a-9f3f-6a1b0f4e2a11',
    '#/app/patients/8f14e45f-ceea-467a-9f3f-6a1b0f4e2a11/notes',
    '#/Meera%20Joshi',
    'javascript:alert(1)',
    '#//app//dashboard',
  ]) {
    assert.equal(routePattern(unknown), '/other', `${unknown} must not be recognised`);
  }

  // And the output is always one of the declared patterns — never a path of any shape.
  for (const [input] of cases) {
    assert.ok(ROUTE_PATTERNS.includes(routePattern(input)), `${input} produced something undeclared`);
  }
});

test('no record, in any form, contains an identifier-shaped string', () => {
  const shapes = [
    /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i,
    /\b[6-9]\d{9}\b/,                        // an Indian mobile number
    /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/, // an email address
    /\b\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/,       // a timestamp — the record carries a day, not a moment
  ];
  const record = makeRecord({
    href: '#/app/patients/8f14e45f-ceea-467a-9f3f-6a1b0f4e2a11',
    day: new Date().toISOString().slice(0, 10), app: '1.92.1', width: 390, touch: true,
    lcp: 1234, inp: 88, cls: 0.04,
  });
  const serialised = JSON.stringify(record);
  for (const shape of shapes) assert.doesNotMatch(serialised, shape, `${shape} appears in a record`);

  // The export is the same object, so the same holds for the file a clinic would send to support.
  const exported = exportPayload([record], '1.92.1');
  for (const shape of shapes) assert.doesNotMatch(JSON.stringify(exported), shape);
  assert.deepEqual(exported.records[0], record);
});

test('p75 is the nearest rank, and an unmeasured metric is null rather than zero', () => {
  assert.equal(p75([]), null);
  assert.equal(p75([null, undefined]), null);
  assert.equal(p75([1200]), 1200);
  // 4 values -> ceil(3) = 3rd of 4
  assert.equal(p75([100, 200, 300, 4000]), 300);
  // 8 values -> 6th of 8
  assert.equal(p75([1, 2, 3, 4, 5, 6, 7, 8]), 6);
  // values arrive unsorted and with holes
  assert.equal(p75([4000, null, 300, 200, 100]), 300);
  assert.equal(p75([0, 0, 0, 0]), 0);
});

test('the buffer is bounded in rows and in days, and one page load is one row', () => {
  const day = '2026-12-19';
  const make = (route, lcp) => makeRecord({ href: route, day, app: '1.92.1', width: 1440, lcp, inp: 100, cls: 0.02 });

  let records = [];
  records = appendRecord(records, make('#/app/dashboard', 1000), { today: day });
  assert.equal(records.length, 1);
  let mine = records.length;
  // the same load's second metric rewrites its own row instead of appending a second one
  records = replaceLast(records, make('#/app/dashboard', 1200), mine, { today: day });
  assert.equal(records.length, 1);
  assert.equal(records[0].lcp, 1200);
  mine = records.length;
  // 40 opens of the same screen are 40 samples: a p75 of one is an anecdote, not a measurement
  for (let i = 0; i < 39; i += 1) {
    records = appendRecord(records, make('#/app/dashboard', 1000 + i), { today: day });
  }
  assert.equal(records.length, 40);
  // another tab appended in between, so this load's late metric must not overwrite that tab's row
  const beforeForeign = records.length;
  records = replaceLast(records, make('#/app/dashboard', 5000), beforeForeign - 1, { today: day });
  assert.equal(records.length, beforeForeign + 1, 'a foreign write is never clobbered; this load appends instead');

  // rows older than the window are dropped
  const old = makeRecord({ href: '#/app/dashboard', day: '2026-11-01', app: '1.92.1', width: 1440, lcp: 900 });
  records = appendRecord([old, ...records], make('#/app/team', 800), { today: day });
  assert.ok(!records.some((row) => row.day === '2026-11-01'), 'a row past the window must be pruned');

  // and the cap holds
  let big = [];
  for (let i = 0; i < MAX_RECORDS + 40; i += 1) {
    big = appendRecord(big, make('#/app/dashboard', 1000 + i), { today: day });
  }
  assert.equal(big.length, MAX_RECORDS);

  // a record of another version is discarded rather than reinterpreted
  assert.equal(appendRecord([{ v: VITALS_VERSION + 1, day, route: '/app/dashboard' }], make('#/app/team', 1), { today: day }).length, 1);
  assert.ok(KEEP_DAYS >= 7, 'a week is the shortest window the alert threshold can be asked of');
});

test('the summary answers per route, and says how many loads it is speaking about', () => {
  const day = '2026-12-19';
  const row = (href, lcp, inp, cls) => makeRecord({ href, day, app: '1.92.1', width: 390, touch: true, lcp, inp, cls });
  const summary = summarise([
    row('#/app/dashboard', 1000, 100, 0.01),
    row('#/app/dashboard', 3000, 300, 0.2),
    row('#/app/patients/abc', 2000, 200, 0.05),
  ]);
  assert.equal(summary.sessions, 3);
  const dashboard = summary.routes.find((r) => r.route === '/app/dashboard');
  assert.equal(dashboard.sessions, 2);
  assert.equal(dashboard.lcp, 3000, 'p75 of two samples is the larger of them');
  assert.equal(summary.routes[0].route, '/app/dashboard', 'most-loaded route first');
  // the flat figures are over every row: 3 samples, so the nearest-rank p75 is the largest of them
  assert.equal(summary.lcp, 3000);

  const line = vitalsLine(summary);
  assert.equal(line.tone, 'warn', 'a 3 s LCP is not good');
  assert.match(line.text, /^Speed: LCP 3\.0 s · INP 300 ms · CLS 0\.2 \(p75 of 3 page loads on this device\)$/);

  const healthy = vitalsLine(summarise([row('#/app/dashboard', 1200, 90, 0.02)]));
  assert.equal(healthy.tone, 'ok');
  assert.match(healthy.text, /1 page load on this device/, 'singular, because one load is one load');

  const empty = vitalsLine(summarise([]));
  assert.equal(empty.tone, 'warn');
  assert.match(empty.text, /not measured yet/);
  assert.ok(GOOD.lcp > 0 && GOOD.inp > 0 && GOOD.cls > 0);
});

test('the device class is two buckets, decided by width', () => {
  assert.equal(deviceClass({ width: 390, touch: true }), 'phone');
  assert.equal(deviceClass({ width: 1440, touch: false }), 'desktop');
  assert.equal(deviceClass({ width: 900, touch: true }), 'phone', 'a small tablet is a phone-sized screen');
  assert.equal(deviceClass({ width: 900, touch: false }), 'desktop');
  assert.equal(deviceClass({}), 'desktop', 'no width known is not a claim about a phone');
});

test('the buffer survives a browser that cannot store, and can be cleared', () => {
  const memory = new Map();
  const storage = {
    getItem: (k) => (memory.has(k) ? memory.get(k) : null),
    setItem: (k, v) => memory.set(k, v),
    removeItem: (k) => memory.delete(k),
  };
  const record = makeRecord({ href: '#/app/dashboard', day: '2026-12-19', app: '1.92.1', width: 1440, lcp: 1000 });
  assert.equal(writeVitals([record], storage), true);
  assert.deepEqual(readVitals(storage), [record]);
  clearVitals(storage);
  assert.deepEqual(readVitals(storage), []);

  // private mode: setItem throws, and nothing in the app may fall over because of it
  const refusing = { getItem: () => null, setItem: () => { throw new Error('QuotaExceeded'); }, removeItem: () => {} };
  assert.equal(writeVitals([record], refusing), false);
  assert.deepEqual(readVitals(refusing), []);

  // a corrupt buffer is empty, not a crash
  const corrupt = { getItem: () => '{"not":"an array"}', setItem: () => {}, removeItem: () => {} };
  assert.deepEqual(readVitals(corrupt), []);
  const junk = { getItem: () => '[{"v":1,"day":"x"}]', setItem: () => {}, removeItem: () => {} };
  assert.deepEqual(readVitals(junk), [], 'a row missing the allowlisted keys is dropped');
  assert.equal(VITALS_KEY, 'myclinic.vitals.v1');
});

test('there is no way to send anything from this module', () => {
  // The claim in the file's header, checked against the file rather than remembered. Comments are
  // stripped first: the header *names* these APIs in order to forbid them, and a scan that cannot tell a
  // prohibition from a call would force the prohibition to go unwritten.
  const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '');
  for (const forbidden of [
    /\bfetch\s*\(/, /sendBeacon/, /XMLHttpRequest/, /new\s+WebSocket/, /EventSource/, /navigator\.sendBeacon/,
    /supabase/, /createClient/, /import\(['"]https?:/, /gtag|analytics|sentry|datadog|posthog/i,
  ]) {
    assert.doesNotMatch(code, forbidden, `vitals.mjs must never contain ${forbidden}`);
  }
  // The one import it is allowed: the metric library, loaded on idle, never on the boot path.
  const imports = [...code.matchAll(/import\(['"]([^'"]+)['"]\)/g)].map((m) => m[1]);
  assert.deepEqual(imports, ['web-vitals']);
  assert.match(code, /requestIdleCallback/, 'the library is loaded on idle');
});

test('startVitals is a no-op without a browser, and cannot throw with one', async () => {
  const stop = startVitals({});
  assert.equal(typeof stop, 'function');
  stop();

  // A window that pretends to be a browser badly enough to get to the idle callback, and then fails to
  // load the library. That has to be silent: a measurement is never worth an error on a clinic's screen.
  const idleCalls = [];
  const fake = {
    document: {},
    location: { hash: '#/app/patients/8f14e45f-ceea-467a-9f3f-6a1b0f4e2a11', pathname: '/' },
    innerWidth: 390,
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    matchMedia: () => ({ matches: true }),
    requestIdleCallback: (fn) => { idleCalls.push(fn); return 1; },
  };
  const stopFake = startVitals({ window: fake, app: '1.92.1' });
  assert.equal(idleCalls.length, 1, 'measurement is deferred to an idle callback');
  // run it: the dynamic import of web-vitals is resolvable in Node only because it is installed, and the
  // fake window has no PerformanceObserver — either way nothing may be thrown out of here.
  await assert.doesNotReject(async () => { idleCalls[0](); await new Promise((r) => setTimeout(r, 50)); });
  stopFake();
});

test('the About line and the privacy page say the same thing about what is kept', () => {
  // A drift guard, in the spirit of `tests/schema.test.mjs`: the sentence a person reads and the behaviour
  // the code has must be the same sentence.
  const privacy = readFileSync(new URL('../src/pages/Privacy.jsx', import.meta.url), 'utf8');
  const about = readFileSync(new URL('../src/components/settings/AboutTab.jsx', import.meta.url), 'utf8');
  assert.match(privacy, /measures its own speed/i, 'the notice names the measurement');
  assert.match(privacy, /stays on (this|that) device/i, 'and says it is not sent anywhere');
  assert.match(privacy, /nobody receives it|sent nowhere/i, 'and says nobody receives it');
  assert.match(about, /vitalsLine|Speed:/, 'About carries the line');
  assert.match(readFileSync(new URL('../tests/vitals.test.mjs', import.meta.url), 'utf8'), /local-only|local only/i);
});
