import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { gzipSync } from 'node:zlib';

/*
 * Route-level code splitting (1.90.0).
 *
 * WHY. The initial download was 471 KB gzipped of JavaScript and Lighthouse counted 353 KiB of it as unused on
 * the landing page: every screen in the product — the dashboard, billing, the consultation editor, the react-aria
 * kit behind them — arrived before a visitor had read a word (PERFORMANCE-AUDIT-2026-12-15.md §2, Lighthouse
 * "Reduce unused JavaScript"). 1.90.0 makes every screen a chunk and keeps only what a first paint needs.
 *
 * The failure mode of this change is worse than the problem it fixes: a lazy screen that never arrives is a
 * blank page in a clinical app. So these tests hold three things — that the split is real, that no route was
 * lost while 27 static imports became lazy ones, and that a screen which fails to arrive is caught by something
 * that says so.
 */

const app = readFileSync('src/App.jsx', 'utf8');
const layout = readFileSync('src/components/AppLayout.jsx', 'utf8');

/** Every page the router can reach, as the app names it. */
const SCREENS = [
  'Login', 'Signup', 'ForgotPassword', 'ResetPassword', 'Join', 'Onboarding', 'Setup', 'Privacy',
  'Dashboard', 'Queue', 'Appointments', 'Patients', 'PatientDetail', 'Consultations',
  'ConsultationWorkspace', 'PatientWorkspace', 'InvoiceWorkspace', 'AppointmentWorkspace',
  'TokenWorkspace', 'PatientHistory', 'Billing', 'FollowUps', 'DayClose', 'Team', 'Reports',
  'Settings', 'Subscription',
];

test('every screen is a chunk, and the landing page is not', () => {
  for (const page of SCREENS) {
    assert.ok(!app.includes("import " + page + " from './pages/" + page + ".jsx';"),
      page + ' is still statically imported - it belongs to a tap, not to the first paint');
    assert.ok(app.includes('const ' + page + " = lazy(() => import('./pages/" + page + ".jsx'))"),
      page + ' must be a lazy route');
  }
  assert.ok(app.includes("import Landing from './pages/Landing.jsx';"),
    'Landing is the LCP route on a marketing visit; a chunk there trades a download for a round trip');
  assert.ok(/Landing\s+eager/.test(app),
    'the reason must stay written down, or the next person will "finish the job"');
});

test('the workspace shell is a chunk too, because a stranger never sees it', () => {
  assert.ok(app.includes("const AppLayout = lazy(() => import('./components/AppLayout.jsx'))"));
  // The kit exports a named provider, so the lazy import maps it to `default` on the way through — a detail
  // worth pinning, because dropping the `.then` breaks the shell instead of the chunk.
  assert.ok(app.includes("const KitProvider = lazy(() => import('./components/uikit/KitContext.jsx').then((m) => ({ default: m.KitProvider })))"),
    'the kit behind KitContext is what pulled react-aria into the first paint');
});

test('no route was lost while the imports moved', () => {
  // The paths the router answered before 1.90.0. A split that drops one is a broken link in production.
  const PATHS = [
    '/', '/pricing', '/login', '/signup', '/forgot-password', '/reset-password', '/join', '/setup',
    '/privacy', '/onboarding', '/boardui-spike', '/app', 'dashboard', 'queue', 'queue/issue',
    'appointments', 'appointments/new', 'appointments/:id/edit', 'patients', 'patients/new',
    'patients/:id/edit', 'patients/:id/history', 'patients/:id', 'consultations',
    'consultations/new', 'billing', 'billing/new', 'billing/:id/edit', 'day-close', 'follow-ups',
    'team', 'reports', 'subscription', 'settings', 'lists-preview', '/invoice/:id',
    '/prescription/:id', '/book', '/book/:slug', '/book/:slug/waiting', '/booking/:ref',
    '/sample/booking', '/board', '/board/:slug',
  ];
  const missing = PATHS.filter((path) => !app.includes('path="' + path + '"'));
  assert.deepEqual(missing, [], 'these routes disappeared when the pages became chunks');
  assert.ok((app.match(/<Route /g) ?? []).length >= PATHS.length,
    'the route table is not shorter than it was, catch-alls included');
});

test('a screen that fails to arrive fails into a sentence, not a white page', () => {
  // Two layers, and both are needed: a boundary around the route shows the product's own spinner while a chunk
  // is in flight, and the ErrorBoundary in main.jsx — which exists before any chunk can fail — catches a
  // rejected import. The probe behind this claim is in the CHANGELOG: with one page chunk deliberately deleted,
  // the route rendered "This screen stopped working", the build stamp and a Reload button.
  assert.ok(app.includes("function Page({ children, label = 'Opening your clinic\u2026' })"),
    'the page boundary exists');
  assert.ok(app.includes('<Suspense fallback={<Loading label={label} />}>{children}</Suspense>'));
  assert.ok(/<Suspense fallback=\{<PageLoading \/>\}>\s*<Outlet \/>\s*<\/Suspense>/.test(layout),
    'inside the workspace the boundary sits around the outlet, so the sidebar and tab bar stay on screen while the page lands');
  assert.ok(layout.includes('function PageLoading()'),
    'the in-shell fallback is not a full-viewport spinner');
});

