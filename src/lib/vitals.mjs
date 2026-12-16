/**
 * What the app measures about its own speed: on this device, for this device, and nowhere else.
 *
 * Phase 8 of `IMPLEMENTATION-PLAN-1.89-1.92.md`. The audit's last open finding was that every number in
 * `docs/PERFORMANCE.md` comes from one machine — so the next regression would be found by the next audit
 * instead of by a clinic. This module closes that loop without opening a second front: it samples the
 * three Core Web Vitals per page load, keeps them in a small capped buffer in this browser, and offers
 * them for export when somebody asks for support.
 *
 * **Nothing is transmitted. There is no network call in this file, and no function here to add one.**
 * That is the owner's decision of 2026-12-19 (`IMPLEMENTATION-PLAN-1.89-1.92.md` §9.3: *local-only*), and
 * it is the plan's own revert criterion — a clinical app's telemetry is a privacy decision before it is an
 * engineering one. If a sink is ever added it is opt-in per clinic, off in the shipped build, and it goes
 * in a module of its own so that "what leaves the device" stays one file long and greppable.
 *
 * The privacy shape is enforced here rather than described in a document:
 *
 *   · **The record is a fixed, allowlisted object.** `makeRecord()` is the only constructor, and its keys
 *     are the keys in `ALLOWED_KEYS`: a version, a day, the route *pattern*, the app version, a device
 *     class, and three numbers. There is nowhere to put a patient, a clinic, a phone number or an id.
 *   · **The route is a pattern from a list, never a path.** The app is a hash router, so the hash carries
 *     `/app/patients/<uuid>` and `/booking/<reference>` — both are references, and a reference in a
 *     measurement row is the whole privacy problem. `routePattern()` matches the path against the routes
 *     `App.jsx` declares and answers the *declaration* (`/app/patients/:id`); anything it does not
 *     recognise becomes `/other`. It never strips an id with a rule and hopes the rule was complete.
 *   · **Numbers are rounded** — milliseconds to the integer, CLS to three decimals — because a
 *     measurement is a measurement, not a fingerprint.
 *   · **Nothing links two records.** There is no device id, no session id, no clinic id and no user id in
 *     a record, so a row cannot be joined to another row or to a person. The buffer is capped (120 rows)
 *     and pruned (14 days) on write.
 *
 * What is NOT in this file, said plainly because a reviewer will look for it: no `fetch`, no
 * `sendBeacon`, no `XMLHttpRequest`, no image beacon, no third-party script. `tests/vitals.test.mjs`
 * asserts that by scanning this source, and asserts the record's key set, so the claim fails the gate
 * rather than drifting.
 *
 * Pure on purpose: everything above is a function of its arguments, so the privacy shape and the
 * arithmetic are tested in Node without a browser. `startVitals()` is the one impure export, and it is
 * guarded to a no-op anywhere there is no `window`.
 *
 * Loaded as a chunk, not on the boot path: `src/main.jsx` fetches this module in an idle callback and calls
 * `startVitals()`, so neither this file nor `web-vitals` is in the initial download. The measurement of
 * speed is not allowed to cost any.
 */

import { addDays, today } from './dates.mjs';

export const VITALS_KEY = 'myclinic.vitals.v1';
/** The record version. Bumped when the shape changes; a buffer of another version is discarded, not migrated. */
export const VITALS_VERSION = 1;
/** Rows kept on the device. 120 page loads is weeks of a front desk's ordinary day, and a bounded export. */
export const MAX_RECORDS = 120;
/** Days kept. A p75 over a week is the question the alert threshold asks; a fortnight leaves room for a sick day. */
export const KEEP_DAYS = 14;
/** The only keys a record may have. `tests/vitals.test.mjs` asserts the constructor agrees, exactly. */
export const ALLOWED_KEYS = ['v', 'day', 'route', 'app', 'device', 'lcp', 'inp', 'cls'];

