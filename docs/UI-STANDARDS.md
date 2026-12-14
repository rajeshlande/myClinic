# UI standards: the token contract

Status: **applied to classic and pilot alike.** Nothing here is a proposal.

Two published checklists were used to review the app and to decide what to change:
`wshobson/agents` → `tailwind-design-system` (token hierarchy, variants, CSS-first
theming) and `vercel-labs/agent-skills` → `web-design-guidelines` (the Web Interface
Guidelines: accessibility, focus, forms, typography, content handling). Neither was
vendored and no code was copied; the rules were applied to this repository's own CSS and
kit (`src/styles.css`, `src/components/ui.jsx`).

## 1. The one rule this document exists for

**A repeated size is decided once, and named.** A page that needs a different size is
asking for a new step in the scale, not for a literal.

That rule was not being kept. Measured before this pass:

| Symptom | What was there |
| --- | --- |
| `.page-head h2` font size | four declarations: `clamp(…)`, `1.22rem`, `1.2rem`, `1.18rem` |
| `.card.pad` padding | `10px`, `12px`, `13px`, `16px`, `20px` — five values for one class |
| `.card` background | white, `--surface-2`, `--brand-50`, a gradient, and transparent |
| `.btn.block` vs `.block` | the vendored utility won; 19 buttons stopped being `inline-flex` |
| page headings | `fontSize: '1.35rem'` and `'1.05rem'` inline on two screens |
| "show more" row | a wrapper class used on a `<button>` on two screens, on a `<div>` on a third |

## 2. The scale

Declared once in `:root` (`src/styles.css`), used by the components below it.

| Group | Tokens |
| --- | --- |
| Space | `--space-1` 4 · `--space-2` 6 · `--space-3` 8 · `--space-4` 10 · `--space-5` 12 · `--space-6` 16 · `--space-7` 20 · `--space-8` 24 |
| Card padding | `--pad-card` (20) · `--pad-card-sm` (12) |
| Table cell | `--pad-cell-y` (12) · `--pad-cell-x` (16) |
| Type | `--fs-tiny` .75 · `--fs-small` .8125 · `--fs-body` .875 · `--fs-card-title` 1 · `--fs-section` 1 · `--fs-page-title` `clamp(1.12rem, 1rem + 0.4vw, 1.36rem)` |
| Control height | `--control-h-sm` 30 · `--control-h` 36 · `--control-h-lg` 44 |
| Shape | `--radius-sm` 4 · `--radius` 5 · `--radius-lg` 5 · `--radius-xl` 10 |

`--fs-page-title` is clamped, so the narrow breakpoints have nothing left to re-declare —
that is why the three duplicated `.page-head h2` overrides could be deleted rather than
"corrected".

### 2.1 What the gate holds, and what it does not (1.73.0, extended in 1.77.0 and 1.78.0)

The ramp was declared in 1.44.0 and used by **15** declarations while **220** wrote their own number. Both
the number and the habit are now in `tests/type-scale.test.mjs`, which is a ratchet and not a resize:

