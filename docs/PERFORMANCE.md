# Performance

What is measured, with what, and what the numbers are. The audit that started this is
[`PERFORMANCE-AUDIT-2026-12-15.md`](../PERFORMANCE-AUDIT-2026-12-15.md) at the repository root; the plan that
schedules the remaining work is [`IMPLEMENTATION-PLAN-1.89-1.92.md`](../IMPLEMENTATION-PLAN-1.89-1.92.md).

Performance claims here are numbers with a command attached. If a sentence in this document has no command, it
is a hypothesis and is labelled as one.

## The two gates, and what each one can see

| gate | runs | sees | cannot see |
|---|---|---|---|
| `scripts/perf-budget.mjs` | in `npm run check:pages`, after `npm run build`, so in every release gate | the built tree: gzipped bytes `index.html` makes the browser fetch | anything about a real device, a network, or a route the user has to sign in for |
| `scripts/subset-fonts.mjs --check` | its own gate, after `notices` | that the two font files are the ones the stylesheet names, that ₹ is in them, and that they total under 100 KB | whether the browser is actually rendering them — `perf/font-probe.py` answers that |
| `.github/workflows/perf.yml` | on every push to `main` | Lighthouse 12, mobile, three runs, against `dist/` served locally | the workspace route (a session is needed), and the real network |

Both are intentionally **warn-only for the target and blocking for the ceiling**:

- **ceiling** — today's weight plus headroom, lowered to **280 KB** in 1.90.0 (which took the initial JavaScript from
  464.4 KB to 248 KB), to **200 KB** in 1.91.1 (which took the Supabase SDK off the boot path), and to **160 KB** in
  1.93.0 (which took the store off it, and measured 141.5 KB) — so a later release cannot hand any of that back by
  statically importing one screen. It was 480 KB when this phase started. Exceeding it fails. This is the ratchet that stops the bundle
  drifting upwards one release at a time, which is how it got to ≈471 KB of JavaScript without anybody
  noticing.
- **target** — what the checklist asks for (200 KB JS, 50 KB CSS, 100 KB per font, Lighthouse ≥ 90, LCP ≤
  2.5 s, TBT ≤ 200 ms). Reported, not enforced, until the phase that fixes it lands; a gate that is red on
  the day it is written gets muted.

When a phase reaches its target, the target becomes the ceiling in the same commit, and the CHANGELOG says so.
1.90.0 did exactly that for the one row it reached: `lighthouserc.json` now **fails** on `cumulative-layout-shift`
> 0.1 and on `total-byte-weight` > 380 KB (measured 356 KiB), while performance, LCP, TBT and unused-JS stay
`warn` because the release is still short of them — a gate flipped to blocking while it is red gets muted, which
is how the budget reached 471 KB in the first place.

```sh
npm run build
node scripts/perf-budget.mjs          # the budget, with numbers
node scripts/perf-budget.mjs --json   # the same, for a script
npx --package=@lhci/cli lhci autorun  # Lighthouse, three runs, writes .lighthouseci/
```

## The numbers, 1.90.0

Built tree, gzipped, as `index.html` loads it (`node scripts/perf-budget.mjs`):

| | bytes | target | ceiling |
|---|---|---|---|
| initial JavaScript, 10 files | **248 KB** (464.4 at 1.89.0) | 200 KB | **280 KB** |
| initial CSS | **38.2 KB** | 50 KB | 45 KB |
| fonts in the build, 2 files | **57.2 KB** | 100 KB total | — |
| fonts on the workspace route | **35 KB** — Inter only | 100 KB total | — |

What the 248 KB is made of, and therefore what can still move it (`npx vite build --sourcemap`, grouped by
`map.sources`):

| chunk | gzip | who moves it |
|---|---|---|
| `react` + `react-dom` + `react-router` | 98.4 KB | nobody: it is the shell |
| `index` (entry) | 79.2 KB | Phase 5 — `store.jsx` 62 KB of source, `offline.js` 39 KB, `confirmed-writes.mjs` 38 KB |
| `supabase` | 54.6 KB | **Phase 6** — off the boot path entirely |
| `billing-safety` | 12.2 KB | nobody: it must run before any screen that can bill |
| `logic`, `hours`, `lucide`, `dates`, preload helper | 8.6 KB | not worth a chunk boundary |

