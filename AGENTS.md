# AGENTS.md

Instructions and context for AI coding agents working on **myClinic** — an offline-first OPD management web application built for Indian clinics (React 19, Vite 8, Supabase/PostgreSQL).

This file is the agent-facing companion to [`CONTRIBUTING.md`](CONTRIBUTING.md). `CONTRIBUTING.md` is the human standard and `scripts/check-contributing.mjs` is its machine copy; where they disagree, those two win.

Two documents sit beside this one and answer the questions this file does not: **what the product is and what a change
may not do** ([`PRODUCT.md`](PRODUCT.md)), and **the visual system the app already has**
([`DESIGN.md`](DESIGN.md) — a map of the tokens in `src/styles.css`, with [`docs/UI-STANDARDS.md`](docs/UI-STANDARDS.md)
as the contract behind it). Read them before writing UI. `tests/design-docs.test.mjs` checks them against the code:
every token and colour either document names must still exist in the stylesheet, every file it points at must exist,
and the counts it asserts are counted again.

A **design pass** — critique, audit, adapt, harden — is a further act with its own rules and its own record:
[`docs/DESIGN-REVIEW.md`](docs/DESIGN-REVIEW.md). One surface at a time, no `bolder`/`overdrive`/`delight`, no design
hook and no live mode near `dist/` or the deployed site's CSP, every finding dispositioned in writing, and never a
change to what a screen *says* — on the waiting-room board that is a machine-checked veto
(`tests/queue-room.test.mjs` renders the board and fails on a word nobody agreed to). The second record,
[`docs/INTERACTION-AUDIT.md`](docs/INTERACTION-AUDIT.md), covers the platform layer: `tests/phone-layer.test.mjs`
fails on an ungated `:hover`, a 14px field on a touch screen, a `100vh`, an `env()` without a fallback, and a UI
animation over 300ms — read it before touching `src/styles.css` or `index.html`.

## Non-Negotiable Invariants

Two rules outrank all style or feature preferences:

1. **Never break tenant isolation.** Every tenant row must carry `clinic_id`, and Postgres Row-Level Security (RLS) policies must read that clinic from database state — through the staff and owner helper functions keyed on `auth.uid()` — never from a client claim. Never expose or reference a Supabase `service_role` or `sb_secret_` key in client code or in a `VITE_` variable; `src/lib/supabase.js` and `src/lib/health.mjs` refuse to start with one.
2. **Never lose a clinician's concurrent edit.** The offline outbox and sync engine (`src/lib/offline.js`) must never silently merge or overwrite conflicting clinical changes. A conflict that needs a human (the `manual` policy: status, `paid_paise`, `total_paise`) is queued and surfaced with both versions.

Additional domain invariants:

- **Money is integer paise, everywhere.** Domain logic (`src/lib/money.mjs`), invoices, day close and SQL (`bigint …_paise` columns) all work in paise. Never use floating-point rupees in domain logic, invoices, day close or schemas.
- **The server is the authority.** RBAC capabilities, seat limits and the read-only subscription gate are enforced by Postgres RLS policies and triggers (`staff_guard()`). The client (`src/lib/permissions.js` and `<RequireCapability>`) mirrors these rules so the UI never offers an action the server would reject. Client-side-only authorisation is never acceptable.
- **Server-minted identifiers.** Primary keys are `uuid`; the human-readable codes — `PT-00001`, `INV/<fy>/0001`, `RX/<fy>/0001`, `BK-…` — are minted server-side.
- **One plan vocabulary.** Plan ids, seat caps and prices live only in `src/lib/plans.mjs`, generated from `contract/tier-contract.json`. Do not type a second tier, seat or plan literal anywhere else; `tests/myclinic-compat.test.mjs` scans the tracked tree for them.
- **Secrets never reach a tracked file** — not in code, not in a comment, not in a test fixture. Fixtures are assembled from fragments at run time.

## Dev Environment & Setup