| rule | what it means |
|---|---|
| no literal twin of a step | a `font-size` equal to `--fs-tiny`/`--fs-small`/`--fs-body`/`--fs-card-title` must be the token, so changing a step moves every size that uses it. **41 declarations were converted** in 1.73.0 — identical computed value, so nothing renders differently |
| the ramp is declared once | each `--fs-*` appears exactly once, in `:root`. A media query that re-declares a step would make the tokens and their twins diverge |
| px sizes are named | nine, each with its reason: the root (14px), the compact density (13px), the iOS zoom floor (16px and `max(16px, …)`), the recharts axis (SVG, where rem does not resolve), the DEMO banner, and **one** `!important` — the phone KPI value, which has to beat `fontSize` set inline on three screens |
| the list under 12px is exact | **14 declarations at 1.78.0**, down from 66 at 1.73.0 and 40 at 1.77.0. They are frozen by selector and value, and the list is checked **in both directions**: adding a size fails, and so does leaving a line behind for a size that no longer exists — until 1.77.0 the test took a ceiling, so a retired entry could linger and waive nothing |
| nothing on screen is under the floor | the 14 that remain are all the document family — a printed footer, stamp, salt line, table header, or the on-screen preview of a sheet whose real size is in points. The test asserts that: every entry is either a `.doc-`/`.rx-`/`.page-foot`/`.invoice-sheet` selector or inside `@media print`, and every reason has to be about the sheet. That rule could not be written at 1.73.0, when 66 sizes were under it and most were screen labels |
| every font size is a shape the ramp knows | a token, a rem, a px, a pt, a `max()` or a `clamp()`, optionally `!important`. Written after a scripted edit turned 24 declarations into `var(--fs-tiny)m` and the suite stayed green, because the sub-12px scan only looked for rem literals — a browser drops a declaration it cannot parse, so those rules would have rendered at their inherited size with nothing to say so |
| everything within a pixel of the floor is on it | the 26 declarations at `0.72rem` (11.52px) and `0.74rem` (11.84px) are `var(--fs-tiny)` (12px) since 1.77.0: a 0.16–0.48px change, the same kind of move as 1.73.0's 41 conversions. What remains is 11.2px and below, which is a different question — each sits in a box (a seven-column header, a printed table) whose fit is a rendered judgement; the 15px badge was measured in 1.79.0 and became an 18px pill holding 12px type |
| sizes written in JSX are on record too | 31 `fontSize` props, each with a sentence in `tests/type-scale-jsx.test.mjs` saying what it is for; two that were exactly `--fs-tiny` written as `12` are the token, and 1.79.0 converted the last two that were under 12px outright (the donut centre label and the tab-bar badge — the second by making the pill 18px, which is what its own waiver said to do). An inline size equal to a step fails, a size under 12px has to name the measurement that forces it, and the count may only shrink (31). Until 1.77.0 the contract read `src/styles.css` and nothing else — which is why the app's only `!important` font-size exists |
| no clamp floor under 12px | there was exactly one — the mobile tab bar at `clamp(0.56rem, 2.7vw, 0.66rem)`, which is 8.96px at its floor. It is `var(--fs-tiny)` now, and the test computes the label widths: five tabs at 320px are 63px each and `Patients` is 52px at 12px |

**1rem is 16px.** `html` declares no `font-size`, so the browser default holds and the ramp's `0.75rem` is
12px exactly; `body` is 14px, which is why the compact density (13px) moves inherited text and leaves the
tokens alone. Every px figure in this section is that arithmetic, and the test's floor is `0.75rem`.

What the gate does **not** hold: the 14 paper sizes, and whether 12px fits where it now applies. Raising them
blind is how a dashboard stops fitting its own cards, which is why 1.78.0 raised the screen labels last and left
every sheet alone: the document family is the one place where type belongs to the paper. They are frozen and named
so the rendered pass
(`DESIGN-REVIEW.md` §7) can retire them one at a time, with a screenshot before and after each.

## 3. Card surfaces, and nothing else

A card is one of four surfaces. A page does not write its own background.

| Class | Use |
| --- | --- |
| `.card` | the default white surface with elevation |
| `.card.subtle` | inside another card, or behind a form — `--surface-2`, no shadow |
| `.card.tinted` | the branded tile: token strip, queue room |
| `.card.feature` | white field with a brand hairline — dashboard quick register, recalls, landing. No gradient surface exists |

Density is `.card.pad` (20px) or `.card.pad-sm` (12px). `.btn-block`, never `.btn.block`.

## 4. What is enforced, not just written