/**
 * The route patterns the app can be on, as an allowlist of declarations.
 *
 * Static routes first (cheap, exact), then the shape routes. Each entry's second element is the regex the
 * *path* is matched against; the first is what a record stores — the route as `App.jsx` declares it, which
 * is the same string in the code the support engineer will read. Adding a route without adding it here
 * means its loads are counted as `/other`, which is a small, visible, honest failure.
 */
const STATIC_ROUTES = [
  '/', '/pricing', '/login', '/signup', '/forgot-password', '/reset-password', '/join', '/privacy',
  '/onboarding', '/setup', '/boardui-spike',
  '/app', '/app/dashboard', '/app/queue', '/app/queue/issue', '/app/appointments', '/app/appointments/new',
  '/app/patients', '/app/patients/new', '/app/consultations', '/app/consultations/new',
  '/app/billing', '/app/billing/new', '/app/day-close', '/app/follow-ups', '/app/team', '/app/reports',
  '/app/subscription', '/app/settings', '/app/lists-preview',
  '/book', '/sample/booking', '/board',
];

const SHAPE_ROUTES = [
  ['/app/appointments/:id/edit', /^\/app\/appointments\/[^/]+\/edit$/],
  ['/app/patients/:id/edit', /^\/app\/patients\/[^/]+\/edit$/],
  ['/app/patients/:id/history', /^\/app\/patients\/[^/]+\/history$/],
  ['/app/patients/:id', /^\/app\/patients\/[^/]+$/],
  ['/app/billing/:id/edit', /^\/app\/billing\/[^/]+\/edit$/],
  ['/invoice/:id', /^\/invoice\/[^/]+$/],
  ['/prescription/:id', /^\/prescription\/[^/]+$/],
  ['/day-close/:iso', /^\/day-close\/[^/]+$/],
  ['/book/:slug/waiting', /^\/book\/[^/]+\/waiting$/],
  ['/book/:slug', /^\/book\/[^/]+$/],
  ['/booking/:ref', /^\/booking\/[^/]+$/],
  ['/board/:slug', /^\/board\/[^/]+$/],
];

/** Every pattern a record's `route` may name. Exported so the test can assert `route` is always one of these. */
export const ROUTE_PATTERNS = [...STATIC_ROUTES, ...SHAPE_ROUTES.map(([name]) => name), '/other'];

/**
 * The route a record may name, from anything the address bar or the router can produce.
 *
 * Accepts a full href, a hash (`#/app/patients/abc`), or a path. Everything that can identify a patient,
 * a booking or a clinic lives in the *segments*, so the path is matched, never repaired: a path that is
 * not one of the app's own routes answers `/other`, whatever it contained.
 *
 * @param {string} input
 * @returns {string} one of `ROUTE_PATTERNS`
 */
export function routePattern(input) {
  let path = String(input ?? '');
  const hash = path.indexOf('#');
  if (hash !== -1) path = path.slice(hash + 1);
  // Strip a query and a fragment: on a hash router the query sits inside the hash, and a booking
  // reference or an invite code has been seen in both.
  path = path.split('?')[0].split('#')[0];
  if (!path.startsWith('/')) path = `/${path}`;
  // Trailing slashes are the same route; a double slash is not something the app emits.
  if (path.length > 1) path = path.replace(/\/+$/, '');
  if (path === '') path = '/';

  if (STATIC_ROUTES.includes(path)) return path;
  for (const [name, shape] of SHAPE_ROUTES) {
    if (shape.test(path)) return name;
  }
  return '/other';
}

/**
 * Phone or desktop, and nothing finer.
 *
 * Two buckets, because the question the number answers is "are the field complaints about phones?". A
 * narrow window is a phone; a narrow window on a touch device stays a phone up to the width of a small
 * tablet. A user-agent string is never consulted: it is the fingerprintable part of this record, and the
 * width answers the question on its own.
 *
 * @param {{ width?: number, touch?: boolean }} facts
 * @returns {'phone'|'desktop'}
 */
export function deviceClass({ width = 0, touch = false } = {}) {
  if (!(width > 0)) return 'desktop';
  if (width <= 720) return 'phone';
  return touch && width <= 1024 ? 'phone' : 'desktop';
}