**The 200 KB target is therefore a Phase 5 + Phase 6 target, not a Phase 3 one.** Phase 3 took 47% off the original
464.4 KB and stopped where its own scope ends, rather than bundling Supabase deferral into the same number.

Lighthouse 12, mobile, three runs against a locally served `dist/` (`npx --package=@lhci/cli lhci autorun`):
performance **84 / 86 / 86** (from 77 / 55 / 61), **356 KiB** on the wire (from 594), **153 KiB** unused JavaScript
(from 353), CLS 0.000. LCP is 3.36–3.45 s and TBT 259–329 ms locally: both still short of the 2.5 s / 200 ms the
checklist asks for, for the same reason the bundle is — the 54.6 KB of Supabase and the data layer are on the boot
path.

Route timings, `perf/measure.py`, 390×844, 4× CPU, 1.6 Mbps / 150 ms, `dist/` on `:8099`, same harness before and
after:

| scenario | 1.89.1 | 1.90.0 |
|---|---|---|
| landing, desktop/fast | LCP 272 ms, TBT 18 ms | LCP 272 ms, TBT 18 ms |
| landing, mobile 4G | LCP 9.94 s, TBT 252 ms | **LCP 6.08 s, TBT 196 ms** |
| dashboard, mobile 4G | LCP 10.19 s, TBT 429 ms | **LCP 6.93 s, TBT 262 ms** |

The local server sends no gzip, so the absolute 4G values are inflated; the run-to-run spread on this machine is
±0.2 s and the deltas are 3.3–3.9 s, 16–19× the noise.

## The policy, 1.92.0

What it costs the database to decide whether a row may be read. Reproduce with
`node scripts/qa/rls-plan.mjs` — it applies `supabase/schema.sql` at level 50, seeds two clinics (an owner, a doctor
and a front desk in one, a doctor in the other, `ROWS_PER_CLINIC` rows of appointments, consultations, invoices,
reminders and day closes each), reads every table as each of the four seats, applies `supabase/schema-51.sql`, and
reads them all again. `ROWS_PER_CLINIC` moves the clinic size; `ANALYZE=1` prints the timed query plans.

Authorisation alone, measured with `count(*)` so the row transfer is divided out — the number is per 1,000 rows:

| read, as a doctor | schema 50 | schema 51 | |
|---|---|---|---|
| appointments | 61.9 ms | **0.7 ms** | 88× on 8,000 appointments |
| consultations | 60.8 ms | **0.8 ms** | 73× on 8,000 consultations |
| patients | 12.1 ms | **0.7 ms** | 19× |

The reads `store.jsx` actually issues, at 8,000 appointments per clinic:

| | schema 50 | schema 51 | |
|---|---|---|---|
| appointments, ninety-day window | 161.9 ms | **52.1 ms** | 3.1× |
| consultations | 196.6 ms | **71.7 ms** | 2.7× |
| patient search | 25.6 ms | **2.4 ms** | 10.7× |
| invoices, asked for by a doctor and refused | 23.7 ms | **1.4 ms** | 16.6× |
| reminders, as the front desk | 37.2 ms | **12.3 ms** | 3.0× |

The remaining time in those five is the transfer of the rows themselves and the date-window filter, not the policy: the
per-row version spent 99% of a read in the policy, and the set version spends none of it there. Two plans, printed by
`ANALYZE=1`, are the evidence rather than the prose — `SubPlan any_1` appears once per statement and the filter
reads `ANY (clinic_id = (hashed SubPlan any_1).col1)`.

Scale, which is the part a fixed seed cannot show. Per 1,000 rows, appointments:

| appointments per clinic | schema 50 | schema 51 |
|---|---|---|
| 1,200 | 62.9 ms | 1.3 ms |
| 4,000 | 61.9 ms | 0.7 ms |
| 7,500 | 67.0 ms | 0.7 ms |

A per-row function call climbs with the table; the set does not. The DoD ceilings are asserted at the 8,000-row seed
(appointments 2.8 ms ≤ 50, consultations 3.3 ms ≤ 50, patient search 2.4 ms ≤ 5); past that size the gate asks the
flatness question instead, because an absolute ceiling measured on a bigger seed is a statement about the seed.

