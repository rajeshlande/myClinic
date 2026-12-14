# Design passes — what a review may change, and what it may not

Stage D of [`IMPECCABLE-PLAN.md`](../IMPECCABLE-PLAN.md) (outside this repo, in the owner's workspace). Stages A–C
made the design detector a gate; this is the part a gate cannot do, because a rule knows a shape and not a sentence.

**The record below is one pass, done at 1.69.0**: `critique` on the waiting-room board, `audit` then `adapt` on the
public booking page, `harden` on the queue's states. Every finding is either **fixed** (with the test that keeps it
fixed), **refused** (with the reason, so it does not come back next release), or **owed to a browser** (listed in §7
rather than implied away).

One honest limitation, first, because everything else depends on it: **this pass read the code and computed the
colours. It did not look at a rendered page.** The workspace it was written in has no browser, so contrast and type
sizes were measured from the literals in `src/styles.css` — which is exact for flat colours and useless for anything
that only exists once a page is laid out. §7 is the list of what still needs your Chrome.

---

## 1. The rules a pass runs under

These are the plan's, restated here because this is the document a pass is judged against:

- **No `bolder`, no `overdrive`, no `delight`.** A clinic waiting room is not a portfolio piece. The commands that
  make a surface louder are not available to this product, and no finding may be answered with more decoration.
- **No design hook, and no live mode near the deployed site or its CSP.** The detector runs as a command
  (`node scripts/design-check.mjs`) or in CI. `dist/`, `index.html`'s CSP and the Pages site are never a live-mode
  target.
- **One surface at a time**, in the order the plan set: the board, then the booking page, then the queue's states.
  A pass that touches three screens produces a diff nobody can review.
- **The numbers-only veto.** A design pass may not change what a screen *says*. On the waiting-room board that is
  literal: token numbers, doctor names, counts, and the sentences this repository already owned. It is pinned in
  two places now — `tests/queue-room.test.mjs` renders the board and fails on any word that is not in the list, and
  it renders it with a payload carrying a name, a phone, a reference and a reason and fails if any of them appear.
- **Every claim comes from the code.** The board's copy is quoted, the contrast ratios are computed from the tokens,
  and the file names are the ones that exist. A review that invents a screen is a review of a different product.

## 2. `critique` — the waiting-room board

The board is the product's most exposed surface: a television in a lounge, read from four metres by people who did
not install anything, plus a link (`/board/<slug>`) a clinic sends on WhatsApp once the board exists. It holds up
well — the token is the largest thing on it, the clock is next, the numbers are under a doctor's name because the
same token can belong to two doctors, and the footer tells a patient to wait for a name instead of treating a
number as a call. Four things were wrong.

| # | finding | disposition | why |
|---|---|---|---|
| 1 | **The board accused a quiet queue of being broken.** The desk's board (the lounge television, opened with `Display`) reset its age on every change and, after `BOARD_STALE_MS` = 90 s with no change, printed in amber: *"This screen has stopped updating — ask at the desk."* A clinic with nothing new to say for two minutes is a clinic working normally. | **fixed** | The public board polls every 15 s, so silence past the threshold really is a fault there. The desk's board does not poll — it is handed the queue the desk is working from — so it now says `Numbers from 4 min ago · follows this desk` and never raises the alarm. The sentence moved out of the component into `boardAgeNote()` in `src/lib/waiting-board.mjs`, so it is data and can be tested: six hours of an unchanged queue must never produce the alarm. → `tests/queue-room.test.mjs` |
| 2 | **The idle token was under the contrast floor.** A doctor with nobody in the room showed `—` in `--wb-dim` at `opacity: 0.5`. Measured against the card it sits on, that is **2.64:1** (light end of the gradient) to 2.87:1 (dark end) — under the 3:1 floor for large text, on the biggest element in the column. | **fixed** | The opacity is gone; `--wb-dim` at full strength is **5.93:1** and still reads as "nothing here" beside the white token on a working column. → `tests/board-contrast.test.mjs`, which recomputes both numbers from the stylesheet literals |
| 3 | **Every label on the board was sized for 1920px.** The floors of the `clamp()`s were 0.6rem (9.6px, "Now serving"), 0.68rem (10.9px, the counts), 0.7rem (11.2px, the footer). At 390px the floor is what wins, so those *were* the sizes a phone got — on a page a clinic sends as a link. | **fixed** | Every floor on the board is 12.8px (`0.8rem`) and the `vw` term still carries each one up on a television. The detector's `tiny-text` rule cannot see this without a browser; the test loops the block and fails on any board size under the floor, and on a `clamp()` whose floor is above its ceiling (a real way to write one that always renders the floor). → `tests/board-contrast.test.mjs` |
| 4 | **The only control was a mouse target.** The full-screen button — the one thing a thumb presses on a phone, where full screen is what makes the board usable at all — was 34×34px. | **fixed** | 40×40px, above the workspace's own `--control-h-lg`. → `tests/board-contrast.test.mjs` |

