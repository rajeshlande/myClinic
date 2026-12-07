# BoardUI: evaluation and adoption plan

Status: **plan only. Nothing installed, no dependency changed.** This document
records what BoardUI is, how it fits this repository, what it must not touch, and
the gates that have to pass before adoption is worth the cost.

Sources: `https://www.boardui.com/getting-started` and
`https://www.boardui.com/installation`, both fetched 2026-12-02; npm registry
metadata for `boardui` version 0.5.12 (MIT).

## 0. Where this stands today (2026-12-02)

The one section to read first. Sections 9 to 14 are the dated record; this is the state.

| | |
| --- | --- |
| Branch | `spike/boardui-tokens`, never `feature/redesign-preclinic` |
| Phase 0 (spike) | done — `9b76e4b` |
| Phase 1 (tokens, layered CSS) | done — `f74a58a` |
| Phase 2 (one pilot tab) | done — `be2cfa7`, superseded by the kit in Phase 3 |
| Phase 3 (every screen) | done — `b281968` … `e224e1e`; 14 pages + 6 forms behind `?ui=boardui` |
| Phase 4 (charts, Pro) | **closed, not deferred** — Pro never purchased |
| Print path | untouched, re-verified: 9 documents, and identical output with the flag on |
| Checks | `npm run verify` 867/867 tests, 29/29 contributing; parity checker green on 17 routes |
| Accessibility | axe clean on 17 routes; accessibility tree compared in both modes (§15): 0 unnamed controls, option strings identical, one deliberate change — a select is announced as a button with its value fused into the name, not as a combo box. Reading order still unrun (no NVDA/VoiceOver here). |
| Language | app code is `.js`/`.jsx`; `.ts`/`.tsx` only where vendored or Deno (§8.3), enforced by the `language-boundary` check |
| Not verified | screen reader reading order (no NVDA/VoiceOver here). RTL is not supported by this app at all, in either mode. |

How to see it: run a build and preview, then open `#/app/queue` and
`#/app/queue?ui=boardui` side by side. `?ui=classic` turns the pilot off and is
remembered in `localStorage`.

How to check an increment:
`MYCLINIC_PLAYWRIGHT=./shim.mjs MYCLINIC_QA_URL=http://localhost:5199 node scripts/qa/ui-pilot-parity.mjs`

What would have to be true before this is called ready for real clinics: a screen-reader
pass by a person, a look at the two trade-offs
already recorded — native `<select>` to list box (§14) and how a select is announced
(§15) — and the same behaviour checks run against a real server rather than the demo
store. Nothing here is deployed.

## 1. What BoardUI is

A React design system with 106 components, distributed as **source files copied
into your project**, not a runtime UI package. `npx boardui@latest init` installs
`react-aria-components`, `tailwind-merge` and `@remixicon/react`, writes theme,
typography and global stylesheets plus a `cx` utility, and prints the imports to
add to the root layout. Individual components arrive with
`npx boardui@latest add <name>`, including their internal dependencies.

Facts that matter for a decision:

- **Requires React 19 and Tailwind CSS v4.** No other styling system is supported.
- Components are built on React Aria, so labels, focus management, keyboard
  behaviour and ARIA wiring come with them.
- Theme is a semantic token set (400+ tokens) with dark mode flipping under a
  `.dark` class; type comes as composite utilities rather than loose classes.
- Free tier: 75 components and blocks, MIT, unlimited projects. Pro: 31 further
  components (chart cards, agent components, AI composer) and 10 full-page
  templates, one-time purchase, licence key unlocks the same CLI install.
- An MCP server lets an agent browse components and write the files in.
- Everything lands in your repository, which is compatible with this project's
  rule that nothing loads from a CDN at runtime.

## 2. Fit against this repository

| Requirement here | BoardUI | Verdict |
| --- | --- | --- |
| React 19, Vite 8, hash routing | Supported explicitly, React 19 required | Fits |
| Self-hosted fonts, offline-capable build | Source in repo; theme expects `--font-inter`, which the project already self-hosts through `@fontsource-variable/inter` | Fits, one variable to wire |
| No runtime CDN | Copy-in source, npm dependencies bundled | Fits |
| Tailwind CSS v4 | **Required. The project has no Tailwind at all**, 2,855 lines of hand-written CSS in `src/styles.css` including 15 `@media print` blocks | Main cost |
| JavaScript project, no TypeScript | Components are `.tsx` with `@/` imports | Workable, needs alias plus a decision on type-checking |
| 28 project checks in `npm run verify` | Vendored components will meet rules such as PascalCase naming and "every pure module is exercised by a test" | Gate risk, must be tested early |
| Charts already exist (`src/components/Charts.jsx`, Trends/Donut/BarList) | 19 chart cards are **Pro** | Only worth buying if we replace working charts |
| Accessible forms, dialogs, date pickers | React Aria baseline is stronger than hand-rolled equivalents | Real benefit |
| Printable documents (invoice, prescription, chart, reports, 80 mm token slip) | No print system; tokens and preflight can change print output | Must stay outside the system |

## 3. What BoardUI must not touch

Hard boundary, because these are the only outputs patients and accountants see:

- `InvoiceView.jsx`, `PrescriptionView.jsx`, `PatientDetail.jsx` chart printout,
  `Reports.jsx` printout and their print CSS.
- The 80 mm token slip SVG, which is a single SVG used for preview, print and
  image export.
- `DocumentChrome.jsx` and the clinic identity, accent and footer rules that were
  just redesigned and QA'd.

Adoption applies to the **screen** UI only: forms, tables, dialogs, navigation,
settings. If a migration proposal reaches the print path, it is out of scope.

## 4. Decision gates

Adoption only continues if all five pass in a spike. Any failure ends the
experiment at low cost.

1. **Tailwind v4 coexistence.** Import only the theme and utilities layers
   (`@import "tailwindcss/theme.css" layer(theme)` plus utilities) so Tailwind's
   preflight does not reset the existing 2,855 lines. Verify the existing pages
   and all print output are byte-comparable in the PDF checks.
2. **Build and verify stay green.** `npm run verify` must still reach 28/28 with
   856 tests passing, or each deviation must be a deliberate, documented rule
   change. The obfuscation plugin only targets `central-sync` and `license`; new
   components must not enter its regex.
3. **Bundle cost.** Measure the gzipped delta of `react-aria-components`,
   `tailwind-merge` and `@remixicon/react`. The app is loaded in clinics on
   ordinary connections; a multi-hundred-kilobyte increase needs a reason.