| Check | Catches | Where |
| --- | --- | --- |
| `utility-names` | an app `className` that reuses a name the vendored utility layer owns (`block`, `flex`, `hidden`, …) | `scripts/check-contributing.mjs` (31 checks) |
| `ui-consistency.mjs` | the same class measuring differently on two screens; a primitive wearing a class nothing styles | `scripts/qa/ui-consistency.mjs` |
| `icons` | a second icon family in app code | `scripts/check-contributing.mjs` |
| `language-boundary` | `.ts`/`.tsx` outside the vendored boundary | `scripts/check-contributing.mjs` |
| `ui-pilot-parity.mjs` | pilot-vs-classic regression: crash, axe, clipping, disabled and focusable counts, RTL overflow, console | `scripts/qa/ui-pilot-parity.mjs` |

```bash
MYCLINIC_PLAYWRIGHT=./shim.mjs MYCLINIC_QA_URL=http://localhost:5199 \
  node scripts/qa/ui-consistency.mjs              # classic
MYCLINIC_UI=boardui … node scripts/qa/ui-consistency.mjs   # pilot
```

The consistency probe measures 148 class signatures across 17 screens — height, padding,
font size and weight, radius, background, colour, shadow, gap — and fails if one of them
takes two values. It found 28 at the start of this pass and 0 now, in both modes.

`page.accessibility.snapshot()` does not exist in current Playwright; the accessibility
comparison (`ui-pilot-ax.mjs`) goes through CDP instead.

The print path was re-run after these changes, because card padding and heading sizes are
shared with documents: 9 PDFs, page counts 1/1/1/3/2/3/2/1/3 — unchanged.

## 5. Web Interface Guidelines: what was applied, and what was not

| Rule | Status |
| --- | --- |
| Icon-only buttons need `aria-label` | already true — `IconButton` requires `label` |
| Form controls need a label | already true; axe `wcag2aa` clean on 17 routes |
| Visible focus, `:focus-visible` over `:focus` | **changed**: `.input/.select/.textarea` ring now on `:focus-visible`; a global 2px ring already existed |
| No `outline: none` without replacement | the two occurrences both have a ring replacement (`.input`, recharts wrapper is decorative) |
| `transition: all` | none in the app |
| `prefers-reduced-motion` | honoured as a **dial**: colour and opacity fades survive, movement snaps, nothing loops (1.71.0 — it used to be a `*` hammer that killed the fades too) |
| Ungated `:hover` | **all 36** rules gated behind `@media (hover: hover) and (pointer: fine)` (1.70.0) |
| `touch-action: manipulation` | **added** to buttons, inputs, labels, links, tabs |
| `scroll-margin-top` on anchors | **added**, keyed to `--header` |
| Tabular numerals for compared numbers | **added** `.money/.count/.num/.metric`; `.data td.num` already had it |
| `…` not `...` in UI copy | already true in every user-facing string |
| `Intl.*` for dates and money | app-level formatters already wrap `Intl` in `src/lib` |
| Numbers in copy, Title Case, active voice | not audited — this pass was structural |
| Virtualise lists over 50 rows | not done: lists are paged (`Show N more`) rather than virtualised; Billing renders 283 focusables by design |
| `<img>` width/height | 7 images, none dimensional. The clinic logo and branding previews have unknown aspect ratios — wrong fixed dimensions would distort a real clinic's logo, so the containment is CSS. Recorded, not silently "fixed" |
| `name` on every input | not added wholesale: this app submits through handlers, not form posts, and the auth screens already carry correct `autoComplete` (`email`, `current-password`, `new-password`, `name`, `organization`) |

### 5.1 The phone layer, as contract (1.70.0, held at 1.79.0)

The app is installed on a reception tablet and its front door — `/book/<clinic>`, `/board/<clinic>` — is opened on a
patient's phone. These are not suggestions; each is enforced by `tests/phone-layer.test.mjs`, and the audit that found
them is [`INTERACTION-AUDIT.md`](INTERACTION-AUDIT.md).

