# AGENTS.md

Instructions and context for AI coding agents working on **myClinic** — an offline-first OPD management web application built for Indian clinics (React 19, Vite 8, Supabase/PostgreSQL).

This file is the agent-facing companion to [`CONTRIBUTING.md`](CONTRIBUTING.md). `CONTRIBUTING.md` is the human standard and `scripts/check-contributing.mjs` is its machine copy; where they disagree, those two win.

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
- **Optional central subscription sync:** `VITE_CENTRAL_SUPABASE_URL` and `VITE_CENTRAL_SUPABASE_ANON_KEY`, both publishable. Leave them blank and the clinic keeps licensing itself locally.

## Codebase Map

- `src/App.jsx` — routes (React Router 8; `HashRouter` is mounted in `src/main.jsx`), heavy screens behind `lazy()`/`Suspense`, and `<RequireCapability>` guards.
- `src/lib/logic.mjs` — a barrel that re-exports the focused pure modules: `money`, `dates`, `ids`, `appointments`, `invoicing`, `patients`, `queue`, `reporting`, `validation`, `constants` and `csv`. Edit the focused module and keep the re-export.
- `src/lib/daybook.mjs` — day close, cash reconciliation, missed charges and reminder drafts; the clock is passed in as `now`.
- `src/lib/license.mjs` — the subscription lifecycle: `trial` (14 days) → `active` → `grace` (7 days) → `read_only` → `expired`, plus plans and billing periods. Pure.
- `src/lib/licensing-adapter.js` — which licence the app acts on (Central's answer outranks the clinic's own row; a demo workspace is exempt) and the write gate.
- `src/lib/central-sync.mjs` — keyless central subscription sync: one public PostgREST RPC called with raw `fetch`, answer sealed in localStorage. Obfuscated at build time.
- `src/lib/permissions.js` — single source of truth for the role capability matrix (`owner`, `doctor`, `frontdesk`).
- `src/lib/store.jsx` — the central application data store, bridging live Supabase and demo mode.
- `src/lib/offline.js`, `offline-queue.js`, `offline-cache.js` — local cache, mutation outbox, idempotent replay and the documented conflict policy.
- `src/pages/` and `src/components/` — one file per screen, plus reusable UI and print shells. `src/components/ui.jsx` is the shared primitive kit; styling is hand-written CSS in `src/styles.css`.
- `supabase/schema.sql` — the complete, idempotent, additive PostgreSQL schema: tables, RLS policies, triggers, functions and migrations 1 → 21.
- `supabase/schema-tests.sql` — rolled-back SQL suites (A–Q) that prove RLS, licensing, booking, branches and migrations. **Dev only — never on production.**
- `supabase/functions/sync-clinic-license/index.ts` — the legacy licence Edge Function (Deno). Nothing in the app calls it since 1.24.0, but CI still type-checks it with `deno check`.
- `tests/` — Node native test runner suites (`tests/<area>.test.mjs`): 743 tests across 46 files at v1.43.0.
- `scripts/` — `run-tests.mjs`, `check-pages.mjs`, `check-contributing.mjs`, `security-check.mjs`, `deploy-licence-function.mjs`, plus import and RxNorm helpers. `scripts/lib/platform.mjs` is how the scripts reach `npm`, `npx` and `deno` on Windows.
- `contract/tier-contract.json` — the vendored Central tier contract; `tests/tier-contract.test.mjs` pins its sha256.
- `docs/` — architecture, security, sync conflicts, schema-apply safety, subscription, setup and format guides.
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
- **Keep sensitive payloads local.** QR generation (`qrcode-generator`) and print/export logic run on the client; nothing is sent to a third-party service. `central-sync.mjs` calls the central project with raw `fetch` and its anon key — never a second Supabase client, which would attach this project's session JWT to another project.
- **Scoped obfuscation is deliberate.** The build plugin in `vite.config.js` obfuscates exactly `src/lib/license.mjs` and `src/lib/central-sync.mjs`, keeping their export names, and prints what it transformed. Do not widen it without a reason.

## Testing & Verification Gates

Run these before finishing any task or opening a PR:

1. **Unit tests:**

   ```bash
   npm test
   ```

   Runs 743 unit tests across 46 files via `node --test` (at v1.43.0). Add or update unit tests for every behavioral change or bug fix. To focus, pass a pattern through: `npm test -- --test-name-pattern <name>`.

2. **Full local gate:**

   ```bash
   npm run verify
   ```

   `test` + production build + `check:pages` (GitHub Pages readiness) + `check:contributing`.