4. **One icon set.** The app uses `lucide-react`. BoardUI brings
   `@remixicon/react`. Two icon sets is a maintenance and consistency defect;
   pick one before component 20 lands, not after.
5. **Licence clarity.** Free components are MIT. Pro components and templates are
   a paid one-time licence; read its terms before copying Pro source into this
   repository. Do not commit Pro files under an assumption.

## 5. Phased plan

Estimates are judgement, not measurements. One developer, part-time.

### Phase 0, spike (1 to 2 days)

Branch `spike/boardui-tokens`, never `feature/redesign-preclinic`.

- `npx boardui@latest init --yes` on the branch, Tailwind wired for Vite with the
  theme and utilities layers only.
- Add the `@/` alias to `vite.config.*`.
- Map `--font-inter` to the existing `@fontsource-variable/inter` import; no
  network font load.
- Rebuild one existing static screen unchanged and compare screenshots at 390,
  768 and 1440 px in Chromium.
- Run `npm run verify`, the document PDF checks and the prescription print
  checks, and record every failure.
- **Exit criteria:** print output unchanged, verify green or deviations listed
  with a reason, bundle delta measured, no runtime network request added.

### Phase 1, tokens only (2 to 4 days)

- Translate the current palette and type scale to BoardUI semantic tokens as a
  theme override. No component migration yet.
- Keep `src/styles.css` authoritative for print; add a comment block explaining
  which layer owns what.
- **Exit criteria:** `styles.css` shrinks only where a token replaced a literal,
  and the visual regression set passes.

### Phase 2, one pilot screen (2 to 3 days)

Pick `Settings` or `Patients`, not Billing and not Queue: both of those carry
financial and clinical safety logic that should not share a release with a UI
framework.

- Rebuild the screen with BoardUI table, inputs and dialogs.
- Run the existing browser tests for that screen, plus axe on the rebuilt surface.
- **Exit criteria:** same behaviour, no new console errors, keyboard and focus
  verified, existing tests still pass.

### Phase 3, expand screen by screen, behind a flag (1 to 2 days each)

- One page per pull request, `?ui=boardui` or a build flag, so a regression can be
  reverted without a redeploy scramble.
- Order: Settings, Team, Patients, Appointments, FollowUps, Reports, Billing,
  Queue, workspaces last.
- **Exit criteria per page:** parity checklist signed off, tests pass, no print
  path touched.

### Phase 4, optional charts and templates — **closed, not deferred**

Cancelled by decision (Pro is never purchased). `src/components/Charts.jsx` stays as it
is: it prints correctly and depends on no paid asset. Nothing in this document may be
read as planning for Pro components or templates.

### Rollback

Corrected 2026-12-02, after Phase 3: the components do **not** live under
`src/boardui/`. Reverting a screen is one import line per page (back to `ui.jsx`
controls); reverting the whole pilot is deleting `src/components/uikit/`, the
`src/components/{base,select,textarea,foundations}/` vendor directories, the
`KitProvider` line in `App.jsx`, `src/lib/use-ui-pilot.js`, `src/lib/ui-flag.mjs`,
`src/boardui.css` and its import in `main.jsx`. Nothing in the app's own CSS or in any
print view changes either way, so a rollback cannot touch the print path. Keep the
spike branch until the pilot is accepted.

## 6. Risks

| Risk | Likelihood | Mitigation |
| --- | --- | --- |
| Tailwind preflight breaks existing screens or print | Medium | Theme and utilities layers only; PDF and print checks in Phase 0 |
| Project checks reject vendored components | Medium | Run verify in Phase 0; change rules deliberately and document why |
| Effort underestimated (30 pages, 29 components) | High | Page-by-page flag, stop after the pilot if parity is not cheap |
| Two icon sets, two spacing systems, drift | High | Decide one icon set and one owner for tokens before Phase 3 |
| React Aria behaviour differs from current hand-rolled dialogs | Medium | Pilot screen plus keyboard and screen-reader checks |
| Pro licence blocks repository use | Low until Phase 4 | Read terms before purchase; do not stage Pro files until then |
| Redesign work regresses while the system changes under it | Medium | Keep this on a separate branch and separate release from the print redesign |

## 7. Recommendation held in this document

Use BoardUI for screen UI if Phase 0 is cheap; do not adopt it for printable
documents, do not buy Pro before the free tier proves itself, and do not let the
migration share a branch with the token, ledger or write-stop work. The real gain
is React Aria accessibility and a coherent token system. The real cost is Tailwind
v4 arriving in a project with 2,855 lines of CSS that already has to print
correctly.

## 8. Open questions

Answered 2026-12-02; kept here as a record rather than deleted, because each answer
closed off a path the plan had left open.

1. Scope — **answered: all screen UI, staged behind a flag**, piloted on one screen
   first. Phase 3 has since carried it across every screen in the order.
2. Tailwind v4 in this repository — **answered: yes**, approved for this work. It
   arrives as a pinned layer beneath the app's CSS (see §10), not as the source of truth.
3. TypeScript — **answered: at the kit boundary only, not in app code.** Vendored
   BoardUI components stay `.tsx` and stay typed; `src/utils/` (the three helpers they
   import) and `supabase/functions/` (Deno, which must be `.ts` to deploy) join them;
   everything else in `src/` stays `.js`/`.jsx`. Vite already compiles both, so this
   costs no build change. It is enforced rather than written down and hoped for:
   `language-boundary` in `scripts/check-contributing.mjs` fails on a `.ts`/`.tsx` file
   anywhere else, so the app cannot drift half-typed one file at a time.
   What is *not* bought here: no `typescript` dependency and no `tsconfig.json`, so
   nothing typechecks the vendored files either — their internal types are still only
   read by an editor. A real typecheck of the boundary would need `typescript` and
   `@types/react` as dev dependencies and a `tsc --noEmit` step over just the vendored
   trees; that is a separate, self-contained decision (§16 records it as such).
4. Pro — **answered: never.** The free MIT tier only; `src/components/Charts.jsx` stays.
   Phase 4 is therefore closed (§5).

## 9. Phase 0 spike results (2026-12-02)

Run on branch `spike/boardui-tokens`, from `feature/redesign-preclinic` at
`a852af3`. Decisions from the review: run the spike, target all screen UI
eventually, never buy Pro.