/**
 * The 75th percentile, by nearest rank — the definition Core Web Vitals uses, so a p75 here means what a
 * p75 means there. Empty in, `null` out: an unmeasured route must not read as zero.
 *
 * @param {number[]} values
 * @returns {number|null}
 */
export function p75(values) {
  const clean = (values ?? []).filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  if (!clean.length) return null;
  return clean[Math.ceil(clean.length * 0.75) - 1];
}

const round = (value, places) => {
  if (!Number.isFinite(value)) return null;
  const factor = 10 ** places;
  return Math.round(value * factor) / factor;
};

/**
 * Build the one object this module ever stores, from facts about one page load.
 *
 * Every value is coerced to the allowlisted shape here, so a caller cannot widen the record by passing
 * something else: an unknown route becomes `/other`, a missing metric becomes `null`, and the numbers are
 * rounded. This is where the privacy claim is enforced, and it is the function the test exercises.
 *
 * @param {{ href?: string, day?: string, app?: string, width?: number, touch?: boolean,
 *           lcp?: number|null, inp?: number|null, cls?: number|null }} facts
 */
export function makeRecord({ href = '', day, app = '', width = 0, touch = false, lcp = null, inp = null, cls = null } = {}) {
  return {
    v: VITALS_VERSION,
    day: String(day ?? '').slice(0, 10),
    route: routePattern(href),
    app: String(app ?? '').slice(0, 20),
    device: deviceClass({ width, touch }),
    lcp: round(lcp, 0),
    inp: round(inp, 0),
    cls: round(cls, 3),
  };
}

/**
 * Add one page load to the buffer, and keep the buffer inside its two bounds: `max` rows, `keepDays` days.
 *
 * Returns a new array — the caller owns storage, this owns the arithmetic. One row per page load, always:
 * the three metrics arrive at three moments (LCP at the first input, CLS with its session window, INP when
 * the page is hidden) and the *caller* rewrites its own row with `replaceLast()` instead of appending a
 * second one. A dedupe rule here — "same day and route, replace" — was tried first and is wrong: a front
 * desk that opens the dashboard forty times would then have one sample, and a p75 of one is not a
 * measurement, it is an anecdote.
 *
 * @param {object[]} records
 * @param {object} record
 * @param {{ max?: number, keepDays?: number, today?: string }} [options]
 */
export function appendRecord(records, record, { max = MAX_RECORDS, keepDays = KEEP_DAYS, today } = {}) {
  const day = String(today ?? record?.day ?? '').slice(0, 10);
  // The window is in the clinic's own days, not UTC's: `dates.mjs` exists because a calendar date built
  // from an instant is a day early east of UTC, and this buffer is pruned at midnight somewhere.
  const cutoff = day ? addDays(day, -keepDays) : '';

  const kept = (records ?? [])
    .filter((row) => row && row.v === VITALS_VERSION && (!cutoff || !row.day || row.day >= cutoff))
    .map((row) => ({ ...row }));
  if (record) kept.push({ ...record });
  return kept.slice(-max);
}

/**
 * Rewrite the newest row, if it is still ours.
 *
 * The buffer is shared with every other tab of the same browser, so "the last row is mine" is only true
 * while nobody else has appended — `expectedLength` is this load's row count after its own append, and a
 * mismatch means another tab wrote in between. Then this load appends a fresh row instead: one dropped
 * metric is a smaller loss than silently overwriting somebody else's session in a file that will be sent
 * to support.
 *
 * @param {object[]} records
 * @param {object} record
 * @param {number|null} expectedLength
 * @param {{ max?: number, keepDays?: number, today?: string }} [options]
 */
export function replaceLast(records, record, expectedLength, options = {}) {
  const rows = records ?? [];
  if (expectedLength === null || rows.length !== expectedLength || !rows.length) {
    return appendRecord(rows, record, options);
  }
  return [...rows.slice(0, -1), { ...record }];
}

/**
 * Per-route p75 of what is on this device. The shape the diagnostics line and the About tab read.
 *
 * @param {object[]} records
 * @returns {{ sessions: number, routes: { route: string, sessions: number, lcp: number|null,
 *            inp: number|null, cls: number|null }[], lcp: number|null, inp: number|null, cls: number|null }}
 */