**The claim that matters is not in this table.** A faster policy that decides differently is a security regression, so
the harness records the exact visible id set per table per seat before and after and exits non-zero on any difference —
4 seats × 9 tables. It also asserts the asymmetries by name, and `scripts/qa/schema-pglite.mjs` repeats the sharpest
one: a doctor reads appointments, consultations and patients, and not one invoice.

## The boot path, 1.91.1

What a first-time visitor downloads. `node scripts/qa/public-boot.mjs` serves `dist/` and asks Chromium what it
fetched; `node scripts/perf-budget.mjs` weighs the files `index.html` names, gzipped.

| | 1.91.0 | 1.91.1 |
|---|---|---|
| initial JavaScript, gzipped | 249.2 KB across 10 files | **198.1 KB across 14 files** (199.4 KB with a live project configured) |
| of that, the Supabase SDK | 55.2 KB, on every route | **0 KB** — its own 55.2 KB chunk, fetched by `getSupabase()` |
| the QR encoder | inside the billing chunk | its own 7.3 KB chunk |
| ceiling (`scripts/perf-budget.mjs`) | 280 KB (target 200) | **200 KB** — target and ceiling are the same number now |

The file count went 10 → 14 because rolldown split four small shared modules (`theme`, `session-identity`, `ui`, two
lucide icons) into chunks of their own once the entry stopped carrying the SDK. Each is a few KB and, over HTTP/2,
four extra requests; the number that matters — gzipped bytes before first paint — fell by 52.7 KB.

**The request log, which is the claim:**

| scenario | the SDK chunk | what else was fetched |
|---|---|---|
| a stranger, empty device, on `/` | **not requested** | nothing outside `index.html`'s initial set |
| a device that already holds a session | requested | auth restore still works |
| the demo workspace, no project session | **not requested** | the dashboard paints with the cached clinic |

The middle row matters as much as the first: without it, "the SDK is not requested" could just mean "the client is
broken". And a session on the device is exactly when the app *should* ask for it — the header has to know whether to
offer the dashboard.

## The sign-in read, 1.91.0

What a browser holds after signing in. Reproduce with `node scripts/qa/signin-window.mjs` — it applies
`supabase/schema.sql` from blank in PGlite, seeds three years of a clinic (900 patients, six consultations a day,
invoices at 80/10/10 settled/part/unpaid), runs the reads `store.jsx` makes and prints the table below. `PER_DAY` and
`PATIENTS` move the clinic size.

| | whole history | 90-day window |
|---|---|---|
| consultations | 9,330 KB | 774 KB |
| invoices | 4,817 KB | 1,274 KB |
| appointments | 3,745 KB | 311 KB |
| reminders | 941 KB | 78 KB |
| patients · staff · day closes | 544 KB | 546 KB |
| **total JSON** | **18.92 MB** | **2.89 MB** |
| the same, gzipped | 1.5 MB | 0.26 MB |
| the seven dated reads, wall clock (best of 3) | 861 ms · 19,750 rows | 150 ms · 3,501 rows |

The invoices that survive the window are the ones still owed — `draft`, `unpaid`, `partial` — plus
`booked`/`checked-in`/`in-consult` appointments. A window may not drop money owed or a patient who never left the
queue; `src/lib/history-window.mjs` holds both lists as data so a policy change has to change the code.

**What a second request costs.** A screen that needs rows older than the window pays for them the first time, and
the store keeps them for the rest of the session:

| reader | cost in the harness | when |
|---|---|---|
| one patient's whole record | 18 KB, ~1 ms | opening patient history |
| six months for a report | ~3 MB raw / ~150 KB gzipped, 52 ms | only the months the device does not already hold |

Raw bytes are the wrong measure for the last row: it crosses the wire compressed, on a screen an owner opens
deliberately, and it is not on the sign-in path. If field data shows it, a column projection is the follow-up — the
report functions take their rows as arguments, so they do not care how narrow the rows are.

**What this did not move.** Initial JavaScript is **249.2 KB gzip** (`node scripts/perf-budget.mjs`), 1.4 KB more
than 1.90.0 and still inside the 280 KB ceiling. This phase bounded *data*, not code; the entry chunk that carries
`store.jsx` and `offline.js` is Phase 6's business, and saying so is cheaper than implying a win that is not there.

