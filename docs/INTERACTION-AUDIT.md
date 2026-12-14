# Interaction audit — the phone layer, the worst case, and the motion

Run at 1.70.0 against three of [Emil Kowalski's design-engineering skills](https://github.com/emilkowalski/skills)
(MIT): **`mobile-native`**, **`break-ui`**, **`review-animations`**. It is the second design pass on this product, after
[`docs/DESIGN-REVIEW.md`](DESIGN-REVIEW.md) — that one asked *is this screen doing its job*; this one asks *does it
behave like software on the device it runs on, with the data it will really hold*.

**What was actually run, before anything below:** the skills were read from source, not installed — no plugin, no
hook, no `npx skills add`. Each skill's own file is the checklist, and every finding here names the rule it came from.
The same limit as the first pass applies and is repeated in §5: **this workspace has no browser and no phone.** Where a
finding could be settled from the code or from arithmetic, it was; where it needs hardware, it says so.

The app is the reason this matters: it is installed as a home-screen app on a reception tablet, and its front door —
the booking page and the token board — is opened on a patient's phone, on mobile data, often by somebody who has never
seen the product before.

---

## 1. `mobile-native` — the platform layer

Twelve tells separate "a website in a browser" from something installed. Nine were present.

### What was wrong

| # | Severity | Rule (from the skill) | What the code did | Fix |
|---|---|---|---|---|
| 1 | **Broken** | *Hover state stuck after tap* — gate every `:hover` behind `@media (hover: hover) and (pointer: fine)` | **36 `:hover` rules, 0 gated.** Touch fakes hover on the first tap and leaves it on until the next tap elsewhere: a tapped row stayed highlighted, a tapped card stayed pressed, and `.accent-swatch` / `.lang-chip` stayed nudged up 1px forever | all 36 wrapped in the capability query, inline where each rule lives, so the cascade order did not move |
| 2 | **Broken** | *Page zooms into the input* — 16px minimum on any field | `--fs-body: 0.875rem` (14px, and **13px** in compact density) is the `font-size` of `.input`, `.select`, `.textarea`. iOS zooms the page on focus and never zooms back: the receptionist is left on a cropped layout with the keyboard over it | `@media (pointer: coarse)` sets `font-size: max(16px, var(--fs-body))`; desktop keeps 14px |
| 3 | **Ugly** | *Gray/blue flash on tap* — kill `-webkit-tap-highlight-color` once, globally | set on exactly one selector (`.tab`), so every button, chip, row and link flashed grey over its own `:active` state | one declaration on `html` — safe only because every control has real press feedback |
| 4 | **Ugly** | *Long-press selects button text* | no `user-select` on controls: holding a finger on a button selected its label and popped the copy callout | `user-select: none` on `button`, `[role='button']`, `[role='tab']`, `summary`, `.tab`, `.chip` — and deliberately **not** on `body`, because people copy numbers out of this app |
| 5 | **Ugly** | *Layout has the wrong height* — `100dvh` for an app shell | `.waitboard:fullscreen { min-height: 100vh }` was the only `vh` left in the stylesheet, on the one surface meant to fill a television | `100dvh` |
| 6 | **Fragile** | *Content stops at the notch* — `env()` needs a fallback inside `calc()` | 13 `env(safe-area-inset-*)` uses, all bare. Without the fallback, a missing inset turns the whole `calc()` to `0px` rather than adding nothing | all 13 given `, 0px` |
| 7 | **Fragile** | *Pull-to-refresh hijacks scroll* — `overscroll-behavior: none` on `html, body` | only `overscroll-behavior-y: none` on `body` | `overscroll-behavior: none` on `html`; the inner scrollers keep `contain` |
| 8 | **Fragile** | The keyboard should resize, not cover | viewport meta had no `interactive-widget=resizes-content`, so on Android the keyboard slid over a bottom-pinned field instead of moving it | added to the meta |
| 9 | **Fragile** | *Right in Chrome, wrong on phone* — text inflates in landscape | no `-webkit-text-size-adjust`, so iOS inflated body text when the tablet was turned | `100%` on `html` |

### What held up

Worth recording, because it is most of the layer: `touch-action: manipulation` was already on buttons, inputs, labels,
links and tabs; every inner scroller already used `overscroll-behavior: contain`; **13** safe-area inset uses meant the
tab bar, modals, toasts, the sync pill and the page padding already avoided the notch; `viewport-fit=cover` was in the
meta; `theme-color` already had a light and a dark value; `100dvh` was already used in the shell, the boot screen and
the mobile modal; and the record menu already had 44px targets under `(pointer: coarse)`.

### Decisions for you, not for me

- ~~**The status bar does not match the top of the page.**~~ **Fixed in 1.71.0, on your instruction.** `mobile-native`
  §10: match `theme-color` to the colour at the very top of the page, not the brand colour. It was `#0f766e` (brand
  teal) against a white `.topbar`. It is now `--surface` per scheme — `#ffffff` light, `#171d20` dark — in `index.html`
  and in `manifest.webmanifest`, whose `background_color` stays `--bg` because that one paints the splash screen.
  Pinned by `tests/phone-layer.test.mjs`. The brand colour has not moved anywhere else; this was only ever about the
  twelve pixels above the header.
- ~~**Reduced motion is a hammer, not a dial.**~~ **Fixed in 1.71.0, on your instruction.** The rule was
  `* { animation-duration: 0.01ms; transition-duration: 0.01ms }`. It is now three declarations: keep the colour and
  opacity transitions (they are how a control says it heard the press), snap everything that moves to its end state,
  and stop any animation after one frame. The earlier refusal argued eleven per-rule exceptions would be more code than
  the thing it protects — it was right about that and wrong about this: three declarations do it without the
  exceptions. Pinned by `tests/phone-layer.test.mjs`.

---

## 2. `break-ui` — the worst case

The method is the skill's: change the **data**, never the markup, and pin what broke. Every value below is something a
clinic in this country really produces — not `aaaaaaa` and not a 5,000-character name.

Worst-case fixture, mixed across rows the way real data is: `Dr. Ann Mary Montgomery III` (honorific, middle name,
suffix) · `Dr` (a record with the title and nothing else) · `डॉ. रमेश पाटील` (Devanagari) · `Dr. 👩‍⚕️ Sharma` (an emoji
where a first name goes) · `Aleksandra Wiśniewska-Kowalczyk` (30 characters, hyphenated) · tokens `1, 9, 10, 99, 100,
1000` · patients `Jo`, `Aarav Sharma`, `Lakshmi Venkataraman Subramaniam Iyer`.

### What broke

| # | Severity | Field | Worst-case value | What happened | Fix |
|---|---|---|---|---|---|
| 1 | **Broken** | avatar initials | `Dr. 👩‍⚕️ Sharma` | `name.split(' ').map((p) => p[0])` takes **one UTF-16 unit**, so the result was half of an emoji — a replacement glyph in every avatar in the app. `डॉ. रमेश पाटील` split a vowel sign off its consonant the same way | `initials()` in `src/lib/text.mjs` now segments by **grapheme cluster** (`Intl.Segmenter`, code points as the fallback) |
| 2 | **Ugly** | avatar initials | `Dr. Anita Rao` | `"DA"` — the honorific was treated as her first name. Every doctor in the product has one | titles and generational suffixes dropped before choosing first + last (`AR`, `AM` for `… Montgomery III`, `VK` for `V Kowalski`) |
| 3 | **Ugly** | avatar initials | `Dr` | a bare `'?'` was right, but a **fourth** implementation existed on the public booking page (with its own "Dr" stripping, its own UTF-16 bug, and no `aria-hidden`), so the same person could be initialled differently on two screens | the booking page imports the library function and marks the avatar `aria-hidden`, since the name is the line under it |
| 4 | **Ugly** | board doctor name | `Aleksandra Wiśniewska-Kowalczyk` | `text-overflow: ellipsis` with nothing behind it: at four metres a cut-off name is a name nobody can recover, and the board is the surface where a name is how you recognise your token | wraps to **two lines** with `-webkit-line-clamp: 2` and `overflow-wrap: anywhere`; the specialty under it wraps too |
| 5 | **Ugly** | board idle token | — | an empty room rendered **`T-—`**: a token prefix promising a number that is not there, on the largest text in the column | a bare `—`; the library keeps its `T-nn` shape for rows, where the prefix is the point |

### What held up

Money is integer paise and formatted through `Intl` with Indian grouping (`₹1,234.50`, `₹10,00,000`, and
`formatMoney(null)` is `₹0`, not `NaN`). Tokens keep one shape at four digits (`T-01` … `T-1000`). Figures a reader
compares down a column already carry `font-variant-numeric: tabular-nums`. Pluralisation on the public page is already
`doctor{doctors.length === 1 ? '' : 's'}`. Nothing in the product uses `dangerouslySetInnerHTML`. No `line-height` so
tight that a Devanagari vowel sign clips.

### Decided, not changed

- ~~**`.record-menu-hint` is 11px.**~~ **Fixed in 1.71.0.** It is `var(--fs-tiny)` — 12px — now, with the sidebar's
  `.brand-sub`, which used the same off-scale 0.6875rem. Pinned by `tests/break-ui.test.mjs`.
- **The rest of the workspace's micro-type is measured, frozen, and deliberately not swept.** Recounted exactly in
  1.73.0 by walking the stylesheet rule by rule (the first count was a grep and over-counted): **66 plain `rem`
  declarations below 12px, across 60 rules** — `.doc-eyebrow`, `.kpi-meta`, `.page-cont`, table headers, badges,
  `.pick-note` — smallest **9.28px**. There was also exactly **one `clamp()` floor under 12px**, and it was the worst
  of them: the mobile tab bar at `clamp(0.56rem, 2.7vw, 0.66rem)`, i.e. 8.96px at its floor and 10.5px on the phone
  most people hold — the row of words a receptionist taps all day. That one is fixed: it is `var(--fs-tiny)` (12px),
  and `tests/type-scale.test.mjs` checks the arithmetic that made the old size pointless (five tabs at 320px are 63px
  each; `Patients` is 52px at 12px). The remaining 66 are frozen by selector and value so the rendered pass (§5) can
  retire them one at a time — raising them blind is how a dashboard stops fitting its own cards.

---

## 3. `review-animations` — the verdict is **approve**

The skill defaults to flagging; approval is earned. It was earned here, which is worth saying plainly: this codebase
has **no `transition: all`**, **no `ease-in`** (the built-in curve that delays the frames people actually watch),
**no `scale(0)`**, and **no animation of `width`/`height`/`margin`/`padding`/`top`/`left`**. The entrance keyframe
every modal and toast uses is `opacity: 0 → 1` with `translateY(10px) scale(0.985)` — the shape the skill asks for,
not "from nothing".

| Before | After | Why |
|---|---|---|
| `.topbar { animation: topbarIn 0.34s }` | `0.26s` | the only animation over the 300ms UI budget, on chrome the app draws on every open. Kept — the shell appearing from above is what stops the first paint flashing — and brought inside the budget |

**Checked and cleared, with the reasoning rather than a tick:**

- **`pop` on toasts and modals** — modals are the documented exemption from the scale-from-trigger rule, and each toast
  is a *new element*, so nothing retargets mid-flight; exits unmount instantly, which is the fast-exit side of the
  asymmetric rule done right.
- **Keyframes rather than transitions** — allowed here for the same reason: each usage is an element's single entrance,
  not a state a user can reverse mid-flight. No toggle, no drawer, nothing gesture-driven.
- **`spin` (900ms) and the skeleton sheen (1.4s)** — both loop `infinite` for as long as a wait lasts. Indicators, not
  UI transitions; the budget does not apply.
- **`prefers-reduced-motion`** — honoured as a dial since 1.71.0: fades survive, movement does not, nothing loops
  (`@media (prefers-reduced-motion: reduce)`, three declarations). See §1.
- **Frequency** — the highest-frequency surfaces (the queue rows, the token table, the board) have no motion at all
  beyond `:hover`/`:active`, which is the correct answer for a screen looked at a hundred times a day.

---

## 4. What this audit now holds

| test | what it stops |
|---|---|
| `tests/phone-layer.test.mjs` — *every hover state is gated* | walks the stylesheet and fails on a `:hover` outside `(hover: hover) and (pointer: fine)` |
| `tests/phone-layer.test.mjs` — *a field is 16px on a touch screen* | the zoom trap, and any attempt to fix it with `maximum-scale` |
| `tests/phone-layer.test.mjs` | the tap flash, landscape inflation, `100vh`, an `env()` without a fallback, `user-select` on `body`, a UI animation over 300ms, `ease-in`, `transition: all` |
| `tests/break-ui.test.mjs` | the initials table (13 worst cases), token shape at four digits, money grouping, the board name clamp, the bare idle dash, raw markup in data |

Each one was checked the way the first pass's vetoes were: reintroduce the defect, watch the test fail, put it back.

## 5. Owed to hardware, still

1. **A real phone.** Nothing in §1 reproduces in device emulation — that is the skill's first hard rule and it is true
   here. On an iPhone: focus a field on the booking page and confirm the page does **not** zoom; tap a queue row and
   confirm the highlight does not stay; turn to landscape and confirm the text does not inflate. On an Android tablet:
   focus the last field on a form and confirm the tab bar moves up instead of being covered.
2. **An installed PWA on the reception tablet** — standalone mode changes the viewport, the safe areas and the status
   bar. That is where the `theme-color` decision in §1 becomes visible.
3. **The rendered detector pass** (owed since 1.67.1, listed in `DESIGN-REVIEW.md` §7): `tiny-text` and `low-contrast`
   on a rendered DOM. §3 of this audit is a code review of the motion, not a frame-by-frame look at it.

## 6. Running another audit like this

Read the skill, not a summary of it — three of the nine fixes above came from a paragraph in the middle of a file, and
two of them (`env()` fallbacks, `interactive-widget`) are invisible until a device is in someone's hand. Then: measure,
fix, pin with a test that fails without the fix, and record what you refused. The refusals are the part that stops the
next pass from re-arguing them.