- **Runtime:** Node 26 LTS, pinned in `.nvmrc` and `.node-version` (26.13.0). The declared floor is Node ≥ 22.22.0 and npm ≥ 10.9.0, and `packageManager` pins npm 12.2.1. CI runs the suite on Node 22 and Node 26.
- **Install dependencies:** `npm ci`. On Windows, if a running node process holds the rolldown native addon, use `npm install`, which updates in place (see `CONTRIBUTING.md`).
- **Run locally (Demo Mode):** `npm run dev` — Vite binds `0.0.0.0:5173` and serves six months of fictional data from `src/lib/demo-data.js`. No Supabase keys or account are required.
- **Run locally (Live Mode):** copy `.env.example` to `.env.local`, set `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` (publishable/anon key only), and apply the whole of `supabase/schema.sql` to a **scratch** Supabase project.
- **The licence:** there is no `VITE_` licence variable. A clinic reads its plan from its own `clinic_subscriptions` row; the platform's verdict reaches that row through the `license-sync` function, whose secrets (`CENTRAL_LICENSE_URL`, `CENTRAL_HMAC_SECRET`) live in Supabase Secrets and never in a bundle.

## Codebase Map

- `src/App.jsx` — routes (React Router 8; `HashRouter` is mounted in `src/main.jsx`), heavy screens behind `lazy()`/`Suspense`, and `<RequireCapability>` guards.
- `src/lib/logic.mjs` — a barrel that re-exports the focused pure modules: `money`, `dates`, `ids`, `appointments`, `invoicing`, `patients`, `queue`, `reporting`, `validation`, `constants` and `csv`. Edit the focused module and keep the re-export.
- `src/lib/daybook.mjs` — day close, cash reconciliation, missed charges and reminder drafts; the clock is passed in as `now`.
- `src/lib/license.mjs` — the subscription lifecycle: `trial` (14 days) → `active` → `grace` (7 days) → `read_only` → `expired`, plus plans and billing periods. Pure.
- `src/lib/licensing-adapter.js` — which licence the app acts on (Central's answer outranks the clinic's own row; a demo workspace is exempt) and the write gate.
- `src/lib/central-codes.mjs` — the licence protocol's refusal vocabulary and one sentence each. Documentation with a type: no `src/` file may make a decision from it.
- `src/lib/permissions.js` — single source of truth for the role capability matrix (`owner`, `doctor`, `frontdesk`).
- `src/lib/store.jsx` — the central application data store, bridging live Supabase and demo mode.
- `src/lib/offline.js`, `offline-queue.js`, `offline-cache.js` — local cache, mutation outbox, idempotent replay and the documented conflict policy.
- `src/pages/` and `src/components/` — one file per screen, plus reusable UI and print shells. `src/components/ui.jsx` is the shared primitive kit; styling is hand-written CSS in `src/styles.css`.
- `supabase/schema.sql` — the complete, idempotent, additive PostgreSQL schema: tables, RLS policies, triggers, functions and migrations 1 → 21.
- `supabase/schema-tests.sql` — rolled-back SQL suites (A–Q) that prove RLS, licensing, booking, branches and migrations. **Dev only — never on production.**
- `supabase/functions/sync-clinic-license/index.ts` — the legacy licence Edge Function (Deno). Nothing in the app calls it since 1.24.0, but CI still type-checks it with `deno check`.
- `tests/` — Node native test runner suites (`tests/<area>.test.mjs`): 743 tests across 46 files at v1.43.0.
- `scripts/` — `run-tests.mjs`, `check-pages.mjs`, `check-contributing.mjs`, `security-check.mjs`, `design-check.mjs` (the pinned design detector, `npm run design:check`), `deploy-licence-function.mjs`, plus import and RxNorm helpers. `scripts/lib/platform.mjs` is how the scripts reach `npm`, `npx` and `deno` on Windows.
- `contract/tier-contract.json` — the vendored Central tier contract; `tests/tier-contract.test.mjs` pins its sha256.
- `docs/` — architecture, security, sync conflicts, schema-apply safety, subscription, setup and format guides, plus the two records of the design passes: `DESIGN-REVIEW.md` (screens) and `INTERACTION-AUDIT.md` (the phone layer, worst-case data, motion) — each says what it fixed, what it refused and why, and what hardware still has to confirm.
- `.claude/skills/security-audit/` — the vendored Cloudflare `security-audit` skill. Do not edit these files.