**The mirror.** The encrypted offline copy is pruned to the same window on every write
(`pruneForCache`), so browsing thirteen months of reports cannot leave thirteen months on disk. Patients, staff,
branches, invitations and the clinic row are kept whole: a returning patient has to be findable with no network.

## The numbers, 1.89.0 (superseded, kept for the record)

Built tree, gzipped, as `index.html` loads it (`node scripts/perf-budget.mjs`):

| | bytes | target | ceiling |
|---|---|---|---|
| initial JavaScript, 9 files | **464.4 KB** | 200 KB | 480 KB |
| initial CSS | **38.2 KB** | 50 KB | 45 KB |
| fonts in the build, 2 files | **57.2 KB** (Inter 35.0, Manrope 22.2) | 100 KB total | — |
| fonts on the workspace route | **35 KB** — Inter only; Manrope is not rendered there | 100 KB total | — |

Live site, Lighthouse 12 mobile, three runs on a quiet machine (`perf.yml` locally): performance **77 / 55 /
61**, CLS **0.000** in all three, **594 KiB** on the wire. The spread is the machine, which is why the
assertions are `warn` and the numbers live in the run log.

Workspace route, `perf/measure.py`, 390×844, 4× CPU, 1.6 Mbps / 150 ms, `dist/` on `:8099`: **CLS 0**, FCP
5.2 s, TBT 429 ms. The absolute times are inflated by the local server sending no gzip (1.59 MB of JavaScript
in clear); the CLS number is not, because layout does not care how the bytes arrived.

## How to reproduce each measurement

The probes are in [`perf/`](../perf) at the repository root and are deliberately not part of the test suite —
they need a browser, a network and a built tree.

| script | what it does |
|---|---|
| `perf/measure.py` | three scenarios (landing desktop/fast, landing mobile/4G, dashboard mobile/4G) with LCP, CLS, TBT, per-request bytes. Needs Playwright and a `vite preview` on `:8099` |
| `perf/cls-probe2.py` | one shift, in full: every source element, its rect, its text, and the CLS it contributed |
| `perf/cls-probe3.py` | the timeline that settles *when* a shift happens: DOM-mutation marks and resource timings on one clock |
| `scripts/qa/public-boot.mjs` | what a browser actually fetches on `/`, on `/#/app/dashboard` and with a session on the device — the 1.91.1 claim, in a request log rather than a bundle listing. Needs `playwright` (optional; it says so and exits 0 without it) |
| `scripts/qa/signin-window.mjs` | the sign-in read before and after the 1.91.0 window, against a seeded three-year clinic in PGlite: bytes per table, gzip, rows and wall clock, plus what one patient's record and six months of a report cost on demand. `PER_DAY`/`PATIENTS` change the clinic size |
| `perf/db-plan.mjs` | the sign-in fan-out against PGlite with a three-year clinic, with and without the RLS policy — the A/B/C in the audit's §3 |
| `perf/parse-cost.py` | JSON parse cost and bytes-per-row for the sign-in payload |
| `perf/doctor-invoices.mjs` | the invoice read as each role pays for it, on the shipping schema — the evidence for the 1.89.0 store gate |
| the chunk-failure probe (1.90.0) | delete one page chunk from `dist/`, load its route in Playwright, screenshot what appears: `screenshots/chunk-failure.png`. Rebuild afterwards — `dist/` is not source-controlled |
| `perf/font-probe.py` | which font files a route actually fetches, whether a glyph is really in the brand face (widths, not bytes), and the screenshots `perf/app-mobile.png`, `perf/font-rupee.png`, `perf/font-billing.png` |

Run a probe before and after a change, on the same command and the same conditions. A change that cannot
beat run-to-run variance is **neutral, and neutral is a revert**.

## The attempts ledger

Every idea gets a row, including the ones that lost. Measured on the audit's clinic (8,000 rows) unless noted.