| rule | the value here | why |
|---|---|---|
| Fields on a touch screen | `font-size: max(16px, var(--fs-body))` under `(pointer: coarse)` | iOS zooms the page on focus below 16px and never zooms back. The fix is the size, **never** `maximum-scale` |
| Hover | every `:hover` inside `(hover: hover) and (pointer: fine)` | touch fakes hover and leaves it on after the tap |
| Tap highlight | `-webkit-tap-highlight-color: transparent` on `html`, once | the grey flash fights the app's own `:active` state |
| Press feedback | `:active`, every control | release feedback is what reads as lag, even at 0ms |
| Height | `dvh`, never `vh` | `100vh` is the viewport with the URL bar hidden — it overflows on load |
| Safe areas | `env(safe-area-inset-*, 0px)` in every `calc()` | a bare `env()` zeroes the whole expression on a device without insets |
| Scroll | `overscroll-behavior: none` on `html`, `contain` on inner scrollers | pull-to-refresh drags the shell out from under the tab bar |
| Selection | `user-select: none` on controls only, never on `body` | people copy numbers and addresses out of this app |
| Targets | 40px minimum; 44px for menu rows under `(pointer: coarse)` — **measured, not assumed, since 1.79.0** | thumbs, gloves, a queue at 9 a.m. |
| `theme-color` | `--surface`, per scheme — **not** the brand colour. Since 1.79.0 both `<meta>`s are painted with the surface the app is actually showing, because the theme is the user's choice and not the phone's | it paints the status bar above the topbar, and a mismatched bar is the loudest web-app tell |
| Status-bar/keyboard | `viewport-fit=cover`, `interactive-widget=resizes-content` | paint under the notch, and let the keyboard move the layout instead of covering it |
| Reduced motion | as above: dial, not hammer | the setting means less movement, not less feedback |

#### 5.1b The floor was stated, not kept (1.79.0)

The two rows above were written in 1.70.0 and tested by reading files. The first *rendered* pass — a real layout in
Chromium at 390 × 844, every control measured — found **125 controls under the 40px floor** on the phone, and the
status bar painted brand teal in the light scheme. Neither could have come from a broken rule: every one was an
exception someone wrote while looking at a wider screen.

| what the pass found | why it survived the tests | what it is now |
|---|---|---|
| `.btn.sm` 38px (58 controls), `.icon-btn.sm` 36×36 (30), `.recent-chips > .btn` 36 — all inside the block whose own comment says "nothing interactive smaller than a thumb" | the compact sizes were deliberate and each was declared in the phone layer, so a file-level check had nothing to object to | 40px each |
| `.segmented button` 30px (17 controls) | the base rule is the mouse size; the phone layer never restated it | 40px |
| `.settings-rail-item` 36.2px (10 pill tabs) | the pill padding was written for a mouse-width screen | 44px — a menu row, so the higher floor |
| `.mk-menu-btn` 38, `.mk-nav .btn` 38, `.mk-nav .brand` 36, `.skip-link` 39.5 | the public screens were never in the phone layer's scope | 40px each |
| the brand-colour swatch (26×26) and the day-off chips (52×34) | both are **inline styles in JSX**, where no stylesheet check can see them | a 40px button around a 26px swatch; chips 52×40 |

The guard is now behavioural where it can be: `tests/touch-targets.test.mjs` reads every rule inside a phone or touch
block whose selector is a known target and fails on any `min-height`/`min-width`/`height`/`width` under 40, requires a
declaration at the floor for the ten controls named above, and reads the two JSX sizes out of the source. The rendered
pass is still the proof — it is what found this — but it is no longer the only thing that could.

The status bar is the same story with a sharper edge: `index.html` and the manifest had said `--surface` since 1.71.0,
and `applyTheme` overwrote the meta with `accent.light[500]` on every boot. `tests/phone-layer.test.mjs` read those
files as text and stayed green while every phone showed the teal. `applyTheme` is now executed under a stubbed
`document` in `tests/theme.test.mjs`, which is the only kind of test that could have caught it.

**What a rendered pass still cannot do** — and why this section was written from one: it is Chromium, not Chrome, not
Safari on a reception iPad; `env(safe-area-inset-*)` is zero in an emulator, a keyboard does not resize the layout, and
no screen reader is attached. The harness is `audit/rendered-audit.js`; press **Ctrl/Cmd + Shift + A** on any screen.

