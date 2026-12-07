# Redesign plan: primary lists and secondary lists

Status: **proposal, nothing built.** Companion to `docs/LIST-VIEWS.md` (the inventory) and
`docs/UI-STANDARDS.md` (the token contract). Every number below is either an existing
token or a new one this plan adds.

---

## 1. The problem, in one paragraph

There are 20 screens with record lists and four ways of drawing a row (`.data` table,
`.list-item` row, `.appt` row, and Consultations' own bordered row). Three lists are real
tables, the rest are flex rows that re-implement columns with `.li-sub` and `<span>`
separators. Paging uses four different thresholds, only Patients has a sort control, one
screen has a decorative chevron that does nothing, and at 390px rows fill the screen with
a wrapped meta line and an action strip that pushes the amount off the fold. None of that
is a visual-taste problem; it is four patterns where one is needed.

## 2. What the redesign is, and is not

**Is:** one list anatomy built from one component, used by every record list; explicit
column priority so the *same data* renders as a table on desktop and a card on mobile
without losing fields; shared toolbar, pager, sort, empty and loading states.

**Is not:** a new visual language. The tokens, colours, type scale and row rhythm stay as
they are (`docs/UI-STANDARDS.md`). No list gains a feature it does not have today — this
is about every list carrying the same information, in the same place, at every width.

---

## 3. Target anatomy

```
┌──────────────────────────────────────────────────────────────────────────────┐
│  Header    Invoice count · summary · [primary action]                        │  44px
├──────────────────────────────────────────────────────────────────────────────┤
│  Toolbar   [search…………………]  [filter ▾] [filter ▾]      [sort ▾]  [view ▤]   │  52px
├──────────────────────────────────────────────────────────────────────────────┤
│  THEAD     Invoice        Patient            Issued   Method      Total  Sta │  40px
├──────────────────────────────────────────────────────────────────────────────┤
│  ROW   ◉   INV-0041       Priya Patel        Sun 8 Nov  UPI      ₹4,500  ●Paid│  56px
│            ·last seen 3 d  PT-00001 · 58 yr                     ↑ right  badge│
├──────────────────────────────────────────────────────────────────────────────┤
│  Footer    1–20 of 143                              [Show 20 more]           │  56px
└──────────────────────────────────────────────────────────────────────────────┘
```

Six zones, always in this order. A screen may omit the toolbar (no filters) — it may not
reorder, restyle or re-invent them.

### 3.1 Row anatomy, desktop

| Zone | Width | Rules |
| --- | --- | --- |
| Leading | `--avatar-md` 36px + `--space-5` | Avatar *or* 28px icon tile, never both; omitted when the row is identified by a token number |
| Primary | `1fr`, `min-width: 0` | `.record-title` (14/600, truncates), `.record-sub` (12.5/400 muted, truncates at 1 line desktop / 2 lines card) |
| Fields | per column spec, fixed or `auto` | each with a header on desktop, each labelled on the card |
| Numeric | fixed width per screen | `text-align: end`, `font-variant-numeric: tabular-nums`, right edge aligned across every row |
| Status | `96px` fixed | one badge; equal-width column so badges form a vertical line — the single biggest visual improvement on Billing |
| Actions | `auto`, `flex: none` | the record's next step inline + `⋯` for the rest (a card may show two; the queue row measured two labelled buttons at 283px of 1062px and gave up the second); a destructive action never sits inline; every target ≥ 32px desktop / 44px coarse pointer; **an action that cannot run is disabled and its reason is visible without a hover** — a Status badge in the row, and the sentence printed under the item in the menu |

### 3.2 Row anatomy, mobile card (≤ 879px)

```
┌──────────────────────────────────────┐
│ ◉  Priya Patel            ₹4,500  ›  │  title row: name + amount
│    PT-00001 · 58 yr                  │  identity line
│    Issued 8 Nov · UPI                │  context line
│    ┌────────┐ ┌────────┐             │  labelled fields, 2-col grid
│    │Visits 6│ │Due ₹0  │             │
│    └────────┘ └────────┘             │
│    [Collect]            [Edit] [⋯]   │  action strip, full width
└──────────────────────────────────────┘
```

Card keeps **priority 1 and 2 fields only**; priority 3 is dropped, never hidden behind a
tap. Numeric values that carry money or counts stay visible on the card — that rule is
why the spec below marks priority per field, not per column order.

---

## 4. Column specs: "all the necessary information"

Priority: **1** = always, **2** = ≥ 880px, **3** = ≥ 1180px only. Numeric in **bold** is
right-aligned tabular.

### 4.1 Primary lists

| Screen | Columns (priority) | Numeric / fixed | Actions |
| --- | --- | --- | --- |
| **Patients** | Patient¹ · ID¹ · Age/sex² · Phone² · Last seen² · **Visits**³ · **Dues**¹ · Status¹ (archived/allergy chips) | Visits 72px, Dues 96px, Status 96px | Book · Open chart · ⋯ |
| **Billing** | Invoice¹ · Patient¹ · Issued² · Method³ · **Total**¹ · Status¹ | Total 110px, Status 96px | Collect · Edit · ⋯ |
| **Consultations** | Patient¹ · Doctor² · Visited¹ · Complaint² · Diagnoses¹ (chips) · **Visits**³ | Visits 72px | History · Rx · Create invoice (⋯) |
| **Queue (token table)** | Token¹ · Patient¹ · Visit² · Scheduled¹ · **Waiting**³ · Status¹ | Token 72px, Waiting 80px, Status 96px | Call in · No show · ⋯ |
| **Appointments** | Time¹ · Patient¹ · Visit type² · Doctor² · Status¹ | Time 56px fixed, Status 96px | Check in · Cancel · ⋯ |
| **Day close · Money in** | Method¹ · **Payments**¹ · **Amount**¹ | 100px each | — |
| **Day close · Checks** | What¹ · Detail² · **Amount**¹ · Severity¹ | Amount 110px | Open · ⋯ |
| **Report · Doctor performance** | Doctor¹ · **Appointments**¹ · **Consultations**¹ · **No-shows**¹ · **Billed**³ | all 110px | — |
| **Report · Payments by date** | Date¹ · **Received**¹ · **Payments**¹ · **Invoices**³ | 100px | — |
| **Follow-ups · Reminders** | Patient¹ · Kind¹ · Message² (1 line) · State¹ | State 96px | Copy · Send · ⋯ |
| **Follow-ups · Recalls** | Patient¹ · Due¹ · Kind² · Doctor³ | Due 110px | Remind |
| **Patient detail · Visits** | Date¹ · Doctor¹ · Diagnoses² · **Meds**³ | Meds 72px | Rx · Invoice · ⋯ |
| **Patient detail · Invoices** | Number¹ · Issued¹ · **Amount**¹ · Status¹ | Amount 110px | Open |
| **Team · Members** | card grid (unchanged) — internals aligned to the same 36/12/1fr grid | — | Edit · Branch · ⋯ |

### 4.2 Secondary lists (inside a screen)

One pattern, always:

```
Card head:  [icon] Title · count badge              [View all →]  or  [action]
Rows:       3–5 of the primary row anatomy at compact density (44px)
Footer:     Show N more   (only when more exist)
Empty:      EmptyState with a next action
```

| Panel | Today | After | "View all" goes to |
| --- | --- | --- | --- |
| Dashboard · Today's OPD queue | 7 | 7 | `/app/appointments` |
| Dashboard · Follow-ups due | **every recall, unbounded** — the one list that can grow the sidebar forever | 5 + "Show N more" | `/app/follow-ups` |
| Queue · Up next | 3 | 3 | anchor to the token table below |
| Queue · Completed tokens | all | 6 + more | stays in page |
| Patient detail · Timeline | 6 | 6 | Visits tab |
| Patient detail · Prescriptions | all | 5 | Prescriptions tab |
| Patient detail · Invoices | all | 5 | Billing tab |
| Team · Pending invitations | all | 5 | stays |
| Settings · Staff assignments, branches | all | 5 | Branches tab |

Those five "all" panels are the real risk: an unbounded list inside a card is fine with 3
records and unbearable with 40. Capping them is part of this redesign, not an extra.

**Built in Phase 4 as `src/components/lists/PanelList.jsx`**: `RecordList` at compact
density, sliced to `cap`, with a `record-foot` footer that says ``5 of 12`` and toggles
"Show N more" / "Show fewer" in place; `ViewAll` is a `Link` styled as a ghost button for
the card head. A panel that fits entirely renders no footer at all. `tests/record-list.test.mjs`
checks the cap, the footer and that each screen passes one.

---

## 5. Alignment rules (the "proper alignment" ask)

These are the rules a reviewer can check in a screenshot:

1. **One left edge.** Every row starts at the same x. The leading tile is 36px, gap 12px,
   so the title column starts at 48px on every list in the app.
2. **One right edge.** The last action's right edge is the card's padding edge. Numeric
   columns end at their shared column edge, so `₹4,50,000` and `₹900` share a right margin
   and the decimal plates line up (`tabular-nums`).
3. **Two lines maximum**, desktop one line for `.record-sub`. Titles truncate with `…`;
   nothing wraps to a third line and pushes action buttons out of alignment.
4. **Badges form a column.** Status sits in a fixed 96px column on desktop and always in
   the same position on the card (top right, beside the amount).
5. **One navigation target per row.** Anything that looks clickable does something.
   Today Consultations draws a bare `MoreHorizontal` icon with `cursor: default` and no
   handler — a menu that opens nothing — and Patients/Billing give each row *two*
   navigation targets (the row itself and a chevron button). One target, one affordance.
6. **Vertical rhythm.** Desktop row 56px, compact 44px, header 40px, toolbar 52px,
   footer 56px; every gap is a `--space-*` step, none invented.

New tokens this plan adds (alongside the existing scale):

```css
--row-h: 56px;            /* comfortable row */
--row-h-compact: 44px;    /* secondary lists and dense screens */
--row-h-card: auto;       /* mobile card, min 96px */
--avatar-md: 36px;
--col-num: 104px;         /* numeric column width */
--col-status: 96px;
--list-max: 20;           /* page size, one number for every list */
```

---

## 6. Responsive behaviour

| Width | Shell | What changes |
| --- | --- | --- |
| ≥ 1180px | `<table>` | all columns incl. priority 3; toolbar in one row |
| 880–1179px | `<table>` | priority 3 dropped; toolbar wraps to 2 rows; search stays full width |
| 700–879px | `<ul>` cards | 2-column labelled field grid; actions inline |
| < 700px | `<ul>` cards | 1-column fields; action strip full width, 44px targets; sticky "N results" bar |
| < 400px | `<ul>` cards | amount moves under the title; badges wrap to their own line |

Breakpoints come from the existing CSS (700px already exists; 880px is new). No list ever
scrolls the page horizontally: the three tables stop scrolling inside `.table-wrap` and
become cards at the same 880px boundary, which also removes the "scroll sideways to find
the total" problem on tablets.

### Two shells, one spec

Recommended: **render a `<table>` above 880px and a `<ul>` of cards below it**, from the
same column array, switching on `useMediaQuery('(min-width: 880px)')` — the app already
uses `matchMedia` in Patients' page size, so the pattern is established.

The alternative — one `<table>` and CSS that turns rows into blocks — was rejected: it
needs `display` overrides on table elements, which is exactly where VoiceOver's table
navigation gets unreliable, and this repo already refuses to fake accessibility claims
(see the BoardUI plan, §15). Two shells cost roughly 60 lines and keep both semantics
honest.

---

## 7. Component API

New: `src/components/lists/RecordList.jsx` (+ `RecordCard.jsx`, `ListToolbar.jsx`,
`Pager.jsx`, `ui/use-paged.js`). It composes the existing kit (`Card`, `Button`,
`Badge`, `SearchInput`, `Select`, `EmptyState`), so the BoardUI pilot keeps rendering it
with the vendor components and `ui-pilot-parity` stays meaningful.

```jsx
<RecordList
  label="Invoices"                        // accessible name for the table/list
  columns={[
    { key: 'number', header: 'Invoice', priority: 1, render: (i) => <span className="mono">{i.number}</span> },
    { key: 'patient', header: 'Patient', priority: 1, render: (i) => patientOf(i.patient_id)?.full_name },
    { key: 'issued', header: 'Issued', priority: 2, width: 120, render: (i) => formatDate(i.issued_on) },
    { key: 'total', header: 'Total', priority: 1, numeric: true, render: (i) => formatMoney(i.total_paise) },
    { key: 'status', header: 'Status', priority: 1, width: 'var(--col-status)', render: (i) => <Badge tone={meta.tone}>{meta.label}</Badge> },
  ]}
  rows={rows}
  rowKey={(i) => i.id}
  rowLabel={(i) => `Invoice ${i.number}, ${formatMoney(i.total_paise)}, ${status}`}
  href={(i) => `/invoice/${i.id}`}
  actions={(i) => [<Button …>Collect</Button>, <Button …>Edit</Button>]}
  toolbar={<><SearchInput … /><Select … /></>}
  sort={{ value, onChange, options: SORT_OPTIONS }}
  paging={{ size: 20 }}
  empty={<EmptyState … />}
/>
```

Contract:

- **One primary link per row.** `href` renders an `<a>` covering the row's title area;
  `actions` are sibling buttons with `aria-label` that includes the record name.
- **Mobile labels come from the spec**, not from hidden text: the card prints
  `column.header` above the value, so "Total" is never an unlabelled number.
- **`priority`** drives both column visibility and card content — a field is never
  invisible without a breakpoint explaining why.
- **Sort** takes the same vocabulary everywhere: `recent | name | amount | due`.
- **Paging** is one size (`--list-max` 20, 10 on coarse pointers) for every list; the four
  current thresholds retire.

Old classes (`.patient-row`, `.invoice-row`, `.reminder-row`, `.appt`, `.invoice-main`,
`.li-*`) are deleted in the last phase; `.list-item` survives only for inline lists that
are not records (command palette, medicine picker, quick actions).

---

## 8. States every list must have

| State | Today | After |
| --- | --- | --- |
| Empty | 15 of 20 screens | all 20, `EmptyState` with one next action |
| Loading | none (demo store is synchronous) | skeleton rows (`--row-h`, 3 rows, `aria-busy`) so the shell works against a real server |
| Error | ad hoc per screen | one inline error row with a retry, announced `role="alert"` |
| Filtered-to-nothing | mixed copy | "No invoices match *Paid · UPI*. [Clear filters]" |
| End of list | "Show N more" with a count | same, plus "N of M" in the footer |

---

## 9. Phases

Each phase is one commit, reviewed against `npm run verify` plus the gates in §10.
Estimated effort assumes no new features.

| Phase | Scope | Effort | Done when |
| --- | --- | --- | --- |
| **0 · Foundations** | tokens (`--row-*`, `--col-*`, `--list-max`), `RecordList` + card shell + `Pager` + `usePaged`, gallery route `#/app/lists-preview` for review | 1 day | gallery renders all four shells at four widths; `ui-consistency` still 0 |
| **1 · Tables** | Queue token table, Day close (Money in), Reports ×2 → `RecordList`; `RowMenu`; the `ui-list` gate | 1.5 days | 3 tables, same numbers, right-aligned; no horizontal scroll at 880 |
| **2 · The paged row lists** | Patients, Billing + shared sort + one page size | 1.5 days | sort works on both; one threshold; row heights uniform |
| **3 · Consultations, Appointments, Follow-ups** | three row lists + action overflow (removes the dead `⋯` on Consultations) | 1.5 days | one inline action plus `⋯` per row; no dead affordance |
| **4 · Secondary lists** | Dashboard ×2, Queue ×2, Day close billing checks, Patient detail ×3, Team invites, Settings assignments | 1 day | one panel header, one row anatomy, "View all" where it applies |
| **5 · Retirement** | delete the old row CSS and per-screen list code; add a gate that fails on `.patient-row`-style bespoke rows | 0.5 day | `grep` for old classes returns nothing; gates green |

### 9.1 Status

| Phase | State |
| --- | --- |
| 0 · Foundations | **done** — `src/lib/list-view.mjs`, `src/lib/use-media-query.js`, `src/components/lists/RecordList.jsx`, `.record-*` tokens and CSS, gallery at `#/app/lists-preview`, `tests/record-list.test.mjs` (9 tests) |
| 1 · Tables | **done** — Queue (token table), Day close (Money in, with a total row), Reports (doctor performance, payments by date) on `RecordList`; `RowMenu` for the rest of a row's actions; `scripts/qa/ui-list.mjs` added as the gate |
| 2 · The paged row lists | **done** — Patients (Patient · ID · Flags · Age/sex · Phone · Last seen · Visits · Dues · Book) and Billing (Invoice · Patient · Issued · Last method · Total · Status) on `RecordList`, both with the shared sort vocabulary and the one page size; the depth budget is now measured from the list's own width (§13.1) |
| 3 · Consultations, Appointments, Follow-ups | **done** — Consultations (Patient · Visited · Diagnoses · Doctor · Complaint · Visits), the Appointments list view (Time · Patient · Visit type · Doctor · Status, reachable at `?view=list`), and Follow-ups (one merged Recalls list, the reminder queue, Gone quiet) on `RecordList`; every row now offers one inline action plus `⋯`, and the dead `⋯` on Consultations is gone. The last `ui-list` exception went with it: there are no dated exceptions left |
| 4 · Secondary lists | **done** — every panel in §4.2 renders `PanelList` (compact rows, a cap, "Show N more" in place) and a `ViewAll` exit where another screen owns the whole list: Dashboard (OPD queue 7, Follow-ups due 5), Queue (Up next 3, Completed tokens 6), Day close (billing checks 6 + the older-bills exit to Billing), Doctor & staff (pending invitations 5), Settings → Branches (staff assignments 5). The chart's Prescriptions, Invoices and Appointment tabs are full `RecordList`s now. No secondary list in the app is unbounded any more |
| 5 · Retirement | **done** — the retired row CSS is deleted (185 rules, ~330 lines, byte-for-byte nothing else touched: a before/after screenshot of twelve screens is pixel-identical bar two icons), the last hand-rolled panel (Consultations' "Waiting for notes") is a `PanelList`, and `tests/list-anatomy.test.mjs` fails if a screen builds a row or a table by hand again. The whole redesign ships as 1.45.0 with one `CHANGELOG` entry |

Day close's second list (the billing-checks rows) is a secondary panel with its own
two call-to-action buttons, so it moves in Phase 4 with the other panels rather than
in Phase 1 with the tables.

The gallery is the review surface for this phase and stays until Phase 5 retires the old
row CSS: open it at four widths and the same twelve rows appear as a full table, a
three-column table, a two-column table and cards.

Total **~7 working days**, in the same style as the BoardUI increments: one screen group
per commit, verifiable at every step, and each phase independently revertible.

**Order matters:** tables first (they have the alignment problem and the smallest blast
radius), then the paged lists (they introduce sort and paging), then the row lists, then
the secondary panels — by which point the component has been used four times and the
secondary lists are just a density mode.

---

## 10. How this is verified, not asserted

| Check | What it proves |
| --- | --- |
| existing `scripts/qa/ui-consistency.mjs` | extended with `.record-row/.record-cell/.record-label`: one measurement per class across 17 screens |
| `scripts/qa/ui-list.mjs` (**added in Phase 1**) | at 1440 / 1180 / 880 / 768 / 390 on ten screens — Appointments is measured in its list view, via `?view=list` (added in Phase 3), because the day board is not a row list: no horizontal page scroll · **no table scrolls inside its own card** (added in Phase 2) · every row exactly one primary link · numeric cells `text-align: right` + tabular · action targets ≥ 44px on coarse pointers · row-height variance ≤ 1px within a list · every visible value on a card has its label. Known exceptions live in the script's `PENDING` list, and an exception that stops happening fails the gate, so it cannot outlive its reason |
| existing `ui-pilot-parity.mjs` | classic vs `?ui=boardui` still identical on crash/axe/clipping/disabled/focus/RTL/console |
| `npm run verify` | 888 tests, 31 checks — including `tests/record-list.test.mjs`: one page size, sort vocabulary and stability, footer arithmetic, one link per row, priority columns, labelled card values, empty and busy |
| print QA (`document-redesign.mjs`) | the three print-only tables are untouched; 9 PDFs, same page counts |

---

## 11. Risks, and what each one costs

| Risk | Mitigation |
| --- | --- |
| Row markup changes break existing click handlers (`stopPropagation`, nested buttons) | `href` + sibling actions is the rule; the accessibility tree check (`ui-pilot-ax.mjs`) confirms the row still announces one link, not five |
| Two shells diverge over time | both render from one column spec; the gallery route in Phase 0 exists so a reviewer can see all four widths on one page |
| A screen "needs" a bespoke row | the spec has room for a per-screen `render`, not a per-screen layout — if a screen genuinely needs a fifth pattern, it gets a section in `LIST-VIEWS.md` explaining why |
| Mobile cards push the primary action below the fold | the action strip sits inside the card and is capped at two actions + overflow, measured by `ui-list.mjs` at 390px (44px minimum under a finger) |
| Pilot (BoardUI) rows drift from classic | parity gate; the documented deltas stay limited to vendor button metrics |

---

## 12. Decisions I would take unless you say otherwise

1. **Mobile shell:** separate `<ul>` card shell, not CSS-stacked tables (§6). Chosen for
   honest semantics.
2. **Page size:** one number, 20 desktop / 10 on coarse pointers, replacing 200/80/12/6/8.
3. **Row click:** whole row navigates; actions sit outside the link and stop propagation.
4. **Bulk selection:** deferred. The spec reserves no checkbox column yet; adding one
   later is additive, not a rewrite.
5. **Sort:** four options — most recent (default), name, amount, due date — offered only
   where the list has that field.

All five were taken as written and are now in the code; no screen was touched before the
gallery existed (Phase 0).

---

## 13. What Phase 0 learned, so Phase 1 does not relearn it

- **`.sr-only` escapes a scrolling wrapper.** An absolutely positioned 1px span inside
  `.record-table-wrap` is not clipped by that wrapper's `overflow-x: auto`, so a visually
  hidden "Actions" label widened the page by 230px at 390px. Fixed by putting `aria-label`
  on the empty `<th>` instead. Any future hidden label inside a list must do the same.
- **`tr { position: relative }` is a containing block in Chrome.** The stretched
  `.record-link::after` really does cover the whole row (checked with `elementFromPoint`
  in a middle cell and in the last cell), so a row stays one link rather than a grid of
  five.
- **`tbody tr` in Chrome also matches the head row.** The gate measured a 37px "row"
  whose parent was `THEAD`; `table.querySelectorAll('tbody tr')` returned three rows for
  a two-row table. Body rows are now taken from `table.tBodies`, which is what the spec
  means. Any script that counts rows must do the same.
- **`.btn.sm` wins at 38px on a phone.** The mobile block sets `.btn.sm { min-height:
  38px }` after the coarse-pointer block, so an equal-specificity 44px rule lost. Touch
  sizing inside a list is therefore stated as `.record-list .btn, .record-list .btn.sm`.
- **Page size is state, not markup.** Server rendering cannot know a coarse pointer, so the
  first paint uses 20 rows and a 10-row device trims after hydration. The footer label is
  computed from what is actually shown, never from the page size.

### 13.1 What Phase 2 learned about widths

- **A viewport breakpoint cannot budget a table's columns.** At a 1180px window the
  Patients card measured **805px**, not the ~860px the media query assumed, and the Queue
  card the same — so a priority-2 column set chosen "for 1180px" overflowed its own card
  by 99px and 203px respectively while fitting exactly at 880px. `RecordList` now measures
  *itself* (`useElementWidth`, a `ResizeObserver`) and picks the shell and the depth from
  that number: cards under 600px, depth 1 under 960px, depth 2 under 1060px, depth 3 above.
  Server rendering and browsers without `ResizeObserver` keep the old viewport guess so the
  first frame matches the settled one.
- **The title column must not be the only flexible one.** With `width: 100%` on the title
  cell the table's slack all landed in that one column: at 1180px the patient name had
  260px of white space to its right while three useful columns had been dropped. The cell
  is now `width: auto`, so slack spreads across columns, and a title can carry a
  **sub-line with what its dropped column said** — the patient's phone when the Phone
  column is gone, the invoice's date and method when Issued and Last method are gone. A
  cell asks `context.has(key)` whether a column survived the budget.
- **Cards show every priority.** A card has no columns to run out of room for, so the card
  shell is deliberately the information-complete one (depth 3) while the table is what
  sheds detail. Before this, the 390px patient card was missing age, phone and last seen.
- **`max-width: 100%` on a nowrap sub-line is what makes a column shrinkable.** A
  `max-width: 32ch` block inside a cell contributes 32ch to that column's *minimum* width,
  which is how a six-column table ended up 460px wider than the card it was in.
- **A forced shell in the gallery needs a width limit too.** The gallery's "table, all
  three priorities" example is a reference shape, not a responsive one; below 880px it now
  says so in words instead of demonstrating a table that scrolls under its card edge.

### 13.2 What Phase 3 learned about rows

- **A menu that closes on scroll can close itself.** `RowMenu` closes on any scroll so a
  `position: fixed` panel never drifts away from its row. It also focused its first item,
  and focusing an item below the fold scrolls the window — so a `⋯` near the bottom of the
  screen opened and shut in the same frame. The panel now focuses with
  `preventScroll: true` and ignores a scroll that lands within 150ms of opening.
- **A cell that folds text must fold the *important* text.** On Consultations the title
  carried the date and doctor when their columns were dropped, but not the complaint —
  which is why the patient came in. A 1280px screen showed the diagnosis chip and no
  reason for the visit. Fixed by folding the complaint too; the rule is that a dropped
  column's content moves up rather than disappearing.
- **"Most recent first" sorted oldest-first.** An ISO date is a string, and the shared
  comparator sorted strings ascending; Patients, Billing and Consultations all offered
  "Most recent first" and all showed their oldest record at the top. `sortRows` now names
  the orders that read largest-first (`recent`, `amount`, `visits`).
- **A nowrap block inside a cell sets that column's minimum width.** One long sub-line
  made the Appointments table 23px wider than its card at 880px; `contain: inline-size`
  takes the block's intrinsic width out of the column's minimum, and the ellipsis was
  already there to handle the rest.
- **Kit components must be asked for in the component that renders them.** Five workspace
  screens had been split into a wrapper and a `…Content` component, and
  `const { Button } = useKit()` stayed behind in the wrapper: saving a consultation,
  opening an old appointment's edit link, and every invoice/patient/token workspace
  crashed at render with `ReferenceError: Button is not defined`. `tests/kit-scope.test.mjs`
  now reads the source and fails on the pattern, so the class of bug cannot come back.
- **A reason only a mouse can find is not a reason.** A suppressed `Remind` was disabled with
  the explanation in `title`, which a phone never shows. The Recalls list now carries a
  `Reminder` state badge (`Ready`, `Opted out`, `No mobile`, `Booking found`,
  `Reminded recently`, `Held`) computed by the same function that disables the button,
  `canMessage` returns a one-word `code` beside its sentence, and a disabled menu item
  prints its reason under its label. The label still reads "Open WhatsApp" — the reason
  sits in an `aria-hidden` span with the sentence in `title`, because a descendant's text
  becomes part of the button's accessible name and `aria-describedby` does not remove it.
- **A portal, not a z-index, escapes a stacking context.** `RowMenu` lived inside
  `.record-actions-inner` (`position: relative; z-index: 1` — needed to stay above the
  row's stretched link), which is a stacking context, so every *following* row's identical
  `z-index: 1` painted over the open panel: the menu appeared behind the next rows' buttons
  and clicks landed on those buttons. `createPortal(panel, document.body)` fixes it, and
  `tests/record-list.test.mjs` fails if the panel goes back inside the row.
- **The screen-level QA scripts are part of the redesign.** They located rows by the old
  classes (`.consult-list .list-item`, `.appt-list-row`, `.reminder-row`, `.patient-row`,
  `.invoice-row`), which Phases 1–2 had already deleted, and three of them imported
  Playwright from a hardcoded `/tmp` path. All of them now use the same `MYCLINIC_QA_URL`
  + `MYCLINIC_PLAYWRIGHT` convention and row selectors that match the new anatomy; a
  `⋯` action is opened through one shared helper that retries until `aria-expanded` is
  true.

### 13.3 What Phase 4 learned about panels

- **A panel is not a small page.** A card in a right rail or a half-width column is 360–680px
  wide, which is card territory everywhere else in the app — but a card with a labelled
  `dl` per row is three lines tall, and five of those is a 700px card. The fix is not a
  smaller table, it is to fold the third column into the sub-line: Queue's Up next carries
  the attendance and priority chips after "waiting 12m · Follow-up", and the Dashboard's
  recalls carry the due date there, because in a 360px rail a Due column printed the same
  date twice per row (once in the sub-line, once as a field).
- **The panel that could grow forever was the one nobody looked at.** Dashboard's recalls
  were already sliced to five in the data but the header counted the slice, so "5" looked
  like the truth whether there were five recalls or fifty. `PanelList` counts the whole
  array and says `5 of 51`.
- **A table inside a page that already has one makes `tr` ambiguous.** Adding the
  completed-tokens panel broke `token-queue-findings`, which found "the row for patient 3"
  and got two — the token table and the panel — because both now hold the same patient.
  Row selectors in QA have to name the list (`[aria-label^="Tokens ·"] tr`), which is what
  the `aria-label` on every `RecordList` is for.
- **Putting the section in the URL is what makes the section testable.** Settings' tab was
  component state, so `ui-list` could only ever measure the profile panel; `?tab=branches`
  both gives the panel a link and lets the gate measure it. The trap: a `goto` that changes
  only the hash does not re-read the store, so a QA helper that used to `reload()` and now
  navigates must still reload, or it asserts against the previous fixture.

### 13.4 What retiring the old anatomy took

- **Deleting CSS is a parsing job, not a find-and-replace.** The stylesheet is written with
  several rules per line, so deleting by line eats the rule next door: the first attempt
  moved 830 lines because it re-emitted the whole file, and the second produced a file that
  still built but had merged three unrelated rules. What worked was a brace-matching scan
  that deletes exact character ranges, recurses into `@media`, and never touches whitespace
  with anything but whitespace-safe normalisation.
- **"Unused" needs proof, not a grep.** A literal search calls 53 classes dead; eight of
  them are alive because they are built as `` `tone-${tone}` ``. The rule that survived:
  keep a class if it appears literally *or* if any hyphen-prefix of it is followed by `${`.
- **Verify a stylesheet deletion with pixels.** The diff said "nothing else changed"; the
  only way to know is to render twelve screens with the old CSS and the new one and compare.
  Fifteen screens came back identical, two differed by 7–9 pixels on a magnifier glyph.
- **The gate has to be about shapes, not names.** The first version of the anatomy test
  flagged every `.map` that returned a `<div>`, which includes KPI tiles and the day board.
  What it checks now is what the plan actually asked for: a retired class may not come back
  anywhere, a screen whose job is a list must import the shared list, a *list* screen may not
  open a `<table>` of its own (documents may — invoices and prescriptions are not lists), and
  every card panel must pass a `cap`.
- **A version bump is three files.** `package.json`, `src/lib/version.js` and the lock's root
  entry all have to agree, and the repo's own test says which one is out. `SCHEMA_VERSION`
  stays 22: nothing in the redesign touched the database.