| idea | baseline → result | verdict | why |
|---|---|---|---|
| Skip the invoice read for roles the policy excludes | doctor 93.1 ms → 0 rows on 6,000 invoices (floor 12.7 ms); front desk 514.3 ms | **shipped** (1.89.0) | the rows could never be returned; the cost was the policy, evaluated per row. `perf/doctor-invoices.mjs` |
| `React.memo` / list virtualization for the tab bar | 12 taps, content in 25–67 ms, 10 of 12 with no long task | **rejected** | there is no long task to remove; the cost is the data, not the render |
| Reserve the KPI cards' height to "fix" CLS | CLS 0.3133 → would have hidden a gap | **rejected** (1.89.0) | the shift is a post-render font swap at t=10.1 s, not late data — see below |
| Preload the two latin font subsets | CLS 0.3133 → **0** (three runs); fonts arrive 1.9–2.4 s instead of after first paint | **shipped** (1.89.0) | same bytes, earlier; the fallback is never measured |
| Drop `inter-latin-ext` and let ₹ fall back | 133 KB → 48 KB on the route | **rejected** (1.89.1) | the numbers improve and every invoice prints a different rupee sign; the one glyph that cannot be wrong |
| One custom subset per family, ₹ inside it | 133 KB → **35 KB** fetched, 293 KB → **57.2 KB** shipped | **shipped** (1.89.1) | a third of the route budget, the brand face intact; `perf/font-probe.py` shows 106 px vs 123 px, i.e. a real glyph |
| Preload the display face too | workspace route 35 KB → 57 KB; landing CLS 0.0003 without it | **rejected** (1.89.1) | 22 KB on a route that never paints Manrope, to remove a shift 300× inside the threshold |
| Set-based `in (select …)` RLS predicate | 552.8 ms written policy → 19.5 ms set predicate (**28×**) | scheduled, Phase 7 (1.92.0) | 99% of the query time is the policy evaluating per row |
| `manualChunks` `(react|react-dom|react-router|scheduler)` without the trailing `[\\/]` | react chunk 155 KB → **98.4 KB** gz | **shipped** (1.90.0) | the pattern also matched `react-aria*` and `react-stately*`, so the whole UI kit rode along with the framework — the fix is one separator |
| 37 `lazy()` routes, `Landing` the only eager page | 464.4 KB → **278.6 KB** gz | **shipped** (1.90.0) | a visitor read the pricing with the dashboard, billing and the consultation editor already in memory |
| `Suspense` around `<Outlet/>` rather than around the route element | 278.6 → **253.9 KB** gz, and the shell stops blinking | **shipped** (1.90.0) | a full-viewport spinner inside the workspace throws away the sidebar the user was looking at |
| Move `clinicSlug` and the booking constants to `booking-slug.mjs` | 253.9 → **248 KB**; the 37 KB booking module leaves the boot path | **shipped** (1.90.0) | the store imported three constants and dragged the whole page module with them |
| Treat `src/lib/version.js` as a 120 KB win (sourcemap) | 120 KB of source, **0 KB** in the bundle | **rejected** (1.90.0) | the `CHANGELOG` array is tree-shaken and mostly comments; a sourcemap measures the source, not the shipment |
| `export { clinicSlug } from './booking-slug.mjs'` | `ReferenceError: clinicSlug is not defined` at runtime | **abandoned** (1.90.0) | a re-export is not a local binding, and `public-booking.mjs` calls it |
| Push further inside Phase 3 to reach 200 KB | 248 KB, of which 244 KB is react + entry + supabase + the billing guard | **deferred** (1.90.0) | what is left is Phase 5's data layer and Phase 6's Supabase deferral; doing both here is two changes under one number |
| Window the store's history (90 days + future) | 17.9 MB raw sign-in → target ≤3 MB | scheduled, Phase 5 (1.91.0) | 62% of the payload is consultations older than any screen shows |
| Cache headers, `immutable` assets, `no-cache` on `sw.js` | every file cacheable for 10 min on GitHub Pages | scheduled, Phase 4 (1.90.1), blocked on the hosting decision | a static host ignores `_headers`; this is a DNS/host change, not code |

### Caching, once a host reads `_headers` (1.90.1)