3. **Contributing and security rules:**

   ```bash
   npm run check:contributing   # 28 automated rules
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

## Pull Requests & Commits

- Work on a descriptive branch: `feature/…`, `fix/…`, `docs/…`.
- Commit messages are in the imperative mood with the conventional prefix the history already uses: `feat(rx): …`, `fix(print): …`, `docs: …`, `chore: …`.
- Open the PR against `main`. Say what changed, which issue it closes, and **how to test it** — the commands you ran, and anything an operator has to do (a schema paste, a new environment variable).
- Every automated check must be green and a maintainer has to approve. Review focuses on the two rules at the top of this file.
- Report a vulnerability through the repository's Security tab (private advisory), never as a public issue. See [`SECURITY.md`](SECURITY.md).

## Versioning & Documentation

- Track **App Version** (`APP_VERSION` in `src/lib/version.js`, mirrored in `package.json`) separately from **Schema Version** (`SCHEMA_VERSION`, currently 21). The build id and timestamp are injected by Vite.
- A change in behaviour updates, in the same commit: the code comment that explains *why*, the `CHANGELOG.md` entry, `APP_VERSION` (and `SCHEMA_VERSION` if the database changed), and the relevant file in `docs/`. A schema change also updates `supabase/schema-tests.sql`.
- The checker verifies that `package.json`, `APP_VERSION` and the newest `CHANGELOG.md` entry agree, and that the schema header, the migration list and the setup guide all reach `SCHEMA_VERSION`.
- A vendored Cloudflare `security-audit` skill lives at `.claude/skills/security-audit/`. Ask for it in plain language when performing a security review, or when a change touches RLS, auth, sharing or the sync engine. Two of its rules matter most: the agent that verifies a finding is never the agent that found it, and the audit stays source-first — it never probes the deployed site, the live Supabase project or real patient data.

<!-- boardui:rules:start -->
# BoardUI design rules

This project uses BoardUI (React + Tailwind CSS v4, source-owned components under `components/`). These rules always apply when writing UI code. MCP tools are on demand; these rules are not optional context.

## Components first

- Before hand-building any UI element, check for an installed BoardUI component under `components/base/` and `components/application/`, and prefer it.
- Missing a component? Install it (BoardUI MCP `install_components`, or `npx boardui@latest add <name>`) instead of writing a lookalike.
- Import through the `@/` alias, e.g. `import { Button } from "@/components/base/buttons/button"`.

## Color: semantic tokens only

- Never use raw palette classes (`text-gray-500`, `bg-white`, `border-neutral-200`) or hex/oklch literals. Every color rides a BoardUI semantic token, which also makes dark mode automatic.
- Text: `text-text-primary`, `text-text-secondary`, `text-text-tertiary`, `text-text-placeholder`, errors `text-text-error-primary`.
- Surfaces: `bg-background-primary-default`, `bg-background-secondary-default` / `-hover`, `bg-background-tertiary-default`, page ground `bg-background-full`.
- Borders: `border-border-button-default` / `-hover`, hairlines `border-separator-border`, tables `border-border-table`, errors `border-border-error-default`.
- Icons: `text-foreground-icon-primary` through `text-foreground-icon-quaternary`.
- Charts: the `chart-1` … `chart-5` tokens (plus `-active` variants). CTAs and selection states: the `accent-50` … `accent-950` ramp.
- Dark mode flips tokens via the `.dark` class on `<html>`. Do not write `dark:` overrides with raw colors; if a token pair looks wrong in dark mode, pick a different token, not a literal.

## Typography: composite utilities only

- Use BoardUI's composite type utilities: `text-title-1-medium`, `text-title-2-medium`, `text-title-3-semibold`, `text-headline-medium`, `text-body-medium`, `text-body-regular`, `text-body-2-*`, `text-caption-1-semibold`, and friends. Each sets size, weight, line-height, and letter-spacing together.
- Never rebuild type by stacking `text-sm font-medium leading-5`; if a style seems missing, look in `styles/typography.css` before inventing one.

## Spacing and shape

- Stay on Tailwind's spacing scale (`gap-2`, `p-4`, `mt-6`); prefer flex/grid `gap` over per-child margins. Arbitrary values (`p-[13px]`) only when matching an existing BoardUI component exactly.
- Cards and panels: `rounded-3xl` with `border-border-button-default`. Inputs and menu rows: `rounded-md` to `rounded-xl`. Pills: `rounded-full`.

## Mechanics

- Direction: wrap the app (or a mixed-language region) in `DirectionProvider` from `@/components/foundations/direction/direction`, with an explicit BCP 47 `locale` (`ar`, `he`, `en-US`, `zh-CN`). Set matching `lang` and `dir` on `<html>` for full-app RTL. CSS `dir` alone does not configure React Aria keyboard navigation or portal placement. Use `useDirection()` for custom interactions and put its value on custom portal roots.
- Use logical styles: `ms`/`me`, `ps`/`pe`, `start`/`end`, `text-start`/`text-end`, `border-s`/`border-e`, `rounded-s`/`rounded-e`, and inline logical CSS properties. Mirror navigation/disclosure glyphs and horizontal drawer motion in RTL. Preserve physical coordinates for measured geometry, charts, canvas, and decorative art. Keep code, OTP digits, email addresses and URLs in explicit LTR regions; isolate mixed text with `<bdi>` or `dir="auto"`. Translating labels and formatting application data is separate from layout direction. See https://www.boardui.com/rtl.

- Internal vertical scroll regions must soften the top edge with a progressive blur and surface fade once scrolled, rather than sharply clipping content. Keep headers outside the scroll region. Use a stationary, `pointer-events-none`, `aria-hidden` overlay in a relative wrapper: a 24px masked 1px backdrop blur, a 16px masked 4px backdrop blur, and a gradient from the enclosing semantic surface token to transparent. Ramp each layer's opacity from 0 to 1 over the first 24px of scrolling; keep it invisible at scrollTop 0. Apply opacity to the individual layers, never the overlay parent (a translucent parent creates a backdrop root and can break blur at normal browser zoom). Verify top/reset, overflow, light/dark mode, and 100% zoom; preserve keyboard scrolling and do not blur the whole content area. The `scroll-fade` registry item ships this recipe as `ScrollFade` + `useScrollFade` (`@/components/foundations/scroll-fade/scroll-fade`); reuse it rather than rebuilding the layers.

- Merge classes with `cx()` from `@/utils/cx` (tailwind-merge aware of BoardUI's composite text styles). No string concatenation, no plain `clsx`.
- Icons come from `@remixicon/react`, passed as component references (`leadingIcon={RiAddLine}`), not rendered elements.
- Form components build on `react-aria-components`; extend the installed BoardUI form components rather than raw `<input>`/`<select>`.
- Focus states: `outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring`.

When unsure about a token, a component's API, or working example code, ask the BoardUI MCP server: `get_theme`, `get_component`, `get_usage_examples`.
<!-- boardui:rules:end -->