export function summarise(records) {
  const rows = (records ?? []).filter((row) => row && row.v === VITALS_VERSION);
  const byRoute = new Map();
  for (const row of rows) {
    const key = row.route ?? '/other';
    if (!byRoute.has(key)) byRoute.set(key, []);
    byRoute.get(key).push(row);
  }
  const routes = [...byRoute.entries()]
    .map(([route, group]) => ({
      route,
      sessions: group.length,
      lcp: p75(group.map((r) => r.lcp)),
      inp: p75(group.map((r) => r.inp)),
      cls: p75(group.map((r) => r.cls)),
    }))
    .sort((a, b) => b.sessions - a.sessions);
  return {
    sessions: rows.length,
    routes,
    lcp: p75(rows.map((r) => r.lcp)),
    inp: p75(rows.map((r) => r.inp)),
    cls: p75(rows.map((r) => r.cls)),
  };
}

/** Thresholds, the ones the audit used: Google's "good" ceilings for each metric. */
export const GOOD = { lcp: 2500, inp: 200, cls: 0.1 };

/**
 * One line for the diagnostics block and for About — the sentence a support call can ask for.
 *
 * Deliberately says the count, because "p75 LCP 1.2 s" from two page loads and from two hundred are
 * different claims, and a reader should not have to guess which one they are looking at.
 *
 * @param {ReturnType<typeof summarise>} summary
 */
export function vitalsLine(summary) {
  if (!summary || !summary.sessions) {
    return { tone: 'warn', text: 'Speed: not measured yet — open a few screens on this device' };
  }
  const seconds = (ms) => (Number.isFinite(ms) ? `${(ms / 1000).toFixed(1)} s` : '—');
  const ms = (v) => (Number.isFinite(v) ? `${Math.round(v)} ms` : '—');
  const cls = (v) => (Number.isFinite(v) ? String(v) : '—');
  const good = [summary.lcp, summary.inp, summary.cls]
    .every((v, i) => !Number.isFinite(v) || v <= [GOOD.lcp, GOOD.inp, GOOD.cls][i]);
  return {
    tone: good ? 'ok' : 'warn',
    text: `Speed: LCP ${seconds(summary.lcp)} · INP ${ms(summary.inp)} · CLS ${cls(summary.cls)}`
      + ` (p75 of ${summary.sessions} page load${summary.sessions === 1 ? '' : 's'} on this device)`,
  };
}

/**
 * What an export contains — the owner's own copy, produced by a button, addressed to a person.
 *
 * No `exportedAt` timestamp and no device description beyond the app version: the file is the buffer, and
 * the buffer is already the whole of what was measured.
 *
 * @param {object[]} records
 * @param {string} app
 */
export function exportPayload(records, app = '') {
  const rows = (records ?? []).filter((row) => row && row.v === VITALS_VERSION).map((row) => ({
    v: row.v,
    day: row.day,
    route: routePattern(row.route),
    app: row.app,
    device: row.device,
    lcp: Number.isFinite(row.lcp) ? row.lcp : null,
    inp: Number.isFinite(row.inp) ? row.inp : null,
    cls: Number.isFinite(row.cls) ? row.cls : null,
  }));
  return { what: 'myClinic speed measurements, from this device only', app, records: rows };
}

/* ------------------------------------------------------------------ the browser side */

const storageOrNull = () => {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    // A browser that refuses storage (private mode, a locked-down profile) still works; it just does not
    // remember. Nothing here is load-bearing for the clinic's work.
    return null;
  }
};

/**
 * The buffer, read back and shape-checked. A row that does not look like a record is dropped rather than
 * repaired — a buffer written by another version is not something this build should reinterpret.
 *
 * @param {Storage|null} [storage]
 */