And one improvement rather than a defect: the `Now serving` number is now `aria-live="polite"`, so a patient using a
screen reader on the public link hears `T-12` once when it becomes true. It is on the token and not on the card
because React rewrites that text node only when the number changes — the card, the clock and the poll would all
announce every 15 seconds otherwise.

## 3. `audit` and `adapt` — the public booking page

`adapt` is the mobile-first pass: in a clinic queue the booking page is opened on a phone, on mobile data, by
somebody who has never seen this product. The page already does the hard things — three numbered steps, the horizon
computed from the clinic's own setting, a demo-mode fallback that does not impersonate a real clinic, a hand-off to
`/booking/<ref>` that needs the last four digits of the phone. Four things needed answering.

| # | finding | disposition | why |
|---|---|---|---|
| 1 | **The step heading lied about the horizon.** `sub="Next 14 days"` was hardcoded; the page shows `booking_horizon_days`, which a clinic can set. A clinic on a 7-day horizon told patients 14. | **fixed** | `` sub={`Next ${horizon} days`} ``, matching the empty state, which already said *"No free slots in the next {horizon} days"*. → `tests/public-booking.test.mjs` |
| 2 | **Focus was left on a button that no longer existed.** Confirming replaces the form with the confirmation view. A keyboard or screen-reader visitor's focus stayed on the removed *Confirm appointment*, so the next Tab started from the top of the document and the new screen was never announced. | **fixed** | Each of the four views the page can swap to has an `<h1 tabIndex={-1} ref={headingRef}>`, and one effect moves focus when the view *changes* — not on first paint, because arriving is not a transition. → `tests/public-booking.test.mjs` |
| 3 | **The day strip announced itself as a tablist.** `role="tablist"` with `role="tab"` children and no `tabpanel` anywhere: a screen reader said "tab, 1 of 14" and pointed at arrow keys that do nothing, because choosing a date discloses no panel — the slot list under it is the same list for every date. | **fixed** | `role="group"` with `aria-pressed` on each day, the same toggle pattern as the doctor cards above it. → `tests/public-booking.test.mjs` |
| 4 | **The chosen slot changed silently.** Picking a time rewrites the summary line under the form (*"Mon 14 Dec at 10:15 · Dr One"*) without the visitor moving anything. | **fixed** | `aria-live="polite"` on that line. → `tests/public-booking.test.mjs` |

## 4. `harden` — the queue's states

