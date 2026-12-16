# DESIGN.md — the visual system this app already has

**Every value below is declared in this repository.** The token contract and its enforcement live in
[`docs/UI-STANDARDS.md`](docs/UI-STANDARDS.md); this file is the short, agent-facing map of the same system, plus the
three parts that document does not cover: colour, the waiting-room board's own dark scale, and the rules for turning a
design tool's finding into a decision. Where this file and `docs/UI-STANDARDS.md` disagree, that one wins.

Last derived at **1.67.1**, 2026-12-14, by reading `src/styles.css` (:root, the component layer, the board block),
`src/styles/theme.css`, `src/components/ui.jsx`. `tests/design-docs.test.mjs` fails if a token or colour named here
stops existing in the stylesheet.

---

## 1. The one sentence

**A dense, quiet clinical tool with two loud surfaces** — the marketing page and the waiting-room board. Everything
else is a working surface for someone with a queue in front of them: white cards on a light grey field, one teal accent,
small radii, a 4-px spacing scale, and type that is read at a desk rather than across a room.

## 2. Colour

Declared once in `:root` (`src/styles.css`). A page does not invent a colour; a status colour is a **text** colour first
and clears 4.5:1 on its own tint.

| group | token | value | used for |
|---|---|---|---|
| brand ramp | `--brand-50` … `--brand-900` | `#eefbf7` `#d5f5ec` `#aeead9` `#79d8c1` `#43bfa3` **`#0f766e`** `#0b605a` `#0a4d49` `#093e3b` `#07332f` | the one accent: primary buttons, links, active states, the token strip |
| brand mechanics | `--brand-hover` `--brand-on-fill` `--brand-on-hover` | `--brand-600`, `#fff`, `#fff` | the colour a filled brand surface moves to under the pointer — the ramps run in opposite directions in light and dark, so one number cannot serve both |
| field | `--bg` `--surface` `--surface-2` `--surface-3` | `#f5f6f8` `#ffffff` `#f5f6f8` `#edeff3` | page, card, inside-a-card, recessed |
| lines | `--border` `--border-strong` | `#e7e8eb` `#ced1d7` | hairlines; the stronger one only for an edge that must be seen |
| text | `--text` `--text-2` `--muted` `--faint` | `#0a1b39` `#3b4961` `#5c6879` `#5c6879` | body, secondary, labels, the quietest caption |
| status | `--success` `--warn` `--danger` `--info` (+ `-bg` each) | `#1a7f45` `#9a6a12` `#c92a2a` `#1f6fd6` | text on its own tint (`#f4fbf7` `#fefbf5` `#fef4f4` `#f4f9fe`) |
| chart / accent | `--violet` `--accent-text` `--secondary` `--chart-secondary` | `#7c5cd6` `#5834b4` `#00d3c7` `#596779` | a second series and the "accent" badge; `--secondary` is the second series in a two-series chart |

There is **no dark theme for the app**. `.dark` exists in `src/styles/theme.css` as an unlanded scaffold for the BoardUI
spike; the only dark surface in the product is the waiting-room board (§6).

## 3. Type