Installed: `tailwindcss` 4.3.5 and `@tailwindcss/vite` 4.3.5 (dev),
`react-aria-components` 1.23.0, `@remixicon/react` 4.9.0 and `tailwind-merge`
3.7.3 (runtime), BoardUI CLI 0.5.12 via `npm install --no-save`. Components added:
`button` and `input`. No Pro component or template was installed.

### What the CLI wrote

`init` detected the `src/` layout and wrote `src/styles/{theme,typography,globals}.css`,
`src/utils/{cx,use-dismiss-on-outside-press}.ts`, `.cursor/rules/boardui.mdc`, and
appended an always-on rules block to `AGENTS.md`. Two things to note before any
real adoption: the CLI reports **anonymous telemetry on by default**, which needs
`BOARDUI_TELEMETRY_DISABLED=1` in a clinic repository, and the appended `AGENTS.md`
rules assume a Tailwind-only codebase, which this app is not.

### Gate 1, Tailwind v4 coexistence: passes at CSS level

The generated `src/styles/globals.css` starts with `@import "tailwindcss"`, which
pulls Tailwind's Preflight reset. That file is **not** imported. `src/boardui.css`
imports the theme and utilities layers only, after the app's own `src/styles.css`.

Measured on the built stylesheet:

| | Baseline (no BoardUI) | With BoardUI tokens + utilities |
| --- | --- | --- |
| CSS raw | 125,876 bytes | 186,956 bytes |
| CSS gzip | 27.53 kB | 36.42 kB |
| `@media print` blocks | 9 | 9 |
| Preflight markers (`border:0 solid`, `text-size-adjust`) | absent | absent |

So the print path is untouched and no global reset was introduced, at a cost of
about 61 kB raw (8.9 kB gzip) for tokens plus the utilities the two added
components need.

### The build-time trap

With Tailwind's automatic content detection the build took **13 minutes 12
seconds**. Adding `source(none)` and three explicit `@source` paths brought it
back to **1.8 to 2.0 seconds**. Any adoption must pin its sources; this is not
optional and belongs in the contributing notes.

### Gate 3, bundle cost: measured on one chunk

`Button` plus `Input` plus their React Aria subset produced a 39.99 kB raw /
12.37 kB gzip lazy chunk. Nothing else in the graph grew. That is acceptable for
a screen, and it is the floor rather than the average: each further component
adds its own share.

### Gate 2, project checks: they caught exactly what they should

`npm run verify` failed on the first run, naming the three new runtime
dependencies, the two dev ones, and the missing licence rows. After adding them
to `ALLOWED_DEPENDENCIES` / `ALLOWED_DEV_DEPENDENCIES` in
`scripts/check-contributing.mjs` and five rows to `THIRD_PARTY_NOTICES.md`, verify
returned to **856/856 tests and 28/28 checks**. That is a working gate, not a
formality: any future package has to pass the same route.

### Gates not closed by this spike

- **Visual parity is unverified.** No Playwright module is available in this
  sandbox, so nothing was rendered, screenshotted or printed. The CSS evidence
  above is structural, not visual.
- **Print output was not regenerated.** No PDF comparison was run.
- **Dark mode and accent mapping is unresolved.** The app themes through
  `applyTheme()` and a `data-accent` attribute on `<html>`; BoardUI flips through
  a `.dark` class and an accent ramp. They are not the same mechanism and the
  mapping has to be designed, not assumed.
- **Icon set is still two.** `lucide-react` remains the app's set and BoardUI
  brings `@remixicon/react`. Choose one before Phase 3.
- **`AGENTS.md` and `.cursor/rules/boardui.mdc` are vendor rules** that now
  describe a Tailwind-first project. They need editing or removal before merge.

### Verdict

Gates 1, 2 and 3 pass on measured evidence. Phase 1 (tokens) is reasonable, but
the dark-mode and accent mapping must be settled first, and one real screen has
to be rendered and printed before the pilot expands. Pro stays out.

## 10. Phase 0 closure and Phase 1 tokens (2026-12-02, second pass)

Playwright 1.65.2 was installed without downloading browsers and pointed at the
Chromium already cached in the sandbox, so the components could finally be
rendered. Three findings changed the plan.

### Finding 1: Preflight is required, not optional

The first build imported BoardUI's theme and utilities only. Rendered, the
primary button came out with a native `outset 2px` border, the input with radius
0 and height 21 px: without a base reset, the browser's own form styling wins in
the places BoardUI relies on Tailwind. "Skip Preflight" was the wrong instinct.

### Finding 2: the app's CSS must move into a layer

With Preflight off and `src/styles.css` imported normally, **both** buttons
rendered identically teal with `rgb(10, 27, 57)` text on a teal fill: the app's
element rule `button, input, select, textarea { color: inherit }` is unlayered,
and unlayered CSS beats every layer, utilities included. That is a contrast
failure, not a cosmetic one.

The fix that works: one CSS entry (`src/boardui.css`) declaring
`@layer theme, base, components, utilities`, then importing, in order, Tailwind's
theme, Tailwind's Preflight into `base`, BoardUI's typography, **and
`src/styles.css` into `base`**, with utilities last. Because nothing in the app's
own markup uses utilities, every rule it already has still applies unchanged;
component utilities now win where they should. Measured result: primary button
white-on-teal, secondary white with a hairline border, input with rounded corners
and a proper height. Screenshots committed as `screenshots/boardui-spike-light.png`
and `screenshots/boardui-spike-dark.png`.

### Finding 3: the component API is `variant`, not `color`

The first render passed `color="primary"|"secondary"`; both fell back to primary.
The prop is `variant`. Worth writing down because it silently looks like a CSS
bug.

### Working theme bridge (Phase 1)

- `src/lib/theme.js` now toggles the `dark` class alongside `data-theme`, so
  BoardUI's semantic tokens follow the same switch the user already controls.
- `src/boardui.css` maps `--color-accent-50…950` to the app's `--brand-*` ramp.
  Verified in the browser: `--color-accent-500` resolves to `#0f766e` in light
  and `#2dd4bf` in dark, identical to `--brand-500` in both. A clinic's chosen
  accent therefore drives BoardUI components with no second palette.

### Print path still prints

`scripts/qa/document-redesign.mjs` and `document-redesign-pdf-check.py` were run
against the BoardUI build: nine fictional PDFs generated with no page errors and
all verified (invoice 1 page, 30-line invoice 3 pages, report 2, chart 3,
prescription 1, 25-medicine prescription 3). The print path is intact under the
layered Preflight. This is structure and bounds, not a byte comparison with the
pre-spike output.