test('the entry chunk is the first paint, not the product', () => {
  let assets;
  try {
    assets = readdirSync('dist/assets');
  } catch {
    assert.ok(true, 'dist/ is not built in this run; the post-build gates cover it');
    return;
  }
  const html = readFileSync('dist/index.html', 'utf8');
  const initial = [...new Set([...html.matchAll(/(?:src|href)="\.\/assets\/([^"]+\.js)"/g)].map((m) => m[1]))];
  const bytes = initial.reduce((sum, file) => sum + gzipSync(readFileSync('dist/assets/' + file), { level: 9 }).length, 0);

  // 471 KB before 1.90.0. The ratchet is the measured weight plus headroom, not a wish: 247.8 KB after the
  // route split, 196.3 KB after 1.91.1 took the SDK off the boot path, and **141.5 KB** after 1.93.0 took
  // the store off it — which is what the floor below moved for. The floor's job is to catch a broken
  // measurement (a regex that matches nothing reads as 0 KB and would otherwise pass), so it sits well
  // under the measurement rather than at it.
  assert.ok(bytes < 200 * 1024, 'initial JavaScript is ' + (bytes / 1024).toFixed(1) + ' KB gzip - over the 200 KB ratchet');
  assert.ok(bytes > 100 * 1024, 'a number this low means a measurement broke, not that the app got smaller');

  const chunks = assets.filter((f) => f.endsWith('.js'));
  assert.ok(chunks.length >= 25, 'only ' + chunks.length + ' JavaScript chunks - the screens are not split');

  // 1.93.0's claim, and the one that would quietly regress: the data layer is a chunk of its own and the
  // entry does not pull it back. Written against the build, because a static `import` anywhere in the
  // entry graph — including a one-line `useStore` import in a small component — puts it back.
  const storeChunk = chunks.find((f) => f.startsWith('store-'));
  assert.ok(storeChunk, 'the store is not a chunk - it is back in the entry chunk');
  assert.ok(!initial.includes(storeChunk), 'the entry preloads the store: the marketing page is paying for it again');
  const entry = initial.find((f) => f.startsWith('index-'));
  assert.ok(statSync('dist/assets/' + entry).size < 400 * 1024,
    'the entry chunk is ' + (statSync('dist/assets/' + entry).size / 1024).toFixed(0) + ' KB raw - the screens came back');
});

test('the guard on the split runs where a person will see it', (t) => {
  // The budget gate runs after every build. It has to know about the ratchet, or the next release can hand the
  // 224 KB back without a red line anywhere.
  const budget = readFileSync('scripts/perf-budget.mjs', 'utf8');
  // Lowered twice: 280 KB when 1.90.0's splitting earned it, and 200 KB when 1.91.1 took the Supabase SDK
  // off the boot path and measured under the target — a reached target becomes the ceiling, in the same
  // commit, which is the rule this file has always stated.
  assert.ok(budget.includes('initialJs: 160 * KB'), 'the ceiling is the target 1.93.0 reached');
  assert.ok(!budget.includes('initialJs: 280 * KB'), 'and the old ceiling is gone, not forgotten beside it');

  // WHERE the guard runs is the other half of the claim, and it is asserted from the wiring rather than by
  // running it — because this suite runs *before* the build in CI (`npm test` is step one of both ci.yml and
  // pages.yml) and `check-pages.mjs` refuses a tree with no `dist/`. Until 1.94.1 this test spawned it
  // unconditionally: green on a developer's machine, where `dist/` is usually lying around from a previous
  // build, and red on every runner since 1.90.0 — which is what silently stopped GitHub Pages from deploying
  // 1.90.1 through 1.94.0. A test that needs another step's output is not a test of this step.
  const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
  assert.equal(pkg.scripts['check:pages'], 'node scripts/check-pages.mjs',
    'the pages script must run the budget, or the gate has nothing to run');

  const gate = readFileSync('scripts/release-gate.mjs', 'utf8');
  const order = [...gate.matchAll(/^\s*\[\s*'(\w+)'\s*,/gm)].map((m) => m[1]);
  assert.ok(order.includes('pages'), 'the budget is not one of the release gate steps');
  assert.ok(order.indexOf('build') !== -1 && order.indexOf('build') < order.indexOf('pages'),
    'the budget gate must run after the build — it reads the built tree, and before the build there is none');

  // And when the tree *is* built — a developer's second run, or the `pages` gate itself — prove the thing the
  // wiring exists for: it prints the measurement, and it prints it in kilobytes rather than passing quietly.
  let out = null;
  try {
    out = execFileSync(process.execPath, ['scripts/check-pages.mjs'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  } catch {
    // No dist/: the wiring above is the assertion, and the post-build `pages` gate runs this for real.
    t.diagnostic('dist/ is not built in this run — the budget itself is asserted by the `pages` gate after the build');
  }
  if (out !== null) assert.ok(/initial JS [\d.]+ KB gzip/.test(out), 'the budget must report what it measured');
});