- **Body face: Inter Variable** (`--font`, loaded from `@fontsource-variable/inter` in `src/main.jsx`). `--font-display`
  is `var(--font)` in the app.
  **This is decided** (owner's answer to `IMPECCABLE-PLAN.md` Q2, 1.71.0): Inter stays. It is a brand decision about a
  clinic's product, not a lint result, and the detector has never flagged it — so there is nothing to waive and no
  argument to reopen. If a future tool dislikes it, that is a finding to answer with this paragraph and a written
  waiver on the line the detector reads, not a reason to restyle the workspace.
- **Display face: Manrope Variable**, *only* on `.marketing`, `.auth-shell` and `.pub` — the landing page, the sign-in
  shell and the public booking/board surfaces. That override is one line in `src/styles.css` and is deliberate: the app
  is a tool, those three are the front door.
- **Sizes are steps, not literals** (`docs/UI-STANDARDS.md` §2): `--fs-tiny` .75 · `--fs-small` .8125 · `--fs-body`
  .875 · `--fs-card-title` 1 · `--fs-section` 1 · `--fs-page-title` `clamp(1.12rem, 1rem + 0.4vw, 1.36rem)`.
- **Headings** are `var(--font-display)`, weight 600, line-height 1.25, letter-spacing 0 (the marketing and board
  surfaces tighten to `-0.02em`…`-0.04em` because they are large).
- **Numbers that are compared are tabular** (`.money .count .num .metric`, and every token number on the board).
- `…` not `...`, in every user-facing string.

## 4. Space, shape, density

| group | tokens |
|---|---|
| space | `--space-1` 4 · `--space-2` 6 · `--space-3` 8 · `--space-4` 10 · `--space-5` 12 · `--space-6` 16 · `--space-7` 20 · `--space-8` 24 |
| card padding | `--pad-card` 20 · `--pad-card-sm` 12 |
| table cell | `--pad-cell-y` 12 · `--pad-cell-x` 16 |
| control height | `--control-h-sm` 30 · `--control-h` 36 · `--control-h-lg` 44 |
| shape | `--radius-sm` 4 · `--radius` 5 · `--radius-lg` 5 · `--radius-xl` 10 |

Radii are **small on purpose**: 5 px on cards and controls, 10 px only on a modal or a board. A screenshot of this app
should read as software, not as a landing page. Shadows are three steps only (`--shadow-xs` `--shadow-sm` `--shadow`,
`--shadow-lg` for a modal); `--ring` is the focus ring and `:focus-visible` is the only trigger.

## 5. Surfaces and primitives

A card is one of four surfaces (`docs/UI-STANDARDS.md` §3): `.card` (white, elevated) · `.card.subtle` (inside another
card, no shadow) · `.card.tinted` (branded tile: token strip, room) · `.card.feature` (white field, brand hairline: the quick-register and
recalls tiles). **There is no gradient surface**: `feature` used to be a brand-50-to-surface wash, and the wash made the
text on it look printed on a tint rather than written on a card.
Density is `.card.pad` or `.card.pad-sm`; `.btn-block`, never `.btn.block`.

The kit is `src/components/ui.jsx` — `Button` (`primary` `ghost` `subtle` `danger`, sizes `sm`/`lg`, `block`, `loading`,
`icon`), `IconButton` (label required), `Card`/`CardHead`, `Badge` (`neutral` `brand` `success` `warn` `danger` `info`
`accent`), `Field`/`Input`/`Select`/`Textarea` (label and error wired by `useId`), `Segmented`, `Tabs`, `Kpi`,
`EmptyState == title + description + one action`, `Modal` (Escape, focus trap, focus returns to the opener),
`ConfirmDialog`, `ToastProvider`, `Progress`, `SearchInput`, `StatRow`, `Avatar`, `SaveBar`. Screens compose these; they
do not restyle them. **Icons are `lucide-react` and nothing else** (`scripts/check-contributing.mjs` fails on a second
family), sized 14–18 px with `strokeWidth` 2.1–2.2.

Motion: `--ease` `cubic-bezier(0.32, 0.72, 0, 1)`, 0.13 s–0.26 s, and `prefers-reduced-motion: reduce` collapses every
duration to 0.01 ms globally. No `transition: all`, no parallax, no scroll-jacking.

## 6. The waiting-room board is its own surface

`src/components/WaitingBoardView.jsx` + the `.waitboard` block in `src/styles.css`. It is the **only dark, room-sized
surface** in the product, and it is dark for a reason: it is read across a lounge in daylight, on a television or a
reception tablet.

| token | value | why |
|---|---|---|
| `--wb-bg` | `#0b1524` | deep blue-black; white-on-dark holds contrast at distance better than a light card |
| `--wb-card` | `rgba(255,255,255,0.06)` | the column, barely lifted off the field |
| `--wb-line` | `rgba(255,255,255,0.12)` | one hairline per column |
| `--wb-ink` | `#f7fafc` | the token and the clock |
| `--wb-dim` | `#9fb0c6` | everything that is a label rather than a number |
| `--wb-accent` | `var(--brand-400)` | fallback for a doctor who has no colour of their own |

The board's sizes are `clamp()` because its viewport is a room, not a phone: the now-serving token is
`clamp(2.6rem, 7vw, 6rem)`, the clock `clamp(1.6rem, 4vw, 3.4rem)`, the padding `clamp(14px, 2vw, 28px)`. Each doctor's
colour is a **10 px swatch beside their name**, never an accent border around a rounded card (see §8).

Rules that are content, not styling, and outrank any design suggestion:

- no patient name, phone, reference, reason or appointment time — numbers and counts only;
- a token is always under a doctor's name, because two doctors can hand out the same number;
- the footer says *"Please wait in the lounge until staff call you by name. A token number on its own is not a call."*;
- it says how old its numbers are, and says *"This screen has stopped updating"* rather than pretending to be live —
  but only on the board that actually polls. The desk's board is handed the queue the desk is working from, so a
  quiet queue is not a dead screen: it says `Numbers from 4 min ago · follows this desk`
  (`boardAgeNote()` in [`src/lib/waiting-board.mjs`](src/lib/waiting-board.mjs)). Getting this wrong put an alarm
  on the lounge television every ninety seconds in a clinic that was working perfectly.

**The one wash that stays.** Behind the columns the board paints a single `radial-gradient(120% 120% at 15% 0%,
#14243c …, var(--wb-bg) 60%)` (`src/styles.css`). A generic design audit lists a radial wash as slop and asks for it to
go — the unslop pass of 2026-12-14 did exactly that, then kept it. It stays for a reason that is about the room, not
the screen: seen across a lounge, a flat rectangle reads as a switched-off panel, and the wash is the only thing in
this product that imitates light falling on a surface. It is also the board's *only* decoration: no second gradient,
no glow, no image. If a future pass wants it gone, it has to replace it with something that does the same job.

## 7. Print is a second visual language, on purpose

Invoices and prescriptions are documents, not screens: `.invoice-sheet` and the prescription pad have their own type
scale, and the invoice sheet falls back to `Arial` **inside a Firefox print media query** because Firefox's PDF writer
drops glyph maps for some variable-font faces, making printed text unsearchable. That fallback is a correctness
decision and is waived where the detector reads it (§8). Guides: [`docs/DOCUMENT-PRINT-GUIDE.md`](docs/DOCUMENT-PRINT-GUIDE.md),
[`docs/PRINT-LAYOUT-FINDING.md`](docs/PRINT-LAYOUT-FINDING.md), [`docs/PRESCRIPTION-FORMAT.md`](docs/PRESCRIPTION-FORMAT.md).

## 8. Charts are instruments, not posters

Five readings live in `src/components/Charts.jsx` and they share one contract, because a chart in this app is something
a clinic reads a number off, not a thing that decorates a card:

- **No text inside a stretched SVG.** The geometry is drawn in a `preserveAspectRatio="none"` viewBox, and every label,
  value and marker is HTML on top of it. The previous version stretched its own month names and data points — at
  1440 px the labels were wider than at 390 px and the round dots were ellipses. `vectorEffect="non-scaling-stroke"`
  keeps line weights honest.
- **The value is written out.** A trend says its last figure in the meta row, the columns print every count above its
  bar, the bars print the number and its share, the donut prints each slice in the legend. Colour never carries the
  only copy of a number.
- **One accent, one hairline.** `--brand-600` for the primary series, `--chart-secondary` dashed for the second,
  `--border` for gridlines, a 10 % wash under an area. No gradients (the gate would take a waiver), no chart that
  needs a legend of more than two swatches.
- **A track behind a bar.** Columns sit in a `--surface-2` track so the empty part reads as headroom, with the mean as a
  dashed rule and its number in the footer under a hairline. The current month is `--brand-600`, the rest `--brand-500`.
- **A table underneath.** Every chart keeps an `sr-only` table of the same numbers, and its own `aria-label` says what
  it is and that the table follows (`tests/chart-a11y.test.mjs` holds the wording).

## 9. Turning a design tool's finding into a decision

The design detector (impeccable) runs through one command, locally and in CI: **`node scripts/design-check.mjs`**
(`npm run design:check`, and `npm run design:waivers` for the stale-waiver pass). `.github/workflows/design.yml` runs
the same script on every push and pull request and uploads the SARIF log as code scanning alerts under
`category: impeccable`. It is **never a dependency** — its engine ships as a ~28 MB platform binary, which this
project's dependency gate would have to review in full — so the version is pinned in that one script
(`IMPECCABLE_VERSION`), fetched by `npx`, and run with `IMPECCABLE_OFFLINE=1` and `DO_NOT_TRACK=1`. The gate is the
**exit code**: findings fail, a scan that could not run fails, and a waiver that waives nothing fails. The sequence
behind a finding is always the same, and it is a decision, not a reflex:

1. **Look at what fired.** A rule firing on dead code is a deletion; a rule firing on a real surface is a design
   question. At 1.67.1 the `side-tab` finding sat on `.slot.now`, which no screen had rendered since the day board was
   rebuilt — so 33 lines were deleted rather than waived.
2. **Fix it if the fix is genuinely better.** `border-accent-on-rounded` on the board shipped in 1.67.0 was right: the
   accent bar competed with the token. The colour moved into a swatch.
3. **Waive it in the code, on the line the detector reads**, with a reason: a single-line
   `/* impeccable-disable-next-line <rule>: <reason> */` directly above the declaration. A waiver above a *selector*, or
   spread over three lines, looks like a waiver and waives nothing — that failure is silent and happened twice.
   `tests/design-waivers.test.mjs` pins the shape; `detect --report-unused-ignores` names a waiver that has gone stale.
4. **Never** let a finding change what a screen *says*: no patient names on the board, no "book here" affordance on the
   public board, no second font, no second icon family, no gradient behind clinical content.

There are exactly **three** waivers in this repository, all argued in `src/styles.css`: a notice's aside bar,
`Arial` in the Firefox invoice print sheet, and the `overused-font` finding on Inter — which the detector is right
about, and which is nevertheless the product's face: it has been since the 1.44.0 reskin, chosen for its tabular
figures next to the system fallback that carries the Indic scripts, and changing it is a redesign rather than a lint
fix (1.89.1).

**What the arithmetic can settle without a browser, it now does.** `low-contrast` and `tiny-text` are element rules
and still need a rendered page (§7 of [`docs/DESIGN-REVIEW.md`](docs/DESIGN-REVIEW.md) lists exactly what to look at),
but the board's colours and sizes are literals in one block of `src/styles.css`, so
[`tests/board-contrast.test.mjs`](tests/board-contrast.test.mjs) recomputes them: every ratio the board depends on,
no board text under 12.8 px, no `clamp()` whose floor is above its ceiling, a control a thumb can hit, and the
workspace text the booking page leans on clearing 4.5:1. It was written after a measured failure — an idle token at
50% opacity is 2.64:1, under the floor for large text, on the biggest number in the column.

### 8a. A design pass is not a finding, and has its own record

Two have run: [`docs/DESIGN-REVIEW.md`](docs/DESIGN-REVIEW.md) (do these screens do their job) and
[`docs/INTERACTION-AUDIT.md`](docs/INTERACTION-AUDIT.md) (does this behave like software on the device it runs on, and
with the data it will really hold — the phone layer, worst-case data, and the motion).

A detector run answers "is this shape one of the tells". A **pass** — critique, audit, adapt, harden — answers "is
this screen doing its job", and a rule cannot answer that because a rule knows a shape and not a sentence. Passes run
one surface at a time, under the rules in [`docs/DESIGN-REVIEW.md`](docs/DESIGN-REVIEW.md) §1: no `bolder`, no
`overdrive`, no `delight`, no design hook, no live mode near `dist/` or the deployed site's CSP, and never a change to
what a screen *says*. That last one is mechanical: [`tests/queue-room.test.mjs`](tests/queue-room.test.mjs) renders the
waiting-room board and fails on any word it prints that is not in a frozen list, which is why no pass can put a
sentence of its own invention on a wall full of strangers.

## 10. Do not invent

The tells this project rejects, and the mechanism that catches each:

| don't | caught by |
|---|---|
| a second colour family, a purple→blue gradient, a colour not in `:root` | `scripts/qa/ui-consistency.mjs`, review |
| a second icon family | `scripts/check-contributing.mjs` (`icons`) |
| a class name the vendored utility layer owns (`block`, `flex`, `hidden`…) | `scripts/check-contributing.mjs` (`utility-names`) |
| the same class measuring differently on two screens | `scripts/qa/ui-consistency.mjs` (148 signatures, 17 screens) |
| a literal size where the scale has a step | `docs/UI-STANDARDS.md` §2, review |
| an accent border drawn over a rounded card | the detector (`border-accent-on-rounded`) |
| a card inside a card inside a card | `.card.subtle` exists instead |
| Inter set at three different letterspacings "for hierarchy" | one `--font`, one display override (§3) |