## Coding & Architecture Conventions

- **Keep domain logic pure.** Put financial, scheduling, RBAC and licensing calculations in `src/lib/*.mjs` or `.js` — no network, no DOM — so they run directly under `node --test`. Pass side effects in (`replayOutbox({ db })`, `now` arguments).
- **Database changes (`supabase/schema.sql`):**
  - Every migration block must be **idempotent and additive** (`create … if not exists`, `create or replace`, `drop policy if exists`), so running the entire file repeatedly on existing databases succeeds safely.
  - Keep `app_schema_version()` in sync with `SCHEMA_VERSION` in `src/lib/version.js`, and update `CHANGELOG.md` with the required schema version.
  - Store all timestamps as `timestamptz` and monetary values as `bigint` paise.
  - Every `security definer` function must re-authorise **each id it accepts**, not just the clinic; `issue_token()` is the reference implementation.
  - Add an assertion to `supabase/schema-tests.sql` for every new policy, trigger or RPC.
- **RBAC synchronization:** any change to roles or capabilities in `src/lib/permissions.js` must match the `<RequireCapability>` routes in `src/App.jsx` and the SQL policies in `supabase/schema.sql`. `tests/rbac.test.mjs` pins the published table, the routes and the policies, and will fail if they drift.
- **No second source for plans or seats:** Central tier → plan and tier seat limits come from `contract/tier-contract.json` through `src/lib/plans.mjs`; `tests/schema-parity.test.mjs` holds the client copy and the database together.
- **Style:** there is no ESLint or Prettier in this repository. Match the surrounding file — two-space indent, single quotes, trailing commas in multi-line literals, semicolons.
- **Naming:** `camelCase` for variables and functions, `PascalCase.jsx` for components and pages (the file is named after the component), `UPPER_CASE` for constants and registries, lower-case file names in `src/lib/`, snake_case plural tables in the database.
- **Browser-bundle guardrails** (enforced by `npm run check:contributing`): no `dangerouslySetInnerHTML`, `.innerHTML` or `insertAdjacentHTML`; no `execSync`, `readFileSync` or `writeFileSync`; no `console.log` left in the app; every `addEventListener` and `setInterval` has its cleanup (`src/lib/pwa.jsx` is the reference); the heavy screens stay behind `lazy()`/`Suspense`.
- **Database access:** one round trip beats N. If a screen needs data the store does not hold, add a batched fetch or an RPC — never a query inside a `map`.
- **Dependencies are safe-listed.** A new runtime dependency needs a reason, an entry in `ALLOWED_DEPENDENCIES` in `scripts/check-contributing.mjs`, a licence row in `THIRD_PARTY_NOTICES.md` and no known advisories. There are eight today.
- **Keep sensitive payloads local.** QR generation (`qrcode-generator`) and print/export logic run on the client; nothing is sent to a third-party service. The browser talks to **one** origin: this clinic's own Supabase project. A licence check is `request_license_refresh()` — a row the scheduled Edge Function reads — so no owner address, origin or device id leaves the device.
- **Scoped obfuscation is deliberate, and shrinking.** The build plugin in `vite.config.js` obfuscates exactly `src/lib/license.mjs` now (it also covered `central-sync.mjs`, which was the wrong idea — that file held a pepper that should never have shipped; it is deleted, not hidden). Do not widen it without a reason.

## UI standards

The token contract lives in `docs/UI-STANDARDS.md`; read it before touching
`src/styles.css` or a component's classes. The short version:

- A repeated size is decided once, in `:root` (`--space-*`, `--fs-*`, `--control-h*`,
  `--radius*`). A page that needs a different size adds a step, not a literal.
- A card is one of four surfaces — default, `.subtle`, `.tinted`, `.feature` — at one of
  two densities, `.pad` or `.pad-sm`. No page writes its own background or padding.
- Never reuse a vendored utility name as an app class: `.btn-block`, never `.btn.block`.
  The `utility-names` check fails on `className="block"` and friends.