The 1.89.x budgets count bytes **fetched**, and the audit's caching finding was about bytes **refetched**. On GitHub
Pages every file answered `max-age=600`, so a desk that reloaded inside ten minutes paid for the whole bundle again.
Measured through workerd on the built tree (`perf/worker-probe.py`, `node scripts/qa/host-headers.mjs`):

| | value |
|---|---|
| `/assets/*.js` | `public, max-age=31536000, immutable` |
| `/sw.js` | `no-cache, must-revalidate` |
| second visit, transferSize over the wire | **6.4 KB**, 13 of 13 resources from cache |
| Lighthouse `uses-long-cache-ttl` | **1.0**, 0 resources flagged |
| the one warning | a 404 under `/assets/*` inherits the immutable rule (`_headers` matches on path, not status) |

That last row is why the probe also checks that every file `index.html` names actually answers 200: the realistic way to
see a cached 404 is a partial deploy, and this is cheaper than discovering it on a clinic's phone.

### The CLS correction, in one place

The audit attributed the workspace's CLS to data arriving at t≈10 s. Three probes say otherwise, and the
numbers are worth keeping because the wrong conclusion is the intuitive one:

```
index chunk ends            9,208 ms
every dashboard node        9,892 ms   ← one render, all of them
layout shift               10,146 ms   ← 254 ms later
inter-latin woff2   9,643 → 10,032 ms
inter-latin-ext    9,972 → 10,539 ms
fonts loaded              10,624 ms
```

The page is laid out with the fallback and re-measured with Inter. The fix is to make the font arrive before
the first paint, not to reserve space for data that was already there.

## The entry chunk, 1.93.0

The data layer left the boot path. `store.jsx` — 62 KB of source, the indexes over patients, appointments, invoices
and the day book, with the offline mirror and the confirmed-write gateway behind it — was imported statically by
`App.jsx`, so a stranger reading the marketing page downloaded and evaluated all of it. It is now reached only through
a dynamic `import()` (`src/lib/store-shell.jsx`), rendered for a route that has a clinic behind it; `/`, `/pricing` and
`/privacy` never ask for it, and neither do the public booking screens, which left the shell in 1.90.0 for the same
reason.

Baseline and result, the same harness on the same machine — Lighthouse 12 mobile, three runs, `npx @lhci/cli lhci
autorun` against a locally served `dist/`:

| | 1.92.1 (before) | 1.93.0 (after) | checklist |
|---|---|---|---|
| initial JavaScript | 198.4 KB gz / 14 files | **141.5 KB gz / 12 files** | ≤ 200 KB ✓ |
| entry chunk | 77.0 KB gz | **23.9 KB gz** | — |
| `store-*.js` chunk | — (in the entry) | 44.8 KB gz, staff routes only | — |
| Lighthouse performance | 86 / 87 / 89 | **94 / 95 / 95** | ≥ 90 ✓ |
| total blocking time | 259 / 302 / 356 ms | **48 / 73 / 97 ms** | ≤ 200 ms ✓ |
| largest contentful paint | 3.06 / 3.10 / 3.13 s | **2.68 / 2.84 / 2.95 s** | ≤ 2.5 s ✗ |
| first contentful paint | 905–928 ms | 906–932 ms | — |
| bytes on the wire | 310–314 KB | 254–257 KB | ≤ 380 KB ✓ |
| cumulative layout shift | 0 | 0 | ≤ 0.1 ✓ (blocking) |

**The row that did not move far enough, on purpose.** LCP is 2.68–2.95 s against 2.5 s. Nothing about the store is left
to take out; what remains is `react-dom`'s own evaluation (99.6 KB gz) and the marketing page's first render, both under
4× CPU throttling. The two levers that would move it, named so the next release does not have to rediscover them:

1. **The boot-time providers.** `AuthProvider`, `PWAWidgets`, `FaultWatcher` and the offline banner all mount for a
   page that has no session. Deferring them on a store-free route to `requestIdleCallback` would take work off the
   critical path — and would cost something real: the fault ring would be blind for the first second, and a signed-in
   owner would see the marketing page before the app knows who they are.
2. **A static hero in `index.html`.** The LCP element is the hero `<h1>` (`div.marketing > header.mk-hero > h1.mk-h1`),
   which only exists once React renders. Painting it as markup in the boot skeleton would make LCP ≈ FCP (~0.9 s), at
   the price of the same words living in two places — which is testable, and would have to be tested, because that is
   exactly the kind of duplicate that drifts.

