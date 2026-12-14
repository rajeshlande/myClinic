# Changelog

All notable changes to myClinic. Versions follow semver; `schema` refers to the
Supabase migration level this release expects (`app_schema_version()`).

## [1.75.0] — 2026-12-02 · schema 46 (no migration)

**Getting there without a mouse.** The public booking page has moved focus to its new heading since 1.69.0; the
workspace — 22 staff screens, used all day — had none of it, and none of the gaps show on a screenshot. No schema
change, no dependency, no change to what any screen says.

- **The workspace has a `main` landmark.** It had none: `AppLayout.jsx` rendered `<Outlet />` bare, so a screen
  reader's landmark list on the queue showed exactly one region — the phone tab bar's nav. The routed page is now
  wrapped in `<main id="main" tabIndex={-1}>`; `-1` and never `0`, so Tab lands on the page's first control rather
  than on the wrapper. `.app-main` mirrors `.main`'s flex column so nothing about the layout moves.
- **There is a skip link.** Twelve sidebar links, a branch switcher, the plan card, the account row and three header
  controls sit in front of the page; without one, a keyboard user pressed Tab about twenty times to reach the first
  row of the queue, on every page, all day. It is the first thing in the shell, off the top of the screen until
  focused, above the topbar's `z-index` — both numbers read out of the stylesheet by the test, which compares them.
- **A route change carries focus.** Pressing "Patients" left focus on that sidebar link: the next Tab walked through
  the sidebar of the new page, and a screen reader had no signal beyond the document title. Focus now moves to
  `<main>` on a change of path — not on the first render, and with `preventScroll`, because `ScrollToTop` owns the
  viewport.
- **The sidebar is a navigation landmark.** It was a `<div>` of links; the only `nav` in the workspace was the tab bar
  labelled "Primary". It is `<nav aria-label="Sections">` now, so there are two navigation landmarks with two distinct
  names — and `tests/sidebar-nav.test.mjs` asserts the element as well as the class, which is the stronger check it
  had been missing.
- **Recorded, with its limit:** `docs/UI-STANDARDS.md` §5.3 says plainly that `.app-main` mirroring `.main` is
  arithmetic and not a screenshot, and that a wrapper is exactly the change only a browser settles. The rendered pass
  should confirm no page changed height.

## [1.74.0] — 2026-12-02 · schema 46 (no migration)

**Two things the browser knew nothing about: where it was, and what language the paper is in.** Neither is visible on a
screenshot, which is why both survived every pass so far. No copy changed, no schema change, no dependency.

- **The tab names the screen.** `document.title` was never assigned in `src/` — every route in the product, including
  the booking link a patient is sent on WhatsApp, rendered a tab called *"myClinic — OPD Clinic Management Software"*.
  A desk with six tabs open had six identical labels, and a screen reader announces the document title on a view
  change, so arriving at Billing sounded exactly like arriving at Patients. The topbar already had the twelve page
  names; they now live in `src/lib/page-title.mjs` and the tab reads the same map: `Patients · Sunrise OPD`,
  `Book an appointment · Sunrise OPD`. The effect runs on the pathname and only writes when the value changed, so a
  poll or a save cannot rename the tab or re-announce it. `tests/page-title.test.mjs` freezes the words, walks every
  route the router can reach — which is how `/pricing` and the board spike were found — and asserts there is exactly
  one assignment to `document.title`.
- **The prescription says what language it is written in.** `.doc-page` carried no `lang`, so a Tamil directions
  column was announced by a screen reader with English phonetics and shaped as if it were Latin. It is
  `lang={documentLang(lang)}` now — one of `en · hi · mr · gu · bn · ta · te · kn · ml · pa`, which are already
  BCP-47 codes, and `en` for anything unrecognised. The English words that legitimately live inside a translated
  document say so where they appear: medicine names and the salt line (the screen has always said "Medicine names
  always stay in English"), the `#`/`Medicine`/`Qty` headings, and the English copy printed under a translated
  direction. The dose heading comes from the sheet and inherits. `tests/rx-document-lang.test.mjs` pins all of it.
- **Recorded:** `docs/UI-STANDARDS.md` §5.2 — the two rules, the test that enforces each, and the note that the
  language *chips* already carried `lang` while the printed sheet did not: the screen was thought about, the paper
  was not.

## [1.73.0] — 2026-12-02 · schema 46 (no migration)

**The type scale stopped being a suggestion.** Six steps were declared in `:root` and used by 15 declarations while
220 wrote their own number; 41 of those numbers were *exactly* a step, written by hand. They are tokens now, which is
identical arithmetic and a different future — change a step and every size that uses it moves. And the one size in the
product that was least defensible turned out to be the one a receptionist taps all day: the mobile tab bar, at 8.96px
at its floor and 10.5px on the phone most people hold.

- **41 literals became their step.** `0.75rem` → `var(--fs-tiny)`, `0.8125rem` → `--fs-small`, `0.875rem` →
  `--fs-body`, `1rem` → `--fs-card-title`, in both spellings (`0.875rem` and `.875rem` — a first pass that matched only
  `0.` missed nine of them). Every step is declared once and nothing re-declares one, so **nothing renders
  differently**; the difference is that the ramp is now the only way to write a step.
- **The tab bar reads at 12px.** `clamp(0.56rem, 2.7vw, 0.66rem)` was 8.96px at its floor, for a row of five short
  words tapped all day. The small size was not doing any work: at 320px each tab is 63px wide and `Patients` is 52px
  at 12px.
- **One size could never apply.** `.grid.kpi-compactable .kpi-value` declared `1.22rem` at ≤620px and `1.16rem
  !important` at ≤700px; the second applies wherever the first does and comes later, so the first was dead. Removed,
  and the `!important` — which must beat `fontSize` set inline on three screens — now says so in a comment.
- **The ratchet.** New `tests/type-scale.test.mjs`: no literal twin of a step; each step declared once; the nine px
  sizes are the platform ones and are named with reasons (root, compact density, the iOS zoom floor, the recharts
  axis, the DEMO banner, the one `!important`); the 66 remaining sizes under 12px are frozen by selector and value so
  they can only be retired, not added; and the tab bar's own width arithmetic, which has to pass before its size is
  raised again.
- **Corrected, not restated:** the audit's "67 declarations across 45 selectors" was a grep and over-counted — walking
  the stylesheet rule by rule (which is what the test does) gives **66 across 60**, and it also finds the one
  `clamp()` floor that was under the floor and is now gone.
- **Still owed:** the 66 frozen micro-sizes and the 35 inline `fontSize` props need a rendered pass and a screenshot
  each; that pass is named in `docs/UI-STANDARDS.md` §2.1 rather than implied away.

## [1.72.0] — 2026-12-02 · schema 46 (no migration)

**The four things a long name and a real sheet of paper do to a layout — all of them provable from the code, none of
them caught by a browser.** The prescription page was 24mm wider than the paper it prints on; an invoice total could
break in the middle of the number; the board's degree line could push a token down its card; and the token slip — the
one artefact that leaves the building — had its layout measured for the first time. No schema change, no dependency,
nothing a screen says has changed.

- **The page is not wider than the paper.** `@page` narrows an A4 to 186 × 271mm; `.print-page` was
  `width: 210mm !important`, so the right edge of every printed prescription — the page number, the signature — was
  outside the sheet, which Chrome clips without complaint. It is `100%` of the page box now. `tests/print-theme.test.mjs`
  parses `@page` and recomputes both axes.
- **The print canvas is white.** `@media print { html { background: #f4f7f6 } }` painted the app's screen background
  behind the document, which printed as a grey-green band wherever the white sheet did not reach — the "grey area below
  the footer" that had been recorded as pre-existing. Paper is white; the light palette underneath is unchanged.
- **An amount is one number.** `₹1,23,456.00` has three commas in it and a comma is a legal line break, so on a narrow
  sheet a lakh-scale total could split between `₹1,23,45` and `6.00`. The amount no longer shrinks or wraps; the label
  gives way instead, and the digits are tabular so a column of totals lines up.
- **A degree gets one line.** The board clamps a doctor's *name* to two lines on purpose — it is how somebody
  recognises their token — but the qualification under it could wrap without limit, and the card is
  `auto 1fr auto auto`, so a three-line specialty at 390px took its space from the token.
- **The token slip is measured.** New `tests/token-slip-layout.test.mjs` rebuilds every `<text>` run from the SVG with
  an Arial advance table, renders it with hostile data (a 26-capital clinic name, a 46-character address, ₹1,23,456, a
  four-digit token), and asserts nothing is printed outside the canvas and no two runs share a place. The QA note's
  recorded slip-header overlap does **not** reproduce — the name ends at 298px and the `TOKEN` label begins at 259px,
  kept apart only by their baselines, which nothing guarded until now. It is also the test that says a Devanagari or
  emoji name is clipped by graphemes rather than by code units.
- **Written down:** `docs/REDESIGN-QA.md` now distinguishes the paper defects that were actually addressed from the
  ones that only looked addressed, and `docs/DESIGN-REVIEW.md` §7 carries the arithmetic for both print findings.
- **Still owed:** one printed sheet, to confirm the layout looks as the arithmetic says it does.

## [1.71.0] — 2026-12-02 · schema 46 (no migration)

**The seven recommendations the audits left behind, done lowest complexity first, each pinned by a test that fails
without it.** `theme-color` now matches the top of the page instead of the brand; the board's token is sized by its own
card after the arithmetic showed it overflowing a 1440px laptop at four doctors; reduced motion became a dial instead of
a hammer; the phone layer became contract in `docs/UI-STANDARDS.md`; and the print surface turned out to be broken from
a dark screen — near-white text on white paper, in the column of a prescription a pharmacist reads most carefully. No
schema change, no new dependency, and nothing any screen says has changed.

- **The status bar is the colour of the top of the page.** `theme-color` was the brand teal above a white `.topbar`;
  it is `--surface` per scheme (`#ffffff` / `#171d20`) in `index.html` and `manifest.webmanifest`, whose
  `background_color` stays `--bg` because it paints the splash. `tests/phone-layer.test.mjs` reads both `--surface`
  values out of the stylesheet and requires the meta tags and the manifest to agree with them.
- **The board's token fits its card.** `clamp(2.6rem, 7vw, 6rem)` hit its 96px ceiling while a four-column card's
  content box was 293px at 1440×900 — `T-100` at 96px is about 312px, so the number overflowed its card. The card is
  now the query container (`container-type: inline-size`) and the token is `clamp(2.6rem, 20cqw, 6rem)`, with the
  `vw` clamp kept as the fallback. Nine digits at 1920 are 90px; a lone doctor's card still reaches 96px.
  `tests/board-contrast.test.mjs` recomputes the fit at five widths from the four parsed clamps.
- **Reduced motion is a dial.** One global rule became three declarations: colour and opacity still fade, everything
  that moves snaps to its end state, no animation loops past one frame.
- **Print has one palette.** `@media print` re-declared the dark tokens, so printing from a dark screen set `--muted`
  (#8ba09a) and `--text-2` (#c3d4cf) on white paper — 2.6:1 and 1.4:1 in the prescription's *how to take* column, its
  signature line and its footers — plus a black page canvas when the operating system was dark. Both are gone.
  `tests/print-theme.test.mjs` measures the contrast of every text token a printed document reads.
- **Two 11px literals joined the type scale.** `.record-menu-hint` (the sentence under "Delete patient") and
  `.brand-sub` (the clinic's own name) used `0.6875rem`, a size `--fs-*` did not have; both are `var(--fs-tiny)`.
  The workspace's remaining micro-type — 67 declarations, smallest 9.28px — is measured in
  `docs/INTERACTION-AUDIT.md` §2 and deliberately left for the rendered pass rather than swept blind.
- **Written down, not just done.** `DESIGN.md` §3 records that Inter stays and why; `docs/UI-STANDARDS.md` §5.1 is the
  phone layer as a twelve-row contract with the test that enforces each row; `docs/DESIGN-REVIEW.md` §7 and
  `docs/REDESIGN-QA.md` carry the print verdict and the annotation that supersedes their earlier dark-theme claim.
- **Still owed, and named:** the long-name fit at 390px, the rendered detector pass, a real screen reader, and paper
  for the two layout defects a printer is needed to judge.

## [1.70.0] — 2026-12-14 · schema 46 (no migration)

**The phone layer, the worst case, and the motion — audited against three of Emil Kowalski's design-engineering
skills.** `mobile-native`, `break-ui`, `review-animations`: the skills were read from source (nothing installed, no
hook), and the record is [`docs/INTERACTION-AUDIT.md`](docs/INTERACTION-AUDIT.md), including the two things refused
and the three that need real hardware. This is the second design pass on the product; the first
([`docs/DESIGN-REVIEW.md`](docs/DESIGN-REVIEW.md)) asked whether a screen does its job, this one asks whether it
behaves like software on the device it actually runs on.

The two that mattered, because neither is visible in a desktop browser or in device emulation:

- **36 `:hover` rules and not one gated.** Touch has no hover, so a browser fakes one and leaves it on after the tap:
  a tapped queue row stayed highlighted, a tapped card stayed pressed, two controls stayed nudged up 1px forever. All
  36 are now inside `@media (hover: hover) and (pointer: fine)`, written inline where each rule lives so the cascade
  order did not move.
- **Every field was 14px (13px in compact density).** iOS zooms the page when focus lands on a field under 16px and
  never zooms back, which for a receptionist means a cropped layout with the keyboard over it. Fields are 16px on a
  coarse pointer now, and desktop keeps its 14px. The fix is the font size, never `maximum-scale` — this app is read by
  people who need zoom.

Seven more on the platform layer: `-webkit-tap-highlight-color` was set on one selector and is now global (safe only
because every control has real press feedback); `user-select: none` was missing on controls, so a long-press selected a
button's label; the board's full-screen height used the one `100vh` left in the stylesheet; 13 `env(safe-area-inset-*)`
uses had no `0px` fallback, which inside a `calc()` turns the whole padding into zero; `overscroll-behavior` was on
`body` only; the viewport meta had no `interactive-widget=resizes-content`, so on Android the keyboard covered a
bottom-pinned field instead of moving it; and there was no `-webkit-text-size-adjust`, so iOS inflated text in
landscape.

**Worst-case data broke three things.** `initials()` took one UTF-16 unit per word, so an emoji-first name rendered as a
replacement glyph and a Devanagari vowel sign detached from its consonant; the honorific was treated as a first name, so
every doctor's avatar read `DA` for *Dr Anita Rao*; and the public booking page carried a fourth, inline copy of the
same code, so one person could be initialled differently on two screens. The library function now segments by grapheme
cluster, drops titles and suffixes, and the booking page imports it. On the board, a long doctor's name was cut with an
ellipsis nobody at four metres can ask about — it wraps to two lines now — and an empty room printed `T-—`, a token
prefix promising a number that was not there; it prints a bare dash.

**The motion earned its approval rather than needing one.** No `transition: all`, no `ease-in`, no `scale(0)`, no
animation of layout properties; the one animation over the 300ms budget (`.topbar`, 340ms, on every app open) is 260ms.
Toasts and modals use `opacity + translateY(10px) scale(0.985)` and are exempt from the scale-from-trigger rule; spinners
and the skeleton sheen are indicators, not transitions.

Two refusals, in writing: `theme-color` stays the brand colour rather than the white topbar behind the status bar, and
`prefers-reduced-motion` stays a global hammer rather than "gentler, not zero" — nothing here animates opacity to mean
something, so snapping is honest and per-rule exceptions would be more code than the thing they protect. Both are
yours to overrule.

New pins: `tests/phone-layer.test.mjs` (10) walks the stylesheet and fails on an ungated `:hover`, a `100vh`, an
`env()` without a fallback, `user-select` on `body`, a UI animation over 300ms, `ease-in`, `transition: all`, and any
route back to a 14px field. `tests/break-ui.test.mjs` (6) holds the worst-case table. Each was checked by reintroducing
the defect and watching it fail. No schema change, no new dependency.

Still owed to hardware: a real phone (does the page zoom on focus? does the highlight stick? does the tab bar move up
for the keyboard?), an installed PWA on the reception tablet, and the rendered detector pass listed in
`DESIGN-REVIEW.md` §7.

## [1.69.0] — 2026-12-14 · schema 46 (no migration)

**Stage D: three surfaces read the way a person reads them, and one sentence that was not true.** The first half of
the design work (1.67.1–1.68.0) made the detector a gate. This is the part a rule cannot do, because a rule knows a
shape and not a sentence. Recorded in full, with what was refused and what a browser still has to look at, in
[`docs/DESIGN-REVIEW.md`](docs/DESIGN-REVIEW.md).

The find that justified the pass: **the desk's waiting-room board accused a quiet queue of being broken.** It reset
its age on every change and, after ninety seconds with nothing new, printed in amber *"This screen has stopped
updating — ask at the desk."* — on the lounge television, in front of patients, in a clinic that was working perfectly.
The public board polls every 15 s, so silence there really is a fault; the desk's board is handed the queue the desk
is working from, so it now says `Numbers from 4 min ago · follows this desk` and never raises the alarm. The sentence
left the component and became `boardAgeNote()` in `src/lib/waiting-board.mjs`, so it is data and can be tested: six
hours of an unchanged queue must never produce the alarm.

- **The board, critiqued.** An idle card's token was `--wb-dim` at 50% opacity: **2.64:1** on the card, under the 3:1
  floor for large text, on the largest element in the column. Full strength is 5.93:1 and still reads as "nothing
  here". Every label was sized for a 1920px television — floors of 9.6px, 10.9px and 11.2px, which is what a 390px
  phone therefore got, on a page clinics send as a WhatsApp link; the floors are 12.8px now. The full-screen button,
  the only control a thumb presses, went from 34px to 40px. A changed token is `aria-live="polite"`, so a patient
  using a screen reader hears `T-12` once.
- **The booking page, audited and adapted.** The step heading said "Next 14 days" whatever the clinic's own horizon
  (`booking_horizon_days`) was; it now says the horizon it is showing. Confirming replaced the form and left focus on
  a button that no longer existed — each view now has a heading to land on and one effect moves focus when the view
  *changes*, not on first paint. The day strip stopped claiming to be a `tablist` with no panel to disclose (it is a
  group of toggle buttons, like the doctor cards). The chosen-slot summary is announced.
- **The queue, hardened.** The room-full refusal was two live regions holding the same sentence, so anyone listening
  heard it twice for one press; one is a live region, the other is for reading. Everything else — the empty queue,
  no tokens, the tokens in the room, the refresh control — already said the right thing.
- **The numbers-only rule is now a veto, not a preference.** `PRODUCT.md` invariant 11 says a design change may not
  change what a screen *says*. `tests/queue-room.test.mjs` renders the board server-side and fails on any word it
  prints that is not in a frozen list, re-renders it with a payload carrying a name, a phone, a reference and a reason
  and fails if any of them appear, and pins the board's column to nine keys so a field cannot quietly arrive.
  `tests/board-contrast.test.mjs` recomputes the contrast ratios, the 12.8px floor, the `clamp()` ranges and the
  control size from the stylesheet literals — the arithmetic an element rule would otherwise need a browser for.

Never run, by decision: `bolder`, `overdrive`, `delight`, the design hook, and live mode against `dist/` or the
deployed site's CSP. No schema change, no new dependency, no change to a clinical or billing write.

Still owed to a browser: the rendered detector pass (`detect http://localhost:5173 --viewport 1920x1080` and
`390x844`) — the block's flat tokens are now proven, an inherited colour or a label on a gradient's midpoint is not.

## [1.68.0] — 2026-12-14 · schema 46 (no migration)

**The design check is a gate now, not a habit.** Since 1.67.0 the slop detector has been run by hand — which means it
ran when someone remembered. `.github/workflows/design.yml` runs it on every push and every pull request, and three
things fail the build: **findings**, **a scan that could not run**, and **a waiver that waives nothing**.

- **One pin, one place.** The detector is not a dependency of this repository — its engine is a ~28 MB platform binary
  that would have to go through the dependency gate (safe-list, SBOM, notices, `npm audit`) to become one. So
  `scripts/design-check.mjs` holds the version (`IMPECCABLE_VERSION`), fetches it with `npx`, and runs it with
  `IMPECCABLE_OFFLINE=1` and `DO_NOT_TRACK=1`. The workflow runs that script rather than repeating the version, and
  `tests/design-ci.test.mjs` fails if a second hardcoded copy of it appears anywhere in the tree.
- **The gate is the exit code, not the transcript** — the same principle as `schema-pglite` and `paste-rehearsal`. A
  stale waiver is checked *first*, because a waiver that waives nothing will swallow the next real finding on the next
  line; that is a lie that accumulates.
- **The SARIF log annotates, and never fails the run.** `upload-sarif` runs with `if: always()`, so a failing scan still
  publishes its findings as code scanning alerts under `category: impeccable` — sitting beside CodeQL rather than
  replacing it — and with `continue-on-error`, because a repository with code scanning switched off must not turn the
  design gate red for a reason that has nothing to do with the design. The verdict step reads the detector's outcome
  and is what fails the job.
- **Locally:** `npm run design:check` and `npm run design:waivers`. They are deliberately *not* part of `npm run verify`,
  which must keep working with no network.

The detector still cannot see contrast or tiny text — those need a rendered page
(`npx impeccable@4.13.14 detect http://localhost:5173 --viewport 1920x1080`), which stays a manual pass, recorded in
`DESIGN.md` §8 and honest about being an undercount.

Tooling only: no schema change, no app change, no new dependency.

## [1.67.2] — 2026-12-14 · schema 46 (no migration, no app change)

**Two documents, so the next change starts from this app's intent instead of a plausible one.** `AGENTS.md` tells an
agent how to build here; it never said what the product *is* or what the visuals *are*, so both were reconstructed from
the code each time — sometimes getting a second visual language for their trouble.

- **[`PRODUCT.md`](PRODUCT.md)** — the product in one page: who uses it (owner, doctor, front desk, and a patient with
  no account at all), what each of them is doing, and the ten invariants a change may not break, each naming where it is
  pinned (server-confirmed writes, nothing clinical queued offline, numbers-never-identity on public screens, one live
  appointment a day, paise, tenant isolation, the UI never offering what the server refuses, secrets, the refusal
  sentence, additive schema blocks). Plus what the product deliberately is not, and the voice — with its examples
  quoted from the code rather than invented for the page.
- **[`DESIGN.md`](DESIGN.md)** — the visual system as declared in `src/styles.css`: the colour tables (brand ramp, field,
  lines, text, status, chart), the type steps and the one place Manrope is allowed, space/shape/density, the four card
  surfaces, the primitive kit and its variants, the icon rule, motion, print as a second language, and the waiting-room
  board's own dark scale with the reason it is dark. It also records the detector policy: fix, delete, or waive **in the
  code, on the line the detector reads** — and no design pass may change what a screen *says*.
- **Neither can drift.** `tests/design-docs.test.mjs` checks the documents against the code they describe: every token
  and every colour named must still exist in the stylesheet, every file referenced must exist, the roles must be the
  ones `permissions.js` allows, and the counts the documents assert ("exactly two waivers") are counted again. A design
  document that drifts is a confident second source of truth, which is worse than none.

Documentation only: no schema change, no behaviour change, no new dependency, no new tests of behaviour.

## [1.67.1] — 2026-12-14 · schema 46 (no migration)

**One visual fix, one deletion, two waivers you can read.** The waiting-room board shipped in 1.67.0 with a thin
coloured bar along the top edge of every doctor's card — the accent-border-on-a-rounded-card shape that makes an
interface look machine-made. A detector said so (impeccable's `border-accent-on-rounded`, run by hand, not added as a
dependency — see `IMPECCABLE-PLAN.md`), and it was right: at television size the bar competed with the token, which is
the whole point of the card. The doctor's colour now lives in a **10 px swatch beside the name**, and the card keeps a
single neutral border.

- The same run found the retired day board: `.slot`, `.slot.now`, `.slot.booked`, `button.slot:hover` and `.day-grid`
  were styled in `styles.css` and rendered by nothing — no component, no public HTML, no test. The finding sat on dead
  code, so the honest fix was to delete it (33 lines, including two responsive overrides and the mobile agenda built
  on it) rather than waive a rule over something that never drew. `DayBoard`'s live `week-grid` and the appointment
  slot pickers (`.slot-picker`, `.pub-slot`) are untouched.
- Two findings are **deliberate**, and are waived where the detector reads: a single-line
  `/* impeccable-disable-next-line <rule>: <reason> */` directly above the declaration. A notice's left bar is the
  aside marker (the tint alone is too quiet in daylight), and `Arial` in the invoice print sheet is there because
  Firefox's PDF writer drops glyph maps for some variable-font faces. `tests/design-waivers.test.mjs` pins both
  waivers — one line, a rule id, a reason, directly above the line — because a waiver written above a selector, or
  across three lines, reads as a waiver to a human and does nothing to the tool. That failure is silent, and it
  happened while writing this release.

No schema change, no behaviour change, no new dependency: the detector is run by hand and pinned by version, and its
findings are reviewable claims rather than a CI verdict.

## [1.67.0] — 2026-12-14 · schema 46 (§46)

**The waiting room, without the names.** The desk has always had a "Waiting-room display" — a small card, in a
dialog, showing the tokens called. It was meant for the lounge television, and it was the wrong shape for one: one
number in 2rem type, no doctor attached to it, and a footnote telling the receptionist to refresh the queue by hand.
This release makes it a board, and puts the same board on the booking link.

- **A board, built for a room.** Each doctor gets a column: the token in their room in type that fills the card, the
  tokens called next as chips, how many are still to arrive and how many have been seen. A clock, a full-screen
  button, and an age line that reads *"Numbers from 4 min ago · updates by itself"* — a board that has gone quiet
  says so instead of leaving yesterday's queue on the wall looking live.
- **The same board on the public link.** `/board/<clinic>` answers from `public_waiting_board(slug)` (schema 46) and
  renders exactly the numbers the desk sees: now serving, called next, done. The RPC selects no name, phone,
  reference or reason, so the board has nothing to leak even if a stranger opens it. A clinic with public booking
  switched off answers `found: false` rather than publishing a queue it has taken down, and a TV polling every 15 s
  stays well inside the 1200/hour the RPC allows per clinic.
- **No second way to book.** The board page has no button that writes: no book, no "take a token", not even a link
  back to the booking form. The booking page links *to* it, quietly, and that is the only direction.
- **One patient, one appointment a day.** `appointments_one_per_day` (schema 46) refuses a second live appointment
  for the same patient on the same day, naming the one already held — *"this patient already has token 05 at 10:00
  on 14 Dec — cancel that booking before making another"* — and the desk is told the same sentence before it writes,
  from the data it already holds. Cancelling the wrong booking and then booking the right one works in that order;
  moving a token through the day (checked in, called, completed, no-show) never trips it; and an operator recording a
  genuine same-day second visit can do so from the SQL editor, which no browser can imitate.

## [1.66.2] — 2026-12-14 · schema 45 (no migration)

**The offline & sync screen stops describing a version of the app that no longer exists.** Both of its sentences
were written when every clinical and billing write went through the outbox: *"Live clinical and billing actions are
temporarily disabled pending a safe server implementation"* and *"Live appointment, consultation and invoice changes
are temporarily disabled."* Since §36–§42 each of those writes is **confirmed by the server and refused offline
instead of queued**, so the screens were telling a clinic its app was broken while it was working exactly as designed.

- The sync centre now says what is true: *"Appointments, visits, bills, payments, attendance and licences are
  confirmed by the server — none of those is queued, so an offline attempt is refused rather than replayed later."*
- Settings → Sync says the same for the merge policy, and names the one queue that still needs a human: *"Work queued
  by a build older than 1.50.0 still needs manual reconciliation."* That queue is real — sealed work from an old
  build is still detected on boot — so the sentence stays, narrowed to the case it describes.
- A test in `tests/live-banners.test.mjs` — the file whose whole purpose is "what a live clinic is told, and whether
  it is still true" — pins both, so the copy cannot drift back.

Copy only: no schema change, no behaviour change. 1,254 tests, 35/35 contributing, build and pages green.

## [1.66.1] — 2026-12-14 · schema 45 (no migration)

**A visit can be billed from the consultations list again.** The button refused in a live clinic — *"Live billing is
temporarily disabled until safe server-confirmed billing is available"* — while the sentence that mattered had been
true since 1.50.0: `save_consultation()` raises the draft invoice in the visit's own transaction. The live branch was
already written under the refusal (`store.raiseVisitInvoice`), so it had never run.

- **The bill is the visit's own transaction, asked later.** The screen sends the visit id and `create_invoice: true`
  and nothing else; the database prices it from the appointment's kind and the **treating doctor's own fee**, numbers
  it from `clinic_counters` (`LATE/26-27/0001`), and links it to the appointment.
- **The chart cannot be damaged by billing it.** A payload that mentions only the visit leaves every clinical field
  as the doctor wrote it, and does not bump `rx_version` — asserted on a real PostgreSQL, because that is the failure
  that would have been silent.
- **Pressing it twice does not bill twice.** One invoice per appointment is the server's rule and now a check: the
  second press returns the first bill.
- **The refusal a front desk seat sees finally makes sense.** `save_consultation()` is the doctor's and the owner's
  function, so the desk was being told it could not "write clinical notes" at a bill. `describeVisitInvoiceError()`
  now says *"Only the treating doctor or a clinic owner can raise the bill from the visit. The front desk can raise it
  from Billing → New invoice"* — which is the door that actually exists for a desk seat (`save_invoice()`).
- The demo path keeps its own pricing checks, unchanged; the stale "Live billing remains disabled" tooltip on the
  queue and the paragraph in `docs/DURABILITY-REMEDIATION-STATUS.md` are corrected rather than left to mislead.
- Four new pgLite checks and three new unit tests.

1,253 tests, 35/35 contributing, schema-pglite, paste rehearsal, build and pages green.

## [1.66.0] — 2026-12-14 · schema 45 (no migration)

**A clinic that licenses itself can change its plan and record a renewal from the app again.** The three
owner actions — change plan, record renewal, start trial — have existed in the database since schema 18/33 and are
granted to `authenticated`. The app refused all three client-side, with *"temporarily disabled pending payment
verification and reconciliation"*, so the only way to renew was to ask the platform. Nothing had ever exercised the
permitted path, which is why the refusal survived this long.

- **The client half is three RPCs and no table write.** `src/lib/license-writes.mjs` calls `change_plan`,
  `renew_subscription` and `start_trial`; there is deliberately no `from('clinic_subscriptions')` in it. No browser
  can author a licence — schema 41 revoked the write and the guard trigger would refuse it anyway — so every change
  lands in `license_events` with an actor and a reference.
- **A renewal now makes the next save work immediately.** After any licence write the app re-reads the same plain
  row the write gate reads (`refreshServerGate()`), so a lapsed clinic that pays stops being read-only at once
  instead of after a reload — the reload was the bug the refusal was hiding.
- **A plan change touches no date, and the screen says so.** `change_plan` moves `.plan` and `.interval` and its
  toast reads *"the term is unchanged — record the payment with Record renewal"*, because a clinic told "renewed"
  discovers the lie at the end of the month.
- **Nothing is verified.** The reference is the clinic's own claim — UPI UTR, receipt number, bank reference, four
  characters or more, twelve months maximum — and the dialog and the toast both say *"nothing is charged here"*.
- **A bound clinic is still refused.** Once a platform subscription is bound, all three raise `license:managed` and
  the card shows "Check with the platform" instead, unchanged.
- **Refusals are said in words.** `licenseFailure()` turns the ones a person can act on into sentences — the
  seat-limit message names the count, the plan and the limit; the reference refusal says what a reference is — and
  keeps anything it does not recognise as the server's own words, because inventing a friendlier sentence for
  `JWT expired` sends an owner looking for a payment problem.
- **Proven, not assumed.** Nine pgLite checks now exercise the permitted path on a real PostgreSQL: an owner starts
  the trial, changes the plan, is audited; a read-only clinic renews with a reference and becomes writable; a
  front-desk seat is refused; a used trial cannot restart; a short reference and a thirteen-month renewal are
  refused; and an owner still cannot write the licence row directly. Thirteen unit tests pin what is sent.
- The old refusal is deleted from the store, the Subscription screen, Plan & data, and the four tests that pinned
  it now pin the contract instead.

1,251 tests, 35/35 contributing, schema-pglite with the new licensed-clinic checks, paste rehearsal, build and pages
green.

## [1.65.1] — 2026-12-14 · schema 45 (no migration)

**The migration is now tested the way it is applied.** `schema-pglite.mjs` proves the schema applies *from blank* —
which is not how a release reaches a project. A live database is already at some level and the owner pastes only the
new block into the SQL editor. §45's paste was rehearsed by hand once; a block that only worked on a blank database,
or that quietly needed a line added to an earlier block, would have been discovered by the owner.

- `scripts/qa/paste-rehearsal.mjs` splits `supabase/schema.sql` at its level markers, applies everything up to the
  second-to-last block (a project at level N-1), then applies **only** the last block, and asks whether the prefix
  landed where it should, the block lands on the level this client expects, the ledger records that level under a
  release no newer than this build, the block ends in `commit;` (a paste that does not commit has done nothing), and
  a second paste is a no-op.
- It caught itself being useless: with §45's ledger row removed it fails with *"the ledger records level 45… no row"*,
  which is the check doing its job rather than a regex passing.
- Generic by construction — it reads the newest level out of `schema.sql`, so it needs no editing per release.
- Wired into CI beside the blank-database gate, and into `npm run verify` as `qa:paste`. It skips cleanly where PGlite
  is not installed, like its sibling.
- No schema change, nothing new on screen: the database stays at 45 and nothing needs pasting.

## [1.65.0] — 2026-12-14 · schema 45

**The queue number, handed to the patient instead of waited for.** Online booking has always ended at a reference
and a time: a patient with a 10:00 appointment still had to arrive and ask the desk for a place in the queue. Schema
45 adds the one narrow door that closes that gap — `public_booking_token(ref, last4, client)`, granted to `anon`,
gated exactly as lookup is.

- **The number, and nothing around it.** Not how many people are ahead, not the wait, not who else is booked. Those
  are other patients' business. The answer is `T-04`, or the reason there is none.
- **The same series as the desk.** `max(token_no) + 1` for that doctor and day, taken under the same
  `pg_advisory_xact_lock(hashtext(doctor||day))` the desk path takes, so an online patient and a walk-in cannot be
  issued the same number. `next_token_no()` itself is not called: it authorises its caller as clinic staff, and this
  caller is a patient by design. The lock is what makes the number safe, not the function.
- **Today only.** The queue is today-shaped; a number handed out on Monday for Thursday would be a number the clinic
  has to keep in order across days it never planned for. Any other day answers `not_today` and issues nothing.
- **Idempotent.** Pressing twice returns the number the first press took, with `already: true`. A number is not
  something to hand out twice.
- **Refused where it should be**: `cancelled` for a cancelled booking, `read_only` when `clinic_can_write()` is false.
  A wrong reference and a wrong last-four get the identical `{"found": false}` — the same silence lookup gives, so
  the token door is not a second way to test whether a reference exists.
- Rate limits in the same shape as lookup: 10 an hour per reference, 20 per caller, 5 per pair.
- **Where it shows up**: the confirmation card right after booking, and the manage page when the patient opens the
  booking that morning. The button simply is not drawn on any other day.
- **Not in `public_book()`**, deliberately: the booking RPC would then have to hand out a number for a day that has
  not started, and the number's whole value is that it is today's.
- Nine pgLite checks cover the door: the wrong pair, the first claim, the second, the sixth press from one device
  (refused as a busy counter), another day, a cancelled booking, a read-only clinic, and that the function exists
  exactly once. Ten client tests, two of which grep the two screens for the wiring a silent break would be.
- **Rehearsed as a paste**, not just as a file: applied to a database holding only levels 0–44, §45 lands on 45,
  writes the ledger row `45 public-token 1.65.0`, grants `anon`, issues a number to a real booking, and skips itself
  on a second paste.

## [1.64.2] — 2026-12-14 · schema 44 (no migration)

**A refusal that was not the owner's fault, named as what it is.** This project signs user tokens **ES256**
(asymmetric). `Verify JWT (legacy secret)` on the function only validates HS256, so the gateway refused every
signed-in user — the owner included, from the app, permanently — with `UNAUTHORIZED_ASYMMETRIC_JWT`. Since 1.63.2 that
code fell into the generic branch and told them to *"sign in again"*, which cannot change a verification setting and
would have cost an afternoon.

- **`UNAUTHORIZED_ASYMMETRIC_JWT` now says what to switch off**: Edge Functions → `send-invite` → Settings →
  **Verify JWT off** (the function authenticates the caller itself), with copy-the-link named as the way through in
  the meantime. Real session failures keep the shorter *"Sign in again"* sentence.
- Both codes came off the live project on 2026-12-14: the same endpoint answered the **HS256 anon key** with the
  function's own `not_signed_in` and an **ES256 session** with `UNAUTHORIZED_ASYMMETRIC_JWT` — the contrast is what
  identified the cause.
- 1,227 tests.

## [1.64.1] — 2026-12-14 · schema 44 (no migration)

**The link with nowhere to go.** `#/join` is where an emailed invitation lands, and it only has a session when the
mail came from the mail server (Supabase Auth appends `?code=`, and the client exchanges it). A link handed out
before 1.63.0 — or one copy-pasted into WhatsApp — points at exactly that route with no session, and the screen said
*"This invitation link has already been used"* with one button: **Sign in**. For somebody who has never had an
account, that is a password they never chose and no way forward. They had to guess that `/signup?invite=` existed.

- **The screen now tells the two people apart.** With a token and a configured project it offers **Create my account
  and join** (to `#/signup?invite=<token>`, which already claims the seat on the way in), and keeps *I already have a
  password — sign in* for the genuine second visit.
- The invitation is untouched by looking: nothing is claimed, revoked or expired on this screen; `accept_invite()`
  still decides, and the token is carried across rather than re-derived.
- 1,227 tests.

## [1.64.0] — 2026-12-11 · schema 44

**An attempt is not a send.** Schema 43 counted *attempts* in `send_count`, the same column the five-send ceiling
reads. So a mail server that was not configured yet — exactly the state this project was in all day — burned an
invitation on five refusals that never reached anybody, and the sixth press said *"this invitation has been sent 5
times already"*. That sentence was false twice over: nothing was sent, and the invitation was now permanently
unsendable behind a message that lied about why.

- **`send_count` counts deliveries; `attempt_count` counts attempts.** The ceiling reads the first, the one-a-minute
  pause reads `last_attempt_at`. A refused attempt is still recorded, still shows on the row, and leaves the
  invitation sendable — because a clinic fixing its SMTP must not have to withdraw and re-create every invitation
  it tried in the meantime.
- **The pause applies to attempts.** Hammering a mail server that keeps refusing is precisely the loop the limit
  exists to stop, and 43's pause compared `sent_at`, which a failure never set — so failures were not paced at all.
- **The words changed with the meaning**: *"was attempted less than a minute ago"*, *"has been delivered five
  times"*. `inviteDeliveryNote` shows `Not delivered · 4 attempts`, never a count that mixes the two.
- **Schema 43 rows are backfilled conservatively** — 1 where a delivery was recorded, 0 where none ever was, which
  releases every invitation a broken mailer had locked. Neither value can overstate a delivery.
- **The function stays compatible with a database one level behind**: it reads `select *` and falls back to
  `send_count` where `attempt_count` is absent, so deploying 1.64.0 before pasting §44 does not 500.
- §44 in `supabase/schema.sql` (paste it), six new pgLite checks, 1,226 tests.

## [1.63.2] — 2026-12-11 · schema 43 (no migration)

**The platform's refusal, in the owner's language.** `send-invite` is deployed, so the gateway is now the first
thing a call can meet: with *Verify JWT* left on, a session that expired between loading the page and pressing
Send is answered `UNAUTHORIZED_NO_AUTH_HEADER` / `InvalidJWT` — before the function runs. The app appended that to
*"the invitation was not sent"*, which names nothing actionable.

- `describeInviteSendError` maps `UNAUTHORIZED…` codes and *missing authorization header / invalid jwt / token has
  expired* to **"Sign in again, then send the invitation."** — the same sentence the function gives for
  `not_signed_in`, because it is the same situation.
- The codes are taken from the live project: a call with no `Authorization` header answered
  `{"code":"UNAUTHORIZED_NO_AUTH_HEADER","message":"Missing authorization header"}` on 2026-12-11.
- 1,226 tests, three new refusal cases inside the existing one.

## [1.63.1] — 2026-12-11 · schema 43 (no migration)

**The same function, deployed from the dashboard.** No CLI, no Deno install, no workspace — the owner pastes it into
the Edge Functions editor and presses Deploy.

- `send-invite` is confirmed paste-ready: **one file**, one remote import (`esm.sh`, pinned), `Deno.serve` at the
  top level, no relative imports and nothing from `_shared`. Its header now says so, and names both routes.
- **`Verify JWT` off** is documented as the setting: the function authenticates the caller itself with the caller's
  own token and refuses with its own sentence, so the app never reads the gateway's *"Missing authorization
  header"* instead. Secrets are project-wide, so `MYCLINIC_SITE_URL` is already there.
- A test keeps every function to a single file with a complete handler — the failure mode it prevents (a helper
  split that pastes as an unresolvable import) would show up only on the deployed copy.
- `FUNCTION_VERSION` 1.63.1, so a refusal is still attributable to a build.
- 1,226 tests.

## [1.63.0] — 2026-12-11 · schema 43 (no migration)

**An invitation you send yourself.** The owner's instruction was plain: no Edge Function, so no Deno deploy — and
an invitation must still reach a doctor. It can: the database creates it, and the link is the delivery.

- **Creating an invitation puts the link in your hand.** The modal no longer closes and emails on the way out; it
  opens the message in full with **Copy link** and **WhatsApp** (a `wa.me` share — you pick the chat and press send
  there), the server's own expiry date, and the reminder that the person sets their own password.
- **Emailing became optional instead of automatic.** Until this release `sendInvite()` called the mail function
  every time, so a project that had not deployed it answered with a refusal and left the owner holding a row
  instead of a link. *Send by email* is now one item in the row's ⋯ menu, labelled for what it needs.
- **The dead end is named.** A new account created from an invitation with no mail server used to be told "we sent
  a confirmation link" that could never arrive. It now says the clinic has not set up email, and names the one
  setting — **Authentication → Providers → Email → Confirm email off** — after which signing up signs you in and
  `accept_invite()` grants the seat.
- Row column: `Not emailed — link only`, which is a fact about invitations sent by hand, not a failure.
- `docs/SUPABASE-SETUP.md`: "Invitations without a mail server" is the default path; SMTP and the function are
  documented as optional, with the cost stated (no *Forgot password* mail until SMTP exists).
- 1,222 tests.

## [1.62.3] — 2026-12-11 · schema 43 (no migration)

**A missing tool is not a type error.** `npm run deploy:function` type-checks first, which is right — but on
Windows `npx --yes deno@2 check` can fail before Deno runs at all ("The system cannot find the path specified"),
and the script reported that as the function failing its check. Deno was never installed; the code was fine; the
deploy was abandoned for the wrong reason.

- **The check probes first**: `deno` on PATH, then `npx deno@2`, and if neither answers it says the check is being
  *skipped, not passed* — naming the PowerShell install line and the CI step that does check it. Output that means
  "no such command" is treated as a missing tool; a real `TSxxxx [ERROR]` still stops the deploy.
- **The command it prints is literal**: the `MYCLINIC_SITE_URL` line now carries this project's own site
  URL (read from `package.json` `homepage`) and the actual project ref, and `secrets set` uses `--remote=<ref>`,
  the flag CLI 3.x accepts, instead of the one it deprecates.
- 1,216 tests.

## [1.62.2] — 2026-12-10 · schema 43 (no migration)

**A second function, and a gate that only knew about the first.** `send-invite` shipped in 1.62.0 and CI would not
have type-checked it: the workflow named `sync-clinic-license/index.ts` by hand, and the import/version tests read
that one file. A function deployed from source with no type-check is how a `BufferSource` bug reached a deploy once
already.

- **CI discovers the functions**: `supabase/functions/*/index.ts`, each `deno check`ed with the same per-file
  retry for esm.sh outages, and the Deno cache key now hashes all of them.
- **The tests discover them too**: every remote import in every function must be a full, exactly-pinned module URL,
  and every function that declares `FUNCTION_VERSION` must not run ahead of the app and must have a CHANGELOG entry.
  `license-sync` predates the header and is skipped by name-free design, not by an allowlist.
- 1,212 tests.

## [1.62.1] — 2026-12-10 · schema 43 (no migration)

**The refusal an undeployed function actually produces.** 1.62.0 shipped the invitation email, and the app's
sentence for "the function is not there" was written against a guess: the Supabase gateway answers a POST to an
undeployed function with `404` and `{ "code": "NOT_FOUND", "message": "Requested function was not found" }`, which
the first version turned into *"Requested function was not found — the invitation was not sent"*. True, and useless.

- `describeInviteSendError` now recognises the gateway's `NOT_FOUND` and says the thing that fixes it: the
  function is not deployed, here is the command, and copy-the-link still works.
- The test pins the real body, taken from the live project on 2026-12-11, so the next gateway wording change fails
  a test rather than a front desk.

Nothing else changed: same schema, same bundle behaviour, 1,209 tests.

## [1.62.0] — 2026-12-10 · schema 43

**An invitation that arrives.** Schema 40 made an invitation a row the database owns, and left the sending to the
owner: copy the link, paste it into WhatsApp or mail, hope. The Team screen could not tell an invitation that was
emailed from one that was merely copied, because nothing recorded a delivery — so a seat the clinic believed was
filled and a doctor who never heard from it looked identical.

- **`send-invite` is an Edge Function**, because mail needs a credential and a credential cannot live in a
  browser. It verifies the caller's own JWT, refuses anyone who is not the owner of that clinic, and posts a
  Supabase Auth invitation through the project's SMTP. The browser sees a row or a sentence — never a key, the
  token, or the mail server's raw answer.
- **`record_invite_delivery()` (schema 43)** writes `sent_at`, `send_count` and `last_send_error`, `service_role`
  only. So "sent" is a fact about a delivery rather than a claim about a button press. It refuses an accepted or
  expired invitation, caps an invitation at five attempts, and holds a minute between them — a broken mail
  configuration ends in a sentence the owner reads, not a loop against the clinic's sender.
- **The Team screen sends on create**, shows `Sent 4:10 pm` / `Last attempt failed` / `Not sent yet` on every
  pending invitation, and offers *Send by email again*. A refusal is said at the control that was pressed, and it
  says the fallback in the same breath.
- **`/join` is where the emailed link lands.** Supabase's invite creates the account and confirms the address, so
  the person arrives able to be a member and unable to sign in again — this page gives the account a password and
  claims the seat with it. A used link says to sign in, not to create a clinic of their own.
- **The first real refusal is named.** Supabase's built-in sender delivers only to members of your Supabase
  organisation, at 2 messages an hour, so an invitation to a doctor's own address fails with *email address not
  authorized*. That refusal is mapped to the sentence that names the fix: Authentication → Emails → SMTP Settings.
  A Gmail app password is enough; no domain and no new vendor are required.
- **`npm run deploy:function -- <ref> send-invite`** deploys it, with the same CLI footgun handling that script
  already had.

What the owner must do once: paste `supabase/schema.sql` (this carries 42 and 43), deploy the function, set
`MYCLINIC_SITE_URL`, and configure custom SMTP. Until the SMTP is configured the button refuses in words that say
exactly that, and copy-the-link still works.

The suite is 1,209 tests; `schema-pglite` gains seven assertions for §43 — a seat cannot write the record, a
delivery stamps it, a refusal records the reason without pretending, and the three limits hold.

## [1.61.0] — 2026-12-10 · schema 42

**The queue is server-confirmed.** Called in, arrived, completed and no-show were the last buttons in the app that
wrote through the browser's own queue. Since 1.49.0 a live clinic could issue a token and could not mark the patient
standing in front of it: the press went to a guarded table, was refused, and the desk was told "the server does not
confirm that write yet". That sentence is gone, because the write exists.

- **`set_appointment_status()` (schema 42) is the door.** The desk sends the state it means and the state it was
  looking at; the database locks the row `for update`, checks that the token is today's and in this clinic, checks
  the clinic's licence, and decides whether the move is one that can be made from where the row actually is.
- **A state machine, not a patch.** `booked → checked-in → in-consult → completed`, with `no-show`/`cancelled` where
  they are legal and `no-show → checked-in` for the reinstatement a front desk needs most. `completed` and
  `cancelled` are final — they are what the day's numbers are made of. The client's menu is a rendering of this
  table (`QUEUE_TRANSITIONS`), never the authority over it, and a test reads both copies so they cannot drift.
- **Two desks, one truth.** `p_expected` makes a stale board a refusal instead of an overwrite, and the advisory
  lock is the same per-doctor/per-day key `book_appointment()` takes, so a booking and a call-in serialize.
- **The room limit is the database's.** `queue_room_limit()` returns 2 — the number `ROOM_LIMIT` in `queue.mjs`
  already encoded — and the count is taken under that lock, so two desks cannot call three patients in because each
  saw one free seat.
- **A double-tap is a success.** Asking for the state the row is already in changes nothing and says so; a front desk
  pressing a button twice on a slow phone is not an error message.
- **Lateness is recorded, not recomputed.** `p_late` and a reinstatement write the same `[Arrived late HH:MM]`
  marker `token-policy.mjs` renders; a server clock in another time zone never relabels a patient.
- **Four screens moved onto it**: the queue board, the token slip's arrive/arrive-late actions, the dashboard's
  check-in, and the demo workspace (which keeps the shape of the state machine and says so). Each refusal is stated
  under the control that was pressed; there is no banner.
- **The guarded path stays guarded, its words do not lie.** `appointments` remains in `GUARDED_FINAL_TABLES` as a
  belt on a call site that is no longer there, and the message it produces no longer claims a feature is missing.

Nothing changed in `clinic_can_write()`, `license_state()`, `plan_seat_limit()`, `apply_keyless_grant()` or the
licence guard. Schema 42 is one additive migration: one function, one constant, four grants, a `schema_migrations`
row. The suite is 1,199 tests; `schema-pglite` gains 18 assertions that hold the database to the state machine,
including the room limit and the read-only licence.

## [1.60.1] — 2026-12-10 · schema 41 (no migration)

**The deploy gate failed a correct build.** 1.60.0 added a bundle check that greps `dist/assets` for
`service_role` and `sb_secret`. Both strings are in a *good* bundle, for three legitimate reasons: `src/lib/supabase.js`
refuses such a key at load time, the sign-in help names it when telling an owner never to paste one, and the Supabase
SDK checks its prefix. So the Pages job went red on a build where nothing was wrong, and the live site stayed on
1.59.3.

- **The key check now tests the value being inlined**, which is the thing that can actually be fatal — a `VITE_` value
  is published to every visitor. `scripts/qa/build-key-check.mjs` refuses `sb_secret_`/`sbp_` prefixes and decodes a
  legacy JWT to read its `role`, which is the only way to catch a service key in the old format.
- **The bundle checks look for strings whose presence is unambiguous**: a literal secret-shaped key
  (`sb_secret_[A-Za-z0-9_-]{8,}`), and the identifiers of the deleted client module
  (`CENTRAL_SEAL_PEPPER|sealLease|openLease|probeCentralReadiness`). The bare word `pepper` is out of the check — the
  changelog quotes it when describing what was removed, and a gate that fires on prose is a gate people learn to
  ignore.
- **The rule has tests**, in `tests/build-guards.test.mjs`: publishable keys pass, secret prefixes and
  `role: service_role` JWTs fail, an unreadable JWT fails closed, and neither of 1.60.0's two bad patterns may
  return. The whole step was also run end to end locally against a real build, in both directions.

Nothing about the app changed: 1.60.0's licence work is unaffected, and 1.60.1 exists only so the deploy can go
green.

## [1.60.0] — 2026-12-10 · schema 41 (no migration)

**The browser stops having an opinion about the licence.** The database half shipped in 1.59.0: no write to
`clinic_subscriptions`, a `BEFORE UPDATE` guard that only moves downward, and four doors. This is the other half —
1,129 lines deleted, and a card that reads the clinic's own row.

- **`src/lib/central-sync.mjs` is gone**, with `CENTRAL_SEAL_PEPPER`, `sealLease`/`openLease`,
  `probeCentralReadiness`, `centralSubscriptionRow` and the sealed localStorage cache. It fetched a verdict, verified
  it with a pepper, and outranked the row the database enforces — a second authority inside a file anybody can
  download and read. Hiding it better was never the fix; deleting it is.
- **A check is one RPC.** *Check with the platform* calls `request_license_refresh()`, which queues a row the
  scheduled `license-sync` function picks up. The answer arrives the way every other licence fact does: written into
  `clinic_subscriptions` by the server, read back by `license_state()`. Nothing secret is sent, so there is nothing
  for a browser to verify.
- **The card reads the row**: plan, tier (translated by the plan vocabulary, never printed raw), the platform
  subscription id, and *last confirmed* from `authority.synced_at`. When the platform cannot be reached the card says
  so and keeps showing the clinic's own record — the decided wording, now backed by the schema instead of a lease.
- **`resolveLicense({ subscription, now })`** no longer has a `central` branch, and `assertPlanIsLocal`,
  `CENTRAL_UNAVAILABLE_SUBSCRIPTION` and the "managed centrally" refusal are deleted with it. Silence is the row, not
  a read-only plan the browser invented.
- **CSP admits one origin.** The policy used to name the platform's project because the bundle called it; a future
  direct call now fails in the browser instead of working quietly.
- **`license.mjs` publishes what the database already returns**: the `authority` block (normalised from both the RPC's
  nested object and the table's `authority_*` columns) and `sync_requested_at`.
- **CI fails the deploy if `pepper` ever reaches `dist/assets`**, alongside the existing privileged-key check, and the
  two `VITE_CENTRAL_*` repo variables are no longer read by any build.

Kept on purpose: `src/lib/central-codes.mjs` — the refusal vocabulary and one sentence each, which the cross-repo
contract test checks and a support call can quote. It is documentation with a type; no screen makes a decision from
it. The changelog in `version.js` also still names the retired path, because history that deletes itself is not
history.

`tests/no-client-authority.test.mjs` pins the rule: no client file fetches, verifies or seals a platform answer, no
module holds a pepper or computes an HMAC, the licence comes from the row, and the pipeline refuses a bundle that
contains either.

## [1.59.3] — 2026-12-10 · schema 41 (no migration)

**Switching tabs is not a reason to lose the clinic.** Reported as "the app reloads every time I switch tab", and
the description gave it away: the last screen came back behind a white splash reading *"Opening your clinic…"*.
Nothing calls `location.reload()` on focus — the app was throwing the workspace away and fetching it again.

- **A refreshed token was treated as a new person.** Supabase re-issues the access token when a tab comes forward
  and hands back a new object; the auth listener put it straight into state, everything keyed on `session` re-ran,
  and the loader cleared `ready` — the flag `DataGate` renders the splash for. `nextSession()` keeps the object we
  already hold when the principal is unchanged, so React bails out and nothing downstream runs. Safe because no
  screen reads `access_token` out of React state; the client carries the token itself.
- **A reload for a clinic already on screen no longer blanks it.** Even if something else re-runs the loader, it
  now refreshes in place: only a first load *for a principal* may show the splash (`bootPlan()` decides).
- **A cold start shows this device's snapshot first.** The encrypted, scoped, TTL'd snapshot was already trusted
  enough to rescue an offline boot, but only inside the `catch` branch — so a slow line or a discarded tab still
  watched a white screen. `useWarmStart()` puts it up in milliseconds and the live load replaces it quietly.
- **Refresh refreshes.** The button (and the queue's new one) updates the screen you are reading instead of
  unmounting it.

`tests/tab-switch.test.mjs` covers the identity rule, both ends of the splash guard, the warm start and its
"held, not depended on" callbacks, and that no visibility handler anywhere reloads the document.

## [1.59.2] — 2026-12-10 · schema 41 (no migration)

**No banner on the queue, and a refusal that names the button you pressed.** 1.59.1 corrected the queue banner's
wording; the correction was not the fix. A standing strip above the day's work is the thing that had to go.

- **The banner is gone.** What it carried that was useful — *refresh* — is now a **Refresh** control in the queue's
  own header, which is where a person looks for it, and it is not amber. The page had no other refresh affordance,
  which is why the strip had grown one.
- **The refusal speaks at the point of the action.** Pressing *called in*, *arrived*, *completed* or *no-show* in a
  live clinic still cannot be saved, and now says so in the toast, naming the action rather than the state of the
  project.
- **And it stops listing features that were fixed.** The old message read *"This live clinical, billing,
  patient-record, staff or clinic-settings action is temporarily disabled"* — five of those six gained a
  server-confirmed path between 1.56.0 and 1.58.0, so the one sentence a person saw when a write failed described a
  build from four releases ago. Per-table now: the queue names the four attendance actions and says what still
  works; everything else says what did not happen and that nothing was queued.

`tests/live-banners.test.mjs` holds all of it: no banner on the queue, no `--warn-bg` strip on the page, the refresh
in the header, and the refusal wording pinned to the actions it refuses.

## [1.59.1] — 2026-12-10 · schema 41 (no migration)

**The warnings now say what is true.** A patch release with no schema change, because all three findings were
sentences, and one of them was telling the desk that a thing they use every day was switched off.

- **Settings: the standing notice is gone.** Since 1.56.0 every tab carried a notice, drawn in the warning colour,
  explaining that the server saves settings, branches, staff and invitations. Every word was true — and a warning
  about normal operation is a lie of tone. It is the same mistake the yellow strip made in the other direction,
  and it retires for the same reason. `SettingsShell` no longer takes a `notice` prop at all.
- **The queue banner was wrong.** It said *"Live token and status changes remain disabled"*. Tokens have been
  issued by `issue_token_confirmed()` since 1.48.0 (schema 30) — the desk has been using that path for eleven
  releases under a banner denying it. What is actually refused is the attendance half: called in, arrived,
  completed, no-show go through the queue-backed path, and `appointments` is a guarded table. The banner now says
  that, and keeps the one true part of the old sentence: there is no live push, so another device sees a token
  when it refreshes.
- **Follow-ups: the admonition moved to the controls.** Reminder actions really are refused in a live clinic, so
  the refusal guard, the disabled menu items and the row-level reason all stay. The permanent amber strip above
  the list is gone — it repeated on every visit what each refused control already says where it is pressed.
- **"The reminder log needs schema 7"** now reads *"The reminder log is missing from this database"*. The check
  was always "are these tables readable"; the number in it was from a release two years and thirty-four schema
  levels ago, and would have sent anyone who saw it to look for the wrong thing.

`tests/live-banners.test.mjs` pins all three: the queue may not claim token issuance is disabled while
`TokenForm` calls `store.issueToken()`, no live screen may carry a standing warning about healthy operation, and
no schema warning may pin an ancient level.

## [1.59.0] — 2026-12-10 · schema 41

**One licence authority, and it is not the browser.** §18 already had the right door — `apply_authority_license()`
is `service_role` only, and a bound clinic cannot renew, change plan or restore a trial locally. What it never had
was a floor under that door: `authenticated` could still write `clinic_subscriptions` directly (the owner write
policy was live and nothing had revoked the grant), a verdict could raise a licence as freely as lower it, and a
captured one could be replayed after a renewal. On top of that the newer keyless path put a pepper, a seal and a
second opinion in the browser bundle.

- **No browser write at all.** `insert`, `update` and `delete` on `clinic_subscriptions` are revoked from `anon`
  and `authenticated`, and the `clinic_subscriptions_owner_write` policy is dropped. The staff **read** policy
  stays, because the banner renders from it. The owner-facing RPCs were always the polite path; they are now the
  only one.
- **A `BEFORE UPDATE` trigger with three named writers.** The writer is a transaction-local marker set by the
  function doing the writing — never by a browser, which cannot run SQL and has no grant:
  - `authority` — the sync function's verdict. **Downward only**, plus its own bookkeeping columns. It cannot
    rebind a bound clinic, and a capability older than the one already applied is refused, so a captured answer
    replayed after a renewal cannot put a paying clinic into read-only.
  - `clinic` — a signed-in person acting through `change_plan`, `renew_subscription` or `start_trial`. Refused
    with `license:managed` once an authority is bound, which is §18's rule stated a second time where it cannot
    be edited away.
  - `admin` — the SQL editor, a migration, a service-role script. Allowed, and recorded in `license_events` with
    the before and after, because an unaudited licence change is how the last two disputes started.
- **Up needs a receipt.** `apply_keyless_grant()` is the only upward door: `service_role` only, one single-use
  receipt in `authority_grants` (unique nonce, 30-minute window), spent in the same transaction that raises the
  licence. It refuses a self-hosted clinic, and a second use of the same receipt is refused in words. A browser
  cannot mint a receipt, so a browser cannot award itself a plan.
- **"Check now" is a row, not a fetch.** `request_license_refresh()` queues the check (owner only, one a minute),
  `license_sync_due()` tells the Edge Function who to ask Central about, and `mark_license_refresh_served()`
  closes it. The browser never sees Central's payload, its secret or its signature — that is what removes the
  pepper from the bundle.
- **`license_state()` keeps every key it published** — including the `authority` block — and adds
  `sync_requested_at`. `clinic_can_write()` and `plan_seat_limit()` are untouched, so no screen needs rewriting.

**Fail-open is preserved.** An outage leaves the row exactly as it was; a clinic keeps writing on the last
confirmed licence and the screen says when that was. The row decides, not the network.

## [1.58.0] — 2026-12-10 · schema 40

**The last refusal is gone: an invitation is sent by the server.** Row 7 of the rollout finished the roster and
branches; what stayed refused was the invitation — and two screens said a seat added with an email "is claimed
when they sign in". That was not true. `accept_invite()` needs a row in `public.invites`, nothing in the app
wrote one, and a doctor added that way signed in to an empty workspace and was quietly offered a clinic of
their own: two clinics, one of them empty. `invite_staff()` answers instead:

- **the owner invites**, with a role — `doctor` or `frontdesk`. `owner` is refused: a clinic has one, and
  `create_clinic()` built it;
- **a pending invitation holds a seat.** The plan's limit counts the people who are coming as well as the people
  who have arrived, so an owner cannot invite three doctors onto a plan that includes one and find out at the
  door, with the person standing in it: *"the solo plan includes 1 frontdesk seat(s), and 1 are already taken by
  staff or invitations - withdraw an invitation, or move to a bigger plan"*;
- **one pending invitation per address**, and an address that already holds a seat is refused — that person is
  edited on the roster, not invited twice;
- **the token, the 14-day expiry and the invited-by are the database's.** A payload that names them is refused,
  not quietly stripped, so no build can invent a link;
- **the branch is chosen or defaulted** by `ensure_default_branch()`, and a branch that is not an active one of
  this clinic is refused;
- **withdrawing marks the invitation** (`revoked_at`) instead of deleting the row: the token stops working and
  the fact that it was sent and withdrawn stays. An accepted invitation cannot be withdrawn — *"deactivate the
  seat instead"*;
- **`accept_invite()` ignores a withdrawn invitation** and keeps every rule it had: a confirmed address, the seat
  limit under it (`seat_guard`), the branch assignment, `default_clinic_id`;
- **`insert/update/delete` on `public.invites` is revoked** from every seat, and the legacy
  `invite_staff(uuid,text,text,text)` and `invite_staff(uuid,text,text,text,uuid)` overloads are **dropped** —
  an overload that skips the seat limit is a door, and PostgREST would still have offered it.

**The screens now say what is true.** Settings and Team described the invitation as unfinished and claimed the
seat would be picked up at sign-in; both now describe what actually happens — the invitation holds a seat, can be
withdrawn until it is accepted, and is claimed when the person opens the link and signs in. Signup no longer
turns away an invitation link, and Onboarding's invitation warning now says what to do rather than that joining
is paused.

**One freeze found and lifted.** The Team screen only showed its add/edit controls in the demo workspace — a
leftover from when live writes were paused — so a live clinic could read its roster and change nothing, under a
banner promising that the server saved it. The buttons are back; `save_staff()` was always the authority.

## [1.57.0] — 2026-12-10 · schema 39

**The roster is saved by the server.** Row 7 of the rollout, staff half — and with it, branches. The seat rules
were already in Postgres (`staff_guard`, `seat_guard`, one owner per clinic), but the write was still a browser
POST to `public.staff`, so the rules answered whatever build happened to send. `save_staff()` answers:

- **the owner writes**; a member may still change **their own** name, phone, colour, specialty, qualification and
  registration number — and nothing else, which is the six fields the server allows;
- **`role` is never `owner`**: a clinic has one, `create_clinic()` built it, and transferring it is a separate
  act. A payload that asks for a second owner is refused, not quietly demoted;
- **the owner's own seat is not edited from the roster** — it is the account screen, a different row;
- **a doctor's hours must sit inside the clinic's** — `sessions_cover()`, applied where the hours are written
  instead of where they are used, with the legacy `day_start`/`day_end` pair *derived* from them;
- **the seat limit is refused in words** — *"the solo plan includes 1 frontdesk seat(s) and they are all in use
  — deactivate someone, or move to a bigger plan"* — and `seat_guard()` remains as the second lock under it;
- **branches come from `set_staff_branches()`** in the same transaction: one branch for anyone who is not an
  owner, an old assignment retired rather than deleted;
- **`expected_updated_at` is honoured**, so a roster changed on another device is a refusal, not an overwrite;
- **replay is a lookup**; `insert/update/delete on public.staff` is revoked from `authenticated` and the four
  staff policies are dropped. `create_clinic()` and `accept_invite()` are `security definer` and keep working.

**Branches are live too.** `create_branch()` and `set_staff_branches()` already existed and already owned their
rules — the plan's branch cap, the code, the owner's automatic assignment. Only the client refused them; it no
longer does, and the cap message now comes from the function that enforces it.

`Team.jsx` loses its payload builder to `src/lib/staff-write.mjs` (`buildStaffPayload`, `staffPayload`,
`canManageStaff`, the refusal wording), so the demo and live paths cannot disagree about a fee or an hour.
PGlite proves 21 things: a new seat and its branch, hours outside the clinic refused, a second owner refused,
the front desk refused, a member's own phone allowed and their own promotion refused, the owner's seat refused,
deactivation, three branches with two refused for a doctor and one landing, the solo-plan seat limit, replay,
the audit row, and the direct insert and update denied.

**Still refused:** invitations — the last of the seven rows, and the only pause left on the Settings screen.
**Paste `supabase/schema.sql`.**

## [1.56.0] — 2026-12-10 · schema 38

**Clinic settings are saved by the server.** Row 7 of the rollout, settings half. The clinic row was the last
table the app updated directly — the screen posted every column it held and PostgREST checked the table's
`not null`s. That cannot answer the questions a clinic actually asks, so `save_clinic_settings()` does:

- **owner only** — `has_role(clinic, array['owner'])`, not a policy a second device can race;
- **the version you read travels with the change** (`expected_updated_at`), so two owners editing at once
  means the second is told to *reload and review*, not that the first was silently overwritten;
- **every value is checked before it is cast** — fees as whole paise, the 3–45 day follow-up window, one or
  two non-overlapping sessions with the legacy open/close pair *derived* from them, weekday numbers, real
  closed dates, the 15-character GSTIN shape, 0–28% tax, a UPI VPA, a logo data URL under the size the bill
  can hold — so a typo comes back as a sentence and not a `22P02`;
- **the invoice prefix is frozen once a bill has been issued under it**; changing it would split one series
  into two shapes that sort apart in an export;
- **the booking address keeps its proven function** — `set_clinic_slug()` runs inside the same transaction,
  so an address another clinic answers on is stepped around, not taken, and a save cannot half-apply;
- **replay is a lookup**: one `write_requests` row per request id, so a retry cannot save twice.

`insert, update, delete on public.clinics` are revoked from `anon` and `authenticated`, and the old
`clinics_owner_write` policy is dropped — `create_clinic()` and `set_clinic_slug()` are `security definer`
and keep working, a browser holding the anon key no longer can. A read-only (lapsed) licence can still save
settings, which is the behaviour the screen already chose: a lapsed clinic has to be able to fix its address.

`Settings.jsx` drops 32 lines into `src/lib/settings-write.mjs` (`buildClinicPatch`, `clinicSettingsPayload`,
`canEditSettings`, the refusal wording) and now calls `store.saveClinicSettings(...)` live; demo keeps
`updateNow()` because its hours-vs-appointments check lives in the provider. Proven in PGlite: 22 new checks
(196 ✓ total) — fixed *and* frozen prefix, stale version, a payload with one bad value writing none of it,
the stepped-around slug, replay, the audit row naming the columns that moved, and the front desk and doctor
refused.

**Still refused:** staff and branches — row 7's other half, and the last of the seven. **Paste `supabase/schema.sql`.**

## [1.55.1] — 2026-12-10 · schema 37

**The safety strip retires.** It has carried one job since 1.46: name the writes that are still refused, so
nobody mistakes a working screen for a working bill. Schema 37 put the last of those behind the server, so the
strip has nothing left to name — and a strip that keeps saying *do not use this build for billing* while every
billing write is server-confirmed teaches people to ignore it. The owner's call, and the right one: remove it.

What it was pointing at is untouched:

- `GUARDED_FINAL_TABLES` in `src/lib/offline.js` still refuses a queued write to `invoices`, `staff`, `clinics`
  and the rest — the assertion moved from the banner's wording to that line;
- `revoke insert, update, delete on public.invoices from anon, authenticated` still holds, so the database is
  the second lock whether or not a sentence mentions it;
- staff and branch writes still refuse, and still say so on **Settings**, where somebody hits them.

`tests/patient-write` and `tests/pwa-cache` now assert the absence of the strip *and* the presence of both
locks, so retiring the sentence can never quietly retire the guard. **No schema change** — nothing to paste.

## [1.55.0] — 2026-12-10 · schema 37

**The owner can correct a bill that has been issued.** Schema 36 let a bill be written and issued but refused
every change afterwards; the answer to "what may an edit do once money is on the bill" was *allow it, and let
the ledger re-derive what is paid*. So an edit is not a rewrite of the money:

- the lines are **re-priced** by the same arithmetic as 36, and the screen still cannot state a total;
- `paid_paise` is `greatest(invoices.paid_paise, invoice_paid_total(id))` — the ledger's sum, never a typed
  number — and the status is recomputed from it;
- a total **below** what has been taken is refused, with both figures in the message: reverse a payment first,
  or raise the total;
- a correction to a bill whose drawer was **already closed** is stamped `post_close` with that close. The stored
  sheet is verified byte-identical; the day screen already shows late changes as their own line;
- an issued bill keeps its day, and the front desk still cannot change one — this is the owner's act.

`invoice_guard` continues to refuse an ordinary seat touching a paid bill, and the audit trigger records
before → after on the money fields — proven in PGlite (`50 → 90000`).

**Paste `supabase/schema.sql` once.** Schema 37 re-creates `save_invoice()` and nothing else. Still **6 of 7**:
staff/settings is row 7, and it still refuses. With this, **no billing write is refused** — the yellow strip no
longer names one, and whether it stays at all is the owner's call (slice 3).

## [1.54.0] — 2026-12-10 · schema 36

**A bill can be written by hand.** It was the last billing shape the safety banner named: a bill with no visit
behind it had nowhere to come from, because the form still called the optimistic `store.create('invoices')` and
the database had revoked every write on `invoices`. `save_invoice()` is that path, built to the owner's three
answers.

- **Drafted first.** A bill is saved as a **draft** — `DRAFT/<id>` instead of a number, `status: 'draft'`,
  counted nowhere. `close_day()` no longer counts it as billed and `record_payment()` refuses it: a draft is
  invisible to money until it is issued.
- **Issued by its own act.** `issue_invoice()` allocates the number from the `clinic_counters` row inside its
  own transaction, in the **same series a visit's bill uses** — one clinic, one numbering story, no gap when a
  draft is thrown away. A discarded draft is voided with a reason; nothing is ever deleted.
- **Owner and front desk write; the owner corrects.** The front desk raises bills and issues them; changing a
  saved bill is the owner's. The doctor writes clinical notes, not bills.

The screen never states a total: it sends patient, doctor, day, lines and discount, and the database computes
`subtotal`, per-line tax, the bill discount and the total exactly as `computeInvoice()` does — the payload is
refused by name if it carries `number`, `total_paise`, `status`, `paid_paise` or `branch_id`. There is no
service catalogue table in this database, so the server owns the **arithmetic and the invariants**, not a price
list it does not have; that is stated in the SQL rather than papered over.

The racy `next_invoice_number()` is now revoked from `authenticated`: everything that needs a number asks the
counter row inside its own transaction.

**Paste `supabase/schema.sql` once.** Schema 36 adds `save_invoice()`, `issue_invoice()` and
`allocate_invoice_number()`, and re-creates `record_payment()` and `close_day()` with one rule each. Still
**6 of 7** — a bill is not row 7; staff/settings is, and it still refuses. **Editing an issued bill is slice
2**, and the banner now says exactly that.

## [1.53.1] — 2026-12-10 · schema 35 (no schema change)

**A stale banner, and the reason it could happen.** The safety strip is one sentence in one component, so
the only way a screen shows an older one is that the screen is running an older bundle. It could, and the
cause was `public/sw.js`: its cache namespace was a hand-typed `VERSION = '1.2.1'` that nobody ever bumped.
That made the service worker byte-identical across every release since 1.2.1, so the browser's update check
found nothing new, `updatefound` never fired, and the app never offered *"a new version is ready"*. A tab
left open — which is how a front desk uses this app — kept running the bundle it loaded, and GitHub Pages
ignores `public/_headers`, so `index.html` can also sit in the browser's HTTP cache for ten minutes.

Now the build stamps the worker (`vite.config.js` → `myclinic:sw-version`, `1.53.1+<commit>`), the cache
namespace changes with it so `activate` deletes the previous one, and the registration URL carries the
version so an update check cannot land on a cached script. If the placeholder is ever missing the build says
so loudly rather than shipping a worker that cannot update anything.

**This release changes no schema, no RPC and no screen.** Paste nothing. It exists so that from 1.53.1
onward, every release can reach an open tab.

## [1.53.0] — 2026-12-10 · schema 35

**A bill can be voided — and only in the right order.** Until now an invoice created by mistake had no way
out: the visit transaction could raise one (1.50.0) and payments could be taken against it (1.51.0), but
nothing could say *"this bill should not have existed"*. `void_invoice()` is that way, and it is the
narrowest write in the set.

The owner's three decisions, as built:

- **Only the owner voids.** Reversing a payment is already an owner act; voiding a bill removes a whole
  document from `billed`, so it is the same act with a wider blast radius. The front desk is refused with
  *"ask the owner"* — and told nothing was changed.
- **Money comes out first, one row at a time.** A void is refused while any payment still stands, and says
  how many and how much. The owner reverses each payment with its own reason, then voids. Two decisions in
  the ledger, not one sentence.
- **A closed day is history.** A bill from an already-closed drawer can still be voided, but the void is
  stamped `post_close` with the id of the close it landed after. The signed sheet does not change; the day
  screen shows *"voided after close"* as its own line, the way late money is shown.

Nothing is deleted. The bill keeps its number — never reissued to another patient — its lines, and every
payment and reversal row; it gains `void_reason`, `voided_at` and `voided_by`. The void is in the audit
trail with the status it moved from and to. `invoices` is now completely closed to browsers: insert,
update and delete are revoked from every seat, so the visit transaction, the ledger and the void are the
only ways a bill changes.

**Also fixed: a live closed day reads its own snapshot.** 1.52.0 made `close_day()` write ledger totals
(`snapshotVersion: 3, source: "ledger"`), but the day screen's reader still only understood the browser's
v2 sheet — so a day closed on the live site would have shown *"snapshot is incomplete or inconsistent"*.
`savedCloseView()` now validates the ledger shape too (a split that does not add up, or a source that is
not `ledger`, is still refused), and the sheet shows *taken after close* and *voided after close* as their
own lines.

**Paste `supabase/schema.sql` once.** Schema 35 adds five nullable columns to `invoices` and the
`void_invoice()` function, and revokes the remaining invoice grants. Still **6 of 7** — a void is one of
the two billing shapes, not a row in the rollout; row 7 is staff/settings, which still refuses.

## [1.52.0] — 2026-12-10 · schema 34

**The day close was the screen's opinion.** `DayClose` computed billed, collected, cash, the method split,
visits and no-shows itself, then wrote that snapshot into `day_closes` — so the figures were the browser's
arithmetic, and in live mode the write stop refused the close entirely. A clinic could bill, take money,
and never close the drawer.

`close_day(p_request_id, p_close)` computes the sheet from `invoices`, `invoice_payments` and
`consultations` inside the transaction, under a per-(clinic, branch, day) advisory lock, and stores it as
`totals` with `snapshotVersion: 3` and `source: "ledger"` — so a snapshot a browser produced (version 2)
can never be mistaken for one the database produced. This slice only became possible after 1.51.0: a day
close is a statement about money, and before the ledger there was nothing to state.

The owner's three decisions, as built:

- **One drawer, one branch.** `day_closes` gains `branch_id`; the old clinic-wide uniqueness is replaced
  by (clinic, branch, day), and every existing row is backfilled to the clinic's first branch.
- **Money after the close is allowed, and marked.** The counter is never told "the day is closed": a
  payment dated into a closed day is written with `post_close = true` and the id of the close it landed
  after, so the sheet shows *taken after close* as its own line instead of quietly changing a figure
  somebody signed.
- **Owner and front desk close; a difference needs a note.** `counted_cash_paise` is the one number the
  desk owns. A variance of any size is refused until it has a note.

**Paste `supabase/schema.sql` once.** Schema 34 adds one column pair to `day_closes`, three columns to
`invoice_payments`, a re-created `record_payment`/`reverse_payment` (a payment now carries its drawer and
whether it arrived late) and `close_day()`. That is **6 of 7**; staff and settings remain.

## [1.51.0] — 2026-12-10 · schema 33

**Money had nowhere to go.** `CollectPayment` recorded a payment by writing `paid_paise` back over the
invoice row — one number, overwritten in place — and the history of *who took what, by which method, on
which day* lived in `payment_events`, a field that exists only in the demo workspace. In live mode the
write stop refused the whole thing. A clinic could bill a visit (1.50.0) and then not take the money.

`record_payment(p_request_id, p_payment)` appends one row to `invoice_payments` under the invoice's row
lock, then recomputes the bill from the ledger. `reverse_payment(p_request_id, p_reversal)` appends the
opposite row. Neither ever updates or deletes a payment, and the ledger has **no write grant at all** —
`insert`, `update` and `delete` are revoked from `anon` and `authenticated`, so only the two functions can
append to it.

The owner's four decisions, as built:

- **Append-only ledger.** Every payment is a row: amount, method, reference, day, and the seat that took
  it. A mistake is a reversal row naming the payment it undoes, with a reason and a name — so the day's
  cash can always be explained, months later, by somebody who was not there.
- **Part payments are normal.** unpaid → partial → paid as the sum grows. The counter may take ₹200 of a
  ₹500 bill and settle it tomorrow.
- **Reversal is the owner's**, and needs a reason. The front desk asks.
- **Owner and front desk take money** — the same two seats that may read and raise a bill. A doctor still
  writes only the chart.

Two rules worth knowing:

- **The server never *discovers* money it was already told about.** `invoices.paid_paise` written by a
  build from before the stop may be non-zero with no ledger rows behind it, so the recomputed total is
  `greatest(invoices.paid_paise, sum(ledger))`. Those legacy amounts cannot be reversed — only rows can —
  which is the honest limit of reconstructing a history that was never written down.
- **The lock is the point.** Two counters taking the last ₹500 of one bill at the same instant: the second
  waits, then reads a zero balance and is refused with the amount still due. A payment larger than the
  balance, a payment dated in the future, and any payment against a void invoice are all refused inside
  the transaction.

`invoices.insert` is revoked from every seat as well: a bill is raised by the visit that earns it
(1.50.0) or by an owner-only path, never by a browser POST.

**Paste `supabase/schema.sql` once.** Schema 33 adds one table, two functions and one helper; re-running
the whole file is the whole upgrade. That is 5 of 7 write paths live. Remaining: day close, and
staff/settings.

## [1.50.0] — 2026-12-10 · schema 32

**The visit now commits once, or not at all.** `ConsultationForm` saved a visit as three separate queued
writes — the chart entry, then the appointment's status, then the invoice — so any one of them could fail
alone: a visit in the chart with no bill, or a bill for a visit nobody wrote down. It also minted the
prescription number with `nextRxNumber(store.consultations)`, a count of the rows *this browser* could
see, so two doctors finishing their mornings at the same moment minted the same `RX/…` number and the
unique index turned that into a failed save.

`save_consultation(p_request_id, p_consultation)` does it in one transaction: it authorises the doctor,
allocates `rx_number` and the invoice number from `clinic_counters` **under a row lock**, writes the chart
entry, closes the appointment, records a follow-up only when the doctor gave a date, and — when the desk
ticked "bill this visit" — raises the draft invoice. The screen shows the rows the server committed, or
the reason it did not.

Three details worth knowing:

- **Edits are allowed and audited.** Re-saving the same appointment edits the visit rather than adding a
  second one: the prescription number is kept (it is on a printed slip), `rx_version` increments, and
  `consultations_audit` (schema 21) records who changed what. A visit is clinical work in progress, not an
  immutable receipt.
- **An unknown field is refused, not dropped.** The payload is checked against an exact key list. A build
  that sends a field this function does not know gets a loud refusal instead of a saved visit with a
  doctor's note silently missing.
- **The recall tick goes through the same call.** "Mark done" on the follow-up list, the visit list and
  the patient chart used to be a direct `consultations` update, which the live stop refuses — a doctor
  could save a visit and then be told its follow-up could not be closed. It is now the same RPC with the
  visit id and one field: confirmed, audited, and it does **not** bump `rx_version`, because ticking a
  recall off does not change what the printed slip says.
- **`investigations` is written as its own column.** Schema 16 added it; the client has been sending it
  since; this path stores it as a `text[]` on the visit so the slip prints it under its own heading.

The banner moves with it — "Standalone invoices, payments against an existing bill, and day closes are
disabled", with visits added to what the server saves. It still ends "Do not use this build for patient
care or billing": a visit can be saved, but the day still cannot be closed and a payment still cannot be
recorded.

**Paste `supabase/schema.sql` once.** Schema 32 is additive (a fourth `clinic_counters` kind and one
function), so re-running the whole file is the whole upgrade. No hand-run SQL this time. That is 4 of 7
write paths live; invoices/payments, day closes, and staff/settings remain.

## [1.49.2] — 2026-12-09 · schema 31

**The banner was a release behind.** 1.49.0 gave bookings a server path and repointed `AppointmentForm`
at `book_appointment()`, but left the banner saying *"Bookings, consultations, invoices and day closes are
disabled"*. A desk told that bookings are disabled does not try the calendar that now works — the same
mistake as the one 1.48.1 fixed for tokens, made in the opposite direction: that time the sentence was
too broad, this time too narrow.

It now reads **"Consultations, invoices and day closes are disabled"**, with bookings listed among what
the server does save. The ratchet in `tests/patient-write.test.mjs` pins the sentence, so the next table
that gains a write path has to move it in the same commit — which is the rule this release broke.

No schema change, nothing to paste.

## [1.49.1] — 2026-12-09 · schema 31

**A constraint that could not be created.** The exclusion constraint documented for schema 31 wrote its
window as `(duration_minutes || ' minutes')::interval`. `||` resolves to `anytextcat(anynonarray, text)`,
which PostgreSQL marks **STABLE**, and an index expression must be **IMMUTABLE** — so the statement failed
with `42P17: functions in index expression must be marked IMMUTABLE`. Nothing to do with the clinic's
data, its extension or its version: the SQL was wrong.

`make_interval(mins => duration_minutes)` is immutable and needs no string cast. Verified piece by piece
against a real PostgreSQL running the shipped schema: `scheduled_on + scheduled_at` immutable, `||` STABLE,
`* interval '1 minute'` and `make_interval` immutable. The range is now `'[)'`, so back-to-back slots are
legal.

`book_appointment()` keeps the `||` form where it already had it: inside a plpgsql body volatility is
irrelevant, and the function is exercised by PGlite on every release. The doc now says exactly that, and a
test fails if the broken form comes back.

**No schema change — 1.49.0's migration is correct as shipped.** This fixes the hand-run statement only.

## [1.49.0] — 2026-12-09 · schema 31

**Bookings, without a phantom.** Row 3 of `docs/SERVER-CONFIRMED-WRITES.md`.

`AppointmentForm` wrote appointments through the queue, so a booking made on a flaky connection was one
the clinic believed in and the database had never heard of. Two desks holding the same calendar could
also both book 10:00: `unique (doctor_id, scheduled_on, scheduled_at)` stopped identical start times and
did nothing about 10:00 + 30 minutes against 10:15, so overlap was left to `detectClashes` — on one
device, against a cache.

Schema 31 makes the database the decision:

- `book_appointment(request_id, payload)` re-authorises the patient and the doctor against the clinic,
  refuses a past date, takes `pg_advisory_xact_lock(doctor, day)` and refuses an **overlap** with any
  other *booked* appointment, answering `23P01` with the time and length that clash.
- **Walk-in tokens are exempt** — from the overlap check and from the constraint. A queue legitimately
  holds several patients in the same window; the clinic's own data proves the point: four tokens on
  4 and 10 November overlap by minutes and are `completed`, `no-show` and `checked-in` — a desk working,
  not a collision.
- **Reschedule is the same call with `id`.** Only a row still `booked` can move, and a token cannot:
  its number is already on a slip in somebody's hand.
- **The client sends no status.** A booking is not a workflow transition, and a browser that could send
  `status: 'completed'` could skip the queue.
- `insert` on `appointments` is revoked from signed-in callers. Updates stay granted — calling the next
  patient, arrival, no-show and cancelling are edits of a row that exists.

**Sessions and hours stay a UI rule** (`schedule.mjs`), deliberately. Re-implementing your scheduler in
PL/pgSQL on the first pass would refuse bookings the desk considers legal, which is worse than the gate.
The server owns what corrupts data: double-booking, cross-clinic booking, past dates.

**The exclusion constraint is documented, not pasted** — `docs/SERVER-CONFIRMED-WRITES.md` carries it
with the reason it needs `btree_gist`, the reason `branch_id` is absent (nullable columns never conflict),
and the reason `token_no is null` is the whole point. Run it after the data check in that section.

## [1.48.1] — 2026-12-09 · schema 30

**A diagnostic that raised the question it was meant to answer.** 1.47.3 made **About & version** check
whether `upsert_patient()` existed by *calling* it with a null request id and reading the refusal. That
is a genuine `400 Bad Request` in the browser console, on the one page in the product whose job is to
reassure — and an owner read it as a failed patient save and reported it as one. A support tool that
prints an error is worse than no support tool.

Both facts the line needs were already in hand: schema 29 is what defines the function, and the licence
comes from the store's own gate. `patientWriteLine()` now takes `{ server, client, writable, license }`
and does no I/O. The page reads `app_schema_version()` and nothing else.

**The banner named a table that works.** *"Appointments, consultations, invoices and day closes are
disabled"* was true on 1.47.x and stopped being true when tokens became a server-confirmed write in
1.48.0. It now reads **bookings**, and lists tokens among the things the server does save — a desk told
that appointments are disabled does not try the one screen that works.

No schema change. **Nothing to paste.**

## [1.48.0] — 2026-12-09 · schema 30

**Issue a token, without a guess.** Row 2 of `docs/SERVER-CONFIRMED-WRITES.md`.

`TokenForm` computed the next number itself — `nextTokenNo(appointments, doctor, today)` over whatever
the browser had cached — and wrote the row through the queue. Two desks holding boards a few seconds
apart both computed 7, and the database accepted both: two patients called to the same consultation,
two names on the display, two possible bills. The one-token-per-patient-per-day rule had the same
shape of problem, enforced against a cache.

Schema 30 moves both rules into the transaction:

- `issue_token_confirmed(request_id, payload)` allocates the number from `clinic_counters`
  (kind `token`, scope `md5(doctor||day)`) — the allocator schema 29 built for patient codes — with
  `update … returning` taking the row lock, and seeds it after any number today's old path already
  handed out.
- **One token per patient per day** is a database rule now. An existing token comes back with
  `existing: true` and the desk is told, instead of a second slip being printed.
- **The licence gate reaches token issuance.** `issue_token()` never asked `clinic_can_write()`, so a
  lapsed clinic could keep issuing tokens — the one screen a front desk cannot work without. Both
  functions refuse now, in the same words the patient path uses.
- `insert` on `appointments` is revoked from signed-in callers: every insert in `schema.sql` is inside
  a definer function, and the client's own insert path was already refused. Updates stay granted —
  calling the next patient, arrival and no-show are edits of a row that already exists.

The form sends no number and no time; `token-write.mjs` builds a payload that **cannot** carry one, and
turns the two answers (new token / already has one) into two different things the desk can do. A
database still on schema 29 is named as such rather than blamed on the network.

**A latent bug found on the way.** `issue_token()` picked its time slot with
`generate_series(staff_row.day_start, …)` — a `time` overload that **does not exist**. Any live call that
got past its checks would have raised `function generate_series(time without time zone, time without time
zone, interval) does not exist` instead of issuing a token. It was invisible because the live path was
refused upstream, and the schema tests only reached its refusal lines. All three slot finders are now a
numbers series with `time + interval`, which every Postgres has.

**Paste `supabase/schema.sql` once.** Without schema 30 the screen refuses with an explanation; it does
not fall back to the old client-side numbering.

## [1.47.6] — 2026-12-09 · schema 29

**A diagnostic that could mint a licence.** 1.47.4 asked `license_state()` whether this clinic could
write. That function is `volatile`, and when a clinic has no subscription row it **inserts a fresh 14-day
trial** — so asking the question answered it. Opening the app could therefore create a licence, and it
did: a clinic whose row was missing came back with a trial that had not existed before the screen was
opened.

The check now reads the row that staff may already see — `clinic_subscriptions` under its select policy —
and decides with the same pure function the banner uses. No row is still "allowed", matching
`coalesce(…, true)` in `clinic_can_write()` for a clinic older than licensing. The boot path keeps its
single `license_state()` call, which exists so a legacy clinic gets dates to show; that is the one call
allowed to create a row, and it is now the only one.

No behaviour change for a clinic whose row exists and is current.

## [1.47.5] — 2026-12-09 · schema 29

**"Renew" was the wrong instruction.** A clinic with days left on its plan was refused every write,
because the plan lives in Central and the refusal comes from the clinic's own `clinic_subscriptions` row
— and nothing has written that row since the keyless Central sync replaced the signed-token licence
function. The banner now says what is actually true: the plan is live, this database has not been told
about it, and the two copies have drifted apart. Renewing a payment will not change it.

`docs/LICENCE-LOOP.md` writes the whole thing down: which copy each side reads, why the Edge Function
that would close the loop belongs to the retired RS256 design, the two pieces needed to close it (a
`service_role` caller of the existing `apply_authority_license()`, and a schedule or an owner-triggered
button), and the two things that must not be built — an owner-callable RPC that writes its own licence,
and trusting an unsigned lease in the browser to write the enforcing table.

No behaviour change beyond the sentence: the refusal itself is correct, and the fix is to update the
copy the database enforces.

## [1.47.4] — 2026-12-09 · schema 29

**Two licence views, and the clinic saw the wrong one.** Central is the vendor's record of a
subscription and is what the banner has always displayed. The clinic's own database decides, in
`clinic_can_write()`, whether a write is accepted. They can disagree — and they did: the banner said
"Subscription renews soon" while `upsert_patient()` refused every save with "this clinic licence is
read-only". Both halves were working correctly and the clinic was being told the opposite of the truth.

The store now reads `license_state()` — the same function the refusal comes from — and takes its
`can_write` as final for *whether writes are accepted*. Central stays the source for plan, seats and
dates. When the two disagree the banner says so plainly ("Read-only until the licence is renewed", with
the reason), and a patient save refuses before the round trip instead of after it.

An unread probe never blocks a write: `can_write` is null when it has not been fetched (offline, no
session, an older database), and null is treated as "no opinion" rather than as a refusal. The client may
still be stricter than the server — a lapsed client gate stays lapsed — but it can no longer be looser.

## [1.47.3] — 2026-12-09 · schema 29

**About & version now answers the two questions a support call starts with.** It said one thing — the
app version — and that is the one fact that never explains a failure. Since writes moved into the
database, two failures look identical from the desk and need opposite fixes: *the database has not been
upgraded* (paste `supabase/schema.sql`) and *the licence is read-only* (renew). Both are now read from
the server rather than assumed: the schema from `app_schema_version()`, and the patient-write path from
a probe that calls `upsert_patient()` with a null request id — which the function refuses **before**
writing anything (`22023`, "a request id is required"), while a missing function answers `PGRST202`.

**Copy diagnostics** puts one line on the clipboard: app version, build, schema state, write state. No
clinic name, no patient, no email — a support string with a patient's name in it is a data leak with a
copy button.

The tab keeps the clinic's v1.35.5 decision intact: one stat tile, no role matrix, no release notes, no
build tile, no "What's new". Two read-only facts and a copy button are what was added, and the test that
polices that decision was updated to say exactly that.

## [1.47.2] — 2026-12-09 · schema 29

**The banner told the truth and nothing else.** After patient records moved onto the server it still
said "clinical and billing actions are temporarily disabled", which was now wrong in a way that costs
something: a front desk reading it reasonably concludes that registering a patient cannot work, and goes
looking for a workaround. It now names the four that are genuinely closed — appointments, consultations,
invoices and day closes — says why (transaction-safe saving is not built yet), and states that patient
records, clinic settings and your account *are* saved by the server. The sentence about not using the
build for care or billing stays, because it is still true: a clinic cannot document a visit yet.

No behaviour changes; the wording and a test that pins it.

## [1.47.1] — 2026-12-09 · schema 29

**The patient screen now uses the write path schema 29 built for it.** Registering or editing a patient
is one call to `upsert_patient()`: the database authorises the caller, allocates the patient code,
commits the row and answers with it. What the screen shows afterwards is the row the server returned.

**The form stopped inventing a number.** It used to compute `PT-000nn` by reading every patient this
browser had cached and adding one, which is a guess that holds only while nobody deletes and nobody else
is typing at the same desk. It no longer sends a code at all — the newest number is not knowable before
the commit, so the field says the ID is allocated on save.

**A failure now names its cause.** The most likely one is that the app was deployed before
`supabase/schema.sql` was pasted, and PostgREST answers that with `PGRST202` — "Could not find the
function". That is now a sentence telling the operator to paste the SQL, rather than a network error
they cannot act on. Refusals for role, licence, archive permission, a patient that has moved clinic and
a duplicate code each say what happened to the record, because the person at the desk needs to know
whether it was saved.

**Nothing enters the outbox.** A patient write is refused offline rather than queued: an unconfirmed
patient row is a record the clinic believes exists. The queue-backed path still refuses `patients`
outright, so this is a new door, not a hole in the stop. Archiving and restoring go through the same
function, which is also what carries the schema 25 rule that only a doctor or the owner may do it.

**Demonstration mode is unchanged** — it is fictional, has no server to confirm anything, and keeps the
local path.

## [1.47.0] — 2026-12-09 · schema 29

**The first clinical write moves onto the server.** Patients were the last table still written straight
from a browser, and the last one to join the safety stop. Schema 29 gives them the machinery the other
five will follow: a counter row that allocates the next number under a lock, an idempotency key that
turns a lost response into a lookup, and a single defining function that authorises, allocates, writes
and records the request in one transaction.

**Why the old allocator had to go.** `next_patient_code()` computed `count(*) + 1` under an advisory
lock. Archive one patient and the next registration is issued a code that already belongs to somebody
else; the lock serialised the two callers but the count was never a reservation. `clinic_counters` never
moves backwards, so a deleted row cannot free its number.

**What the database now refuses.** `insert`, `update` and `delete` on `public.patients` are revoked from
`authenticated`, and the write policies are dropped with them — a revoke is a grant-table fact and
`using (true)` is a policy fact, so leaving the policy would re-open the hole for whoever grants next.
An old deployed build, a script or the public booking function cannot bypass the new path; the public
booking RPC still writes patients, because it runs as its definer.

**This release does not change the app.** No screen calls `upsert_patient()` yet: the live guard on
patient writes stays until the screen is repointed, which is the next step in
`docs/SERVER-CONFIRMED-WRITES.md`. Applying the migration on its own is safe, additive and idempotent.

**The release gate no longer forbids patch releases.** A `schema_migrations` row records the release
that *first* shipped its level, but the test compared every row against `APP_VERSION` — so the first
patch bump would have turned it red and invited a rewrite of history. It now checks what it always
meant: a recorded version must be a released `CHANGELOG` heading, must not be newer than this build,
levels must stay contiguous, and the level this build requires must name this release.

## [1.46.0] — 2026-12-02 · schema 28

**A clinic's data, a browser's trust, and one database paste.** This release is mostly about who
can see what: the session ends itself, every record says who wrote it, the browser refuses script
it was not told about, and the licence check stops carrying the owner's email address to a second
project. It also adds six schema levels in one go, so — for the first time since 1.42.0 — **paste
`supabase/schema.sql` once** after deploying.

**Added after the deploy.** Patient records joined the live write stop, where they belonged from
the start: `patients` was the one clinical table still queueing unconfirmed rows into a live
workspace. A clinic owner entered real records into the deployed build and learned the rule from the
banner — after the fact. The guard now covers patient rows with appointments, consultations, invoices,
day closes, staff and clinic settings. Unconfirmed patient writes are not a lesser risk: a queued row
is a record the operator believes exists, and a patient code allocated on the client can collide.
Viewing, demo mode and the public booking page are unaffected, and nothing already saved is touched.

**Clinic settings save again, by the only route that was ever safe.** The stop made the settings
screen read-only, which left an owner unable to name their own clinic. But a settings row is one row —
no numbering, no money moving, no multi-row transaction — and `store.updateNow` already does what the
stop exists to demand: it refuses to run offline, reads the row, refuses the save if another device
changed the same field, writes `where id = … and updated_at = …` so a lost race cannot overwrite, and
keeps the row the server returned. The database already restricts that update to the clinic owner
(`clinics_owner_write`). So `clinics` is now exempt from the stop inside `updateNow` **only** —
`CONFIRM_FIRST_TABLES`, one entry, asserted by tests — and the queue-backed path still refuses it
outright. Creating branches and changing staff stay paused; they need the RPCs.

**Signing in, and staying signed in.** Settings gains a two-step card: a verified authenticator
factor is enrolled with TOTP, and the app shell is a wall a session that holds one cannot pass
without presenting it. An idle session locks itself, the lock screen covers the full viewport at
`z-index 400` with the shell `inert` (Escape, the backdrop and Tab do not dismiss it), and it stays
locked across a reload. Signing out asks first, with a count of what has not been saved yet.

**An audit trail you can read.** Six tables now carry `created_by`/`updated_by`, set by trigger from
`auth.uid()` — never from the patch, so an UPDATE cannot claim to be someone else. Every create,
change and delete plus every chart open lands in an append-only `audit_events` table that only the
clinic owner can read, through `audit_trail()`; Settings → Activity renders it.

**The browser stops trusting what it is given.** A `connect-src` allowlist is built from the project
URL, unhandled rejections become a fault and one toast rather than a silent dead button, the request
layer gives up on a hanging socket at a deadline and classifies the failure as retryable, and the
pending-work snapshot is sealed with AES-GCM-256 under a non-extractable key. `tests/no-silent-catches`
fails the build on another empty `catch`.

**The public surface is harder to abuse.** A booking reference is now a credential:
`SUNR-XXXXXXXX`, eight characters from `gen_random_bytes`, unique across every clinic instead of per
clinic, and lookup/cancel require the last four digits of the booking phone. `public_book`, the
lookup and the cancel functions all spend from a bounded anonymous rate limiter before doing any
work. An invitation can only be claimed by an address whose email is **confirmed**, checked inside
`accept_invite()`, so the guarantee no longer depends on a dashboard switch.

**Archiving is not a front-desk decision.** A trigger makes archiving (and restoring) a patient
owner-or-doctor only, and a patient cannot be moved between clinics.

**Privacy, written down.** `docs/DPDP.md` names the fiduciary, the retention schedule, the five
rights with turnaround, and the breach path; the app gains a Privacy page that reads it, and
`patients` gains `guardian_name` / `guardian_phone` / `guardian_relation` for consent taken on
behalf of a minor. `app_meta` and `schema_migrations` stop being readable by any seat — the version
is read through the `app_schema_version()` definer function, and the permissive `using (true)`
policies are gone, so RLS is default-deny.

**The licence check stops carrying the address.** The app now posts
`sha256("myclinic:central:email:v1␟" + trimmed address)` to the licensing project instead of the
address itself; that project has been migrated to accept a digest (its original function is
preserved, byte for byte, behind a resolver) and verified in the database: 4 of 4 subscriptions
carry a digest, exactly one public RPC, the client's digest expression computed in SQL matches the
browser's. A Central that predates this answers `PGRST202` and gets one fallback call in the clear,
so this build works against either. Honest limit: a digest is pseudonymisation, not anonymity.

**Release plumbing.** `sbom.cdx.json` (CycloneDX 1.5) and `public/THIRD-PARTY-NOTICES.txt` are
generated from the lockfile and gated for drift; `docs/DEPENDENCIES.md` is generated too, and the
page that claimed 59 packages while the tree had 219 now cannot drift. Every `uses:` in both
workflows is pinned to a 40-hex commit.

**CI finally runs the schema.** `scripts/qa/schema-pglite.mjs` applies `supabase/schema.sql` to
PostgreSQL-in-WASM from blank, applies it a second time (every level must skip itself, not fail),
checks the version it lands on, and asserts the behaviours of 23–28 — the reservation that a
five-character-clean `BK-XXXXXX` reference, a one-argument lookup and no rate limiter are all gone.
It is a CI step from this release. `supabase/schema-tests.sql` stays the manual suite against a real
project, and two of its expectations had silently aged out of the schema (§23's reference format,
and the dropped one-argument lookup/cancel calls); both are fixed, and the file now says at the top
that CI does not run it.

**What you have to do.** Paste all of `supabase/schema.sql` once in the Supabase SQL editor — it
upgrades 22 → 28 in place, is additive and idempotent, and deletes nothing (`check:contributing`
fails the build on a destructive statement). Old builds keep working after the paste, because
`app_schema_version()` stays executable by `anon`; only direct table reads of `app_meta` and
`schema_migrations` are revoked, and the app never read those directly. `SCHEMA_VERSION` is 28.

**Windows was broken, and this release guards against it.** The first Windows checkout of this
build went red with eighteen failures that all looked like different bugs — a vendored schema whose
sha256 no longer matched, notices that had "drifted", list screens that no longer matched their own
rules. The cause was one thing: Git for Windows checks text out with CRLF, and several gates compare
the bytes of committed files. `.gitattributes` now pins `* text=auto eol=lf`, so the suite gives the
same answer on every platform. The second defect was a real path bug: `new URL(…).pathname` returns
`/C:/Users/…` on Windows, which `readdirSync` resolves as `C:\C:\Users\…` and dies with ENOENT —
`fileURLToPath` is the conversion, and it is used in the two places that had it wrong. Both are now
tests (`tests/line-endings.test.mjs`), and a checkout with the wrong endings says how to repair
itself instead of failing twelve ways.

**A follow-up date was a day early, and CI now runs the suite in the clinic's own zone.** Building
a calendar date as `new Date('2026-11-09T00:00:00').toISOString().slice(0, 10)` takes local midnight
through UTC, so east of UTC it returns the previous day: in Panvel, fifteen days from 9 November
came back as 23 November, and the patient form refused today's date before 05:30 local. Both are
fixed (`addDays`/`localISO` from `src/lib/dates.mjs`), a third cosmetic instance of the same
expression is gone from the authenticator label, and `tests/timezone.test.mjs` now runs the date
helpers in four zones *and* fails the build if that expression reappears anywhere in `src/`. The CI
test step sets `TZ=Asia/Kolkata`, because a green suite in UTC was hiding a bug in the zone the app
is sold in.

**Two more zones, and Windows, now run the suite.** Running the same suite under
`Pacific/Kiritimati` and `America/Los_Angeles` found a second instance of the same class: two date
fixtures were written as `new Date('2026-04-01')`, which JavaScript parses as **UTC** midnight — so
west of UTC the prescription series turned over a day late (`RX/25-26/0043` on 1 April in Los
Angeles). The fixtures build local dates from parts now, and `tests/timezone.test.mjs` refuses the
date-only spelling anywhere in `src/` or `tests/`. CI also gained a **Windows** job that runs the
suite and the standards scan on `windows-latest` — the platform where the previous two defects were
invisible — and the test job on every platform now runs in `Asia/Kolkata`.

**Four suites that import `vite` are the fragile ones on Windows.** `chart-a11y`, `mfa-gate`,
`record-list` and `ui-field` compile the JSX they render through vite, and vite's pipeline is native
code — rolldown, lightningcss and `@tailwindcss/oxide` ship per-platform binaries as *optional*
dependencies. When the Windows binary is absent (easy: a lock produced elsewhere, or an interrupted
`npm ci`), those four take twenty seconds and abort with a Rust allocation failure, reported as a
bare `test failed`, while every other suite passes. `npm run doctor` now reports which native
bindings are installed for the current platform and says what to do when none is.

**The line-ending check reads committed files, not the owner's laptop.** It walked the directory, so
it flagged `.env.local` — the clinic owner's own file, holding their project keys, ignored by git and
written by whatever editor they use — and told them to rewrite it. Tracked files are the ones whose
bytes a gate compares, so those are the ones it reads now (`git ls-files`, with a walk as the fallback
for a copied folder).

**`npm run verify` can no longer report green for a gate that never ran.** The Central migration
harness skips itself when PGlite is absent — right for a laptop, wrong for the release gate, which
was printing `verify` success while the migration had not been executed at all. `verify` now passes
`--strict`, so absence is a failure with the install line in it.

**A missing native binding now says so, in one line.** The four suites that compile JSX through vite
import it through `tests/helpers/vite-server.mjs`, which counts the compiled bindings installed for
this platform *before* importing vite — so a machine without one gets "vite cannot compile JSX on this
machine: no native binding for win32-x64", not twenty seconds and a Rust allocation abort reported as
a bare `test failed`.

**`npm run doctor`, and a runner that survives a small machine.** Three reports of "npm test fails"
turned out to be a stale commit, a CRLF checkout and a partial `npm ci` — none of which the suite
names when it goes red. `npm run doctor` checks the **Node and npm** versions against `package.json`
(old npm skips optional dependencies, and that is where vite's native binaries live), the commit, the
line-ending policy, the working tree's actual bytes, that every declared dependency resolves, that the
native bindings for *this* platform are present, and that fifteen days from 9 November is 24 November
in `Asia/Kolkata` — then prints the one command that fixes what it found. It is a CI step too. `npm test` now runs four files at a time instead of one per
core: the rendered-component suites each hold a React tree, and on a four-core laptop the runner was
aborting with a memory-allocation failure after twenty seconds inside a file. `TEST_CONCURRENCY=1`
is there for a machine that needs it.

**Gates.** 1097/1097 unit tests across 87 files, `vite build`, `check:pages`, `check:contributing`
35/35 (version 1.46.0 / 1.46.0 / 1.46.0 · schema 28), `test:security`, and `qa:central` 51/51 — the
last of which executes Central's own published schema in PostgreSQL-in-WASM, applies the migration,
re-runs `schema.sql` on top of it, and rolls it back. The one check that has not run is the live
HTTPS probe against Central (`npm run qa:central -- --against-project`).

## [1.45.0] — 2026-12-02 · schema 22

**One row anatomy across the app.** Every list that shows records — patients, billing,
consultations, the appointment list, follow-ups, the token queue, day close, reports, the
patient chart, invitations and staff assignments — now renders the same shared list, so a
row has one left edge, one right edge, one badge column and exactly one inline action plus
a `⋯` menu for the rest.

- Columns are priority-ordered and the list drops them by its own measured width, folding
  what it drops into the row's second line instead of leaving a gap: a phone gets the
  patient, the date and the reason for the visit, a 1440px monitor gets all eight columns.
- Secondary lists inside a card are capped and say how many more there are ("5 of 12",
  "Show N more"); the panels that used to render every record they had — dashboard recalls,
  the patient chart's prescriptions and invoices, pending invitations, staff assignments,
  the day-close billing checks — can no longer grow the page without limit.
- A row's next step is inline; everything else is behind `⋯`, and an action that cannot run
  is shown disabled with its reason in view, not hidden behind a tooltip. A suppressed
  reminder now carries a state badge that says why (`Opted out`, `No mobile`,
  `Booking found`, `Reminded recently`).
- "Most recent first" now sorts newest first on patients, billing and consultations (it had
  been sorting oldest first, because ISO dates are strings).
- Five workspace screens no longer crash on save (`Button is not defined`), and the `⋯` menu
  no longer draws underneath the rows below it.
- The old per-screen row CSS is gone, and `tests/list-anatomy.test.mjs` fails if a screen
  builds a row or a table by hand again.
- Print and PDF output is unchanged: documents keep their own tables.
- No new migration; `SCHEMA_VERSION` stays 22.

## [1.44.1] — 2026-12-02 · schema 21

- Refresh the appointment day board and list from the supplied layout: responsive
  doctor columns, readable time and patient cards, explicit check-in actions and
  compact KPI icons. Existing appointment actions and off-grid bookings remain.
- Mark overlapping or continuing intervals as occupied instead of available,
  count actual no-shows, include in-consult patients in the In clinic filter,
  and avoid suggesting an already-past slot as the next free time.
- No database migration or dependency changes.

## [1.44.0] — 2026-12-02 · schema 21

**Preclinic-inspired reskin, with clinic teal retained as the default.** The
workspace, authentication, public booking and marketing use refreshed colour
and spacing tokens, flat cards and buttons, and a 276px sidebar / 55px topbar.
The existing navigation, workflows and permissions are unchanged.

- Seven device-local accent choices remain available; the optional indigo palette
  follows Preclinic. Filled accent controls choose a contrast-aware foreground
  for both normal and hover states in light and dark modes.
- Charts, forms, tables, responsive layouts and selected inline shapes follow the
  refreshed design tokens. Existing clinic branding and document defaults remain
  teal, and there is no database migration or new dependency.
- Verification covers palette contrast, the existing test suite, production build,
  contributing checks and a cached-shell offline reload. The service worker only
  caches route assets after they have been requested while it controls the page.

## [1.43.0] — 2026-11-11 · schema 21

**myClinic is now a first-class consumer of Central's published tier contract.** This release vendors Central v2.4.0 `contract/tier-contract.json` byte-for-byte and keeps the client wire vocabulary derived from it, with a deliberate checksum pin and cross-repo drift ratchets. No database migration, environment variable, `wrangler` file or deploy workflow changes: `SCHEMA_VERSION` stays 21.

- consume Central tier-contract v1 (sha256 36c6af2b…): derive CENTRAL_TIER_TO_PLAN; decode + explain SUBSCRIPTION_INACTIVE; cross-repo drift tests. Reviewed raw bytes: sha256 `36c6af2bfe0ba7b82d9f9d240ef3aff1330539e82b1538169a0b66d1b2a96ea1`, 3947 bytes, 2-space indent and trailing newline. `tests/tier-contract.test.mjs` uses `node:crypto` on the file buffer; any hash change requires a deliberate reviewed bump.
- `src/lib/plans.mjs` imports the contract with `import raw from '../../contract/tier-contract.json' with { type: 'json' };`. `CENTRAL_TIER_TO_PLAN` is now `Object.freeze(Object.fromEntries(Object.entries(raw.tiers).map(([tier, spec]) => [tier, spec.plan])))`; the export name and frozen shape are unchanged. `TIER_SEAT_LIMITS`, `PLAN_LIMITS` and `PLAN_SEATS` derive from `tiers[t].doctors / frontdesk / branches`, so the client no longer types those values a second time.
- **Only user-visible change:** `SUBSCRIPTION_INACTIVE` decodes as `'inactive'`, carries the exact note `Central says the subscription status is not active — set the row back to active on Central; the client writes again on its next sync.`, and joins the `FAULT` family / `danger` tone / **Not active** label alongside paused and expired. A suspended clinic therefore sees a named, explained card, never "not connected yet" or a generic refusal. Unknown codes still yield `centralCodeNote() === ''` and an **Unknown** generic card.
- `tests/myclinic-compat.test.mjs` reads the vendored contract and compares key sets, every tier→plan value, all ten `refusal_codes` in both `CENTRAL_CODES` and `CENTRAL_CODE_NOTES`, and seat limits from `tiers[t]`. Its grep-style ratchet disallows new `doctors: <number|null>` or `plan: '<id>'` literals outside `contract/` and `tests/`. `tests/plans.test.mjs` pins the derived map deep-equal to the five shipped tiers; `tests/central-sync.test.mjs` pins the exhaustive status-family switch, the inactive card, the probe's schema-3 default and the unknown-code fallback.
- **Build note:** `vite.config.js` obfuscates `central-sync.mjs` with a parser that predates JSON import attributes. The raw JSON import therefore lives only in the unobfuscated `plans.mjs`; `central-sync.mjs` re-exports `CENTRAL_PROBE_SCHEMA_VERSION` (contract `central_schema_version === 3`) from it. Node ≥22.22 and Vite 8 accept the import attribute in `plans.mjs`; the deployed bundle is unchanged otherwise.
- **Operator follow-up for Central:** v2.4.0 `tests/myclinic-compat.test.mjs` still pins `CLIENT_V1_35_6_CENTRAL_CODES` / `CLIENT_V1_35_6_NOTED_CODES` and asserts `SUBSCRIPTION_INACTIVE` is both undecoded and unnoted. Refresh those mirrors/pins in the Central repository after this release ships; otherwise Central's own drift test will keep describing a gap that no longer exists.

**Gates.** 743/743 unit tests across 46 files, `vite build`, `check:pages` 5/5/26, `check:contributing` 28/28 (version 1.43.0 / 1.43.0 / 1.43.0 · schema 21), `test:security`, mutation-proved drift directions and clean-clone checksum verification all green. Both changelogs, `package.json`, root `package-lock.json` and `APP_VERSION` agree on **1.43.0**; no SQL paste is required.

## [1.42.0] — 2026-11-10 · schema 21

**Branch Configuration is now a working branch workspace.** This is the second and final release of confirmed item 9 (`docs/PLAN-v1.33.md` §9). v1.41.0 created child branches, real assignments and branch-tagged rows; v1.42.0 makes every list, report and day sheet answer the branch view, and gives a new front-desk seat its branch at invitation time.

| Change | File | Why |
| --- | --- | --- |
| pure view rules | `src/lib/branch-scope.mjs` (new) | owner all-or-one branch, non-owner one branch, legacy null rows stay on Main, new rows keep a real branch id |
| one owner switcher | `src/components/BranchSwitcher.jsx` (new), `src/components/AppLayout.jsx` | sidebar / drawer and desktop topbar share one selector; front desk sees a static label and no switcher |
| scoped provider | `src/lib/store.jsx` | `branchScope`, scoped lists, `dayCloseData`, `setBranchScope()`, branch-aware invitations and real branch seat counts |
| branch-scoped day close | `src/pages/DayClose.jsx`, `supabase/schema.sql` §21 | one cash drawer per branch per day, explicitly named on the page |
| branch-aware reports | `src/pages/Billing.jsx`, `src/pages/Reports.jsx` | the active branch view is printed beside the figures |
| real seat meters | `src/lib/licensing-adapter.js` | active `branches` rows replace the hard-coded `branches: 1` |
| branch invitations | `src/pages/Team.jsx`, `src/lib/store.jsx`, `supabase/schema.sql` §21 | the invited seat starts on the chosen branch, not the implicit Main one |
| verification | `tests/branch-scope.test.mjs` (new), `tests/branch-wiring.test.mjs`, `tests/schema.test.mjs`, `supabase/schema-tests.sql` suite Q | pure rules, screen wiring, static schema guards and real PostgreSQL 17 behaviour stay together |

**What changed for a clinic.** An owner can view every assigned branch together or switch to one; the sidebar, topbar and mobile drawer use the same control. Appointments, consultations, invoices, reports and the day book all follow that view. A front-desk seat still sees only its own branch and has no switcher. Day close remains per physical cash drawer even in the combined view, and two branches can close the same calendar day. The Subscription / Plan & data seat meter now counts real active branches, and an invitation can name the branch its new doctor or front-desk seat will join.

**Database.** Schema 21 is additive: `day_closes.branch_id`, `invites.branch_id` and `profiles.branch_scope`; branch-scoped `day_closes` RLS; a `day_closes(clinic_id, branch_id, closed_on)` uniqueness; `set_branch_scope()`; a five-argument `invite_staff()`; and a branch-aware `accept_invite()`. Existing day sheets are backfilled to Main. A `branch_row_guard()` rejects a branch from another clinic. `create_clinic(jsonb, jsonb)` is unchanged; there is no `DELETE`, no dropped table and no dropped column. The top-level legacy `accept_invite()` is guarded by `app_schema_version() < 21`, so a second paste cannot overwrite the branch-aware schema-21 definition. Paste `supabase/schema.sql` once in the Supabase SQL editor to move from schema 20 to 21.

**Gates.** 729/729 unit tests across 43 files, `vite build`, `check:pages`, `check:contributing` 28/28 (version 1.42.0 / 1.42.0 / 1.42.0 · schema 21), `test:security`, clean-clone verification and the real PostgreSQL 17 schema-test suite all green. Lib census 55 modules, 22 import nothing. `SCHEMA_VERSION` 21 is an intentional change; `package.json`, root `package-lock.json` and both changelogs agree.

## [1.41.0] — 2026-11-10 · schema 20

**Branch Configuration is real now.** Item 9 of `docs/PLAN-v1.33.md` (§9) is the first of two confirmed releases. A branch is a child row of one parent clinic — one licence, one bill — not a second `clinics` row. Patients stay shared; appointments, consultations and invoices carry `branch_id`; the drug directory, formulary and plan stay shared. The six answers (child table, mixed data, owner-only multi-assignment, owner-all visibility, full scope, two releases) were confirmed on 2026-11-10 and are recorded in §9.

| Change | File | Why |
| --- | --- | --- |
| pure assignment rules | `src/lib/branch-config.mjs` (new) | owners may hold several branches, doctors / front desk exactly one; no inline JSX policy |
| child branches + assignments | `supabase/schema.sql` §20 | `branches`, `staff_branches`, additive `branch_id` columns, triggers, RLS and three owner-only RPCs |
| default Main branch | `clinics_default_branch_trg`, `staff_default_branch_trg` | `create_clinic()` signature is unchanged; every old clinic is backfilled |
| active branch in the store | `src/lib/store.jsx` | live/demo/empty state, optional schema-20 queries, `createBranch()` / `assignStaffBranches()` / `setActiveBranch()` |
| one configuration screen | `src/components/settings/BranchesTab.jsx` (new) | Settings → Branches: plan-capped Add branch, active branch owner-only switcher, staff assignment roster |
| one assignment dialog | `src/components/BranchAssignmentModal.jsx` (new) | shared by Team and Branches; owner gets checkboxes, doctors / front desk get one select |
| same roster, same table | `src/pages/Team.jsx` | the Branch badge reads `staff_branches`, with the v1.35.5 label only as a pre-migration fallback |
| demo seed | `src/lib/demo-data.js` | Main branch, real assignments, active branch and tagged visits/invoices |
| verification | `tests/branch-config.test.mjs`, `tests/branch-wiring.test.mjs`, `tests/schema.test.mjs`, `supabase/schema-tests.sql` suite M | pure rules, client wiring, static schema guards and real Postgres RLS all stay together |

**What changed for a clinic.** On a Multi-clinic plan the owner can create several branches and be assigned to all of them; doctors and front-desk seats are assigned exactly one. The Doctors & staff roster and Settings → Branches show the same assignments. A front-desk account sees patients (shared) and only its own branch's appointments and invoices; it has no branch switcher. An owner sees every branch. New visits and invoices are tagged automatically by a database trigger, so `issue_token()`, public booking and every existing write keep working. Existing single-branch clinics get a generated **Main branch**, and null `branch_id` rows from before schema 20 stay readable. `SCHEMA_VERSION` is 20; paste `supabase/schema.sql` once in the Supabase SQL editor.

**Database.** Schema 20 is additive: no `DELETE`, no dropped table/column, no change to `create_clinic(jsonb, jsonb)`, and no quoted plan id outside `src/lib/plans.mjs`. Branch-scoped policies keep the schema-17 cross-clinic patient / doctor guards. `supabase/schema-tests.sql` gains suite M, which proves owner multi-assignment, one branch per seat, plan caps, branch tagging, shared patients, owner-all visibility and front-desk isolation. Real PostgreSQL 17 validation applied `schema.sql` twice: that exposed an older idempotence bug where unconditional top-level `create_clinic()`, counter functions and schema-2 policies silently downgraded the hardened schema-17/19/20 versions on a re-run. The top-level definitions are now guarded / hardened, so a second paste leaves the database at schema 20 with the same rules.

**Gates.** 720/720 unit tests across 42 suites, `vite build`, `check:pages`, `check:contributing` 28/28 (version 1.41.0 / 1.41.0 / 1.41.0 · schema 20), `test:security`, clean-clone verification and the real PostgreSQL 17 schema-test suite all green. Lib census 54 modules, 22 import nothing. `SCHEMA_VERSION` 20 is an intentional change; `package.json`, root `package-lock.json` and both changelogs agree.

**Followed by v1.42.0.** The sidebar branch switcher, branch-scoped list queries and reports / day-close, real branch counts in seat meters, and front-desk invitations that carry a branch are shipped in the next entry — exactly the two-release sequence confirmed in §9.

## [1.35.6] — 2026-11-02 · schema 19

**One plan, one answer.** Item 15 of `docs/PLAN-v1.33.md` (§15), a patch so items
3–9 keep their planned releases. A clinic on a Central Multi-clinic licence but
with a stale `clinics.plan` row read **Growth plan / Main branch** on Doctors &
staff while Subscription read **Plan Multi-clinic** and printed a raw Central tier.
The same clinic now reads **Multi-clinic** on every plan-bearing screen.

| Change | File | Why |
| --- | --- | --- |
| one effective plan | `src/lib/current-plan.mjs` (new, pure) | Central verdict → licence → legacy clinic row → default |
| no second vocabulary | `src/lib/plans.mjs` (unchanged) | no quoted plan id outside the plan table |
| plan, seats, Branch badge | `src/pages/Team.jsx` | one screen still read `clinics.plan` |
| plan, price, seat meters, switch | `src/components/settings/PlanDataTab.jsx` | `store.update('clinic', …)` patched a legacy column |
| plan card, CSV export, Central label | `src/pages/Subscription.jsx` | `Central tier: …` printed a raw tier id |
| sidebar plan | `src/components/AppLayout.jsx` | it read `license.plan` directly |
| consistency ratchets | `tests/current-plan.test.mjs` (new), `tests/settings-tabs.test.mjs`, `tests/subscription.test.mjs` | four screens must not drift apart again |

**What changed for a clinic.** With Central Auto-Sync enabled, Team, Plan & data,
Subscription and the sidebar all use the Central verdict’s plan (its tier already
translated by `planForTier()`), otherwise the licence plan, with `clinics.plan`
only as a last-resort display fallback. Team’s Branch badge and seat line follow
that same plan: Multi-clinic shows **Branches enabled** /
**Multi-clinic · branch-capable** and unlimited seats. Subscription says
**Central plan: Multi-clinic** rather than a raw tier id, and its CSV export uses
the human name. Plan & data no longer shows a local catalogue price or a local
**Change plan** button for a Central-managed clinic; a local switch now calls
`store.changePlan()` (the real subscription RPC) and keeps the licence’s billing
interval.

**Deviation.** `clinics.plan` stays in the schema as a legacy column. This release
does not migrate or delete it, does not change `create_clinic()` and leaves
`SCHEMA_VERSION` at 19. It is now a fallback, never the first answer. No schema,
RPC, store, seed or `SCHEMA_VERSION` change.

**Gates.** 703/703 unit tests across 41 suites, `vite build`, `check:pages`,
`check:contributing` 28/28 (version 1.35.6 / 1.35.6 / 1.35.6 · schema 19) and
`test:security` all green. Lib census 53 modules, 22 import nothing.

## [1.35.5] — 2026-11-02 · schema 19

**A quieter Settings screen, one Branch label, one way out, and no black page.**
Item 14 of `docs/PLAN-v1.33.md` (§14), a patch so items 3–9 keep their planned
releases. Four choices were confirmed before any code changed: About & version
shows **only** the app version; the Branch badge is **display only**; the mobile
drawer keeps **one** sign-out (the account-row icon) and no quick-action buttons;
and the scroll background is fixed for light theme too.

| Change | File | Why |
| --- | --- | --- |
| one stat tile | `src/components/settings/AboutTab.jsx` | the clinic asked for `App version v1.35.5` alone |
| census footer removed | `src/components/settings/PlanDataTab.jsx` | `myClinic v1.0 · connected · 4 patients · 6 consultations` was noise |
| dead diagnostics state removed | `src/pages/Settings.jsx` | `problems`, `copyDiagnostics`, `recentErrors` and the version imports had no reader left |
| one sign-out, no shortcuts | `src/components/AppLayout.jsx` | the drawer repeated Sign out and offered three actions the desk did not want |
| Branch rules | `src/lib/staff-branch.mjs` (new, pure) | no plan id or branch rule belongs inline in JSX |
| Branch badge + plan label | `src/pages/Team.jsx` | raw `growth` and no branch column on Doctors & staff |
| mobile background | `src/styles.css` | a scrolled phone page fell onto an unpainted canvas |

**About & version.** The Schema `v19` tile, Build number, **Recent problems**,
**What’s new** / “Release notes for this workspace”, the **Your access** role
matrix and the “You are up to date” / “Reload this build” buttons are gone. The tab
is one `MiniStat`: **App version v1.35.5**. This removes two *surfaces*, not two
systems: diagnostics still live in `ErrorBoundary` and `scripts/`, and every
permission is still enforced by row-level security in Postgres. `Settings.jsx`
no longer builds the `recentErrors()` state or the clipboard diagnostics handler
that only that card used.

**Plan & data.** The bottom `<Card>` carrying
`myClinic v1.0 · connected · 4 patients · 6 consultations` is removed. The plan
badge, price, seat meters, **Change plan**, both CSV exports, the live-workspace
notice and the demo reset are unchanged.

**Doctors & staff — a Branch label, not item 9.** `staff-branch.mjs` reads the
licensed branch cap through `planLimits()` / `planId()`; it writes down **no plan
id of its own**. Solo and Growth are licensed for one branch, so every row says
**Main branch**. The Multi-clinic plan shows a branch name already present on the
row (`branch_name`, `branch_label`, or `branch` as a string or `{ name }`) and
otherwise says **Multi-clinic · branch-capable** — it never invents “Branch 1”.
Long names are clipped to 40 characters. `Team.jsx` adds that badge to every
doctor / front-desk card, a **Branches enabled** / **Main branch** badge beside
the header, and replaces the raw `planId(...)` text with `planLabel(...)`; the
seats card carries the same plan summary.

This is deliberately **presentation only**. There is no `branches` table, no
`staff.branch_id`, no branch switcher, no branch-scoped query, no RPC and no store
field. Real multi-branch data is still item 9 of `docs/PLAN-v1.33.md` and needs
the three decisions in §9 plus a schema release; shipping a fake editable branch
here would have hidden that. Recorded in `docs/ARCHITECTURE.md` §4.1.

**Mobile drawer.** `nav` already carried an account row with a small **Sign out**
icon; the drawer added a second labelled **Sign out** at the bottom plus
**Issue token**, **New appointment** and **Register patient**. The bottom block is
gone: one `handleSignOut` door remains, gated on `configured` exactly as before,
and `UserRound` is no longer imported. The mobile header’s Issue token / search /
theme icons and the command palette’s quick actions **stay** — that was the
chosen scope, not an oversight.

**Black background after scrolling.** `html, body, #root` were locked to
`height: 100%` and `body` used `background-attachment: fixed`, so on a phone the
body box stayed one viewport tall while the document grew; below the first screen
the browser painted its own canvas (reported black in light theme as well). Inside
the existing `@media (max-width: 1080px)` block the three elements now get
`height: auto; min-height: 100%`, `html` is painted with `var(--bg)`, and the body
tint uses `background-attachment: scroll`. The desktop `height: 100%` rule and the
`@media print` rule are untouched.

**Verified.** 8 pure tests for `staff-branch.mjs` (single- vs multi-branch plans,
unknown-plan fallback, every branch-name shape, no invented branch, clipping, no
quoted plan id, Team wiring); 3 CSS/mobile-shell ratchets (base rule, the three fix
declarations, correct media-query placement, print rule intact); 3 new Settings
ratchets (one tile, no hidden strings, no census line, no dead diagnostics state);
`sidebar-nav.test.mjs` updated to pin exactly one sign-out and no drawer
shortcuts. **686 tests / 41 suites**, build ✓, `check:pages` ✓,
`check:contributing` 28/28, `test:security` ✓. No schema, RPC, store, seed or
`SCHEMA_VERSION` change; lib census 52 modules (22 import nothing).

## [1.35.4] — 2026-11-02 · schema 19

**One token per patient per day, and attendance states that can be recovered.**
Item 13 of `docs/PLAN-v1.33.md` (§13), a patch so items 3–9 keep their planned
releases.

| Change | File | Why |
| --- | --- | --- |
| the whole rule set | `src/lib/token-policy.mjs` (new, pure) | no issuing or attendance rule belongs inline in JSX |
| no-show tokens stay on the board | `src/lib/queue.mjs` | they used to disappear, which is why the desk issued a second number |
| refusal + attendance UI | `src/components/TokenAttendance.jsx` (new) | presentational, so the real states are server-renderable in a smoke |
| **one token per patient per day** | `TokenForm.jsx` | issuing inserted a row unconditionally |
| attendance actions + tally | `Queue.jsx` | not arrived / no show / arrived late were invisible or unrecoverable |

**The two defects were one loop.** `TokenForm.issue()` created an appointment with
`token_no` without looking at the patient or the day. The database has
`unique (doctor_id, scheduled_on, token_no)` and
`unique (doctor_id, scheduled_on, scheduled_at)`, so two tokens in the same
*minute* collide — but the same patient at 09:15 and again at 11:40 got `T-03`
**and** `T-08`: two rows in the queue, two names on the display, two possible
bills. Meanwhile `queueBoard()` built `waiting` from `checked-in` + `booked` only,
so a token marked **No show** (already a valid status, already a button in the
table) vanished from the screen. When that patient turned up later there was
nothing to re-activate, and the desk's only option was to issue **another** token.
That is the commonest way a duplicate was born.

**The refusal.** `tokenIssueCheck()` returns the existing token(s), their count
and a sentence the desk can act on — *"Aarav Sharma already has 2 tokens today
(T-03, T-08 · the first is no show). Re-use T-03 — mark them arrived or arrived
late instead of issuing another."* `TokenForm` shows it in a `role="alert"` panel
before the Issue button is clicked, **disables** Issue, and re-takes the decision
from a fresh store ref at click time so a stale board or a double click cannot
write a second row. Cancelled tokens do **not** block; no-show and completed ones
do; a booked appointment without a number is not a token.

**Re-use, not a dead end.** The panel offers **Use T-xx** (which opens the
existing token's slip, print and WhatsApp actions), **Mark arrived** and
**Arrived late**. Every one of them updates the *existing* appointment — no
insert. `Use` and the attendance actions share the same captured issued state,
so the redesigned slip from v1.35.3 works unchanged.

**Three states, one vocabulary.** `attendanceOf()` names Not arrived (`booked`),
Waiting, Arrived late, No show, In the room and Done. "Arrived late" is a small
marker in the existing `notes` column (`[Arrived late 14:35]`) rather than a new
status, so the schema's six-value `appointments_status_check` is untouched and
the desk's own notes are preserved. `arrivalPatch()` marks a no-show's return as
late automatically, as well as any booked arrival past its slot plus a 15-minute
grace; `forceLate` is there for the desk's explicit **Arrived late** button.
`noShowPatch()` writes the one status. `attendanceCounts()` feeds a header tally.

`queueBoard()` now returns `missed` (no-show tokens with a number), `notArrived`,
and `totals.noShow` / `totals.notArrived`. **Every existing key keeps its
meaning**: `missed` rows are deliberately *not* in `waiting`, `next`, `seats` or
the room limit. The queue renders them in a **No show / arrived later** strip and
in the token table, each with an **Arrived late** button that puts the same
number back in the queue. `AttendanceActions` replaces the two ad-hoc buttons
with one rule-driven set, and `AttendanceBadge` replaces `queueState()` in the
queue so there is a single attendance vocabulary on screen.

**Deviation.** The one-per-day guard is a **client-side fresh-store check**, like
the room-limit guard in v1.35.0 — not a database constraint. Two receptionists
on different devices racing at the same instant could still both pass; a strict
fix needs a server-side unique index on
`(clinic_id, patient_id, scheduled_on)` for token-bearing rows, which is a
schema decision. Recorded in `docs/ARCHITECTURE.md` §4.1.

**Verified.** 12 tests in `tests/token-policy.test.mjs` pin the day rule,
cancelled/no-token rows, pre-existing duplicates, the six attendance labels, the
late marker (escaping, replacement, 1000-character limit), lateness arithmetic,
patches, counts, the queue board's `missed` list and four wiring ratchets. An SSR
smoke at `tools/token-policy-smoke/` (**37 checks**) renders the real duplicate
refusal with a disabled Issue button, a fresh patient who can still be issued,
every badge state, the no-show strip restoring T-03, and the whole Queue page
with its tally. **No change** to the schema, any RPC, the store, seeds or
`SCHEMA_VERSION`; lib census 51 modules (22 import nothing).

## [1.35.3] — 2026-11-02 · schema 19

**WhatsApp at token issue, a redesigned token slip, and that slip sent as an image
with the message.** Item 12 of `docs/PLAN-v1.33.md` (§12), a patch so items 3–9
keep their planned releases.

| Change | File | Why |
| --- | --- | --- |
| redesigned slip as data + one SVG | `src/lib/token-slip.mjs` (new, pure) | the preview, the printed sheet and the PNG must not be three layouts that drift |
| SVG → PNG, OS file sharing, 80 mm print | `src/lib/token-slip-image.js` (new, DOM boundary) | a `wa.me` link cannot carry an image; the share sheet can, and a canvas can make the file |
| slip preview, print portal, issued actions | `src/components/TokenSlip.jsx` (new) | the whole issued state becomes server-renderable in a smoke |
| **Send on WhatsApp** at issue | `TokenForm.jsx` | the desk had the patient in front of it and no way to send the number |
| slip attachment in the shared composer | `MessageSheet.jsx` | one composer, still consent-aware and still logged |
| message says the slip is attached | `messages.mjs` (`withSlip`) | the text and the image describe the same thing |
| print only the slip | `styles.css` | the dead `.slip` rule is removed, not left behind |

**Before.** `TokenForm.jsx` issued a token and showed a card with **Done**,
**Print slip** and **Next patient**. There was **no WhatsApp send at that moment**
— the composer and `tokenMessage()` existed, but only on the Queue and the day
board, i.e. later. And **Print slip** was a bare `window.print()` on the modal:
`.slip` was a CSS rule (`styles.css:559`, `position: fixed` inside `@media print`)
that **no JSX element ever used**. What reached the printer was the app behind a
dialog, not a slip.

**The redesigned slip.** A proper 80 mm counter slip: clinic initials, name,
address and phone on the brand-colour header; `YOUR NUMBER` over a 62 pt token;
date and time; a tinted queue strip (`3 patients are ahead · about 45 min` or
`You are next — please wait here`); the patient name and ID; doctor, visit and
fee; and a two-line "wait in the lounge" footline. `Print slip` now injects a
scoped `@page { size: 80mm 170mm }`, hides `#root` and prints a portal copy of
the slip outside it, then cleans up on `afterprint` so every other screen keeps
its A4 paper.

**The image with the message — and the platform limit.** This is a static app
with no server and no WhatsApp Business credentials; every message leaves through
`wa.me` from the clinic's own number. **A `wa.me` link can carry text but not an
image attachment.** Rather than pretend otherwise:

- **Share image + message** — on a device with Web Share file support, one OS
  sheet hands the slip PNG *and* the exact message text to the app the desk picks
  (WhatsApp). Both arrive together. A cancelled share is not logged as sent.
- **Download slip PNG** — on a desktop browser that cannot share files, the desk
  downloads `Token-T-14-Aarav-Sharma-2026-11-02.png` and attaches it in WhatsApp
  Web. The composer says this in plain words instead of hiding a disabled button.
- **Text only / Open WhatsApp** — the existing `wa.me` hand-off remains.
- `tokenMessage({ withSlip: true })` adds one line: *"Your token slip (T-14) is
  attached as an image — please show it at the desk."* Opt-out and unusable-number
  refusals still win, and `opened` / `sent` / `copied` are logged exactly as before.

A **WhatsApp Cloud API** send would need a server, a phone-number ID and a token;
that is a different product decision, not a missing dependency. Recorded as a
deviation in `docs/ARCHITECTURE.md` §4.1.

**One source of truth.** `tokenSlipSvg(model)` returns a standalone SVG — explicit
`xmlns`, width, height and viewBox, inline fills, a system font stack, no external
image/font/stylesheet — so it can be rendered by React as a percent-encoded data
URI, printed, drawn onto a canvas and asserted in a test. The first draft used
`dangerouslySetInnerHTML`; the clean-clone gate caught it (`check:contributing`
allows no raw HTML opt-outs, and an untracked file is invisible to that scan).
An `<img>` is both safer and just as sharp, and it is what ships. Every human-supplied value is XML-escaped and
clipped (`A & "B" <b>` cannot inject markup, a long name cannot overflow the
box), and `brand_color` is sanitised to a hex colour before it reaches an
attribute. The four existing composer callers are unchanged: `slip` is optional.

**Verified.** 14 tests in `tests/token-slip.test.mjs` (colour/escaping/clipping,
the model reading the domain helpers, SVG self-containment, the data URI and XML
injection, filename, message line and five wiring ratchets); an SSR smoke at
`tools/token-slip-smoke/` with **41 checks** renders the real issued panel, the
composer with the slip preview and exact text, the desktop fallback, the composer
without a slip, the opt-out refusal, a hostile name, the inert print portal and
the whole issue form. **No change** to the schema, any RPC, the store, seeds or
`SCHEMA_VERSION`; the lib census goes to 50 modules (22 import nothing).

## [1.35.2] — 2026-11-02 · schema 19

**A date filter on Patient records / All.**

The register had a search box, a sort selector and five tabs — two of which are
already *fixed* date rules ("New this month", "Not seen recently") — but no way to
choose a date. A desk wanting "everyone registered in the first week of November"
could only export all patients and filter the CSV by hand.

| Change | File | Why |
| --- | --- | --- |
| pure date rules | `src/lib/patient-dates.mjs` (new) | no rule belongs inline in JSX; the two dates, the inclusive range and the presets are testable on their own |
| **Date to filter**, **From**, **To**, **Quick range**, **Clear dates** bar under the tabs | `Patients.jsx` | there was no date control at all |
| both **Registered** and **Last seen** selectable | `queue`-free `patient-dates.mjs` + page | the request did not say which date; covering both avoids guessing wrong |
| the filtered set feeds search, the All count, the list and Export | `Patients.jsx` | a filter that only changes the visible rows while Export writes everything is a trap |

- **Two dates, one picker.** **Registered** reads `created_at` (the default, and the
  same date the "New this month" tab uses); **Last seen** reads the permission-aware
  `lastSeen(p.id)`, which falls back to completed appointments when the front desk
  cannot read consultation rows. The page passes `(p) => lastSeen(p.id)` into the
  pure module — the first draft passed `lastSeen` directly, whose argument is an
  **id**, not a row, and "Last seen" silently matched nobody. Caught by the SSR
  smoke, not by reading the code.
- **Inclusive range, no surprises.** `isoDay()` takes the first ten characters of a
  timestamp or a plain date and refuses impossible days (`2026-02-30`); a
  half-typed bound is dropped rather than treated as an error; a reversed range
  shows *"The start date is after the end date."* in a `role="alert"` block and
  keeps every row rather than showing an empty register. A row with no date is
  excluded while a filter is active, and an inactive filter returns the **same
  array** it was given — so with no dates set the register is exactly what it was.
- **Quick ranges.** Today, Last 7 days, This month, Last 30 days and Last 90 days,
  all ending on the clinic's local day and inclusive of both ends. Editing a bound
  by hand clears the preset so the selector never lies about what is selected.
- **One filtered set, everywhere.** `dateScoped` feeds `patientSearch`, the `All`
  tab count, the list, the "N patients" head and `exportCsv`. An `aria-live` line
  states the field, the range and the match count — *"Registered 1 Nov – 10 Nov ·
  3 of 6 patients"*. `?from=…&to=…&dateField=…` opens a pre-filtered register
  (sanitised through `isoDay`), which also makes a filtered view server-renderable.
- **Verified.** 10 tests in `tests/patient-dates.test.mjs` pin the two fields, the
  presets' arithmetic, inclusive bounds, reversal, undated rows, the permission
  callback and three page-wiring ratchets. An SSR smoke at
  `tools/patient-dates-smoke/` (28 checks) renders the real screen: the unfiltered
  register with every control and `All (6)`, a `1–10 Nov` range with only the three
  in-range names, the **Last seen** field matching visits rather than
  registrations, a reversed range showing the alert while keeping all rows, and a
  malformed link that opens plain rather than broken.
- **Plan.** This request was not in the original nine; it is item 11 of
  `docs/PLAN-v1.33.md` (§11) and ships as a patch release, v1.35.2, so items 3–9
  keep their slots. The lib census goes to 48 modules (22 import nothing) in
  `docs/ARCHITECTURE.md`. **No change** to the schema, any RPC, the store, seeds
  or any other screen.

## [1.35.1] — 2026-11-02 · schema 19

**Separate Consult / Done for each token in the room.**

Asked for after v1.35.0 shipped: *"Now in the room need saparate info like
Consult/Done for each token in room talking and Waiting in room"*. v1.35.0 showed
both people but kept a **shared** action row at the bottom of the card — one
**Consult** that only ever opened the first patient (`row.seats[0]`) and a row of
**Done** buttons detached from the person they completed. With two patients in the
room, "Consult" was ambiguous and the second patient had no consultation control
at all.

| Change | File | Why |
| --- | --- | --- |
| each seat is a self-contained block: token, name, wait, status badge, **Consult**, **Done** | `Queue.jsx` | the actions belonged to the card, not to the patient |
| `consultLabel` / `doneLabel` / `token` on every seat | `queue.mjs` (`roomSeats()`) | two identical "Consult" buttons are indistinguishable; the naming rule must not be written inline in JSX |
| `Consult` opens `seat.appt`; `Done` completes `seat.appt` | `Queue.jsx` | v1.35.0's Consult was hard-wired to `row.seats[0]` |

- **Both seats get both buttons.** The Talking token (T-09, large) and the Waiting
  in room token (T-10, small type) each render their own information and their own
  two actions. With two people in the room the labels name their token —
  **Consult T-09 / Done T-09** and **Consult T-10 / Done T-10** — with matching
  accessible names (`aria-label="Consult T-09"`, `aria-label="Mark T-09 done"`),
  so the desk can never open or finish the wrong patient by mistake. With one
  person the labels stay plain **Consult / Done**.
- **The second seat's information is richer too**: it now shows the patient's name
  in bold small type, their wait (`humanWait(waitedMinutes(appt))`) and their
  appointment time, alongside the **Waiting in room** badge — not just a token.
- **"Call … in" stays a card-level action.** It is the only button left outside a
  seat, because it acts on the *next* patient at the desk rather than on anyone in
  the room. The `2 / 2` badge, the disabled "Call next" and the on-screen refusal
  are unchanged.
- **Rules stayed pure.** `roomSeats()` now returns `token`, `consultLabel` and
  `doneLabel` computed from the number of people in the room; the page only renders
  them. `tests/queue-room.test.mjs` gains 2 tests (the labels for one, two and
  three seats, and a ratchet that both buttons are bound to `seat.appt` inside the
  seats map rather than a shared row). The SSR smoke gains 9 checks: each token's
  own Consult and Done by accessible name, exactly two of each, no unlabelled
  shared button, and a one-seat board with exactly one plain pair that still offers
  the second call.
- **No change** to the room limit, the board's shape, the schema, any RPC, the
  store, the display or the dashboard. Recorded in `docs/PLAN-v1.33.md` §5 and
  `docs/ARCHITECTURE.md` §4.1.

## [1.35.0] — 2026-11-02 · schema 19

**"Now in the room" shows everyone in the room — both of them.**

A consulting room holds two patients: one talking, one waiting inside. The board
only ever returned the first, so a second patient called in was in the data and
invisible on every screen. Asked for as: *"Now in the room should show whos in
room the limit is 2 all 2 should able to see in room … if T-09 is Talking then
next T-10 is wating in room should visibel in small font"*.

| Change | File | Why |
| --- | --- | --- |
| `inRoom` (all tokens), `roomCount`, `roomLimit`, `canCallNext`, `roomFull`, `seats` | `queue.mjs` | `queueBoard()` returned exactly one `serving` (`in-consult`, first by token), while "Call next" flipped a second token to `in-consult` unconditionally |
| the first seat **large / Talking**, the rest **small type / Waiting in room**, and a `N / 2` badge | `Queue.jsx` | the card showed one person and labelled the whole room "Talking" |
| one gate on all three call-in controls | `Queue.jsx` | "Call next", the room card and every table row each wrote `in-consult` with no limit check |
| the display lists both tokens; "Please wait" when full | `Queue.jsx` (`WaitingDisplay`) | the lounge told a third patient to "Proceed" into a full room |
| "N in the room" counts **people**, and the strip lists both tokens | `Dashboard.jsx` | the count counted doctors with someone in the room, not the people in them |

- **The bug, precisely.** `queueBoard()` built `serving` as
  `mine.filter(a => a.status === 'in-consult')[0]`. "Call next" then did
  `setStatus(row.next, 'in-consult')` with no guard, so a second call produced two
  `in-consult` rows while `serving` still named only the first. The queue card, the
  waiting-room display and the dashboard all read that single value — the second
  patient appeared nowhere. The board now returns `inRoom` in token order and keeps
  `serving` as `inRoom[0]`, so every older reader is untouched.
- **One limit, one place.** `ROOM_LIMIT = 2`, `canCallNext(inRoom)` and
  `roomFullMessage(inRoom)` are pure functions in `src/lib/queue.mjs`; the two seat
  labels come from `roomSeats(inRoom)` (first `Talking`/`accent`, the rest `Waiting
  in room`/`warn`), not from an inline JSX conditional. `logic.mjs` re-exports all
  four by identity — its surface goes from 88 to **92** names, and
  `tests/logic-modules.test.mjs` is repointed to 92, not weakened.
- **Every door uses the same gate.** `callIn(row, appt)` is the only function that
  writes `in-consult`. It recomputes `queueBoard()` from the store **at click time**
  rather than trusting the row that was rendered (a stale tab can still show one
  seat free), and holds the token id in a ref while the write is in flight so two
  fast clicks cannot use the same seat twice. "Call next" is additionally disabled
  with the reason on screen; the table-row buttons stay enabled so pressing one on
  a full room shows the toast: *"Room is full — T-09 and T-10 are already in the
  room. Mark one as seen before calling another."* Nothing is written.
- **The third screen.** The waiting-room display lists both tokens (the second in
  small type) and switches "Please proceed" to "Please wait" when both seats are
  taken. The dashboard's total now counts people, so "2 in the room" with one
  doctor is correct for the first time, and its token strip prints `T-09 · T-10`.
- **Verified by rendering, not only by reading the rules.** `tests/queue-room.test.mjs`
  (12 tests) pins the two seats, the refusal sentence, the people-vs-doctors count,
  a call filling the second seat, completing one freeing it, the unchanged
  one-token board, the barrel identities, and three page-wiring ratchets with
  comments stripped before matching. An SSR smoke at `tools/queue-room-smoke/`
  renders `<Queue />` and `<WaitingDisplay />` with T-09/T-10 in the room: both
  tokens are present, T-09 is the only 1.7rem span, T-10 sits in a `tiny` span,
  `2 / 2` and the refusal are on screen, "Call next" is disabled, T-11 stays at
  the desk, no `undefined`/`NaN`/`[object Object]` leaks, and a one-seat board
  still offers the second call.
- **Plan order.** `docs/PLAN-v1.33.md` item 5 was scheduled as v1.37.0; it ships
  now as **v1.35.0** because it was asked for next, the same reason onboarding
  shipped as v1.34.0. Items 3 and 4 move to v1.36.0 and v1.37.0; items 6–9 keep
  their slots. Recorded in the plan's status line and in `docs/ARCHITECTURE.md` §4.1.
- **No change** to the schema, to any RPC, to `store.update()`, or to seeds and
  existing data. A clinic with one person in the room sees exactly the card it saw
  yesterday, plus a `1 / 2` badge and a "Call … in" button for the free seat.

## [1.34.0] — 2026-11-02 · schema 19

**"Set up your clinic" now keeps the answers it asks for.**

The first screen every clinic sees was three steps of questions and three ways of
losing the replies: the clinic's phone and the doctor's phone were the same field,
the hours and the follow-up window were collected and dropped by the database, and a
fee that could not be read quietly became ₹500.

| Change | File | Why |
| --- | --- | --- |
| clinic phone and doctor phone are **two fields**, judged by **two rules** | `onboarding.mjs`, `Onboarding.jsx` | both steps bound `form.phone`; the last edit won and the clinic was created with the doctor's mobile as its contact number |
| hours, days off, sessions, GSTIN, follow-up window, doctor's registration are **written** | `schema.sql` (§19), `schema-tests.sql` | `create_clinic()` inserted the name, type, phone, email, address, two fees and the slot length — and nothing else; a clinic set up as 10:00–19:00, Sunday closed, was created at 09:00–20:00, open every day |
| every step validates **before** it advances | `onboarding.mjs`, `Onboarding.jsx` | only a name and a doctor's name were checked, at the last click, which then jumped the person backwards |
| a bad fee is an **error on the field**, not a silent default | `onboarding.mjs` | `try { moneyToPaise } catch { keep defaults }` meant "abc" charged ₹500 |
| a **review** step, and the draft **survives a reload** | `Onboarding.jsx`, `onboarding.mjs` | there was no summary before the button that creates a clinic, and a reload lost a half-filled address |
| "You can change all of this later", naming where | `Onboarding.jsx` | a first-run screen should not read as a contract |

- **The bug, precisely.** `form.phone` was bound in step 1 as the clinic's contact and
  in step 2 as the doctor's own number. Whichever was typed last reached
  `create_clinic()`, and the other was gone — so a clinic that typed its landline and
  then the doctor's mobile was created with the mobile as the front-desk number. The
  form now carries `clinic_phone` and `doctor_phone`, and the RPC puts each on the row
  it belongs to. They are also not the same *kind* of number: the clinic may be a
  landline (`022 4000 1200`, an STD code a patient can dial), while the doctor's must
  be a mobile (`6–9…`), because that is where a recall message goes.
- **A new schema release, and why it was not avoidable.** The set-up screen has always
  sent `open_time`, `close_time`, `follow_up_days`, `sessions`, `closed_weekdays`,
  `gstin`, `registration_no` and the doctor's day window. `create_clinic()` read none
  of them, so every clinic in the product started on the defaults regardless of what
  was typed — silently, because the created clinic looked fine. A client-side second
  write would have left a window in which the clinic exists with wrong hours, and
  would not have fixed the doctor's row at all. Schema 19 therefore replaces one
  function body: no column added, no default changed, every new key optional.
- **Backwards compatibility is the contract.** Every value is checked against the
  constraint that already governs its column — times by shape, `slot_minutes` against
  the seven allowed lengths, `follow_up_days` clamped to the column's 3–45 (it is
  *not* the 0–180 the original column carried before schema 12), fees inside
  0–99,999,999, weekdays to 0–6, sessions through `sessions_valid()` — and anything
  that does not fit falls back to the pre-v1.34.0 default. A payload with only a name
  creates exactly the clinic it created before, which is the case the older clients
  in the field will keep sending. `SUITE M` in `supabase/schema-tests.sql` pins all
  four cases: the full payload, the doctor's row, the name-only payload, and a
  deliberately unreadable one.
- **Verified against a real database.** The four `SUITE M` cases were run on
  PostgreSQL 17 with an `auth` stub (`auth.uid()`, `auth.jwt()`, `request.jwt.claims`
  as Supabase provides them): the whole schema applies cleanly, `app_schema_version()`
  reads 19, and a clinic created with 10:00–19:00, Sunday and Saturday closed, a
  21-day follow-up and a 20-minute slot reads back with every one of those values on
  the clinic row and the doctor's own phone, registration number, hours and fees on
  the staff row. §19 carries the version guard every earlier migration has, so
  re-applying the whole file on a database already at 19 skips it cleanly, and the
  file stays **one transaction** — a paste that fails half-way leaves nothing
  behind (the property `tests/schema.test.mjs` asserts).
- **The rules moved out of the page.** `src/lib/onboarding.mjs` holds the form's blank
  shape, the three validators, the two payload builders, the review rows and the draft
  (22 tests, `tests/onboarding.test.mjs`). Two of its tests are ratchets: the payload's
  key list must be a subset of what `create_clinic()` reads, and the SQL's follow-up
  clamp must equal `FOLLOW_UP_MIN_DAYS`/`FOLLOW_UP_MAX_DAYS` from `hours.mjs` — the
  same mirror-and-authority check that caught the plan prices being 10× too high in
  v1.28.0.
- **Smaller, in the same spirit.** The day's span (`open_time`/`close_time`) is derived
  from the sessions, so the legacy pair every pre-schema-12 screen still reads always
  describes the whole day; a second session is validated by `validateSessions()` — the
  function the Settings screen uses — so an overlap or a ten-minute session is caught
  here in the same words; the resume step is computed in the `useState` initialiser
  rather than an effect, so the first paint is already the right step; and the review
  body is a `ReviewStep` component so it can be rendered on its own (proved by an SSR
  smoke that renders all four steps and fails on a stray `undefined`, `NaN` or
  `[object Object]` in the text).
- **No change** to any other screen, to the RPC's signature, or to the client's
  `store.createClinic({ clinic, owner })` contract — only what travels inside the two
  jsonb payloads, which the function treats as optional.

## [1.33.0] — 2026-11-02 · schema 18

**Nine requests → one plan, and the first two shipped.**

`docs/PLAN-v1.33.md` turns the batch into eight releases, lowest risk first, each
ending with the full gate set: the follow-ups recall diagnosis, empty drug lines,
two patients in the room, a payment recorded once, owner-only invoice cancellation,
patient registration, and branches (which needs a schema release and three decisions
from the owner). This release is the plan plus its first item.

| Change | File | Why |
| --- | --- | --- |
| the **links** scroll, the rest is pinned | `styles.css`, `AppLayout.jsx` | `.sidebar` was a `100dvh` flex column with **no overflow**, so on a 1280×720 laptop the last links and the account row fell off the bottom and could not be reached |
| **Sign out** beside the account row | `AppLayout.jsx` | signing out existed only in Settings → My account and the mobile drawer; a shared front-desk machine had no way out of the sidebar |

- **The bug, precisely.** A flex child refuses to shrink below its content height
  unless it is told it may, so the column silently overflowed the viewport instead of
  scrolling. `.sidebar-scroll` wraps only the nav groups and carries
  `flex: 1 1 auto; min-height: 0; overflow-y: auto; overscroll-behavior: contain;
  scrollbar-gutter: stable` — the gutter so the labels do not shift when the scrollbar
  appears, and `contain` so scrolling the menu never scrolls the page behind it. The
  brand stays at the top, `.sidebar-foot` (plan card, account row) is `flex: 0 0 auto`
  at the bottom, and `.sidebar` itself is `overflow: hidden` so nothing can leak past
  the edge. The mobile drawer renders the same fragment, so both paths agree.
- **One way out, two doors.** `handleSignOut()` replaces the drawer's inline lambda and
  is used by both the drawer and the new sidebar icon button: one call to `signOut()`,
  one `navigate('/')`, a `signingOut` guard so a double click cannot sign out twice,
  `aria-label`/`title` for keyboard and screen-reader users, `disabled` while it runs,
  and **absent** in a demo workspace rather than dead.
- **Six new tests** (`tests/sidebar-nav.test.mjs`): the sidebar does not scroll and the
  links do, with `min-height: 0` present; the foot is outside the scroller and cannot
  shrink; all twelve destinations are still inside the region (the wrapper dropped
  none); sign-out is one implementation used by two controls, with the guard,
  the configured gate and the accessible name; and the drawer still carries its own.
- **Proved by rendering, not only by reading.** A shell smoke (kept at
  `tools/nav-smoke/`, not shipped) server-renders `<AppLayout>` inside the real store
  and auth providers: the scroll region is in the markup, all twelve destinations
  render inside it, and the sign-out control is **absent** in the demo build and
  **present** when a session is stubbed — the two runs differ exactly as they should.
- 600 tests across 34 suites, build clean, `check:pages` ✓, `check:contributing` 28/28,
  security suite ✓.

## [1.32.0] — 2026-11-02 · schema 18

**Architecture plan, step 5 sub-release 2 of 4: the licence composition leaves the
provider.**

`license.mjs` already decided what a subscription *means* — `licenseState`,
`canWrite`, `seatUsage`, `billingPeriod`, `extendPeriod`, all pure and all tested.
What sat inside `StoreProvider` was the composition around it: whose answer wins,
which writes are refused, and the row a demo click writes.

| File | Lines | Holds |
| --- | --- | --- |
| `src/lib/licensing-adapter.js` | **new** 121 | `resolveLicense`, `seatUsageCounts`, `writeGate`, `assertCanWrite`, `assertPlanIsLocal`, `demoPlanChange`, `demoRenewal`, `demoTrial` |
| `src/lib/store.jsx` | 999 → **981** | calls those once each, and passes the clock nowhere it does not need one |

- **Three restated rules became three named functions.** Every write path funnelled
  through `assertWritable`, every plan action restated "Central owns the plan", and
  the seat counts were three inline `filter`s. Now `assertCanWrite`,
  `assertPlanIsLocal` (applied at exactly three call sites, and a test counts them)
  and `seatUsageCounts`.
- **Two facts that were one expression.** `writeGate({ mode, license })` returns
  `{ writable, readOnly }` because the app has always had both: what a screen shows
  and what a write path enforces. They differ in exactly one case — a **demo**
  workspace shows itself writable (there is no server to refuse it) while its own
  lapsed sandbox trial still blocks the write. That was two different expressions on
  adjacent lines; it is now one function and a paragraph saying why. Collapsing them
  would either grey out every demo button or let a lapsed demo keep writing.
- **Central's silence is read-only, not free.** `resolveLicense()` holds the rule that
  a configured Central outranks the clinic's own row — a plan the clinic can write is
  a plan it can award itself — and that "Central has not answered yet" reads as
  `read_only` on the fallback plan. That row is one frozen constant, and the resolver
  hands back a fresh licence each call so no caller can mutate the shared one.
- **The demo arithmetic is named.** `demoPlanChange` (a plan starts now, ends one
  billing period later), `demoRenewal` — a payment buys the subscription's own term,
  twelve months on a yearly plan, never the hard-coded 30 days that once made a yearly
  clinic look broken — and `demoTrial` (the default plan, fourteen days out, keeping
  the row it was given). All three take `now`, so all three are deterministic.
- **The refusal sentences have one home.** `WRITE_BLOCKED_MESSAGE` moved here;
  `CENTRAL_MANAGED_MESSAGE` is imported and re-exported from `central-sync.mjs`
  rather than retyped, and a test fails if the sentence is ever copied.
- **Thirteen new tests** (`tests/licensing-adapter.test.mjs`): whose answer wins with
  Central on, off and silent; the seat split, including that only `active: false`
  hides a seat; the write gate across six statuses in both modes, including the demo
  divergence; both refusals; the three demo rows, including the yearly-renewal
  arithmetic and a nonsense term falling back to the plan's period. Plus the ratchet:
  `store.jsx` under 990 lines, no `licenseState`/`canWrite`/`billingPeriod`/
  `extendPeriod` call left in it, and the adapter importing neither React, Supabase
  nor the store.
- **One test repointed, not weakened.** `tests/subscription.test.mjs` asserted the
  renewal arithmetic lived in `store.jsx`; it now asserts it in the adapter, keeps the
  hard-coded-30-days guard on **both** files, and adds that the provider delegates
  (`demoRenewal(...)`) instead of growing a second period calculation.
- **A shipped defect this release also fixes.** Bumping the version with a shell
  rewrite truncated `package-lock.json` to zero bytes, and it was committed that way:
  every gate stayed green because the suite needs no dependencies to run, but
  `npm ci` refuses to install without a lock, so a fresh clone could not build. The
  lock is restored from v1.31.0 with the version bumped as text, and two tests now
  hold the line — the lock must parse, be a real lock, agree on the version with
  `package.json` and lock every declared dependency, and `version.js` must agree too.
  Found by the clean-clone verification, which is exactly what it is for.
- **No behaviour change and no API change.** `useStore()` returns the same keys; the
  licence, its seats, `writable` and all three plan actions behave as before.
  594 tests across 33 suites, build clean, `check:pages` ✓, `check:contributing`
  28/28, security suite ✓, and the provider smoke (demo build, no Supabase project)
  still renders with `writable:true · seats:3`.

## [1.31.0] — 2026-11-02 · schema 18

**Architecture plan, step 5 sub-release 1 of 4: the outbox and the cache leave the
provider.**

`store.jsx` was 1,031 lines with thirteen imports. `offline.js` already held the
queue itself — keys, TTL, `enqueue`, `backoffMs`, `classifySyncError`, the pure
`replayOutbox` — but the three parts that touch React and Supabase were written
inline inside `StoreProvider`, and nothing could reach them: not a unit test, not a
fake database, not a private-mode browser.

| File | Lines | Holds |
| --- | --- | --- |
| `src/lib/offline-queue.js` | **new** | `FLUSH_INTERVAL_MS`, `flushGuard`, `syncStateAfterFlush`, `supabaseOutboxDb(client)` |
| `src/lib/offline-cache.js` | **new** | the demo snapshot, `mirrorState`, `mergeRemoteRow`, `clearDemoSnapshot` |
| `src/lib/store.jsx` | 1,031 → **999** | the provider, now composing those decisions |

- **The four guards became a nameable answer.** `flushGuard({ mode, userId, online,
  flushing, queued })` returns `{ skip, reason, state }` — `not-live`, `in-flight`,
  `offline`, `nothing-queued` — so the sync pill's value travels with the decision
  instead of being a side effect of an early return, and the two guards that must
  *not* touch the pill return no state at all. `syncStateAfterFlush({ stopped })`
  keeps the distinction the person reading the screen cares about: a `retry`
  verdict is *offline*, anything else is *error*.
- **The adapter is injected, not imported.** `supabaseOutboxDb(client)` is the code
  that was inline, moved verbatim, with the client as a parameter — so `selectOne`'s
  id-or-`client_id` lookup, `PGRST116` read as "not there yet", the throw-on-refusal
  of `insert`/`update` and the idempotent `remove` are all now testable with a fake
  PostgREST that records the calls it receives.
- **A regression the build cannot see, caught before release.** Building the
  adapter in a `useMemo` looked harmless; a demo workspace has **no Supabase client
  at all** (`supabase` is `null` when no keys are configured), so the first render of
  the demo build threw. The provider smoke at `tools/store-provider-smoke/` renders
  `<StoreProvider>` with no keys and fails on exactly that; the adapter is now built
  only when a client exists, and a test holds it. Proved by mutation: restoring the
  eager version crashes the smoke, restoring the guard passes it.
- **The demo key is named once.** The reset button in Settings spelled
  `'myclinic.demo.v1'` itself; it now calls `clearDemoSnapshot()`, so the key, its
  read-validate rule (*a snapshot without a clinic is no snapshot*) and its
  private-mode tolerance have one home.
- **Nineteen new tests** (`tests/offline-queue.test.mjs`, `tests/offline-cache-mirrors.test.mjs` —
  *not* `offline-cache.test.mjs`, which has held the cache-TTL suite since v1.19.1; the name
  collision was caught before commit, so no test was lost):
  the guard truth table, the pill's transitions, the adapter against a recording fake
  (by id, by client id, no rows, refusal, idempotent delete, and no client at all),
  the snapshot round-trip and its five unreadable shapes, the demo/quota failures,
  and the row merge — existing row, `client_id` match, unknown row to the front, input
  not mutated. Plus the ratchet: `store.jsx` under 1,000 lines, no insert or
  `PGRST116` handling left inline, `offline-queue.js` importing neither React nor
  Supabase nor the store.
- **No behaviour change and no API change.** `useStore()` returns the same keys; the
  flush reads the outbox once instead of twice (the guard now consumes the ops it
  checked), and the retry timer reads its interval from `FLUSH_INTERVAL_MS` instead of
  a literal `20000`. 579 tests across 32 suites, build clean, `check:pages` ✓,
  `check:contributing` 28/28, security suite ✓.

## [1.30.0] — 2026-11-02 · schema 18

**Architecture plan, step 4: `Settings.jsx` becomes eight tab components.**

969 lines, ten `{activeTab === …}` blocks interleaved with the page state, the two
save handlers and three modals. A change to the invoice footer and a change to the
sync card touched the same file, and every tab's markup sat between the clinic
form and the plan picker.

| File | Lines | Holds |
| --- | --- | --- |
| `src/pages/Settings.jsx` | **275** | tab list, shared form state, save + export actions, the eight panels |
| `settings/ClinicTab.jsx` | 198 | clinic profile, hours, days off, public booking |
| `settings/BillingTab.jsx` | 118 | GST, UPI handle and QR, receipt footer |
| `settings/PlanDataTab.jsx` | 112 | plan, seat meters, export/import, reset — with its two modals |
| `settings/AppearanceTab.jsx` | 107 | theme, accent, density |
| `settings/AboutTab.jsx` | 106 | build, schema, changelog, recent errors |
| `settings/AccountTab.jsx` | 66 | my details, password, sign out |
| `settings/BrandingTab.jsx` | 65 | the two logo uploads and the preview |
| `settings/SyncTab.jsx` | 62 | queue, conflicts, the way into sync centre |
| `settings/MiniStat.jsx` | 10 | the stat tile sync and about share |

- **Moves, not edits.** Every panel is the original block, verbatim: indentation,
  comments, copy, class names, conditionals. Verified rather than asserted — for
  all eight tabs the extracted markup is byte-for-byte the v1.29.0 block once
  whitespace is normalised, and server-rendering the whole page before and after
  produces the same 2,151 characters of text.
- **The page still owns the state.** `clinic`, `profile`, `prefs`, `saving`, the
  password fields, the theme and accent, the three modals' open flags and both save
  handlers stayed put; panels receive exactly the values they read and nothing else.
  `clinicState`, `canEdit`, `role`, the toast, the navigate hook and `useStore()` are
  resolved where they are used, so no tab is handed the whole store as a prop bag.
- **Nothing was dropped on the way out.** The split was generated from a scan of
  every page-level binding each block referenced; the two derivations a tab needs
  but cannot compute itself (`savedSlug`, `typedSlug → publicLink`, `slugPending`)
  were caught by that scan and are passed explicitly — a missing prop would have
  put the guessed booking link back.
- **Eight tabs, not ten.** The plan's step 4 said ten; `visibleTabs` has held eight
  ids since 1.26 (clinic, branding, billing, account, appearance, sync, about,
  plan), so eight components is the whole surface. The document is corrected.
- **`Settings.jsx` is 275 lines, not the planned 200.** The plan's own description
  of the finished page — "the tab list, the shared form state and the save actions"
  — is what remains, and `saveClinic` + `saveProfile` alone are 110 of those lines
  with their explanations. Reaching 200 would mean moving the save actions into a
  hook, which is a separate, reviewable change (and is noted as the next
  opportunity in `docs/ARCHITECTURE.md`).
- **Eight new tests** (`tests/settings-tabs.test.mjs`): every tab id has a panel and
  no panel exists without a tab; the tab order, the eight ids and the `'clinic'`
  default are unchanged; the four owner-only tabs are still inside `canEdit`; no
  panel imports the page back, imports from `src/pages` paths, or reads the store as
  a module singleton; `MiniStat` has one definition; no panel writes to the database
  except the plan switch it always made; and the ratchet — page under 300 lines,
  every panel under 200.
- **No behaviour change.** 560 tests pass, the build is clean, `check:pages` and
  `check:contributing` (28/28) are green, and the only test edited is
  `tests/booking-link.test.mjs`, which read the copy-booking-link markup out of
  `Settings.jsx` as text: two assertions now read `settings/ClinicTab.jsx`, and a
  third was added asserting the page passes `savedSlug` to the tab, so the property
  that test guards is stronger than before.

## [1.29.0] — 2026-11-09 · schema 18

**Architecture plan, step 3: `logic.mjs` split behind a re-export barrel.**

852 lines, 88 exports — money, dates, tokens, invoices, patients, the queue,
reporting, validation, CSV and the clinic defaults in one file, cohesive by
*language* rather than by *responsibility*. A date fix and an invoice fix sat in the
same file, and unrelated edits collided.

| Module | Lines | Holds |
| --- | --- | --- |
| `money.mjs` | 123 | paise in, paise out; formatting, words, payments, `sumBy` |
| `dates.mjs` | 116 | the clinic's local day, months, ages, slot times |
| `text.mjs` | 33 | initials, title case, ordinals, slugs |
| `ids.mjs` | 36 | patient codes, invoice and prescription numbers, `nextId` |
| `appointments.mjs` | 66 | status vocabulary, slot generation, the day's list |
| `invoicing.mjs` | 86 | lines, totals, status, balance, outstanding, visit fee |
| `patients.mjs` | 63 | history, frequency, recalls |
| `queue.mjs` | 112 | token numbers, waits, the per-doctor board |
| `reporting.mjs` | 126 | month totals, series, performance tables |
| `validation.mjs` | 47 | the guards that stop a bad row before Postgres does |
| `constants.mjs` | 141 | clinic vocabulary and new-workspace defaults |
| `csv.mjs` | 31 | CSV export and the download shim |
| **`logic.mjs`** | **26** | **re-exports all 88 names — nothing else** |

- **The move is invisible.** `logic.mjs` re-exports every name from the same module,
  so no call site changed and no existing test was edited — including the two
  screens and the store that import it by name.
- **Seven tests hold the split** (`tests/logic-modules.test.mjs`): every re-export is
  the *identical object*, not a copy (`barrel.formatMoney === money.formatMoney`);
  the public surface is still exactly 88 names; the private helpers of
  `amountInWords` (`trim`, `ONES`, `TENS`, the rupee-group walkers) stayed private;
  no part imports the barrel, so the split cannot become a cycle; the modules sit in
  one dependency direction (`money → dates → … → reporting`); no part exceeds 200
  lines and the barrel must stay under 60 — a ratchet against the file growing back.
- One test was repointed, not weakened: the RBAC suite read `logic.mjs` for
  `canSeeConsultations = true`, which now lives in `reporting.mjs`.

**552 tests / 28 suites**, 28/28 contributing checks, 0 warnings. The library is now
**43 modules, 21 of them pure leaves** (no imports at all).

## [1.28.0] — 2026-11-09 · schema 18

**Architecture plan, step 2: the client mirror is pinned to the SQL authority —
and it caught real drift on its first run.**

Every rule in this app exists twice on purpose: Postgres decides, `src/lib` mirrors
so the UI never offers what the server would refuse. Nothing tested the pair, so a
change on one side was silent on the other.

- **`tests/schema-parity.test.mjs`** reads `supabase/schema.sql` as text and compares
  it with the client vocabulary — no network, no Postgres, no new dependency:
  - `plan_seat_limit()` ↔ `PLAN_LIMITS` (caps per plan and per seat kind, including
    `null` = unlimited)
  - `plan_price_paise()` ↔ `PLAN_PRICE_PAISE` and `planPrice(plan, { interval })`
    (monthly **and** the 20 % yearly figure)
  - both `check (plan in (…))` constraints ↔ `PLAN_IDS`, and the column default ↔
    `DEFAULT_PLAN`
  - `clinic_subscriptions.status` ↔ the `LicenseStatus` typedef in `license.mjs`
  - a guard that the two functions still exist, so a rename cannot make every
    comparison pass vacuously

- **It found drift immediately.** `plan_price_paise()` quoted the yearly price at
  **ten times** the value the mirror computes:

  | Plan | Monthly | Yearly (mirror) | Yearly (SQL, before) |
  | --- | --- | --- | --- |
  | Solo | ₹999 | ₹9,590.40 | **₹95,904** |
  | Growth | ₹2,499 | ₹23,990.40 | **₹239,904** |
  | Multi-clinic | ₹5,999 | ₹57,590.40 | **₹575,904** |

  Nothing in `schema.sql` calls that function, so no invoice was ever wrong — which
  is exactly why nobody noticed, and exactly why the authority must not disagree
  with its mirror. The three constants are corrected; because the function is
  defined with `create or replace`, reapplying that block on an existing project
  replaces it in place (no data is touched, no column changes).

- **Proved to bite, not just to pass.** Mutating Growth's doctor cap from 5 to 6 in
  SQL fails the suite with *"PLAN_LIMITS in src/lib/plans.mjs has drifted from
  plan_seat_limit() in schema.sql"*. Reverted, green again.

**545 tests / 27 suites**, 28/28 contributing checks, 0 warnings.

**To pick up the SQL fix on an existing project:** re-run the licensing block of
`schema.sql` in the Supabase SQL editor (it is `create or replace`, so it is safe to
re-run); the app does not depend on it.

## [1.27.0] — 2026-11-09 · schema 18

**Architecture plan, step 1: one source for the plan vocabulary.**

Before this release the three plan ids were written down in eight files:

| File | What it kept |
| --- | --- |
| `lib/license.mjs` | caps, order, price table, seat-message names |
| `lib/logic.mjs` | the marketing catalogue (names, prices, taglines, features) |
| `lib/central-sync.mjs` | Central tier → plan |
| `lib/store.jsx` | two fallbacks (`'growth'`, `'solo'`) |
| `components/AppLayout.jsx` | the sidebar label, as a nested ternary |
| `pages/Settings.jsx` | plan name, price and both seat caps, as ternaries |
| `pages/Subscription.jsx` | its own `PLAN_BLURB` map |
| `pages/Team.jsx` | the seat line, as a ternary |
| `pages/Landing.jsx` | `plan.id === 'chain'` for the sales-led plan |

Adding a fourth plan was a nine-file edit, and a missed file showed itself as a
price on one screen disagreeing with the cap on the next.

- **`src/lib/plans.mjs`** now owns the vocabulary: `PLAN_IDS`, `PLAN_LIMITS`,
  `PLAN_PRICE_PAISE`, `PLAN_LABEL`, `PLAN_SIDEBAR_LABEL`, `PLAN_BLURB`,
  `PLAN_SEATS`, the `PLANS` catalogue and `CENTRAL_TIER_TO_PLAN`, plus the lookups
  that replace the ternaries — `planId()`, `planLabel()`, `planSidebarLabel()`,
  `planLimits()`, `planRow()`, `planPrice()`, `planForTier()`, `planNeedsSales()`.
  `DEFAULT_PLAN` is the middle plan (unknown input); `FALLBACK_PLAN` is the
  smallest (a licence failure must never read as an upgrade).
- **Public surfaces unchanged.** `license.mjs` re-exports `PLAN_LIMITS` /
  `PLAN_ORDER` / `planPrice`, `logic.mjs` re-exports `PLANS`, and
  `central-sync.mjs` re-exports `CENTRAL_TIER_TO_PLAN` — every existing import
  still resolves to the same object, so no call site and no test had to move.
- **Two intentional differences, both named.** A quoted plan id can no longer
  appear outside `plans.mjs` (enforced by a test that scans `src/`), and the seat
  message reads *"1 doctor seat … 5 doctor seats"* instead of *"1 doctors seat"*
  (the count now agrees with the noun; one existing assertion updated).
- **9 new tests** (`tests/plans.test.mjs`): order and defaults, catalogue-vs-map
  agreement, normalisation of unknown input, monthly/yearly pricing and the `null`
  for a plan not on sale, the sales-led plan, tier translation, the re-exported
  names, and the licence rules behaving exactly as before the move.

The database is still the authority for caps and prices; `plans.mjs` is its
mirror. **Step 2** (`tests/schema-parity.test.mjs`) pins the two together.

**538 tests / 26 suites**, 28/28 contributing checks, 0 warnings.

## [1.26.1] — 2026-11-09 · schema 18

**`docs/ARCHITECTURE.md`: the design, measured, with the debt written down.**

No application code changed in this release. The new document records:

- **The shape**: a functional core with an imperative shell — 30 modules under
  `src/lib`, **17 of which import nothing**; one class in the app
  (`ErrorBoundary`, because React requires it); the dependency arrow points down
  only (`grep 'import .*components/' src/lib` returns nothing); Postgres is the
  authority and the client is its mirror.
- **The SOLID scorecard**, graded in the functional translation of each letter
  because there are no interfaces or hierarchies to substitute into:

  | Principle | Grade | The measurement behind it |
  | --- | --- | --- |
  | Single Responsibility | C+ | pure leaves vs `store.jsx` 1,030 lines, `Settings.jsx` 965 / 10 tabs, `logic.mjs` 88 exports |
  | Open/Closed | B− | 2 `switch` statements in all of `src/`; a new refusal code = 2 files, a new plan = 8 files + `schema.sql` |
  | Liskov | n/a → B | no hierarchies; one silent widening (`PLAN_LIMITS[plan] ?? growth`) |
  | Interface Segregation | C | 32 files call `useStore()`, which spreads `...state` and publishes 30+ keys |
  | Dependency Inversion | A− | 3 files import the Supabase client; `central-sync.mjs` takes `fetch`/`storage`/`now` |

- **The honest failures**: the store god object; the plan vocabulary in eight
  files; every business rule duplicated between JavaScript and SQL with nothing
  testing the pair; `logic.mjs` as a "utils" gravity well.
- **The DIP lesson from 1.25.1**, stated as a rule: *injection without a default,
  and without a test through the real boundary, is an incompleteness — not a
  virtue.*
- **A five-step refactor plan ordered lowest risk first**, one release each:
  1. `src/lib/plans.mjs` — one source for the plan vocabulary (v1.27.0)
  2. `tests/schema-parity.test.mjs` — fail when the JS mirror and the SQL
     authority disagree (v1.28.0)
  3. `logic.mjs` split behind a re-export barrel, no call site touched (v1.29.0)
  4. `Settings.jsx` split into its ten tabs (v1.30.0)
  5. `store.jsx` split by capability in four sub-releases, ending with
     `DataContext` + `ActionsContext` + selector hooks (v1.31.0+)

  Each step lists its acceptance check, its blast radius and its rollback. The
  standing rules for all five: no new dependency, no public API change, no
  behaviour change, no test deleted, version bumped in lockstep.

**529 tests / 25 suites**, 28/28 contributing checks, 0 warnings.

## [1.26.0] — 2026-11-09 · schema 18

**One ending for every visit, and three things taken off the screens they were
cluttering.**

### The visit flows token → consultation → prescription → invoice → follow-up

The audit, before the change — the same save, five different endings:

| Saved from | What happened |
| --- | --- |
| Dashboard | “Chart updated. Billing is one tap away.” — while the invoice that save had just raised was hidden behind Billing → the invoice |
| Token queue | nothing at all |
| Appointments | nothing at all |
| Consultations list | jumped to the invoice, skipping the prescription slip the patient was waiting for |
| Patient chart | same jump to the invoice |

- **`src/lib/visit-flow.mjs`** (pure, 12 tests) holds the five steps and answers
  the two questions those screens were each guessing at: *where is this visit*
  (`visitFlowState`) and *what is the next step* (`visitNextActions`). A visit is
  complete when the patient has a slip, a bill and a return date — not when the
  note was saved.
- **`VisitNextSteps`** is the one ending, mounted once in all five places: a chip
  row (Token ✓ · Consultation ✓ · Prescription · Invoice · Follow-up), a summary
  of the chart, the invoice and the follow-up, and a footer that offers only what
  is missing — **Collect ₹x**, **Print slip**, **Follow-up 19 Nov**. The first
  entry is the primary button, in the order the counter works: money, then the
  slip, then the return date.
- **No duplicate bills from the queue.** “Bill” was unconditional on every
  completed token, so a second tap after “Save & bill” raised a second invoice for
  the same visit. `invoiceForVisit()` matches on `appointment_id` first, then on
  *this patient, that day*, never on a voided invoice — so the button now reads
  **Collect ₹x** and opens the payment sheet on the bill that already exists, and
  only says **Bill** when nothing has been raised.
- **The follow-up is one tap:** prefilled with the date the doctor wrote down (or
  the clinic's `follow_up_days`), the same doctor, and a reason taken from the
  diagnosis.

### Off the screens

- **Settings → Plan & data:** the link to `#/setup` is gone. The setup guide is a
  developer page; the owner-facing tab no longer advertises it. (The one remaining
  link lives in *My account* and only renders in an unconfigured build, where it
  is the only useful thing on the card.)
- **Dashboard:** the **Day close** button is gone from the header. Day close keeps
  its sidebar entry and its screen for the role that holds `day:close`; it just no
  longer competes with *Issue token* on the home screen.
- **Subscription:** the **Central Auto-Sync** diagnostics card is no longer
  mounted. The component, its probe and its tests stay in the tree — it is the
  owner's debugging surface, not something a clinic should meet on the billing
  page.

**529 tests / 25 suites**, 28/28 contributing checks, 0 warnings.

## [1.25.2] — 2026-11-09 · schema 18

**The Cloudflare deploy never started.** The build was green; the deploy command
was not.

```
19:26:09  [plugin myclinic:scoped-obfuscation] obfuscated: license.mjs, central-sync.mjs
19:26:09  Success: Build command completed
19:26:09  Executing user deploy command: npx wrangler deploy
19:26:21  ✘ [ERROR] Error parsing file: /opt/buildhome/repo/vite.config.js
19:26:21  Failed: error occurred while running deploy command
```

- **What was wrong.** Nothing in `vite.config.js` — it is valid ESM and `vite
  build` consumes it happily. With no wrangler configuration present, `wrangler
  deploy` cannot tell what it is deploying, so it falls back to *framework
  detection*: it bundles `vite.config.js` with esbuild to read it. That follows
  the config's `javascript-obfuscator` import into Vite's own rolldown graph,
  which dynamically reaches for two optional peers this project deliberately does
  not install (`esbuild`, `@vitejs/devtools/config`). The resolution failure is
  reported as **"Error parsing file"** — which reads like a syntax error in a
  file that is fine, and sends you looking in the wrong place.

  Reproduced locally with the same wrangler 4.158.0 against this repo: the same
  message, and `esbuild --bundle vite.config.js` names the two unresolved peers.

- **The fix.** `wrangler.jsonc` at the repository root declares
  `assets.directory: "./dist"` and **no `main`**, so there is no Worker script to
  detect and nothing to bundle. Verified with `wrangler deploy --dry-run`:
  `✨ Read 31 files from the assets directory /home/user/myclinic/dist`,
  `Total Upload: 0.32 KiB` — assets only. `not_found_handling` is deliberately
  `none`: hash routing means the server is only ever asked for `/` and real
  files, and an SPA fallback would answer `200` + `index.html` for a missing
  hashed chunk, turning a broken deploy into a white screen.

- **Cache policy travels with the files.** `public/_headers` ships in the build,
  so Workers, Pages and Netlify alike serve `index.html` and `sw.js` with
  `no-cache, must-revalidate` and `/assets/*` as
  `public, max-age=31536000, immutable`. A CDN-cached `sw.js` pins the whole
  clinic to an old bundle for the TTL — the deploy reports success and the app
  behaves stale, which is the worst failure shape there is.

- **Tests.** Three cases in `tests/deploy-config.test.mjs` read the deploy config
  from disk: `assets.directory` is `./dist`, no `main`, `not_found_handling` is
  `none`, and `_headers` keeps the worker and the shell uncached. Detection
  cannot come back by accident. **517 tests.**

- **Deploying elsewhere changes the origin** — and `p_origin` is part of the
  licence check. If this build is served from `https://<name>.<subdomain>.workers.dev`
  or a custom domain rather than `https://rajeshlande.github.io`, the Central
  subscription rows must carry that new origin **before** clients open it, and
  the new origin must be added to Supabase → Authentication → URL Configuration
  (Site URL + Redirect URLs), or confirmation and reset links bounce. A refusal
  deletes the sealed lease in the same call; there is no grace on a refusal.

## [1.25.1] — 2026-11-09 · schema 18

**The client never called Central. One missing dependency injection.**

- **What was wrong.** `syncCentralSubscription()` took `fetch` as an injected
  dependency so tests could run without a network — and no caller in the app ever
  passed one. `src/lib/central-sync.mjs` threw `no fetch` before opening a socket,
  the `catch` around it relabelled that build fault as "could not be reached", and
  the client fell into the offline branch. The central project has therefore
  received **zero** requests since the feature shipped: no `activated_machines`
  row, no `last_heartbeat`, nothing to show but *Awaiting Connect*. The published
  bundle, the key, the origin and CORS were all correct the whole time.

  Proof, against a scratch copy of the 1.25.0 module with `globalThis.fetch`
  stubbed: `code: offline`, `offline: true`, reason *"Central Auto-Sync could not
  be reached…"*, and **0 HTTP requests made**. Against the fixed module, the same
  call: `code: ACTIVE`, **1 request**. Both runs are in the release notes below.

- **The fix.** Both `syncCentralSubscription()` and `probeCentralReadiness()` now
  resolve their fetch as: the injected `fetchImpl` if given, else
  `globalThis.fetch`, else nothing. Every other injected dependency (`storage`,
  `now`) is untouched, as are the 8 s `AbortController` timeout, `mode:'cors'`,
  `credentials:'omit'` and `centralHeaders()` — `apikey` only, `Authorization:
  Bearer` only for a legacy `eyJ…` anon key, never a session JWT. No second
  Supabase client, no sealed-lease change: `CENTRAL_SEAL_FIELDS` and the v2 seal
  are exactly as they were.

- **A build fault can no longer masquerade as an outage.** No fetch anywhere →
  code `FETCH_UNAVAILABLE` and *"This build cannot make HTTP requests…"*, shown on
  the diagnostic card in red with its own sentence. Anything else thrown from the
  call → `CLIENT_ERROR`. The offline / `OFFLINE_GRACE` branch is now reachable
  only for a real transport failure: a `TypeError` from `fetch`, our own abort, or
  a 5xx. A build fault never reads the sealed lease and never says "could not be
  reached".

- **The card renders refusals verbatim.** Central's `code` and `reason` are
  printed as they arrive, `match_mode` when present, plus one explanatory sentence
  per code — `SUBSCRIPTION_NOT_FOUND`, `ORIGIN_MISMATCH`, `SEAT_LIMIT_REACHED`,
  `SUBSCRIPTION_PAUSED`, `SUBSCRIPTION_EXPIRED`, `RATE_LIMITED`, `INVALID_EMAIL`,
  `INVALID_ORIGIN`, `MISSING_IDENTITY`, `FETCH_UNAVAILABLE` — and the existing
  sentence about which pair (owner email + origin) Central compares against its
  pinned row.

- **Six regression tests, written the way the browser runs.** The old suite always
  injected a fake fetch, which is exactly why it could not see that the app
  injected none. The new ones go through `globalThis.fetch` and assert: one POST to
  `${url}/rest/v1/rpc/sync_clinic_subscription` with the central `apikey` and the
  `{p_email, p_origin, p_device_id}` body, a sealed cache entry and a mirror row on
  an allowed answer; the same for the probe with the health-check body and
  `schemaVersion`; `FETCH_UNAVAILABLE` (never `offline`, never `OFFLINE_GRACE`)
  when no fetch exists anywhere — including with a valid sealed lease on disk; and
  that a real `TypeError` and a real abort still reach the outage branch while a
  generic error becomes `CLIENT_ERROR`.

- 514 tests, 28/28 contribution rules, build, Pages check and `test:security`
  clean. No schema change, no new secret, no new dependency.

## [1.25.0] — 2026-11-09 · schema 18

**Central Auto-Sync is now observable from the client.** Every clinic showed
*Awaiting Connect* on the central dashboard, and nothing in myClinic said why.

- **Why Central could not say.** `public.sync_clinic_subscription()` inserts an
  `activated_machines` row only on the fully allowed path; every refusal
  (`SUBSCRIPTION_NOT_FOUND`, `ORIGIN_MISMATCH`, `RATE_LIMITED`,
  `SEAT_LIMIT_REACHED`, `SUBSCRIPTION_INACTIVE`) returns before it, and no attempt
  log exists. "The client never called", "the client called and was refused" and
  "this build has no central project" are the same picture there. The central
  project is unchanged; the client now reports itself.

- **What was ruled out, on the deployed site** (all checks re-runnable):
  `https://rajeshlande.github.io/myClinic/assets/index-*.js` contains **both**
  environment values — `VITE_CENTRAL_SUPABASE_URL = https://inaqzvzfongngahxptzw.supabase.co`
  and a central `eyJ…` anon key whose `ref` claim is the same project — so
  `centralSyncConfig()` is `enabled: true` and the Variables *did* reach the
  build. The zero-side-effect probe against that project answers
  `{"ok":true,"sync_ready":true,"schema_version":2}`, and the CORS preflight for
  `Origin: https://rajeshlande.github.io` is allowed. Reachability, key type and
  the RPC all check out, which leaves the **pair** — the owner email and the
  origin Central has pinned — and the client had no way to say so.

- **The card.** Settings → Subscription (owners only) gains **Central Auto-Sync**:
  configured yes/no with the config's own reason, the central host, live or demo
  mode, the resolved owner email **masked, with the field that produced it**
  (owner row / clinic / billing / session), the origin, the device id (first eight
  characters), and the last attempt — timestamp, allowed/refused, `status`,
  `code`, match mode and the RPC's `reason` verbatim. Offline attempts say so and
  print the sealed lease's `expires_at` / `grace_until`.

- **Two buttons, two different questions.** *Sync now* calls the existing
  `syncCentralNow({ silent: false })`, prints the outcome inline and is disabled
  while a request is in flight. *Test Central connection* calls the new
  `probeCentralReadiness()`, which posts `{p_email:'', p_origin:'',
  p_device_id:'healthcheck'}` with the existing 8 s timeout and
  `credentials:'omit'`, and reports `{ok, syncReady, schemaVersion, httpStatus,
  error}`. It never writes to Central, and it is held for ten seconds — in the
  store, not only in the button — because Central rate-limits per IP. The card
  labels it as reachability, never as a licence.

- **One resolver, one vocabulary.** `resolveCentralIdentity()` replaces the
  inline chain and returns `{email, source}`; `centralStateFromResult()` replaces
  the inline state mapping so a refusal's `code` + `reason` reach the screen (and
  a test) intact. `maskEmail()`, `centralHostLabel()` and `readCentralDeviceId()`
  keep a render from minting a device id or leaking an address. No second status
  vocabulary was invented: `centralStatusLabel`, `centralMatchLabel` and
  `CENTRAL_STATUS_LABELS` are reused.

- **What did not change.** The seal: `CENTRAL_SEAL_FIELDS` is still exactly
  `allowed|status|tier|plan|expires_at|grace_until`, the version is still v2, and
  `started_at` / `match_mode` / `server_time` remain unsealed — a seal change
  would cost every deployed device its cached lease. Still no key in the repo, no
  second Supabase client, no session JWT leaving this project.

- 508 tests (10 new: the origin-pair rule, the identity order and its source, the
  mask, the host label, a refusal's code reaching `centralState`, the probe's exact
  body and headers — legacy `eyJ` key repeated as a bearer, modern
  `sb_publishable_` key not — plus the unconfigured, dead-network, 404 and
  wrong-body branches, and device-id reads that mint nothing). 28/28 contribution
  rules, build, Pages check and `test:security` clean. No schema change.

## [1.24.0] — 2026-11-02 · schema 18

**The subscription card says plan, start and end — and the licence authority is
gone.**

- **One card, three facts.** *Your subscription* used to lead with a price and a
  "valid until"; it now leads with what a clinic is actually asked for:

  ```
  Plan            Start date          End date
  Growth          01 Nov 2026         30 Nov 2026
  ```

  Start is `license.startsAt`, end is `license.endsAt`. The monthly/yearly toggle
  and the price are printed only when the clinic licenses itself — a centrally
  issued plan has commercial terms this build has no business quoting.

- **Where the start date comes from.** Central's answer carries `started_at`;
  `current_period_start` is accepted as the same fact under its table name. The
  chain is RPC answer → lease → sealed cache → local mirror row
  (`clinic_subscriptions.current_period_start`) → `licenseState().startsAt`, and
  five tests walk it end to end, including the offline fallback. **To light the
  start date up, the central RPC must return that column** — until it does, the
  card prints `—` rather than guessing.

- **`started_at` is deliberately outside the seal.** `CENTRAL_SEAL_FIELDS` still
  covers the six fields that decide whether a clinic may write. A start date
  grants nothing, and sealing it would mean bumping the seal version, which
  would cost every device its cached lease on upgrade for no security in return.
  `CENTRAL_UNSEALED_FIELDS` says so, and a test edits the date in the cache and
  asserts the lease stays usable.

- **A trial's start is derived, and only a trial's.** `trial_ends_at − 14 days`
  is exactly how `start_trial()` writes a trial, so that one date is arithmetic.
  Every other licence shows its stored start or `—`.

- **The separate "Managed centrally (Auto-Sync)" card is gone.** Match mode,
  last-sync time, the offline-grace date, the seal sentence and the error and
  offline banners now sit under the dates they describe. The schema version is
  no longer printed on this screen at all; the build number stays, because
  support asks for it.

- **The licence authority is removed from the client.** Deleted:
  `src/lib/authority.mjs`, `src/lib/authority-sync.mjs`, that panel and its
  store surface (`authority`, `authoritySync`, `syncAuthority`) and the boot
  phone-home, `scripts/check-public-key.mjs` with `npm run check:key`,
  `tests/authority.test.mjs` and `tests/public-key.test.mjs`, the
  `VITE_LICENSE_PUBLIC_KEY` / `VITE_LICENSE_ISSUER` plumbing in `.env.example`
  and both workflows (including the forty-line "did the key reach the bundle?"
  diagnostic), and `docs/LICENCE-AUTHORITY.md`, replaced by a shorter
  [`docs/SUBSCRIPTION.md`](docs/SUBSCRIPTION.md) that documents what actually
  exists.

- **What deliberately stays.** Schema 18's `authority_*` columns,
  `apply_authority_license()` (`service_role` only) and the rule that a bound
  clinic cannot renew, change plan or restart a trial locally. Dropping columns
  is a data-loss operation, so the columns stay until a migration says otherwise;
  the refusal they raise is now worded "managed centrally", and the Subscription
  screen explains that Central owns the plan. The `sync-clinic-license` Edge
  Function and `npm run deploy:function` remain for older deployments, with the
  script saying plainly that nothing in the app calls it any more.

- 498 tests (down 44 with the two deleted suites, up 5 for the contract window),
  28/28 contribution rules, build and Pages check clean. No schema change, no new
  secret, no function deploy.

## [1.23.1] — 2026-11-02 · schema 18

**Nothing new to learn; less code behind it.** A full sweep for unreachable code,
run over every export, import, local, context value, file and CSS class in the
project.

- **19 exports deleted, each proved unreferenced first.** The test was not "does
  it look used" but "how many places in `src/`, `tests/`, `scripts/`, `supabase/`
  and `docs/` name it" — one hit, the declaration, meant dead:
  `logic.{appointmentDateTime, queueForDate, detectConflicts, DEFAULT_DOCTOR,
  isOpenStatus}`, `messages.{MESSAGE_KINDS, BUILT_KINDS}`,
  `public-booking.{bookingIsValid, localToday}`, `rx-language.TIMINGS`,
  `schedule.rescheduleDraft`, `permissions.whoCan`, `offline.dequeue`,
  `health.GO_LIVE_CHECKLIST`, `store.STATE_TABLES`, `supabase.configError`,
  `AppointmentForm.sortedUpcoming`, `Charts.useMemoSafe`,
  `CollectPayment.METHOD_ICON`, `demo-data.demoIds`.

- **64 unused import bindings across 27 files**, found by blanking every `import …from`
  span and then counting the name in the rest of the file — a name that appears
  nowhere else is an import that was carrying nothing. The trimmer asserts after
  writing that no dropped name is still referenced, because the first version of
  it silently dropped a live one.

- **The store no longer exposes values nothing read.** `signOutCleanup`,
  `acceptInvite` (a second, unused copy of the invite-accept path — the mount
  effect still calls the `accept_invite` RPC) and `setLicenseStatus` are gone from
  the context, along with the raw `centralConfig`. `Appointments.jsx` loses a
  `weekDays` memo and `Consultations.jsx` a follow-up badge that was computed for
  every row and rendered in none.

- **`styles.css` loses 23 classes no element carries** — the print header
  (`rx-head`, `rx-doctor`, `rx-meta`, `rx-card`, `print-foot`), the old day board
  (`slot-chip`, `schedule-cell`), the sparkline chart (`chart-wrap`,
  `chart-body`, `sparkline`, `bar-track`), `skeleton`, `toolbar-actions`,
  `sheet-safe`, `card-foot`, `field-label`, `radio`, `filter-row`, `dues-pill`,
  `table-scroll`, `card-title`, `btn.pill`, `.med-schedule.otc` and their
  `@media` counterparts. Only selectors whose class string appears nowhere in
  `src/`, `index.html` or `public/sw.js` were touched, so no rule that can match
  an element was removed. `tone-*` was kept: it is built as `` `tone-${tone}` ``.

- **Two loose ends the sweep exposed.** `store.jsx` still imported
  `clearAllCache` from the sign-out path deleted above; sign-out clears the cache
  in `auth-context.jsx`, which was always the live path. `PatientDetail.jsx`
  computed an `age` nobody rendered.

- 542 tests pass, `npm run verify` is clean, no schema change, no secret, no
  function deploy. The two obfuscated modules (`central-sync.mjs`, `license.mjs`)
  and their public surface are untouched.

## [1.23.0] — 2026-11-02 · schema 18

**Keyless central subscription auto-sync, and two modules obfuscated.**

- **What changed for an operator.** A clinic's plan, seat limits, expiry and
  pause switch are now issued by `myClinicLicenseAuthority` (schema v2, RPC
  `public.sync_clinic_subscription`). There is no `LICENSE_KEY`, no RSA key pair
  and no Edge Function involved: the central project exposes ONE public RPC and
  the browser calls it directly.

  ```
  POST ${VITE_CENTRAL_SUPABASE_URL}/rest/v1/rpc/sync_clinic_subscription
  { "p_email": "<owner email, lowercase>", "p_origin": "<this origin>", "p_device_id": "<per-browser id>" }
  ```

- **Cross-project isolation, by construction.** No second `@supabase/supabase-js`
  client is created — a second client would attach *this* clinic's session JWT to
  *that* project's requests. The call is a raw `fetch` whose only credential is
  the central project's publishable key (`Authorization` repeats it only for a
  pre-`sb_publishable_` anon key). A `sb_secret_…` key, or a JWT decoding to
  `service_role`, disables the feature with an error rather than shipping.

- **Owner email for every seat.** A doctor or a receptionist sees the same
  licence as the owner because the email is resolved as owner row → clinic email
  → billing email → signed-in user. `url`-only licences work with an empty
  email, which is why that chain ends at `''` rather than throwing.

- **A sealed 7-day offline grace.** Each answer is stored with a SHA-256 seal
  over the pepper, clinic id, origin, email, device id and
  `allowed|status|tier|plan|expires_at|grace_until`. Editing the plan or the
  expiry in `localStorage` breaks the seal, and the cache is deleted — the clinic
  becomes read-only rather than upgrading itself. On a network failure the sealed
  lease is honoured only while *both* dates are in the future. On any refusal —
  `SUBSCRIPTION_PAUSED`, `SUBSCRIPTION_EXPIRED`, `SUBSCRIPTION_NOT_FOUND`,
  `SEAT_LIMIT_REACHED`, `ORIGIN_MISMATCH` — the cache is deleted immediately and
  the effective subscription becomes
  `{ status: 'expired', plan: 'solo', collection_ref: <code> }`: writes stop,
  charts and exports do not. Being plain about the seal: it is tamper-*evident*,
  not tamper-*proof* — the pepper ships in the bundle. The real enforcement stays
  in Postgres and in the central project.

- **Auto-sync on the moments that matter**: on boot (cache first, then Central),
  on `online`, on `visibilitychange` → visible, and every 30 minutes, each
  listener and the interval removed in the same effect that added it. Local
  self-service (`changePlan`, `renewSubscription`, `startTrial`) throws
  `This clinic subscription is managed centrally.` while Central is configured.

- **The Subscription screen** gains a *Managed centrally (Auto-Sync)* card —
  plan, status, match mode, valid-until, last sync, the refusal reason, and a
  **Sync now** button — and loses the local plan picker, payment dialog and trial
  restart while Central owns the licence.

- **Scoped build obfuscation.** A Vite post-transform obfuscates exactly
  `src/lib/central-sync.mjs` and `src/lib/license.mjs` (compact, control-flow
  flattening at 0.7, RC4 string array, split strings, numbers to expressions),
  and nothing else: not `node_modules`, not the React tree, not `medicines.mjs` or
  `drug-search.mjs`. It is a "do not hand a reader the plaintext" measure, not a
  secret — the module still has to run in the browser. Verified by running the
  obfuscated output: the licence rules, the seal, the refusal path and the cache
  wipe all behave identically, and the pepper, the RPC name and the cache prefix
  no longer appear in `dist/`.

- **`javascript-obfuscator` is pinned to 5.2.1**, not the latest release: from
  5.3.0 it depends on `@vercel/blob`, which pulls a `zod` version with an open
  high-severity advisory, and `npm audit --audit-level=high` counts dev
  dependencies. `latest` would have reddened every build for a reason unrelated
  to this app.

- **CI**: `pages.yml` passes both variables into the build and the configuration
  report now states whether Central is configured, fails on a
  `sb_secret|service_role` key, objectifies a half-configuration, and warns when
  the central host never reached the bundle.

## [1.22.4] — 2026-11-08 · schema 18

**Accept the public key's mismatched PEM labels.**

- The clinic Edge Function now normalizes a key beginning with
  `BEGIN RSA PUBLIC KEY` and ending with `END PUBLIC KEY` to an SPKI public
  envelope before verifying it.
- Private key material is still rejected before this normalization.
- Deploy `sync-clinic-license` v1.22.4 to apply the fix. No schema change.

## [1.22.3] — 2026-11-08 · schema 18

**Make the private-key refusal actionable.**

- The licence authority setup guide now explains `key-private` and how to
  correct the clinic Edge Function secret without exposing or using the
  authority's private signing key.
- If a private signing key was put in a clinic secret or otherwise exposed,
  rotate the signing pair at the authority, update the clinic secret to the
  public half, update the matching public build variable, and rebuild.
- Synchronized the app and function version to `1.22.3`. No schema change.

## [1.22.2] — 2026-11-02 · schema 18

**Every refusal now names the function that made it.**

- **The failure that prompted this.** The card said

  ```
  Refused: Could not verify the signature: ASN.1 error: unexpected ASN.1 DER tag:
  expected SEQUENCE, got INTEGER at DER byte 2.
  ```

  while the panel footer said `v1.22.1`. Both were true and they were about
  different things: that sentence is produced by `sync-clinic-license`, in the
  `token-key` branch, and the app build had nothing to do with it. The deployed
  function was older than the fix. Nothing on screen could have said so.

- **`x-myclinic-function`** on every response, and `version` in every body —
  refusal or success. `Access-Control-Expose-Headers` lists both
  `x-myclinic-code` and `x-myclinic-function`, because CORS hides response
  headers from the browser by default: the request succeeded, the reason was
  unreadable.

- **The card names it**: `… (licence function v1.22.2)`. A `token-key` refusal
  from a function too old to send a version reads *“the function sent no version,
  so it is older than this build — deploy sync-clinic-license again”*. That
  sentence replaces an afternoon of guessing.

- **The refusal log** carries the key format the function was holding
  (`{key: 'pkcs1'}` or `spki`), so a format complaint can be confirmed from the
  function log alone.

- **Tested from both ends**: the app-side mapping in `tests/authority.test.mjs`,
  and the function's own source in `tests/function-imports.test.mjs`, which fails
  if `FUNCTION_VERSION` drifts from `package.json` or if the headers stop being
  set.

## [1.22.1] — 2026-11-02 · schema 18

**A host is not a module.**

- **The failure that prompted this.** CI, on `npm run` of the function
  type-check:

  ```
  Download https://esm.sh/
  error: Import 'https://esm.sh/' failed: 522 <unknown status code>
      at .../sync-clinic-license/index.ts:24:30
  ```

  The 522 sent everyone to esm.sh’s status. The file had the answer: the
  import had been shortened to the bare host —

  ```ts
  import { createClient } from 'https://esm.sh';   // a web page, not a module
  ```

  A bare host serves the esm.sh landing page when it is healthy and a 522 when
  Cloudflare’s edge cannot reach the origin. Neither response is JavaScript, so
  `deno check` could never have succeeded, however well esm.sh was behaving.
  `createClient` would also have been `undefined` at runtime: a deploy from this
  commit would have failed on the first request, not at build time.

- **Fixed** — pinned again, to the version that exists:

  ```ts
  import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.119.0';
  ```

- **Guarded** — `tests/function-imports.test.mjs` reads the function and fails
  on a bare host, on a specifier with no package path, on a version that is not
  an exact `x.y.z`, and on anything computed at runtime. It needs no network, so
  it runs in `npm test` before CI ever resolves the CDN.

- **Hardened** — the type-check step in `ci.yml` and `pages.yml` caches
  `~/.cache/deno` keyed on the function file and retries three times with a
  backoff, printing which attempt failed and, on the last one, how to tell a
  CDN outage from a broken specifier.

## [1.22.0] — 2026-11-06 · schema 18

**Two envelopes, one key.**

- **The failure that prompted this.** `Refused: Could not verify the signature:
  ASN.1 error: unexpected ASN.1 DER tag: expected SEQUENCE, got INTEGER at DER
  byte 2.` That is a **PKCS#1** public key (`-----BEGIN RSA PUBLIC KEY-----`) being
  read as **SPKI**: the parser wants `SEQUENCE { SEQUENCE, BIT STRING }` and finds
  `SEQUENCE { INTEGER modulus, INTEGER exponent }` instead. Nothing in the message
  says *format*, so it reads like a broken key.
- **Both formats now verify**, in all three places that check a signature:
  - `src/lib/authority.mjs` — `publicKeyFormat()` names the envelope;
  - `supabase/functions/sync-clinic-license` — same detection, and the config gate
    logs `{format: 'pkcs1'}` so the function log is unambiguous;
  - `scripts/check-public-key.mjs` — prints `usable RSA-2048 public key (PKCS1 PEM)`.
- **Why a wrapper rather than a format name.** WebCrypto has no `pkcs1` import
  format: it is not in the specification, and Deno rejects it outright — *"the
  provided value 'pkcs1' is not a valid enum value of type KeyFormat"*. So
  `pkcs1ToSpki()` prepends the `rsaEncryption` AlgorithmIdentifier and the BIT
  STRING header, producing the same DER that Node's `export({type:'spki'})` does —
  asserted byte for byte in the tests.
- **A private key is still refused**, in either envelope, with `key-private`.
- **A PKCS#1 key in `VITE_LICENSE_PUBLIC_KEY` no longer reads as "Not in this
  build"**: `authorityConfig().enabled` accepts both formats.
- Four tests: format detection, the byte-exact wrapper, verification of one real
  RS256 token with both envelopes, and the build-variable path.

## [1.21.9] — 2026-11-06 · schema 18

**"Inbucket" is a file-naming problem, not an email problem.**

- **The wrapper looked in one place.** It checked `supabase/config.toml`; the CLI
  loads `config.toml` from wherever it finds it first. `findLegacyConfig()` now walks
  upward from the working directory, checks both names at every level, matches any
  `[inbucket]` or child table, and returns the file **and the line numbers** — or the
  list of paths it looked at, when the file is somewhere else entirely.
- **`SUPABASE_CLI=2.122.1` works now.** The wrapper passed `--remote`, a flag 2.x
  does not understand; `deployArgs()` follows the version it is given, so the
  escape hatch for a legacy config is real: `--project-ref <ref>` on 2.x,
  `--remote=<ref>` on 3.x.
- **The CLI's own error is translated.** When its output mentions `[inbucket]`, the
  wrapper says what that means — local email, not the licence function — and either
  names the file or tells you it could not find one.
- Five tests cover the search and the flag: legacy section, child table, modern
  section, nothing found, and both CLI generations.

## [1.21.8] — 2026-11-06 · schema 18

**"The function does not type-check" — it was never checked.**

- **What happened.** `npm run deploy:function` on Windows printed
  `$ npx --yes deno@2 check …`, then immediately *"the function does not
  type-check"*, with no output from `deno` at all. Node cannot `execFile()` a
  `.cmd` shim — and `npx` is one on Windows — so the spawn failed with `ENOENT`
  before the child existed, and the wrapper's bare `catch` turned that into an
  accusation about code that had never been read.
- **`scripts/lib/platform.mjs`** supplies the `shell` Windows needs, and only on
  Windows. The wrapper now runs children with `spawnSync`, prints their output, and
  on failure reports the exit status *and* the last lines the child printed.
- **The same fault was in `check:contributing`**: `npm audit` could not be spawned
  on Windows either, so the `npm-audit` rule failed for a check that never ran.
  Fixed the same way; the rule is now honest on every platform.
- **`--skip-check`** deploys without the type-check, for when `npx deno@2` is slow
  or the network is unhelpful. Every push to `main` type-checks in CI anyway.
- **`CONTRIBUTING.md`** documents the Windows `EPERM … rolldown-binding…node` that
  has interrupted four releases: `npm install` sidesteps it entirely, because it
  updates in place instead of sweeping `node_modules`.

## [1.21.7] — 2026-11-06 · schema 18

**The deploy never reached the function.**

- **What stopped it.** `npx supabase functions deploy` printed a warning about
  `--project-ref`, then a note about `[inbucket]` in `supabase/config.toml`, then
  exited. Supabase CLI **3.0.0 became `latest` on 2026-11-02** and refuses to load a
  `config.toml` written by 2.x, so it dies at *config load* — before it bundles,
  before it uploads, and with a message about local email that never mentions the
  function.
- **Why the config is not renamed here.** `[inbucket]` works on 2.x and is refused
  by 3.x; `[local_smtp]` is the reverse. This project carries no `supabase/config.toml`
  at all — `schema.sql` is applied by pasting it — so the fix is to delete the
  untracked file an older CLI left behind, not to pick a side in that trench.
- **`npm run deploy:function -- <ref>`** does the whole thing: refuses without a
  real project ref, refuses when the working tree has a config the CLI cannot load
  (naming the file and the two ways out), type-checks the function with the same
  `deno check` CI runs, then deploys with the current CLI's flags.
- **`--remote` instead of `--project-ref`** throughout the guide: deprecated in 3.x,
  removed in 4.x, and the flag that decides whether `db push` touches the remote
  database or the local one.

## [1.21.6] — 2026-11-06 · schema 18

**`token-key` was never about the token.**

- **What the log said and what it meant.** `refused 403 token-key {"authority":200}`
  — the authority answered, the request was authorised, and then the *key* could
  not be used to verify anything. The secret held the authority key-generator's
  whole output line (`LICENSE_PUBLIC_KEY="-----BEGIN PUBLIC KEY-----\n…"`), and
  the function tried to decode the quotes and the literal `\n` as base64.
- **The key is now judged where it is read.** `normalisePem()` strips the `.env`
  wrapper — name, quotes, escaped newlines — so the common paste simply works. A
  genuine defect is refused at the config gate with its own code and sentence:
  `key-private` (*that is a private key, paste the public half*), `key-malformed`
  (no header, truncated, not RSA, or a body that will not parse), each naming the
  crypto error behind it.
- **`token-key` becomes rare and talkative**: it now means the signature bytes
  could not be processed, it logs the reason, and it no longer covers a
  misconfigured secret.
- **`npm run check:key`** validates a PEM before you deploy it, prints a stable
  `sha256:` fingerprint, refuses to echo a private key, and compares two keys to
  answer "are the Edge secret and the build variable the same one?" — which is the
  question behind every `token-signature`.
- **`docs/LICENCE-AUTHORITY.md`** gains the `token-key` row and the
  paste-the-value-not-the-line rule.

## [1.21.5] — 2026-11-06 · schema 18

**"Edge Function returned a non-2xx status code" is not an answer.**

- **Where the sentence came from.** `supabase.functions.invoke` keeps the HTTP
  status and discards the response body; `error.message` is that one string for
  every non-2xx. The licence function had been writing `{code, error}` all along —
  the app simply never read it, so *origin not allowed*, *not the owner* and *the
  authority refused* were indistinguishable on screen.
- **The app now reads the refusal**: `refusalFromError()` takes the code from the
  JSON body, falls back to the `x-myclinic-code` header, and maps a bare status to
  a sentence that names the likely cause. A 403 with no reason is almost always a
  **stale deployment** — the function in the project is older than the app — and
  the message now says so.
- **New mapped codes**: `http-401`, `http-403`, `http-404`, `http-500`, `refused`,
  so the card and the toast show something actionable even when nothing else
  survives.
- **A refusal never discards a valid licence.** The cached token still keeps the
  clinic writing while the authority is unhappy — now covered by a test.
- **`MYCLINIC_ORIGINS` documents the dev origins.** `http://localhost:5173` and
  `http://localhost:4173` have to be on the list, or the clinic that works on Pages
  returns 403 on your machine.

## [1.21.4] — 2026-11-06 · schema 18

**A keyless deploy now says which kind of keyless it is.**

- **The log prints what it saw**, before it judges:
  `VITE_LICENSE_PUBLIC_KEY is present: 450 bytes, starts '---…PUBLIC KEY-----',
  PEM header: 1` or `VITE_LICENSE_PUBLIC_KEY is EMPTY as far as this build job can
  see`. The value is never printed — it is public, but a log is not the place.
- **The prose spelling is a trap, so it is now a hard failure.** These docs say
  *licence*; the variable says `LICENSE`. If `VITE_LICENCE_PUBLIC_KEY` is set and the
  real one is not, the deploy fails with *Variable name is misspelled* instead of
  quietly shipping a keyless bundle — a variable under the wrong name is
  indistinguishable from no variable at all.
- **`main` is now gated like a pull request.** `ci.yml` deliberately skips `main`
  (“main is covered by pages.yml”), but `pages.yml` was not running
  `check:contributing` or `deno check` — so a direct push, which is how this project
  ships, ran neither. Both now run in the deploy workflow.
- `docs/LICENCE-AUTHORITY.md` gains the spelling and empty-value checklist entries,
  and shows the two log lines to look for.

## [1.21.3] — 2026-11-06 · schema 18

**Which build am I looking at?**

- **The authority card now prints its own build**: `This build: v1.21.3 · <stamp>`,
  on the unconnected branch and beside the fingerprint on the bound one. When a
  card says *Not in this build*, the next question is always whether the deploy in
  front of you is the one you just triggered — answering it used to mean hunting
  for the version in Settings or the landing-page footer.
- **The missing-key notice in `pages.yml` now names the three traps** that make a
  repository variable exist without reaching a bundle:
  1. *Variables*, not *Secrets* — the workflow reads `vars.VITE_LICENSE_PUBLIC_KEY`,
     and a value under Secrets leaves it empty;
  2. repository scope, not environment scope — the `build` job declares no
     `environment:`, so a variable scoped to `github-pages` is invisible to it;
  3. adding a variable starts no run — the workflow has to be re-run after.
- **`docs/LICENCE-AUTHORITY.md`** carries the same checklist as six numbered
  steps, including the PEM shape and the `.env.local`-in-CI edge case.

Nothing about the licensing logic changed: a build made *with* the key already
behaved correctly, which is what this release is for — telling those two states
apart without guessing.

## [1.21.2] — 2026-11-06 · schema 18

**A 403 that explains itself.**

- **Why the log line was useless.** The platform records the status and nothing
  else — `POST | 403`, `logs: []` — because the function returned a body but
  never logged it. Every refusal now writes one line with its code and the
  context that decided it, and repeats the code in an `x-myclinic-code` header:

  ```text
  refused 403 origin-not-allowed {"origin":"https://clinic.github.io","allow":["https://clinic.example"]}
  ```

  The licence key, the token and every Supabase key stay out of it.
- **`not-configured` now names the missing secrets** instead of listing all three,
  and `not-signed-in` records whether the token was absent or merely userless.
- **Which 403.** Three gates return it, and only `origin-not-allowed` can fire
  before sign-in — which is exactly what `auth_user: null` looks like in the
  platform log. The origin is `scheme://host[:port]`: a Pages site at
  `https://clinic.github.io/myClinic/` sends `https://clinic.github.io`, **without
  the repository path**, and a trailing slash is stripped for you. Reproduced
  locally against the same function: a wrong origin returns `403
  origin-not-allowed`, the same request with the origin allowed returns `401
  not-signed-in`, so the two causes are distinguishable in one curl.
- **`docs/LICENCE-AUTHORITY.md`** gains the 403 table, the exact `secrets set`
  invocation, and the curl that tells "wrong origin" from "no session".
- **The Edge Function is type-checked in CI** (`deno check`, via
  `denoland/setup-deno`). It found a real `BufferSource` typing error that Deploy
  had shipped, because Deploy does not type-check. Fixed in the same commit.

## [1.21.1] — 2026-11-06 · schema 18

**Yes, the warning is accurate. No, it is not about this file.**

- **What the editor flagged.** `schema.sql` trips two keyword heuristics:
  *destructive operations* and *UPDATE without a WHERE*. The file re-creates 51
  policies, 16 triggers, 20 constraints, 2 indexes and 1 function on every run —
  each with `drop … if exists` and each immediately re-created, which is what
  makes a second paste idempotent rather than a duplicate.
- **What it does not contain:** `delete from` — 0. `truncate` — 0. `drop table`,
  `drop column`, `drop schema`, `drop type` — 0.
- **The one `UPDATE` without a `WHERE`** is schema 12 clamping
  `clinics.follow_up_days` into 3–45 *before* it adds the `CHECK`, so the
  constraint cannot be rejected by a clinic already on 60 days. One integer per
  clinic, no other column touched. It is also unreachable on an applied database:
  every migration returns early once its registry row exists.
- **Measured, not asserted.** Re-applying the entire file to a schema-18 database
  holding two clinics, two patients, a consultation and an invoice:
  *tables whose contents changed: 0 rows*. Same schema version, same registry,
  same `follow_up_days`. Transcript in `docs/SCHEMA-APPLY-SAFETY.md`.
- **`docs/SCHEMA-APPLY-SAFETY.md`** is the inventory to read before pasting —
  counts, the annotated `UPDATE`, what to be careful about (run the whole file, a
  backup before constraint-adding migrations, the three verification queries).
- **A 28th contributing check** bans the shapes that *would* destroy records:
  `delete from`, `truncate`, `drop table|column|schema|type`, and any `update`
  without a `where` that has not declared itself with
  `-- unconditional-update: <reason>`. Proved both ways — removing the comment
  turns it red at line 2416; injecting a `delete from public.patients` turns it red
  at line 192.

## [1.21.0] — 2026-11-06 · schema 18

**Why the button was not there.**

- **The card only existed once the clinic was already bound.** `Subscription`
  drew the *Licence authority* card when `managed` was true, and `managed`
  becomes true only after a successful sync — so a fresh clinic had no card, no
  button, and no way to perform the first connection. The binding happened in a
  boot phone-home that is silent by design: `silent: true`, `.catch(() => {})`.
  If that failed — a missing Edge Function secret, an origin not in
  `MYCLINIC_ORIGINS`, an unreachable authority — the screen said nothing at all.
- **Four explicit states now**, from one pure function (`authorityPanel`, tested):
  *demo* · *Not in this build* · *Not connected* · *Verified / Contract ended*.
  Each names its cause and its fix; a non-owner is told the owner must act, never
  told to edit a file they cannot reach.
- **The first press is named.** **Connect to the licence authority** binds the
  clinic; **Check the licence now** refreshes an existing binding. Refusals are
  printed on the card in the words of their code (`token-signature`,
  `origin-not-allowed`, `authority-unreachable`, …) instead of being swallowed.
- **`pages.yml` never forwarded `VITE_LICENSE_PUBLIC_KEY`.** Step 1 of
  `docs/LICENCE-AUTHORITY.md` told operators to set it as a repository variable;
  the deploy workflow compiled without it, so the app was built believing no
  authority exists. It is forwarded now (and in `ci.yml`), the run log states
  whether the key reached the bundle, the job fails if a public key does not
  arrive in `dist/assets/*.js`, and it fails loudly if a **private** key was put
  in that public variable.
- **`.env.example` documents the public key**, with the reason the licence key
  can never sit beside it: a `VITE_` value is compiled into the bundle.
- **`docs/LICENCE-AUTHORITY.md`** gains a *"the button is not there"* table —
  four causes, in the order they occur, with the fix for each.

If you deployed the authority and see no card: the build was almost certainly
compiled without the key. Set the variable, **rebuild**, redeploy.

## [1.20.2] — 2026-11-06 · schema 18

**A dummy key is still an alert.**

- **The alert was real, the secret was not.** GitHub raised *publicly leaked
  secret* on `tests/contributing.test.mjs:27`: a Google-API-key-shaped fixture,
  written to prove the credential scanner detects that shape. Nothing to rotate —
  the string was invented for the test and was never a credential — but a scanner
  cannot tell the difference, so the alert was indistinguishable from a real leak
  in the audit trail, and the provider was notified.
- **The seven fixtures are now assembled from fragments** at run time
  (`fake('AIza', 'SyA…')`), so no contiguous credential-shaped string exists
  anywhere in the tracked tree. Proved by scanning all 143 tracked files with the
  project's own patterns: zero hits, `tests/` included.
- **Why our own check was green.** `SECRET_SCAN_SKIP` exempted `tests/` —
  "fixtures use obvious dummy values". They did not. That exemption is gone: test
  files are scanned like any other, and putting one literal back turns
  `npm run check:contributing` red (`tests/contributing.test.mjs:39 Google API
  key`), naming the line without echoing the value. A new test asserts the
  exemption stays gone.
- **`CONTRIBUTING.md` now shows the fragment idiom** and says why: a dummy key
  alerts exactly like a real one, notifies the provider, and trains everyone to
  ignore the next alert.

## [1.20.1] — 2026-11-06 · schema 18

**`supabase/schema.sql` says what it is.**

- **The header's released-version list stopped at 16** while the file itself
  applied 18 — schema 17 (the audit fixes) and schema 18 (the licence authority)
  were missing from it. The section index above it stopped at §7 while the file
  runs to §18. Anyone reading the top of the file to answer "which schema is
  this?" was told the wrong thing, and the operator who reported it was right.
- **`docs/SUPABASE-SETUP.md` gained the migration rows 9–18** it never had, one
  line each, taken from the registry rows the migrations write.
- **`npm run check:contributing` now compares three lists against
  `SCHEMA_VERSION`**: the header, the highest `set schema_version = N` in
  `schema.sql`, and the setup guide's table. Any disagreement fails the build —
  it has disagreed twice now, which is once too often.
- **No database change.** The migrations, the `schema_migrations` rows (1–18) and
  `app_meta.schema_version = 18` were already correct; a fresh apply reports 18
  with all eighteen rows, verified in this release. This is the file telling the
  truth about itself.

## [1.20.0] — 2026-11-06 · schema 18

**A clinic can take its subscription from the licence authority instead of
licensing itself.**

- **Three layers, one enforcement point.** The authority
  ([`myClinicLicenseAuthority`](https://github.com/rajeshlande/myClinicLicenseAuthority))
  signs a 7-day RS256 capability token. The clinic's own Edge Function
  (`supabase/functions/sync-clinic-license/`) verifies it with the SPKI public key
  and records the verdict through `apply_authority_license()` — `service_role`
  only, so a signed-in owner cannot write it. The browser verifies the same token
  again, and decides nothing: it exists so the Subscription card can show a
  *signed* tier, contract date and seat caps rather than a status string the page
  made up. Editing JavaScript in DevTools reaches none of the layers that matter.
- **The licence key never enters the bundle.** The browser asks the clinic's Edge
  Function, which holds `LICENSE_KEY` and the service role key as secrets. The
  authority's own browser-only mode embeds the key in public JS; myClinic does not
  use that mode.
- **Bound clinics stop licensing themselves.** `renew_subscription()`,
  `change_plan()` and `start_trial()` raise `license:managed` (42501) once
  `authority_subscription_id` is set, and the Subscription page shows the authority
  card instead of the plan picker and the payment dialog. This is the last
  tenant-writable door the schema-17 audit left open.
- **Tiers map onto plans**: `solo → solo`, `standard|growth → growth`,
  `chain|enterprise → chain`; an unknown tier is refused rather than guessed at.
  Seat caps follow: 1/1/1, 5/3/1, unlimited.
- **Offline stays deliberate.** The authority's contract date lands in
  `current_period_end`, so a valid token keeps the clinic writing for its seven
  days and a contract that has ended degrades to read-only through the existing
  grace window. A clinic never loses access to its own records because a network
  was down.
- **New**: `apply_authority_license()` and `unbind_authority_license()` (operator
  escape hatch, logged), the `authority_*` columns on `clinic_subscriptions`, a
  `sync` kind in `license_events`, the `authority` block in `license_state()`,
  `src/lib/authority.mjs` (verification, tiers, cache), `src/lib/authority-sync.mjs`
  (phone-home with offline fallback), and `supabase/schema-tests.sql` suite L.
  `docs/LICENCE-AUTHORITY.md` is the whole connection guide.

## [1.19.2] — 2026-11-06 · schema 17

**`npm run verify` runs on Windows.**

- **The bug.** `"test": "node --test tests/"` does not work on Windows: Node's test
  runner does not classify the directory argument as a directory there, so it
  tries to load `tests` as a module and dies with `MODULE_NOT_FOUND` before a
  single test runs. Not a test failure — the suite never started — but `npm run
  verify` stops at its first step, so nothing downstream runs either. CI never
  caught it because CI is Linux.
- **The fix.** `scripts/run-tests.mjs` builds the file list in Node
  (`readdirSync` over `tests/`, `*.test.mjs`, sorted) and spawns
  `node --test <files…>`. No shell, no globs, no directory argument — the three
  things that differ across platforms. A new test file needs no edit anywhere, and
  anything after `npm test --` is passed through to the runner.
- **The guard.** `check:contributing` used to look for the literal string
  `node --test` in `package.json`, which is why it stayed green while the script
  was broken. It now follows the pointer: the test script must not hand node a
  bare directory, and whatever it invokes must actually pass `--test`.
- **Nothing else changed.** Same schema 17, same five audit fixes as 1.19.1.

## [1.19.1] — 2026-11-06 · schema 17

**The five findings from the first full security audit, closed in the code that
caused them.**

- **The booking reference is not a phone lookup** (`booking/public-book-phone-ref-disclosure`,
  high). `public_book` answered a second booking for the same phone with
  `booking:already:16:30` — somebody else's appointment time — and returned that
  appointment's reference, which `public_booking_lookup` and `public_cancel_booking`
  then accept. The function now takes `p_client uuid` (the booking page keeps a
  random id for the visit): the same client gets its reference back and a
  `duplicate: true`, any other caller gets `booking:already` with no time and no
  reference, and the client drops any `:detail` suffix an older database still
  appends, so the time cannot reach the screen either way. A third booking per
  phone per day is refused alongside the existing 40/hour cap.
- **The offline cache is cleared on sign-out** (`client/phi-cache-not-cleared-on-signout`,
  medium). `clearAllCache()` runs on sign-out — every cached workspace and every
  outbox, leaving theme and other non-clinical keys alone — and
  `purgeExpiredCache()` runs at boot, so an expired snapshot is deleted rather
  than left in localStorage until that clinic is opened again.
- **A tenant cannot write its own licence** (`licensing/tenant-self-grant-subscription`,
  medium). `set_license_status` is revoked from `public` and `authenticated` and
  granted to `service_role` alone; `change_plan` moves plan and interval only and
  logs a `plan` event; `renew_subscription(clinic, reference, months)` requires a
  collection reference of at least four characters, caps a self-renewal at twelve
  months, sets the clinic active and logs a `renew` event to the new
  `license_events` table (owner-readable, service-role-writable); `start_trial`
  refuses a clinic that has already used its trial.
- **The counters need membership** (`rls/next-token-next-invoice-cross-tenant`,
  low). `next_token_no` and `next_invoice_number` raise `not a member of this
  clinic` for a caller from another clinic instead of returning that clinic's next
  number.
- **Writes cannot name another clinic's patient**
  (`rls/appointments-cross-tenant-patient-reference`, low). The insert and update
  policies on `appointments`, `consultations` and `invoices` require a
  same-clinic `patient_id` (and `doctor_id` where present).

Applied as schema 17 — paste `supabase/schema.sql` again; it is additive. The old
7-argument `public_book` is dropped and replaced by the 8-argument version, so a
caller still sending seven arguments keeps working and simply does not get
duplicate-reference recovery.

## [1.19.0] — 2026-11-06 · schema 16

**Contributing is now a checklist a machine runs, not a paragraph a reviewer
remembers.**

- **`CONTRIBUTING.md` carries the four standards**: zero-trust security (no
  hardcoded secrets, push protection, input sanitisation at the boundary, dependency
  safe-listing, private vulnerability disclosure), performance (listener and timer
  cleanup, no blocking calls in the bundle, batched database access, lazy routes),
  coding and style (the gates, the naming table, the testing rule, the documentation
  rule) and the pull-request process.
- **The Cloudflare [`security-audit`](https://github.com/cloudflare/security-audit-skill)
  skill is vendored** at `.claude/skills/security-audit/` — MIT, pinned to
  `c1c8a8c`, upstream recorded in `VENDORED.md`. Six phases, adversarial validation
  ("the agent that checks a finding is never the agent that found it"), and a hard
  rule that without an OS sandbox nothing is executed and anything unproven is filed
  as `needs_validation`.
- **`npm run check:contributing`** — 25 checks over the tracked tree: credential
  shapes, tracked `.env` files, raw HTML injection, service-role keys, the dependency
  safe-list and licence notices, listener/timer balance, blocking calls, file naming,
  stray `console.log`, test-suite presence and pure-module coverage, version
  agreement across `package.json` / `APP_VERSION` / `CHANGELOG.md`, the document set,
  and the vendored skill's presence, frontmatter, schema and validators. `--online`
  adds `npm audit`; `--strict` turns warnings into failures; `--json` is for tooling.
- **Two real defects found by its first run:**
  `src/lib/pwa.jsx` registered `visibilitychange`, `online`, `updatefound` and
  `statechange` listeners on the service worker and never removed them — the front
  desk leaves the app open all day, so each remount stacked another update check. The
  effect now collects its teardown and runs it. And `react-router` had no licence row
  in `THIRD_PARTY_NOTICES.md`; it does now, along with the vendored skill.
- CI gains the check on both Node versions, plus an `npm audit` step that already
  fails on high or critical.

## [1.18.0] — 2026-11-06 · schema 16

**A prescription is a document with pages, and every page has a footer.** Chrome
cannot repeat a running footer on its own — a `position: fixed` element prints on
every page but is emitted at the head of each page's content stream, which is what
put the footer above the letterhead — so the pagination moved into the app.

- **`src/lib/paginate.mjs`.** Page 1 takes the letterhead, the patient block and up
  to **8** medicines; middle pages take **12** each under a continuation strip
  (clinic · patient · RX number · page *n* of *m*); the last page holds at most
  **9** because it also carries the investigations, the advice and the signature.
  Two-page prescriptions are split evenly (9 rows → 5 + 4) so a single row is never
  orphaned under the signature. Row numbers run through the document; no row is
  dropped or duplicated.
- **`.print-page`.** One element per sheet, a flex column of exactly the printable
  area — 186 × 270 mm inside `@page { size: A4; margin: 12mm 12mm 14mm }` — with
  `break-after: page`. On screen it is the same page: 210 × 297 mm, same margins,
  stacked with a gap.
- **`.page-foot`.** `margin-top: auto` pins it to the bottom of the paper whatever
  is above it, and `flex: 1 1 0` makes the two blocks equal width: **left** the
  clinic, address, phone · email and the validity line; **right** the prescription
  identity, the e-prescription line, "Bring this sheet to your next visit" and
  `Page n of m · myClinic`.
- The signature block, the investigations and the advice are on the last page only;
  the continuation pages say which page they are, so a loose sheet can be refiled.

`rx-print-check.html` in the workspace is a two-page copy of the slip using the
app's own stylesheet: print it and both pages should come out with the footer at
the bottom.

## [1.17.2] — 2026-11-06 · schema 16

**The PDF prints like a prescription, not like a web page.** Three separate
defects, all of them in the print path:

- **The footer printed above the header.** `.print-foot` was `position: fixed` so
  that it would repeat on every page. Chrome paints a fixed element on every page
  but emits it at the head of each page's content stream, so the clinic address,
  the validity line and the e-prescription line landed on top of the letterhead.
  The element is gone; the document has **one footer, in flow, at the end**.
- **One page became two, and a jumbled two.** `html, body, #root` are
  `height: 100%` and `.doc-page` is `min-height: 100dvh`. In paged media those
  resolve against the page box, so the sheet overflowed a container that cannot
  fragment: the excess spilled onto page two from the top, dragging
  `break-inside: avoid` blocks with it. Print now sets `height: auto` and
  `min-height: 0` on all four.
- **Grid on paper.** Chrome's grid fragmentation is unreliable and a grid with
  `break-inside: avoid` can jump to the next page. `.rx-patient`, `.doc-foot`,
  `.inv-parties`, `.inv-settle` and `.inv-totals` are **flex rows** in print.

Also in this release:

- Paper typography: 9.6 pt body, 8.6 pt table, 7 pt labels, `@page { size: A4;
  margin: 12mm 12mm 14mm }`. A five-medicine slip with investigations, advice,
  follow-up and signature fits one page with room to spare; a longer one breaks
  between rows, never inside one, and the medicine header repeats.
- `orphans: 2; widows: 2` on paragraphs, list items and table cells.
- **GSTIN is off the prescription header** (`DocumentHeader` gained `showGstin`,
  invoices keep it). The format wants the prescriber's registration number
  there — one number fewer to misread.
- `.print-foot` markup and rules removed from both documents.

To verify: print → *Save as PDF* → A4, margins **Default**, scale **100%**. One
page, header first, table with `1-0-1` and `Qty`, one footer at the end.
`rx-print-check.html` in the workspace is a standalone copy of the slip for
printing without the app.

## [1.17.1] — 2026-11-06 · schema 16

**The sheet is a sheet of A4, on screen and on paper.** The prescription and the
invoice were shown as an 880 px card: a preview that lied, because the printed
page broke in a different place and the strip reserved for the repeated footer had
no room of its own.

- `.print-sheet` is now a real page box — **210 × 297 mm**, `box-sizing: border-box`,
  `padding: 13mm 12mm 18mm`, a hairline edge and a page shadow — the same margins
  `@page` gives the printed page. Content width is 186 mm in both, so at 100% zoom
  what is on screen is what comes out.
- `@page { size: A4; margin: 13mm 12mm 18mm }` is unchanged; print keeps
  `padding: 0` on the sheet and now reserves the **bottom 8 mm** for the fixed
  `.print-foot`, so the last line of a one-page slip no longer collides with it.
- The toolbar and the badges above and below the sheet are 210 mm wide, so they
  line up with the paper edge instead of an arbitrary 880 px.
- `.rx-sheet` no longer carries a second padding of its own — it was overriding the
  page box and turning A4 back into a card.
- On a phone (≤ 640 px) the sheet keeps its 16 px padding and drops the fixed A4
  height, rather than forcing a 297 mm page onto a 360 px screen.

No schema change; no change to the consultation form — the **Dose pattern / How
often** box in a drug row (`1-0-1`, `1-1-1`, `0-0-1`, `0-1-0`, `½-0-1`, chips, and
the read-back line) is untouched by the layout work.

## [1.17.0] — 2026-11-06 · schema 16

**The dose pattern is written, not inferred.** A prescription here is written as
three numbers — morning, afternoon, night — and 1-0-1 means more to a chemist than
"twice a day" ever will. Until now the pattern was derived from the frequency
words and could not say *which* two doses. It can now say it, because it is typed.

- **A pattern box beside "How often".** Type `1-0-1`, `1-1-1`, `0-0-1`,
  `1-1-1-1`, `½-0-1` — or tap one of six chips (1-0-0, 1-0-1, 1-1-1, 1-1-1-1,
  0-1-0, 0-0-1). Two numbers are morning and night, three are
  morning–afternoon–night, four add the evening. `0.5` is accepted and printed
  as `½`; spacing and dashes are both read.
- **The pattern decides the words, never the other way round.** `1-0-1` sets the
  frequency to "Twice a day", `½-0-½` does too (the amount is not the frequency),
  `0-1-0` has no frequency words and keeps its own. Touching the frequency
  dropdown clears the pattern, so the two can never disagree on the slip.
- **An unreadable pattern is refused where it was typed.** `0-0-0`, `5-0-1`,
  `1-0-1-1-1`, a stray letter — the field turns red, the row cannot be saved, and
  nothing is written to the database that the print would then have to ignore.
- **The pattern prints.** Under the dose on the slip in monospace (`1-0-1`), and
  beside the drug name in the WhatsApp message: `1. Metformin 500 1-0-1 — after
  food · for 1 month (60 tablets)`. Rows saved before this release still get a
  pattern, derived exactly as they were in 1.15.0.
- **The quantity follows the pattern.** `1-1-1 × 5 days → 15 tablets`,
  `0-1-0 × 5 days → 5`, `1-1-1-1 × 2 days → 8`, `½-0-1 × 10 days → 15` (a half
  tablet still comes out of a whole one, so a fraction rounds up), and
  `5 ml · 0-0-3 · 4 days → 60 ml` — a volume is counted in millilitres, not in
  spoons. For a solid, the number in the pattern *is* the count, so a row saying
  "2 tablets" with a pattern `1-0-1` dispenses 10 tablets for 5 days, not 20.

No database change: the prescription is `jsonb`, so `pattern` is a new key on the
row and needs no migration. Schema stays at 16.

## [1.16.0] — 2026-11-06 · schema 16

**The printed slip now answers to the format it will be judged against.** A
prescription in India is read against the NMC model format and the Drugs Rules:
prescriber identity with the State Medical Council number, patient identity
including address and weight, the drug with its generic name, dose, frequency,
duration **and the quantity dispensed**, the findings that justified it, the
investigations advised, and a signature. Most of that was already on the sheet.
Three things were not.

- **Quantity to be dispensed.** A `Qty` column, computed from what the doctor
  already typed: 1 tablet × twice a day × 5 days → **10 tablets**; ½ tablet daily
  for 10 days → **5 tablets**; 5 ml thrice a day for 5 days → **75 ml**; 1 puff
  twice a day for a month → **60 puffs**. Every 6 hours counts as four a day,
  every 8 hours as three. Where the arithmetic would be a guess — *when needed*,
  *once a week*, *till review*, *apply thinly* — the column prints a dash rather
  than a number a chemist would dispense to.
- **Investigations advised, as their own list (schema 16).** *CBC, HbA1c after 3
  months, X-ray chest* used to live inside the free-text advice, where it could
  not be printed under its own heading, ticked off at the next visit, or read
  back. It is now `consultations.investigations text[]`, typed comma-separated in
  the consultation (the way diagnoses already work) and printed as a list. The
  column is additive and defaulted, so an old client that never sends it keeps
  saving, and an old row reads back as an empty list.
- **The slip reads like the format.** The generic name prints in **capitals**
  under the brand; the patient's **address** joins name, age and sex; **height**
  sits beside weight in the vitals strip; the doctor's **registration number is
  repeated at the signature** with *Signature & clinic seal* under the line; and
  the footer says *computer-generated e-prescription · valid only with the
  prescriber's signature and clinic seal* — so an unsigned sheet cannot pass for a
  signed one.
- The WhatsApp version of the prescription carries the quantity too: *"1.
  Augmentin 625 — after food · twice a day · for 5 days (10 tablets)"* — the
  difference between a complete course and a second trip to the chemist.

`docs/PRESCRIPTION-FORMAT.md` maps every element of the format to the column it is
stored in and the place it prints, and states plainly what the app does not do: no
digital signature certificate, no registration-number validation, no Schedule X
register, no pharmacy licence block.

## [1.15.0] — 2026-11-06 · schema 15

**The prescription line is written the way a pad is written.** Drug, Dose, How
often, For and Food relation were five fields, three of them dropdowns, and the
doctor carried the pattern in their head: *twice a day* became `1-0-1` later, on
paper, by memory.

- **The pattern is a chip.** Four buttons beside "How often" — `1-0-0`, `1-0-1`,
  `1-1-1`, `0-0-1` — write the frequency in one tap, and the field still holds the
  words, now with the shorthand a chemist reads: `Twice a day (BD)`. Frequencies
  that have no daily pattern stay in the dropdown and never get a fabricated one
  (`dosePattern()` returns `''` for *When needed*, *every 6 hours*, *once a week*).
- **Dose chips that know the drug.** The chips are chosen from the form of the drug
  that was picked — syrup gets `5 ml` / `10 ml` / `2.5 ml` / `15 ml`, an inhaler
  `1 puff`, an injection `1 dose`, eye drops `1 drop`, a tablet `1 tablet` / `½
  tablet` / `2 tablets`. Free typing is still there; the chips just remove the two
  most common typos in a clinic: a tablet measured in millilitres and a half dose
  typed as `0.5`.
- **A half tablet is a fraction.** The pattern renders `½-0-½`, not `0.5-0-0.5` —
  a chemist reads a fraction.
- **"For" answers with a date.** Quick chips for 3, 5, 7 and 10 days, and a
  computed "till 11 Nov 2026" from `durationInDays()`, which understands *5 days*,
  *2 weeks*, *1 month*, a bare `7`, and refuses to invent a number for *till
  review*.
- **Food relation is visible.** Five chips instead of a dropdown, plus `— none —`:
  one glance shows what was chosen, and tapping the chosen one clears it.
- **The line reads back.** A dashed line under the fields shows the pattern, the
  instruction as the patient will read it in the language chosen for the slip, the
  end date, and — if the same brand is already on the prescription — a warning
  saying so.
- **Fixed:** the dose and duration `datalist`s shared two fixed ids across every
  drug row, so from the second drug onwards the browser attached suggestions to the
  first row's input. Each row now has its own ids.

The stored values are unchanged (`frequency: 'Twice a day'`, `dose: '1 tablet'`),
so prescriptions written before this release print exactly as they did.

## [1.14.1] — 2026-11-06 · schema 15

**The directory learned to hold a lakh of brands without slowing down — and
stopped picking the wrong one.** 1.14.0 shipped a typo-tolerant search tested
against the 59 brands that live inside the app. Then the real thing went in: the
Indian Medicine Dataset, 253,973 rows, 242,178 importable brands. Every query
still answered, and two problems appeared that only real data shows.

- **Half a second per keystroke.** The schema 14 function ORs a trigram
  similarity into its `WHERE` clause, which no index can serve: Postgres read all
  242,238 rows and scored each one, 435–563 ms per query. Schema 15 splits the
  term into four index-usable branches — brand prefix, brand contains, first-word
  fuzzy, first-molecule prefix/fuzzy — and ranks only what the indexes return.
  Measured on 242,238 rows, warm, p50/p95: `augmentn` 2.1/6.2 ms, `crocn`
  1.9/2.9 ms, `zerodol sp` 4.0/5.2 ms, `pantocid` 13.0/16.7 ms, `dolo`
  21.8/26.6 ms, `paracetamol` 42.9/57.0 ms, and the worst term in the set — a
  three-letter `cef` that legitimately matches 4,831 brands — 58.7/79.5 ms.
- **The wrong drug won a tie.** For `augmentn`, `Augmentox` ranked above
  `Augmentin 625`: both share seven trigrams with the query and score exactly the
  same (Dice 0.737, `pg_trgm` 0.583), and the shorter brand won on alphabetical
  order. Trigram similarity cannot separate them at any threshold. Keystroke
  distance can — `augmentn` is one deletion from *Augmentin*, two from
  *Augmentox* — so `drug_edit_distance()` now breaks the tie in SQL and
  `editDistance()` breaks it in the browser. One keystroke is worth +0.15, two
  +0.06, three is another drug.
- **A prefix is not a typo.** `paracetamol` is 0.25 similar to `para`, under any
  useful fuzzy threshold, so half-typed molecules get their own indexed branch
  (`lower(composition) text_pattern_ops`). Three letters, though, is not a
  molecule: `cef` waits for a fourth character before the molecule branches fire,
  which is most of why it answers in 59 ms instead of 167 ms.
- **GIN, not GiST.** The trigram indexes are rebuilt on `lower(brand_name)`,
  `split_part(lower(brand_name), ' ', 1)` and
  `split_part(lower(composition), ' + ', 1)`, using `gin_trgm_ops`. On 242k rows
  a `LIKE '%term%'` went from 10.6 ms (GiST) to 0.20 ms (GIN), and a `%` fuzzy
  match from 40 ms to 1.2 ms. This table is written by an import job and read by
  every prescription; GIN is the right trade, and the two GiST indexes from
  schema 14 are dropped rather than left to cost 62 MB and slow imports down.
- **The long tail imports in one command.** `--preset inmd` reads the dataset's
  columns (id, name, price, Is_discontinued, manufacturer_name, type,
  pack_size_label, short_composition1/2), detects the header rather than trusting
  it, strips the pack size out of the brand (`Augmentin 625 Duo Tablet` → brand
  `Augmentin 625 Duo`, form `Tablet`), splits `Amoxycillin (500mg)` into molecule
  and strength, collapses four pack sizes of one tablet into one row (3,890
  collapsed from 253,973 rows), skips discontinued products (7,905), and
  normalises spellings — `Amoxycillin → Amoxicillin`, `Acetaminophen →
  Paracetamol`, `Pantoprazole Sodium → Pantoprazole` — while leaving `Calcium
  Carbonate` alone. 253,973 rows → 242,178 insertable in about 5 seconds.
- **Safety classes ride along.** An imported row lands with `schedule` null and
  `classes` empty, which would leave the two-NSAID and two-PPI rules, the
  allergy-by-class check and the H1-register chip silent. `--inherit-classes`
  copies them from the curated row with the same first molecule and never
  overwrites an existing class: 98,982 of the imported rows picked up a schedule
  and a class set from the 59 curated brands.
- **A 44 MB file is written in batches.** The importer streams inserts 1,000 rows
  at a time and says plainly that the file is for `psql`, not the SQL editor.
  Memory stays flat; the first version of this, collecting every row then
  string-building the file, was killed at 512 MB heap.

Also in this release: the dataset is MIT-licensed and used as a *brand
dictionary*, not as a formulary — one row per pack, no Schedule H/H1/X, no
interaction data — so imported rows are `source='import'` and the curated 59 stay
`source='formulary'`.

## [1.14.0] — 2026-11-06 · schema 14

**The drug field stops demanding the exact spelling.** A doctor writing twelve
prescriptions before lunch does not type "Augmentin 625" with a capital A and the
right number of m's. The old search matched only prefixes and substrings, so
`Augmentn`, `amoxycillin`, `metformn` and `tab pan 40` returned "no match" — and a
field that says no to the drug in the patient's hand is a field that gets ignored.

- **Typo tolerance, offline.** Search now ranks exact → brand prefix → word start →
  molecule → keyword → trigram similarity, the same idea as Postgres' `pg_trgm`
  (Dice coefficient over padded 3-grams) but computed in the browser from the
  formulary that ships with the app. No connection needed, no round trip, no
  spinner before the first result. A multi-word term is only as strong as its
  weakest word, so `dolo 650` beats `dolo`.
- **A drug directory behind it (schema 14).** `public.medicines` holds brand,
  composition, form, strength, schedule and the classes the safety rules use, with
  GiST trigram indexes on the brand and the composition and one function,
  `search_medicine_brands(term, limit)`, granted to signed-in seats only. The 59
  starter brands are seeded, so the directory is useful the minute the SQL runs;
  the browser's own list still ranks first, because it knows this clinic's habits.
- **The composition travels with the brand.** Every suggestion shows the brand in
  bold with the generic salt, form and manufacturer in a muted line beneath, the
  way the old field did — and a directory row now brings its composition, its form
  and its dispensing schedule into the prescription line, which is what the
  duplicate-therapy, allergy and H1-register checks read.
- **A field that behaves like a good IDE.** 250 ms debounce on the directory, so
  typing does not become a query per keystroke; stale answers dropped when a newer
  keystroke has already asked; matched letters highlighted; a source label per row
  (Used here / Directory); arrow keys, Home, End and Enter; the list scrolls to the
  highlighted row; and a screen reader announces how many suggestions appeared.
- **Read-only reference data.** RLS on, one SELECT policy for authenticated, no
  INSERT/UPDATE/DELETE grant to any app role; the function is `security invoker`
  so the policy cannot be bypassed. Imports are a service-role job.
- **Two tools for real data.** `scripts/import-medicines.mjs` reads a data.gov.in /
  CDSCO / chemist export (CSV, TSV or JSON), works out which column is the brand
  and which is the composition, skips rows with no molecule, collapses duplicates
  on the same identity the database enforces, and writes idempotent SQL or pushes
  it. `scripts/rxnorm-composition.mjs` re-spells a molecule the way NLM's RxNorm
  does, so `Amoxycillin` and `Amoxicillin` are one drug to the checks.
- **Honest states.** A quiet spinner in the field while the directory is asked, "one
  more letter" below two characters, and "not in the clinic list or the directory —
  keep typing and it is saved exactly as written" instead of a dead end.

## [1.13.1] — 2026-11-04 · schema 13

**The conflict that said "this record was deleted at the clinic" was not a deletion.**
The account screen saves to `public.profiles`; an account created before the database
had `handle_new_user()` never got a row there, so the save had nothing to attach to and
the sync queue reported it as a remote deletion — on the one record that is only ever
the signed-in user's own.

- **The app heals it.** On sign-in and on save, the signed-in account writes its own
  profile row (allowed by the existing `profiles_self` policy). The queue now treats an
  update to a missing `profiles` row as a first write (`UPSERT_ON_MISSING`) and creates
  it with the edit applied, instead of raising a conflict.
- **The screen tells the truth.** A conflict on your own profile reads "Your account
  profile row is not in the database" and offers **Recreate my profile**, which writes
  it with the values you had typed. Other records keep the old wording and still need a
  human: a patient deleted at the clinic is not resurrected by an offline edit.
- **Schema 13 backfills** a profile row for every existing account, named from the
  sign-up metadata, so accounts that never open Settings are fixed too.

## [1.13.0] — 2026-11-04 · schema 12

**A clinic day is two sessions, not one window.** The app modelled hours as
`open_time`–`close_time`, so a clinic that shuts between 1 PM and 6 PM had no way to
say so and the diary offered 2 PM in an empty building. Hours are a list now — at most
two sessions per day, for the clinic and for each doctor — and the break between them
is never a slot.

- **A doctor sits inside one session.** The morning doctor is not bookable in the
  evening, and hours that would cross the clinic's break are refused by the screen, by
  the appointment sheet and by a Postgres trigger (`staff:hours`), not just hidden.
- **Days off are settings.** Weekdays (0 = Sunday) and one-off dates, on the clinic and
  on each person. The clinic being shut closes the diary for everyone; a doctor's own
  leave closes only their column. `public_book` refuses both with `booking:dayoff` and
  `booking:leave`, so the page and the API cannot disagree.
- **Follow-up validity is 3–45 days** instead of 0–180. Existing rows are clamped
  before the CHECK is added, so the migration cannot fail on data that is already there.

**"My account will not save" is fixed, and the reason is on the screen.** The account
screen sent `{ ...profile, ...prefs, theme }` to `profiles` — every key it happened to
hold, including `send_review_request`, which had no column. PostgREST refused the whole
update (PGRST204), so a name change failed because of a notification toggle, and the
person saw "Could not save." The payload is now built from the columns that exist, the
missing column exists too (schema 12), and a save writes through to the database when
the device is online so "saved" is only shown once the server has answered.

**Every failure explains itself.** `src/lib/errors.mjs` turns a refusal into what it
means and what to do: a missing column names itself and points at `supabase/schema.sql`
with the schema number, a seat that is not allowed says so, an expired session asks for
a sign-in, an unreachable server says the change is queued, and a refused value says
which constraint. The raw text is always kept on `detail`, the last five failures are
listed under **Settings → About** with a Copy button, and a crashed screen renders a
panel with the version, the schema and the same diagnostics instead of a blank page.

## [1.12.0] — 2026-11-04 · schema 11

**Four more things reach the patient's phone.** The clinic already messaged patients
by hand from its own WhatsApp. It could not send a **token**, the **appointment
details**, the **bill** or the **slip** — the first two did not exist as messages, and
the last two were "copy this and paste it somewhere".

One composer now builds all of them (`src/lib/messages.mjs`), previews the exact text,
opens `wa.me` from the clinic's own number, and writes what happened to the log:

- **Token** — the number, the doctor, how many patients are ahead and roughly how long,
  the time they were given, and the clinic's number to call.
- **Appointment** — date, time, doctor, address, "arrive 10 minutes early".
- **Bill** — number, total, paid, balance, and the clinic's UPI id when it has one.
- **Prescription** — the medicines and the directions in the language the doctor chose.
- Reminders already existed and are unchanged.

**Consent is a column.** A patient can be marked opted out of WhatsApp, with the date
it was asked for; the composer then refuses in a sentence instead of doing nothing. The
opt-out is on the patient card. No channel is auto-enrolled: every existing patient
defaults to opted-in, because the clinic was already messaging them.

**One log for every message.** Token, invoice and prescription rows join the reminder
log, so "was this patient sent their bill?" is answerable, and a message already sent
today is flagged before it goes twice. Nothing is sent automatically — this is still a
person pressing send, and the log records a person, not a guess.

Schema 11 is additive: `patients.wa_opt_in`, `patients.wa_opt_out_at`, and a widened
CHECK on `reminders.kind`. Verified on PostgreSQL 17 as a fresh install and as a
10 → 11 upgrade, each followed by `supabase/schema-tests.sql` — seven suites, rollbacks
only, including the new suite G for consent and the log.

`docs/WHATSAPP-SHARING.md` is the plan this came from, including why click-to-send is
the transport today and what a Cloud API worker would change.

305 tests in 14 suites.

## [1.11.10] — 2026-11-04 · schema 10

**The demo door opens the demo.** On the published site — the one deployment with
Supabase configured — the footer's **Open Demo** button routed a signed-out
visitor to `/login`. The single entrance the 1.11.8 notes promised therefore
ended on a sign-in form, and the URL the README calls *Live demo* had no demo
behind it. It now always opens the workspace: with no session the store is
already in demo mode against `localStorage`, the shell reads *“Demo workspace ·
sample data”*, and nothing is sent to the clinic database.

Signing in keeps its own button in the marketing nav, and it is the only other
route off the page. `tests/landing.test.mjs` pins both facts — the door does not
branch on `configured` or `user`, and `/login` survives as the Sign in target.

No database change — schema 10 covers this build. 287 tests in 13 suites.

## [1.11.9] — 2026-11-04 · schema 10

**The front desk gets its own workspace.** Reported from a live clinic: a
front-desk seat could open **Doctors & staff**, **Day close** and the
**subscription panel**, and Settings showed it the clinic's GST setup, booking
link, logos and plan — screens it could only read, never change.

Its nav is now Dashboard · Token queue · Appointments · Patients · Billing ·
Reports · Settings. Day close moved to the owner: counting the drawer, writing
down the variance and freezing the day's snapshot is reconciliation, not
collection — **the desk still takes payments at the counter** (`invoice:collect`
is unchanged; the new `day:close` capability owns the close).

Doctors keep the roster (they need to see who they share a clinic with) but lost
Day close too, and the plan panel is gone from the sidebar for anyone who cannot
open it, rather than sitting there disabled.

**Settings is per-seat.** The tab list is derived from capabilities: a front-desk
account gets *My account · Appearance & colours · Offline & sync · About &
version*; *Clinic · Logos & branding · Billing & invoices · Plan & data* are the
owner's, and "Your access" in the About tab now spells out what the seat can and
cannot do — including day close and the roster.

**README** is rebuilt in the [awesome-readme](https://github.com/matiassingers/awesome-readme)
shape: centred logo, pitch and badges; screenshots; quick start that runs in demo
mode; features by seat; the role table with the layer that enforces each row;
plans; structure; configuration; database; testing; deployment; troubleshooting;
docs index.

No database change — schema 10 covers this build. 286 tests in 13 suites; the new
`day:close` and `team:read` rules, and the derived Settings tabs, are pinned by
`tests/rbac.test.mjs`.

## [1.11.8] — 2026-11-04 · schema 10

**One demo door.** The marketing page had four ways into the demo clinic — a hero
button, the closing band, a link in the footer list and a "Sample patients"
button — so a visitor who meant to read pricing could end up in sample data, and
the page read as a demo of itself. There is now exactly one: the footer button
labelled **Open Demo**.

Everything else on the page is the product: the hero offers a single call to
action (plans, or sign up once Supabase is connected), the plan cards lead to sign
up, and the closing band — previously *"Open the demo clinic and click around"* —
now closes on the clinic's own morning. The footer keeps three link groups; the
demo is a button, not a fourth link.

**No reference project.** The repository no longer names the project myClinic's
technical foundation was adapted from — `THIRD_PARTY_NOTICES.md` credits only the
packages the app actually ships.

Two guards keep both promises: `tests/landing.test.mjs` fails if a second demo
entry appears on the marketing page or if any file names the reference project.
283 tests, 13 suites.

**Upgrading.** No database change — schema 10 covers this build.

## [1.11.7] — 2026-11-04 · schema 10

A clinic on the yearly plan was shown as monthly, quoted the monthly price, and —
the part that costs money — **renewed for one month when it had paid for twelve**.
The payment reference it had just recorded disappeared from the screen a moment
after it was saved.

**The licence view was dropping what it needed.** `licenseState()` returned
status, plan, days left and a period end, but not `interval` or `collection_ref`.
Every screen that asked for them got `undefined`: the status card fell back to
"Monthly", prices were quoted monthly, the CSV export wrote `monthly`, and the
renewal dialog passed `months: 1` to a database that would otherwise have used the
row's own interval. The view now carries both, and a test pins them.

**A payment buys the subscription's term.** Renewal reads the saved interval
(`billingPeriod`) rather than the dialog's price toggle, so browsing monthly and
then recording a payment on a yearly plan still buys a year. The demo workspace,
which added a hard-coded 30 days whatever the plan, now extends by the term paid
for — calendar months, matching `renew_subscription()` in Postgres.

**Two smaller things.** The sidebar offers "Manage subscription" only to a seat
that can open it (owner); everyone else sees the plan, the status and who to ask.
And paise print in pairs: `₹23,990.40`, never `₹23,990.4`.

**The README is rebuilt** as a project front page: what the app is, the role
table, plans and the subscription lifecycle, tech stack, project layout, local
setup, database and migration rules, testing gates, deployment, troubleshooting,
and the documentation index. A `.markdownlint.json` keeps it lint-clean.

**Upgrading.** No database change — schema 10 covers this build. If you have not
run `supabase/schema.sql` since v1.11.6, run it once.

## [1.11.6] — 2026-11-04 · schema 10

The Team page has always described three seats: the owner holds *billing, plans,
staff and every clinical record*, the doctor holds *appointments, consultations
and prescriptions*, the front desk holds *appointments, patient registration,
payments*. The app did not enforce it. A doctor could open Billing and raise an
invoice from a consultation; the front desk could open Consultations and read
every note; and Reports — promised to all three — refused the front desk. The
database was looser still: the invoice policies accepted all three roles and the
consultation policy accepted all three, so the API answered yes even where no
screen asked.

This release makes the table true in two places at once — the screens and the
policies — because a hidden button is not a rule.

**In the app.** The capability map is now the single source: `ROLE_MATRIX` prints
the Team page, the nav and every route read the same map, and the screens that
build a bill (`ConsultationForm`, `Consultations`, `PatientDetail`) ask
`can(role, 'invoice:create')` instead of assuming the person is allowed. A doctor
keeps the chart and loses Billing, the Billing tab, *Raise invoice*, *Collect* and
*Save & bill*. Front desk keeps registration, the diary, billing, payments and
the day close, and loses Consultations, Follow-ups and the note text on a
patient's chart. The owner is unchanged.

**What each side still sees.** Losing a table is not the same as losing your
numbers: `monthTotals`, `footfallSeries` and `dayTotals` take
`canSeeConsultations` and fall back to completed appointments, so the front
desk's dashboard, Reports and day close count the patients who actually came in
instead of reporting a clinic that stood still. A doctor's dashboard hides
collected/outstanding and the revenue panels, and shows the waiting queue in
their place; the balance reminders in Follow-ups are not drafted at all for a
role that cannot open an invoice.

**In Postgres (schema 10).** Two policies move and nothing else does. The invoice
policies (`invoices_read`, `invoices_write`, `invoices_update`) stop accepting
`'doctor'`; `consultations_read` stops accepting `'frontdesk'`. Both the
canonical policy definitions and the migration block carry the same lists, and a
new test fails the build if the SQL and the capability map ever disagree again —
which is how the front desk ended up able to read notes in the first place.

**Upgrading.** Run `supabase/schema.sql` again in the Supabase SQL Editor. It is
idempotent and additive: schema 10 rewrites four policies, records itself in
`schema_migrations`, and touches no clinical or billing row. Clinics already
running schema 9 upgrade in one pass.

Suites A–F pass on a fresh install and on a 9 → 10 upgrade, including new suite F,
which signs in as each of the three seats in turn and checks what each can read,
raise and settle.

## [1.11.5] — 2026-11-05 · schema 9

A clinic created after schema 8 had no public address. `create_clinic()` never
set `slug`, so the booking link Settings handed over — and every poster, WhatsApp
message and Google listing carrying it — opened a page that said *no clinic is
published at this address*. Settings did not make it obvious, because it filled
the gap with the sample clinic's slug (`sunrise-opd`): the owner copied a link
that looked right and went somewhere else.

Three things were wrong and all three are fixed.

**The address is minted when the clinic is created.** `create_clinic()` now
inserts `slug`, using a new `public.next_clinic_slug(name)`, which steps around
an address another clinic already holds (`dr-mehta-clinic`, `dr-mehta-clinic-1`).
Provisioning also no longer fails when the owner left their name blank.

**Schema 9 gives every existing clinic one.** A row-by-row backfill (not one
`UPDATE` — each pass has to see what the previous pass took) fills in a missing
slug and rewrites any that the public lookup could never match: capitals (the
lookup lowercases the address), punctuation, or a slug past 40 characters. A
`clinics_slug_format` check constraint keeps it that way.

**The owner can change it, safely.** New `public.set_clinic_slug(clinic, slug)`,
owner-only and revoked from `public`/`anon`, normalises what was typed, steps
aside on a collision and falls back to the clinic's name when the field is
cleared. It returns the address that is now live, so Settings can show exactly
that.

On the client: Settings shows the link the database answers on and nothing else —
Copy and Open stay disabled until a link exists instead of offering the demo
clinic's — and a changed name reads *"Not saved yet — patients stay on
/book/old-name until you save."* `clinicSlug()` in `public-booking.mjs` mirrors
`clinic_slug()` in SQL, and `tests/booking-link.test.mjs` holds both to the same
examples. `/book` with nothing after it no longer renders the sample clinic.

The public page also stopped waiting for the staff workspace: `/book/:slug` and
`/booking/:ref` now render outside `StoreProvider`, so a patient sees the clinic
instead of "Opening your clinic…" while the clinic's patients, invoices and diary
load (or fail to) on their phone.

**Run `supabase/schema.sql` again.** It is idempotent and additive; it registers
migration 9 and fills in every existing clinic's address. Schema 8 projects keep
working without it (the client falls back to a plain row write), but a clinic
created there still has no slug.

## [1.11.4] — 2026-11-04 · schema 8

Saving a staff member failed in a live clinic with

```
PATCH /rest/v1/staff?id=eq.… 400 (Bad Request)
{"code":"PGRST204","message":"Could not find the 'client_updated_at' column of 'staff' in the schema cache"}
```

— and then repeated every few seconds, because that operation could never succeed
but was also never given up on. Worse, it sat at the head of the outbox, so **every
write queued behind it stopped syncing**.

### Fixed
- **The offline layer no longer sends columns a table does not have.** `staff` and
  `invoices` declare neither `client_id` nor `client_updated_at`, but every queued
  update was stamped with the second and every queued create carried the first. So
  editing a staff member, and *creating an invoice* ("Save & bill"), were both
  rejected by PostgREST. `OFFLINE_COLUMNS` in `src/lib/offline.js` now mirrors the
  schema, and a new guard in `tests/schema.test.mjs` fails the build if the two
  drift apart again.
- **Idempotent replay does not need `client_id`.** The client already generates the
  row's primary key, so a replayed insert hits the duplicate key and is recognised
  as already applied; where `client_id` exists it is still used, and where it does
  not the replay dedupes on `id`. One invoice stays one invoice.
- **A rejected change can no longer block the queue.** A permanent failure (4xx with
  no recognised code) is retried `MAX_SYNC_ATTEMPTS` (5) times with backoff and is
  then moved to the sync centre as a conflict with the server's message — the rest
  of the outbox keeps draining. Network errors, rate limits, expired sessions and
  unsynced parents still retry indefinitely, as before.
- **Columns the database has not got yet are dropped, not fatal.** If a build is
  newer than the SQL that was run (the normal state during an upgrade, and permanent
  if the paste was skipped), the offending column is removed from the payload and
  the write is retried once. `PGRST204` / `column … does not exist` is now classified
  as a repair rather than a fatal error.

### Added
- `tests/sync.test.mjs` — 15 tests over the replay engine with a fake PostgREST that
  rejects unknown columns exactly the way the real one does: staff edits carry no
  stamp, clinical edits still do, an invoice create sends no `client_id` and lands
  once when replayed, a missing column is dropped and the write still lands, a
  permanently rejected change reaches a human instead of looping, a poison operation
  no longer blocks the writes behind it, and a network failure is still just a
  backoff. 240 tests total.

## [1.11.3] — 2026-11-04 · schema 8

`schema.sql` could not be applied to a new Supabase project: schema 8 (public
booking, shipped in 1.11.0) stopped at `syntax error at or near "both"`, so the
booking functions, the booking-reference column and the slug backfill were never
created. A second defect sat behind it — every online booking that created a new
patient would have failed at runtime. Both are fixed, and the schema is now applied
and exercised against a real Postgres before release.

### Fixed
- **`btrim(both '-' from x)` is not SQL.** `btrim` takes two arguments
  (`btrim(x, '-')`); the `BOTH … FROM` form belongs to `trim`. The expression is now
  a function of its own, `public.clinic_slug(name)`, so the rule has one home:
  32 characters of lower-case ASCII, hyphens at the ends trimmed, `clinic` when
  nothing survives (a name written in Devanagari, for example).
- **`public_book()` could not create a patient.** It declared a local variable named
  `code` and then queried `patients.code` in the same statement, which Postgres
  refuses as an ambiguous reference — but only when a booking needed a *new* patient,
  so it would have surfaced as "the booking page does not work for new patients" after
  the syntax error was fixed. Renamed to `patient_code`, and the column is qualified.
- **Schema 8 now checks for its own objects.** The migration skipped itself when
  `app_meta.schema_version` was already 8, which is exactly what a paste that stopped
  half-way leaves behind. It now also asks whether `public_book()` exists, so a
  half-applied database finishes on the next run instead of silently staying broken.

### Added
- `supabase/schema-tests.sql` gains **Suite C · public booking** (the five anon RPCs
  called the way the booking page calls them: profile, book, the same tap twice, one
  live booking per phone, a taken slot, the slot grid, the horizon, phone and name
  validation, a closed clinic, busy minutes leaking nothing, lookup, cancel, a
  cancelled slot being re-sold, the three-a-day flood guard, anon reading no table,
  and the definer/pinned-`search_path` shape of the surface) and **Suite D · naming**
  (`clinic_slug` pinned for case, punctuation, end hyphens, non-ASCII and null).
  Both roll back.
- `tests/schema.test.mjs` — 10 guards that run in `npm test`: no `btrim(… both … from)`,
  no variable named after a column in `public_book`, every `security definer` function
  pins `search_path`, the five RPCs are revoked from `public` and granted only to
  `anon`, the file is one transaction, dollar-quotes balance. 224 tests total.

### Verified
- `supabase/schema.sql` applied to a blank PostgreSQL 17 database: exit 0, version 8.
- Upgraded a schema-7 database carrying four clinics with null slugs (two of them
  with the same name, one with a Devanagari name): version 8, slugs
  `sunrise-multispecialty-opd`, `sunrise-multispecialty-opd-1`, `clinic`, `weird-name`.
- A version-8 database whose `public_book()` had been dropped: re-running the file
  restored it.
- All four suites pass, 45 assertions: `ALL RLS CHECKS COMPLETED`,
  `ALL LICENSING CHECKS COMPLETED`, `ALL BOOKING CHECKS COMPLETED`,
  `ALL SLUG CHECKS COMPLETED`.

## [1.11.2] — 2026-11-04 · schema 8

The marketing site and the app now have one set of breakpoints instead of a
collection of one-off media queries, and the phone version of the landing page is
built to be read on a phone rather than merely squeezed onto one. No schema change.

### Fixed
- **The footer stacks properly at every width.** It was a single flex row of seven
  items: on a phone the copyright, the version and four links wrapped into an
  unreadable line, and on a wide screen it ignored the page's 1280px container and
  started hard against the window edge. It is now a real footer — brand and pitch,
  three titled link columns, a bottom bar with the copyright and version — that goes
  two columns at 760px and one at 360px, with 44px tap targets and safe-area padding
  for the iOS home bar.
- **The closing call-to-action no longer collapses.** It used an inline
  `grid-template-columns: minmax(0,1fr) auto`, so on a phone the text was squeezed
  into a column about forty pixels wide — the heading rendered one word per line —
  while the buttons overlapped it. `.mk-final` stacks below 760px and the buttons go
  full width.
- The hero's `<br>` is ignored below 640px, so the headline wraps by measure instead
  of leaving "for" alone on its own line.
- The security cards form two even rows of three on a wide screen instead of a row of
  four with two orphans.

### Changed — the phone layout is now deliberately simpler
- **The nav folds into a menu.** The four section links no longer vanish below 900px
  with no way to reach them: a menu button opens a sheet with Features, How it works,
  Pricing, Security, the deployment guide and the patient booking page. It closes on
  Escape, on a link, and when the screen grows. On a phone the "Sign in" button moves
  into that sheet, so the bar is brand, theme, Start free, menu.
- **Twelve feature cards become twelve folded rows** below 640px — icon and title,
  tap to read the paragraph. The landing page is 2200px shorter on a 390px screen
  (8608 → 6400) with nothing removed.
- **Pricing shows one plan at a time** on a phone, behind a Solo / Growth /
  Multi-clinic switch, instead of three cards stacked 1600px deep.
- Tighter type and rhythm on a phone: smaller section padding, tighter card padding,
  and the capability chips scroll sideways on one line instead of wrapping to five.

### Added
- `src/lib/responsive.mjs` — `layoutFor(width)` (`phone` ≤640, `tablet` ≤900,
  `desktop`), `isCompact`, `usesMenu`, and the footer link groups as data.
- `src/lib/use-layout.js` — the hook that keeps the layout bucket in sync with the
  viewport, coalesced into one animation frame.
- 14 new tests (214 total) covering the breakpoints, the fallbacks and the footer
  links: every target is an in-page anchor or a route that exists, never both.

## [1.11.1] — 2026-11-04 · schema 8

Inviting a front-desk seat or another doctor did not work. In a live clinic the
invitation was written but never claimed — the invited person signed up, found no
membership, and was asked to create a clinic of their own. In the demo it created a
half-built person (named after their email, no hours, ₹0 fees) and quietly demoted
the demo user from owner to doctor, because the role was read from `staff[0]` —
whichever seat was added most recently.

### Added
- **Pending invitations** in Doctors & staff: who is waiting, their role, days left
  before the offer lapses, the link to send, and a way to withdraw it.
- The invitation carries a name, and — for a doctor — a specialty and a
  qualification, which `accept_invite()` copies onto the seat. The client writes the
  invite row directly (the same owner-only policy `invite_staff()` uses), because
  the RPC carries no specialty.

### Fixed
- **The seat is claimed on first sign-in.** `accept_invite()` is now called from
  `loadLive()` when an account has no membership, so an invited front-desk member or
  doctor lands inside the clinic instead of being pushed to onboarding.
- **The invitation link carries its token** (`#/signup?invite=<token>`), kept in
  sessionStorage across sign-up and email confirmation, and passed back to
  `accept_invite()`. The signup page recognises it: it says "You have been invited",
  hides the clinic-name field and creates the account directly into the clinic.
- **A refused claim is explained.** If the plan has no seat left, the invitation was
  withdrawn, or the address does not match, the reason is shown on the next screen —
  not swallowed by an empty catch.
- **Email confirmation lands in the app** (`#/app/dashboard`) rather than on
  onboarding, so a new owner is routed correctly and an invitee's seat is claimed
  before anything else happens.
- **The demo invite creates a complete seat**: a readable name (`priya@…` → Priya,
  `dr.new@…` → Dr. New), the clinic's hours, slot length and fees for a doctor, and a
  calendar colour no one else is using. It no longer demotes the demo owner to
  doctor afterwards.
- The clinic role and current member are read from the owner row, not from
  `staff[0]`.

## [1.11.0] — 2026-11-04 · schema 8

Patients could not book themselves. Every appointment started with a phone call the
desk answered mid-queue, and a patient who wanted to cancel had to reach a human.
This release gives each clinic a page at `/#/book/<clinic>` that works with no
account, and makes the booking a first-class appointment rather than a request.

### Added
- **Public booking page** (`/#/book/:slug`). Clinic name, brand colour and phone at the
  top; the doctor's day split into morning, afternoon and evening; a 14-day strip that
  greys out the days that are already full; name, mobile and an optional reason. No
  account, no payment, nothing clinical.
- **A reference the patient keeps** (`BK-4K7P2Q`) and a `/#/booking/:ref` page to look the
  appointment up and cancel it. Cancelling releases the slot immediately and keeps the
  record.
- **Settings → Clinic → Public booking**: on/off switch, the copyable link, the slug, how
  far ahead the diary opens (7/14/21/30 days) and a note shown to patients.
- **Reports → Where the diary comes from**: walk-in, phone, online and referral split for
  the month, so a clinic can see whether the link is working.
- `appointments.booking_ref` and `appointments.cancelled_at`; the booking page's five
  `security definer` RPCs, granted to `anon` and to nobody else.

### Changed
- An appointment's `source` now carries through from the public page (`'online'`) and is
  reported rather than assumed to be a walk-in.
- `appointments` uniqueness moved from a full constraint to a partial unique index on
  live rows, so a cancelled slot can be booked again without deleting history. Strictly
  weaker than the constraint it replaces: no row that satisfied the old rule can violate
  the new one.
- The landing page links to a real booking page and lists online booking in the
  capability strip.

### Fixed
- A clinic row that never had a `slug` (the column arrived in migration 4 for branding
  and was never filled) is given one during migration 8, derived from the clinic name.

## [1.10.1] — 2026-11-04 · schema 7

A marketing patch: the landing page did not mention the release it was selling.

### Changed
- The feature grid gains **Close the day, not a notebook** (collections by method, cash counted
  against cash expected, the frozen snapshot) and **Reminders with a paper trail** (one
  privacy-safe message per patient, WhatsApp and copy actions, a send log that stops the same
  patient being chased twice). Twelve cards, three to a row.
- The section headline reads "One clinic, from the first token to the closed day", the hero
  paragraph ends on the counted drawer, and the capability strip lists **Day close**.

No application behaviour changed.

## [1.10.0] — 2026-11-04 · schema 7

The end of the day, inside the app. Until now the front desk closed the day on a
notebook: cash counted against a total read off the billing screen, and the visits
that were never billed found later — usually by the accountant, usually a month on.
Day close does both jobs in one pass, and keeps the receipts.

### Added
- **Day close** (`/app/day-close`). Money in for any day, split by payment method,
  including part payments collected today against older bills. Cash expected in the
  drawer, cash counted, and the variance — short, over or matching — with a note.
- **A close is a snapshot, not a query.** Closing writes `day_closes` (one row per
  clinic per day) with the totals frozen at that moment, so a sheet printed at 9pm
  still agrees with the app after tomorrow's invoices arrive. A closed day can be
  reopened and re-closed; the row is updated, never stacked or deleted.
- **Missed-charge detector.** Every charge the day leaked, with the patient, the
  amount and the way to fix it: a patient marked completed with no invoice, notes
  saved with no bill, a bill from today still open (part paid or untouched), and
  dues older than a week, aged in days.
- **Reminder queue** on Follow-ups. One privacy-safe message per patient, drafted
  from three sources: booked appointments inside the reminder lead time, recalls
  that are due or overdue, and balances owed for longer than a week. Balances for
  one patient are totalled into a single message.
- **A send log** (`reminders`). Copy, open WhatsApp, mark sent or skip — the log
  records which, on which channel, when, and by whom. It is deliberately honest:
  nothing claims delivery it cannot prove. Anything logged inside its window
  (1 day for an appointment, 3 for a recall, 7 for a balance) drops out of the
  queue, so a patient is never chased twice for the same thing.
- **Quiet hours and lead time are honoured** from Settings → Reminders. Drafts made
  overnight are held for the morning rather than pretended to be sent.
- Day sheet as text for the clinic group, and as CSV for the accountant.

### Changed
- The per-recall "Remind" message and the queue now share one message builder, so
  every reminder carries the clinic, the doctor, the date and the time — never a
  diagnosis, a drug or a reason for the visit.
- The day's own navigation gains **Day close** under Records & money, and a way in
  from the dashboard header.

### Notes
- Schema 7 adds `day_closes` and `reminders` with RLS: everyone in the clinic reads
  the day sheet, the owner and front desk write it; the send log is append-only for
  staff and deletable only by an owner. The client reads both tables tolerantly, so
  a database still at schema 6 runs every other screen and says which migration is
  missing.

## [1.9.0] — 2026-11-04 · schema 6

A phone pass over the whole app. Desktop is untouched — every rule lives inside a
`max-width` query — but a doctor between rooms, or a front desk on a tablet, now gets
a layout built for a thumb instead of a squeezed desktop.

### Changed
- **Appointments day board → agenda.** On a phone each slot is a row: time and status
  in a left rail, the patient's full name across the width, the actions underneath
  where a thumb reaches them. Free and past slots collapse to a single quiet line.
- **Lists read down, not across.** Consultations, patients, invoices and the "waiting
  for notes" queue each became a two-line card with a full-width action row. The
  waiting queue in particular was unusable: its rows were a broken column of time,
  avatar, badge and button with the name spilling outside the card.
- **KPI tiles two per row** and stacked internally (icon + label, value, meta), so a
  long label can no longer collide with the number inside the accent tile.
- **The consultation sheet fills the screen.** Header and footer are sticky, the
  footer's committing action ("Save & bill") gets its own full-width row, and the
  prescription grid puts the drug name full width with dose / how often / for / food
  relation in two columns. "Recently prescribed here" is one swipeable row.
- **Long registers page themselves** — 12 rows on a phone, 80 on a desktop, with a
  "Show 12 more" row that says how many are left.
- **Wide report tables scroll inside their card** rather than wrapping every heading
  and hiding columns.
- Every interactive element is at least 38–44px, and form fields use a 16px font so
  iOS no longer zooms the page when a field is focused.

### Fixed
- The patient row's "Book" action was a borderless ghost button stretched across the
  row, so it read as empty space between the name and the icons.

## [1.8.0] — 2026-11-03 · schema 6

### Added
- **A clinic medicine master with safety checks** (`src/lib/medicines.mjs`,
  `src/components/MedicinePicker.jsx`). The drug field is now a typeahead over ~50 common
  Indian brands with their molecule, strength, form and dispensing schedule; it matches on
  brand (`dolo`), molecule (`paracetamol`) or symptom (`fever`), and picking a row fills the
  dose, frequency, duration and food relation from that medicine's default template — which
  is where the retyping actually disappears.
- **Typing is never blocked.** The field is a plain text input first and a typeahead second:
  an unknown drug is saved exactly as written, and the line then still goes through the
  safety checks using an inferred molecule when the name matches one.
- **Safety panel on every prescription** (`checkPrescriptionSafety`): duplicate molecule
  (two brands of the same salt), duplicate *class* (two NSAIDs, two PPIs, two
  antihistamines, two statins…), ~22 curated interaction pairs, and the patient's own
  free-text allergy field matched against the molecule and its class. Severity ordering is
  high → moderate → info so the dangerous finding is at the top.
- **High-severity findings must be acknowledged, and the acknowledgement is recorded.**
  Saving is blocked until the prescriber ticks *"I have reviewed this and want to prescribe
  anyway"*; the finding ids, the accepted ids, the formulary version and a timestamp are
  written to `consultations.rx_safety` (schema 6) — the audit trail a doctor needs if a case
  is questioned, without adding clicks to the everyday prescription.
- **Schedule H1 / X notice**: prescribing an H1 drug raises a register notice (not a block)
  naming the drug that must be entered in the H1 register.
- **Prescriptions are numbered** `RX/26-27/0001` — their own series, independent of
  `INV/…` invoices, session-scoped to the financial year, unique per clinic in the database
  (`consultations.rx_number`, `rx_version`, schema 6), and printed on the prescription.
- **"Recently prescribed here"** replaces the fixed template list: the drugs this clinic
  actually writes, one tap away, with their real doses.
- Prescription print now shows each drug's molecule, form and H1/X schedule under the brand
  name — what a pharmacist and the next doctor read.

### Fixed
- **The consultation dialog stole the caret on every pause.** Its "focus the first field"
  timer re-armed on every render (`onClose` was an inline function in the effect's
  dependencies), so pausing mid-word pulled the cursor to the header's Close button. It now
  focuses once, on open, and only if the user has not already moved the caret.
- **Dead interaction rules in the formulary.** Levothyroxine was tagged `thyroid` while
  three rules matched `levothyroxine`, so the calcium / iron / PPI warnings could never
  fire; `duplicateClasses` listed `ppi` twice. The test suite now fails if a rule names a
  class no medicine carries.
- A brand that already carries its strength ("Dolo 650") no longer prints it twice
  ("Dolo 650 650 mg"), and `financialYear()` accepts a `Date` as well as an ISO string.

## [1.7.0] — 2026-11-03 · schema 5

### Added
- **UPI collection on unpaid invoices.** A clinic can now set its UPI ID (VPA) in
  *Settings → Billing & invoices → Payments & UPI*; every unpaid invoice then carries a
  scannable QR with the exact balance pre-filled, on screen and on paper. The QR is
  generated locally as SVG (`src/lib/upi.mjs`, `src/components/UpiQr.jsx`) — no QR
  service, no network call, and it stays sharp when printed at 300 dpi. Money still moves
  clinic-to-patient directly; the app only records that it happened.
- **One payment sheet, three entry points.** `CollectPayment` is used by the billing list,
  the invoice document and the patient chart, so collecting behaves identically wherever
  the front desk stands. It shows the QR *before* anything is recorded (scan → confirmation
  → type the reference → save), supports part payments, and captures the method plus an
  optional reference (UPI UTR / card last-4 / receipt number).
- **`invoices.paid_on` and `invoices.payment_ref`** (schema 5) print on the invoice, so a
  settled bill says *when* and *how* it was settled.
- **A "next step" strip on the patient chart**: outstanding money with a one-tap *Collect*,
  or consultations that were never invoiced with a prompt to raise the invoice.

### Changed
- **Invoice document rebuilt** (`InvoiceView`): proper tax-invoice header with status
  stamp, billed-to / doctor / payment columns, line-item table, totals with the amount in
  words, and a pay block that becomes a *Paid in full* receipt once the balance is zero.
- **Print layout for both documents**: A4 `@page` margins, a repeating page footer with the
  clinic contact and document number, colour-exact QR and status stamp, no page breaks
  inside totals or the pay block, and a white paper background (the app's screen backdrop
  no longer leaks into the PDF).
- **Prescription** now shares the invoice's header conventions (document kind, doctor,
  register number, date), gets a framed patient strip, a real clinic footer, and no longer
  prints a red allergy alert for "None reported" or repeats the follow-up date in English.
- **Consultation → bill → collect is continuous**: *Save & bill* opens the invoice it just
  raised, an invoice created from Billing opens as a document, and a patient chart shows
  what is unbilled or unpaid instead of making the user hunt for it.

### Fixed
- **"Bill" on the consultations list opened a broken route.** It navigated to
  `/invoice/INV/2526/0001` (the invoice *number*) instead of the created row's id, landing
  on "Invoice not found". It now opens the invoice that was just written.
- Amount-in-words and payment-application helpers (`amountInWords`, `applyPayment`) live in
  `logic.mjs` so the UI and the store can never disagree about a balance.

## [1.6.0] — 2026-11-03 · schema 4

### Changed
- **`supabase/schema.sql` is now the single source of truth for the whole database.**
  The separate `licensing.sql`, `branding.sql`, `rls-tests.sql` and `licensing-tests.sql`
  files are gone. One file creates a fresh project *and* upgrades an existing one in
  place, in a single transaction, from any earlier version — so "the database needs
  updating" is answered by re-running the same file.
- **The file carries its own version story.** A header version registry, a
  `schema_migrations` ledger, `app_migrations()` and `app_schema_version()` report where a
  database stands and what this file expects. Each migration is a guarded block that
  checks the recorded version, runs only if needed, then records itself.
- `supabase/schema-tests.sql` merges both regression suites (role matrix + licensing) into
  one rolled-back run, ending in `ALL RLS CHECKS COMPLETED` / `ALL LICENSING CHECKS COMPLETED`.
- README, `docs/SUPABASE-SETUP.md` (§3 is now one step, not three) and `docs/SECURITY.md`
  document the single-file model; `npm run test:security` checks for it.

### Fixed
- **`license_state()` is now `volatile`.** It seeds a default subscription row on first
  read for a database that predates licensing, and a `stable` declaration made that write
  fail with *"INSERT is not allowed in a non-volatile function"* — the first licence check
  on an upgraded clinic would error instead of returning a plan.
- Seat-limit assertions in the test suite are now isolated in their own exception blocks,
  so a rejected insert can no longer roll back the accepted ones around it (a plpgsql
  `exception` block is a sub-transaction).

## [1.5.0] — 2026-11-03 · schema 4

### Added
- **Clinic logos.** Settings → *Logos & branding* takes a **square** logo (1:1) and a
  **wide** one (up to 4:1). Either stands in for the other, so a clinic that uploads one
  file still gets a header on its paperwork.
- **They land everywhere they should.** The wide logo heads prescriptions and invoices,
  the square one becomes the sidebar mark, and both are available for WhatsApp profile
  photos and email signatures through `brandKit()`.
- **`src/lib/branding.mjs`** — pure logo rules: a two-shape catalogue, byte-level image
  sniffing, an SVG safety check, size arithmetic and the shared brand kit.
  **`src/lib/logo.js`** — the browser half: reads the file, re-encodes through a canvas,
  drops EXIF, and keeps the output under a bounded size.
- Logo columns, their size/format guards and the `schema_version = 4` bump live in
  **§4 of `supabase/schema.sql`** (originally shipped as a separate `branding.sql`).
  11 new unit tests (75 total).

### Security
- Image **type is decided by magic bytes**, not by the file name or the browser-supplied
  MIME type, so a renamed file cannot slip through.
- **SVG logos are parsed as text and refused** when they contain script, event handlers,
  `foreignObject`, remote `href`/`xlink:href` or `@import`. Raster logos are re-encoded
  through a canvas, which strips anything that is not pixels.
- Logos are only ever stored as `data:image/…` URLs; the database constraint rejects any
  other value, so a logo field cannot be used to smuggle a remote URL into documents.
- Uploads are capped at 2 MB in, ~220 KB stored, with a hard row-level guard.

### Fixed
- **The allergy line printed as a bare `:` on every prescription** — the chip read
  `d.heading_allergy`, but the sheet exposes `d.allergy`, so the label was `undefined`
  in all ten languages. Patients with allergies now see `ALLERGY: Penicillin`.
- An invoice table wider than a 360px phone pushed the whole page sideways; the table now
  scrolls on its own.
- The landing page hero badge was hardcoded `v1.0` and had been stale since 1.1.

## [1.4.0] — 2026-11-03 · schema 3

### Added
- **`src/lib/schedule.mjs`** — one pure scheduling engine for the whole app:
  `intervalOf`, `overlaps`, `detectClashes`, `availableSlots`, `groupSlots`,
  `suggestNext`, `buildDayBoard`, `weekLoad`, `weekByDoctor`, `explainConflict`.
  Intervals are half-open, so back-to-back visits never clash and a 30-minute
  booking correctly blocks both 15-minute rows it covers. 11 new unit tests (65 total).
- **Day board** (`/app/appointments`) — a column per doctor, blocks that span their
  real duration, dashed bookable slots, a live marker on the visit happening now, and a
  separate list for bookings that sit off the slot grid so nothing silently disappears.
- **Week view** — load per doctor per day: open slots, bookings and utilisation, with a
  click-through that opens that day's board for that doctor.
- **Slot-first booking sheet** — times grouped Morning / Afternoon / Evening, booked
  slots struck through and disabled, day stepper, and a *Next free* button that jumps to
  the earliest workable slot across the clinic.
- **Undo** for cancelled and no-show bookings in the day view, with the freed slot named.
- KPI strip on the scheduling screen: scheduled, in clinic, completed, free slots and
  utilisation, all computed from the same engine as the board.

### Changed
- Availability is interval-aware everywhere. A visit now blocks its whole duration
  rather than just the starting row, and "outside working hours" is judged on the visit's
  **end** time, so a 45-minute consultation can no longer start four minutes before close.
- Demo data now seeds each appointment inside its doctor's own session, so the board,
  the token queue and Reports all describe a believable clinic day.

### Fixed
- Booking a specific time from an empty slot opened the sheet with 09:00 preselected —
  the clicked slot was dropped when the sheet re-seeded, which could book the wrong time.
- `week` did not honour an injected clock, so "today" was highlighted from the real date.

## [1.3.0] — 2026-11-03 · schema 3

### Added
- **Subscription licensing.** §3 of `supabase/schema.sql` adds `clinic_subscriptions`,
  `license_state()`, owner-only `change_plan()` / `renew_subscription()` /
  `start_trial()` / `set_license_status()`, a `seat_guard` trigger and a
  `subscription_write_guard` trigger. Every clinic starts on a 14-day Growth trial;
  yearly billing is 20% cheaper.
- **`/app/subscription`** — plan cards with proration-free upgrade/downgrade pricing,
  live seat meters, payment recording with a collection reference, and a CSV export of
  the current terms. Owner-only, mirroring the RPCs.
- **`src/lib/license.mjs`** — the pure client mirror of the database rules:
  `trial → active → grace (7 days) → read_only → expired`, seat arithmetic, pricing.
  Covered by 9 new unit tests (54 total).
- **Licence banner** in the app shell and a real status badge on the sidebar plan card.
  Quiet while healthy, loud in the last week of a trial, and unmistakable once writes stop.
- **`supabase/licensing-tests.sql`** — a rolled-back suite that proves the trial cannot be
  farmed, seat limits hold, downgrades below usage are refused, the read-only gate blocks
  writes while reads keep working, and renewal restores the active state.

### Changed
- `create_clinic()` now creates the trial subscription in the same transaction.
- The demo workspace persists its licence on first boot, so offline demos behave the same.
- `npm run test:security` now lists both database suites and their operator commands.

### Safety
- Read-only mode blocks writes in the UI **and** in Postgres; reads, printing and CSV
  export keep working in every state. Nothing is deleted when a subscription lapses.

## [1.2.1] — 2026-11-02 · schema 2

### Changed
- **Toolchain on Node 26 LTS + npm 12.2.1.** `.nvmrc` / `.node-version` pin 26.13.0
  (Lithium), `packageManager` pins npm 12.2.1, and the Pages workflow installs it
  explicitly. `engines` now states the real floor (`node >=22.22.0`, required by
  react-router 8), and CI verifies Node 22 and 26. Verified on Node 26: `npm ci`
  leaves the lockfile untouched, 45/45 tests, build, `check:pages`, `test:security`
  and `npm audit` all pass.
- **Pages workflow reports its own configuration.** It prints the resolved node/npm
  versions, fails if a placeholder Supabase URL is baked into the bundle, and emits a
  notice (or a warning) depending on whether the Supabase secrets reached the build.
  A demo-mode deploy is now visible in the Actions log instead of being discovered
  after someone tries to log in.

### Added
- **Supabase connection self-test** on the setup page (`/#/setup` → *Run test*). Six
  checks: project URL, publishable-key safety (a service-role/secret key is a hard
  fail), HTTPS origin, base-path match, REST reachability with the key, and
  `app_schema_version()` drift. Pure logic in `src/lib/health.mjs`, covered by 6 new
  unit tests.
- **[`docs/SUPABASE-SETUP.md`](docs/SUPABASE-SETUP.md)** — the go-live checklist:
  project creation, the exact redirect URLs for `rajeshlande.github.io/myClinic/`,
  repo secrets, deploy, and a troubleshooting table.

## [1.2.0] — 2026-11-02 · schema 2

### Added
- **Offline-first sync.** Writes land in a local outbox and replay to Supabase; a
  three-way field merge, an explicit conflict policy for money and status fields, and
  reviewable conflicts in a sync centre. Idempotent replay via client ids.
- **Role matrix in the database.** Per-role RLS for every clinical table,
  `invoice_guard()`, `staff_guard()`, owner-granted membership through
  `invite_staff()` / `accept_invite()`.
- **Seven accent palettes**, each with a hand-tuned light and dark ramp.
- **Prescriptions in ten Indian languages** with a print-ready A4 slip and a
  "copy for WhatsApp" action. Drug names deliberately stay in English.
- **Version management**: app/schema versions, build id, changelog UI, schema-drift
  detection (`app_schema_version()`).
- Documentation set: `docs/SECURITY.md`, `docs/DEPENDENCIES.md`, `CONTRIBUTING.md`.
- Repo is publish-ready: CI workflow (Node 22 + 24), Pages deploy workflow, issue/PR templates, `SECURITY.md`, `CONTRIBUTING.md`, Node engine pinning via `.nvmrc`.

### Fixed
- **Critical (security):** any authenticated user could self-assign the `owner` role of
  any clinic via the staff table. See `docs/SECURITY.md`.
- **High:** roles were enforced only in the UI — front desk could author consultations
  and delete records through the API.
- **High:** the whole workspace (including patient data) was persisted to one
  `localStorage` key with no expiry and no purge on sign-out.
- **Medium:** `issue_token()` trusted patient and doctor ids from another clinic.
- **Medium:** `clinics_insert` accepted any authenticated insert.
- `?new=1` deep links did not open the form when the page was already mounted.
- The offline badge crashed when mounted outside the store provider.
- Outbox operation ids collided with row ids, causing an update to be replayed as a create.

### Changed
- Upgraded the toolchain: Vite 8, `@vitejs/plugin-react` 6, lucide-react 1, React 19.3,
  react-router 7.18, supabase-js 2.118. Main bundle 552 kB → 356 kB.
- Node 22.12+ is now required (Vite 8 and supabase-js 2.118 both need it).

## [1.1.0] — 2026-11-02 · schema 1

### Added
- Walk-in token queue with daily per-doctor numbering, a waiting-room display and
  token actions at the desk.
- GitHub Pages deployment with relative-base builds and a readiness check.
- Installable PWA: update bar, install prompt, offline shell.

## [1.0.0] — 2026-10-30 · schema 1

### Added
- Appointments, patient charts, consultations, billing, follow-ups, reports and team.
- Supabase auth with PKCE, clinic-scoped RLS, integer-paise money, demo workspace.

[1.2.0]: https://github.com/rajeshlande/myClinic/compare/v1.1.0...v1.2.0
[1.1.0]: https://github.com/rajeshlande/myClinic/compare/v1.0.0...v1.1.0
## [1.66.2] — 2026-12-14 · schema 45 (no migration)

**The offline & sync screen stops describing a version of the app that no longer exists.** Both of its sentences
were written when every clinical and billing write went through the outbox: *"Live clinical and billing actions are
temporarily disabled pending a safe server implementation"* and *"Live appointment, consultation and invoice changes
are temporarily disabled."* Since §36–§42 each of those writes is **confirmed by the server and refused offline
instead of queued**, so the screens were telling a clinic its app was broken while it was working exactly as designed.

- The sync centre now says what is true: *"Appointments, visits, bills, payments, attendance and licences are
  confirmed by the server — none of those is queued, so an offline attempt is refused rather than replayed later."*
- Settings → Sync says the same for the merge policy, and names the one queue that still needs a human: *"Work queued
  by a build older than 1.50.0 still needs manual reconciliation."* That queue is real — sealed work from an old
  build is still detected on boot — so the sentence stays, narrowed to the case it describes.
- A test in `tests/live-banners.test.mjs` — the file whose whole purpose is "what a live clinic is told, and whether
  it is still true" — pins both, so the copy cannot drift back.

Copy only: no schema change, no behaviour change. 1,254 tests, 35/35 contributing, build and pages green.

## [1.66.1] — 2026-12-14 · schema 45 (no migration)

**A visit can be billed from the consultations list again.** The button refused in a live clinic — *"Live billing is
temporarily disabled until safe server-confirmed billing is available"* — while the sentence that mattered had been
true since 1.50.0: `save_consultation()` raises the draft invoice in the visit's own transaction. The live branch was
already written under the refusal (`store.raiseVisitInvoice`), so it had never run.

- **The bill is the visit's own transaction, asked later.** The screen sends the visit id and `create_invoice: true`
  and nothing else; the database prices it from the appointment's kind and the **treating doctor's own fee**, numbers
  it from `clinic_counters` (`LATE/26-27/0001`), and links it to the appointment.
- **The chart cannot be damaged by billing it.** A payload that mentions only the visit leaves every clinical field
  as the doctor wrote it, and does not bump `rx_version` — asserted on a real PostgreSQL, because that is the failure
  that would have been silent.
- **Pressing it twice does not bill twice.** One invoice per appointment is the server's rule and now a check: the
  second press returns the first bill.
- **The refusal a front desk seat sees finally makes sense.** `save_consultation()` is the doctor's and the owner's
  function, so the desk was being told it could not "write clinical notes" at a bill. `describeVisitInvoiceError()`
  now says *"Only the treating doctor or a clinic owner can raise the bill from the visit. The front desk can raise it
  from Billing → New invoice"* — which is the door that actually exists for a desk seat (`save_invoice()`).
- The demo path keeps its own pricing checks, unchanged; the stale "Live billing remains disabled" tooltip on the
  queue and the paragraph in `docs/DURABILITY-REMEDIATION-STATUS.md` are corrected rather than left to mislead.
- Four new pgLite checks and three new unit tests.

1,253 tests, 35/35 contributing, schema-pglite, paste rehearsal, build and pages green.

## [1.66.0] — 2026-12-14 · schema 45 (no migration)

**A clinic that licenses itself can change its plan and record a renewal from the app again.** The three
owner actions — change plan, record renewal, start trial — have existed in the database since schema 18/33 and are
granted to `authenticated`. The app refused all three client-side, with *"temporarily disabled pending payment
verification and reconciliation"*, so the only way to renew was to ask the platform. Nothing had ever exercised the
permitted path, which is why the refusal survived this long.

- **The client half is three RPCs and no table write.** `src/lib/license-writes.mjs` calls `change_plan`,
  `renew_subscription` and `start_trial`; there is deliberately no `from('clinic_subscriptions')` in it. No browser
  can author a licence — schema 41 revoked the write and the guard trigger would refuse it anyway — so every change
  lands in `license_events` with an actor and a reference.
- **A renewal now makes the next save work immediately.** After any licence write the app re-reads the same plain
  row the write gate reads (`refreshServerGate()`), so a lapsed clinic that pays stops being read-only at once
  instead of after a reload — the reload was the bug the refusal was hiding.
- **A plan change touches no date, and the screen says so.** `change_plan` moves `.plan` and `.interval` and its
  toast reads *"the term is unchanged — record the payment with Record renewal"*, because a clinic told "renewed"
  discovers the lie at the end of the month.
- **Nothing is verified.** The reference is the clinic's own claim — UPI UTR, receipt number, bank reference, four
  characters or more, twelve months maximum — and the dialog and the toast both say *"nothing is charged here"*.
- **A bound clinic is still refused.** Once a platform subscription is bound, all three raise `license:managed` and
  the card shows "Check with the platform" instead, unchanged.
- **Refusals are said in words.** `licenseFailure()` turns the ones a person can act on into sentences — the
  seat-limit message names the count, the plan and the limit; the reference refusal says what a reference is — and
  keeps anything it does not recognise as the server's own words, because inventing a friendlier sentence for
  `JWT expired` sends an owner looking for a payment problem.
- **Proven, not assumed.** Nine pgLite checks now exercise the permitted path on a real PostgreSQL: an owner starts
  the trial, changes the plan, is audited; a read-only clinic renews with a reference and becomes writable; a
  front-desk seat is refused; a used trial cannot restart; a short reference and a thirteen-month renewal are
  refused; and an owner still cannot write the licence row directly. Thirteen unit tests pin what is sent.
- The old refusal is deleted from the store, the Subscription screen, Plan & data, and the four tests that pinned
  it now pin the contract instead.

1,251 tests, 35/35 contributing, schema-pglite with the new licensed-clinic checks, paste rehearsal, build and pages
green.

## [1.65.1] — 2026-12-14 · schema 45 (no migration)

**The migration is now tested the way it is applied.** `schema-pglite.mjs` proves the schema applies *from blank* —
which is not how a release reaches a project. A live database is already at some level and the owner pastes only the
new block into the SQL editor. §45's paste was rehearsed by hand once; a block that only worked on a blank database,
or that quietly needed a line added to an earlier block, would have been discovered by the owner.

- `scripts/qa/paste-rehearsal.mjs` splits `supabase/schema.sql` at its level markers, applies everything up to the
  second-to-last block (a project at level N-1), then applies **only** the last block, and asks whether the prefix
  landed where it should, the block lands on the level this client expects, the ledger records that level under a
  release no newer than this build, the block ends in `commit;` (a paste that does not commit has done nothing), and
  a second paste is a no-op.
- It caught itself being useless: with §45's ledger row removed it fails with *"the ledger records level 45… no row"*,
  which is the check doing its job rather than a regex passing.
- Generic by construction — it reads the newest level out of `schema.sql`, so it needs no editing per release.
- Wired into CI beside the blank-database gate, and into `npm run verify` as `qa:paste`. It skips cleanly where PGlite
  is not installed, like its sibling.
- No schema change, nothing new on screen: the database stays at 45 and nothing needs pasting.

## [1.65.0] — 2026-12-14 · schema 45

**The queue number, handed to the patient instead of waited for.** Online booking has always ended at a reference
and a time: a patient with a 10:00 appointment still had to arrive and ask the desk for a place in the queue. Schema
45 adds the one narrow door that closes that gap — `public_booking_token(ref, last4, client)`, granted to `anon`,
gated exactly as lookup is.

- **The number, and nothing around it.** Not how many people are ahead, not the wait, not who else is booked. Those
  are other patients' business. The answer is `T-04`, or the reason there is none.
- **The same series as the desk.** `max(token_no) + 1` for that doctor and day, taken under the same
  `pg_advisory_xact_lock(hashtext(doctor||day))` the desk path takes, so an online patient and a walk-in cannot be
  issued the same number. `next_token_no()` itself is not called: it authorises its caller as clinic staff, and this
  caller is a patient by design. The lock is what makes the number safe, not the function.
- **Today only.** The queue is today-shaped; a number handed out on Monday for Thursday would be a number the clinic
  has to keep in order across days it never planned for. Any other day answers `not_today` and issues nothing.
- **Idempotent.** Pressing twice returns the number the first press took, with `already: true`. A number is not
  something to hand out twice.
- **Refused where it should be**: `cancelled` for a cancelled booking, `read_only` when `clinic_can_write()` is false.
  A wrong reference and a wrong last-four get the identical `{"found": false}` — the same silence lookup gives, so
  the token door is not a second way to test whether a reference exists.
- Rate limits in the same shape as lookup: 10 an hour per reference, 20 per caller, 5 per pair.
- **Where it shows up**: the confirmation card right after booking, and the manage page when the patient opens the
  booking that morning. The button simply is not drawn on any other day.
- **Not in `public_book()`**, deliberately: the booking RPC would then have to hand out a number for a day that has
  not started, and the number's whole value is that it is today's.
- Nine pgLite checks cover the door: the wrong pair, the first claim, the second, the sixth press from one device
  (refused as a busy counter), another day, a cancelled booking, a read-only clinic, and that the function exists
  exactly once. Ten client tests, two of which grep the two screens for the wiring a silent break would be.
- **Rehearsed as a paste**, not just as a file: applied to a database holding only levels 0–44, §45 lands on 45,
  writes the ledger row `45 public-token 1.65.0`, grants `anon`, issues a number to a real booking, and skips itself
  on a second paste.

## [1.64.2] — 2026-12-14 · schema 44 (no migration)

**A refusal that was not the owner's fault, named as what it is.** This project signs user tokens **ES256**
(asymmetric). `Verify JWT (legacy secret)` on the function only validates HS256, so the gateway refused every
signed-in user — the owner included, from the app, permanently — with `UNAUTHORIZED_ASYMMETRIC_JWT`. Since 1.63.2 that
code fell into the generic branch and told them to *"sign in again"*, which cannot change a verification setting and
would have cost an afternoon.

- **`UNAUTHORIZED_ASYMMETRIC_JWT` now says what to switch off**: Edge Functions → `send-invite` → Settings →
  **Verify JWT off** (the function authenticates the caller itself), with copy-the-link named as the way through in
  the meantime. Real session failures keep the shorter *"Sign in again"* sentence.
- Both codes came off the live project on 2026-12-14: the same endpoint answered the **HS256 anon key** with the
  function's own `not_signed_in` and an **ES256 session** with `UNAUTHORIZED_ASYMMETRIC_JWT` — the contrast is what
  identified the cause.
- 1,227 tests.

## [1.64.1] — 2026-12-14 · schema 44 (no migration)

**The link with nowhere to go.** `#/join` is where an emailed invitation lands, and it only has a session when the
mail came from the mail server (Supabase Auth appends `?code=`, and the client exchanges it). A link handed out
before 1.63.0 — or one copy-pasted into WhatsApp — points at exactly that route with no session, and the screen said
*"This invitation link has already been used"* with one button: **Sign in**. For somebody who has never had an
account, that is a password they never chose and no way forward. They had to guess that `/signup?invite=` existed.

- **The screen now tells the two people apart.** With a token and a configured project it offers **Create my account
  and join** (to `#/signup?invite=<token>`, which already claims the seat on the way in), and keeps *I already have a
  password — sign in* for the genuine second visit.
- The invitation is untouched by looking: nothing is claimed, revoked or expired on this screen; `accept_invite()`
  still decides, and the token is carried across rather than re-derived.
- 1,227 tests.

## [1.64.0] — 2026-12-11 · schema 44

**An attempt is not a send.** Schema 43 counted *attempts* in `send_count`, the same column the five-send ceiling
reads. So a mail server that was not configured yet — exactly the state this project was in all day — burned an
invitation on five refusals that never reached anybody, and the sixth press said *"this invitation has been sent 5
times already"*. That sentence was false twice over: nothing was sent, and the invitation was now permanently
unsendable behind a message that lied about why.

- **`send_count` counts deliveries; `attempt_count` counts attempts.** The ceiling reads the first, the one-a-minute
  pause reads `last_attempt_at`. A refused attempt is still recorded, still shows on the row, and leaves the
  invitation sendable — because a clinic fixing its SMTP must not have to withdraw and re-create every invitation
  it tried in the meantime.
- **The pause applies to attempts.** Hammering a mail server that keeps refusing is precisely the loop the limit
  exists to stop, and 43's pause compared `sent_at`, which a failure never set — so failures were not paced at all.
- **The words changed with the meaning**: *"was attempted less than a minute ago"*, *"has been delivered five
  times"*. `inviteDeliveryNote` shows `Not delivered · 4 attempts`, never a count that mixes the two.
- **Schema 43 rows are backfilled conservatively** — 1 where a delivery was recorded, 0 where none ever was, which
  releases every invitation a broken mailer had locked. Neither value can overstate a delivery.
- **The function stays compatible with a database one level behind**: it reads `select *` and falls back to
  `send_count` where `attempt_count` is absent, so deploying 1.64.0 before pasting §44 does not 500.
- §44 in `supabase/schema.sql` (paste it), six new pgLite checks, 1,226 tests.

## [1.63.2] — 2026-12-11 · schema 43 (no migration)

**The platform's refusal, in the owner's language.** `send-invite` is deployed, so the gateway is now the first
thing a call can meet: with *Verify JWT* left on, a session that expired between loading the page and pressing
Send is answered `UNAUTHORIZED_NO_AUTH_HEADER` / `InvalidJWT` — before the function runs. The app appended that to
*"the invitation was not sent"*, which names nothing actionable.

- `describeInviteSendError` maps `UNAUTHORIZED…` codes and *missing authorization header / invalid jwt / token has
  expired* to **"Sign in again, then send the invitation."** — the same sentence the function gives for
  `not_signed_in`, because it is the same situation.
- The codes are taken from the live project: a call with no `Authorization` header answered
  `{"code":"UNAUTHORIZED_NO_AUTH_HEADER","message":"Missing authorization header"}` on 2026-12-11.
- 1,226 tests, three new refusal cases inside the existing one.

## [1.63.1] — 2026-12-11 · schema 43 (no migration)

**The same function, deployed from the dashboard.** No CLI, no Deno install, no workspace — the owner pastes it into
the Edge Functions editor and presses Deploy.

- `send-invite` is confirmed paste-ready: **one file**, one remote import (`esm.sh`, pinned), `Deno.serve` at the
  top level, no relative imports and nothing from `_shared`. Its header now says so, and names both routes.
- **`Verify JWT` off** is documented as the setting: the function authenticates the caller itself with the caller's
  own token and refuses with its own sentence, so the app never reads the gateway's *"Missing authorization
  header"* instead. Secrets are project-wide, so `MYCLINIC_SITE_URL` is already there.
- A test keeps every function to a single file with a complete handler — the failure mode it prevents (a helper
  split that pastes as an unresolvable import) would show up only on the deployed copy.
- `FUNCTION_VERSION` 1.63.1, so a refusal is still attributable to a build.
- 1,226 tests.

## [1.63.0] — 2026-12-11 · schema 43 (no migration)

**An invitation you send yourself.** The owner's instruction was plain: no Edge Function, so no Deno deploy — and
an invitation must still reach a doctor. It can: the database creates it, and the link is the delivery.

- **Creating an invitation puts the link in your hand.** The modal no longer closes and emails on the way out; it
  opens the message in full with **Copy link** and **WhatsApp** (a `wa.me` share — you pick the chat and press send
  there), the server's own expiry date, and the reminder that the person sets their own password.
- **Emailing became optional instead of automatic.** Until this release `sendInvite()` called the mail function
  every time, so a project that had not deployed it answered with a refusal and left the owner holding a row
  instead of a link. *Send by email* is now one item in the row's ⋯ menu, labelled for what it needs.
- **The dead end is named.** A new account created from an invitation with no mail server used to be told "we sent
  a confirmation link" that could never arrive. It now says the clinic has not set up email, and names the one
  setting — **Authentication → Providers → Email → Confirm email off** — after which signing up signs you in and
  `accept_invite()` grants the seat.
- Row column: `Not emailed — link only`, which is a fact about invitations sent by hand, not a failure.
- `docs/SUPABASE-SETUP.md`: "Invitations without a mail server" is the default path; SMTP and the function are
  documented as optional, with the cost stated (no *Forgot password* mail until SMTP exists).
- 1,222 tests.

## [1.62.3] — 2026-12-11 · schema 43 (no migration)

**A missing tool is not a type error.** `npm run deploy:function` type-checks first, which is right — but on
Windows `npx --yes deno@2 check` can fail before Deno runs at all ("The system cannot find the path specified"),
and the script reported that as the function failing its check. Deno was never installed; the code was fine; the
deploy was abandoned for the wrong reason.

- **The check probes first**: `deno` on PATH, then `npx deno@2`, and if neither answers it says the check is being
  *skipped, not passed* — naming the PowerShell install line and the CI step that does check it. Output that means
  "no such command" is treated as a missing tool; a real `TSxxxx [ERROR]` still stops the deploy.
- **The command it prints is literal**: the `MYCLINIC_SITE_URL` line now carries this project's own site
  URL (read from `package.json` `homepage`) and the actual project ref, and `secrets set` uses `--remote=<ref>`,
  the flag CLI 3.x accepts, instead of the one it deprecates.
- 1,216 tests.

## [1.62.2] — 2026-12-10 · schema 43 (no migration)

**A second function, and a gate that only knew about the first.** `send-invite` shipped in 1.62.0 and CI would not
have type-checked it: the workflow named `sync-clinic-license/index.ts` by hand, and the import/version tests read
that one file. A function deployed from source with no type-check is how a `BufferSource` bug reached a deploy once
already.

- **CI discovers the functions**: `supabase/functions/*/index.ts`, each `deno check`ed with the same per-file
  retry for esm.sh outages, and the Deno cache key now hashes all of them.
- **The tests discover them too**: every remote import in every function must be a full, exactly-pinned module URL,
  and every function that declares `FUNCTION_VERSION` must not run ahead of the app and must have a CHANGELOG entry.
  `license-sync` predates the header and is skipped by name-free design, not by an allowlist.
- 1,212 tests.

## [1.62.1] — 2026-12-10 · schema 43 (no migration)

**The refusal an undeployed function actually produces.** 1.62.0 shipped the invitation email, and the app's
sentence for "the function is not there" was written against a guess: the Supabase gateway answers a POST to an
undeployed function with `404` and `{ "code": "NOT_FOUND", "message": "Requested function was not found" }`, which
the first version turned into *"Requested function was not found — the invitation was not sent"*. True, and useless.

- `describeInviteSendError` now recognises the gateway's `NOT_FOUND` and says the thing that fixes it: the
  function is not deployed, here is the command, and copy-the-link still works.
- The test pins the real body, taken from the live project on 2026-12-11, so the next gateway wording change fails
  a test rather than a front desk.

Nothing else changed: same schema, same bundle behaviour, 1,209 tests.

## [1.62.0] — 2026-12-10 · schema 43

**An invitation that arrives.** Schema 40 made an invitation a row the database owns, and left the sending to the
owner: copy the link, paste it into WhatsApp or mail, hope. The Team screen could not tell an invitation that was
emailed from one that was merely copied, because nothing recorded a delivery — so a seat the clinic believed was
filled and a doctor who never heard from it looked identical.

- **`send-invite` is an Edge Function**, because mail needs a credential and a credential cannot live in a
  browser. It verifies the caller's own JWT, refuses anyone who is not the owner of that clinic, and posts a
  Supabase Auth invitation through the project's SMTP. The browser sees a row or a sentence — never a key, the
  token, or the mail server's raw answer.
- **`record_invite_delivery()` (schema 43)** writes `sent_at`, `send_count` and `last_send_error`, `service_role`
  only. So "sent" is a fact about a delivery rather than a claim about a button press. It refuses an accepted or
  expired invitation, caps an invitation at five attempts, and holds a minute between them — a broken mail
  configuration ends in a sentence the owner reads, not a loop against the clinic's sender.
- **The Team screen sends on create**, shows `Sent 4:10 pm` / `Last attempt failed` / `Not sent yet` on every
  pending invitation, and offers *Send by email again*. A refusal is said at the control that was pressed, and it
  says the fallback in the same breath.
- **`/join` is where the emailed link lands.** Supabase's invite creates the account and confirms the address, so
  the person arrives able to be a member and unable to sign in again — this page gives the account a password and
  claims the seat with it. A used link says to sign in, not to create a clinic of their own.
- **The first real refusal is named.** Supabase's built-in sender delivers only to members of your Supabase
  organisation, at 2 messages an hour, so an invitation to a doctor's own address fails with *email address not
  authorized*. That refusal is mapped to the sentence that names the fix: Authentication → Emails → SMTP Settings.
  A Gmail app password is enough; no domain and no new vendor are required.
- **`npm run deploy:function -- <ref> send-invite`** deploys it, with the same CLI footgun handling that script
  already had.

What the owner must do once: paste `supabase/schema.sql` (this carries 42 and 43), deploy the function, set
`MYCLINIC_SITE_URL`, and configure custom SMTP. Until the SMTP is configured the button refuses in words that say
exactly that, and copy-the-link still works.

The suite is 1,209 tests; `schema-pglite` gains seven assertions for §43 — a seat cannot write the record, a
delivery stamps it, a refusal records the reason without pretending, and the three limits hold.

## [1.61.0] — 2026-12-10 · schema 42

**The queue is server-confirmed.** Called in, arrived, completed and no-show were the last buttons in the app that
wrote through the browser's own queue. Since 1.49.0 a live clinic could issue a token and could not mark the patient
standing in front of it: the press went to a guarded table, was refused, and the desk was told "the server does not
confirm that write yet". That sentence is gone, because the write exists.

- **`set_appointment_status()` (schema 42) is the door.** The desk sends the state it means and the state it was
  looking at; the database locks the row `for update`, checks that the token is today's and in this clinic, checks
  the clinic's licence, and decides whether the move is one that can be made from where the row actually is.
- **A state machine, not a patch.** `booked → checked-in → in-consult → completed`, with `no-show`/`cancelled` where
  they are legal and `no-show → checked-in` for the reinstatement a front desk needs most. `completed` and
  `cancelled` are final — they are what the day's numbers are made of. The client's menu is a rendering of this
  table (`QUEUE_TRANSITIONS`), never the authority over it, and a test reads both copies so they cannot drift.
- **Two desks, one truth.** `p_expected` makes a stale board a refusal instead of an overwrite, and the advisory
  lock is the same per-doctor/per-day key `book_appointment()` takes, so a booking and a call-in serialize.
- **The room limit is the database's.** `queue_room_limit()` returns 2 — the number `ROOM_LIMIT` in `queue.mjs`
  already encoded — and the count is taken under that lock, so two desks cannot call three patients in because each
  saw one free seat.
- **A double-tap is a success.** Asking for the state the row is already in changes nothing and says so; a front desk
  pressing a button twice on a slow phone is not an error message.
- **Lateness is recorded, not recomputed.** `p_late` and a reinstatement write the same `[Arrived late HH:MM]`
  marker `token-policy.mjs` renders; a server clock in another time zone never relabels a patient.
- **Four screens moved onto it**: the queue board, the token slip's arrive/arrive-late actions, the dashboard's
  check-in, and the demo workspace (which keeps the shape of the state machine and says so). Each refusal is stated
  under the control that was pressed; there is no banner.
- **The guarded path stays guarded, its words do not lie.** `appointments` remains in `GUARDED_FINAL_TABLES` as a
  belt on a call site that is no longer there, and the message it produces no longer claims a feature is missing.

Nothing changed in `clinic_can_write()`, `license_state()`, `plan_seat_limit()`, `apply_keyless_grant()` or the
licence guard. Schema 42 is one additive migration: one function, one constant, four grants, a `schema_migrations`
row. The suite is 1,199 tests; `schema-pglite` gains 18 assertions that hold the database to the state machine,
including the room limit and the read-only licence.

## [1.60.1] — 2026-12-10 · schema 41 (no migration)

**The deploy gate failed a correct build.** 1.60.0 added a bundle check that greps `dist/assets` for
`service_role` and `sb_secret`. Both strings are in a *good* bundle, for three legitimate reasons: `src/lib/supabase.js`
refuses such a key at load time, the sign-in help names it when telling an owner never to paste one, and the Supabase
SDK checks its prefix. So the Pages job went red on a build where nothing was wrong, and the live site stayed on
1.59.3.

- **The key check now tests the value being inlined**, which is the thing that can actually be fatal — a `VITE_` value
  is published to every visitor. `scripts/qa/build-key-check.mjs` refuses `sb_secret_`/`sbp_` prefixes and decodes a
  legacy JWT to read its `role`, which is the only way to catch a service key in the old format.
- **The bundle checks look for strings whose presence is unambiguous**: a literal secret-shaped key
  (`sb_secret_[A-Za-z0-9_-]{8,}`), and the identifiers of the deleted client module
  (`CENTRAL_SEAL_PEPPER|sealLease|openLease|probeCentralReadiness`). The bare word `pepper` is out of the check — the
  changelog quotes it when describing what was removed, and a gate that fires on prose is a gate people learn to
  ignore.
- **The rule has tests**, in `tests/build-guards.test.mjs`: publishable keys pass, secret prefixes and
  `role: service_role` JWTs fail, an unreadable JWT fails closed, and neither of 1.60.0's two bad patterns may
  return. The whole step was also run end to end locally against a real build, in both directions.

Nothing about the app changed: 1.60.0's licence work is unaffected, and 1.60.1 exists only so the deploy can go
green.

## [1.60.0] — 2026-12-10 · schema 41 (no migration)

**The browser stops having an opinion about the licence.** The database half shipped in 1.59.0: no write to
`clinic_subscriptions`, a `BEFORE UPDATE` guard that only moves downward, and four doors. This is the other half —
1,129 lines deleted, and a card that reads the clinic's own row.

- **`src/lib/central-sync.mjs` is gone**, with `CENTRAL_SEAL_PEPPER`, `sealLease`/`openLease`,
  `probeCentralReadiness`, `centralSubscriptionRow` and the sealed localStorage cache. It fetched a verdict, verified
  it with a pepper, and outranked the row the database enforces — a second authority inside a file anybody can
  download and read. Hiding it better was never the fix; deleting it is.
- **A check is one RPC.** *Check with the platform* calls `request_license_refresh()`, which queues a row the
  scheduled `license-sync` function picks up. The answer arrives the way every other licence fact does: written into
  `clinic_subscriptions` by the server, read back by `license_state()`. Nothing secret is sent, so there is nothing
  for a browser to verify.
- **The card reads the row**: plan, tier (translated by the plan vocabulary, never printed raw), the platform
  subscription id, and *last confirmed* from `authority.synced_at`. When the platform cannot be reached the card says
  so and keeps showing the clinic's own record — the decided wording, now backed by the schema instead of a lease.
- **`resolveLicense({ subscription, now })`** no longer has a `central` branch, and `assertPlanIsLocal`,
  `CENTRAL_UNAVAILABLE_SUBSCRIPTION` and the "managed centrally" refusal are deleted with it. Silence is the row, not
  a read-only plan the browser invented.
- **CSP admits one origin.** The policy used to name the platform's project because the bundle called it; a future
  direct call now fails in the browser instead of working quietly.
- **`license.mjs` publishes what the database already returns**: the `authority` block (normalised from both the RPC's
  nested object and the table's `authority_*` columns) and `sync_requested_at`.
- **CI fails the deploy if `pepper` ever reaches `dist/assets`**, alongside the existing privileged-key check, and the
  two `VITE_CENTRAL_*` repo variables are no longer read by any build.

Kept on purpose: `src/lib/central-codes.mjs` — the refusal vocabulary and one sentence each, which the cross-repo
contract test checks and a support call can quote. It is documentation with a type; no screen makes a decision from
it. The changelog in `version.js` also still names the retired path, because history that deletes itself is not
history.

`tests/no-client-authority.test.mjs` pins the rule: no client file fetches, verifies or seals a platform answer, no
module holds a pepper or computes an HMAC, the licence comes from the row, and the pipeline refuses a bundle that
contains either.

## [1.59.3] — 2026-12-10 · schema 41 (no migration)

**Switching tabs is not a reason to lose the clinic.** Reported as "the app reloads every time I switch tab", and
the description gave it away: the last screen came back behind a white splash reading *"Opening your clinic…"*.
Nothing calls `location.reload()` on focus — the app was throwing the workspace away and fetching it again.

- **A refreshed token was treated as a new person.** Supabase re-issues the access token when a tab comes forward
  and hands back a new object; the auth listener put it straight into state, everything keyed on `session` re-ran,
  and the loader cleared `ready` — the flag `DataGate` renders the splash for. `nextSession()` keeps the object we
  already hold when the principal is unchanged, so React bails out and nothing downstream runs. Safe because no
  screen reads `access_token` out of React state; the client carries the token itself.
- **A reload for a clinic already on screen no longer blanks it.** Even if something else re-runs the loader, it
  now refreshes in place: only a first load *for a principal* may show the splash (`bootPlan()` decides).
- **A cold start shows this device's snapshot first.** The encrypted, scoped, TTL'd snapshot was already trusted
  enough to rescue an offline boot, but only inside the `catch` branch — so a slow line or a discarded tab still
  watched a white screen. `useWarmStart()` puts it up in milliseconds and the live load replaces it quietly.
- **Refresh refreshes.** The button (and the queue's new one) updates the screen you are reading instead of
  unmounting it.

`tests/tab-switch.test.mjs` covers the identity rule, both ends of the splash guard, the warm start and its
"held, not depended on" callbacks, and that no visibility handler anywhere reloads the document.

## [1.59.2] — 2026-12-10 · schema 41 (no migration)

**No banner on the queue, and a refusal that names the button you pressed.** 1.59.1 corrected the queue banner's
wording; the correction was not the fix. A standing strip above the day's work is the thing that had to go.

- **The banner is gone.** What it carried that was useful — *refresh* — is now a **Refresh** control in the queue's
  own header, which is where a person looks for it, and it is not amber. The page had no other refresh affordance,
  which is why the strip had grown one.
- **The refusal speaks at the point of the action.** Pressing *called in*, *arrived*, *completed* or *no-show* in a
  live clinic still cannot be saved, and now says so in the toast, naming the action rather than the state of the
  project.
- **And it stops listing features that were fixed.** The old message read *"This live clinical, billing,
  patient-record, staff or clinic-settings action is temporarily disabled"* — five of those six gained a
  server-confirmed path between 1.56.0 and 1.58.0, so the one sentence a person saw when a write failed described a
  build from four releases ago. Per-table now: the queue names the four attendance actions and says what still
  works; everything else says what did not happen and that nothing was queued.

`tests/live-banners.test.mjs` holds all of it: no banner on the queue, no `--warn-bg` strip on the page, the refresh
in the header, and the refusal wording pinned to the actions it refuses.

## [1.59.1] — 2026-12-10 · schema 41 (no migration)

**The warnings now say what is true.** A patch release with no schema change, because all three findings were
sentences, and one of them was telling the desk that a thing they use every day was switched off.

- **Settings: the standing notice is gone.** Since 1.56.0 every tab carried a notice, drawn in the warning colour,
  explaining that the server saves settings, branches, staff and invitations. Every word was true — and a warning
  about normal operation is a lie of tone. It is the same mistake the yellow strip made in the other direction,
  and it retires for the same reason. `SettingsShell` no longer takes a `notice` prop at all.
- **The queue banner was wrong.** It said *"Live token and status changes remain disabled"*. Tokens have been
  issued by `issue_token_confirmed()` since 1.48.0 (schema 30) — the desk has been using that path for eleven
  releases under a banner denying it. What is actually refused is the attendance half: called in, arrived,
  completed, no-show go through the queue-backed path, and `appointments` is a guarded table. The banner now says
  that, and keeps the one true part of the old sentence: there is no live push, so another device sees a token
  when it refreshes.
- **Follow-ups: the admonition moved to the controls.** Reminder actions really are refused in a live clinic, so
  the refusal guard, the disabled menu items and the row-level reason all stay. The permanent amber strip above
  the list is gone — it repeated on every visit what each refused control already says where it is pressed.
- **"The reminder log needs schema 7"** now reads *"The reminder log is missing from this database"*. The check
  was always "are these tables readable"; the number in it was from a release two years and thirty-four schema
  levels ago, and would have sent anyone who saw it to look for the wrong thing.

`tests/live-banners.test.mjs` pins all three: the queue may not claim token issuance is disabled while
`TokenForm` calls `store.issueToken()`, no live screen may carry a standing warning about healthy operation, and
no schema warning may pin an ancient level.

## [1.59.0] — 2026-12-10 · schema 41

**One licence authority, and it is not the browser.** §18 already had the right door — `apply_authority_license()`
is `service_role` only, and a bound clinic cannot renew, change plan or restore a trial locally. What it never had
was a floor under that door: `authenticated` could still write `clinic_subscriptions` directly (the owner write
policy was live and nothing had revoked the grant), a verdict could raise a licence as freely as lower it, and a
captured one could be replayed after a renewal. On top of that the newer keyless path put a pepper, a seal and a
second opinion in the browser bundle.

- **No browser write at all.** `insert`, `update` and `delete` on `clinic_subscriptions` are revoked from `anon`
  and `authenticated`, and the `clinic_subscriptions_owner_write` policy is dropped. The staff **read** policy
  stays, because the banner renders from it. The owner-facing RPCs were always the polite path; they are now the
  only one.
- **A `BEFORE UPDATE` trigger with three named writers.** The writer is a transaction-local marker set by the
  function doing the writing — never by a browser, which cannot run SQL and has no grant:
  - `authority` — the sync function's verdict. **Downward only**, plus its own bookkeeping columns. It cannot
    rebind a bound clinic, and a capability older than the one already applied is refused, so a captured answer
    replayed after a renewal cannot put a paying clinic into read-only.
  - `clinic` — a signed-in person acting through `change_plan`, `renew_subscription` or `start_trial`. Refused
    with `license:managed` once an authority is bound, which is §18's rule stated a second time where it cannot
    be edited away.
  - `admin` — the SQL editor, a migration, a service-role script. Allowed, and recorded in `license_events` with
    the before and after, because an unaudited licence change is how the last two disputes started.
- **Up needs a receipt.** `apply_keyless_grant()` is the only upward door: `service_role` only, one single-use
  receipt in `authority_grants` (unique nonce, 30-minute window), spent in the same transaction that raises the
  licence. It refuses a self-hosted clinic, and a second use of the same receipt is refused in words. A browser
  cannot mint a receipt, so a browser cannot award itself a plan.
- **"Check now" is a row, not a fetch.** `request_license_refresh()` queues the check (owner only, one a minute),
  `license_sync_due()` tells the Edge Function who to ask Central about, and `mark_license_refresh_served()`
  closes it. The browser never sees Central's payload, its secret or its signature — that is what removes the
  pepper from the bundle.
- **`license_state()` keeps every key it published** — including the `authority` block — and adds
  `sync_requested_at`. `clinic_can_write()` and `plan_seat_limit()` are untouched, so no screen needs rewriting.

**Fail-open is preserved.** An outage leaves the row exactly as it was; a clinic keeps writing on the last
confirmed licence and the screen says when that was. The row decides, not the network.

## [1.58.0] — 2026-12-10 · schema 40

**The last refusal is gone: an invitation is sent by the server.** Row 7 of the rollout finished the roster and
branches; what stayed refused was the invitation — and two screens said a seat added with an email "is claimed
when they sign in". That was not true. `accept_invite()` needs a row in `public.invites`, nothing in the app
wrote one, and a doctor added that way signed in to an empty workspace and was quietly offered a clinic of
their own: two clinics, one of them empty. `invite_staff()` answers instead:

- **the owner invites**, with a role — `doctor` or `frontdesk`. `owner` is refused: a clinic has one, and
  `create_clinic()` built it;
- **a pending invitation holds a seat.** The plan's limit counts the people who are coming as well as the people
  who have arrived, so an owner cannot invite three doctors onto a plan that includes one and find out at the
  door, with the person standing in it: *"the solo plan includes 1 frontdesk seat(s), and 1 are already taken by
  staff or invitations - withdraw an invitation, or move to a bigger plan"*;
- **one pending invitation per address**, and an address that already holds a seat is refused — that person is
  edited on the roster, not invited twice;
- **the token, the 14-day expiry and the invited-by are the database's.** A payload that names them is refused,
  not quietly stripped, so no build can invent a link;
- **the branch is chosen or defaulted** by `ensure_default_branch()`, and a branch that is not an active one of
  this clinic is refused;
- **withdrawing marks the invitation** (`revoked_at`) instead of deleting the row: the token stops working and
  the fact that it was sent and withdrawn stays. An accepted invitation cannot be withdrawn — *"deactivate the
  seat instead"*;
- **`accept_invite()` ignores a withdrawn invitation** and keeps every rule it had: a confirmed address, the seat
  limit under it (`seat_guard`), the branch assignment, `default_clinic_id`;
- **`insert/update/delete` on `public.invites` is revoked** from every seat, and the legacy
  `invite_staff(uuid,text,text,text)` and `invite_staff(uuid,text,text,text,uuid)` overloads are **dropped** —
  an overload that skips the seat limit is a door, and PostgREST would still have offered it.

**The screens now say what is true.** Settings and Team described the invitation as unfinished and claimed the
seat would be picked up at sign-in; both now describe what actually happens — the invitation holds a seat, can be
withdrawn until it is accepted, and is claimed when the person opens the link and signs in. Signup no longer
turns away an invitation link, and Onboarding's invitation warning now says what to do rather than that joining
is paused.

**One freeze found and lifted.** The Team screen only showed its add/edit controls in the demo workspace — a
leftover from when live writes were paused — so a live clinic could read its roster and change nothing, under a
banner promising that the server saved it. The buttons are back; `save_staff()` was always the authority.

## [1.57.0] — 2026-12-10 · schema 39

**The roster is saved by the server.** Row 7 of the rollout, staff half — and with it, branches. The seat rules
were already in Postgres (`staff_guard`, `seat_guard`, one owner per clinic), but the write was still a browser
POST to `public.staff`, so the rules answered whatever build happened to send. `save_staff()` answers:

- **the owner writes**; a member may still change **their own** name, phone, colour, specialty, qualification and
  registration number — and nothing else, which is the six fields the server allows;
- **`role` is never `owner`**: a clinic has one, `create_clinic()` built it, and transferring it is a separate
  act. A payload that asks for a second owner is refused, not quietly demoted;
- **the owner's own seat is not edited from the roster** — it is the account screen, a different row;
- **a doctor's hours must sit inside the clinic's** — `sessions_cover()`, applied where the hours are written
  instead of where they are used, with the legacy `day_start`/`day_end` pair *derived* from them;
- **the seat limit is refused in words** — *"the solo plan includes 1 frontdesk seat(s) and they are all in use
  — deactivate someone, or move to a bigger plan"* — and `seat_guard()` remains as the second lock under it;
- **branches come from `set_staff_branches()`** in the same transaction: one branch for anyone who is not an
  owner, an old assignment retired rather than deleted;
- **`expected_updated_at` is honoured**, so a roster changed on another device is a refusal, not an overwrite;
- **replay is a lookup**; `insert/update/delete on public.staff` is revoked from `authenticated` and the four
  staff policies are dropped. `create_clinic()` and `accept_invite()` are `security definer` and keep working.

**Branches are live too.** `create_branch()` and `set_staff_branches()` already existed and already owned their
rules — the plan's branch cap, the code, the owner's automatic assignment. Only the client refused them; it no
longer does, and the cap message now comes from the function that enforces it.

`Team.jsx` loses its payload builder to `src/lib/staff-write.mjs` (`buildStaffPayload`, `staffPayload`,
`canManageStaff`, the refusal wording), so the demo and live paths cannot disagree about a fee or an hour.
PGlite proves 21 things: a new seat and its branch, hours outside the clinic refused, a second owner refused,
the front desk refused, a member's own phone allowed and their own promotion refused, the owner's seat refused,
deactivation, three branches with two refused for a doctor and one landing, the solo-plan seat limit, replay,
the audit row, and the direct insert and update denied.

**Still refused:** invitations — the last of the seven rows, and the only pause left on the Settings screen.
**Paste `supabase/schema.sql`.**

## [1.56.0] — 2026-12-10 · schema 38

**Clinic settings are saved by the server.** Row 7 of the rollout, settings half. The clinic row was the last
table the app updated directly — the screen posted every column it held and PostgREST checked the table's
`not null`s. That cannot answer the questions a clinic actually asks, so `save_clinic_settings()` does:

- **owner only** — `has_role(clinic, array['owner'])`, not a policy a second device can race;
- **the version you read travels with the change** (`expected_updated_at`), so two owners editing at once
  means the second is told to *reload and review*, not that the first was silently overwritten;
- **every value is checked before it is cast** — fees as whole paise, the 3–45 day follow-up window, one or
  two non-overlapping sessions with the legacy open/close pair *derived* from them, weekday numbers, real
  closed dates, the 15-character GSTIN shape, 0–28% tax, a UPI VPA, a logo data URL under the size the bill
  can hold — so a typo comes back as a sentence and not a `22P02`;
- **the invoice prefix is frozen once a bill has been issued under it**; changing it would split one series
  into two shapes that sort apart in an export;
- **the booking address keeps its proven function** — `set_clinic_slug()` runs inside the same transaction,
  so an address another clinic answers on is stepped around, not taken, and a save cannot half-apply;
- **replay is a lookup**: one `write_requests` row per request id, so a retry cannot save twice.

`insert, update, delete on public.clinics` are revoked from `anon` and `authenticated`, and the old
`clinics_owner_write` policy is dropped — `create_clinic()` and `set_clinic_slug()` are `security definer`
and keep working, a browser holding the anon key no longer can. A read-only (lapsed) licence can still save
settings, which is the behaviour the screen already chose: a lapsed clinic has to be able to fix its address.

`Settings.jsx` drops 32 lines into `src/lib/settings-write.mjs` (`buildClinicPatch`, `clinicSettingsPayload`,
`canEditSettings`, the refusal wording) and now calls `store.saveClinicSettings(...)` live; demo keeps
`updateNow()` because its hours-vs-appointments check lives in the provider. Proven in PGlite: 22 new checks
(196 ✓ total) — fixed *and* frozen prefix, stale version, a payload with one bad value writing none of it,
the stepped-around slug, replay, the audit row naming the columns that moved, and the front desk and doctor
refused.

**Still refused:** staff and branches — row 7's other half, and the last of the seven. **Paste `supabase/schema.sql`.**

## [1.55.1] — 2026-12-10 · schema 37

**The safety strip retires.** It has carried one job since 1.46: name the writes that are still refused, so
nobody mistakes a working screen for a working bill. Schema 37 put the last of those behind the server, so the
strip has nothing left to name — and a strip that keeps saying *do not use this build for billing* while every
billing write is server-confirmed teaches people to ignore it. The owner's call, and the right one: remove it.

What it was pointing at is untouched:

- `GUARDED_FINAL_TABLES` in `src/lib/offline.js` still refuses a queued write to `invoices`, `staff`, `clinics`
  and the rest — the assertion moved from the banner's wording to that line;
- `revoke insert, update, delete on public.invoices from anon, authenticated` still holds, so the database is
  the second lock whether or not a sentence mentions it;
- staff and branch writes still refuse, and still say so on **Settings**, where somebody hits them.

`tests/patient-write` and `tests/pwa-cache` now assert the absence of the strip *and* the presence of both
locks, so retiring the sentence can never quietly retire the guard. **No schema change** — nothing to paste.

## [1.55.0] — 2026-12-10 · schema 37

**The owner can correct a bill that has been issued.** Schema 36 let a bill be written and issued but refused
every change afterwards; the answer to "what may an edit do once money is on the bill" was *allow it, and let
the ledger re-derive what is paid*. So an edit is not a rewrite of the money:

- the lines are **re-priced** by the same arithmetic as 36, and the screen still cannot state a total;
- `paid_paise` is `greatest(invoices.paid_paise, invoice_paid_total(id))` — the ledger's sum, never a typed
  number — and the status is recomputed from it;
- a total **below** what has been taken is refused, with both figures in the message: reverse a payment first,
  or raise the total;
- a correction to a bill whose drawer was **already closed** is stamped `post_close` with that close. The stored
  sheet is verified byte-identical; the day screen already shows late changes as their own line;
- an issued bill keeps its day, and the front desk still cannot change one — this is the owner's act.

`invoice_guard` continues to refuse an ordinary seat touching a paid bill, and the audit trigger records
before → after on the money fields — proven in PGlite (`50 → 90000`).

**Paste `supabase/schema.sql` once.** Schema 37 re-creates `save_invoice()` and nothing else. Still **6 of 7**:
staff/settings is row 7, and it still refuses. With this, **no billing write is refused** — the yellow strip no
longer names one, and whether it stays at all is the owner's call (slice 3).

## [1.54.0] — 2026-12-10 · schema 36

**A bill can be written by hand.** It was the last billing shape the safety banner named: a bill with no visit
behind it had nowhere to come from, because the form still called the optimistic `store.create('invoices')` and
the database had revoked every write on `invoices`. `save_invoice()` is that path, built to the owner's three
answers.

- **Drafted first.** A bill is saved as a **draft** — `DRAFT/<id>` instead of a number, `status: 'draft'`,
  counted nowhere. `close_day()` no longer counts it as billed and `record_payment()` refuses it: a draft is
  invisible to money until it is issued.
- **Issued by its own act.** `issue_invoice()` allocates the number from the `clinic_counters` row inside its
  own transaction, in the **same series a visit's bill uses** — one clinic, one numbering story, no gap when a
  draft is thrown away. A discarded draft is voided with a reason; nothing is ever deleted.
- **Owner and front desk write; the owner corrects.** The front desk raises bills and issues them; changing a
  saved bill is the owner's. The doctor writes clinical notes, not bills.

The screen never states a total: it sends patient, doctor, day, lines and discount, and the database computes
`subtotal`, per-line tax, the bill discount and the total exactly as `computeInvoice()` does — the payload is
refused by name if it carries `number`, `total_paise`, `status`, `paid_paise` or `branch_id`. There is no
service catalogue table in this database, so the server owns the **arithmetic and the invariants**, not a price
list it does not have; that is stated in the SQL rather than papered over.

The racy `next_invoice_number()` is now revoked from `authenticated`: everything that needs a number asks the
counter row inside its own transaction.

**Paste `supabase/schema.sql` once.** Schema 36 adds `save_invoice()`, `issue_invoice()` and
`allocate_invoice_number()`, and re-creates `record_payment()` and `close_day()` with one rule each. Still
**6 of 7** — a bill is not row 7; staff/settings is, and it still refuses. **Editing an issued bill is slice
2**, and the banner now says exactly that.

## [1.53.1] — 2026-12-10 · schema 35 (no schema change)

**A stale banner, and the reason it could happen.** The safety strip is one sentence in one component, so
the only way a screen shows an older one is that the screen is running an older bundle. It could, and the
cause was `public/sw.js`: its cache namespace was a hand-typed `VERSION = '1.2.1'` that nobody ever bumped.
That made the service worker byte-identical across every release since 1.2.1, so the browser's update check
found nothing new, `updatefound` never fired, and the app never offered *"a new version is ready"*. A tab
left open — which is how a front desk uses this app — kept running the bundle it loaded, and GitHub Pages
ignores `public/_headers`, so `index.html` can also sit in the browser's HTTP cache for ten minutes.

Now the build stamps the worker (`vite.config.js` → `myclinic:sw-version`, `1.53.1+<commit>`), the cache
namespace changes with it so `activate` deletes the previous one, and the registration URL carries the
version so an update check cannot land on a cached script. If the placeholder is ever missing the build says
so loudly rather than shipping a worker that cannot update anything.

**This release changes no schema, no RPC and no screen.** Paste nothing. It exists so that from 1.53.1
onward, every release can reach an open tab.

## [1.53.0] — 2026-12-10 · schema 35

**A bill can be voided — and only in the right order.** Until now an invoice created by mistake had no way
out: the visit transaction could raise one (1.50.0) and payments could be taken against it (1.51.0), but
nothing could say *"this bill should not have existed"*. `void_invoice()` is that way, and it is the
narrowest write in the set.

The owner's three decisions, as built:

- **Only the owner voids.** Reversing a payment is already an owner act; voiding a bill removes a whole
  document from `billed`, so it is the same act with a wider blast radius. The front desk is refused with
  *"ask the owner"* — and told nothing was changed.
- **Money comes out first, one row at a time.** A void is refused while any payment still stands, and says
  how many and how much. The owner reverses each payment with its own reason, then voids. Two decisions in
  the ledger, not one sentence.
- **A closed day is history.** A bill from an already-closed drawer can still be voided, but the void is
  stamped `post_close` with the id of the close it landed after. The signed sheet does not change; the day
  screen shows *"voided after close"* as its own line, the way late money is shown.

Nothing is deleted. The bill keeps its number — never reissued to another patient — its lines, and every
payment and reversal row; it gains `void_reason`, `voided_at` and `voided_by`. The void is in the audit
trail with the status it moved from and to. `invoices` is now completely closed to browsers: insert,
update and delete are revoked from every seat, so the visit transaction, the ledger and the void are the
only ways a bill changes.

**Also fixed: a live closed day reads its own snapshot.** 1.52.0 made `close_day()` write ledger totals
(`snapshotVersion: 3, source: "ledger"`), but the day screen's reader still only understood the browser's
v2 sheet — so a day closed on the live site would have shown *"snapshot is incomplete or inconsistent"*.
`savedCloseView()` now validates the ledger shape too (a split that does not add up, or a source that is
not `ledger`, is still refused), and the sheet shows *taken after close* and *voided after close* as their
own lines.

**Paste `supabase/schema.sql` once.** Schema 35 adds five nullable columns to `invoices` and the
`void_invoice()` function, and revokes the remaining invoice grants. Still **6 of 7** — a void is one of
the two billing shapes, not a row in the rollout; row 7 is staff/settings, which still refuses.

## [1.52.0] — 2026-12-10 · schema 34

**The day close was the screen's opinion.** `DayClose` computed billed, collected, cash, the method split,
visits and no-shows itself, then wrote that snapshot into `day_closes` — so the figures were the browser's
arithmetic, and in live mode the write stop refused the close entirely. A clinic could bill, take money,
and never close the drawer.

`close_day(p_request_id, p_close)` computes the sheet from `invoices`, `invoice_payments` and
`consultations` inside the transaction, under a per-(clinic, branch, day) advisory lock, and stores it as
`totals` with `snapshotVersion: 3` and `source: "ledger"` — so a snapshot a browser produced (version 2)
can never be mistaken for one the database produced. This slice only became possible after 1.51.0: a day
close is a statement about money, and before the ledger there was nothing to state.

The owner's three decisions, as built:

- **One drawer, one branch.** `day_closes` gains `branch_id`; the old clinic-wide uniqueness is replaced
  by (clinic, branch, day), and every existing row is backfilled to the clinic's first branch.
- **Money after the close is allowed, and marked.** The counter is never told "the day is closed": a
  payment dated into a closed day is written with `post_close = true` and the id of the close it landed
  after, so the sheet shows *taken after close* as its own line instead of quietly changing a figure
  somebody signed.
- **Owner and front desk close; a difference needs a note.** `counted_cash_paise` is the one number the
  desk owns. A variance of any size is refused until it has a note.

**Paste `supabase/schema.sql` once.** Schema 34 adds one column pair to `day_closes`, three columns to
`invoice_payments`, a re-created `record_payment`/`reverse_payment` (a payment now carries its drawer and
whether it arrived late) and `close_day()`. That is **6 of 7**; staff and settings remain.

## [1.51.0] — 2026-12-10 · schema 33

**Money had nowhere to go.** `CollectPayment` recorded a payment by writing `paid_paise` back over the
invoice row — one number, overwritten in place — and the history of *who took what, by which method, on
which day* lived in `payment_events`, a field that exists only in the demo workspace. In live mode the
write stop refused the whole thing. A clinic could bill a visit (1.50.0) and then not take the money.

`record_payment(p_request_id, p_payment)` appends one row to `invoice_payments` under the invoice's row
lock, then recomputes the bill from the ledger. `reverse_payment(p_request_id, p_reversal)` appends the
opposite row. Neither ever updates or deletes a payment, and the ledger has **no write grant at all** —
`insert`, `update` and `delete` are revoked from `anon` and `authenticated`, so only the two functions can
append to it.

The owner's four decisions, as built:

- **Append-only ledger.** Every payment is a row: amount, method, reference, day, and the seat that took
  it. A mistake is a reversal row naming the payment it undoes, with a reason and a name — so the day's
  cash can always be explained, months later, by somebody who was not there.
- **Part payments are normal.** unpaid → partial → paid as the sum grows. The counter may take ₹200 of a
  ₹500 bill and settle it tomorrow.
- **Reversal is the owner's**, and needs a reason. The front desk asks.
- **Owner and front desk take money** — the same two seats that may read and raise a bill. A doctor still
  writes only the chart.

Two rules worth knowing:

- **The server never *discovers* money it was already told about.** `invoices.paid_paise` written by a
  build from before the stop may be non-zero with no ledger rows behind it, so the recomputed total is
  `greatest(invoices.paid_paise, sum(ledger))`. Those legacy amounts cannot be reversed — only rows can —
  which is the honest limit of reconstructing a history that was never written down.
- **The lock is the point.** Two counters taking the last ₹500 of one bill at the same instant: the second
  waits, then reads a zero balance and is refused with the amount still due. A payment larger than the
  balance, a payment dated in the future, and any payment against a void invoice are all refused inside
  the transaction.

`invoices.insert` is revoked from every seat as well: a bill is raised by the visit that earns it
(1.50.0) or by an owner-only path, never by a browser POST.

**Paste `supabase/schema.sql` once.** Schema 33 adds one table, two functions and one helper; re-running
the whole file is the whole upgrade. That is 5 of 7 write paths live. Remaining: day close, and
staff/settings.

## [1.50.0] — 2026-12-10 · schema 32

**The visit now commits once, or not at all.** `ConsultationForm` saved a visit as three separate queued
writes — the chart entry, then the appointment's status, then the invoice — so any one of them could fail
alone: a visit in the chart with no bill, or a bill for a visit nobody wrote down. It also minted the
prescription number with `nextRxNumber(store.consultations)`, a count of the rows *this browser* could
see, so two doctors finishing their mornings at the same moment minted the same `RX/…` number and the
unique index turned that into a failed save.

`save_consultation(p_request_id, p_consultation)` does it in one transaction: it authorises the doctor,
allocates `rx_number` and the invoice number from `clinic_counters` **under a row lock**, writes the chart
entry, closes the appointment, records a follow-up only when the doctor gave a date, and — when the desk
ticked "bill this visit" — raises the draft invoice. The screen shows the rows the server committed, or
the reason it did not.

Three details worth knowing:

- **Edits are allowed and audited.** Re-saving the same appointment edits the visit rather than adding a
  second one: the prescription number is kept (it is on a printed slip), `rx_version` increments, and
  `consultations_audit` (schema 21) records who changed what. A visit is clinical work in progress, not an
  immutable receipt.
- **An unknown field is refused, not dropped.** The payload is checked against an exact key list. A build
  that sends a field this function does not know gets a loud refusal instead of a saved visit with a
  doctor's note silently missing.
- **The recall tick goes through the same call.** "Mark done" on the follow-up list, the visit list and
  the patient chart used to be a direct `consultations` update, which the live stop refuses — a doctor
  could save a visit and then be told its follow-up could not be closed. It is now the same RPC with the
  visit id and one field: confirmed, audited, and it does **not** bump `rx_version`, because ticking a
  recall off does not change what the printed slip says.
- **`investigations` is written as its own column.** Schema 16 added it; the client has been sending it
  since; this path stores it as a `text[]` on the visit so the slip prints it under its own heading.

The banner moves with it — "Standalone invoices, payments against an existing bill, and day closes are
disabled", with visits added to what the server saves. It still ends "Do not use this build for patient
care or billing": a visit can be saved, but the day still cannot be closed and a payment still cannot be
recorded.

**Paste `supabase/schema.sql` once.** Schema 32 is additive (a fourth `clinic_counters` kind and one
function), so re-running the whole file is the whole upgrade. No hand-run SQL this time. That is 4 of 7
write paths live; invoices/payments, day closes, and staff/settings remain.

## [1.49.2] — 2026-12-09 · schema 31

**The banner was a release behind.** 1.49.0 gave bookings a server path and repointed `AppointmentForm`
at `book_appointment()`, but left the banner saying *"Bookings, consultations, invoices and day closes are
disabled"*. A desk told that bookings are disabled does not try the calendar that now works — the same
mistake as the one 1.48.1 fixed for tokens, made in the opposite direction: that time the sentence was
too broad, this time too narrow.

It now reads **"Consultations, invoices and day closes are disabled"**, with bookings listed among what
the server does save. The ratchet in `tests/patient-write.test.mjs` pins the sentence, so the next table
that gains a write path has to move it in the same commit — which is the rule this release broke.

No schema change, nothing to paste.

## [1.49.1] — 2026-12-09 · schema 31

**A constraint that could not be created.** The exclusion constraint documented for schema 31 wrote its
window as `(duration_minutes || ' minutes')::interval`. `||` resolves to `anytextcat(anynonarray, text)`,
which PostgreSQL marks **STABLE**, and an index expression must be **IMMUTABLE** — so the statement failed
with `42P17: functions in index expression must be marked IMMUTABLE`. Nothing to do with the clinic's
data, its extension or its version: the SQL was wrong.

`make_interval(mins => duration_minutes)` is immutable and needs no string cast. Verified piece by piece
against a real PostgreSQL running the shipped schema: `scheduled_on + scheduled_at` immutable, `||` STABLE,
`* interval '1 minute'` and `make_interval` immutable. The range is now `'[)'`, so back-to-back slots are
legal.

`book_appointment()` keeps the `||` form where it already had it: inside a plpgsql body volatility is
irrelevant, and the function is exercised by PGlite on every release. The doc now says exactly that, and a
test fails if the broken form comes back.

**No schema change — 1.49.0's migration is correct as shipped.** This fixes the hand-run statement only.

## [1.49.0] — 2026-12-09 · schema 31

**Bookings, without a phantom.** Row 3 of `docs/SERVER-CONFIRMED-WRITES.md`.

`AppointmentForm` wrote appointments through the queue, so a booking made on a flaky connection was one
the clinic believed in and the database had never heard of. Two desks holding the same calendar could
also both book 10:00: `unique (doctor_id, scheduled_on, scheduled_at)` stopped identical start times and
did nothing about 10:00 + 30 minutes against 10:15, so overlap was left to `detectClashes` — on one
device, against a cache.

Schema 31 makes the database the decision:

- `book_appointment(request_id, payload)` re-authorises the patient and the doctor against the clinic,
  refuses a past date, takes `pg_advisory_xact_lock(doctor, day)` and refuses an **overlap** with any
  other *booked* appointment, answering `23P01` with the time and length that clash.
- **Walk-in tokens are exempt** — from the overlap check and from the constraint. A queue legitimately
  holds several patients in the same window; the clinic's own data proves the point: four tokens on
  4 and 10 November overlap by minutes and are `completed`, `no-show` and `checked-in` — a desk working,
  not a collision.
- **Reschedule is the same call with `id`.** Only a row still `booked` can move, and a token cannot:
  its number is already on a slip in somebody's hand.
- **The client sends no status.** A booking is not a workflow transition, and a browser that could send
  `status: 'completed'` could skip the queue.
- `insert` on `appointments` is revoked from signed-in callers. Updates stay granted — calling the next
  patient, arrival, no-show and cancelling are edits of a row that exists.

**Sessions and hours stay a UI rule** (`schedule.mjs`), deliberately. Re-implementing your scheduler in
PL/pgSQL on the first pass would refuse bookings the desk considers legal, which is worse than the gate.
The server owns what corrupts data: double-booking, cross-clinic booking, past dates.

**The exclusion constraint is documented, not pasted** — `docs/SERVER-CONFIRMED-WRITES.md` carries it
with the reason it needs `btree_gist`, the reason `branch_id` is absent (nullable columns never conflict),
and the reason `token_no is null` is the whole point. Run it after the data check in that section.

## [1.48.1] — 2026-12-09 · schema 30

**A diagnostic that raised the question it was meant to answer.** 1.47.3 made **About & version** check
whether `upsert_patient()` existed by *calling* it with a null request id and reading the refusal. That
is a genuine `400 Bad Request` in the browser console, on the one page in the product whose job is to
reassure — and an owner read it as a failed patient save and reported it as one. A support tool that
prints an error is worse than no support tool.

Both facts the line needs were already in hand: schema 29 is what defines the function, and the licence
comes from the store's own gate. `patientWriteLine()` now takes `{ server, client, writable, license }`
and does no I/O. The page reads `app_schema_version()` and nothing else.

**The banner named a table that works.** *"Appointments, consultations, invoices and day closes are
disabled"* was true on 1.47.x and stopped being true when tokens became a server-confirmed write in
1.48.0. It now reads **bookings**, and lists tokens among the things the server does save — a desk told
that appointments are disabled does not try the one screen that works.

No schema change. **Nothing to paste.**

## [1.48.0] — 2026-12-09 · schema 30

**Issue a token, without a guess.** Row 2 of `docs/SERVER-CONFIRMED-WRITES.md`.

`TokenForm` computed the next number itself — `nextTokenNo(appointments, doctor, today)` over whatever
the browser had cached — and wrote the row through the queue. Two desks holding boards a few seconds
apart both computed 7, and the database accepted both: two patients called to the same consultation,
two names on the display, two possible bills. The one-token-per-patient-per-day rule had the same
shape of problem, enforced against a cache.

Schema 30 moves both rules into the transaction:

- `issue_token_confirmed(request_id, payload)` allocates the number from `clinic_counters`
  (kind `token`, scope `md5(doctor||day)`) — the allocator schema 29 built for patient codes — with
  `update … returning` taking the row lock, and seeds it after any number today's old path already
  handed out.
- **One token per patient per day** is a database rule now. An existing token comes back with
  `existing: true` and the desk is told, instead of a second slip being printed.
- **The licence gate reaches token issuance.** `issue_token()` never asked `clinic_can_write()`, so a
  lapsed clinic could keep issuing tokens — the one screen a front desk cannot work without. Both
  functions refuse now, in the same words the patient path uses.
- `insert` on `appointments` is revoked from signed-in callers: every insert in `schema.sql` is inside
  a definer function, and the client's own insert path was already refused. Updates stay granted —
  calling the next patient, arrival and no-show are edits of a row that already exists.

The form sends no number and no time; `token-write.mjs` builds a payload that **cannot** carry one, and
turns the two answers (new token / already has one) into two different things the desk can do. A
database still on schema 29 is named as such rather than blamed on the network.

**A latent bug found on the way.** `issue_token()` picked its time slot with
`generate_series(staff_row.day_start, …)` — a `time` overload that **does not exist**. Any live call that
got past its checks would have raised `function generate_series(time without time zone, time without time
zone, interval) does not exist` instead of issuing a token. It was invisible because the live path was
refused upstream, and the schema tests only reached its refusal lines. All three slot finders are now a
numbers series with `time + interval`, which every Postgres has.

**Paste `supabase/schema.sql` once.** Without schema 30 the screen refuses with an explanation; it does
not fall back to the old client-side numbering.

## [1.47.6] — 2026-12-09 · schema 29

**A diagnostic that could mint a licence.** 1.47.4 asked `license_state()` whether this clinic could
write. That function is `volatile`, and when a clinic has no subscription row it **inserts a fresh 14-day
trial** — so asking the question answered it. Opening the app could therefore create a licence, and it
did: a clinic whose row was missing came back with a trial that had not existed before the screen was
opened.

The check now reads the row that staff may already see — `clinic_subscriptions` under its select policy —
and decides with the same pure function the banner uses. No row is still "allowed", matching
`coalesce(…, true)` in `clinic_can_write()` for a clinic older than licensing. The boot path keeps its
single `license_state()` call, which exists so a legacy clinic gets dates to show; that is the one call
allowed to create a row, and it is now the only one.

No behaviour change for a clinic whose row exists and is current.

## [1.47.5] — 2026-12-09 · schema 29

**"Renew" was the wrong instruction.** A clinic with days left on its plan was refused every write,
because the plan lives in Central and the refusal comes from the clinic's own `clinic_subscriptions` row
— and nothing has written that row since the keyless Central sync replaced the signed-token licence
function. The banner now says what is actually true: the plan is live, this database has not been told
about it, and the two copies have drifted apart. Renewing a payment will not change it.

`docs/LICENCE-LOOP.md` writes the whole thing down: which copy each side reads, why the Edge Function
that would close the loop belongs to the retired RS256 design, the two pieces needed to close it (a
`service_role` caller of the existing `apply_authority_license()`, and a schedule or an owner-triggered
button), and the two things that must not be built — an owner-callable RPC that writes its own licence,
and trusting an unsigned lease in the browser to write the enforcing table.

No behaviour change beyond the sentence: the refusal itself is correct, and the fix is to update the
copy the database enforces.

## [1.47.4] — 2026-12-09 · schema 29

**Two licence views, and the clinic saw the wrong one.** Central is the vendor's record of a
subscription and is what the banner has always displayed. The clinic's own database decides, in
`clinic_can_write()`, whether a write is accepted. They can disagree — and they did: the banner said
"Subscription renews soon" while `upsert_patient()` refused every save with "this clinic licence is
read-only". Both halves were working correctly and the clinic was being told the opposite of the truth.

The store now reads `license_state()` — the same function the refusal comes from — and takes its
`can_write` as final for *whether writes are accepted*. Central stays the source for plan, seats and
dates. When the two disagree the banner says so plainly ("Read-only until the licence is renewed", with
the reason), and a patient save refuses before the round trip instead of after it.

An unread probe never blocks a write: `can_write` is null when it has not been fetched (offline, no
session, an older database), and null is treated as "no opinion" rather than as a refusal. The client may
still be stricter than the server — a lapsed client gate stays lapsed — but it can no longer be looser.

## [1.47.3] — 2026-12-09 · schema 29

**About & version now answers the two questions a support call starts with.** It said one thing — the
app version — and that is the one fact that never explains a failure. Since writes moved into the
database, two failures look identical from the desk and need opposite fixes: *the database has not been
upgraded* (paste `supabase/schema.sql`) and *the licence is read-only* (renew). Both are now read from
the server rather than assumed: the schema from `app_schema_version()`, and the patient-write path from
a probe that calls `upsert_patient()` with a null request id — which the function refuses **before**
writing anything (`22023`, "a request id is required"), while a missing function answers `PGRST202`.

**Copy diagnostics** puts one line on the clipboard: app version, build, schema state, write state. No
clinic name, no patient, no email — a support string with a patient's name in it is a data leak with a
copy button.

The tab keeps the clinic's v1.35.5 decision intact: one stat tile, no role matrix, no release notes, no
build tile, no "What's new". Two read-only facts and a copy button are what was added, and the test that
polices that decision was updated to say exactly that.

## [1.47.2] — 2026-12-09 · schema 29

**The banner told the truth and nothing else.** After patient records moved onto the server it still
said "clinical and billing actions are temporarily disabled", which was now wrong in a way that costs
something: a front desk reading it reasonably concludes that registering a patient cannot work, and goes
looking for a workaround. It now names the four that are genuinely closed — appointments, consultations,
invoices and day closes — says why (transaction-safe saving is not built yet), and states that patient
records, clinic settings and your account *are* saved by the server. The sentence about not using the
build for care or billing stays, because it is still true: a clinic cannot document a visit yet.

No behaviour changes; the wording and a test that pins it.

## [1.47.1] — 2026-12-09 · schema 29

**The patient screen now uses the write path schema 29 built for it.** Registering or editing a patient
is one call to `upsert_patient()`: the database authorises the caller, allocates the patient code,
commits the row and answers with it. What the screen shows afterwards is the row the server returned.

**The form stopped inventing a number.** It used to compute `PT-000nn` by reading every patient this
browser had cached and adding one, which is a guess that holds only while nobody deletes and nobody else
is typing at the same desk. It no longer sends a code at all — the newest number is not knowable before
the commit, so the field says the ID is allocated on save.

**A failure now names its cause.** The most likely one is that the app was deployed before
`supabase/schema.sql` was pasted, and PostgREST answers that with `PGRST202` — "Could not find the
function". That is now a sentence telling the operator to paste the SQL, rather than a network error
they cannot act on. Refusals for role, licence, archive permission, a patient that has moved clinic and
a duplicate code each say what happened to the record, because the person at the desk needs to know
whether it was saved.

**Nothing enters the outbox.** A patient write is refused offline rather than queued: an unconfirmed
patient row is a record the clinic believes exists. The queue-backed path still refuses `patients`
outright, so this is a new door, not a hole in the stop. Archiving and restoring go through the same
function, which is also what carries the schema 25 rule that only a doctor or the owner may do it.

**Demonstration mode is unchanged** — it is fictional, has no server to confirm anything, and keeps the
local path.

## [1.47.0] — 2026-12-09 · schema 29

**The first clinical write moves onto the server.** Patients were the last table still written straight
from a browser, and the last one to join the safety stop. Schema 29 gives them the machinery the other
five will follow: a counter row that allocates the next number under a lock, an idempotency key that
turns a lost response into a lookup, and a single defining function that authorises, allocates, writes
and records the request in one transaction.

**Why the old allocator had to go.** `next_patient_code()` computed `count(*) + 1` under an advisory
lock. Archive one patient and the next registration is issued a code that already belongs to somebody
else; the lock serialised the two callers but the count was never a reservation. `clinic_counters` never
moves backwards, so a deleted row cannot free its number.

**What the database now refuses.** `insert`, `update` and `delete` on `public.patients` are revoked from
`authenticated`, and the write policies are dropped with them — a revoke is a grant-table fact and
`using (true)` is a policy fact, so leaving the policy would re-open the hole for whoever grants next.
An old deployed build, a script or the public booking function cannot bypass the new path; the public
booking RPC still writes patients, because it runs as its definer.

**This release does not change the app.** No screen calls `upsert_patient()` yet: the live guard on
patient writes stays until the screen is repointed, which is the next step in
`docs/SERVER-CONFIRMED-WRITES.md`. Applying the migration on its own is safe, additive and idempotent.

**The release gate no longer forbids patch releases.** A `schema_migrations` row records the release
that *first* shipped its level, but the test compared every row against `APP_VERSION` — so the first
patch bump would have turned it red and invited a rewrite of history. It now checks what it always
meant: a recorded version must be a released `CHANGELOG` heading, must not be newer than this build,
levels must stay contiguous, and the level this build requires must name this release.

## [1.46.0] — 2026-12-02 · schema 28

**A clinic's data, a browser's trust, and one database paste.** This release is mostly about who
can see what: the session ends itself, every record says who wrote it, the browser refuses script
it was not told about, and the licence check stops carrying the owner's email address to a second
project. It also adds six schema levels in one go, so — for the first time since 1.42.0 — **paste
`supabase/schema.sql` once** after deploying.

**Added after the deploy.** Patient records joined the live write stop, where they belonged from
the start: `patients` was the one clinical table still queueing unconfirmed rows into a live
workspace. A clinic owner entered real records into the deployed build and learned the rule from the
banner — after the fact. The guard now covers patient rows with appointments, consultations, invoices,
day closes, staff and clinic settings. Unconfirmed patient writes are not a lesser risk: a queued row
is a record the operator believes exists, and a patient code allocated on the client can collide.
Viewing, demo mode and the public booking page are unaffected, and nothing already saved is touched.

**Clinic settings save again, by the only route that was ever safe.** The stop made the settings
screen read-only, which left an owner unable to name their own clinic. But a settings row is one row —
no numbering, no money moving, no multi-row transaction — and `store.updateNow` already does what the
stop exists to demand: it refuses to run offline, reads the row, refuses the save if another device
changed the same field, writes `where id = … and updated_at = …` so a lost race cannot overwrite, and
keeps the row the server returned. The database already restricts that update to the clinic owner
(`clinics_owner_write`). So `clinics` is now exempt from the stop inside `updateNow` **only** —
`CONFIRM_FIRST_TABLES`, one entry, asserted by tests — and the queue-backed path still refuses it
outright. Creating branches and changing staff stay paused; they need the RPCs.

**Signing in, and staying signed in.** Settings gains a two-step card: a verified authenticator
factor is enrolled with TOTP, and the app shell is a wall a session that holds one cannot pass
without presenting it. An idle session locks itself, the lock screen covers the full viewport at
`z-index 400` with the shell `inert` (Escape, the backdrop and Tab do not dismiss it), and it stays
locked across a reload. Signing out asks first, with a count of what has not been saved yet.

**An audit trail you can read.** Six tables now carry `created_by`/`updated_by`, set by trigger from
`auth.uid()` — never from the patch, so an UPDATE cannot claim to be someone else. Every create,
change and delete plus every chart open lands in an append-only `audit_events` table that only the
clinic owner can read, through `audit_trail()`; Settings → Activity renders it.

**The browser stops trusting what it is given.** A `connect-src` allowlist is built from the project
URL, unhandled rejections become a fault and one toast rather than a silent dead button, the request
layer gives up on a hanging socket at a deadline and classifies the failure as retryable, and the
pending-work snapshot is sealed with AES-GCM-256 under a non-extractable key. `tests/no-silent-catches`
fails the build on another empty `catch`.

**The public surface is harder to abuse.** A booking reference is now a credential:
`SUNR-XXXXXXXX`, eight characters from `gen_random_bytes`, unique across every clinic instead of per
clinic, and lookup/cancel require the last four digits of the booking phone. `public_book`, the
lookup and the cancel functions all spend from a bounded anonymous rate limiter before doing any
work. An invitation can only be claimed by an address whose email is **confirmed**, checked inside
`accept_invite()`, so the guarantee no longer depends on a dashboard switch.

**Archiving is not a front-desk decision.** A trigger makes archiving (and restoring) a patient
owner-or-doctor only, and a patient cannot be moved between clinics.

**Privacy, written down.** `docs/DPDP.md` names the fiduciary, the retention schedule, the five
rights with turnaround, and the breach path; the app gains a Privacy page that reads it, and
`patients` gains `guardian_name` / `guardian_phone` / `guardian_relation` for consent taken on
behalf of a minor. `app_meta` and `schema_migrations` stop being readable by any seat — the version
is read through the `app_schema_version()` definer function, and the permissive `using (true)`
policies are gone, so RLS is default-deny.

**The licence check stops carrying the address.** The app now posts
`sha256("myclinic:central:email:v1␟" + trimmed address)` to the licensing project instead of the
address itself; that project has been migrated to accept a digest (its original function is
preserved, byte for byte, behind a resolver) and verified in the database: 4 of 4 subscriptions
carry a digest, exactly one public RPC, the client's digest expression computed in SQL matches the
browser's. A Central that predates this answers `PGRST202` and gets one fallback call in the clear,
so this build works against either. Honest limit: a digest is pseudonymisation, not anonymity.

**Release plumbing.** `sbom.cdx.json` (CycloneDX 1.5) and `public/THIRD-PARTY-NOTICES.txt` are
generated from the lockfile and gated for drift; `docs/DEPENDENCIES.md` is generated too, and the
page that claimed 59 packages while the tree had 219 now cannot drift. Every `uses:` in both
workflows is pinned to a 40-hex commit.

**CI finally runs the schema.** `scripts/qa/schema-pglite.mjs` applies `supabase/schema.sql` to
PostgreSQL-in-WASM from blank, applies it a second time (every level must skip itself, not fail),
checks the version it lands on, and asserts the behaviours of 23–28 — the reservation that a
five-character-clean `BK-XXXXXX` reference, a one-argument lookup and no rate limiter are all gone.
It is a CI step from this release. `supabase/schema-tests.sql` stays the manual suite against a real
project, and two of its expectations had silently aged out of the schema (§23's reference format,
and the dropped one-argument lookup/cancel calls); both are fixed, and the file now says at the top
that CI does not run it.

**What you have to do.** Paste all of `supabase/schema.sql` once in the Supabase SQL editor — it
upgrades 22 → 28 in place, is additive and idempotent, and deletes nothing (`check:contributing`
fails the build on a destructive statement). Old builds keep working after the paste, because
`app_schema_version()` stays executable by `anon`; only direct table reads of `app_meta` and
`schema_migrations` are revoked, and the app never read those directly. `SCHEMA_VERSION` is 28.

**Windows was broken, and this release guards against it.** The first Windows checkout of this
build went red with eighteen failures that all looked like different bugs — a vendored schema whose
sha256 no longer matched, notices that had "drifted", list screens that no longer matched their own
rules. The cause was one thing: Git for Windows checks text out with CRLF, and several gates compare
the bytes of committed files. `.gitattributes` now pins `* text=auto eol=lf`, so the suite gives the
same answer on every platform. The second defect was a real path bug: `new URL(…).pathname` returns
`/C:/Users/…` on Windows, which `readdirSync` resolves as `C:\C:\Users\…` and dies with ENOENT —
`fileURLToPath` is the conversion, and it is used in the two places that had it wrong. Both are now
tests (`tests/line-endings.test.mjs`), and a checkout with the wrong endings says how to repair
itself instead of failing twelve ways.

**A follow-up date was a day early, and CI now runs the suite in the clinic's own zone.** Building
a calendar date as `new Date('2026-11-09T00:00:00').toISOString().slice(0, 10)` takes local midnight
through UTC, so east of UTC it returns the previous day: in Panvel, fifteen days from 9 November
came back as 23 November, and the patient form refused today's date before 05:30 local. Both are
fixed (`addDays`/`localISO` from `src/lib/dates.mjs`), a third cosmetic instance of the same
expression is gone from the authenticator label, and `tests/timezone.test.mjs` now runs the date
helpers in four zones *and* fails the build if that expression reappears anywhere in `src/`. The CI
test step sets `TZ=Asia/Kolkata`, because a green suite in UTC was hiding a bug in the zone the app
is sold in.

**Two more zones, and Windows, now run the suite.** Running the same suite under
`Pacific/Kiritimati` and `America/Los_Angeles` found a second instance of the same class: two date
fixtures were written as `new Date('2026-04-01')`, which JavaScript parses as **UTC** midnight — so
west of UTC the prescription series turned over a day late (`RX/25-26/0043` on 1 April in Los
Angeles). The fixtures build local dates from parts now, and `tests/timezone.test.mjs` refuses the
date-only spelling anywhere in `src/` or `tests/`. CI also gained a **Windows** job that runs the
suite and the standards scan on `windows-latest` — the platform where the previous two defects were
invisible — and the test job on every platform now runs in `Asia/Kolkata`.

**Four suites that import `vite` are the fragile ones on Windows.** `chart-a11y`, `mfa-gate`,
`record-list` and `ui-field` compile the JSX they render through vite, and vite's pipeline is native
code — rolldown, lightningcss and `@tailwindcss/oxide` ship per-platform binaries as *optional*
dependencies. When the Windows binary is absent (easy: a lock produced elsewhere, or an interrupted
`npm ci`), those four take twenty seconds and abort with a Rust allocation failure, reported as a
bare `test failed`, while every other suite passes. `npm run doctor` now reports which native
bindings are installed for the current platform and says what to do when none is.

**The line-ending check reads committed files, not the owner's laptop.** It walked the directory, so
it flagged `.env.local` — the clinic owner's own file, holding their project keys, ignored by git and
written by whatever editor they use — and told them to rewrite it. Tracked files are the ones whose
bytes a gate compares, so those are the ones it reads now (`git ls-files`, with a walk as the fallback
for a copied folder).

**`npm run verify` can no longer report green for a gate that never ran.** The Central migration
harness skips itself when PGlite is absent — right for a laptop, wrong for the release gate, which
was printing `verify` success while the migration had not been executed at all. `verify` now passes
`--strict`, so absence is a failure with the install line in it.

**A missing native binding now says so, in one line.** The four suites that compile JSX through vite
import it through `tests/helpers/vite-server.mjs`, which counts the compiled bindings installed for
this platform *before* importing vite — so a machine without one gets "vite cannot compile JSX on this
machine: no native binding for win32-x64", not twenty seconds and a Rust allocation abort reported as
a bare `test failed`.

**`npm run doctor`, and a runner that survives a small machine.** Three reports of "npm test fails"
turned out to be a stale commit, a CRLF checkout and a partial `npm ci` — none of which the suite
names when it goes red. `npm run doctor` checks the **Node and npm** versions against `package.json`
(old npm skips optional dependencies, and that is where vite's native binaries live), the commit, the
line-ending policy, the working tree's actual bytes, that every declared dependency resolves, that the
native bindings for *this* platform are present, and that fifteen days from 9 November is 24 November
in `Asia/Kolkata` — then prints the one command that fixes what it found. It is a CI step too. `npm test` now runs four files at a time instead of one per
core: the rendered-component suites each hold a React tree, and on a four-core laptop the runner was
aborting with a memory-allocation failure after twenty seconds inside a file. `TEST_CONCURRENCY=1`
is there for a machine that needs it.

**Gates.** 1097/1097 unit tests across 87 files, `vite build`, `check:pages`, `check:contributing`
35/35 (version 1.46.0 / 1.46.0 / 1.46.0 · schema 28), `test:security`, and `qa:central` 51/51 — the
last of which executes Central's own published schema in PostgreSQL-in-WASM, applies the migration,
re-runs `schema.sql` on top of it, and rolls it back. The one check that has not run is the live
HTTPS probe against Central (`npm run qa:central -- --against-project`).

## [1.45.0] — 2026-12-02 · schema 22

**One row anatomy across the app.** Every list that shows records — patients, billing,
consultations, the appointment list, follow-ups, the token queue, day close, reports, the
patient chart, invitations and staff assignments — now renders the same shared list, so a
row has one left edge, one right edge, one badge column and exactly one inline action plus
a `⋯` menu for the rest.

- Columns are priority-ordered and the list drops them by its own measured width, folding
  what it drops into the row's second line instead of leaving a gap: a phone gets the
  patient, the date and the reason for the visit, a 1440px monitor gets all eight columns.
- Secondary lists inside a card are capped and say how many more there are ("5 of 12",
  "Show N more"); the panels that used to render every record they had — dashboard recalls,
  the patient chart's prescriptions and invoices, pending invitations, staff assignments,
  the day-close billing checks — can no longer grow the page without limit.
- A row's next step is inline; everything else is behind `⋯`, and an action that cannot run
  is shown disabled with its reason in view, not hidden behind a tooltip. A suppressed
  reminder now carries a state badge that says why (`Opted out`, `No mobile`,
  `Booking found`, `Reminded recently`).
- "Most recent first" now sorts newest first on patients, billing and consultations (it had
  been sorting oldest first, because ISO dates are strings).
- Five workspace screens no longer crash on save (`Button is not defined`), and the `⋯` menu
  no longer draws underneath the rows below it.
- The old per-screen row CSS is gone, and `tests/list-anatomy.test.mjs` fails if a screen
  builds a row or a table by hand again.
- Print and PDF output is unchanged: documents keep their own tables.
- No new migration; `SCHEMA_VERSION` stays 22.

## [1.44.1] — 2026-12-02 · schema 21

- Refresh the appointment day board and list from the supplied layout: responsive
  doctor columns, readable time and patient cards, explicit check-in actions and
  compact KPI icons. Existing appointment actions and off-grid bookings remain.
- Mark overlapping or continuing intervals as occupied instead of available,
  count actual no-shows, include in-consult patients in the In clinic filter,
  and avoid suggesting an already-past slot as the next free time.
- No database migration or dependency changes.

## [1.44.0] — 2026-12-02 · schema 21

**Preclinic-inspired reskin, with clinic teal retained as the default.** The
workspace, authentication, public booking and marketing use refreshed colour
and spacing tokens, flat cards and buttons, and a 276px sidebar / 55px topbar.
The existing navigation, workflows and permissions are unchanged.

- Seven device-local accent choices remain available; the optional indigo palette
  follows Preclinic. Filled accent controls choose a contrast-aware foreground
  for both normal and hover states in light and dark modes.
- Charts, forms, tables, responsive layouts and selected inline shapes follow the
  refreshed design tokens. Existing clinic branding and document defaults remain
  teal, and there is no database migration or new dependency.
- Verification covers palette contrast, the existing test suite, production build,
  contributing checks and a cached-shell offline reload. The service worker only
  caches route assets after they have been requested while it controls the page.

## [1.43.0] — 2026-11-11 · schema 21

**myClinic is now a first-class consumer of Central's published tier contract.** This release vendors Central v2.4.0 `contract/tier-contract.json` byte-for-byte and keeps the client wire vocabulary derived from it, with a deliberate checksum pin and cross-repo drift ratchets. No database migration, environment variable, `wrangler` file or deploy workflow changes: `SCHEMA_VERSION` stays 21.

- consume Central tier-contract v1 (sha256 36c6af2b…): derive CENTRAL_TIER_TO_PLAN; decode + explain SUBSCRIPTION_INACTIVE; cross-repo drift tests. Reviewed raw bytes: sha256 `36c6af2bfe0ba7b82d9f9d240ef3aff1330539e82b1538169a0b66d1b2a96ea1`, 3947 bytes, 2-space indent and trailing newline. `tests/tier-contract.test.mjs` uses `node:crypto` on the file buffer; any hash change requires a deliberate reviewed bump.
- `src/lib/plans.mjs` imports the contract with `import raw from '../../contract/tier-contract.json' with { type: 'json' };`. `CENTRAL_TIER_TO_PLAN` is now `Object.freeze(Object.fromEntries(Object.entries(raw.tiers).map(([tier, spec]) => [tier, spec.plan])))`; the export name and frozen shape are unchanged. `TIER_SEAT_LIMITS`, `PLAN_LIMITS` and `PLAN_SEATS` derive from `tiers[t].doctors / frontdesk / branches`, so the client no longer types those values a second time.
- **Only user-visible change:** `SUBSCRIPTION_INACTIVE` decodes as `'inactive'`, carries the exact note `Central says the subscription status is not active — set the row back to active on Central; the client writes again on its next sync.`, and joins the `FAULT` family / `danger` tone / **Not active** label alongside paused and expired. A suspended clinic therefore sees a named, explained card, never "not connected yet" or a generic refusal. Unknown codes still yield `centralCodeNote() === ''` and an **Unknown** generic card.
- `tests/myclinic-compat.test.mjs` reads the vendored contract and compares key sets, every tier→plan value, all ten `refusal_codes` in both `CENTRAL_CODES` and `CENTRAL_CODE_NOTES`, and seat limits from `tiers[t]`. Its grep-style ratchet disallows new `doctors: <number|null>` or `plan: '<id>'` literals outside `contract/` and `tests/`. `tests/plans.test.mjs` pins the derived map deep-equal to the five shipped tiers; `tests/central-sync.test.mjs` pins the exhaustive status-family switch, the inactive card, the probe's schema-3 default and the unknown-code fallback.
- **Build note:** `vite.config.js` obfuscates `central-sync.mjs` with a parser that predates JSON import attributes. The raw JSON import therefore lives only in the unobfuscated `plans.mjs`; `central-sync.mjs` re-exports `CENTRAL_PROBE_SCHEMA_VERSION` (contract `central_schema_version === 3`) from it. Node ≥22.22 and Vite 8 accept the import attribute in `plans.mjs`; the deployed bundle is unchanged otherwise.
- **Operator follow-up for Central:** v2.4.0 `tests/myclinic-compat.test.mjs` still pins `CLIENT_V1_35_6_CENTRAL_CODES` / `CLIENT_V1_35_6_NOTED_CODES` and asserts `SUBSCRIPTION_INACTIVE` is both undecoded and unnoted. Refresh those mirrors/pins in the Central repository after this release ships; otherwise Central's own drift test will keep describing a gap that no longer exists.

**Gates.** 743/743 unit tests across 46 files, `vite build`, `check:pages` 5/5/26, `check:contributing` 28/28 (version 1.43.0 / 1.43.0 / 1.43.0 · schema 21), `test:security`, mutation-proved drift directions and clean-clone checksum verification all green. Both changelogs, `package.json`, root `package-lock.json` and `APP_VERSION` agree on **1.43.0**; no SQL paste is required.

## [1.42.0] — 2026-11-10 · schema 21

**Branch Configuration is now a working branch workspace.** This is the second and final release of confirmed item 9 (`docs/PLAN-v1.33.md` §9). v1.41.0 created child branches, real assignments and branch-tagged rows; v1.42.0 makes every list, report and day sheet answer the branch view, and gives a new front-desk seat its branch at invitation time.

| Change | File | Why |
| --- | --- | --- |
| pure view rules | `src/lib/branch-scope.mjs` (new) | owner all-or-one branch, non-owner one branch, legacy null rows stay on Main, new rows keep a real branch id |
| one owner switcher | `src/components/BranchSwitcher.jsx` (new), `src/components/AppLayout.jsx` | sidebar / drawer and desktop topbar share one selector; front desk sees a static label and no switcher |
| scoped provider | `src/lib/store.jsx` | `branchScope`, scoped lists, `dayCloseData`, `setBranchScope()`, branch-aware invitations and real branch seat counts |
| branch-scoped day close | `src/pages/DayClose.jsx`, `supabase/schema.sql` §21 | one cash drawer per branch per day, explicitly named on the page |
| branch-aware reports | `src/pages/Billing.jsx`, `src/pages/Reports.jsx` | the active branch view is printed beside the figures |
| real seat meters | `src/lib/licensing-adapter.js` | active `branches` rows replace the hard-coded `branches: 1` |
| branch invitations | `src/pages/Team.jsx`, `src/lib/store.jsx`, `supabase/schema.sql` §21 | the invited seat starts on the chosen branch, not the implicit Main one |
| verification | `tests/branch-scope.test.mjs` (new), `tests/branch-wiring.test.mjs`, `tests/schema.test.mjs`, `supabase/schema-tests.sql` suite Q | pure rules, screen wiring, static schema guards and real PostgreSQL 17 behaviour stay together |

**What changed for a clinic.** An owner can view every assigned branch together or switch to one; the sidebar, topbar and mobile drawer use the same control. Appointments, consultations, invoices, reports and the day book all follow that view. A front-desk seat still sees only its own branch and has no switcher. Day close remains per physical cash drawer even in the combined view, and two branches can close the same calendar day. The Subscription / Plan & data seat meter now counts real active branches, and an invitation can name the branch its new doctor or front-desk seat will join.

**Database.** Schema 21 is additive: `day_closes.branch_id`, `invites.branch_id` and `profiles.branch_scope`; branch-scoped `day_closes` RLS; a `day_closes(clinic_id, branch_id, closed_on)` uniqueness; `set_branch_scope()`; a five-argument `invite_staff()`; and a branch-aware `accept_invite()`. Existing day sheets are backfilled to Main. A `branch_row_guard()` rejects a branch from another clinic. `create_clinic(jsonb, jsonb)` is unchanged; there is no `DELETE`, no dropped table and no dropped column. The top-level legacy `accept_invite()` is guarded by `app_schema_version() < 21`, so a second paste cannot overwrite the branch-aware schema-21 definition. Paste `supabase/schema.sql` once in the Supabase SQL editor to move from schema 20 to 21.

**Gates.** 729/729 unit tests across 43 files, `vite build`, `check:pages`, `check:contributing` 28/28 (version 1.42.0 / 1.42.0 / 1.42.0 · schema 21), `test:security`, clean-clone verification and the real PostgreSQL 17 schema-test suite all green. Lib census 55 modules, 22 import nothing. `SCHEMA_VERSION` 21 is an intentional change; `package.json`, root `package-lock.json` and both changelogs agree.

## [1.41.0] — 2026-11-10 · schema 20

**Branch Configuration is real now.** Item 9 of `docs/PLAN-v1.33.md` (§9) is the first of two confirmed releases. A branch is a child row of one parent clinic — one licence, one bill — not a second `clinics` row. Patients stay shared; appointments, consultations and invoices carry `branch_id`; the drug directory, formulary and plan stay shared. The six answers (child table, mixed data, owner-only multi-assignment, owner-all visibility, full scope, two releases) were confirmed on 2026-11-10 and are recorded in §9.

| Change | File | Why |
| --- | --- | --- |
| pure assignment rules | `src/lib/branch-config.mjs` (new) | owners may hold several branches, doctors / front desk exactly one; no inline JSX policy |
| child branches + assignments | `supabase/schema.sql` §20 | `branches`, `staff_branches`, additive `branch_id` columns, triggers, RLS and three owner-only RPCs |
| default Main branch | `clinics_default_branch_trg`, `staff_default_branch_trg` | `create_clinic()` signature is unchanged; every old clinic is backfilled |
| active branch in the store | `src/lib/store.jsx` | live/demo/empty state, optional schema-20 queries, `createBranch()` / `assignStaffBranches()` / `setActiveBranch()` |
| one configuration screen | `src/components/settings/BranchesTab.jsx` (new) | Settings → Branches: plan-capped Add branch, active branch owner-only switcher, staff assignment roster |
| one assignment dialog | `src/components/BranchAssignmentModal.jsx` (new) | shared by Team and Branches; owner gets checkboxes, doctors / front desk get one select |
| same roster, same table | `src/pages/Team.jsx` | the Branch badge reads `staff_branches`, with the v1.35.5 label only as a pre-migration fallback |
| demo seed | `src/lib/demo-data.js` | Main branch, real assignments, active branch and tagged visits/invoices |
| verification | `tests/branch-config.test.mjs`, `tests/branch-wiring.test.mjs`, `tests/schema.test.mjs`, `supabase/schema-tests.sql` suite M | pure rules, client wiring, static schema guards and real Postgres RLS all stay together |

**What changed for a clinic.** On a Multi-clinic plan the owner can create several branches and be assigned to all of them; doctors and front-desk seats are assigned exactly one. The Doctors & staff roster and Settings → Branches show the same assignments. A front-desk account sees patients (shared) and only its own branch's appointments and invoices; it has no branch switcher. An owner sees every branch. New visits and invoices are tagged automatically by a database trigger, so `issue_token()`, public booking and every existing write keep working. Existing single-branch clinics get a generated **Main branch**, and null `branch_id` rows from before schema 20 stay readable. `SCHEMA_VERSION` is 20; paste `supabase/schema.sql` once in the Supabase SQL editor.

**Database.** Schema 20 is additive: no `DELETE`, no dropped table/column, no change to `create_clinic(jsonb, jsonb)`, and no quoted plan id outside `src/lib/plans.mjs`. Branch-scoped policies keep the schema-17 cross-clinic patient / doctor guards. `supabase/schema-tests.sql` gains suite M, which proves owner multi-assignment, one branch per seat, plan caps, branch tagging, shared patients, owner-all visibility and front-desk isolation. Real PostgreSQL 17 validation applied `schema.sql` twice: that exposed an older idempotence bug where unconditional top-level `create_clinic()`, counter functions and schema-2 policies silently downgraded the hardened schema-17/19/20 versions on a re-run. The top-level definitions are now guarded / hardened, so a second paste leaves the database at schema 20 with the same rules.

**Gates.** 720/720 unit tests across 42 suites, `vite build`, `check:pages`, `check:contributing` 28/28 (version 1.41.0 / 1.41.0 / 1.41.0 · schema 20), `test:security`, clean-clone verification and the real PostgreSQL 17 schema-test suite all green. Lib census 54 modules, 22 import nothing. `SCHEMA_VERSION` 20 is an intentional change; `package.json`, root `package-lock.json` and both changelogs agree.

**Followed by v1.42.0.** The sidebar branch switcher, branch-scoped list queries and reports / day-close, real branch counts in seat meters, and front-desk invitations that carry a branch are shipped in the next entry — exactly the two-release sequence confirmed in §9.

## [1.35.6] — 2026-11-02 · schema 19

**One plan, one answer.** Item 15 of `docs/PLAN-v1.33.md` (§15), a patch so items
3–9 keep their planned releases. A clinic on a Central Multi-clinic licence but
with a stale `clinics.plan` row read **Growth plan / Main branch** on Doctors &
staff while Subscription read **Plan Multi-clinic** and printed a raw Central tier.
The same clinic now reads **Multi-clinic** on every plan-bearing screen.

| Change | File | Why |
| --- | --- | --- |
| one effective plan | `src/lib/current-plan.mjs` (new, pure) | Central verdict → licence → legacy clinic row → default |
| no second vocabulary | `src/lib/plans.mjs` (unchanged) | no quoted plan id outside the plan table |
| plan, seats, Branch badge | `src/pages/Team.jsx` | one screen still read `clinics.plan` |
| plan, price, seat meters, switch | `src/components/settings/PlanDataTab.jsx` | `store.update('clinic', …)` patched a legacy column |
| plan card, CSV export, Central label | `src/pages/Subscription.jsx` | `Central tier: …` printed a raw tier id |
| sidebar plan | `src/components/AppLayout.jsx` | it read `license.plan` directly |
| consistency ratchets | `tests/current-plan.test.mjs` (new), `tests/settings-tabs.test.mjs`, `tests/subscription.test.mjs` | four screens must not drift apart again |

**What changed for a clinic.** With Central Auto-Sync enabled, Team, Plan & data,
Subscription and the sidebar all use the Central verdict’s plan (its tier already
translated by `planForTier()`), otherwise the licence plan, with `clinics.plan`
only as a last-resort display fallback. Team’s Branch badge and seat line follow
that same plan: Multi-clinic shows **Branches enabled** /
**Multi-clinic · branch-capable** and unlimited seats. Subscription says
**Central plan: Multi-clinic** rather than a raw tier id, and its CSV export uses
the human name. Plan & data no longer shows a local catalogue price or a local
**Change plan** button for a Central-managed clinic; a local switch now calls
`store.changePlan()` (the real subscription RPC) and keeps the licence’s billing
interval.

**Deviation.** `clinics.plan` stays in the schema as a legacy column. This release
does not migrate or delete it, does not change `create_clinic()` and leaves
`SCHEMA_VERSION` at 19. It is now a fallback, never the first answer. No schema,
RPC, store, seed or `SCHEMA_VERSION` change.

**Gates.** 703/703 unit tests across 41 suites, `vite build`, `check:pages`,
`check:contributing` 28/28 (version 1.35.6 / 1.35.6 / 1.35.6 · schema 19) and
`test:security` all green. Lib census 53 modules, 22 import nothing.

## [1.35.5] — 2026-11-02 · schema 19

**A quieter Settings screen, one Branch label, one way out, and no black page.**
Item 14 of `docs/PLAN-v1.33.md` (§14), a patch so items 3–9 keep their planned
releases. Four choices were confirmed before any code changed: About & version
shows **only** the app version; the Branch badge is **display only**; the mobile
drawer keeps **one** sign-out (the account-row icon) and no quick-action buttons;
and the scroll background is fixed for light theme too.

| Change | File | Why |
| --- | --- | --- |
| one stat tile | `src/components/settings/AboutTab.jsx` | the clinic asked for `App version v1.35.5` alone |
| census footer removed | `src/components/settings/PlanDataTab.jsx` | `myClinic v1.0 · connected · 4 patients · 6 consultations` was noise |
| dead diagnostics state removed | `src/pages/Settings.jsx` | `problems`, `copyDiagnostics`, `recentErrors` and the version imports had no reader left |
| one sign-out, no shortcuts | `src/components/AppLayout.jsx` | the drawer repeated Sign out and offered three actions the desk did not want |
| Branch rules | `src/lib/staff-branch.mjs` (new, pure) | no plan id or branch rule belongs inline in JSX |
| Branch badge + plan label | `src/pages/Team.jsx` | raw `growth` and no branch column on Doctors & staff |
| mobile background | `src/styles.css` | a scrolled phone page fell onto an unpainted canvas |

**About & version.** The Schema `v19` tile, Build number, **Recent problems**,
**What’s new** / “Release notes for this workspace”, the **Your access** role
matrix and the “You are up to date” / “Reload this build” buttons are gone. The tab
is one `MiniStat`: **App version v1.35.5**. This removes two *surfaces*, not two
systems: diagnostics still live in `ErrorBoundary` and `scripts/`, and every
permission is still enforced by row-level security in Postgres. `Settings.jsx`
no longer builds the `recentErrors()` state or the clipboard diagnostics handler
that only that card used.

**Plan & data.** The bottom `<Card>` carrying
`myClinic v1.0 · connected · 4 patients · 6 consultations` is removed. The plan
badge, price, seat meters, **Change plan**, both CSV exports, the live-workspace
notice and the demo reset are unchanged.

**Doctors & staff — a Branch label, not item 9.** `staff-branch.mjs` reads the
licensed branch cap through `planLimits()` / `planId()`; it writes down **no plan
id of its own**. Solo and Growth are licensed for one branch, so every row says
**Main branch**. The Multi-clinic plan shows a branch name already present on the
row (`branch_name`, `branch_label`, or `branch` as a string or `{ name }`) and
otherwise says **Multi-clinic · branch-capable** — it never invents “Branch 1”.
Long names are clipped to 40 characters. `Team.jsx` adds that badge to every
doctor / front-desk card, a **Branches enabled** / **Main branch** badge beside
the header, and replaces the raw `planId(...)` text with `planLabel(...)`; the
seats card carries the same plan summary.

This is deliberately **presentation only**. There is no `branches` table, no
`staff.branch_id`, no branch switcher, no branch-scoped query, no RPC and no store
field. Real multi-branch data is still item 9 of `docs/PLAN-v1.33.md` and needs
the three decisions in §9 plus a schema release; shipping a fake editable branch
here would have hidden that. Recorded in `docs/ARCHITECTURE.md` §4.1.

**Mobile drawer.** `nav` already carried an account row with a small **Sign out**
icon; the drawer added a second labelled **Sign out** at the bottom plus
**Issue token**, **New appointment** and **Register patient**. The bottom block is
gone: one `handleSignOut` door remains, gated on `configured` exactly as before,
and `UserRound` is no longer imported. The mobile header’s Issue token / search /
theme icons and the command palette’s quick actions **stay** — that was the
chosen scope, not an oversight.

**Black background after scrolling.** `html, body, #root` were locked to
`height: 100%` and `body` used `background-attachment: fixed`, so on a phone the
body box stayed one viewport tall while the document grew; below the first screen
the browser painted its own canvas (reported black in light theme as well). Inside
the existing `@media (max-width: 1080px)` block the three elements now get
`height: auto; min-height: 100%`, `html` is painted with `var(--bg)`, and the body
tint uses `background-attachment: scroll`. The desktop `height: 100%` rule and the
`@media print` rule are untouched.

**Verified.** 8 pure tests for `staff-branch.mjs` (single- vs multi-branch plans,
unknown-plan fallback, every branch-name shape, no invented branch, clipping, no
quoted plan id, Team wiring); 3 CSS/mobile-shell ratchets (base rule, the three fix
declarations, correct media-query placement, print rule intact); 3 new Settings
ratchets (one tile, no hidden strings, no census line, no dead diagnostics state);
`sidebar-nav.test.mjs` updated to pin exactly one sign-out and no drawer
shortcuts. **686 tests / 41 suites**, build ✓, `check:pages` ✓,
`check:contributing` 28/28, `test:security` ✓. No schema, RPC, store, seed or
`SCHEMA_VERSION` change; lib census 52 modules (22 import nothing).

## [1.35.4] — 2026-11-02 · schema 19

**One token per patient per day, and attendance states that can be recovered.**
Item 13 of `docs/PLAN-v1.33.md` (§13), a patch so items 3–9 keep their planned
releases.

| Change | File | Why |
| --- | --- | --- |
| the whole rule set | `src/lib/token-policy.mjs` (new, pure) | no issuing or attendance rule belongs inline in JSX |
| no-show tokens stay on the board | `src/lib/queue.mjs` | they used to disappear, which is why the desk issued a second number |
| refusal + attendance UI | `src/components/TokenAttendance.jsx` (new) | presentational, so the real states are server-renderable in a smoke |
| **one token per patient per day** | `TokenForm.jsx` | issuing inserted a row unconditionally |
| attendance actions + tally | `Queue.jsx` | not arrived / no show / arrived late were invisible or unrecoverable |

**The two defects were one loop.** `TokenForm.issue()` created an appointment with
`token_no` without looking at the patient or the day. The database has
`unique (doctor_id, scheduled_on, token_no)` and
`unique (doctor_id, scheduled_on, scheduled_at)`, so two tokens in the same
*minute* collide — but the same patient at 09:15 and again at 11:40 got `T-03`
**and** `T-08`: two rows in the queue, two names on the display, two possible
bills. Meanwhile `queueBoard()` built `waiting` from `checked-in` + `booked` only,
so a token marked **No show** (already a valid status, already a button in the
table) vanished from the screen. When that patient turned up later there was
nothing to re-activate, and the desk's only option was to issue **another** token.
That is the commonest way a duplicate was born.

**The refusal.** `tokenIssueCheck()` returns the existing token(s), their count
and a sentence the desk can act on — *"Aarav Sharma already has 2 tokens today
(T-03, T-08 · the first is no show). Re-use T-03 — mark them arrived or arrived
late instead of issuing another."* `TokenForm` shows it in a `role="alert"` panel
before the Issue button is clicked, **disables** Issue, and re-takes the decision
from a fresh store ref at click time so a stale board or a double click cannot
write a second row. Cancelled tokens do **not** block; no-show and completed ones
do; a booked appointment without a number is not a token.

**Re-use, not a dead end.** The panel offers **Use T-xx** (which opens the
existing token's slip, print and WhatsApp actions), **Mark arrived** and
**Arrived late**. Every one of them updates the *existing* appointment — no
insert. `Use` and the attendance actions share the same captured issued state,
so the redesigned slip from v1.35.3 works unchanged.

**Three states, one vocabulary.** `attendanceOf()` names Not arrived (`booked`),
Waiting, Arrived late, No show, In the room and Done. "Arrived late" is a small
marker in the existing `notes` column (`[Arrived late 14:35]`) rather than a new
status, so the schema's six-value `appointments_status_check` is untouched and
the desk's own notes are preserved. `arrivalPatch()` marks a no-show's return as
late automatically, as well as any booked arrival past its slot plus a 15-minute
grace; `forceLate` is there for the desk's explicit **Arrived late** button.
`noShowPatch()` writes the one status. `attendanceCounts()` feeds a header tally.

`queueBoard()` now returns `missed` (no-show tokens with a number), `notArrived`,
and `totals.noShow` / `totals.notArrived`. **Every existing key keeps its
meaning**: `missed` rows are deliberately *not* in `waiting`, `next`, `seats` or
the room limit. The queue renders them in a **No show / arrived later** strip and
in the token table, each with an **Arrived late** button that puts the same
number back in the queue. `AttendanceActions` replaces the two ad-hoc buttons
with one rule-driven set, and `AttendanceBadge` replaces `queueState()` in the
queue so there is a single attendance vocabulary on screen.

**Deviation.** The one-per-day guard is a **client-side fresh-store check**, like
the room-limit guard in v1.35.0 — not a database constraint. Two receptionists
on different devices racing at the same instant could still both pass; a strict
fix needs a server-side unique index on
`(clinic_id, patient_id, scheduled_on)` for token-bearing rows, which is a
schema decision. Recorded in `docs/ARCHITECTURE.md` §4.1.

**Verified.** 12 tests in `tests/token-policy.test.mjs` pin the day rule,
cancelled/no-token rows, pre-existing duplicates, the six attendance labels, the
late marker (escaping, replacement, 1000-character limit), lateness arithmetic,
patches, counts, the queue board's `missed` list and four wiring ratchets. An SSR
smoke at `tools/token-policy-smoke/` (**37 checks**) renders the real duplicate
refusal with a disabled Issue button, a fresh patient who can still be issued,
every badge state, the no-show strip restoring T-03, and the whole Queue page
with its tally. **No change** to the schema, any RPC, the store, seeds or
`SCHEMA_VERSION`; lib census 51 modules (22 import nothing).

## [1.35.3] — 2026-11-02 · schema 19

**WhatsApp at token issue, a redesigned token slip, and that slip sent as an image
with the message.** Item 12 of `docs/PLAN-v1.33.md` (§12), a patch so items 3–9
keep their planned releases.

| Change | File | Why |
| --- | --- | --- |
| redesigned slip as data + one SVG | `src/lib/token-slip.mjs` (new, pure) | the preview, the printed sheet and the PNG must not be three layouts that drift |
| SVG → PNG, OS file sharing, 80 mm print | `src/lib/token-slip-image.js` (new, DOM boundary) | a `wa.me` link cannot carry an image; the share sheet can, and a canvas can make the file |
| slip preview, print portal, issued actions | `src/components/TokenSlip.jsx` (new) | the whole issued state becomes server-renderable in a smoke |
| **Send on WhatsApp** at issue | `TokenForm.jsx` | the desk had the patient in front of it and no way to send the number |
| slip attachment in the shared composer | `MessageSheet.jsx` | one composer, still consent-aware and still logged |
| message says the slip is attached | `messages.mjs` (`withSlip`) | the text and the image describe the same thing |
| print only the slip | `styles.css` | the dead `.slip` rule is removed, not left behind |

**Before.** `TokenForm.jsx` issued a token and showed a card with **Done**,
**Print slip** and **Next patient**. There was **no WhatsApp send at that moment**
— the composer and `tokenMessage()` existed, but only on the Queue and the day
board, i.e. later. And **Print slip** was a bare `window.print()` on the modal:
`.slip` was a CSS rule (`styles.css:559`, `position: fixed` inside `@media print`)
that **no JSX element ever used**. What reached the printer was the app behind a
dialog, not a slip.

**The redesigned slip.** A proper 80 mm counter slip: clinic initials, name,
address and phone on the brand-colour header; `YOUR NUMBER` over a 62 pt token;
date and time; a tinted queue strip (`3 patients are ahead · about 45 min` or
`You are next — please wait here`); the patient name and ID; doctor, visit and
fee; and a two-line "wait in the lounge" footline. `Print slip` now injects a
scoped `@page { size: 80mm 170mm }`, hides `#root` and prints a portal copy of
the slip outside it, then cleans up on `afterprint` so every other screen keeps
its A4 paper.

**The image with the message — and the platform limit.** This is a static app
with no server and no WhatsApp Business credentials; every message leaves through
`wa.me` from the clinic's own number. **A `wa.me` link can carry text but not an
image attachment.** Rather than pretend otherwise:

- **Share image + message** — on a device with Web Share file support, one OS
  sheet hands the slip PNG *and* the exact message text to the app the desk picks
  (WhatsApp). Both arrive together. A cancelled share is not logged as sent.
- **Download slip PNG** — on a desktop browser that cannot share files, the desk
  downloads `Token-T-14-Aarav-Sharma-2026-11-02.png` and attaches it in WhatsApp
  Web. The composer says this in plain words instead of hiding a disabled button.
- **Text only / Open WhatsApp** — the existing `wa.me` hand-off remains.
- `tokenMessage({ withSlip: true })` adds one line: *"Your token slip (T-14) is
  attached as an image — please show it at the desk."* Opt-out and unusable-number
  refusals still win, and `opened` / `sent` / `copied` are logged exactly as before.

A **WhatsApp Cloud API** send would need a server, a phone-number ID and a token;
that is a different product decision, not a missing dependency. Recorded as a
deviation in `docs/ARCHITECTURE.md` §4.1.

**One source of truth.** `tokenSlipSvg(model)` returns a standalone SVG — explicit
`xmlns`, width, height and viewBox, inline fills, a system font stack, no external
image/font/stylesheet — so it can be rendered by React as a percent-encoded data
URI, printed, drawn onto a canvas and asserted in a test. The first draft used
`dangerouslySetInnerHTML`; the clean-clone gate caught it (`check:contributing`
allows no raw HTML opt-outs, and an untracked file is invisible to that scan).
An `<img>` is both safer and just as sharp, and it is what ships. Every human-supplied value is XML-escaped and
clipped (`A & "B" <b>` cannot inject markup, a long name cannot overflow the
box), and `brand_color` is sanitised to a hex colour before it reaches an
attribute. The four existing composer callers are unchanged: `slip` is optional.

**Verified.** 14 tests in `tests/token-slip.test.mjs` (colour/escaping/clipping,
the model reading the domain helpers, SVG self-containment, the data URI and XML
injection, filename, message line and five wiring ratchets); an SSR smoke at
`tools/token-slip-smoke/` with **41 checks** renders the real issued panel, the
composer with the slip preview and exact text, the desktop fallback, the composer
without a slip, the opt-out refusal, a hostile name, the inert print portal and
the whole issue form. **No change** to the schema, any RPC, the store, seeds or
`SCHEMA_VERSION`; the lib census goes to 50 modules (22 import nothing).

## [1.35.2] — 2026-11-02 · schema 19

**A date filter on Patient records / All.**

The register had a search box, a sort selector and five tabs — two of which are
already *fixed* date rules ("New this month", "Not seen recently") — but no way to
choose a date. A desk wanting "everyone registered in the first week of November"
could only export all patients and filter the CSV by hand.

| Change | File | Why |
| --- | --- | --- |
| pure date rules | `src/lib/patient-dates.mjs` (new) | no rule belongs inline in JSX; the two dates, the inclusive range and the presets are testable on their own |
| **Date to filter**, **From**, **To**, **Quick range**, **Clear dates** bar under the tabs | `Patients.jsx` | there was no date control at all |
| both **Registered** and **Last seen** selectable | `queue`-free `patient-dates.mjs` + page | the request did not say which date; covering both avoids guessing wrong |
| the filtered set feeds search, the All count, the list and Export | `Patients.jsx` | a filter that only changes the visible rows while Export writes everything is a trap |

- **Two dates, one picker.** **Registered** reads `created_at` (the default, and the
  same date the "New this month" tab uses); **Last seen** reads the permission-aware
  `lastSeen(p.id)`, which falls back to completed appointments when the front desk
  cannot read consultation rows. The page passes `(p) => lastSeen(p.id)` into the
  pure module — the first draft passed `lastSeen` directly, whose argument is an
  **id**, not a row, and "Last seen" silently matched nobody. Caught by the SSR
  smoke, not by reading the code.
- **Inclusive range, no surprises.** `isoDay()` takes the first ten characters of a
  timestamp or a plain date and refuses impossible days (`2026-02-30`); a
  half-typed bound is dropped rather than treated as an error; a reversed range
  shows *"The start date is after the end date."* in a `role="alert"` block and
  keeps every row rather than showing an empty register. A row with no date is
  excluded while a filter is active, and an inactive filter returns the **same
  array** it was given — so with no dates set the register is exactly what it was.
- **Quick ranges.** Today, Last 7 days, This month, Last 30 days and Last 90 days,
  all ending on the clinic's local day and inclusive of both ends. Editing a bound
  by hand clears the preset so the selector never lies about what is selected.
- **One filtered set, everywhere.** `dateScoped` feeds `patientSearch`, the `All`
  tab count, the list, the "N patients" head and `exportCsv`. An `aria-live` line
  states the field, the range and the match count — *"Registered 1 Nov – 10 Nov ·
  3 of 6 patients"*. `?from=…&to=…&dateField=…` opens a pre-filtered register
  (sanitised through `isoDay`), which also makes a filtered view server-renderable.
- **Verified.** 10 tests in `tests/patient-dates.test.mjs` pin the two fields, the
  presets' arithmetic, inclusive bounds, reversal, undated rows, the permission
  callback and three page-wiring ratchets. An SSR smoke at
  `tools/patient-dates-smoke/` (28 checks) renders the real screen: the unfiltered
  register with every control and `All (6)`, a `1–10 Nov` range with only the three
  in-range names, the **Last seen** field matching visits rather than
  registrations, a reversed range showing the alert while keeping all rows, and a
  malformed link that opens plain rather than broken.
- **Plan.** This request was not in the original nine; it is item 11 of
  `docs/PLAN-v1.33.md` (§11) and ships as a patch release, v1.35.2, so items 3–9
  keep their slots. The lib census goes to 48 modules (22 import nothing) in
  `docs/ARCHITECTURE.md`. **No change** to the schema, any RPC, the store, seeds
  or any other screen.

## [1.35.1] — 2026-11-02 · schema 19

**Separate Consult / Done for each token in the room.**

Asked for after v1.35.0 shipped: *"Now in the room need saparate info like
Consult/Done for each token in room talking and Waiting in room"*. v1.35.0 showed
both people but kept a **shared** action row at the bottom of the card — one
**Consult** that only ever opened the first patient (`row.seats[0]`) and a row of
**Done** buttons detached from the person they completed. With two patients in the
room, "Consult" was ambiguous and the second patient had no consultation control
at all.

| Change | File | Why |
| --- | --- | --- |
| each seat is a self-contained block: token, name, wait, status badge, **Consult**, **Done** | `Queue.jsx` | the actions belonged to the card, not to the patient |
| `consultLabel` / `doneLabel` / `token` on every seat | `queue.mjs` (`roomSeats()`) | two identical "Consult" buttons are indistinguishable; the naming rule must not be written inline in JSX |
| `Consult` opens `seat.appt`; `Done` completes `seat.appt` | `Queue.jsx` | v1.35.0's Consult was hard-wired to `row.seats[0]` |

- **Both seats get both buttons.** The Talking token (T-09, large) and the Waiting
  in room token (T-10, small type) each render their own information and their own
  two actions. With two people in the room the labels name their token —
  **Consult T-09 / Done T-09** and **Consult T-10 / Done T-10** — with matching
  accessible names (`aria-label="Consult T-09"`, `aria-label="Mark T-09 done"`),
  so the desk can never open or finish the wrong patient by mistake. With one
  person the labels stay plain **Consult / Done**.
- **The second seat's information is richer too**: it now shows the patient's name
  in bold small type, their wait (`humanWait(waitedMinutes(appt))`) and their
  appointment time, alongside the **Waiting in room** badge — not just a token.
- **"Call … in" stays a card-level action.** It is the only button left outside a
  seat, because it acts on the *next* patient at the desk rather than on anyone in
  the room. The `2 / 2` badge, the disabled "Call next" and the on-screen refusal
  are unchanged.
- **Rules stayed pure.** `roomSeats()` now returns `token`, `consultLabel` and
  `doneLabel` computed from the number of people in the room; the page only renders
  them. `tests/queue-room.test.mjs` gains 2 tests (the labels for one, two and
  three seats, and a ratchet that both buttons are bound to `seat.appt` inside the
  seats map rather than a shared row). The SSR smoke gains 9 checks: each token's
  own Consult and Done by accessible name, exactly two of each, no unlabelled
  shared button, and a one-seat board with exactly one plain pair that still offers
  the second call.
- **No change** to the room limit, the board's shape, the schema, any RPC, the
  store, the display or the dashboard. Recorded in `docs/PLAN-v1.33.md` §5 and
  `docs/ARCHITECTURE.md` §4.1.

## [1.35.0] — 2026-11-02 · schema 19

**"Now in the room" shows everyone in the room — both of them.**

A consulting room holds two patients: one talking, one waiting inside. The board
only ever returned the first, so a second patient called in was in the data and
invisible on every screen. Asked for as: *"Now in the room should show whos in
room the limit is 2 all 2 should able to see in room … if T-09 is Talking then
next T-10 is wating in room should visibel in small font"*.

| Change | File | Why |
| --- | --- | --- |
| `inRoom` (all tokens), `roomCount`, `roomLimit`, `canCallNext`, `roomFull`, `seats` | `queue.mjs` | `queueBoard()` returned exactly one `serving` (`in-consult`, first by token), while "Call next" flipped a second token to `in-consult` unconditionally |
| the first seat **large / Talking**, the rest **small type / Waiting in room**, and a `N / 2` badge | `Queue.jsx` | the card showed one person and labelled the whole room "Talking" |
| one gate on all three call-in controls | `Queue.jsx` | "Call next", the room card and every table row each wrote `in-consult` with no limit check |
| the display lists both tokens; "Please wait" when full | `Queue.jsx` (`WaitingDisplay`) | the lounge told a third patient to "Proceed" into a full room |
| "N in the room" counts **people**, and the strip lists both tokens | `Dashboard.jsx` | the count counted doctors with someone in the room, not the people in them |

- **The bug, precisely.** `queueBoard()` built `serving` as
  `mine.filter(a => a.status === 'in-consult')[0]`. "Call next" then did
  `setStatus(row.next, 'in-consult')` with no guard, so a second call produced two
  `in-consult` rows while `serving` still named only the first. The queue card, the
  waiting-room display and the dashboard all read that single value — the second
  patient appeared nowhere. The board now returns `inRoom` in token order and keeps
  `serving` as `inRoom[0]`, so every older reader is untouched.
- **One limit, one place.** `ROOM_LIMIT = 2`, `canCallNext(inRoom)` and
  `roomFullMessage(inRoom)` are pure functions in `src/lib/queue.mjs`; the two seat
  labels come from `roomSeats(inRoom)` (first `Talking`/`accent`, the rest `Waiting
  in room`/`warn`), not from an inline JSX conditional. `logic.mjs` re-exports all
  four by identity — its surface goes from 88 to **92** names, and
  `tests/logic-modules.test.mjs` is repointed to 92, not weakened.
- **Every door uses the same gate.** `callIn(row, appt)` is the only function that
  writes `in-consult`. It recomputes `queueBoard()` from the store **at click time**
  rather than trusting the row that was rendered (a stale tab can still show one
  seat free), and holds the token id in a ref while the write is in flight so two
  fast clicks cannot use the same seat twice. "Call next" is additionally disabled
  with the reason on screen; the table-row buttons stay enabled so pressing one on
  a full room shows the toast: *"Room is full — T-09 and T-10 are already in the
  room. Mark one as seen before calling another."* Nothing is written.
- **The third screen.** The waiting-room display lists both tokens (the second in
  small type) and switches "Please proceed" to "Please wait" when both seats are
  taken. The dashboard's total now counts people, so "2 in the room" with one
  doctor is correct for the first time, and its token strip prints `T-09 · T-10`.
- **Verified by rendering, not only by reading the rules.** `tests/queue-room.test.mjs`
  (12 tests) pins the two seats, the refusal sentence, the people-vs-doctors count,
  a call filling the second seat, completing one freeing it, the unchanged
  one-token board, the barrel identities, and three page-wiring ratchets with
  comments stripped before matching. An SSR smoke at `tools/queue-room-smoke/`
  renders `<Queue />` and `<WaitingDisplay />` with T-09/T-10 in the room: both
  tokens are present, T-09 is the only 1.7rem span, T-10 sits in a `tiny` span,
  `2 / 2` and the refusal are on screen, "Call next" is disabled, T-11 stays at
  the desk, no `undefined`/`NaN`/`[object Object]` leaks, and a one-seat board
  still offers the second call.
- **Plan order.** `docs/PLAN-v1.33.md` item 5 was scheduled as v1.37.0; it ships
  now as **v1.35.0** because it was asked for next, the same reason onboarding
  shipped as v1.34.0. Items 3 and 4 move to v1.36.0 and v1.37.0; items 6–9 keep
  their slots. Recorded in the plan's status line and in `docs/ARCHITECTURE.md` §4.1.
- **No change** to the schema, to any RPC, to `store.update()`, or to seeds and
  existing data. A clinic with one person in the room sees exactly the card it saw
  yesterday, plus a `1 / 2` badge and a "Call … in" button for the free seat.

## [1.34.0] — 2026-11-02 · schema 19

**"Set up your clinic" now keeps the answers it asks for.**

The first screen every clinic sees was three steps of questions and three ways of
losing the replies: the clinic's phone and the doctor's phone were the same field,
the hours and the follow-up window were collected and dropped by the database, and a
fee that could not be read quietly became ₹500.

| Change | File | Why |
| --- | --- | --- |
| clinic phone and doctor phone are **two fields**, judged by **two rules** | `onboarding.mjs`, `Onboarding.jsx` | both steps bound `form.phone`; the last edit won and the clinic was created with the doctor's mobile as its contact number |
| hours, days off, sessions, GSTIN, follow-up window, doctor's registration are **written** | `schema.sql` (§19), `schema-tests.sql` | `create_clinic()` inserted the name, type, phone, email, address, two fees and the slot length — and nothing else; a clinic set up as 10:00–19:00, Sunday closed, was created at 09:00–20:00, open every day |
| every step validates **before** it advances | `onboarding.mjs`, `Onboarding.jsx` | only a name and a doctor's name were checked, at the last click, which then jumped the person backwards |
| a bad fee is an **error on the field**, not a silent default | `onboarding.mjs` | `try { moneyToPaise } catch { keep defaults }` meant "abc" charged ₹500 |
| a **review** step, and the draft **survives a reload** | `Onboarding.jsx`, `onboarding.mjs` | there was no summary before the button that creates a clinic, and a reload lost a half-filled address |
| "You can change all of this later", naming where | `Onboarding.jsx` | a first-run screen should not read as a contract |

- **The bug, precisely.** `form.phone` was bound in step 1 as the clinic's contact and
  in step 2 as the doctor's own number. Whichever was typed last reached
  `create_clinic()`, and the other was gone — so a clinic that typed its landline and
  then the doctor's mobile was created with the mobile as the front-desk number. The
  form now carries `clinic_phone` and `doctor_phone`, and the RPC puts each on the row
  it belongs to. They are also not the same *kind* of number: the clinic may be a
  landline (`022 4000 1200`, an STD code a patient can dial), while the doctor's must
  be a mobile (`6–9…`), because that is where a recall message goes.
- **A new schema release, and why it was not avoidable.** The set-up screen has always
  sent `open_time`, `close_time`, `follow_up_days`, `sessions`, `closed_weekdays`,
  `gstin`, `registration_no` and the doctor's day window. `create_clinic()` read none
  of them, so every clinic in the product started on the defaults regardless of what
  was typed — silently, because the created clinic looked fine. A client-side second
  write would have left a window in which the clinic exists with wrong hours, and
  would not have fixed the doctor's row at all. Schema 19 therefore replaces one
  function body: no column added, no default changed, every new key optional.
- **Backwards compatibility is the contract.** Every value is checked against the
  constraint that already governs its column — times by shape, `slot_minutes` against
  the seven allowed lengths, `follow_up_days` clamped to the column's 3–45 (it is
  *not* the 0–180 the original column carried before schema 12), fees inside
  0–99,999,999, weekdays to 0–6, sessions through `sessions_valid()` — and anything
  that does not fit falls back to the pre-v1.34.0 default. A payload with only a name
  creates exactly the clinic it created before, which is the case the older clients
  in the field will keep sending. `SUITE M` in `supabase/schema-tests.sql` pins all
  four cases: the full payload, the doctor's row, the name-only payload, and a
  deliberately unreadable one.
- **Verified against a real database.** The four `SUITE M` cases were run on
  PostgreSQL 17 with an `auth` stub (`auth.uid()`, `auth.jwt()`, `request.jwt.claims`
  as Supabase provides them): the whole schema applies cleanly, `app_schema_version()`
  reads 19, and a clinic created with 10:00–19:00, Sunday and Saturday closed, a
  21-day follow-up and a 20-minute slot reads back with every one of those values on
  the clinic row and the doctor's own phone, registration number, hours and fees on
  the staff row. §19 carries the version guard every earlier migration has, so
  re-applying the whole file on a database already at 19 skips it cleanly, and the
  file stays **one transaction** — a paste that fails half-way leaves nothing
  behind (the property `tests/schema.test.mjs` asserts).
- **The rules moved out of the page.** `src/lib/onboarding.mjs` holds the form's blank
  shape, the three validators, the two payload builders, the review rows and the draft
  (22 tests, `tests/onboarding.test.mjs`). Two of its tests are ratchets: the payload's
  key list must be a subset of what `create_clinic()` reads, and the SQL's follow-up
  clamp must equal `FOLLOW_UP_MIN_DAYS`/`FOLLOW_UP_MAX_DAYS` from `hours.mjs` — the
  same mirror-and-authority check that caught the plan prices being 10× too high in
  v1.28.0.
- **Smaller, in the same spirit.** The day's span (`open_time`/`close_time`) is derived
  from the sessions, so the legacy pair every pre-schema-12 screen still reads always
  describes the whole day; a second session is validated by `validateSessions()` — the
  function the Settings screen uses — so an overlap or a ten-minute session is caught
  here in the same words; the resume step is computed in the `useState` initialiser
  rather than an effect, so the first paint is already the right step; and the review
  body is a `ReviewStep` component so it can be rendered on its own (proved by an SSR
  smoke that renders all four steps and fails on a stray `undefined`, `NaN` or
  `[object Object]` in the text).
- **No change** to any other screen, to the RPC's signature, or to the client's
  `store.createClinic({ clinic, owner })` contract — only what travels inside the two
  jsonb payloads, which the function treats as optional.

## [1.33.0] — 2026-11-02 · schema 18

**Nine requests → one plan, and the first two shipped.**

`docs/PLAN-v1.33.md` turns the batch into eight releases, lowest risk first, each
ending with the full gate set: the follow-ups recall diagnosis, empty drug lines,
two patients in the room, a payment recorded once, owner-only invoice cancellation,
patient registration, and branches (which needs a schema release and three decisions
from the owner). This release is the plan plus its first item.

| Change | File | Why |
| --- | --- | --- |
| the **links** scroll, the rest is pinned | `styles.css`, `AppLayout.jsx` | `.sidebar` was a `100dvh` flex column with **no overflow**, so on a 1280×720 laptop the last links and the account row fell off the bottom and could not be reached |
| **Sign out** beside the account row | `AppLayout.jsx` | signing out existed only in Settings → My account and the mobile drawer; a shared front-desk machine had no way out of the sidebar |

- **The bug, precisely.** A flex child refuses to shrink below its content height
  unless it is told it may, so the column silently overflowed the viewport instead of
  scrolling. `.sidebar-scroll` wraps only the nav groups and carries
  `flex: 1 1 auto; min-height: 0; overflow-y: auto; overscroll-behavior: contain;
  scrollbar-gutter: stable` — the gutter so the labels do not shift when the scrollbar
  appears, and `contain` so scrolling the menu never scrolls the page behind it. The
  brand stays at the top, `.sidebar-foot` (plan card, account row) is `flex: 0 0 auto`
  at the bottom, and `.sidebar` itself is `overflow: hidden` so nothing can leak past
  the edge. The mobile drawer renders the same fragment, so both paths agree.
- **One way out, two doors.** `handleSignOut()` replaces the drawer's inline lambda and
  is used by both the drawer and the new sidebar icon button: one call to `signOut()`,
  one `navigate('/')`, a `signingOut` guard so a double click cannot sign out twice,
  `aria-label`/`title` for keyboard and screen-reader users, `disabled` while it runs,
  and **absent** in a demo workspace rather than dead.
- **Six new tests** (`tests/sidebar-nav.test.mjs`): the sidebar does not scroll and the
  links do, with `min-height: 0` present; the foot is outside the scroller and cannot
  shrink; all twelve destinations are still inside the region (the wrapper dropped
  none); sign-out is one implementation used by two controls, with the guard,
  the configured gate and the accessible name; and the drawer still carries its own.
- **Proved by rendering, not only by reading.** A shell smoke (kept at
  `tools/nav-smoke/`, not shipped) server-renders `<AppLayout>` inside the real store
  and auth providers: the scroll region is in the markup, all twelve destinations
  render inside it, and the sign-out control is **absent** in the demo build and
  **present** when a session is stubbed — the two runs differ exactly as they should.
- 600 tests across 34 suites, build clean, `check:pages` ✓, `check:contributing` 28/28,
  security suite ✓.

## [1.32.0] — 2026-11-02 · schema 18

**Architecture plan, step 5 sub-release 2 of 4: the licence composition leaves the
provider.**

`license.mjs` already decided what a subscription *means* — `licenseState`,
`canWrite`, `seatUsage`, `billingPeriod`, `extendPeriod`, all pure and all tested.
What sat inside `StoreProvider` was the composition around it: whose answer wins,
which writes are refused, and the row a demo click writes.

| File | Lines | Holds |
| --- | --- | --- |
| `src/lib/licensing-adapter.js` | **new** 121 | `resolveLicense`, `seatUsageCounts`, `writeGate`, `assertCanWrite`, `assertPlanIsLocal`, `demoPlanChange`, `demoRenewal`, `demoTrial` |
| `src/lib/store.jsx` | 999 → **981** | calls those once each, and passes the clock nowhere it does not need one |

- **Three restated rules became three named functions.** Every write path funnelled
  through `assertWritable`, every plan action restated "Central owns the plan", and
  the seat counts were three inline `filter`s. Now `assertCanWrite`,
  `assertPlanIsLocal` (applied at exactly three call sites, and a test counts them)
  and `seatUsageCounts`.
- **Two facts that were one expression.** `writeGate({ mode, license })` returns
  `{ writable, readOnly }` because the app has always had both: what a screen shows
  and what a write path enforces. They differ in exactly one case — a **demo**
  workspace shows itself writable (there is no server to refuse it) while its own
  lapsed sandbox trial still blocks the write. That was two different expressions on
  adjacent lines; it is now one function and a paragraph saying why. Collapsing them
  would either grey out every demo button or let a lapsed demo keep writing.
- **Central's silence is read-only, not free.** `resolveLicense()` holds the rule that
  a configured Central outranks the clinic's own row — a plan the clinic can write is
  a plan it can award itself — and that "Central has not answered yet" reads as
  `read_only` on the fallback plan. That row is one frozen constant, and the resolver
  hands back a fresh licence each call so no caller can mutate the shared one.
- **The demo arithmetic is named.** `demoPlanChange` (a plan starts now, ends one
  billing period later), `demoRenewal` — a payment buys the subscription's own term,
  twelve months on a yearly plan, never the hard-coded 30 days that once made a yearly
  clinic look broken — and `demoTrial` (the default plan, fourteen days out, keeping
  the row it was given). All three take `now`, so all three are deterministic.
- **The refusal sentences have one home.** `WRITE_BLOCKED_MESSAGE` moved here;
  `CENTRAL_MANAGED_MESSAGE` is imported and re-exported from `central-sync.mjs`
  rather than retyped, and a test fails if the sentence is ever copied.
- **Thirteen new tests** (`tests/licensing-adapter.test.mjs`): whose answer wins with
  Central on, off and silent; the seat split, including that only `active: false`
  hides a seat; the write gate across six statuses in both modes, including the demo
  divergence; both refusals; the three demo rows, including the yearly-renewal
  arithmetic and a nonsense term falling back to the plan's period. Plus the ratchet:
  `store.jsx` under 990 lines, no `licenseState`/`canWrite`/`billingPeriod`/
  `extendPeriod` call left in it, and the adapter importing neither React, Supabase
  nor the store.
- **One test repointed, not weakened.** `tests/subscription.test.mjs` asserted the
  renewal arithmetic lived in `store.jsx`; it now asserts it in the adapter, keeps the
  hard-coded-30-days guard on **both** files, and adds that the provider delegates
  (`demoRenewal(...)`) instead of growing a second period calculation.
- **A shipped defect this release also fixes.** Bumping the version with a shell
  rewrite truncated `package-lock.json` to zero bytes, and it was committed that way:
  every gate stayed green because the suite needs no dependencies to run, but
  `npm ci` refuses to install without a lock, so a fresh clone could not build. The
  lock is restored from v1.31.0 with the version bumped as text, and two tests now
  hold the line — the lock must parse, be a real lock, agree on the version with
  `package.json` and lock every declared dependency, and `version.js` must agree too.
  Found by the clean-clone verification, which is exactly what it is for.
- **No behaviour change and no API change.** `useStore()` returns the same keys; the
  licence, its seats, `writable` and all three plan actions behave as before.
  594 tests across 33 suites, build clean, `check:pages` ✓, `check:contributing`
  28/28, security suite ✓, and the provider smoke (demo build, no Supabase project)
  still renders with `writable:true · seats:3`.

## [1.31.0] — 2026-11-02 · schema 18

**Architecture plan, step 5 sub-release 1 of 4: the outbox and the cache leave the
provider.**

`store.jsx` was 1,031 lines with thirteen imports. `offline.js` already held the
queue itself — keys, TTL, `enqueue`, `backoffMs`, `classifySyncError`, the pure
`replayOutbox` — but the three parts that touch React and Supabase were written
inline inside `StoreProvider`, and nothing could reach them: not a unit test, not a
fake database, not a private-mode browser.

| File | Lines | Holds |
| --- | --- | --- |
| `src/lib/offline-queue.js` | **new** | `FLUSH_INTERVAL_MS`, `flushGuard`, `syncStateAfterFlush`, `supabaseOutboxDb(client)` |
| `src/lib/offline-cache.js` | **new** | the demo snapshot, `mirrorState`, `mergeRemoteRow`, `clearDemoSnapshot` |
| `src/lib/store.jsx` | 1,031 → **999** | the provider, now composing those decisions |

- **The four guards became a nameable answer.** `flushGuard({ mode, userId, online,
  flushing, queued })` returns `{ skip, reason, state }` — `not-live`, `in-flight`,
  `offline`, `nothing-queued` — so the sync pill's value travels with the decision
  instead of being a side effect of an early return, and the two guards that must
  *not* touch the pill return no state at all. `syncStateAfterFlush({ stopped })`
  keeps the distinction the person reading the screen cares about: a `retry`
  verdict is *offline*, anything else is *error*.
- **The adapter is injected, not imported.** `supabaseOutboxDb(client)` is the code
  that was inline, moved verbatim, with the client as a parameter — so `selectOne`'s
  id-or-`client_id` lookup, `PGRST116` read as "not there yet", the throw-on-refusal
  of `insert`/`update` and the idempotent `remove` are all now testable with a fake
  PostgREST that records the calls it receives.
- **A regression the build cannot see, caught before release.** Building the
  adapter in a `useMemo` looked harmless; a demo workspace has **no Supabase client
  at all** (`supabase` is `null` when no keys are configured), so the first render of
  the demo build threw. The provider smoke at `tools/store-provider-smoke/` renders
  `<StoreProvider>` with no keys and fails on exactly that; the adapter is now built
  only when a client exists, and a test holds it. Proved by mutation: restoring the
  eager version crashes the smoke, restoring the guard passes it.
- **The demo key is named once.** The reset button in Settings spelled
  `'myclinic.demo.v1'` itself; it now calls `clearDemoSnapshot()`, so the key, its
  read-validate rule (*a snapshot without a clinic is no snapshot*) and its
  private-mode tolerance have one home.
- **Nineteen new tests** (`tests/offline-queue.test.mjs`, `tests/offline-cache-mirrors.test.mjs` —
  *not* `offline-cache.test.mjs`, which has held the cache-TTL suite since v1.19.1; the name
  collision was caught before commit, so no test was lost):
  the guard truth table, the pill's transitions, the adapter against a recording fake
  (by id, by client id, no rows, refusal, idempotent delete, and no client at all),
  the snapshot round-trip and its five unreadable shapes, the demo/quota failures,
  and the row merge — existing row, `client_id` match, unknown row to the front, input
  not mutated. Plus the ratchet: `store.jsx` under 1,000 lines, no insert or
  `PGRST116` handling left inline, `offline-queue.js` importing neither React nor
  Supabase nor the store.
- **No behaviour change and no API change.** `useStore()` returns the same keys; the
  flush reads the outbox once instead of twice (the guard now consumes the ops it
  checked), and the retry timer reads its interval from `FLUSH_INTERVAL_MS` instead of
  a literal `20000`. 579 tests across 32 suites, build clean, `check:pages` ✓,
  `check:contributing` 28/28, security suite ✓.

## [1.30.0] — 2026-11-02 · schema 18

**Architecture plan, step 4: `Settings.jsx` becomes eight tab components.**

969 lines, ten `{activeTab === …}` blocks interleaved with the page state, the two
save handlers and three modals. A change to the invoice footer and a change to the
sync card touched the same file, and every tab's markup sat between the clinic
form and the plan picker.

| File | Lines | Holds |
| --- | --- | --- |
| `src/pages/Settings.jsx` | **275** | tab list, shared form state, save + export actions, the eight panels |
| `settings/ClinicTab.jsx` | 198 | clinic profile, hours, days off, public booking |
| `settings/BillingTab.jsx` | 118 | GST, UPI handle and QR, receipt footer |
| `settings/PlanDataTab.jsx` | 112 | plan, seat meters, export/import, reset — with its two modals |
| `settings/AppearanceTab.jsx` | 107 | theme, accent, density |
| `settings/AboutTab.jsx` | 106 | build, schema, changelog, recent errors |
| `settings/AccountTab.jsx` | 66 | my details, password, sign out |
| `settings/BrandingTab.jsx` | 65 | the two logo uploads and the preview |
| `settings/SyncTab.jsx` | 62 | queue, conflicts, the way into sync centre |
| `settings/MiniStat.jsx` | 10 | the stat tile sync and about share |

- **Moves, not edits.** Every panel is the original block, verbatim: indentation,
  comments, copy, class names, conditionals. Verified rather than asserted — for
  all eight tabs the extracted markup is byte-for-byte the v1.29.0 block once
  whitespace is normalised, and server-rendering the whole page before and after
  produces the same 2,151 characters of text.
- **The page still owns the state.** `clinic`, `profile`, `prefs`, `saving`, the
  password fields, the theme and accent, the three modals' open flags and both save
  handlers stayed put; panels receive exactly the values they read and nothing else.
  `clinicState`, `canEdit`, `role`, the toast, the navigate hook and `useStore()` are
  resolved where they are used, so no tab is handed the whole store as a prop bag.
- **Nothing was dropped on the way out.** The split was generated from a scan of
  every page-level binding each block referenced; the two derivations a tab needs
  but cannot compute itself (`savedSlug`, `typedSlug → publicLink`, `slugPending`)
  were caught by that scan and are passed explicitly — a missing prop would have
  put the guessed booking link back.
- **Eight tabs, not ten.** The plan's step 4 said ten; `visibleTabs` has held eight
  ids since 1.26 (clinic, branding, billing, account, appearance, sync, about,
  plan), so eight components is the whole surface. The document is corrected.
- **`Settings.jsx` is 275 lines, not the planned 200.** The plan's own description
  of the finished page — "the tab list, the shared form state and the save actions"
  — is what remains, and `saveClinic` + `saveProfile` alone are 110 of those lines
  with their explanations. Reaching 200 would mean moving the save actions into a
  hook, which is a separate, reviewable change (and is noted as the next
  opportunity in `docs/ARCHITECTURE.md`).
- **Eight new tests** (`tests/settings-tabs.test.mjs`): every tab id has a panel and
  no panel exists without a tab; the tab order, the eight ids and the `'clinic'`
  default are unchanged; the four owner-only tabs are still inside `canEdit`; no
  panel imports the page back, imports from `src/pages` paths, or reads the store as
  a module singleton; `MiniStat` has one definition; no panel writes to the database
  except the plan switch it always made; and the ratchet — page under 300 lines,
  every panel under 200.
- **No behaviour change.** 560 tests pass, the build is clean, `check:pages` and
  `check:contributing` (28/28) are green, and the only test edited is
  `tests/booking-link.test.mjs`, which read the copy-booking-link markup out of
  `Settings.jsx` as text: two assertions now read `settings/ClinicTab.jsx`, and a
  third was added asserting the page passes `savedSlug` to the tab, so the property
  that test guards is stronger than before.

## [1.29.0] — 2026-11-09 · schema 18

**Architecture plan, step 3: `logic.mjs` split behind a re-export barrel.**

852 lines, 88 exports — money, dates, tokens, invoices, patients, the queue,
reporting, validation, CSV and the clinic defaults in one file, cohesive by
*language* rather than by *responsibility*. A date fix and an invoice fix sat in the
same file, and unrelated edits collided.

| Module | Lines | Holds |
| --- | --- | --- |
| `money.mjs` | 123 | paise in, paise out; formatting, words, payments, `sumBy` |
| `dates.mjs` | 116 | the clinic's local day, months, ages, slot times |
| `text.mjs` | 33 | initials, title case, ordinals, slugs |
| `ids.mjs` | 36 | patient codes, invoice and prescription numbers, `nextId` |
| `appointments.mjs` | 66 | status vocabulary, slot generation, the day's list |
| `invoicing.mjs` | 86 | lines, totals, status, balance, outstanding, visit fee |
| `patients.mjs` | 63 | history, frequency, recalls |
| `queue.mjs` | 112 | token numbers, waits, the per-doctor board |
| `reporting.mjs` | 126 | month totals, series, performance tables |
| `validation.mjs` | 47 | the guards that stop a bad row before Postgres does |
| `constants.mjs` | 141 | clinic vocabulary and new-workspace defaults |
| `csv.mjs` | 31 | CSV export and the download shim |
| **`logic.mjs`** | **26** | **re-exports all 88 names — nothing else** |

- **The move is invisible.** `logic.mjs` re-exports every name from the same module,
  so no call site changed and no existing test was edited — including the two
  screens and the store that import it by name.
- **Seven tests hold the split** (`tests/logic-modules.test.mjs`): every re-export is
  the *identical object*, not a copy (`barrel.formatMoney === money.formatMoney`);
  the public surface is still exactly 88 names; the private helpers of
  `amountInWords` (`trim`, `ONES`, `TENS`, the rupee-group walkers) stayed private;
  no part imports the barrel, so the split cannot become a cycle; the modules sit in
  one dependency direction (`money → dates → … → reporting`); no part exceeds 200
  lines and the barrel must stay under 60 — a ratchet against the file growing back.
- One test was repointed, not weakened: the RBAC suite read `logic.mjs` for
  `canSeeConsultations = true`, which now lives in `reporting.mjs`.

**552 tests / 28 suites**, 28/28 contributing checks, 0 warnings. The library is now
**43 modules, 21 of them pure leaves** (no imports at all).

## [1.28.0] — 2026-11-09 · schema 18

**Architecture plan, step 2: the client mirror is pinned to the SQL authority —
and it caught real drift on its first run.**

Every rule in this app exists twice on purpose: Postgres decides, `src/lib` mirrors
so the UI never offers what the server would refuse. Nothing tested the pair, so a
change on one side was silent on the other.

- **`tests/schema-parity.test.mjs`** reads `supabase/schema.sql` as text and compares
  it with the client vocabulary — no network, no Postgres, no new dependency:
  - `plan_seat_limit()` ↔ `PLAN_LIMITS` (caps per plan and per seat kind, including
    `null` = unlimited)
  - `plan_price_paise()` ↔ `PLAN_PRICE_PAISE` and `planPrice(plan, { interval })`
    (monthly **and** the 20 % yearly figure)
  - both `check (plan in (…))` constraints ↔ `PLAN_IDS`, and the column default ↔
    `DEFAULT_PLAN`
  - `clinic_subscriptions.status` ↔ the `LicenseStatus` typedef in `license.mjs`
  - a guard that the two functions still exist, so a rename cannot make every
    comparison pass vacuously

- **It found drift immediately.** `plan_price_paise()` quoted the yearly price at
  **ten times** the value the mirror computes:

  | Plan | Monthly | Yearly (mirror) | Yearly (SQL, before) |
  | --- | --- | --- | --- |
  | Solo | ₹999 | ₹9,590.40 | **₹95,904** |
  | Growth | ₹2,499 | ₹23,990.40 | **₹239,904** |
  | Multi-clinic | ₹5,999 | ₹57,590.40 | **₹575,904** |

  Nothing in `schema.sql` calls that function, so no invoice was ever wrong — which
  is exactly why nobody noticed, and exactly why the authority must not disagree
  with its mirror. The three constants are corrected; because the function is
  defined with `create or replace`, reapplying that block on an existing project
  replaces it in place (no data is touched, no column changes).

- **Proved to bite, not just to pass.** Mutating Growth's doctor cap from 5 to 6 in
  SQL fails the suite with *"PLAN_LIMITS in src/lib/plans.mjs has drifted from
  plan_seat_limit() in schema.sql"*. Reverted, green again.

**545 tests / 27 suites**, 28/28 contributing checks, 0 warnings.

**To pick up the SQL fix on an existing project:** re-run the licensing block of
`schema.sql` in the Supabase SQL editor (it is `create or replace`, so it is safe to
re-run); the app does not depend on it.

## [1.27.0] — 2026-11-09 · schema 18

**Architecture plan, step 1: one source for the plan vocabulary.**

Before this release the three plan ids were written down in eight files:

| File | What it kept |
| --- | --- |
| `lib/license.mjs` | caps, order, price table, seat-message names |
| `lib/logic.mjs` | the marketing catalogue (names, prices, taglines, features) |
| `lib/central-sync.mjs` | Central tier → plan |
| `lib/store.jsx` | two fallbacks (`'growth'`, `'solo'`) |
| `components/AppLayout.jsx` | the sidebar label, as a nested ternary |
| `pages/Settings.jsx` | plan name, price and both seat caps, as ternaries |
| `pages/Subscription.jsx` | its own `PLAN_BLURB` map |
| `pages/Team.jsx` | the seat line, as a ternary |
| `pages/Landing.jsx` | `plan.id === 'chain'` for the sales-led plan |

Adding a fourth plan was a nine-file edit, and a missed file showed itself as a
price on one screen disagreeing with the cap on the next.

- **`src/lib/plans.mjs`** now owns the vocabulary: `PLAN_IDS`, `PLAN_LIMITS`,
  `PLAN_PRICE_PAISE`, `PLAN_LABEL`, `PLAN_SIDEBAR_LABEL`, `PLAN_BLURB`,
  `PLAN_SEATS`, the `PLANS` catalogue and `CENTRAL_TIER_TO_PLAN`, plus the lookups
  that replace the ternaries — `planId()`, `planLabel()`, `planSidebarLabel()`,
  `planLimits()`, `planRow()`, `planPrice()`, `planForTier()`, `planNeedsSales()`.
  `DEFAULT_PLAN` is the middle plan (unknown input); `FALLBACK_PLAN` is the
  smallest (a licence failure must never read as an upgrade).
- **Public surfaces unchanged.** `license.mjs` re-exports `PLAN_LIMITS` /
  `PLAN_ORDER` / `planPrice`, `logic.mjs` re-exports `PLANS`, and
  `central-sync.mjs` re-exports `CENTRAL_TIER_TO_PLAN` — every existing import
  still resolves to the same object, so no call site and no test had to move.
- **Two intentional differences, both named.** A quoted plan id can no longer
  appear outside `plans.mjs` (enforced by a test that scans `src/`), and the seat
  message reads *"1 doctor seat … 5 doctor seats"* instead of *"1 doctors seat"*
  (the count now agrees with the noun; one existing assertion updated).
- **9 new tests** (`tests/plans.test.mjs`): order and defaults, catalogue-vs-map
  agreement, normalisation of unknown input, monthly/yearly pricing and the `null`
  for a plan not on sale, the sales-led plan, tier translation, the re-exported
  names, and the licence rules behaving exactly as before the move.

The database is still the authority for caps and prices; `plans.mjs` is its
mirror. **Step 2** (`tests/schema-parity.test.mjs`) pins the two together.

**538 tests / 26 suites**, 28/28 contributing checks, 0 warnings.

## [1.26.1] — 2026-11-09 · schema 18

**`docs/ARCHITECTURE.md`: the design, measured, with the debt written down.**

No application code changed in this release. The new document records:

- **The shape**: a functional core with an imperative shell — 30 modules under
  `src/lib`, **17 of which import nothing**; one class in the app
  (`ErrorBoundary`, because React requires it); the dependency arrow points down
  only (`grep 'import .*components/' src/lib` returns nothing); Postgres is the
  authority and the client is its mirror.
- **The SOLID scorecard**, graded in the functional translation of each letter
  because there are no interfaces or hierarchies to substitute into:

  | Principle | Grade | The measurement behind it |
  | --- | --- | --- |
  | Single Responsibility | C+ | pure leaves vs `store.jsx` 1,030 lines, `Settings.jsx` 965 / 10 tabs, `logic.mjs` 88 exports |
  | Open/Closed | B− | 2 `switch` statements in all of `src/`; a new refusal code = 2 files, a new plan = 8 files + `schema.sql` |
  | Liskov | n/a → B | no hierarchies; one silent widening (`PLAN_LIMITS[plan] ?? growth`) |
  | Interface Segregation | C | 32 files call `useStore()`, which spreads `...state` and publishes 30+ keys |
  | Dependency Inversion | A− | 3 files import the Supabase client; `central-sync.mjs` takes `fetch`/`storage`/`now` |

- **The honest failures**: the store god object; the plan vocabulary in eight
  files; every business rule duplicated between JavaScript and SQL with nothing
  testing the pair; `logic.mjs` as a "utils" gravity well.
- **The DIP lesson from 1.25.1**, stated as a rule: *injection without a default,
  and without a test through the real boundary, is an incompleteness — not a
  virtue.*
- **A five-step refactor plan ordered lowest risk first**, one release each:
  1. `src/lib/plans.mjs` — one source for the plan vocabulary (v1.27.0)
  2. `tests/schema-parity.test.mjs` — fail when the JS mirror and the SQL
     authority disagree (v1.28.0)
  3. `logic.mjs` split behind a re-export barrel, no call site touched (v1.29.0)
  4. `Settings.jsx` split into its ten tabs (v1.30.0)
  5. `store.jsx` split by capability in four sub-releases, ending with
     `DataContext` + `ActionsContext` + selector hooks (v1.31.0+)

  Each step lists its acceptance check, its blast radius and its rollback. The
  standing rules for all five: no new dependency, no public API change, no
  behaviour change, no test deleted, version bumped in lockstep.

**529 tests / 25 suites**, 28/28 contributing checks, 0 warnings.

## [1.26.0] — 2026-11-09 · schema 18

**One ending for every visit, and three things taken off the screens they were
cluttering.**

### The visit flows token → consultation → prescription → invoice → follow-up

The audit, before the change — the same save, five different endings:

| Saved from | What happened |
| --- | --- |
| Dashboard | “Chart updated. Billing is one tap away.” — while the invoice that save had just raised was hidden behind Billing → the invoice |
| Token queue | nothing at all |
| Appointments | nothing at all |
| Consultations list | jumped to the invoice, skipping the prescription slip the patient was waiting for |
| Patient chart | same jump to the invoice |

- **`src/lib/visit-flow.mjs`** (pure, 12 tests) holds the five steps and answers
  the two questions those screens were each guessing at: *where is this visit*
  (`visitFlowState`) and *what is the next step* (`visitNextActions`). A visit is
  complete when the patient has a slip, a bill and a return date — not when the
  note was saved.
- **`VisitNextSteps`** is the one ending, mounted once in all five places: a chip
  row (Token ✓ · Consultation ✓ · Prescription · Invoice · Follow-up), a summary
  of the chart, the invoice and the follow-up, and a footer that offers only what
  is missing — **Collect ₹x**, **Print slip**, **Follow-up 19 Nov**. The first
  entry is the primary button, in the order the counter works: money, then the
  slip, then the return date.
- **No duplicate bills from the queue.** “Bill” was unconditional on every
  completed token, so a second tap after “Save & bill” raised a second invoice for
  the same visit. `invoiceForVisit()` matches on `appointment_id` first, then on
  *this patient, that day*, never on a voided invoice — so the button now reads
  **Collect ₹x** and opens the payment sheet on the bill that already exists, and
  only says **Bill** when nothing has been raised.
- **The follow-up is one tap:** prefilled with the date the doctor wrote down (or
  the clinic's `follow_up_days`), the same doctor, and a reason taken from the
  diagnosis.

### Off the screens

- **Settings → Plan & data:** the link to `#/setup` is gone. The setup guide is a
  developer page; the owner-facing tab no longer advertises it. (The one remaining
  link lives in *My account* and only renders in an unconfigured build, where it
  is the only useful thing on the card.)
- **Dashboard:** the **Day close** button is gone from the header. Day close keeps
  its sidebar entry and its screen for the role that holds `day:close`; it just no
  longer competes with *Issue token* on the home screen.
- **Subscription:** the **Central Auto-Sync** diagnostics card is no longer
  mounted. The component, its probe and its tests stay in the tree — it is the
  owner's debugging surface, not something a clinic should meet on the billing
  page.

**529 tests / 25 suites**, 28/28 contributing checks, 0 warnings.

## [1.25.2] — 2026-11-09 · schema 18

**The Cloudflare deploy never started.** The build was green; the deploy command
was not.

```
19:26:09  [plugin myclinic:scoped-obfuscation] obfuscated: license.mjs, central-sync.mjs
19:26:09  Success: Build command completed
19:26:09  Executing user deploy command: npx wrangler deploy
19:26:21  ✘ [ERROR] Error parsing file: /opt/buildhome/repo/vite.config.js
19:26:21  Failed: error occurred while running deploy command
```

- **What was wrong.** Nothing in `vite.config.js` — it is valid ESM and `vite
  build` consumes it happily. With no wrangler configuration present, `wrangler
  deploy` cannot tell what it is deploying, so it falls back to *framework
  detection*: it bundles `vite.config.js` with esbuild to read it. That follows
  the config's `javascript-obfuscator` import into Vite's own rolldown graph,
  which dynamically reaches for two optional peers this project deliberately does
  not install (`esbuild`, `@vitejs/devtools/config`). The resolution failure is
  reported as **"Error parsing file"** — which reads like a syntax error in a
  file that is fine, and sends you looking in the wrong place.

  Reproduced locally with the same wrangler 4.158.0 against this repo: the same
  message, and `esbuild --bundle vite.config.js` names the two unresolved peers.

- **The fix.** `wrangler.jsonc` at the repository root declares
  `assets.directory: "./dist"` and **no `main`**, so there is no Worker script to
  detect and nothing to bundle. Verified with `wrangler deploy --dry-run`:
  `✨ Read 31 files from the assets directory /home/user/myclinic/dist`,
  `Total Upload: 0.32 KiB` — assets only. `not_found_handling` is deliberately
  `none`: hash routing means the server is only ever asked for `/` and real
  files, and an SPA fallback would answer `200` + `index.html` for a missing
  hashed chunk, turning a broken deploy into a white screen.

- **Cache policy travels with the files.** `public/_headers` ships in the build,
  so Workers, Pages and Netlify alike serve `index.html` and `sw.js` with
  `no-cache, must-revalidate` and `/assets/*` as
  `public, max-age=31536000, immutable`. A CDN-cached `sw.js` pins the whole
  clinic to an old bundle for the TTL — the deploy reports success and the app
  behaves stale, which is the worst failure shape there is.

- **Tests.** Three cases in `tests/deploy-config.test.mjs` read the deploy config
  from disk: `assets.directory` is `./dist`, no `main`, `not_found_handling` is
  `none`, and `_headers` keeps the worker and the shell uncached. Detection
  cannot come back by accident. **517 tests.**

- **Deploying elsewhere changes the origin** — and `p_origin` is part of the
  licence check. If this build is served from `https://<name>.<subdomain>.workers.dev`
  or a custom domain rather than `https://rajeshlande.github.io`, the Central
  subscription rows must carry that new origin **before** clients open it, and
  the new origin must be added to Supabase → Authentication → URL Configuration
  (Site URL + Redirect URLs), or confirmation and reset links bounce. A refusal
  deletes the sealed lease in the same call; there is no grace on a refusal.

## [1.25.1] — 2026-11-09 · schema 18

**The client never called Central. One missing dependency injection.**

- **What was wrong.** `syncCentralSubscription()` took `fetch` as an injected
  dependency so tests could run without a network — and no caller in the app ever
  passed one. `src/lib/central-sync.mjs` threw `no fetch` before opening a socket,
  the `catch` around it relabelled that build fault as "could not be reached", and
  the client fell into the offline branch. The central project has therefore
  received **zero** requests since the feature shipped: no `activated_machines`
  row, no `last_heartbeat`, nothing to show but *Awaiting Connect*. The published
  bundle, the key, the origin and CORS were all correct the whole time.

  Proof, against a scratch copy of the 1.25.0 module with `globalThis.fetch`
  stubbed: `code: offline`, `offline: true`, reason *"Central Auto-Sync could not
  be reached…"*, and **0 HTTP requests made**. Against the fixed module, the same
  call: `code: ACTIVE`, **1 request**. Both runs are in the release notes below.

- **The fix.** Both `syncCentralSubscription()` and `probeCentralReadiness()` now
  resolve their fetch as: the injected `fetchImpl` if given, else
  `globalThis.fetch`, else nothing. Every other injected dependency (`storage`,
  `now`) is untouched, as are the 8 s `AbortController` timeout, `mode:'cors'`,
  `credentials:'omit'` and `centralHeaders()` — `apikey` only, `Authorization:
  Bearer` only for a legacy `eyJ…` anon key, never a session JWT. No second
  Supabase client, no sealed-lease change: `CENTRAL_SEAL_FIELDS` and the v2 seal
  are exactly as they were.

- **A build fault can no longer masquerade as an outage.** No fetch anywhere →
  code `FETCH_UNAVAILABLE` and *"This build cannot make HTTP requests…"*, shown on
  the diagnostic card in red with its own sentence. Anything else thrown from the
  call → `CLIENT_ERROR`. The offline / `OFFLINE_GRACE` branch is now reachable
  only for a real transport failure: a `TypeError` from `fetch`, our own abort, or
  a 5xx. A build fault never reads the sealed lease and never says "could not be
  reached".

- **The card renders refusals verbatim.** Central's `code` and `reason` are
  printed as they arrive, `match_mode` when present, plus one explanatory sentence
  per code — `SUBSCRIPTION_NOT_FOUND`, `ORIGIN_MISMATCH`, `SEAT_LIMIT_REACHED`,
  `SUBSCRIPTION_PAUSED`, `SUBSCRIPTION_EXPIRED`, `RATE_LIMITED`, `INVALID_EMAIL`,
  `INVALID_ORIGIN`, `MISSING_IDENTITY`, `FETCH_UNAVAILABLE` — and the existing
  sentence about which pair (owner email + origin) Central compares against its
  pinned row.

- **Six regression tests, written the way the browser runs.** The old suite always
  injected a fake fetch, which is exactly why it could not see that the app
  injected none. The new ones go through `globalThis.fetch` and assert: one POST to
  `${url}/rest/v1/rpc/sync_clinic_subscription` with the central `apikey` and the
  `{p_email, p_origin, p_device_id}` body, a sealed cache entry and a mirror row on
  an allowed answer; the same for the probe with the health-check body and
  `schemaVersion`; `FETCH_UNAVAILABLE` (never `offline`, never `OFFLINE_GRACE`)
  when no fetch exists anywhere — including with a valid sealed lease on disk; and
  that a real `TypeError` and a real abort still reach the outage branch while a
  generic error becomes `CLIENT_ERROR`.

- 514 tests, 28/28 contribution rules, build, Pages check and `test:security`
  clean. No schema change, no new secret, no new dependency.

## [1.25.0] — 2026-11-09 · schema 18

**Central Auto-Sync is now observable from the client.** Every clinic showed
*Awaiting Connect* on the central dashboard, and nothing in myClinic said why.

- **Why Central could not say.** `public.sync_clinic_subscription()` inserts an
  `activated_machines` row only on the fully allowed path; every refusal
  (`SUBSCRIPTION_NOT_FOUND`, `ORIGIN_MISMATCH`, `RATE_LIMITED`,
  `SEAT_LIMIT_REACHED`, `SUBSCRIPTION_INACTIVE`) returns before it, and no attempt
  log exists. "The client never called", "the client called and was refused" and
  "this build has no central project" are the same picture there. The central
  project is unchanged; the client now reports itself.

- **What was ruled out, on the deployed site** (all checks re-runnable):
  `https://rajeshlande.github.io/myClinic/assets/index-*.js` contains **both**
  environment values — `VITE_CENTRAL_SUPABASE_URL = https://inaqzvzfongngahxptzw.supabase.co`
  and a central `eyJ…` anon key whose `ref` claim is the same project — so
  `centralSyncConfig()` is `enabled: true` and the Variables *did* reach the
  build. The zero-side-effect probe against that project answers
  `{"ok":true,"sync_ready":true,"schema_version":2}`, and the CORS preflight for
  `Origin: https://rajeshlande.github.io` is allowed. Reachability, key type and
  the RPC all check out, which leaves the **pair** — the owner email and the
  origin Central has pinned — and the client had no way to say so.

- **The card.** Settings → Subscription (owners only) gains **Central Auto-Sync**:
  configured yes/no with the config's own reason, the central host, live or demo
  mode, the resolved owner email **masked, with the field that produced it**
  (owner row / clinic / billing / session), the origin, the device id (first eight
  characters), and the last attempt — timestamp, allowed/refused, `status`,
  `code`, match mode and the RPC's `reason` verbatim. Offline attempts say so and
  print the sealed lease's `expires_at` / `grace_until`.

- **Two buttons, two different questions.** *Sync now* calls the existing
  `syncCentralNow({ silent: false })`, prints the outcome inline and is disabled
  while a request is in flight. *Test Central connection* calls the new
  `probeCentralReadiness()`, which posts `{p_email:'', p_origin:'',
  p_device_id:'healthcheck'}` with the existing 8 s timeout and
  `credentials:'omit'`, and reports `{ok, syncReady, schemaVersion, httpStatus,
  error}`. It never writes to Central, and it is held for ten seconds — in the
  store, not only in the button — because Central rate-limits per IP. The card
  labels it as reachability, never as a licence.

- **One resolver, one vocabulary.** `resolveCentralIdentity()` replaces the
  inline chain and returns `{email, source}`; `centralStateFromResult()` replaces
  the inline state mapping so a refusal's `code` + `reason` reach the screen (and
  a test) intact. `maskEmail()`, `centralHostLabel()` and `readCentralDeviceId()`
  keep a render from minting a device id or leaking an address. No second status
  vocabulary was invented: `centralStatusLabel`, `centralMatchLabel` and
  `CENTRAL_STATUS_LABELS` are reused.

- **What did not change.** The seal: `CENTRAL_SEAL_FIELDS` is still exactly
  `allowed|status|tier|plan|expires_at|grace_until`, the version is still v2, and
  `started_at` / `match_mode` / `server_time` remain unsealed — a seal change
  would cost every deployed device its cached lease. Still no key in the repo, no
  second Supabase client, no session JWT leaving this project.

- 508 tests (10 new: the origin-pair rule, the identity order and its source, the
  mask, the host label, a refusal's code reaching `centralState`, the probe's exact
  body and headers — legacy `eyJ` key repeated as a bearer, modern
  `sb_publishable_` key not — plus the unconfigured, dead-network, 404 and
  wrong-body branches, and device-id reads that mint nothing). 28/28 contribution
  rules, build, Pages check and `test:security` clean. No schema change.

## [1.24.0] — 2026-11-02 · schema 18

**The subscription card says plan, start and end — and the licence authority is
gone.**

- **One card, three facts.** *Your subscription* used to lead with a price and a
  "valid until"; it now leads with what a clinic is actually asked for:

  ```
  Plan            Start date          End date
  Growth          01 Nov 2026         30 Nov 2026
  ```

  Start is `license.startsAt`, end is `license.endsAt`. The monthly/yearly toggle
  and the price are printed only when the clinic licenses itself — a centrally
  issued plan has commercial terms this build has no business quoting.

- **Where the start date comes from.** Central's answer carries `started_at`;
  `current_period_start` is accepted as the same fact under its table name. The
  chain is RPC answer → lease → sealed cache → local mirror row
  (`clinic_subscriptions.current_period_start`) → `licenseState().startsAt`, and
  five tests walk it end to end, including the offline fallback. **To light the
  start date up, the central RPC must return that column** — until it does, the
  card prints `—` rather than guessing.

- **`started_at` is deliberately outside the seal.** `CENTRAL_SEAL_FIELDS` still
  covers the six fields that decide whether a clinic may write. A start date
  grants nothing, and sealing it would mean bumping the seal version, which
  would cost every device its cached lease on upgrade for no security in return.
  `CENTRAL_UNSEALED_FIELDS` says so, and a test edits the date in the cache and
  asserts the lease stays usable.

- **A trial's start is derived, and only a trial's.** `trial_ends_at − 14 days`
  is exactly how `start_trial()` writes a trial, so that one date is arithmetic.
  Every other licence shows its stored start or `—`.

- **The separate "Managed centrally (Auto-Sync)" card is gone.** Match mode,
  last-sync time, the offline-grace date, the seal sentence and the error and
  offline banners now sit under the dates they describe. The schema version is
  no longer printed on this screen at all; the build number stays, because
  support asks for it.

- **The licence authority is removed from the client.** Deleted:
  `src/lib/authority.mjs`, `src/lib/authority-sync.mjs`, that panel and its
  store surface (`authority`, `authoritySync`, `syncAuthority`) and the boot
  phone-home, `scripts/check-public-key.mjs` with `npm run check:key`,
  `tests/authority.test.mjs` and `tests/public-key.test.mjs`, the
  `VITE_LICENSE_PUBLIC_KEY` / `VITE_LICENSE_ISSUER` plumbing in `.env.example`
  and both workflows (including the forty-line "did the key reach the bundle?"
  diagnostic), and `docs/LICENCE-AUTHORITY.md`, replaced by a shorter
  [`docs/SUBSCRIPTION.md`](docs/SUBSCRIPTION.md) that documents what actually
  exists.

- **What deliberately stays.** Schema 18's `authority_*` columns,
  `apply_authority_license()` (`service_role` only) and the rule that a bound
  clinic cannot renew, change plan or restart a trial locally. Dropping columns
  is a data-loss operation, so the columns stay until a migration says otherwise;
  the refusal they raise is now worded "managed centrally", and the Subscription
  screen explains that Central owns the plan. The `sync-clinic-license` Edge
  Function and `npm run deploy:function` remain for older deployments, with the
  script saying plainly that nothing in the app calls it any more.

- 498 tests (down 44 with the two deleted suites, up 5 for the contract window),
  28/28 contribution rules, build and Pages check clean. No schema change, no new
  secret, no function deploy.

## [1.23.1] — 2026-11-02 · schema 18

**Nothing new to learn; less code behind it.** A full sweep for unreachable code,
run over every export, import, local, context value, file and CSS class in the
project.

- **19 exports deleted, each proved unreferenced first.** The test was not "does
  it look used" but "how many places in `src/`, `tests/`, `scripts/`, `supabase/`
  and `docs/` name it" — one hit, the declaration, meant dead:
  `logic.{appointmentDateTime, queueForDate, detectConflicts, DEFAULT_DOCTOR,
  isOpenStatus}`, `messages.{MESSAGE_KINDS, BUILT_KINDS}`,
  `public-booking.{bookingIsValid, localToday}`, `rx-language.TIMINGS`,
  `schedule.rescheduleDraft`, `permissions.whoCan`, `offline.dequeue`,
  `health.GO_LIVE_CHECKLIST`, `store.STATE_TABLES`, `supabase.configError`,
  `AppointmentForm.sortedUpcoming`, `Charts.useMemoSafe`,
  `CollectPayment.METHOD_ICON`, `demo-data.demoIds`.

- **64 unused import bindings across 27 files**, found by blanking every `import …from`
  span and then counting the name in the rest of the file — a name that appears
  nowhere else is an import that was carrying nothing. The trimmer asserts after
  writing that no dropped name is still referenced, because the first version of
  it silently dropped a live one.

- **The store no longer exposes values nothing read.** `signOutCleanup`,
  `acceptInvite` (a second, unused copy of the invite-accept path — the mount
  effect still calls the `accept_invite` RPC) and `setLicenseStatus` are gone from
  the context, along with the raw `centralConfig`. `Appointments.jsx` loses a
  `weekDays` memo and `Consultations.jsx` a follow-up badge that was computed for
  every row and rendered in none.

- **`styles.css` loses 23 classes no element carries** — the print header
  (`rx-head`, `rx-doctor`, `rx-meta`, `rx-card`, `print-foot`), the old day board
  (`slot-chip`, `schedule-cell`), the sparkline chart (`chart-wrap`,
  `chart-body`, `sparkline`, `bar-track`), `skeleton`, `toolbar-actions`,
  `sheet-safe`, `card-foot`, `field-label`, `radio`, `filter-row`, `dues-pill`,
  `table-scroll`, `card-title`, `btn.pill`, `.med-schedule.otc` and their
  `@media` counterparts. Only selectors whose class string appears nowhere in
  `src/`, `index.html` or `public/sw.js` were touched, so no rule that can match
  an element was removed. `tone-*` was kept: it is built as `` `tone-${tone}` ``.

- **Two loose ends the sweep exposed.** `store.jsx` still imported
  `clearAllCache` from the sign-out path deleted above; sign-out clears the cache
  in `auth-context.jsx`, which was always the live path. `PatientDetail.jsx`
  computed an `age` nobody rendered.

- 542 tests pass, `npm run verify` is clean, no schema change, no secret, no
  function deploy. The two obfuscated modules (`central-sync.mjs`, `license.mjs`)
  and their public surface are untouched.

## [1.23.0] — 2026-11-02 · schema 18

**Keyless central subscription auto-sync, and two modules obfuscated.**

- **What changed for an operator.** A clinic's plan, seat limits, expiry and
  pause switch are now issued by `myClinicLicenseAuthority` (schema v2, RPC
  `public.sync_clinic_subscription`). There is no `LICENSE_KEY`, no RSA key pair
  and no Edge Function involved: the central project exposes ONE public RPC and
  the browser calls it directly.

  ```
  POST ${VITE_CENTRAL_SUPABASE_URL}/rest/v1/rpc/sync_clinic_subscription
  { "p_email": "<owner email, lowercase>", "p_origin": "<this origin>", "p_device_id": "<per-browser id>" }
  ```

- **Cross-project isolation, by construction.** No second `@supabase/supabase-js`
  client is created — a second client would attach *this* clinic's session JWT to
  *that* project's requests. The call is a raw `fetch` whose only credential is
  the central project's publishable key (`Authorization` repeats it only for a
  pre-`sb_publishable_` anon key). A `sb_secret_…` key, or a JWT decoding to
  `service_role`, disables the feature with an error rather than shipping.

- **Owner email for every seat.** A doctor or a receptionist sees the same
  licence as the owner because the email is resolved as owner row → clinic email
  → billing email → signed-in user. `url`-only licences work with an empty
  email, which is why that chain ends at `''` rather than throwing.

- **A sealed 7-day offline grace.** Each answer is stored with a SHA-256 seal
  over the pepper, clinic id, origin, email, device id and
  `allowed|status|tier|plan|expires_at|grace_until`. Editing the plan or the
  expiry in `localStorage` breaks the seal, and the cache is deleted — the clinic
  becomes read-only rather than upgrading itself. On a network failure the sealed
  lease is honoured only while *both* dates are in the future. On any refusal —
  `SUBSCRIPTION_PAUSED`, `SUBSCRIPTION_EXPIRED`, `SUBSCRIPTION_NOT_FOUND`,
  `SEAT_LIMIT_REACHED`, `ORIGIN_MISMATCH` — the cache is deleted immediately and
  the effective subscription becomes
  `{ status: 'expired', plan: 'solo', collection_ref: <code> }`: writes stop,
  charts and exports do not. Being plain about the seal: it is tamper-*evident*,
  not tamper-*proof* — the pepper ships in the bundle. The real enforcement stays
  in Postgres and in the central project.

- **Auto-sync on the moments that matter**: on boot (cache first, then Central),
  on `online`, on `visibilitychange` → visible, and every 30 minutes, each
  listener and the interval removed in the same effect that added it. Local
  self-service (`changePlan`, `renewSubscription`, `startTrial`) throws
  `This clinic subscription is managed centrally.` while Central is configured.

- **The Subscription screen** gains a *Managed centrally (Auto-Sync)* card —
  plan, status, match mode, valid-until, last sync, the refusal reason, and a
  **Sync now** button — and loses the local plan picker, payment dialog and trial
  restart while Central owns the licence.

- **Scoped build obfuscation.** A Vite post-transform obfuscates exactly
  `src/lib/central-sync.mjs` and `src/lib/license.mjs` (compact, control-flow
  flattening at 0.7, RC4 string array, split strings, numbers to expressions),
  and nothing else: not `node_modules`, not the React tree, not `medicines.mjs` or
  `drug-search.mjs`. It is a "do not hand a reader the plaintext" measure, not a
  secret — the module still has to run in the browser. Verified by running the
  obfuscated output: the licence rules, the seal, the refusal path and the cache
  wipe all behave identically, and the pepper, the RPC name and the cache prefix
  no longer appear in `dist/`.

- **`javascript-obfuscator` is pinned to 5.2.1**, not the latest release: from
  5.3.0 it depends on `@vercel/blob`, which pulls a `zod` version with an open
  high-severity advisory, and `npm audit --audit-level=high` counts dev
  dependencies. `latest` would have reddened every build for a reason unrelated
  to this app.

- **CI**: `pages.yml` passes both variables into the build and the configuration
  report now states whether Central is configured, fails on a
  `sb_secret|service_role` key, objectifies a half-configuration, and warns when
  the central host never reached the bundle.

## [1.22.4] — 2026-11-08 · schema 18

**Accept the public key's mismatched PEM labels.**

- The clinic Edge Function now normalizes a key beginning with
  `BEGIN RSA PUBLIC KEY` and ending with `END PUBLIC KEY` to an SPKI public
  envelope before verifying it.
- Private key material is still rejected before this normalization.
- Deploy `sync-clinic-license` v1.22.4 to apply the fix. No schema change.

## [1.22.3] — 2026-11-08 · schema 18

**Make the private-key refusal actionable.**

- The licence authority setup guide now explains `key-private` and how to
  correct the clinic Edge Function secret without exposing or using the
  authority's private signing key.
- If a private signing key was put in a clinic secret or otherwise exposed,
  rotate the signing pair at the authority, update the clinic secret to the
  public half, update the matching public build variable, and rebuild.
- Synchronized the app and function version to `1.22.3`. No schema change.

## [1.22.2] — 2026-11-02 · schema 18

**Every refusal now names the function that made it.**

- **The failure that prompted this.** The card said

  ```
  Refused: Could not verify the signature: ASN.1 error: unexpected ASN.1 DER tag:
  expected SEQUENCE, got INTEGER at DER byte 2.
  ```

  while the panel footer said `v1.22.1`. Both were true and they were about
  different things: that sentence is produced by `sync-clinic-license`, in the
  `token-key` branch, and the app build had nothing to do with it. The deployed
  function was older than the fix. Nothing on screen could have said so.

- **`x-myclinic-function`** on every response, and `version` in every body —
  refusal or success. `Access-Control-Expose-Headers` lists both
  `x-myclinic-code` and `x-myclinic-function`, because CORS hides response
  headers from the browser by default: the request succeeded, the reason was
  unreadable.

- **The card names it**: `… (licence function v1.22.2)`. A `token-key` refusal
  from a function too old to send a version reads *“the function sent no version,
  so it is older than this build — deploy sync-clinic-license again”*. That
  sentence replaces an afternoon of guessing.

- **The refusal log** carries the key format the function was holding
  (`{key: 'pkcs1'}` or `spki`), so a format complaint can be confirmed from the
  function log alone.

- **Tested from both ends**: the app-side mapping in `tests/authority.test.mjs`,
  and the function's own source in `tests/function-imports.test.mjs`, which fails
  if `FUNCTION_VERSION` drifts from `package.json` or if the headers stop being
  set.

## [1.22.1] — 2026-11-02 · schema 18

**A host is not a module.**

- **The failure that prompted this.** CI, on `npm run` of the function
  type-check:

  ```
  Download https://esm.sh/
  error: Import 'https://esm.sh/' failed: 522 <unknown status code>
      at .../sync-clinic-license/index.ts:24:30
  ```

  The 522 sent everyone to esm.sh’s status. The file had the answer: the
  import had been shortened to the bare host —

  ```ts
  import { createClient } from 'https://esm.sh';   // a web page, not a module
  ```

  A bare host serves the esm.sh landing page when it is healthy and a 522 when
  Cloudflare’s edge cannot reach the origin. Neither response is JavaScript, so
  `deno check` could never have succeeded, however well esm.sh was behaving.
  `createClient` would also have been `undefined` at runtime: a deploy from this
  commit would have failed on the first request, not at build time.

- **Fixed** — pinned again, to the version that exists:

  ```ts
  import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.119.0';
  ```

- **Guarded** — `tests/function-imports.test.mjs` reads the function and fails
  on a bare host, on a specifier with no package path, on a version that is not
  an exact `x.y.z`, and on anything computed at runtime. It needs no network, so
  it runs in `npm test` before CI ever resolves the CDN.

- **Hardened** — the type-check step in `ci.yml` and `pages.yml` caches
  `~/.cache/deno` keyed on the function file and retries three times with a
  backoff, printing which attempt failed and, on the last one, how to tell a
  CDN outage from a broken specifier.

## [1.22.0] — 2026-11-06 · schema 18

**Two envelopes, one key.**

- **The failure that prompted this.** `Refused: Could not verify the signature:
  ASN.1 error: unexpected ASN.1 DER tag: expected SEQUENCE, got INTEGER at DER
  byte 2.` That is a **PKCS#1** public key (`-----BEGIN RSA PUBLIC KEY-----`) being
  read as **SPKI**: the parser wants `SEQUENCE { SEQUENCE, BIT STRING }` and finds
  `SEQUENCE { INTEGER modulus, INTEGER exponent }` instead. Nothing in the message
  says *format*, so it reads like a broken key.
- **Both formats now verify**, in all three places that check a signature:
  - `src/lib/authority.mjs` — `publicKeyFormat()` names the envelope;
  - `supabase/functions/sync-clinic-license` — same detection, and the config gate
    logs `{format: 'pkcs1'}` so the function log is unambiguous;
  - `scripts/check-public-key.mjs` — prints `usable RSA-2048 public key (PKCS1 PEM)`.
- **Why a wrapper rather than a format name.** WebCrypto has no `pkcs1` import
  format: it is not in the specification, and Deno rejects it outright — *"the
  provided value 'pkcs1' is not a valid enum value of type KeyFormat"*. So
  `pkcs1ToSpki()` prepends the `rsaEncryption` AlgorithmIdentifier and the BIT
  STRING header, producing the same DER that Node's `export({type:'spki'})` does —
  asserted byte for byte in the tests.
- **A private key is still refused**, in either envelope, with `key-private`.
- **A PKCS#1 key in `VITE_LICENSE_PUBLIC_KEY` no longer reads as "Not in this
  build"**: `authorityConfig().enabled` accepts both formats.
- Four tests: format detection, the byte-exact wrapper, verification of one real
  RS256 token with both envelopes, and the build-variable path.

## [1.21.9] — 2026-11-06 · schema 18

**"Inbucket" is a file-naming problem, not an email problem.**

- **The wrapper looked in one place.** It checked `supabase/config.toml`; the CLI
  loads `config.toml` from wherever it finds it first. `findLegacyConfig()` now walks
  upward from the working directory, checks both names at every level, matches any
  `[inbucket]` or child table, and returns the file **and the line numbers** — or the
  list of paths it looked at, when the file is somewhere else entirely.
- **`SUPABASE_CLI=2.122.1` works now.** The wrapper passed `--remote`, a flag 2.x
  does not understand; `deployArgs()` follows the version it is given, so the
  escape hatch for a legacy config is real: `--project-ref <ref>` on 2.x,
  `--remote=<ref>` on 3.x.
- **The CLI's own error is translated.** When its output mentions `[inbucket]`, the
  wrapper says what that means — local email, not the licence function — and either
  names the file or tells you it could not find one.
- Five tests cover the search and the flag: legacy section, child table, modern
  section, nothing found, and both CLI generations.

## [1.21.8] — 2026-11-06 · schema 18

**"The function does not type-check" — it was never checked.**

- **What happened.** `npm run deploy:function` on Windows printed
  `$ npx --yes deno@2 check …`, then immediately *"the function does not
  type-check"*, with no output from `deno` at all. Node cannot `execFile()` a
  `.cmd` shim — and `npx` is one on Windows — so the spawn failed with `ENOENT`
  before the child existed, and the wrapper's bare `catch` turned that into an
  accusation about code that had never been read.
- **`scripts/lib/platform.mjs`** supplies the `shell` Windows needs, and only on
  Windows. The wrapper now runs children with `spawnSync`, prints their output, and
  on failure reports the exit status *and* the last lines the child printed.
- **The same fault was in `check:contributing`**: `npm audit` could not be spawned
  on Windows either, so the `npm-audit` rule failed for a check that never ran.
  Fixed the same way; the rule is now honest on every platform.
- **`--skip-check`** deploys without the type-check, for when `npx deno@2` is slow
  or the network is unhelpful. Every push to `main` type-checks in CI anyway.
- **`CONTRIBUTING.md`** documents the Windows `EPERM … rolldown-binding…node` that
  has interrupted four releases: `npm install` sidesteps it entirely, because it
  updates in place instead of sweeping `node_modules`.

## [1.21.7] — 2026-11-06 · schema 18

**The deploy never reached the function.**

- **What stopped it.** `npx supabase functions deploy` printed a warning about
  `--project-ref`, then a note about `[inbucket]` in `supabase/config.toml`, then
  exited. Supabase CLI **3.0.0 became `latest` on 2026-11-02** and refuses to load a
  `config.toml` written by 2.x, so it dies at *config load* — before it bundles,
  before it uploads, and with a message about local email that never mentions the
  function.
- **Why the config is not renamed here.** `[inbucket]` works on 2.x and is refused
  by 3.x; `[local_smtp]` is the reverse. This project carries no `supabase/config.toml`
  at all — `schema.sql` is applied by pasting it — so the fix is to delete the
  untracked file an older CLI left behind, not to pick a side in that trench.
- **`npm run deploy:function -- <ref>`** does the whole thing: refuses without a
  real project ref, refuses when the working tree has a config the CLI cannot load
  (naming the file and the two ways out), type-checks the function with the same
  `deno check` CI runs, then deploys with the current CLI's flags.
- **`--remote` instead of `--project-ref`** throughout the guide: deprecated in 3.x,
  removed in 4.x, and the flag that decides whether `db push` touches the remote
  database or the local one.

## [1.21.6] — 2026-11-06 · schema 18

**`token-key` was never about the token.**

- **What the log said and what it meant.** `refused 403 token-key {"authority":200}`
  — the authority answered, the request was authorised, and then the *key* could
  not be used to verify anything. The secret held the authority key-generator's
  whole output line (`LICENSE_PUBLIC_KEY="-----BEGIN PUBLIC KEY-----\n…"`), and
  the function tried to decode the quotes and the literal `\n` as base64.
- **The key is now judged where it is read.** `normalisePem()` strips the `.env`
  wrapper — name, quotes, escaped newlines — so the common paste simply works. A
  genuine defect is refused at the config gate with its own code and sentence:
  `key-private` (*that is a private key, paste the public half*), `key-malformed`
  (no header, truncated, not RSA, or a body that will not parse), each naming the
  crypto error behind it.
- **`token-key` becomes rare and talkative**: it now means the signature bytes
  could not be processed, it logs the reason, and it no longer covers a
  misconfigured secret.
- **`npm run check:key`** validates a PEM before you deploy it, prints a stable
  `sha256:` fingerprint, refuses to echo a private key, and compares two keys to
  answer "are the Edge secret and the build variable the same one?" — which is the
  question behind every `token-signature`.
- **`docs/LICENCE-AUTHORITY.md`** gains the `token-key` row and the
  paste-the-value-not-the-line rule.

## [1.21.5] — 2026-11-06 · schema 18

**"Edge Function returned a non-2xx status code" is not an answer.**

- **Where the sentence came from.** `supabase.functions.invoke` keeps the HTTP
  status and discards the response body; `error.message` is that one string for
  every non-2xx. The licence function had been writing `{code, error}` all along —
  the app simply never read it, so *origin not allowed*, *not the owner* and *the
  authority refused* were indistinguishable on screen.
- **The app now reads the refusal**: `refusalFromError()` takes the code from the
  JSON body, falls back to the `x-myclinic-code` header, and maps a bare status to
  a sentence that names the likely cause. A 403 with no reason is almost always a
  **stale deployment** — the function in the project is older than the app — and
  the message now says so.
- **New mapped codes**: `http-401`, `http-403`, `http-404`, `http-500`, `refused`,
  so the card and the toast show something actionable even when nothing else
  survives.
- **A refusal never discards a valid licence.** The cached token still keeps the
  clinic writing while the authority is unhappy — now covered by a test.
- **`MYCLINIC_ORIGINS` documents the dev origins.** `http://localhost:5173` and
  `http://localhost:4173` have to be on the list, or the clinic that works on Pages
  returns 403 on your machine.

## [1.21.4] — 2026-11-06 · schema 18

**A keyless deploy now says which kind of keyless it is.**

- **The log prints what it saw**, before it judges:
  `VITE_LICENSE_PUBLIC_KEY is present: 450 bytes, starts '---…PUBLIC KEY-----',
  PEM header: 1` or `VITE_LICENSE_PUBLIC_KEY is EMPTY as far as this build job can
  see`. The value is never printed — it is public, but a log is not the place.
- **The prose spelling is a trap, so it is now a hard failure.** These docs say
  *licence*; the variable says `LICENSE`. If `VITE_LICENCE_PUBLIC_KEY` is set and the
  real one is not, the deploy fails with *Variable name is misspelled* instead of
  quietly shipping a keyless bundle — a variable under the wrong name is
  indistinguishable from no variable at all.
- **`main` is now gated like a pull request.** `ci.yml` deliberately skips `main`
  (“main is covered by pages.yml”), but `pages.yml` was not running
  `check:contributing` or `deno check` — so a direct push, which is how this project
  ships, ran neither. Both now run in the deploy workflow.
- `docs/LICENCE-AUTHORITY.md` gains the spelling and empty-value checklist entries,
  and shows the two log lines to look for.

## [1.21.3] — 2026-11-06 · schema 18

**Which build am I looking at?**

- **The authority card now prints its own build**: `This build: v1.21.3 · <stamp>`,
  on the unconnected branch and beside the fingerprint on the bound one. When a
  card says *Not in this build*, the next question is always whether the deploy in
  front of you is the one you just triggered — answering it used to mean hunting
  for the version in Settings or the landing-page footer.
- **The missing-key notice in `pages.yml` now names the three traps** that make a
  repository variable exist without reaching a bundle:
  1. *Variables*, not *Secrets* — the workflow reads `vars.VITE_LICENSE_PUBLIC_KEY`,
     and a value under Secrets leaves it empty;
  2. repository scope, not environment scope — the `build` job declares no
     `environment:`, so a variable scoped to `github-pages` is invisible to it;
  3. adding a variable starts no run — the workflow has to be re-run after.
- **`docs/LICENCE-AUTHORITY.md`** carries the same checklist as six numbered
  steps, including the PEM shape and the `.env.local`-in-CI edge case.

Nothing about the licensing logic changed: a build made *with* the key already
behaved correctly, which is what this release is for — telling those two states
apart without guessing.

## [1.21.2] — 2026-11-06 · schema 18

**A 403 that explains itself.**

- **Why the log line was useless.** The platform records the status and nothing
  else — `POST | 403`, `logs: []` — because the function returned a body but
  never logged it. Every refusal now writes one line with its code and the
  context that decided it, and repeats the code in an `x-myclinic-code` header:

  ```text
  refused 403 origin-not-allowed {"origin":"https://clinic.github.io","allow":["https://clinic.example"]}
  ```

  The licence key, the token and every Supabase key stay out of it.
- **`not-configured` now names the missing secrets** instead of listing all three,
  and `not-signed-in` records whether the token was absent or merely userless.
- **Which 403.** Three gates return it, and only `origin-not-allowed` can fire
  before sign-in — which is exactly what `auth_user: null` looks like in the
  platform log. The origin is `scheme://host[:port]`: a Pages site at
  `https://clinic.github.io/myClinic/` sends `https://clinic.github.io`, **without
  the repository path**, and a trailing slash is stripped for you. Reproduced
  locally against the same function: a wrong origin returns `403
  origin-not-allowed`, the same request with the origin allowed returns `401
  not-signed-in`, so the two causes are distinguishable in one curl.
- **`docs/LICENCE-AUTHORITY.md`** gains the 403 table, the exact `secrets set`
  invocation, and the curl that tells "wrong origin" from "no session".
- **The Edge Function is type-checked in CI** (`deno check`, via
  `denoland/setup-deno`). It found a real `BufferSource` typing error that Deploy
  had shipped, because Deploy does not type-check. Fixed in the same commit.

## [1.21.1] — 2026-11-06 · schema 18

**Yes, the warning is accurate. No, it is not about this file.**

- **What the editor flagged.** `schema.sql` trips two keyword heuristics:
  *destructive operations* and *UPDATE without a WHERE*. The file re-creates 51
  policies, 16 triggers, 20 constraints, 2 indexes and 1 function on every run —
  each with `drop … if exists` and each immediately re-created, which is what
  makes a second paste idempotent rather than a duplicate.
- **What it does not contain:** `delete from` — 0. `truncate` — 0. `drop table`,
  `drop column`, `drop schema`, `drop type` — 0.
- **The one `UPDATE` without a `WHERE`** is schema 12 clamping
  `clinics.follow_up_days` into 3–45 *before* it adds the `CHECK`, so the
  constraint cannot be rejected by a clinic already on 60 days. One integer per
  clinic, no other column touched. It is also unreachable on an applied database:
  every migration returns early once its registry row exists.
- **Measured, not asserted.** Re-applying the entire file to a schema-18 database
  holding two clinics, two patients, a consultation and an invoice:
  *tables whose contents changed: 0 rows*. Same schema version, same registry,
  same `follow_up_days`. Transcript in `docs/SCHEMA-APPLY-SAFETY.md`.
- **`docs/SCHEMA-APPLY-SAFETY.md`** is the inventory to read before pasting —
  counts, the annotated `UPDATE`, what to be careful about (run the whole file, a
  backup before constraint-adding migrations, the three verification queries).
- **A 28th contributing check** bans the shapes that *would* destroy records:
  `delete from`, `truncate`, `drop table|column|schema|type`, and any `update`
  without a `where` that has not declared itself with
  `-- unconditional-update: <reason>`. Proved both ways — removing the comment
  turns it red at line 2416; injecting a `delete from public.patients` turns it red
  at line 192.

## [1.21.0] — 2026-11-06 · schema 18

**Why the button was not there.**

- **The card only existed once the clinic was already bound.** `Subscription`
  drew the *Licence authority* card when `managed` was true, and `managed`
  becomes true only after a successful sync — so a fresh clinic had no card, no
  button, and no way to perform the first connection. The binding happened in a
  boot phone-home that is silent by design: `silent: true`, `.catch(() => {})`.
  If that failed — a missing Edge Function secret, an origin not in
  `MYCLINIC_ORIGINS`, an unreachable authority — the screen said nothing at all.
- **Four explicit states now**, from one pure function (`authorityPanel`, tested):
  *demo* · *Not in this build* · *Not connected* · *Verified / Contract ended*.
  Each names its cause and its fix; a non-owner is told the owner must act, never
  told to edit a file they cannot reach.
- **The first press is named.** **Connect to the licence authority** binds the
  clinic; **Check the licence now** refreshes an existing binding. Refusals are
  printed on the card in the words of their code (`token-signature`,
  `origin-not-allowed`, `authority-unreachable`, …) instead of being swallowed.
- **`pages.yml` never forwarded `VITE_LICENSE_PUBLIC_KEY`.** Step 1 of
  `docs/LICENCE-AUTHORITY.md` told operators to set it as a repository variable;
  the deploy workflow compiled without it, so the app was built believing no
  authority exists. It is forwarded now (and in `ci.yml`), the run log states
  whether the key reached the bundle, the job fails if a public key does not
  arrive in `dist/assets/*.js`, and it fails loudly if a **private** key was put
  in that public variable.
- **`.env.example` documents the public key**, with the reason the licence key
  can never sit beside it: a `VITE_` value is compiled into the bundle.
- **`docs/LICENCE-AUTHORITY.md`** gains a *"the button is not there"* table —
  four causes, in the order they occur, with the fix for each.

If you deployed the authority and see no card: the build was almost certainly
compiled without the key. Set the variable, **rebuild**, redeploy.

## [1.20.2] — 2026-11-06 · schema 18

**A dummy key is still an alert.**

- **The alert was real, the secret was not.** GitHub raised *publicly leaked
  secret* on `tests/contributing.test.mjs:27`: a Google-API-key-shaped fixture,
  written to prove the credential scanner detects that shape. Nothing to rotate —
  the string was invented for the test and was never a credential — but a scanner
  cannot tell the difference, so the alert was indistinguishable from a real leak
  in the audit trail, and the provider was notified.
- **The seven fixtures are now assembled from fragments** at run time
  (`fake('AIza', 'SyA…')`), so no contiguous credential-shaped string exists
  anywhere in the tracked tree. Proved by scanning all 143 tracked files with the
  project's own patterns: zero hits, `tests/` included.
- **Why our own check was green.** `SECRET_SCAN_SKIP` exempted `tests/` —
  "fixtures use obvious dummy values". They did not. That exemption is gone: test
  files are scanned like any other, and putting one literal back turns
  `npm run check:contributing` red (`tests/contributing.test.mjs:39 Google API
  key`), naming the line without echoing the value. A new test asserts the
  exemption stays gone.
- **`CONTRIBUTING.md` now shows the fragment idiom** and says why: a dummy key
  alerts exactly like a real one, notifies the provider, and trains everyone to
  ignore the next alert.

## [1.20.1] — 2026-11-06 · schema 18

**`supabase/schema.sql` says what it is.**

- **The header's released-version list stopped at 16** while the file itself
  applied 18 — schema 17 (the audit fixes) and schema 18 (the licence authority)
  were missing from it. The section index above it stopped at §7 while the file
  runs to §18. Anyone reading the top of the file to answer "which schema is
  this?" was told the wrong thing, and the operator who reported it was right.
- **`docs/SUPABASE-SETUP.md` gained the migration rows 9–18** it never had, one
  line each, taken from the registry rows the migrations write.
- **`npm run check:contributing` now compares three lists against
  `SCHEMA_VERSION`**: the header, the highest `set schema_version = N` in
  `schema.sql`, and the setup guide's table. Any disagreement fails the build —
  it has disagreed twice now, which is once too often.
- **No database change.** The migrations, the `schema_migrations` rows (1–18) and
  `app_meta.schema_version = 18` were already correct; a fresh apply reports 18
  with all eighteen rows, verified in this release. This is the file telling the
  truth about itself.

## [1.20.0] — 2026-11-06 · schema 18

**A clinic can take its subscription from the licence authority instead of
licensing itself.**

- **Three layers, one enforcement point.** The authority
  ([`myClinicLicenseAuthority`](https://github.com/rajeshlande/myClinicLicenseAuthority))
  signs a 7-day RS256 capability token. The clinic's own Edge Function
  (`supabase/functions/sync-clinic-license/`) verifies it with the SPKI public key
  and records the verdict through `apply_authority_license()` — `service_role`
  only, so a signed-in owner cannot write it. The browser verifies the same token
  again, and decides nothing: it exists so the Subscription card can show a
  *signed* tier, contract date and seat caps rather than a status string the page
  made up. Editing JavaScript in DevTools reaches none of the layers that matter.
- **The licence key never enters the bundle.** The browser asks the clinic's Edge
  Function, which holds `LICENSE_KEY` and the service role key as secrets. The
  authority's own browser-only mode embeds the key in public JS; myClinic does not
  use that mode.
- **Bound clinics stop licensing themselves.** `renew_subscription()`,
  `change_plan()` and `start_trial()` raise `license:managed` (42501) once
  `authority_subscription_id` is set, and the Subscription page shows the authority
  card instead of the plan picker and the payment dialog. This is the last
  tenant-writable door the schema-17 audit left open.
- **Tiers map onto plans**: `solo → solo`, `standard|growth → growth`,
  `chain|enterprise → chain`; an unknown tier is refused rather than guessed at.
  Seat caps follow: 1/1/1, 5/3/1, unlimited.
- **Offline stays deliberate.** The authority's contract date lands in
  `current_period_end`, so a valid token keeps the clinic writing for its seven
  days and a contract that has ended degrades to read-only through the existing
  grace window. A clinic never loses access to its own records because a network
  was down.
- **New**: `apply_authority_license()` and `unbind_authority_license()` (operator
  escape hatch, logged), the `authority_*` columns on `clinic_subscriptions`, a
  `sync` kind in `license_events`, the `authority` block in `license_state()`,
  `src/lib/authority.mjs` (verification, tiers, cache), `src/lib/authority-sync.mjs`
  (phone-home with offline fallback), and `supabase/schema-tests.sql` suite L.
  `docs/LICENCE-AUTHORITY.md` is the whole connection guide.

## [1.19.2] — 2026-11-06 · schema 17

**`npm run verify` runs on Windows.**

- **The bug.** `"test": "node --test tests/"` does not work on Windows: Node's test
  runner does not classify the directory argument as a directory there, so it
  tries to load `tests` as a module and dies with `MODULE_NOT_FOUND` before a
  single test runs. Not a test failure — the suite never started — but `npm run
  verify` stops at its first step, so nothing downstream runs either. CI never
  caught it because CI is Linux.
- **The fix.** `scripts/run-tests.mjs` builds the file list in Node
  (`readdirSync` over `tests/`, `*.test.mjs`, sorted) and spawns
  `node --test <files…>`. No shell, no globs, no directory argument — the three
  things that differ across platforms. A new test file needs no edit anywhere, and
  anything after `npm test --` is passed through to the runner.
- **The guard.** `check:contributing` used to look for the literal string
  `node --test` in `package.json`, which is why it stayed green while the script
  was broken. It now follows the pointer: the test script must not hand node a
  bare directory, and whatever it invokes must actually pass `--test`.
- **Nothing else changed.** Same schema 17, same five audit fixes as 1.19.1.

## [1.19.1] — 2026-11-06 · schema 17

**The five findings from the first full security audit, closed in the code that
caused them.**

- **The booking reference is not a phone lookup** (`booking/public-book-phone-ref-disclosure`,
  high). `public_book` answered a second booking for the same phone with
  `booking:already:16:30` — somebody else's appointment time — and returned that
  appointment's reference, which `public_booking_lookup` and `public_cancel_booking`
  then accept. The function now takes `p_client uuid` (the booking page keeps a
  random id for the visit): the same client gets its reference back and a
  `duplicate: true`, any other caller gets `booking:already` with no time and no
  reference, and the client drops any `:detail` suffix an older database still
  appends, so the time cannot reach the screen either way. A third booking per
  phone per day is refused alongside the existing 40/hour cap.
- **The offline cache is cleared on sign-out** (`client/phi-cache-not-cleared-on-signout`,
  medium). `clearAllCache()` runs on sign-out — every cached workspace and every
  outbox, leaving theme and other non-clinical keys alone — and
  `purgeExpiredCache()` runs at boot, so an expired snapshot is deleted rather
  than left in localStorage until that clinic is opened again.
- **A tenant cannot write its own licence** (`licensing/tenant-self-grant-subscription`,
  medium). `set_license_status` is revoked from `public` and `authenticated` and
  granted to `service_role` alone; `change_plan` moves plan and interval only and
  logs a `plan` event; `renew_subscription(clinic, reference, months)` requires a
  collection reference of at least four characters, caps a self-renewal at twelve
  months, sets the clinic active and logs a `renew` event to the new
  `license_events` table (owner-readable, service-role-writable); `start_trial`
  refuses a clinic that has already used its trial.
- **The counters need membership** (`rls/next-token-next-invoice-cross-tenant`,
  low). `next_token_no` and `next_invoice_number` raise `not a member of this
  clinic` for a caller from another clinic instead of returning that clinic's next
  number.
- **Writes cannot name another clinic's patient**
  (`rls/appointments-cross-tenant-patient-reference`, low). The insert and update
  policies on `appointments`, `consultations` and `invoices` require a
  same-clinic `patient_id` (and `doctor_id` where present).

Applied as schema 17 — paste `supabase/schema.sql` again; it is additive. The old
7-argument `public_book` is dropped and replaced by the 8-argument version, so a
caller still sending seven arguments keeps working and simply does not get
duplicate-reference recovery.

## [1.19.0] — 2026-11-06 · schema 16

**Contributing is now a checklist a machine runs, not a paragraph a reviewer
remembers.**

- **`CONTRIBUTING.md` carries the four standards**: zero-trust security (no
  hardcoded secrets, push protection, input sanitisation at the boundary, dependency
  safe-listing, private vulnerability disclosure), performance (listener and timer
  cleanup, no blocking calls in the bundle, batched database access, lazy routes),
  coding and style (the gates, the naming table, the testing rule, the documentation
  rule) and the pull-request process.
- **The Cloudflare [`security-audit`](https://github.com/cloudflare/security-audit-skill)
  skill is vendored** at `.claude/skills/security-audit/` — MIT, pinned to
  `c1c8a8c`, upstream recorded in `VENDORED.md`. Six phases, adversarial validation
  ("the agent that checks a finding is never the agent that found it"), and a hard
  rule that without an OS sandbox nothing is executed and anything unproven is filed
  as `needs_validation`.
- **`npm run check:contributing`** — 25 checks over the tracked tree: credential
  shapes, tracked `.env` files, raw HTML injection, service-role keys, the dependency
  safe-list and licence notices, listener/timer balance, blocking calls, file naming,
  stray `console.log`, test-suite presence and pure-module coverage, version
  agreement across `package.json` / `APP_VERSION` / `CHANGELOG.md`, the document set,
  and the vendored skill's presence, frontmatter, schema and validators. `--online`
  adds `npm audit`; `--strict` turns warnings into failures; `--json` is for tooling.
- **Two real defects found by its first run:**
  `src/lib/pwa.jsx` registered `visibilitychange`, `online`, `updatefound` and
  `statechange` listeners on the service worker and never removed them — the front
  desk leaves the app open all day, so each remount stacked another update check. The
  effect now collects its teardown and runs it. And `react-router` had no licence row
  in `THIRD_PARTY_NOTICES.md`; it does now, along with the vendored skill.
- CI gains the check on both Node versions, plus an `npm audit` step that already
  fails on high or critical.

## [1.18.0] — 2026-11-06 · schema 16

**A prescription is a document with pages, and every page has a footer.** Chrome
cannot repeat a running footer on its own — a `position: fixed` element prints on
every page but is emitted at the head of each page's content stream, which is what
put the footer above the letterhead — so the pagination moved into the app.

- **`src/lib/paginate.mjs`.** Page 1 takes the letterhead, the patient block and up
  to **8** medicines; middle pages take **12** each under a continuation strip
  (clinic · patient · RX number · page *n* of *m*); the last page holds at most
  **9** because it also carries the investigations, the advice and the signature.
  Two-page prescriptions are split evenly (9 rows → 5 + 4) so a single row is never
  orphaned under the signature. Row numbers run through the document; no row is
  dropped or duplicated.
- **`.print-page`.** One element per sheet, a flex column of exactly the printable
  area — 186 × 270 mm inside `@page { size: A4; margin: 12mm 12mm 14mm }` — with
  `break-after: page`. On screen it is the same page: 210 × 297 mm, same margins,
  stacked with a gap.
- **`.page-foot`.** `margin-top: auto` pins it to the bottom of the paper whatever
  is above it, and `flex: 1 1 0` makes the two blocks equal width: **left** the
  clinic, address, phone · email and the validity line; **right** the prescription
  identity, the e-prescription line, "Bring this sheet to your next visit" and
  `Page n of m · myClinic`.
- The signature block, the investigations and the advice are on the last page only;
  the continuation pages say which page they are, so a loose sheet can be refiled.

`rx-print-check.html` in the workspace is a two-page copy of the slip using the
app's own stylesheet: print it and both pages should come out with the footer at
the bottom.

## [1.17.2] — 2026-11-06 · schema 16

**The PDF prints like a prescription, not like a web page.** Three separate
defects, all of them in the print path:

- **The footer printed above the header.** `.print-foot` was `position: fixed` so
  that it would repeat on every page. Chrome paints a fixed element on every page
  but emits it at the head of each page's content stream, so the clinic address,
  the validity line and the e-prescription line landed on top of the letterhead.
  The element is gone; the document has **one footer, in flow, at the end**.
- **One page became two, and a jumbled two.** `html, body, #root` are
  `height: 100%` and `.doc-page` is `min-height: 100dvh`. In paged media those
  resolve against the page box, so the sheet overflowed a container that cannot
  fragment: the excess spilled onto page two from the top, dragging
  `break-inside: avoid` blocks with it. Print now sets `height: auto` and
  `min-height: 0` on all four.
- **Grid on paper.** Chrome's grid fragmentation is unreliable and a grid with
  `break-inside: avoid` can jump to the next page. `.rx-patient`, `.doc-foot`,
  `.inv-parties`, `.inv-settle` and `.inv-totals` are **flex rows** in print.

Also in this release:

- Paper typography: 9.6 pt body, 8.6 pt table, 7 pt labels, `@page { size: A4;
  margin: 12mm 12mm 14mm }`. A five-medicine slip with investigations, advice,
  follow-up and signature fits one page with room to spare; a longer one breaks
  between rows, never inside one, and the medicine header repeats.
- `orphans: 2; widows: 2` on paragraphs, list items and table cells.
- **GSTIN is off the prescription header** (`DocumentHeader` gained `showGstin`,
  invoices keep it). The format wants the prescriber's registration number
  there — one number fewer to misread.
- `.print-foot` markup and rules removed from both documents.

To verify: print → *Save as PDF* → A4, margins **Default**, scale **100%**. One
page, header first, table with `1-0-1` and `Qty`, one footer at the end.
`rx-print-check.html` in the workspace is a standalone copy of the slip for
printing without the app.

## [1.17.1] — 2026-11-06 · schema 16

**The sheet is a sheet of A4, on screen and on paper.** The prescription and the
invoice were shown as an 880 px card: a preview that lied, because the printed
page broke in a different place and the strip reserved for the repeated footer had
no room of its own.

- `.print-sheet` is now a real page box — **210 × 297 mm**, `box-sizing: border-box`,
  `padding: 13mm 12mm 18mm`, a hairline edge and a page shadow — the same margins
  `@page` gives the printed page. Content width is 186 mm in both, so at 100% zoom
  what is on screen is what comes out.
- `@page { size: A4; margin: 13mm 12mm 18mm }` is unchanged; print keeps
  `padding: 0` on the sheet and now reserves the **bottom 8 mm** for the fixed
  `.print-foot`, so the last line of a one-page slip no longer collides with it.
- The toolbar and the badges above and below the sheet are 210 mm wide, so they
  line up with the paper edge instead of an arbitrary 880 px.
- `.rx-sheet` no longer carries a second padding of its own — it was overriding the
  page box and turning A4 back into a card.
- On a phone (≤ 640 px) the sheet keeps its 16 px padding and drops the fixed A4
  height, rather than forcing a 297 mm page onto a 360 px screen.

No schema change; no change to the consultation form — the **Dose pattern / How
often** box in a drug row (`1-0-1`, `1-1-1`, `0-0-1`, `0-1-0`, `½-0-1`, chips, and
the read-back line) is untouched by the layout work.

## [1.17.0] — 2026-11-06 · schema 16

**The dose pattern is written, not inferred.** A prescription here is written as
three numbers — morning, afternoon, night — and 1-0-1 means more to a chemist than
"twice a day" ever will. Until now the pattern was derived from the frequency
words and could not say *which* two doses. It can now say it, because it is typed.

- **A pattern box beside "How often".** Type `1-0-1`, `1-1-1`, `0-0-1`,
  `1-1-1-1`, `½-0-1` — or tap one of six chips (1-0-0, 1-0-1, 1-1-1, 1-1-1-1,
  0-1-0, 0-0-1). Two numbers are morning and night, three are
  morning–afternoon–night, four add the evening. `0.5` is accepted and printed
  as `½`; spacing and dashes are both read.
- **The pattern decides the words, never the other way round.** `1-0-1` sets the
  frequency to "Twice a day", `½-0-½` does too (the amount is not the frequency),
  `0-1-0` has no frequency words and keeps its own. Touching the frequency
  dropdown clears the pattern, so the two can never disagree on the slip.
- **An unreadable pattern is refused where it was typed.** `0-0-0`, `5-0-1`,
  `1-0-1-1-1`, a stray letter — the field turns red, the row cannot be saved, and
  nothing is written to the database that the print would then have to ignore.
- **The pattern prints.** Under the dose on the slip in monospace (`1-0-1`), and
  beside the drug name in the WhatsApp message: `1. Metformin 500 1-0-1 — after
  food · for 1 month (60 tablets)`. Rows saved before this release still get a
  pattern, derived exactly as they were in 1.15.0.
- **The quantity follows the pattern.** `1-1-1 × 5 days → 15 tablets`,
  `0-1-0 × 5 days → 5`, `1-1-1-1 × 2 days → 8`, `½-0-1 × 10 days → 15` (a half
  tablet still comes out of a whole one, so a fraction rounds up), and
  `5 ml · 0-0-3 · 4 days → 60 ml` — a volume is counted in millilitres, not in
  spoons. For a solid, the number in the pattern *is* the count, so a row saying
  "2 tablets" with a pattern `1-0-1` dispenses 10 tablets for 5 days, not 20.

No database change: the prescription is `jsonb`, so `pattern` is a new key on the
row and needs no migration. Schema stays at 16.

## [1.16.0] — 2026-11-06 · schema 16

**The printed slip now answers to the format it will be judged against.** A
prescription in India is read against the NMC model format and the Drugs Rules:
prescriber identity with the State Medical Council number, patient identity
including address and weight, the drug with its generic name, dose, frequency,
duration **and the quantity dispensed**, the findings that justified it, the
investigations advised, and a signature. Most of that was already on the sheet.
Three things were not.

- **Quantity to be dispensed.** A `Qty` column, computed from what the doctor
  already typed: 1 tablet × twice a day × 5 days → **10 tablets**; ½ tablet daily
  for 10 days → **5 tablets**; 5 ml thrice a day for 5 days → **75 ml**; 1 puff
  twice a day for a month → **60 puffs**. Every 6 hours counts as four a day,
  every 8 hours as three. Where the arithmetic would be a guess — *when needed*,
  *once a week*, *till review*, *apply thinly* — the column prints a dash rather
  than a number a chemist would dispense to.
- **Investigations advised, as their own list (schema 16).** *CBC, HbA1c after 3
  months, X-ray chest* used to live inside the free-text advice, where it could
  not be printed under its own heading, ticked off at the next visit, or read
  back. It is now `consultations.investigations text[]`, typed comma-separated in
  the consultation (the way diagnoses already work) and printed as a list. The
  column is additive and defaulted, so an old client that never sends it keeps
  saving, and an old row reads back as an empty list.
- **The slip reads like the format.** The generic name prints in **capitals**
  under the brand; the patient's **address** joins name, age and sex; **height**
  sits beside weight in the vitals strip; the doctor's **registration number is
  repeated at the signature** with *Signature & clinic seal* under the line; and
  the footer says *computer-generated e-prescription · valid only with the
  prescriber's signature and clinic seal* — so an unsigned sheet cannot pass for a
  signed one.
- The WhatsApp version of the prescription carries the quantity too: *"1.
  Augmentin 625 — after food · twice a day · for 5 days (10 tablets)"* — the
  difference between a complete course and a second trip to the chemist.

`docs/PRESCRIPTION-FORMAT.md` maps every element of the format to the column it is
stored in and the place it prints, and states plainly what the app does not do: no
digital signature certificate, no registration-number validation, no Schedule X
register, no pharmacy licence block.

## [1.15.0] — 2026-11-06 · schema 15

**The prescription line is written the way a pad is written.** Drug, Dose, How
often, For and Food relation were five fields, three of them dropdowns, and the
doctor carried the pattern in their head: *twice a day* became `1-0-1` later, on
paper, by memory.

- **The pattern is a chip.** Four buttons beside "How often" — `1-0-0`, `1-0-1`,
  `1-1-1`, `0-0-1` — write the frequency in one tap, and the field still holds the
  words, now with the shorthand a chemist reads: `Twice a day (BD)`. Frequencies
  that have no daily pattern stay in the dropdown and never get a fabricated one
  (`dosePattern()` returns `''` for *When needed*, *every 6 hours*, *once a week*).
- **Dose chips that know the drug.** The chips are chosen from the form of the drug
  that was picked — syrup gets `5 ml` / `10 ml` / `2.5 ml` / `15 ml`, an inhaler
  `1 puff`, an injection `1 dose`, eye drops `1 drop`, a tablet `1 tablet` / `½
  tablet` / `2 tablets`. Free typing is still there; the chips just remove the two
  most common typos in a clinic: a tablet measured in millilitres and a half dose
  typed as `0.5`.
- **A half tablet is a fraction.** The pattern renders `½-0-½`, not `0.5-0-0.5` —
  a chemist reads a fraction.
- **"For" answers with a date.** Quick chips for 3, 5, 7 and 10 days, and a
  computed "till 11 Nov 2026" from `durationInDays()`, which understands *5 days*,
  *2 weeks*, *1 month*, a bare `7`, and refuses to invent a number for *till
  review*.
- **Food relation is visible.** Five chips instead of a dropdown, plus `— none —`:
  one glance shows what was chosen, and tapping the chosen one clears it.
- **The line reads back.** A dashed line under the fields shows the pattern, the
  instruction as the patient will read it in the language chosen for the slip, the
  end date, and — if the same brand is already on the prescription — a warning
  saying so.
- **Fixed:** the dose and duration `datalist`s shared two fixed ids across every
  drug row, so from the second drug onwards the browser attached suggestions to the
  first row's input. Each row now has its own ids.

The stored values are unchanged (`frequency: 'Twice a day'`, `dose: '1 tablet'`),
so prescriptions written before this release print exactly as they did.

## [1.14.1] — 2026-11-06 · schema 15

**The directory learned to hold a lakh of brands without slowing down — and
stopped picking the wrong one.** 1.14.0 shipped a typo-tolerant search tested
against the 59 brands that live inside the app. Then the real thing went in: the
Indian Medicine Dataset, 253,973 rows, 242,178 importable brands. Every query
still answered, and two problems appeared that only real data shows.

- **Half a second per keystroke.** The schema 14 function ORs a trigram
  similarity into its `WHERE` clause, which no index can serve: Postgres read all
  242,238 rows and scored each one, 435–563 ms per query. Schema 15 splits the
  term into four index-usable branches — brand prefix, brand contains, first-word
  fuzzy, first-molecule prefix/fuzzy — and ranks only what the indexes return.
  Measured on 242,238 rows, warm, p50/p95: `augmentn` 2.1/6.2 ms, `crocn`
  1.9/2.9 ms, `zerodol sp` 4.0/5.2 ms, `pantocid` 13.0/16.7 ms, `dolo`
  21.8/26.6 ms, `paracetamol` 42.9/57.0 ms, and the worst term in the set — a
  three-letter `cef` that legitimately matches 4,831 brands — 58.7/79.5 ms.
- **The wrong drug won a tie.** For `augmentn`, `Augmentox` ranked above
  `Augmentin 625`: both share seven trigrams with the query and score exactly the
  same (Dice 0.737, `pg_trgm` 0.583), and the shorter brand won on alphabetical
  order. Trigram similarity cannot separate them at any threshold. Keystroke
  distance can — `augmentn` is one deletion from *Augmentin*, two from
  *Augmentox* — so `drug_edit_distance()` now breaks the tie in SQL and
  `editDistance()` breaks it in the browser. One keystroke is worth +0.15, two
  +0.06, three is another drug.
- **A prefix is not a typo.** `paracetamol` is 0.25 similar to `para`, under any
  useful fuzzy threshold, so half-typed molecules get their own indexed branch
  (`lower(composition) text_pattern_ops`). Three letters, though, is not a
  molecule: `cef` waits for a fourth character before the molecule branches fire,
  which is most of why it answers in 59 ms instead of 167 ms.
- **GIN, not GiST.** The trigram indexes are rebuilt on `lower(brand_name)`,
  `split_part(lower(brand_name), ' ', 1)` and
  `split_part(lower(composition), ' + ', 1)`, using `gin_trgm_ops`. On 242k rows
  a `LIKE '%term%'` went from 10.6 ms (GiST) to 0.20 ms (GIN), and a `%` fuzzy
  match from 40 ms to 1.2 ms. This table is written by an import job and read by
  every prescription; GIN is the right trade, and the two GiST indexes from
  schema 14 are dropped rather than left to cost 62 MB and slow imports down.
- **The long tail imports in one command.** `--preset inmd` reads the dataset's
  columns (id, name, price, Is_discontinued, manufacturer_name, type,
  pack_size_label, short_composition1/2), detects the header rather than trusting
  it, strips the pack size out of the brand (`Augmentin 625 Duo Tablet` → brand
  `Augmentin 625 Duo`, form `Tablet`), splits `Amoxycillin (500mg)` into molecule
  and strength, collapses four pack sizes of one tablet into one row (3,890
  collapsed from 253,973 rows), skips discontinued products (7,905), and
  normalises spellings — `Amoxycillin → Amoxicillin`, `Acetaminophen →
  Paracetamol`, `Pantoprazole Sodium → Pantoprazole` — while leaving `Calcium
  Carbonate` alone. 253,973 rows → 242,178 insertable in about 5 seconds.
- **Safety classes ride along.** An imported row lands with `schedule` null and
  `classes` empty, which would leave the two-NSAID and two-PPI rules, the
  allergy-by-class check and the H1-register chip silent. `--inherit-classes`
  copies them from the curated row with the same first molecule and never
  overwrites an existing class: 98,982 of the imported rows picked up a schedule
  and a class set from the 59 curated brands.
- **A 44 MB file is written in batches.** The importer streams inserts 1,000 rows
  at a time and says plainly that the file is for `psql`, not the SQL editor.
  Memory stays flat; the first version of this, collecting every row then
  string-building the file, was killed at 512 MB heap.

Also in this release: the dataset is MIT-licensed and used as a *brand
dictionary*, not as a formulary — one row per pack, no Schedule H/H1/X, no
interaction data — so imported rows are `source='import'` and the curated 59 stay
`source='formulary'`.

## [1.14.0] — 2026-11-06 · schema 14

**The drug field stops demanding the exact spelling.** A doctor writing twelve
prescriptions before lunch does not type "Augmentin 625" with a capital A and the
right number of m's. The old search matched only prefixes and substrings, so
`Augmentn`, `amoxycillin`, `metformn` and `tab pan 40` returned "no match" — and a
field that says no to the drug in the patient's hand is a field that gets ignored.

- **Typo tolerance, offline.** Search now ranks exact → brand prefix → word start →
  molecule → keyword → trigram similarity, the same idea as Postgres' `pg_trgm`
  (Dice coefficient over padded 3-grams) but computed in the browser from the
  formulary that ships with the app. No connection needed, no round trip, no
  spinner before the first result. A multi-word term is only as strong as its
  weakest word, so `dolo 650` beats `dolo`.
- **A drug directory behind it (schema 14).** `public.medicines` holds brand,
  composition, form, strength, schedule and the classes the safety rules use, with
  GiST trigram indexes on the brand and the composition and one function,
  `search_medicine_brands(term, limit)`, granted to signed-in seats only. The 59
  starter brands are seeded, so the directory is useful the minute the SQL runs;
  the browser's own list still ranks first, because it knows this clinic's habits.
- **The composition travels with the brand.** Every suggestion shows the brand in
  bold with the generic salt, form and manufacturer in a muted line beneath, the
  way the old field did — and a directory row now brings its composition, its form
  and its dispensing schedule into the prescription line, which is what the
  duplicate-therapy, allergy and H1-register checks read.
- **A field that behaves like a good IDE.** 250 ms debounce on the directory, so
  typing does not become a query per keystroke; stale answers dropped when a newer
  keystroke has already asked; matched letters highlighted; a source label per row
  (Used here / Directory); arrow keys, Home, End and Enter; the list scrolls to the
  highlighted row; and a screen reader announces how many suggestions appeared.
- **Read-only reference data.** RLS on, one SELECT policy for authenticated, no
  INSERT/UPDATE/DELETE grant to any app role; the function is `security invoker`
  so the policy cannot be bypassed. Imports are a service-role job.
- **Two tools for real data.** `scripts/import-medicines.mjs` reads a data.gov.in /
  CDSCO / chemist export (CSV, TSV or JSON), works out which column is the brand
  and which is the composition, skips rows with no molecule, collapses duplicates
  on the same identity the database enforces, and writes idempotent SQL or pushes
  it. `scripts/rxnorm-composition.mjs` re-spells a molecule the way NLM's RxNorm
  does, so `Amoxycillin` and `Amoxicillin` are one drug to the checks.
- **Honest states.** A quiet spinner in the field while the directory is asked, "one
  more letter" below two characters, and "not in the clinic list or the directory —
  keep typing and it is saved exactly as written" instead of a dead end.

## [1.13.1] — 2026-11-04 · schema 13

**The conflict that said "this record was deleted at the clinic" was not a deletion.**
The account screen saves to `public.profiles`; an account created before the database
had `handle_new_user()` never got a row there, so the save had nothing to attach to and
the sync queue reported it as a remote deletion — on the one record that is only ever
the signed-in user's own.

- **The app heals it.** On sign-in and on save, the signed-in account writes its own
  profile row (allowed by the existing `profiles_self` policy). The queue now treats an
  update to a missing `profiles` row as a first write (`UPSERT_ON_MISSING`) and creates
  it with the edit applied, instead of raising a conflict.
- **The screen tells the truth.** A conflict on your own profile reads "Your account
  profile row is not in the database" and offers **Recreate my profile**, which writes
  it with the values you had typed. Other records keep the old wording and still need a
  human: a patient deleted at the clinic is not resurrected by an offline edit.
- **Schema 13 backfills** a profile row for every existing account, named from the
  sign-up metadata, so accounts that never open Settings are fixed too.

## [1.13.0] — 2026-11-04 · schema 12

**A clinic day is two sessions, not one window.** The app modelled hours as
`open_time`–`close_time`, so a clinic that shuts between 1 PM and 6 PM had no way to
say so and the diary offered 2 PM in an empty building. Hours are a list now — at most
two sessions per day, for the clinic and for each doctor — and the break between them
is never a slot.

- **A doctor sits inside one session.** The morning doctor is not bookable in the
  evening, and hours that would cross the clinic's break are refused by the screen, by
  the appointment sheet and by a Postgres trigger (`staff:hours`), not just hidden.
- **Days off are settings.** Weekdays (0 = Sunday) and one-off dates, on the clinic and
  on each person. The clinic being shut closes the diary for everyone; a doctor's own
  leave closes only their column. `public_book` refuses both with `booking:dayoff` and
  `booking:leave`, so the page and the API cannot disagree.
- **Follow-up validity is 3–45 days** instead of 0–180. Existing rows are clamped
  before the CHECK is added, so the migration cannot fail on data that is already there.

**"My account will not save" is fixed, and the reason is on the screen.** The account
screen sent `{ ...profile, ...prefs, theme }` to `profiles` — every key it happened to
hold, including `send_review_request`, which had no column. PostgREST refused the whole
update (PGRST204), so a name change failed because of a notification toggle, and the
person saw "Could not save." The payload is now built from the columns that exist, the
missing column exists too (schema 12), and a save writes through to the database when
the device is online so "saved" is only shown once the server has answered.

**Every failure explains itself.** `src/lib/errors.mjs` turns a refusal into what it
means and what to do: a missing column names itself and points at `supabase/schema.sql`
with the schema number, a seat that is not allowed says so, an expired session asks for
a sign-in, an unreachable server says the change is queued, and a refused value says
which constraint. The raw text is always kept on `detail`, the last five failures are
listed under **Settings → About** with a Copy button, and a crashed screen renders a
panel with the version, the schema and the same diagnostics instead of a blank page.

## [1.12.0] — 2026-11-04 · schema 11

**Four more things reach the patient's phone.** The clinic already messaged patients
by hand from its own WhatsApp. It could not send a **token**, the **appointment
details**, the **bill** or the **slip** — the first two did not exist as messages, and
the last two were "copy this and paste it somewhere".

One composer now builds all of them (`src/lib/messages.mjs`), previews the exact text,
opens `wa.me` from the clinic's own number, and writes what happened to the log:

- **Token** — the number, the doctor, how many patients are ahead and roughly how long,
  the time they were given, and the clinic's number to call.
- **Appointment** — date, time, doctor, address, "arrive 10 minutes early".
- **Bill** — number, total, paid, balance, and the clinic's UPI id when it has one.
- **Prescription** — the medicines and the directions in the language the doctor chose.
- Reminders already existed and are unchanged.

**Consent is a column.** A patient can be marked opted out of WhatsApp, with the date
it was asked for; the composer then refuses in a sentence instead of doing nothing. The
opt-out is on the patient card. No channel is auto-enrolled: every existing patient
defaults to opted-in, because the clinic was already messaging them.

**One log for every message.** Token, invoice and prescription rows join the reminder
log, so "was this patient sent their bill?" is answerable, and a message already sent
today is flagged before it goes twice. Nothing is sent automatically — this is still a
person pressing send, and the log records a person, not a guess.

Schema 11 is additive: `patients.wa_opt_in`, `patients.wa_opt_out_at`, and a widened
CHECK on `reminders.kind`. Verified on PostgreSQL 17 as a fresh install and as a
10 → 11 upgrade, each followed by `supabase/schema-tests.sql` — seven suites, rollbacks
only, including the new suite G for consent and the log.

`docs/WHATSAPP-SHARING.md` is the plan this came from, including why click-to-send is
the transport today and what a Cloud API worker would change.

305 tests in 14 suites.

## [1.11.10] — 2026-11-04 · schema 10

**The demo door opens the demo.** On the published site — the one deployment with
Supabase configured — the footer's **Open Demo** button routed a signed-out
visitor to `/login`. The single entrance the 1.11.8 notes promised therefore
ended on a sign-in form, and the URL the README calls *Live demo* had no demo
behind it. It now always opens the workspace: with no session the store is
already in demo mode against `localStorage`, the shell reads *“Demo workspace ·
sample data”*, and nothing is sent to the clinic database.

Signing in keeps its own button in the marketing nav, and it is the only other
route off the page. `tests/landing.test.mjs` pins both facts — the door does not
branch on `configured` or `user`, and `/login` survives as the Sign in target.

No database change — schema 10 covers this build. 287 tests in 13 suites.

## [1.11.9] — 2026-11-04 · schema 10

**The front desk gets its own workspace.** Reported from a live clinic: a
front-desk seat could open **Doctors & staff**, **Day close** and the
**subscription panel**, and Settings showed it the clinic's GST setup, booking
link, logos and plan — screens it could only read, never change.

Its nav is now Dashboard · Token queue · Appointments · Patients · Billing ·
Reports · Settings. Day close moved to the owner: counting the drawer, writing
down the variance and freezing the day's snapshot is reconciliation, not
collection — **the desk still takes payments at the counter** (`invoice:collect`
is unchanged; the new `day:close` capability owns the close).

Doctors keep the roster (they need to see who they share a clinic with) but lost
Day close too, and the plan panel is gone from the sidebar for anyone who cannot
open it, rather than sitting there disabled.

**Settings is per-seat.** The tab list is derived from capabilities: a front-desk
account gets *My account · Appearance & colours · Offline & sync · About &
version*; *Clinic · Logos & branding · Billing & invoices · Plan & data* are the
owner's, and "Your access" in the About tab now spells out what the seat can and
cannot do — including day close and the roster.

**README** is rebuilt in the [awesome-readme](https://github.com/matiassingers/awesome-readme)
shape: centred logo, pitch and badges; screenshots; quick start that runs in demo
mode; features by seat; the role table with the layer that enforces each row;
plans; structure; configuration; database; testing; deployment; troubleshooting;
docs index.

No database change — schema 10 covers this build. 286 tests in 13 suites; the new
`day:close` and `team:read` rules, and the derived Settings tabs, are pinned by
`tests/rbac.test.mjs`.

## [1.11.8] — 2026-11-04 · schema 10

**One demo door.** The marketing page had four ways into the demo clinic — a hero
button, the closing band, a link in the footer list and a "Sample patients"
button — so a visitor who meant to read pricing could end up in sample data, and
the page read as a demo of itself. There is now exactly one: the footer button
labelled **Open Demo**.

Everything else on the page is the product: the hero offers a single call to
action (plans, or sign up once Supabase is connected), the plan cards lead to sign
up, and the closing band — previously *"Open the demo clinic and click around"* —
now closes on the clinic's own morning. The footer keeps three link groups; the
demo is a button, not a fourth link.

**No reference project.** The repository no longer names the project myClinic's
technical foundation was adapted from — `THIRD_PARTY_NOTICES.md` credits only the
packages the app actually ships.

Two guards keep both promises: `tests/landing.test.mjs` fails if a second demo
entry appears on the marketing page or if any file names the reference project.
283 tests, 13 suites.

**Upgrading.** No database change — schema 10 covers this build.

## [1.11.7] — 2026-11-04 · schema 10

A clinic on the yearly plan was shown as monthly, quoted the monthly price, and —
the part that costs money — **renewed for one month when it had paid for twelve**.
The payment reference it had just recorded disappeared from the screen a moment
after it was saved.

**The licence view was dropping what it needed.** `licenseState()` returned
status, plan, days left and a period end, but not `interval` or `collection_ref`.
Every screen that asked for them got `undefined`: the status card fell back to
"Monthly", prices were quoted monthly, the CSV export wrote `monthly`, and the
renewal dialog passed `months: 1` to a database that would otherwise have used the
row's own interval. The view now carries both, and a test pins them.

**A payment buys the subscription's term.** Renewal reads the saved interval
(`billingPeriod`) rather than the dialog's price toggle, so browsing monthly and
then recording a payment on a yearly plan still buys a year. The demo workspace,
which added a hard-coded 30 days whatever the plan, now extends by the term paid
for — calendar months, matching `renew_subscription()` in Postgres.

**Two smaller things.** The sidebar offers "Manage subscription" only to a seat
that can open it (owner); everyone else sees the plan, the status and who to ask.
And paise print in pairs: `₹23,990.40`, never `₹23,990.4`.

**The README is rebuilt** as a project front page: what the app is, the role
table, plans and the subscription lifecycle, tech stack, project layout, local
setup, database and migration rules, testing gates, deployment, troubleshooting,
and the documentation index. A `.markdownlint.json` keeps it lint-clean.

**Upgrading.** No database change — schema 10 covers this build. If you have not
run `supabase/schema.sql` since v1.11.6, run it once.

## [1.11.6] — 2026-11-04 · schema 10

The Team page has always described three seats: the owner holds *billing, plans,
staff and every clinical record*, the doctor holds *appointments, consultations
and prescriptions*, the front desk holds *appointments, patient registration,
payments*. The app did not enforce it. A doctor could open Billing and raise an
invoice from a consultation; the front desk could open Consultations and read
every note; and Reports — promised to all three — refused the front desk. The
database was looser still: the invoice policies accepted all three roles and the
consultation policy accepted all three, so the API answered yes even where no
screen asked.

This release makes the table true in two places at once — the screens and the
policies — because a hidden button is not a rule.

**In the app.** The capability map is now the single source: `ROLE_MATRIX` prints
the Team page, the nav and every route read the same map, and the screens that
build a bill (`ConsultationForm`, `Consultations`, `PatientDetail`) ask
`can(role, 'invoice:create')` instead of assuming the person is allowed. A doctor
keeps the chart and loses Billing, the Billing tab, *Raise invoice*, *Collect* and
*Save & bill*. Front desk keeps registration, the diary, billing, payments and
the day close, and loses Consultations, Follow-ups and the note text on a
patient's chart. The owner is unchanged.

**What each side still sees.** Losing a table is not the same as losing your
numbers: `monthTotals`, `footfallSeries` and `dayTotals` take
`canSeeConsultations` and fall back to completed appointments, so the front
desk's dashboard, Reports and day close count the patients who actually came in
instead of reporting a clinic that stood still. A doctor's dashboard hides
collected/outstanding and the revenue panels, and shows the waiting queue in
their place; the balance reminders in Follow-ups are not drafted at all for a
role that cannot open an invoice.

**In Postgres (schema 10).** Two policies move and nothing else does. The invoice
policies (`invoices_read`, `invoices_write`, `invoices_update`) stop accepting
`'doctor'`; `consultations_read` stops accepting `'frontdesk'`. Both the
canonical policy definitions and the migration block carry the same lists, and a
new test fails the build if the SQL and the capability map ever disagree again —
which is how the front desk ended up able to read notes in the first place.

**Upgrading.** Run `supabase/schema.sql` again in the Supabase SQL Editor. It is
idempotent and additive: schema 10 rewrites four policies, records itself in
`schema_migrations`, and touches no clinical or billing row. Clinics already
running schema 9 upgrade in one pass.

Suites A–F pass on a fresh install and on a 9 → 10 upgrade, including new suite F,
which signs in as each of the three seats in turn and checks what each can read,
raise and settle.

## [1.11.5] — 2026-11-05 · schema 9

A clinic created after schema 8 had no public address. `create_clinic()` never
set `slug`, so the booking link Settings handed over — and every poster, WhatsApp
message and Google listing carrying it — opened a page that said *no clinic is
published at this address*. Settings did not make it obvious, because it filled
the gap with the sample clinic's slug (`sunrise-opd`): the owner copied a link
that looked right and went somewhere else.

Three things were wrong and all three are fixed.

**The address is minted when the clinic is created.** `create_clinic()` now
inserts `slug`, using a new `public.next_clinic_slug(name)`, which steps around
an address another clinic already holds (`dr-mehta-clinic`, `dr-mehta-clinic-1`).
Provisioning also no longer fails when the owner left their name blank.

**Schema 9 gives every existing clinic one.** A row-by-row backfill (not one
`UPDATE` — each pass has to see what the previous pass took) fills in a missing
slug and rewrites any that the public lookup could never match: capitals (the
lookup lowercases the address), punctuation, or a slug past 40 characters. A
`clinics_slug_format` check constraint keeps it that way.

**The owner can change it, safely.** New `public.set_clinic_slug(clinic, slug)`,
owner-only and revoked from `public`/`anon`, normalises what was typed, steps
aside on a collision and falls back to the clinic's name when the field is
cleared. It returns the address that is now live, so Settings can show exactly
that.

On the client: Settings shows the link the database answers on and nothing else —
Copy and Open stay disabled until a link exists instead of offering the demo
clinic's — and a changed name reads *"Not saved yet — patients stay on
/book/old-name until you save."* `clinicSlug()` in `public-booking.mjs` mirrors
`clinic_slug()` in SQL, and `tests/booking-link.test.mjs` holds both to the same
examples. `/book` with nothing after it no longer renders the sample clinic.

The public page also stopped waiting for the staff workspace: `/book/:slug` and
`/booking/:ref` now render outside `StoreProvider`, so a patient sees the clinic
instead of "Opening your clinic…" while the clinic's patients, invoices and diary
load (or fail to) on their phone.

**Run `supabase/schema.sql` again.** It is idempotent and additive; it registers
migration 9 and fills in every existing clinic's address. Schema 8 projects keep
working without it (the client falls back to a plain row write), but a clinic
created there still has no slug.

## [1.11.4] — 2026-11-04 · schema 8

Saving a staff member failed in a live clinic with

```
PATCH /rest/v1/staff?id=eq.… 400 (Bad Request)
{"code":"PGRST204","message":"Could not find the 'client_updated_at' column of 'staff' in the schema cache"}
```

— and then repeated every few seconds, because that operation could never succeed
but was also never given up on. Worse, it sat at the head of the outbox, so **every
write queued behind it stopped syncing**.

### Fixed
- **The offline layer no longer sends columns a table does not have.** `staff` and
  `invoices` declare neither `client_id` nor `client_updated_at`, but every queued
  update was stamped with the second and every queued create carried the first. So
  editing a staff member, and *creating an invoice* ("Save & bill"), were both
  rejected by PostgREST. `OFFLINE_COLUMNS` in `src/lib/offline.js` now mirrors the
  schema, and a new guard in `tests/schema.test.mjs` fails the build if the two
  drift apart again.
- **Idempotent replay does not need `client_id`.** The client already generates the
  row's primary key, so a replayed insert hits the duplicate key and is recognised
  as already applied; where `client_id` exists it is still used, and where it does
  not the replay dedupes on `id`. One invoice stays one invoice.
- **A rejected change can no longer block the queue.** A permanent failure (4xx with
  no recognised code) is retried `MAX_SYNC_ATTEMPTS` (5) times with backoff and is
  then moved to the sync centre as a conflict with the server's message — the rest
  of the outbox keeps draining. Network errors, rate limits, expired sessions and
  unsynced parents still retry indefinitely, as before.
- **Columns the database has not got yet are dropped, not fatal.** If a build is
  newer than the SQL that was run (the normal state during an upgrade, and permanent
  if the paste was skipped), the offending column is removed from the payload and
  the write is retried once. `PGRST204` / `column … does not exist` is now classified
  as a repair rather than a fatal error.

### Added
- `tests/sync.test.mjs` — 15 tests over the replay engine with a fake PostgREST that
  rejects unknown columns exactly the way the real one does: staff edits carry no
  stamp, clinical edits still do, an invoice create sends no `client_id` and lands
  once when replayed, a missing column is dropped and the write still lands, a
  permanently rejected change reaches a human instead of looping, a poison operation
  no longer blocks the writes behind it, and a network failure is still just a
  backoff. 240 tests total.

## [1.11.3] — 2026-11-04 · schema 8

`schema.sql` could not be applied to a new Supabase project: schema 8 (public
booking, shipped in 1.11.0) stopped at `syntax error at or near "both"`, so the
booking functions, the booking-reference column and the slug backfill were never
created. A second defect sat behind it — every online booking that created a new
patient would have failed at runtime. Both are fixed, and the schema is now applied
and exercised against a real Postgres before release.

### Fixed
- **`btrim(both '-' from x)` is not SQL.** `btrim` takes two arguments
  (`btrim(x, '-')`); the `BOTH … FROM` form belongs to `trim`. The expression is now
  a function of its own, `public.clinic_slug(name)`, so the rule has one home:
  32 characters of lower-case ASCII, hyphens at the ends trimmed, `clinic` when
  nothing survives (a name written in Devanagari, for example).
- **`public_book()` could not create a patient.** It declared a local variable named
  `code` and then queried `patients.code` in the same statement, which Postgres
  refuses as an ambiguous reference — but only when a booking needed a *new* patient,
  so it would have surfaced as "the booking page does not work for new patients" after
  the syntax error was fixed. Renamed to `patient_code`, and the column is qualified.
- **Schema 8 now checks for its own objects.** The migration skipped itself when
  `app_meta.schema_version` was already 8, which is exactly what a paste that stopped
  half-way leaves behind. It now also asks whether `public_book()` exists, so a
  half-applied database finishes on the next run instead of silently staying broken.

### Added
- `supabase/schema-tests.sql` gains **Suite C · public booking** (the five anon RPCs
  called the way the booking page calls them: profile, book, the same tap twice, one
  live booking per phone, a taken slot, the slot grid, the horizon, phone and name
  validation, a closed clinic, busy minutes leaking nothing, lookup, cancel, a
  cancelled slot being re-sold, the three-a-day flood guard, anon reading no table,
  and the definer/pinned-`search_path` shape of the surface) and **Suite D · naming**
  (`clinic_slug` pinned for case, punctuation, end hyphens, non-ASCII and null).
  Both roll back.
- `tests/schema.test.mjs` — 10 guards that run in `npm test`: no `btrim(… both … from)`,
  no variable named after a column in `public_book`, every `security definer` function
  pins `search_path`, the five RPCs are revoked from `public` and granted only to
  `anon`, the file is one transaction, dollar-quotes balance. 224 tests total.

### Verified
- `supabase/schema.sql` applied to a blank PostgreSQL 17 database: exit 0, version 8.
- Upgraded a schema-7 database carrying four clinics with null slugs (two of them
  with the same name, one with a Devanagari name): version 8, slugs
  `sunrise-multispecialty-opd`, `sunrise-multispecialty-opd-1`, `clinic`, `weird-name`.
- A version-8 database whose `public_book()` had been dropped: re-running the file
  restored it.
- All four suites pass, 45 assertions: `ALL RLS CHECKS COMPLETED`,
  `ALL LICENSING CHECKS COMPLETED`, `ALL BOOKING CHECKS COMPLETED`,
  `ALL SLUG CHECKS COMPLETED`.

## [1.11.2] — 2026-11-04 · schema 8

The marketing site and the app now have one set of breakpoints instead of a
collection of one-off media queries, and the phone version of the landing page is
built to be read on a phone rather than merely squeezed onto one. No schema change.

### Fixed
- **The footer stacks properly at every width.** It was a single flex row of seven
  items: on a phone the copyright, the version and four links wrapped into an
  unreadable line, and on a wide screen it ignored the page's 1280px container and
  started hard against the window edge. It is now a real footer — brand and pitch,
  three titled link columns, a bottom bar with the copyright and version — that goes
  two columns at 760px and one at 360px, with 44px tap targets and safe-area padding
  for the iOS home bar.
- **The closing call-to-action no longer collapses.** It used an inline
  `grid-template-columns: minmax(0,1fr) auto`, so on a phone the text was squeezed
  into a column about forty pixels wide — the heading rendered one word per line —
  while the buttons overlapped it. `.mk-final` stacks below 760px and the buttons go
  full width.
- The hero's `<br>` is ignored below 640px, so the headline wraps by measure instead
  of leaving "for" alone on its own line.
- The security cards form two even rows of three on a wide screen instead of a row of
  four with two orphans.

### Changed — the phone layout is now deliberately simpler
- **The nav folds into a menu.** The four section links no longer vanish below 900px
  with no way to reach them: a menu button opens a sheet with Features, How it works,
  Pricing, Security, the deployment guide and the patient booking page. It closes on
  Escape, on a link, and when the screen grows. On a phone the "Sign in" button moves
  into that sheet, so the bar is brand, theme, Start free, menu.
- **Twelve feature cards become twelve folded rows** below 640px — icon and title,
  tap to read the paragraph. The landing page is 2200px shorter on a 390px screen
  (8608 → 6400) with nothing removed.
- **Pricing shows one plan at a time** on a phone, behind a Solo / Growth /
  Multi-clinic switch, instead of three cards stacked 1600px deep.
- Tighter type and rhythm on a phone: smaller section padding, tighter card padding,
  and the capability chips scroll sideways on one line instead of wrapping to five.

### Added
- `src/lib/responsive.mjs` — `layoutFor(width)` (`phone` ≤640, `tablet` ≤900,
  `desktop`), `isCompact`, `usesMenu`, and the footer link groups as data.
- `src/lib/use-layout.js` — the hook that keeps the layout bucket in sync with the
  viewport, coalesced into one animation frame.
- 14 new tests (214 total) covering the breakpoints, the fallbacks and the footer
  links: every target is an in-page anchor or a route that exists, never both.

## [1.11.1] — 2026-11-04 · schema 8

Inviting a front-desk seat or another doctor did not work. In a live clinic the
invitation was written but never claimed — the invited person signed up, found no
membership, and was asked to create a clinic of their own. In the demo it created a
half-built person (named after their email, no hours, ₹0 fees) and quietly demoted
the demo user from owner to doctor, because the role was read from `staff[0]` —
whichever seat was added most recently.

### Added
- **Pending invitations** in Doctors & staff: who is waiting, their role, days left
  before the offer lapses, the link to send, and a way to withdraw it.
- The invitation carries a name, and — for a doctor — a specialty and a
  qualification, which `accept_invite()` copies onto the seat. The client writes the
  invite row directly (the same owner-only policy `invite_staff()` uses), because
  the RPC carries no specialty.

### Fixed
- **The seat is claimed on first sign-in.** `accept_invite()` is now called from
  `loadLive()` when an account has no membership, so an invited front-desk member or
  doctor lands inside the clinic instead of being pushed to onboarding.
- **The invitation link carries its token** (`#/signup?invite=<token>`), kept in
  sessionStorage across sign-up and email confirmation, and passed back to
  `accept_invite()`. The signup page recognises it: it says "You have been invited",
  hides the clinic-name field and creates the account directly into the clinic.
- **A refused claim is explained.** If the plan has no seat left, the invitation was
  withdrawn, or the address does not match, the reason is shown on the next screen —
  not swallowed by an empty catch.
- **Email confirmation lands in the app** (`#/app/dashboard`) rather than on
  onboarding, so a new owner is routed correctly and an invitee's seat is claimed
  before anything else happens.
- **The demo invite creates a complete seat**: a readable name (`priya@…` → Priya,
  `dr.new@…` → Dr. New), the clinic's hours, slot length and fees for a doctor, and a
  calendar colour no one else is using. It no longer demotes the demo owner to
  doctor afterwards.
- The clinic role and current member are read from the owner row, not from
  `staff[0]`.

## [1.11.0] — 2026-11-04 · schema 8

Patients could not book themselves. Every appointment started with a phone call the
desk answered mid-queue, and a patient who wanted to cancel had to reach a human.
This release gives each clinic a page at `/#/book/<clinic>` that works with no
account, and makes the booking a first-class appointment rather than a request.

### Added
- **Public booking page** (`/#/book/:slug`). Clinic name, brand colour and phone at the
  top; the doctor's day split into morning, afternoon and evening; a 14-day strip that
  greys out the days that are already full; name, mobile and an optional reason. No
  account, no payment, nothing clinical.
- **A reference the patient keeps** (`BK-4K7P2Q`) and a `/#/booking/:ref` page to look the
  appointment up and cancel it. Cancelling releases the slot immediately and keeps the
  record.
- **Settings → Clinic → Public booking**: on/off switch, the copyable link, the slug, how
  far ahead the diary opens (7/14/21/30 days) and a note shown to patients.
- **Reports → Where the diary comes from**: walk-in, phone, online and referral split for
  the month, so a clinic can see whether the link is working.
- `appointments.booking_ref` and `appointments.cancelled_at`; the booking page's five
  `security definer` RPCs, granted to `anon` and to nobody else.

### Changed
- An appointment's `source` now carries through from the public page (`'online'`) and is
  reported rather than assumed to be a walk-in.
- `appointments` uniqueness moved from a full constraint to a partial unique index on
  live rows, so a cancelled slot can be booked again without deleting history. Strictly
  weaker than the constraint it replaces: no row that satisfied the old rule can violate
  the new one.
- The landing page links to a real booking page and lists online booking in the
  capability strip.

### Fixed
- A clinic row that never had a `slug` (the column arrived in migration 4 for branding
  and was never filled) is given one during migration 8, derived from the clinic name.

## [1.10.1] — 2026-11-04 · schema 7

A marketing patch: the landing page did not mention the release it was selling.

### Changed
- The feature grid gains **Close the day, not a notebook** (collections by method, cash counted
  against cash expected, the frozen snapshot) and **Reminders with a paper trail** (one
  privacy-safe message per patient, WhatsApp and copy actions, a send log that stops the same
  patient being chased twice). Twelve cards, three to a row.
- The section headline reads "One clinic, from the first token to the closed day", the hero
  paragraph ends on the counted drawer, and the capability strip lists **Day close**.

No application behaviour changed.

## [1.10.0] — 2026-11-04 · schema 7

The end of the day, inside the app. Until now the front desk closed the day on a
notebook: cash counted against a total read off the billing screen, and the visits
that were never billed found later — usually by the accountant, usually a month on.
Day close does both jobs in one pass, and keeps the receipts.

### Added
- **Day close** (`/app/day-close`). Money in for any day, split by payment method,
  including part payments collected today against older bills. Cash expected in the
  drawer, cash counted, and the variance — short, over or matching — with a note.
- **A close is a snapshot, not a query.** Closing writes `day_closes` (one row per
  clinic per day) with the totals frozen at that moment, so a sheet printed at 9pm
  still agrees with the app after tomorrow's invoices arrive. A closed day can be
  reopened and re-closed; the row is updated, never stacked or deleted.
- **Missed-charge detector.** Every charge the day leaked, with the patient, the
  amount and the way to fix it: a patient marked completed with no invoice, notes
  saved with no bill, a bill from today still open (part paid or untouched), and
  dues older than a week, aged in days.
- **Reminder queue** on Follow-ups. One privacy-safe message per patient, drafted
  from three sources: booked appointments inside the reminder lead time, recalls
  that are due or overdue, and balances owed for longer than a week. Balances for
  one patient are totalled into a single message.
- **A send log** (`reminders`). Copy, open WhatsApp, mark sent or skip — the log
  records which, on which channel, when, and by whom. It is deliberately honest:
  nothing claims delivery it cannot prove. Anything logged inside its window
  (1 day for an appointment, 3 for a recall, 7 for a balance) drops out of the
  queue, so a patient is never chased twice for the same thing.
- **Quiet hours and lead time are honoured** from Settings → Reminders. Drafts made
  overnight are held for the morning rather than pretended to be sent.
- Day sheet as text for the clinic group, and as CSV for the accountant.

### Changed
- The per-recall "Remind" message and the queue now share one message builder, so
  every reminder carries the clinic, the doctor, the date and the time — never a
  diagnosis, a drug or a reason for the visit.
- The day's own navigation gains **Day close** under Records & money, and a way in
  from the dashboard header.

### Notes
- Schema 7 adds `day_closes` and `reminders` with RLS: everyone in the clinic reads
  the day sheet, the owner and front desk write it; the send log is append-only for
  staff and deletable only by an owner. The client reads both tables tolerantly, so
  a database still at schema 6 runs every other screen and says which migration is
  missing.

## [1.9.0] — 2026-11-04 · schema 6

A phone pass over the whole app. Desktop is untouched — every rule lives inside a
`max-width` query — but a doctor between rooms, or a front desk on a tablet, now gets
a layout built for a thumb instead of a squeezed desktop.

### Changed
- **Appointments day board → agenda.** On a phone each slot is a row: time and status
  in a left rail, the patient's full name across the width, the actions underneath
  where a thumb reaches them. Free and past slots collapse to a single quiet line.
- **Lists read down, not across.** Consultations, patients, invoices and the "waiting
  for notes" queue each became a two-line card with a full-width action row. The
  waiting queue in particular was unusable: its rows were a broken column of time,
  avatar, badge and button with the name spilling outside the card.
- **KPI tiles two per row** and stacked internally (icon + label, value, meta), so a
  long label can no longer collide with the number inside the accent tile.
- **The consultation sheet fills the screen.** Header and footer are sticky, the
  footer's committing action ("Save & bill") gets its own full-width row, and the
  prescription grid puts the drug name full width with dose / how often / for / food
  relation in two columns. "Recently prescribed here" is one swipeable row.
- **Long registers page themselves** — 12 rows on a phone, 80 on a desktop, with a
  "Show 12 more" row that says how many are left.
- **Wide report tables scroll inside their card** rather than wrapping every heading
  and hiding columns.
- Every interactive element is at least 38–44px, and form fields use a 16px font so
  iOS no longer zooms the page when a field is focused.

### Fixed
- The patient row's "Book" action was a borderless ghost button stretched across the
  row, so it read as empty space between the name and the icons.

## [1.8.0] — 2026-11-03 · schema 6

### Added
- **A clinic medicine master with safety checks** (`src/lib/medicines.mjs`,
  `src/components/MedicinePicker.jsx`). The drug field is now a typeahead over ~50 common
  Indian brands with their molecule, strength, form and dispensing schedule; it matches on
  brand (`dolo`), molecule (`paracetamol`) or symptom (`fever`), and picking a row fills the
  dose, frequency, duration and food relation from that medicine's default template — which
  is where the retyping actually disappears.
- **Typing is never blocked.** The field is a plain text input first and a typeahead second:
  an unknown drug is saved exactly as written, and the line then still goes through the
  safety checks using an inferred molecule when the name matches one.
- **Safety panel on every prescription** (`checkPrescriptionSafety`): duplicate molecule
  (two brands of the same salt), duplicate *class* (two NSAIDs, two PPIs, two
  antihistamines, two statins…), ~22 curated interaction pairs, and the patient's own
  free-text allergy field matched against the molecule and its class. Severity ordering is
  high → moderate → info so the dangerous finding is at the top.
- **High-severity findings must be acknowledged, and the acknowledgement is recorded.**
  Saving is blocked until the prescriber ticks *"I have reviewed this and want to prescribe
  anyway"*; the finding ids, the accepted ids, the formulary version and a timestamp are
  written to `consultations.rx_safety` (schema 6) — the audit trail a doctor needs if a case
  is questioned, without adding clicks to the everyday prescription.
- **Schedule H1 / X notice**: prescribing an H1 drug raises a register notice (not a block)
  naming the drug that must be entered in the H1 register.
- **Prescriptions are numbered** `RX/26-27/0001` — their own series, independent of
  `INV/…` invoices, session-scoped to the financial year, unique per clinic in the database
  (`consultations.rx_number`, `rx_version`, schema 6), and printed on the prescription.
- **"Recently prescribed here"** replaces the fixed template list: the drugs this clinic
  actually writes, one tap away, with their real doses.
- Prescription print now shows each drug's molecule, form and H1/X schedule under the brand
  name — what a pharmacist and the next doctor read.

### Fixed
- **The consultation dialog stole the caret on every pause.** Its "focus the first field"
  timer re-armed on every render (`onClose` was an inline function in the effect's
  dependencies), so pausing mid-word pulled the cursor to the header's Close button. It now
  focuses once, on open, and only if the user has not already moved the caret.
- **Dead interaction rules in the formulary.** Levothyroxine was tagged `thyroid` while
  three rules matched `levothyroxine`, so the calcium / iron / PPI warnings could never
  fire; `duplicateClasses` listed `ppi` twice. The test suite now fails if a rule names a
  class no medicine carries.
- A brand that already carries its strength ("Dolo 650") no longer prints it twice
  ("Dolo 650 650 mg"), and `financialYear()` accepts a `Date` as well as an ISO string.

## [1.7.0] — 2026-11-03 · schema 5

### Added
- **UPI collection on unpaid invoices.** A clinic can now set its UPI ID (VPA) in
  *Settings → Billing & invoices → Payments & UPI*; every unpaid invoice then carries a
  scannable QR with the exact balance pre-filled, on screen and on paper. The QR is
  generated locally as SVG (`src/lib/upi.mjs`, `src/components/UpiQr.jsx`) — no QR
  service, no network call, and it stays sharp when printed at 300 dpi. Money still moves
  clinic-to-patient directly; the app only records that it happened.
- **One payment sheet, three entry points.** `CollectPayment` is used by the billing list,
  the invoice document and the patient chart, so collecting behaves identically wherever
  the front desk stands. It shows the QR *before* anything is recorded (scan → confirmation
  → type the reference → save), supports part payments, and captures the method plus an
  optional reference (UPI UTR / card last-4 / receipt number).
- **`invoices.paid_on` and `invoices.payment_ref`** (schema 5) print on the invoice, so a
  settled bill says *when* and *how* it was settled.
- **A "next step" strip on the patient chart**: outstanding money with a one-tap *Collect*,
  or consultations that were never invoiced with a prompt to raise the invoice.

### Changed
- **Invoice document rebuilt** (`InvoiceView`): proper tax-invoice header with status
  stamp, billed-to / doctor / payment columns, line-item table, totals with the amount in
  words, and a pay block that becomes a *Paid in full* receipt once the balance is zero.
- **Print layout for both documents**: A4 `@page` margins, a repeating page footer with the
  clinic contact and document number, colour-exact QR and status stamp, no page breaks
  inside totals or the pay block, and a white paper background (the app's screen backdrop
  no longer leaks into the PDF).
- **Prescription** now shares the invoice's header conventions (document kind, doctor,
  register number, date), gets a framed patient strip, a real clinic footer, and no longer
  prints a red allergy alert for "None reported" or repeats the follow-up date in English.
- **Consultation → bill → collect is continuous**: *Save & bill* opens the invoice it just
  raised, an invoice created from Billing opens as a document, and a patient chart shows
  what is unbilled or unpaid instead of making the user hunt for it.

### Fixed
- **"Bill" on the consultations list opened a broken route.** It navigated to
  `/invoice/INV/2526/0001` (the invoice *number*) instead of the created row's id, landing
  on "Invoice not found". It now opens the invoice that was just written.
- Amount-in-words and payment-application helpers (`amountInWords`, `applyPayment`) live in
  `logic.mjs` so the UI and the store can never disagree about a balance.

## [1.6.0] — 2026-11-03 · schema 4

### Changed
- **`supabase/schema.sql` is now the single source of truth for the whole database.**
  The separate `licensing.sql`, `branding.sql`, `rls-tests.sql` and `licensing-tests.sql`
  files are gone. One file creates a fresh project *and* upgrades an existing one in
  place, in a single transaction, from any earlier version — so "the database needs
  updating" is answered by re-running the same file.
- **The file carries its own version story.** A header version registry, a
  `schema_migrations` ledger, `app_migrations()` and `app_schema_version()` report where a
  database stands and what this file expects. Each migration is a guarded block that
  checks the recorded version, runs only if needed, then records itself.
- `supabase/schema-tests.sql` merges both regression suites (role matrix + licensing) into
  one rolled-back run, ending in `ALL RLS CHECKS COMPLETED` / `ALL LICENSING CHECKS COMPLETED`.
- README, `docs/SUPABASE-SETUP.md` (§3 is now one step, not three) and `docs/SECURITY.md`
  document the single-file model; `npm run test:security` checks for it.

### Fixed
- **`license_state()` is now `volatile`.** It seeds a default subscription row on first
  read for a database that predates licensing, and a `stable` declaration made that write
  fail with *"INSERT is not allowed in a non-volatile function"* — the first licence check
  on an upgraded clinic would error instead of returning a plan.
- Seat-limit assertions in the test suite are now isolated in their own exception blocks,
  so a rejected insert can no longer roll back the accepted ones around it (a plpgsql
  `exception` block is a sub-transaction).

## [1.5.0] — 2026-11-03 · schema 4

### Added
- **Clinic logos.** Settings → *Logos & branding* takes a **square** logo (1:1) and a
  **wide** one (up to 4:1). Either stands in for the other, so a clinic that uploads one
  file still gets a header on its paperwork.
- **They land everywhere they should.** The wide logo heads prescriptions and invoices,
  the square one becomes the sidebar mark, and both are available for WhatsApp profile
  photos and email signatures through `brandKit()`.
- **`src/lib/branding.mjs`** — pure logo rules: a two-shape catalogue, byte-level image
  sniffing, an SVG safety check, size arithmetic and the shared brand kit.
  **`src/lib/logo.js`** — the browser half: reads the file, re-encodes through a canvas,
  drops EXIF, and keeps the output under a bounded size.
- Logo columns, their size/format guards and the `schema_version = 4` bump live in
  **§4 of `supabase/schema.sql`** (originally shipped as a separate `branding.sql`).
  11 new unit tests (75 total).

### Security
- Image **type is decided by magic bytes**, not by the file name or the browser-supplied
  MIME type, so a renamed file cannot slip through.
- **SVG logos are parsed as text and refused** when they contain script, event handlers,
  `foreignObject`, remote `href`/`xlink:href` or `@import`. Raster logos are re-encoded
  through a canvas, which strips anything that is not pixels.
- Logos are only ever stored as `data:image/…` URLs; the database constraint rejects any
  other value, so a logo field cannot be used to smuggle a remote URL into documents.
- Uploads are capped at 2 MB in, ~220 KB stored, with a hard row-level guard.

### Fixed
- **The allergy line printed as a bare `:` on every prescription** — the chip read
  `d.heading_allergy`, but the sheet exposes `d.allergy`, so the label was `undefined`
  in all ten languages. Patients with allergies now see `ALLERGY: Penicillin`.
- An invoice table wider than a 360px phone pushed the whole page sideways; the table now
  scrolls on its own.
- The landing page hero badge was hardcoded `v1.0` and had been stale since 1.1.

## [1.4.0] — 2026-11-03 · schema 3

### Added
- **`src/lib/schedule.mjs`** — one pure scheduling engine for the whole app:
  `intervalOf`, `overlaps`, `detectClashes`, `availableSlots`, `groupSlots`,
  `suggestNext`, `buildDayBoard`, `weekLoad`, `weekByDoctor`, `explainConflict`.
  Intervals are half-open, so back-to-back visits never clash and a 30-minute
  booking correctly blocks both 15-minute rows it covers. 11 new unit tests (65 total).
- **Day board** (`/app/appointments`) — a column per doctor, blocks that span their
  real duration, dashed bookable slots, a live marker on the visit happening now, and a
  separate list for bookings that sit off the slot grid so nothing silently disappears.
- **Week view** — load per doctor per day: open slots, bookings and utilisation, with a
  click-through that opens that day's board for that doctor.
- **Slot-first booking sheet** — times grouped Morning / Afternoon / Evening, booked
  slots struck through and disabled, day stepper, and a *Next free* button that jumps to
  the earliest workable slot across the clinic.
- **Undo** for cancelled and no-show bookings in the day view, with the freed slot named.
- KPI strip on the scheduling screen: scheduled, in clinic, completed, free slots and
  utilisation, all computed from the same engine as the board.

### Changed
- Availability is interval-aware everywhere. A visit now blocks its whole duration
  rather than just the starting row, and "outside working hours" is judged on the visit's
  **end** time, so a 45-minute consultation can no longer start four minutes before close.
- Demo data now seeds each appointment inside its doctor's own session, so the board,
  the token queue and Reports all describe a believable clinic day.

### Fixed
- Booking a specific time from an empty slot opened the sheet with 09:00 preselected —
  the clicked slot was dropped when the sheet re-seeded, which could book the wrong time.
- `week` did not honour an injected clock, so "today" was highlighted from the real date.

## [1.3.0] — 2026-11-03 · schema 3

### Added
- **Subscription licensing.** §3 of `supabase/schema.sql` adds `clinic_subscriptions`,
  `license_state()`, owner-only `change_plan()` / `renew_subscription()` /
  `start_trial()` / `set_license_status()`, a `seat_guard` trigger and a
  `subscription_write_guard` trigger. Every clinic starts on a 14-day Growth trial;
  yearly billing is 20% cheaper.
- **`/app/subscription`** — plan cards with proration-free upgrade/downgrade pricing,
  live seat meters, payment recording with a collection reference, and a CSV export of
  the current terms. Owner-only, mirroring the RPCs.
- **`src/lib/license.mjs`** — the pure client mirror of the database rules:
  `trial → active → grace (7 days) → read_only → expired`, seat arithmetic, pricing.
  Covered by 9 new unit tests (54 total).
- **Licence banner** in the app shell and a real status badge on the sidebar plan card.
  Quiet while healthy, loud in the last week of a trial, and unmistakable once writes stop.
- **`supabase/licensing-tests.sql`** — a rolled-back suite that proves the trial cannot be
  farmed, seat limits hold, downgrades below usage are refused, the read-only gate blocks
  writes while reads keep working, and renewal restores the active state.

### Changed
- `create_clinic()` now creates the trial subscription in the same transaction.
- The demo workspace persists its licence on first boot, so offline demos behave the same.
- `npm run test:security` now lists both database suites and their operator commands.

### Safety
- Read-only mode blocks writes in the UI **and** in Postgres; reads, printing and CSV
  export keep working in every state. Nothing is deleted when a subscription lapses.

## [1.2.1] — 2026-11-02 · schema 2

### Changed
- **Toolchain on Node 26 LTS + npm 12.2.1.** `.nvmrc` / `.node-version` pin 26.13.0
  (Lithium), `packageManager` pins npm 12.2.1, and the Pages workflow installs it
  explicitly. `engines` now states the real floor (`node >=22.22.0`, required by
  react-router 8), and CI verifies Node 22 and 26. Verified on Node 26: `npm ci`
  leaves the lockfile untouched, 45/45 tests, build, `check:pages`, `test:security`
  and `npm audit` all pass.
- **Pages workflow reports its own configuration.** It prints the resolved node/npm
  versions, fails if a placeholder Supabase URL is baked into the bundle, and emits a
  notice (or a warning) depending on whether the Supabase secrets reached the build.
  A demo-mode deploy is now visible in the Actions log instead of being discovered
  after someone tries to log in.

### Added
- **Supabase connection self-test** on the setup page (`/#/setup` → *Run test*). Six
  checks: project URL, publishable-key safety (a service-role/secret key is a hard
  fail), HTTPS origin, base-path match, REST reachability with the key, and
  `app_schema_version()` drift. Pure logic in `src/lib/health.mjs`, covered by 6 new
  unit tests.
- **[`docs/SUPABASE-SETUP.md`](docs/SUPABASE-SETUP.md)** — the go-live checklist:
  project creation, the exact redirect URLs for `rajeshlande.github.io/myClinic/`,
  repo secrets, deploy, and a troubleshooting table.

## [1.2.0] — 2026-11-02 · schema 2

### Added
- **Offline-first sync.** Writes land in a local outbox and replay to Supabase; a
  three-way field merge, an explicit conflict policy for money and status fields, and
  reviewable conflicts in a sync centre. Idempotent replay via client ids.
- **Role matrix in the database.** Per-role RLS for every clinical table,
  `invoice_guard()`, `staff_guard()`, owner-granted membership through
  `invite_staff()` / `accept_invite()`.
- **Seven accent palettes**, each with a hand-tuned light and dark ramp.
- **Prescriptions in ten Indian languages** with a print-ready A4 slip and a
  "copy for WhatsApp" action. Drug names deliberately stay in English.
- **Version management**: app/schema versions, build id, changelog UI, schema-drift
  detection (`app_schema_version()`).
- Documentation set: `docs/SECURITY.md`, `docs/DEPENDENCIES.md`, `CONTRIBUTING.md`.
- Repo is publish-ready: CI workflow (Node 22 + 24), Pages deploy workflow, issue/PR templates, `SECURITY.md`, `CONTRIBUTING.md`, Node engine pinning via `.nvmrc`.

### Fixed
- **Critical (security):** any authenticated user could self-assign the `owner` role of
  any clinic via the staff table. See `docs/SECURITY.md`.
- **High:** roles were enforced only in the UI — front desk could author consultations
  and delete records through the API.
- **High:** the whole workspace (including patient data) was persisted to one
  `localStorage` key with no expiry and no purge on sign-out.
- **Medium:** `issue_token()` trusted patient and doctor ids from another clinic.
- **Medium:** `clinics_insert` accepted any authenticated insert.
- `?new=1` deep links did not open the form when the page was already mounted.
- The offline badge crashed when mounted outside the store provider.
- Outbox operation ids collided with row ids, causing an update to be replayed as a create.

### Changed
- Upgraded the toolchain: Vite 8, `@vitejs/plugin-react` 6, lucide-react 1, React 19.3,
  react-router 7.18, supabase-js 2.118. Main bundle 552 kB → 356 kB.
- Node 22.12+ is now required (Vite 8 and supabase-js 2.118 both need it).

## [1.1.0] — 2026-11-02 · schema 1

### Added
- Walk-in token queue with daily per-doctor numbering, a waiting-room display and
  token actions at the desk.
- GitHub Pages deployment with relative-base builds and a readiness check.
- Installable PWA: update bar, install prompt, offline shell.

## [1.0.0] — 2026-10-30 · schema 1

### Added
- Appointments, patient charts, consultations, billing, follow-ups, reports and team.
- Supabase auth with PKCE, clinic-scoped RLS, integer-paise money, demo workspace.

[1.2.0]: https://github.com/rajeshlande/myClinic/compare/v1.1.0...v1.2.0
[1.1.0]: https://github.com/rajeshlande/myClinic/compare/v1.0.0...v1.1.0