### 5.2 What the words say about themselves (1.74.0)

Two attributes, no copy changed. Both are enforced by tests, and both were missing in a way nobody could see on a
screen — which is exactly why they lasted this long.

| rule | what it is here | pinned by |
|---|---|---|
| The tab names the screen | `document.title` is set from one map that the topbar also reads: `Patients · Sunrise OPD`, `Book an appointment · Sunrise OPD`. Before 1.74.0 every route was called *"myClinic — OPD Clinic Management Software"*; a desk with six tabs open had six identical labels, and a screen reader announced that same sentence on every navigation | `tests/page-title.test.mjs` — the map is frozen word for word, every route the router can reach must be nameable, exactly one assignment to `document.title`, and it only writes when the value changed |
| The document says what language it is in | `.doc-page` carries `lang={documentLang(lang)}` — one of `en · hi · mr · gu · bn · ta · te · kn · ml · pa` — and the English words that legitimately live inside a translated prescription (medicine names, `Medicine`/`Qty`/`#` headings, the English copy printed under a translated direction) carry `lang="en"` where they occur. Without it a Tamil directions column was announced with English phonetics and shaped as Latin | `tests/rx-document-lang.test.mjs` — every code is its own tag, anything unrecognised prints as `en`, and each marked cell is marked for the reason it is marked |

The document's root language is the reason the language chips above it already carried `lang={l.code}`: that part was
done in the first pass, and the printed sheet was the part that was missed.

### 5.3 Getting there without a mouse (1.75.0)

The public booking page has moved focus to its new heading since 1.69.0. The workspace — the part of the product
staff live in — had none of this, and the gaps were invisible on any screenshot.

| what | here | why it matters | pinned by |
|---|---|---|---|
| A skip link | `<a class="skip-link" href="#main">Skip to content</a>`, the first thing in the shell, off the top of the screen until focused, `z-index: 120` (above the topbar's 30) | twelve sidebar links, a branch switcher and three header controls sit in front of the page: without it a keyboard user pressed Tab about twenty times to reach the first row of the queue, on every page, all day | `tests/keyboard-shell.test.mjs` |
| A `main` landmark | `<main id="main" class="app-main" tabIndex={-1}>` around the routed page — the `tabIndex` is `-1`, never `0`, so Tab lands on the page's first control and not on the wrapper | the workspace had **no** `main` at all; a screen reader's landmark list showed one region, the phone tab bar | same |
| Focus carried to the new page | on a change of `location.pathname` — not on first render, and with `preventScroll` because `ScrollToTop` owns scrolling | pressing "Patients" left focus on that sidebar link, so the next Tab walked through the sidebar again and a screen reader had no signal that the page had changed | same |
| Two named navigation landmarks | the sidebar is `<nav aria-label="Sections">`; the phone tab bar keeps `aria-label="Primary"` | the sidebar was a `div` of links, so the only navigation landmark on a desktop screen was the one at the bottom of a phone layout | same |

`.app-main` mirrors `.main`'s `display: flex; flex-direction: column; min-width: 0` so that wrapping the routed page in a
landmark changes nothing about the layout. Nothing in the stylesheet keys off `.main >`, and no page changed height —
but that last sentence is arithmetic, not a screenshot: **the rendered pass should confirm it**, because a wrapper is
exactly the kind of change that only a browser settles.

## 6. Open, and honestly open

- A screen-reader reading-order pass by a person (see `BOARDUI-EVALUATION-AND-PLAN.md` §15).
- The marketing page (`Landing.jsx`) keeps its own two heading clamps: it is a different
  surface with a different rhythm, and folding it into `--fs-page-title` would shrink a
  hero. If it grows more one-offs, it gets its own scale.
- `--fs-*` tokens exist and are now the only way to write a step (see §2.1); 40 sub-12px sizes are
  frozen rather than fixed, and 33 inline sizes in JSX are recorded with their reasons. The gate catches
  *measurement* drift, not every literal in the stylesheet.