### Build time: corrected

Two earlier numbers need separating. With Tailwind's automatic source detection
the build took 13 min 12 s; pinning `source(none)` and three `@source` paths
brought it to about 2 s. A later run took minutes again and had nothing to do with
Tailwind: the sandbox has 2 GB of RAM, `/tmp` is a tmpfs, and 793 MB of stale QA
artifacts plus the Postgres cluster had pushed it into swapping. After cleanup and
moving the cluster to `/var/tmp`, the same code builds in **1.97 s**. Keep the
sources pinned and keep `/tmp` small; do not attribute a slow build to the CSS
until memory is checked.

### Project checks: one more deliberate exemption

`npm run verify` failed on file naming once the vendored components were tracked
(PascalCase rule). Rather than rename vendor files and break `boardui add`
diffs, `scripts/check-contributing.mjs` now skips `src/components/base/`
(`VENDOR_DIRS`) and keeps the rule for app code. Verify is back to 856/856 and
28/28.

### Still open before Phase 2

- axe and keyboard checks on the spike page were not run.
- Dark-mode fidelity inside the real app layout, RTL, and 390 px overflow are
  unchecked.
- The two icon sets problem is unchanged and needs a decision.
- `AGENTS.md` and `.cursor/rules/boardui.mdc` still contain vendor rules that
  describe a Tailwind-only project.
- Telemetry from the BoardUI CLI is still on by default; set
  `BOARDUI_TELEMETRY_DISABLED=1` in any documented command.

## 11. Phase 2 — pilot one tab behind a flag (2026-12-02)

Phase 1 proved BoardUI's tokens could sit under the app's own design without
touching print. Phase 2 asks the harder question: can a *real screen* be rendered
with vendor components while the app keeps its data flow? One tab answers it —
Settings → My account — and every other screen is untouched.

### How the pilot is reachable

`src/lib/ui-flag.mjs` reads `?ui=` from the part of the URL after `#` (the app is
hash-routed, so a normal query string would never reach `Settings`). `boardui`
turns the pilot on and is remembered in `localStorage` under
`myclinic.ui.pilot`; `classic` clears it. Nothing turns it on by itself: the flag
defaults to off and a browser that refuses storage still gets the classic screen
unless the URL asks for the pilot on that load. Screenshots for this state live in
`screenshots/settings-account-boardui-{light,dark}.png`.

### What changed in the page

`src/pages/Settings.jsx` keeps `panels` exactly as it was — the classic
`<AccountTab>` is still what the `account` tab builds. A second map,
`pilotPanels`, renders the same props through `AccountTabBoardUI`, and the render
falls back with `(uiPilot && pilotPanels[activeTab]) || panels[activeTab]`. The
pilot panel is loaded with `React.lazy`, so the classic screen never downloads the
vendor components. `tests/settings-tabs.test.mjs` guards the new shape: the pilot
must stay a `Suspense`-wrapped variant behind the flag, the folder may hold exactly
one pilot file, and the tab-id list is now read from inside the `panels` object so a
pilot map cannot be mistaken for an extra tab.

### The crash this phase produced, and why

The first version of the edit defined the tab's JSX next to the flag state, above
`profile`, `pw` and the save handlers. Every screen renders fine until the panel
object reads `profile` — which is in its temporal dead zone at that point — so
`#/app/settings` threw `ReferenceError: Cannot access 'profile' before
initialization` and the app's error boundary printed "Cannot access 'A' before
initialization" over a blank tab bar. Two lessons worth keeping:

- The minified message names a single letter, so read the error from the console
  (`page.on('console')`), not from the boundary text, and run it against `npm run
  dev` to get real identifier names.
- Building JSX above the state it reads is a hazard that no build step catches.
  Panels are built at the bottom of the component for this reason.

### Measured result (Chromium 1440 × 1000, demo workspace, fictional data)

| Check | Classic | BoardUI pilot |
| --- | --- | --- |
| `#/app/settings` renders, no boundary | yes | yes |
| Accessible name on all four account fields | 4/4 | 4/4 |
| Typing into Full name | works | works |
| Save → demo profile persisted + toast | yes | yes |
| axe `wcag2a` + `wcag2aa` violations | none | none |
| Console errors | none | none |
| Pixel difference vs classic | — | 1.09 % of pixels > 24, inside the card |

`npm run verify`: **862/862 tests, 28/28 contributing checks, 0 fail, 0 warn**
(857 before the new `tests/ui-flag.test.mjs`). Build 2.4 s, CSS unchanged at
194.71 kB because the pilot adds no new CSS layer.

### What Phase 2 did *not* prove

- Only one tab, light and dark, at 1440 px. 390 px, keyboard traversal beyond
  programmatic focus, RTL, and NVDA/VoiceOver reading order are unverified.
- Screenshot comparison is a proxy for "looks the same"; two components are not
  pixel-identical by design (BoardUI inputs sit on a filled surface, the app's sit
  on a hairline), so 1 % is the target, not 0 %.
- The vendor rules in `AGENTS.md` / `.cursor/rules/boardui.mdc`, the two icon sets
  and BoardUI telemetry are still open, exactly as recorded in §10.

## 12. Phase 3 — the whole Settings page (2026-12-02)

Phase 2 proved one tab could be rendered through BoardUI. Phase 3 finishes the page,
and the two decisions the plan made conditional on it: **one icon set** and **one
source of markup per panel**.

### Decision 1: lucide-react stays the only visible icon set

The §6 risk table asked for this before Phase 3 could start, and the inventory made
it cheap: 65 files and 225 icons use `lucide-react`, while `@remixicon/react` appears
in exactly two places — the vendored `src/components/base/input/label.tsx` (an info
glyph inside a tooltip) and `src/utils/directional-icon.ts`. Neither renders on its
own.

The rule now enforced by `scripts/check-contributing.mjs` (`iconSetProblems`): app
code may not import `@remixicon/react`; the vendored directories
(`src/components/base/`, `src/components/foundations/`) and `src/utils/` may.
Contributing checks went from 28 to **29**, all passing.

### Decision 2: a kit, not eight more copies

Phase 2 rebuilt the account tab as `AccountTabBoardUI.jsx`, a second copy of the
markup. Repeating that eight times would have duplicated roughly 1 000 lines —
including the validation and the props that drive saves — which is exactly what the
project's own guards forbid ("no panel was given a copy of the save logic"). Instead:

- `src/components/settings/Kit.jsx` exports `classicKit` (the app's own
  `Field`/`Input`/`Select`/`Textarea`/`Button` from `ui.jsx`) and `boardUiKit` (the
  same five controls on the vendored BoardUI primitives). Every panel reads its
  controls from a `kit` prop and defaults to `classicKit`.
- `src/components/settings/BoardUiFrame.jsx` is the whole pilot: it clones the panel
  the page already built with `kit={boardUiKit}`. It is loaded with `React.lazy`, so
  the classic screen never downloads the vendor components.
- `AccountTabBoardUI.jsx` was deleted; the account tab uses the same mechanism as the
  other eight.

The kit is the only place the two APIs meet: app `onChange(e)` ↔ BoardUI
`onChange(value)`; app `<option>` children ↔ `SelectItem`; `default`/`subtle` ↔
`secondary`/`secondary`; `size="sm"` ↔ `size="small"`; BoardUI has no loading state,
so the app's spinner is rendered inside the button and the button is disabled while
it turns.

Two details worth keeping. An unmatched `Select` value falls back to the first option
**without** firing `onChange`, which is what a native `<select>` shows and does — a
form must never rewrite itself on render. And a BoardUI control owns its own label,
hint and error (that is what its React Aria wiring is for), so the kit's `Field` hands
the label over when the only child is a BoardUI control and keeps the app's plain
label for anything else — a segmented control, an editor, a file input.

### The one visual compromise, and how it is scoped

BoardUI's field label is 14 px/500; this app's is 12.8 px/600. On a half-migrated
screen both appear, and two label sizes read as a bug rather than as a design system.
`boardui.css` therefore carries `.ui-pilot` rules that put the vendor label, hint and
control scale onto the app's type scale. They are unlayered, because utilities beat
layered rules and these have to beat the utilities, and they are deleted with the
frame once a screen is fully BoardUI — at which point the vendor scale becomes the
only scale. Control surfaces are left alone: BoardUI's inputs are a filled 36 px
shell, the app's a 39 px hairline box, and that difference is the redesign being
evaluated rather than a defect.

### Measured result

All nine tabs, Chromium 1440 × 1100, demo workspace, fictional data, `?ui=boardui`
against the same tabs classic:

| Tab | Controls / with accessible name | axe wcag2a+2aa | Text identical | Pixels changed > 24 |
| --- | --- | --- | --- | --- |
| Clinic | 22 / 22 (both) | clean | yes | 3.91 % |
| Logos & branding | 6 / 6 | clean | yes | 0.04 % |
| Billing & invoices | 8 / 8 | clean | yes | 3.67 % |
| My account | 6 / 6 | clean | yes | 0.76 % |
| Appearance & colours | 5 / 5 | clean | yes | 2.27 % |
| Offline & sync | 2 / 2 | clean | yes | 1.49 % |
| About & version | 2 / 2 | clean | yes | 0.00 % |
| Plan & data | 2 / 2 | clean | yes | 1.23 % |
| Branches | 3 / 3 | clean | yes | 1.33 % |

Behaviour, checked side by side rather than assumed:

- Changing Clinic type through BoardUI's list box persisted `clinic_type:
  "Dermatology"` to the demo store, the same value the native `<select>` wrote.
- Saving the clinic name persisted through the kit's Save button.
- The member-assignment modal opens inside the pilot frame, so its labels are on the
  app's scale too; its controls come from the kit.
- BoardUI `Select` opens its popover without the modal scroll lock that would yank the
  sticky sidebar (the vendored component already handles that).
- Dark mode, 1440 px and 390 px: no console errors, no horizontal overflow
  (`scrollWidth` 390 = viewport 390).

Build: **2.01–2.36 s**, CSS 194.71 → **206.11 kB** raw (38.16 → 39.89 kB gzip, the
select and textarea utilities), JS 503.45 → **514.10 kB** (135.85 → 139.84 kB gzip,
the vendored select, textarea, chevrons and scroll-fade). Print CSS unchanged: 9
`@media print` blocks in the built stylesheet, and no print-path file
(`InvoiceView`, `PrescriptionView`, patient chart, `Reports`, token slip,
`DocumentChrome`, `styles.css`) is touched by this phase.

`npm run verify`: **862/862 tests, 29/29 contributing checks, 0 fail, 0 warn.**

### What Phase 3 did not prove

- Accessibility is axe plus accessible-name counting, not a screen-reader pass.
  NVDA and VoiceOver reading order are unverified, and so is RTL.
- One screen. Patients, Appointments, FollowUps, Reports, Billing and Queue are
  still classic; the plan's order stands.
- Charts and Pro templates were not touched, in line with never buying Pro.
- Keyboard traversal is only spot-checked (focus, Enter on a list box item); a
  systematic tab-order comparison per tab is still to do.

## 13. Phase 3 continued — the kit moves to the shell (2026-12-02)

Phase 3's first increment gave Settings a frame of its own: `BoardUiFrame` cloned the
panel with a `kit` prop. That works for panels the page builds, and not at all for the
eight screens left in the plan's order — a route component has no props to receive and
no page-level place to branch. So the kit moved up one level.

### What changed

- `src/components/uikit/KitContext.jsx` — a context whose default value is the app's
  own controls, plus `useKit()`. `KitProvider` reads `?ui=boardui` through the new
  `useUiPilot()` hook and, when the flag is on, provides the BoardUI kit from a **lazy**
  chunk so the classic bundle still never contains it.
- `src/components/uikit/BoardUiProvider.jsx` — provides the BoardUI kit and marks the
  subtree `.ui-pilot` with `display: contents`, so the marker drives CSS without adding
  a box to the layout.
- `src/components/uikit/ClassicKit.jsx` / `BoardUiKit.jsx` — the two control sets. The
  old `src/components/settings/Kit.jsx` and `BoardUiFrame.jsx` are deleted; Settings
  now pilots through the same mechanism as every other screen, and its page carries no
  branch at all (`panels` is exactly what it was before Phase 2).
- `src/lib/use-ui-pilot.js` — reads the flag on mount **and on every hash change**, so
  `?ui=classic` now turns the pilot off without a reload. Phase 2 could only read it at
  mount, which one of my own probes got wrong.
- `App.jsx` — one `<KitProvider>` inside the `/app` shell. The public pages and the
  printable views are outside it, by construction rather than by care.

### Screens migrated in this increment

Team, Patients, Appointments, FollowUps, Reports, Billing and Queue — every page in the
plan's Phase 3 order except the "workspaces last" bucket. Settings was already done.

The migration per page is an import change, not a rewrite: the controls keep their
names, so `<Button size="sm" variant="subtle">` in a page now resolves through the kit
and the page body does not change. That is the whole argument for the kit.

### Measured (Chromium 1440 × 1000, demo workspace, fictional data)

| Screen | Pilot marker | axe wcag2a+2aa (classic / pilot) | Console errors | Pixels changed |
| --- | --- | --- | --- | --- |
| Dashboard | off / on | clean / clean | none | 0.00 % (not migrated yet) |
| Queue | off / on | clean / clean | none | 2.77 % |
| Appointments | off / on | clean / clean | none | 0.18 % |
| Patients | off / on | clean / clean | none | 3.04 % |
| Follow-ups | off / on | clean / clean | none | 1.59 % |
| Reports | off / on | clean / clean | none | 0.29 % |
| Billing | off / on | clean / clean | none | 1.18 % |
| Team | off / on | clean / clean | none | 0.21 % |
| Settings | off / on | clean / clean | none | 3.89 % |

Behaviour, checked in both modes rather than assumed:

- Patients: sorting through the pilot's list box reorders the list (first patient
  changed from `Priya Patel` to `Aarav Menon` when `Name A–Z` was chosen); search
  accepts text and clears the same way.
- Team: the invite dialog opens inside `.ui-pilot`, so the parity rules reach it, and
  typing into its email field works.
- Reports/Billing/Queue render with no console output in either mode.

`npm run verify`: **866/866 tests, 29/29 contributing checks, 0 fail, 0 warn** — four
new tests in `tests/uikit.test.mjs` that fail if a migrated page imports a classic
control behind the kit's back, if the printable views reach the kit, or if the pilot
marker grows a box.

### Findings from these screens

- BoardUI's `small` button is 32 px against the app's 30 px `.btn.sm`, and its
  `secondary` variant (white with a hairline) is heavier than the app's `subtle`
  (tinted fill). On the Patients list, where every row has a Book action, rows grow
  about 3 px and the action reads more prominent. Recorded, not corrected: this is the
  design difference the pilot exists to surface, and the alternatives (mapping `subtle`
  to `ghost`) lose the affordance.
- React Aria renders a hidden native `<select>` beside each list box for form
  submission. Any future QA selector that counts `select` elements must exclude
  `tabindex="-1"` ones, or it will be reading the wrong control.

### Still open after this increment

- The "workspaces last" bucket: `AppointmentWorkspace`, `ConsultationWorkspace`,
  `PatientWorkspace`, `InvoiceWorkspace`, `TokenWorkspace`, `PatientHistory`,
  `Consultations`, `DayClose`, `Subscription`, `Dashboard`, `PatientDetail`. These hold
  the clinical and money forms, so they get one increment of their own with the
  behaviour checks that matter there.
- Screen reader and RTL passes; systematic keyboard tab-order comparison.
- A fresh PDF run. Nothing in this increment touches the print path — the provider is
  mounted inside the app shell and the print views are outside it, which
  `tests/uikit.test.mjs` now enforces — but the nine-document run has not been repeated
  since Phase 1.

### Phase 3, second batch — the read-mostly screens

Six more screens: `Dashboard`, `PatientDetail`, `PatientHistory`, `Consultations`,
`DayClose`, `Subscription`. Same import change; no page markup edited.

| Screen | axe (classic / pilot) | Console errors | Text identical | Pixels changed |
| --- | --- | --- | --- | --- |
| Dashboard | clean / clean | none | yes | 0.97 % |
| PatientDetail | clean / clean | none | yes | 0.10 % |
| PatientHistory | clean / clean | none | yes | 0.03 % |
| Consultations | clean / clean | none | yes | 1.93 % |
| Day close | clean / clean | none | yes | 5.75 % |
| Subscription | clean / clean | none | yes | 3.31 % |

### The one real defect these screens exposed

Day close clipped a button mid-word: **"Same as expected"** rendered as
*"ame as expecte"*, hanging out of its card. Two vendor facts combine to cause it —
BoardUI's button base is `whitespace-nowrap overflow-hidden`, and its label span is
`shrink-0`, so inside a tight flex row the label overflows its own button instead of
wrapping. The app's own `.btn` wraps.

Fixed in the kit, not in the page: kit buttons carry `kit-btn`, and `.ui-pilot` rules
restore wrapping and allow the label to shrink. Verified mechanically rather than by
eye — a script walks twelve routes in both modes and reports any button whose
`scrollWidth` exceeds its `clientWidth`:

| | Classic | Pilot |
| --- | --- | --- |
| Buttons with clipped content, 12 routes | 0 | **0** (was 3 before the fix: Day close ×1, Settings ×2) |

That check is worth keeping: it is the cheapest way to catch a vendor component whose
intrinsic sizing disagrees with a layout that was built for a different one.

### Phase 3, third batch — the workspaces and their forms

The "workspaces last" bucket, which is where the clinical and money forms live:

`AppointmentWorkspace`, `ConsultationWorkspace`, `PatientWorkspace`,
`InvoiceWorkspace`, `TokenWorkspace`, and the five forms they render
(`AppointmentForm`, `ConsultationForm`, `PatientForm`, `InvoiceForm`, `TokenForm`) plus
`HoursEditor`, which Settings' clinic tab embeds. That closes the plan's Phase 3
order.

The forms matter more than the pages: they own validation, the save calls and the
`onChange` handlers, and they now reach BoardUI through the same kit adapters that
translate `onChange(e)` to BoardUI's `onChange(value)` — so not one handler changed.

Measured, Chromium 1440 × 1000, demo workspace, fictional data:

| Workspace | Controls (classic / pilot) | axe | Console errors | Clipped buttons |
| --- | --- | --- | --- | --- |
| Appointment | 10 / 10 | clean | none | 0 / 0 |
| Consultation | 21 / 21 | clean | none | 0 / 0 |
| Patient | 15 / 15 | clean | none | 0 / 0 |
| Token | 6 / 6 | clean | none | 0 / 0 |
| Invoice | 15 / 15 | clean | none | 0 / 0 |

Behaviour, run in both modes against the demo store:

- **Registering a patient**: typing a name and saving took the demo store from 26 to 27
  patients in both modes, and landed on the new patient's record both times.
- **Invoice total**: typing into an amount field moved `Total payable` from ₹600 to
  ₹4,50,000 in both modes — same field, same reactive total.
- No console errors in any workspace, in either mode.

### Where Phase 3 stands

Every screen in the plan's Phase 3 order renders through the kit behind
`?ui=boardui`: Settings, Team, Patients, Appointments, FollowUps, Reports, Billing,
Queue, then Dashboard, PatientDetail, PatientHistory, Consultations, DayClose,
Subscription, and the five workspaces with their forms. Phase 4 (charts and Pro
templates) stays closed by the decision not to buy Pro.

What is still outstanding is verification, not migration:

- **Screen reader pass** (NVDA/VoiceOver reading order) — never run. axe plus
  accessible-name counting is not a substitute.
- **RTL** — never run.
- **Systematic keyboard tab-order comparison** per screen — spot checks only.
- **Fresh PDF run** — the nine-document QA has not been repeated since Phase 1. Nothing
  since then has touched a print file, and `tests/uikit.test.mjs` keeps the print views
  out of the kit, but the measurement itself is stale.
- **The parity scripts live in `/tmp`.** The clipping checker and the pixel-diff matrix
  are the two most reusable tools the pilot produced and they are not in the repo.

### Phase 3 closure checks (same day)

Two gates that were stale are now closed, and one tool the pilot produced is in the
repo so the checks can be re-run:

**Print, re-measured.** `scripts/qa/document-redesign.mjs` against the preview build
generated the nine fictional documents and `document-redesign-pdf-check.py` verified
every one: invoice 1 p, part-paid 30-line invoice 3 p, report 2 p, chart 3 p,
chart-billing 2 p, prescription 1 p, 25-medicine prescription 3 p, plus the paid and
void invoices at 1 p.

**Print, with the pilot on.** Generating the same invoice and prescription with
`?ui=boardui` set gives PDFs whose extracted text and page geometry are **identical**
to classic (`text identical=True`, same page box, 1 page each). The print views carry
no `.ui-pilot` marker at all, which is the mechanism: `KitProvider` is mounted inside
the `/app` shell and the print routes are outside it.

**The parity checker is now committed** as `scripts/qa/ui-pilot-parity.mjs`. It walks
seventeen routes in both modes and fails if the pilot gains a crash, an axe violation,
a clipped button or console noise that classic does not have. Last run:

| | Classic | Pilot |
| --- | --- | --- |
| 17 routes: crashes | 0 | 0 |
| axe wcag2a+2aa violations | 0 | 0 |
| buttons with clipped labels | 0 | 0 |
| console errors | 0 | 0 |

Run it with:
`MYCLINIC_PLAYWRIGHT=./shim.mjs MYCLINIC_QA_URL=http://localhost:5199 node scripts/qa/ui-pilot-parity.mjs`