Neither is in 1.93.0. The ceiling moved from 200 KB to **160 KB** in this commit, because the target was reached.

## First paint, 1.94.0

1.93.0 named lever 2 above and did not pull it. 1.94.0 pulls it — not as markup in `index.html`, which would put the
hero's words in two places and add static HTML this repository does not write (`innerHTML` is banned by the
contributing checks), but as a **1.0 KB module with no imports** that builds the same three nodes with
`createElement`/`textContent` and paints them into `#root` before the framework's graph is parsed.

| | 1.93.0 shape | 1.94.0 | checklist |
|---|---|---|---|
| first contentful paint | 2300 ms | **2365 ms** | — |
| **largest contentful paint** | **3142 ms** | **2365 ms** | ≤ 2500 ms ✓ |
| LCP element | `h1.mk-h1` | `h1.mk-h1` | — |
| total blocking time | 273 ms | 273 ms | ≤ 200 ms ~ |
| cumulative layout shift | 0.000 | **0.000** | ≤ 0.1 ✓ |
| initial JavaScript | 141.5 KB gz / 12 files | **142.7 KB gz / 14 files** | ≤ 200 KB ✓ |
| shell chunk | — | **1033 B raw / 611 B gz**, no imports | — |

Both columns are **Lighthouse 12, mobile, `throttlingMethod: devtools`** — a real 1.6 Mbps / 150 ms / 4× CPU throttle,
one run each against a local static server, the same build with only the shell's `<script>` tag removed for the left
column:

```sh
npm run build
CHROME_PATH=/path/to/chrome npx @lhci/cli lhci autorun --collect.settings.throttlingMethod=devtools
# and again with the tag stripped from a copy of dist/, which is what the script below does for you
npm run qa:hero
```

**Why devtools and not the default.** Lighthouse's default metrics are simulated: Lantern infers LCP from the trace's
first paint plus the network and CPU cost of the resources in the graph. A paint that happens inside the boot script's
own budget is not in that model, and the three-run default harness says so in numbers — 1.94.0, `lhci autorun`, three
runs:

| | 1.93.0 | 1.94.0 |
|---|---|---|
| Lighthouse performance | 94 / 95 / 95 | **95 / 94 / 94** |
| first contentful paint | 906–932 ms | 918 / 910 / 934 ms |
| **largest contentful paint** | 2.68 / 2.84 / 2.95 s | **2.93 / 2.95 / 2.96 s** |
| total blocking time | 48 / 73 / 97 ms | 65 / 90 / 113 ms |
| cumulative layout shift | 0 | 0 / 0.001 / 0 |
| bytes on the wire | 254–257 KB | 258 KB |

The simulated LCP is **unchanged, and slightly worse**, for a change that removed 777 ms of it under a real throttle.
That row stays `warn` in `lighthouserc.json` for this reason: a metric that cannot see a change cannot verify one, and
flipping it to blocking on a number that reports the opposite of what happened would train the next person to ignore it.
The throttled A/B above and the browser measurement below are the evidence.

**Measured in a browser, three loads of the built page** (`npm run qa:hero`, 390 × 844, nothing throttled):

| load | FCP | LCP | LCP element |
|---|---|---|---|
| app's chunk blocked — the shell alone | 136 ms | **136 ms** | `h1.mk-h1` |
| as it ships | 148 ms | **216 ms** | `h1.mk-h1` |
| shell's tag removed from a copy of the build | 216 ms | 216 ms | `h1.mk-h1` |

The first row is the mechanism: with no React on the page at all, the headline is on screen at 136 ms, so the shell
does not depend on the framework it precedes. The third is the control: the same page without the shell still ends on
the same headline, which is how "replaced, not stacked" is checked rather than assumed. Unthrottled, `react-dom` costs
this machine about 70 ms — too little for the difference to mean anything, which is why the file reports it and
asserts the paint order instead of a number that cannot fail.