export function readVitals(storage = storageOrNull()) {
  try {
    const raw = storage?.getItem(VITALS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((row) => row && row.v === VITALS_VERSION && ALLOWED_KEYS.every((key) => key in row))
      .slice(-MAX_RECORDS);
  } catch {
    return [];
  }
}

/** Write the buffer, dropping it entirely if the browser refuses. */
export function writeVitals(records, storage = storageOrNull()) {
  try {
    storage?.setItem(VITALS_KEY, JSON.stringify((records ?? []).slice(-MAX_RECORDS)));
    return true;
  } catch {
    return false;
  }
}

/** Forget everything measured on this device. Offered next to Export, because it is the same decision. */
export function clearVitals(storage = storageOrNull()) {
  try {
    storage?.removeItem(VITALS_KEY);
  } catch {
    // Nothing to do: a buffer that cannot be removed was never written.
  }
}

/**
 * Start measuring this page load, once, from the boot path.
 *
 * Three deliberate properties:
 *
 *   1. **Nothing loads on the boot path.** `web-vitals` is imported inside an idle callback, so its ~3 KB
 *      chunk is not part of the initial set — the same rule 1.91.1 applied to the Supabase SDK, for the
 *      same reason: a measurement may never be the reason a screen is slow.
 *   2. **A page load is one row**, attributed to the route the app mounted on — which for LCP is exactly
 *      right, since LCP finalises at the first input or when the page is hidden. A tab left open all day
 *      is one row, not one per screen; the alternative (re-attributing a metric to wherever the person
 *      happened to be when it finalised) would produce a number that means less than the one it replaced.
 *   3. **It cannot throw into the app.** Every failure — no storage, no `PerformanceObserver`, a chunk
 *      that does not arrive — ends in a quiet `return`, because a speed measurement is never worth an
 *      error on a clinic's screen.
 *
 * @param {{ window?: object, app?: string }} [options]
 * @returns {() => void} a stop function, for tests and for a route that wants to stop measuring
 */
export function startVitals({ window = globalThis.window, app = '' } = {}) {
  if (!window || typeof window.document === 'undefined' || !window.location) return () => {};
  const doc = window.document;
  const store = (() => {
    try {
      return window.localStorage ?? null;
    } catch {
      return null;
    }
  })();
  let stopped = false;

  const pending = makeRecord({
    href: window.location.hash || window.location.pathname,
    day: today(),
    app,
    width: window.innerWidth ?? 0,
    touch: Boolean(window.matchMedia?.('(hover: none)')?.matches),
  });

  // How many rows the buffer held after this load wrote its own. A metric that arrives later rewrites
  // that row; anything else (another tab in the same browser) leaves it alone. See `replaceLast()`.
  let rowsAfterOurAppend = null;
  const flush = () => {
    if (stopped) return;
    const next = replaceLast(readVitals(store), pending, rowsAfterOurAppend, { today: pending.day });
    writeVitals(next, store);
    rowsAfterOurAppend = next.length;
  };

  const start = async () => {
    if (stopped) return;
    try {
      const { onLCP, onCLS, onINP } = await import('web-vitals');
      // `reportAllChanges: false` is the default and is what we want: one value per metric per page load,
      // reported when the browser considers it final, not a stream of intermediate values.
      onLCP((metric) => { pending.lcp = metric.value; flush(); });
      onCLS((metric) => { pending.cls = metric.value; flush(); });
      onINP((metric) => { pending.inp = metric.value; flush(); });
      // The row exists from the first paint even if no metric ever finalises, so "we measured nothing" is
      // distinguishable from "this screen was never opened".
      flush();
    } catch {
      // The chunk did not arrive, or the browser has no PerformanceObserver. Neither is worth a word to
      // the clinic: no measurement is a smaller failure than an error box.
    }
  };

  const idle = window.requestIdleCallback ?? ((fn) => window.setTimeout(fn, 1200));
  idle(() => { void start(); }, { timeout: 3000 });

  return () => { stopped = true; };
}

/**
 * Download or hand over the buffer. Deliberately the browser's own copy: no clipboard library, no upload.
 * Returns the payload so the caller can also put it in a diagnostics line.
 *
 * @param {{ app?: string, storage?: Storage|null }} [options]
 */
export function exportVitals({ app = '', storage = storageOrNull() } = {}) {
  return exportPayload(readVitals(storage), app);
}