Still outstanding, unchanged: screen reader, RTL, and a systematic keyboard tab-order
comparison. Those need a person, not a script, and they are the three things that keep
this phase at "parity measured" rather than "parity proven".

## 14. Phase 3 verification: keyboard, disabled state, RTL (2026-12-02)

The three gates §13 left open. Two are now measured; the third is honestly not
possible here.

### The bug this found: disabled buttons were live in the pilot

A keyboard walk — press Tab sixty times, record what takes focus — showed Queue with
**68 focus stops in the pilot against 63 in classic**, and the extra five were all
`Send the token on WhatsApp`: actions that are disabled for patients with no number.

BoardUI's `Button` is a plain `<button>`, not a React Aria one. It reads `disabled`,
and its disabled styling hangs off `aria-disabled`. The kit was passing `isDisabled`,
which lands on the DOM as an unknown attribute — so the button stayed **enabled,
clickable and focusable**, and only looked inert. No screenshot would have caught it,
and axe would not either: the button was perfectly valid markup for an enabled button.

Fixed in `src/components/uikit/BoardUiKit.jsx`: `disabled` is destructured out of
`rest`, applied natively, and mirrored to `aria-disabled` for the vendor's styling.
`loading` implies both. After the fix the two modes agree exactly:

| | Classic | Pilot |
| --- | --- | --- |
| Disabled controls, 17 routes | 5 / 0 / 19 / 1 / 4 / 1 / 2 / 1 / 12 / 4 / 2 / 3 / 2 (by screen) | **identical on every screen** |

This is the strongest argument yet for keeping the checks mechanical: a whole class of
"looks disabled" defects is invisible to pixels and to axe, and obvious to a Tab key.

### Keyboard order

On Queue and Settings the tab sequences are now identical stop for stop. The one
deliberate difference, present on every screen with a select:

| | Classic | Pilot |
| --- | --- | --- |
| `<select>` | `select` — native picker, type-ahead, OS-level list | `button` — React Aria list box trigger |

Same one stop, same accessible name (`Sort`, `Clinic type`), same position in the
order. What changes is the interaction model: no OS picker, and type-ahead now lives
inside the popup rather than on the closed control. That is a real trade — better
keyboard semantics and screen-reader support for the option list, worse muscle memory
for someone who types the first letter of an option and tab focuses the wrong place.
It is the thing to look at hardest before committing to the migration.

### RTL

This app is **LTR-only** — `src/styles.css` uses physical properties (`margin-left`,
`left`, `border-left`) throughout, and no logical properties. Setting `dir="rtl"` flips
text alignment inside blocks and leaves the layout alone, in both modes.

So the honest result is not "RTL works"; it is "the pilot does not make RTL worse":

| | Classic | Pilot |
| --- | --- | --- |
| Horizontal overflow at 1440 px, RTL, 17 routes | 0 | 0 |
| Horizontal overflow at 390 px, RTL | 0 | 0 |
| New clipping introduced by RTL | none | none |

BoardUI's own components are built for RTL (the vendor rules in `AGENTS.md` document
`ms`/`me`/`ps`/`pe` and mirrored chevrons), but they sit inside an app that is not.
A prerequisite for any RTL claim is converting the app's own CSS to logical properties
— a separate project, not a UI-library decision.

### Screen reader: not done, and not faked

There is no NVDA or VoiceOver in this environment, so the reading-order pass remains
unrun. What stands in for it today, and what that proxy is worth:

- **axe `wcag2a`/`wcag2aa`: clean on 17 routes in both modes.** Catches missing names,
  broken label association, invalid ARIA. Does not catch a wrong or confusing order.
- **Every focusable has an accessible name** (checked by the earlier matrix; 107/107 on
  Patients, 60/60 on Settings).