The states that matter at 9 a.m. were checked one by one, and most of them were already right: "Queue is empty —
issue a token when a patient arrives", "No tokens for this doctor yet", a room-full sentence that names the two
tokens in the room (*"Room is full — T-04 and T-05 are already in the room. Mark one as seen before calling
another."*), a refresh control rather than a warning strip, and a `Display` board that says which link to put on the
wall.

| # | finding | disposition | why |
|---|---|---|---|
| 1 | **The room-full refusal was announced twice.** The same sentence sat in two cards, both as `role="status"` — a live region each — so anyone listening heard the refusal twice for one press. | **fixed** | One live region (the card that shows the room), one plain paragraph (the card with the *Call next* button). → reviewed in `src/pages/Queue.jsx`; the second copy now carries the comment that says why it is not live |
| 2 | **The desk's board is not a poller, and said it was.** Same root as §2.1; counted once there. | **fixed** | `polling={false}` on `WaitingDisplay`'s board |

## 5. Refused, with the reason

Named so the next pass does not re-litigate them from scratch:

- **"Make the full-day dates look less dead."** `.pub-day.full { opacity: 0.45 }` is below the contrast floor and
  stays: WCAG's contrast rule exempts inactive controls, and dimming is what says "you cannot press this" without
  spending a sentence on each of fourteen days. The reason a day is unavailable is stated once, above the strip.
- **A live region on the whole board.** Announcing the card, the clock and the count every 15 s is chatter, and a
  waiting room is already noisy. Only a changed token speaks (§2).
- **Preselecting the first free time.** It would make the confirm button live sooner, and it would book the wrong
  slot for anybody who reads slowly. The page asks for the time on purpose; the summary line says what is missing.
- **A character counter on the reason field.** 120 characters, and the validation message names the limit when it is
  passed. A counter under a field nobody types more than a sentence into is noise on a phone.
- **Colour-only signalling anywhere on the board.** Nothing on it means anything by colour: the stale line is
  amber *and* a sentence, the serving token is the largest *and* under "Now serving".
- **Any use of `bolder`/`overdrive`/`delight`, a second font, a gradient behind clinical content, or an illustration
  set.** Refused by §1 of this document and by `DESIGN.md` §9; the board's one gradient is its background, not a
  property of the information on it.

## 6. What the tests now veto

| test | vetoes |
|---|---|
| `tests/queue-room.test.mjs` — *the board prints nothing but numbers, doctor names, and sentences listed here* | a word on the wall that nobody agreed to. The board is rendered server-side and every word is checked against a frozen list; a payload carrying `patient_name`, `phone`, `booking_ref` and `reason` must print none of them |
| `tests/queue-room.test.mjs` — *a column is nine keys* | a new field on the board's data, which is how a name would eventually reach the wall |
| `tests/queue-room.test.mjs` — *a quiet queue is not a dead screen* | the false alarm returning, on either board, at any age |
| `tests/board-contrast.test.mjs` | a faded token, a size under 12.8px, a `clamp()` that always renders its floor, a control under 40px, and the workspace text the booking page leans on dropping under 4.5:1 |
| `tests/public-booking.test.mjs` | the horizon copy drifting from the horizon, focus left behind on a swapped view, and the day strip going back to being a tablist |

## 7. Owed to a browser

Nothing in §2–§4 needed one; these still do, and they are the whole of what this pass could not see:

1. **Element rules on a real DOM.** `npx impeccable@4.13.14 detect http://localhost:5173 --viewport 1920x1080` and
   `--viewport 390x844`, against `/#/board/sunrise-opd`, `/#/board` and `/#/book/<slug>` in the dev server. The
   arithmetic above covers flat tokens; it cannot see an inherited colour, an opacity on a parent, a background
   image, or a label sitting on a gradient's midpoint.
2. ~~**Two things that are only visible once laid out**~~ — **one answered in 1.71.0 without a browser.** The token
   question was arithmetic all along: the size was a `vw` clamp and the column is a fraction of the same viewport, so
   both sides compute. At 1440×900 — an ordinary clinic laptop — with four doctors, the `7vw` clamp reaches its 96px
   ceiling while the card's content box is 293px wide, and `T-100` at 96px is about 312px: **the token overflowed its
   card**, which is a worse answer than the 90px one this note was worried about. Fixed by sizing the token against
   its own card (`container-type: inline-size` on `.waitboard-col`, `20cqw`, with the `vw` clamp left as the fallback),
   and `tests/board-contrast.test.mjs` now recomputes the fit at five widths. **The long-name question was answered in
   1.72.0 by removing the judgement from it:** the specialty under a name used to wrap without limit, and the card's
   rows are `auto 1fr auto auto`, so a three-line degree took its space from the token. One line for the degree, two
   for the name (which is how somebody recognises their token), pinned in `tests/board-contrast.test.mjs`.
3. **Print** — **audited in 1.71.0, fixed further in 1.72.0.** The page box is now arithmetic too: `@page` gives
   186 × 271mm, and the prescription's page block was declared `210mm` wide inside it — 24mm of every sheet, the side
   the page number and the signature sit on, outside the paper. It is `100%` of the page box now, and the print canvas
   is white rather than the workspace's screen grey, which is where the grey band under a short document came from.
   `tests/print-theme.test.mjs` recomputes both. And **audited in 1.71.0, where it was wrong in a worse way.** The typeface waiver stands, but `@media print` re-declared the *dark*
   tokens, so printing from a dark screen set `--muted` (#8ba09a) and `--text-2` (#c3d4cf) on white paper: the
   prescription's dose column at 2.6:1 and its footers at 1.4:1. There was also a black page canvas for a dark
   operating system. Both are gone; paper has one palette. `tests/print-theme.test.mjs` measures the contrast of every
   text token a printed document reads. The *layout* defects listed in `REDESIGN-QA.md` (token-slip header overlap with
   a long clinic name, crowded invoice totals) are untouched and still owed a printed sheet.

## 8. Running the next pass

1. One surface. Read the code first; the finding you can compute is worth three you can only feel.
2. Write the finding down with its disposition before touching anything — including the ones you refuse.
3. Fix, then pin it with a test that fails without the fix. A fix without a test is a preference.
4. Run the gates: `npm test`, `npm run check:contributing`, `npm run build`, `npm run check:pages`,
   `node scripts/qa/schema-pglite.mjs`, `node scripts/qa/paste-rehearsal.mjs`, and
   `node scripts/design-check.mjs` (0 findings, 0 unused ignores).
5. Add the pass to this document, including what it could not see.