- `npm run check:contributing` runs the static half; `scripts/qa/ui-consistency.mjs`
  measures the rendered half (same class must measure the same on every screen).

## Testing & Verification Gates

Run these before finishing any task or opening a PR:

1. **Unit tests:**

   ```bash
   npm test
   ```

   Runs 1,338 unit tests across 129 files via `node --test` (at v1.76.0). Add or update unit tests for every behavioral change or bug fix. To focus, pass a pattern through: `npm test -- --test-name-pattern <name>`.

2. **The release gate:**

   ```bash
   npm run release:gate     # `npm run verify` runs the same list
   ```

   Eleven gates in the order that makes a failure readable — `doctor`, `test`, `test:security`,
   `build`, `check:pages` (GitHub Pages readiness), `check:contributing`, `design:waivers`,
   `notices:check`, `schema-pglite`, `qa:central --strict`, `qa:paste` — stopping at the first
   failure and summarising at the end (about 30 s). The list lives in `scripts/release-gate.mjs`;
   `tests/release-gate.test.mjs` fails if a check in `package.json` looks like a gate and is neither
   in that list nor a named exception. `--list` prints the gates, `--only test,build` runs part of them.

   Run it on the runtime `package.json` asks for: **Node ≥22.22.0, npm ≥10.9.0**. `doctor` is the
   first gate because of 1.76.0: the whole 1.64.2 → 1.75.0 series had been verified on Node 20, the
   runtime `engines` forbids, and `doctor` — the one script written to say so — was never run. Every
   gate passed on Node 22 too; that was luck, not process.

3. **Contributing and security rules:**

   ```bash
   npm run check:contributing   # 35 automated rules (at v1.76.0)
   npm run test:security        # prints the RLS verification procedure
   npm run audit:deps           # dependency audit (needs network)
   npm run audit:security       # strict, online run of the contributing checks
   ```

4. **Markdown lint:**

   ```bash
   npx markdownlint-cli2 "**/*.md"
   ```

   The configuration is `.markdownlint.json`; `CHANGELOG.md` and the vendored skill are excluded.

5. **Database verification — required whenever `supabase/schema.sql` is modified, and only against a scratch project:**

   ```bash
   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/schema.sql
   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/schema-tests.sql
   ```

   A clean run ends with `ALL SQL OK`. Every new SQL table, policy, trigger or RPC must have a corresponding rolled-back test block in `supabase/schema-tests.sql`.

CI adds a build from a repository sub-path (`VITE_BASE=/myClinic/`) followed by `check:pages`, a `deno check` of the Edge Function, and `npm audit --audit-level=high`.

## Line endings

Every text file is committed and checked out with **LF** (`.gitattributes`). That is a correctness
rule, not a style preference: gates compare the bytes of committed files, so a CRLF checkout fails
them. `tests/line-endings.test.mjs` fails with the repair command if a working tree has CRLF, and
`npm run test` runs it like any other.

## Pull Requests & Commits

- Work on a descriptive branch: `feature/…`, `fix/…`, `docs/…`.
- Commit messages are in the imperative mood with the conventional prefix the history already uses: `feat(rx): …`, `fix(print): …`, `docs: …`, `chore: …`.
- Open the PR against `main`. Say what changed, which issue it closes, and **how to test it** — the commands you ran, and anything an operator has to do (a schema paste, a new environment variable).
- Every automated check must be green and a maintainer has to approve. Review focuses on the two rules at the top of this file.
- Report a vulnerability through the repository's Security tab (private advisory), never as a public issue. See [`SECURITY.md`](SECURITY.md).

## Versioning & Documentation