- **Tab order matches** — the mechanical part of reading order.
- **The announced role, name and state of every control** — read from Chromium's
  accessibility tree in both modes; see section 15. That is where the one real change
  lives: a select announces as a button with its value fused into the name.
- **Not covered:** anything that depends on speech — order, pauses, verbosity — the
  popup's own reading as a list box, and table semantics when navigating by cell.

Until a person runs it, this document says *parity measured*, never *parity proven*.

### The checker now covers all of it

`scripts/qa/ui-pilot-parity.mjs` fails if, on any of 17 routes, the pilot gains: a
crash, an axe violation, a clipped button, a change in the number of disabled controls,
a change in the number of focusable controls, horizontal overflow in RTL, or console
output. Last run: every column equal, both modes, all seventeen routes.

One measurement note worth keeping: counting focusables by CSS selector over-reports
the pilot by one per list box, because React Aria renders a hidden native `<select>`
for form submission. Excluding `[aria-hidden="true"]` subtrees, `tabindex="-1"` and
zero-rect elements makes the counts line up — and that is exactly the kind of
near-miss that turns a check into a false alarm if it is not tightened.

## 15. What a screen reader is told: the accessibility tree (2026-12-02)

Section 14 had to say the screen-reader pass was unrun. It still is — there is no NVDA
or VoiceOver here — but the *content* of the announcement is no longer guesswork.
Chromium builds an accessibility tree for every page, and that tree is what assistive
technology consumes. Reading it directly answers the question axe cannot: not "is this
legal ARIA" but "does it say the same thing as before".

Measured with `scripts/qa/ui-pilot-ax.mjs` (new, committed): CDP
`Accessibility.getFullAXTree` after load, both modes, all 17 routes, comparing every
control's role, accessible name and state.

`page.accessibility.snapshot()` does not exist in current Playwright — it was removed.
The CDP call above is the replacement; the script encodes that so the next person does
not rediscover it.

### Result: every control is named, in both modes

| | Classic | Pilot |
| --- | --- | --- |
| Named controls, 17 routes | 1560 | 1370 |
| Unnamed controls | 0 | 0 |

The 190-control difference is expected and is not a loss: a native `<select>` exposes its
`<option>` children in the tree while closed, a list box exposes nothing until it opens.
Opening one puts the options back with **identical names** — Patients' sort list box
announces `Recent visit first`, `Name A–Z`, `Newest registrations`, `Most visits`, the
same six strings the `<select>` announces — and Escape returns focus to the trigger.

### The one real difference: how a select is announced

Fourteen controls across these screens are selects. Classic announces them as a combo
box and keeps the value separate; the pilot announces a button and fuses the value into
the name, value first.

| | Classic | Pilot |
| --- | --- | --- |
| Role | `combobox` | `button`, `aria-haspopup="listbox"` |
| Patients sort | `Sort`, value `Recent visit first` | `Recent visit first Sort` |
| Appointments doctor filter | `Filter by doctor`, value `All doctors` | `All doctors Filter by doctor` |
| Settings clinic type | `Clinic type`, value `General Practice` | `General Practice Clinic type` |

Spoken, that is "Recent visit first Sort, button, collapsed, has popup list box" against
"Sort, combo box, collapsed, Recent visit first". The selection is still conveyed — that
is why it sits in the name — but the role word changes and the label arrives second.
This is React Aria's composing, not this repository's: the vendored `select.tsx`
documents `label` as the prop that "names the select for assistive technology", and it
composes `aria-labelledby` from the value element and the label element in that order.
Nothing in the kit overrides it, and `aria-label` does not win — `aria-labelledby` takes
precedence, which was measured by trying it.

Two smaller artefacts of the same mechanism, both noise rather than lost meaning, on
controls whose page passes a visible label *and* an `aria-label`:

- Patients date filter: `Registered Date to filter by Date to filter`
- Patients quick range: `Choose… Quick date range Quick range`

The fix, if it is worth one, is upstream or in the vendor file — not a kit hack that
would strip the selection out of the name. **Decision left open**, and added to section 0's
ready-for-real-clinics list as a vendor question rather than a bug to paper over.

### What this does and does not prove

Proven: every control has a name; no control became unnamed or unlabelled; the values and
the option strings are the ones classic has; the disabled/expanded/selected states survive.

Still unproven: how a speech synthesiser orders and pauses the fused name in practice
(that needs a person and a screen reader), table cell-by-cell navigation, and the popup's
own reading as a list box rather than a native picker. Parity remains **measured**.

## 16. The language boundary, as a check (2026-12-02)

Section 8's third question is now answered the narrow way: **TypeScript at the vendored
boundary, JavaScript everywhere behind it.** The vendor files are typed and stay typed;
the app stays one language. The alternative — migrating 381 files onto a spike branch —
buys type safety where nothing is being rewritten and pays for it in a diff nobody can
review.

The rule is worthless as a paragraph, so it is a check:

```js
export const TS_ALLOWED = ['src/utils/', 'supabase/functions/'];

export function languageBoundaryProblems(files) { /* … */ }
```

`src/components/{base,foundations,select,textarea}/` — where `boardui add` writes `.tsx`,
and where renaming would turn every future vendor update into a rename diff.
`src/utils/` — the three vendored helpers those components import (`cx.ts`,
`directional-icon.ts`, `use-dismiss-on-outside-press.ts`). `supabase/functions/` — Deno
edge functions, which have to be `.ts` to deploy. Anywhere else, a `.ts`/`.tsx` file fails
`npm run check:contributing` as the `language-boundary` check (30 checks now, was 29).

Four tests hold it: the allowlist accepts exactly those six real paths and nothing else;
`src/pages/Patients.tsx`, `src/components/InvoiceForm.ts` and `src/lib/money.tsx` each
fail; `src/utilsx/cx.ts` fails too, so the allowlist is a path prefix with its separator
rather than a string prefix (the near-miss that would quietly allow a new sibling folder).

Deliberately **not** done, so nobody assumes otherwise:

- No `typescript` dev dependency and no `tsconfig.json`. Nothing typechecks the vendored
  files — an editor reads their types, `npm run verify` does not. Adding a real
  `tsc --noEmit` over the vendored trees needs `typescript` + `@types/react` and would be
  its own increment with its own failing-baseline work.
- The kit adapters (`src/components/uikit/*.jsx`) stay JavaScript, which is the point:
  the boundary is the adapter, not the vendor folder.

`npm run verify`: 869/869 tests, 30/30 checks.