**What the shell must not touch.** `isMarketingRoute()` admits `''`, `/`, `/pricing` — nothing else. Fourteen hashes are
asserted excluded (`/app*`, `/login`, `/signup`, `/privacy`, `/book/*`, `/booking/*`, `/board/demo`, `/setup`,
`/onboarding`, `/pricingx`), because a shell painted over the app's own boot screen is a second loader flickering over
the first. The copy in `src/hero-boot.js` is compared against what `Landing.jsx` renders, so the two cannot drift
silently. `CLS 0.000` in both variants and in the simulated run is the check that the swap is invisible: the shell uses
the same `nav` spacer (61 px on mobile), the same `div.marketing > header.mk-hero > div.stack` and the same class
names as the real hero, so React replaces identical geometry.

**The ceiling stays at 160 KB.** Initial JavaScript went *up*, 141.5 → 142.7 KB (Vite emits the shell as its own chunk
and shares a copy with the entry), so there is nothing for the ratchet to follow down. Headroom is 17.3 KB.

## Field data, 1.92.1

There is now some, and it is the smallest honest version of it: **the app measures its own speed on the device and
transmits nothing.** Every number above still comes from a synthetic run on one machine — what 1.92.1 adds is a way for
the next regression to be seen by a clinic instead of by the next audit, without opening a second front in the privacy
paperwork.

`src/lib/vitals.mjs` records one row per page load — LCP, INP and CLS, the day, the app version, `phone` or `desktop`,
and the **route pattern** (`/app/patients/:id`, never a path with a patient in it) — into a buffer of the last 120 page
loads and 14 days. `web-vitals` supplies the metrics and is imported inside an idle callback, so its ~3 KB chunk is not
on the boot path: a measurement may never be the reason a screen is slow. The record's key set is closed by the module
and asserted by `tests/privacy.test.mjs`; the module contains no `fetch`, no beacon and no RPC, and a test scans its
source to keep it that way. `docs/DPDP.md` §10 says the same thing to a reader who is not an engineer.

**Where to read it.** Settings → About & version, last card: *Speed on this device* — `p75 of N page loads`, with
*Copy measurements* beside it and *Clear* under it. A support call asks "what does it say", and the answer is on the
screen; the copied JSON goes in the message, and the person reading it has the routes and the numbers and nothing else.

**Measured in a browser, not inferred.** `npm run qa:vitals` (`scripts/qa/vitals-boot.mjs`, Playwright, optional like
PGlite) serves `dist/`, opens the demo workspace on a 390 × 844 touch viewport, opens a route that carries a patient id,
clicks, hides the tab, and then reads the buffer. 1.92.1, on this machine:

| Check | Result |
| --- | --- |
| one row per page load, appended by the next | 1 → 2 rows, both `/app/dashboard` |
| route for `/app/patients/8f14e45f-…` | `/app/patients/:id` |
| the three metrics, after a click and a hidden tab | LCP **564 ms**, INP **16 ms**, CLS **0** |
| key set | `app, cls, day, device, inp, lcp, route, v` — exactly the allowlist |
| uuid / phone / email / timestamp anywhere in the buffer | none |
| requests that left the app | none — every request was for a file the local server served |
| POST / PUT / PATCH | none |

**The threshold, written down rather than automated** (the plan asks for exactly this, and an automated alert would
need a sink nobody has agreed to):

> If the p75 on the workspace routes is **LCP above 2.5 s** or **INP above 200 ms** for a week of a clinic's ordinary
> use, stop. Go back to Phase 1's harness — `scripts/qa/public-boot.mjs`, `scripts/qa/signin-window.mjs`,
> `node scripts/perf-budget.mjs` — and reproduce it there before proposing anything. A field p75 says *that* it is slow
> on that device; it never says why, and it is measured on one phone, which is a sample of one.

The two ceilings are Google's "good" boundaries and are also the tone switch on the About line: above either, the card
turns amber rather than green. CLS is measured and shown for the same reason the audit measured it — it was the one
metric that moved by a third of a viewport — but it is not in the threshold: a layout shift that a clinic reports is a
layout shift a screenshot can prove.

**What this is not.** It is not a substitute for the harness (one device, one route, no server timings, no database), it
is not a comparison between clinics (nothing is aggregated anywhere, so there is nothing to compare), and it is not a
commitment to keep the numbers: `Clear` forgets them, and a browser that refuses storage simply measures nothing.