- Track **App Version** (`APP_VERSION` in `src/lib/version.js`, mirrored in `package.json`) separately from **Schema Version** (`SCHEMA_VERSION`, currently 28). The build id and timestamp are injected by Vite.
- A change in behaviour updates, in the same commit: the code comment that explains *why*, the `CHANGELOG.md` entry, `APP_VERSION` (and `SCHEMA_VERSION` if the database changed), and the relevant file in `docs/`. A schema change also updates the executed harness `scripts/qa/schema-pglite.mjs` (CI runs it; `supabase/schema-tests.sql` needs a real project and is the manual pass). A change to a function's signature means grepping `schema-tests.sql` for that name — a stale call there is invisible to CI.
- The checker verifies that `package.json`, `APP_VERSION` and the newest `CHANGELOG.md` entry agree, and that the schema header, the migration list and the setup guide all reach `SCHEMA_VERSION`.
- A vendored Cloudflare `security-audit` skill lives at `.claude/skills/security-audit/`. Ask for it in plain language when performing a security review, or when a change touches RLS, auth, sharing or the sync engine. Two of its rules matter most: the agent that verifies a finding is never the agent that found it, and the audit stays source-first — it never probes the deployed site, the live Supabase project or real patient data.

<!-- boardui:rules:start -->
# BoardUI rules for this repository

BoardUI is **vendor source under `src/components/`**, used for screen UI only. It is
not a design system this repo implements, and it is not Tailwind-first: the app's own
CSS in `src/styles.css` is still authoritative, including the entire print path.

## Where things live

- Vendored components: `src/components/base/` (buttons, input, dropdown),
  `src/components/select/`, `src/components/textarea/`, `src/components/foundations/`.
  These are `boardui add` output — do not rename or restyle them; a future `boardui add`
  diff should stay an add.
- The two control sets: `src/components/uikit/ClassicKit.jsx` (the app's own
  `src/components/ui.jsx`) and `src/components/uikit/BoardUiKit.jsx` (adapters onto the
  vendored components).
- The switch: `src/components/uikit/KitContext.jsx` — `useKit()` in any screen,
  `KitProvider` at the `/app` shell. `?ui=boardui` turns it on; `?ui=classic` off.

## Rules

- A screen that shows a form control reads `Button`, `Field`, `Input`, `Select` and
  `Textarea` from `useKit()`. It does not import them from `ui.jsx` behind the kit's
  back — `tests/uikit.test.mjs` fails if it does.
- The adapters are the only place the two APIs meet: the app's `onChange(e)` and
  `<option>` children, BoardUI's `onChange(value)` and `SelectItem`. Change a screen's
  handler shape and you have changed the wrong thing.
- **Never** put a printable view inside `KitProvider`: `InvoiceView`,
  `PrescriptionView`, the patient-chart printout, the Reports printout, the 80 mm token
  slip and `DocumentChrome` all stay on the app's own CSS. A test enforces the first two.
- Icons: `lucide-react` in app code. `@remixicon/react` is allowed only inside the
  vendored directories and `src/utils/`; the contributing checks fail on anything else.
- Colours ride the app's tokens (`--brand-*` bridged into `--color-accent-*` in
  `src/boardui.css`). Do not introduce BoardUI's own palette names into app code.
- Type scale: while a screen is half migrated, `.ui-pilot` parity rules in
  `src/boardui.css` keep vendor labels on the app's scale. They are unlayered on
  purpose — utilities beat layered rules, and these must beat the utilities.
- Adding a component: `BOARDUI_TELEMETRY_DISABLED=1 npx boardui add <name>` (or
  `npm run boardui:add -- <name>`), then extend `VENDOR_DIRS` in
  `scripts/check-contributing.mjs` if the new directory uses vendor naming.
- Language: app code is `.js`/`.jsx`. `.ts`/`.tsx` belongs only to the vendored
  components, `src/utils/` and `supabase/functions/` — the `language-boundary` check
  fails on anything else. Do not "fix" a type error by renaming a file to `.jsx`.
- Verify a migration increment with
  `MYCLINIC_PLAYWRIGHT=./shim.mjs MYCLINIC_QA_URL=http://localhost:5199 node scripts/qa/ui-pilot-parity.mjs`
  before calling it done. It fails on a crash, an axe violation, a clipped button, a
  disabled/focusable count change, RTL overflow or console noise.
- When an increment touches a control's markup, also run
  `node scripts/qa/ui-pilot-ax.mjs` and read its diff: it compares the accessibility
  tree (role, name, state) between modes. It reports rather than fails, because a real
  role change is a decision to review, not a test to silence.
<!-- boardui:rules:end -->
