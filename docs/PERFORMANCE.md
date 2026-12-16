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
| `.github/workflows/perf.yml` | on every push to `main` | Lighthouse 12, mobile, three runs, against `dist/` served locally | the workspace route (a session is needed), and the real network |

Both are intentionally **warn-only for the target and blocking for the ceiling**:

- **ceiling** — today's weight plus headroom. Exceeding it fails. This is the ratchet that stops the bundle
  drifting upwards one release at a time, which is how it got to ≈471 KB of JavaScript without anybody
  noticing.
- **target** — what the checklist asks for (200 KB JS, 50 KB CSS, 100 KB per font, Lighthouse ≥ 90, LCP ≤
  2.5 s, TBT ≤ 200 ms). Reported, not enforced, until the phase that fixes it lands; a gate that is red on
  the day it is written gets muted.

When a phase reaches its target, the target becomes the ceiling in the same commit, and the CHANGELOG says so.

```sh
npm run build
node scripts/perf-budget.mjs          # the budget, with numbers
node scripts/perf-budget.mjs --json   # the same, for a script
npx --package=@lhci/cli lhci autorun  # Lighthouse, three runs, writes .lighthouseci/
```

## The numbers, 1.89.0

Built tree, gzipped, as `index.html` loads it (`node scripts/perf-budget.mjs`):

| | bytes | target | ceiling |
|---|---|---|---|
| initial JavaScript, 9 files | **464.4 KB** | 200 KB | 480 KB |
| initial CSS | **38.8 KB** | 50 KB | 45 KB |
| largest font file (`inter-latin-ext`) | **83.1 KB** | 100 KB | — |
| fonts on the workspace route | **154 KB** | 100 KB total | — |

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
| `perf/db-plan.mjs` | the sign-in fan-out against PGlite with a three-year clinic, with and without the RLS policy — the A/B/C in the audit's §3 |
| `perf/parse-cost.py` | JSON parse cost and bytes-per-row for the sign-in payload |
| `perf/doctor-invoices.mjs` | the invoice read as each role pays for it, on the shipping schema — the evidence for the 1.89.0 store gate |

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
| Set-based `in (select …)` RLS predicate | 552.8 ms written policy → 19.5 ms set predicate (**28×**) | scheduled, Phase 7 (1.92.0) | 99% of the query time is the policy evaluating per row |
| Route-level code splitting | entry bundle ≈471 KB gz → target ≤200 KB | scheduled, Phase 3 (1.90.0) | the route render is gated by the bundle: nodes first appear 9,892 ms in, after the entry chunk ends at 9,208 ms |
| Window the store's history (90 days + future) | 17.9 MB raw sign-in → target ≤3 MB | scheduled, Phase 5 (1.91.0) | 62% of the payload is consultations older than any screen shows |
| Cache headers, `immutable` assets, `no-cache` on `sw.js` | every file cacheable for 10 min on GitHub Pages | scheduled, Phase 4 (1.90.1), blocked on the hosting decision | a static host ignores `_headers`; this is a DNS/host change, not code |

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

## Field data

There is none, and that is the last phase (1.92.1). Every number above comes from a synthetic run on one
machine; `docs/DPDP.md` governs what a clinic's device may send anywhere, and the current answer is **nothing**
— so the plan is a local-only buffer with an explicit opt-in, not a third-party RUM script.
