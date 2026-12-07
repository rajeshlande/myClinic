# List views: the inventory

Every view in the app that renders a collection of records, so that "the same list looks
the same" can be checked instead of assumed. Compiled from the source on 2026-12-02
(HEAD `9635749`); line numbers are where the list is rendered.

**Status:** the redesign in `LIST-VIEWS-REDESIGN-PLAN.md` is converting these. Phase 0
(shake-out), Phase 1 (tables: Queue, Day close · Money in, Reports ×2), Phase 2 (the paged
row lists: Patients, Billing), Phase 3 (Consultations, the Appointments list view, and
all three Follow-ups lists), Phase 4 (every secondary panel — Dashboard, Queue, Day close's
billing checks, the patient chart's tabs, pending invitations, staff assignments) and Phase 5
(the old row CSS deleted and a test that fails if a screen hand-builds rows again) are done — those screens now render `RecordList`, so their line
numbers and their hand-rolled row markup below are historical. The table records what the
pre-redesign source did, which is what Phase 5 retires.

**20 screens carry record lists.** Twelve are primary — the screen exists to show that
list. Eight more hold a list inside a card, tab or panel. Four forms hold editable
line-item lists. Beyond those: one global search list and three print-only tables.

## 1. The four patterns

| Pattern | Markup | CSS | Where |
| --- | --- | --- | --- |
| **Table** | real `<table>"` with `<thead>/<tbody>`, or `RecordList` in its table shell | `.data`, `.num`; `RecordList` owns `.record-*` | ~~Queue, Day close, Reports (×2)~~ — all four now use `RecordList` (Phase 1, `c0ced78`+) |
| **Row list** | `.list-item` rows, each with a `.li-main`/`.li-title` block | `.list-item`, `.list-item:hover`, row-specific `.patient-row`, `.invoice-row`, `.reminder-row` | Patients, Billing, Consultations, Follow-ups, Queue (completed), Patient detail, Patient history, Day close, Dashboard, palette |
| **Card grid** | one `<Card>` per record in a `.grid.two`/`.three` | `.card.pad`, `.grid.two` | Team members, Subscription plans, Settings · Plan & data |
| **Line items** | a row of inputs per line, no table | `.list-item` + form fields | Invoice form, Consultation form, Token form, Appointment form |

## 2. Primary list screens

| # | Screen (route) | File:line | Lists | Pattern | Filter / sort | Paging | Empty state |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Token queue `/app/queue` | `Queue.jsx:302` | Tokens per doctor | Table + row list | date, doctor segmented | none (whole day) | `:370`, `:379` |
| 2 | Appointments `/app/appointments` | `Appointments.jsx:286`, `DayBoard.jsx:45` | Appointments (list tab), day board columns (schedule tab) | Row list / `role="list"` slots | search, date, doctor, segmented, tabs | none | `:324`, `DayBoard:22` |
| 3 | Patients `/app/patients` | `Patients.jsx:189` | Patient records | Row list | **search + sort + 3 date filters + tabs** | `shown` 200 desktop / 12 mobile | `:222` |
| 4 | Consultations `/app/consultations` | `Consultations.jsx:182`, `:127` | Consultation rows; waiting-for-notes | Row list | search, doctor, range segmented | none | `:214` |
| 5 | Billing `/app/billing` | `Billing.jsx:131` | Invoices | Row list | search, tabs, payment method | `shown` 80 / 12 | `:155` |
| 6 | Follow-ups `/app/follow-ups` | `FollowUps.jsx:268`, `:340`, `:355` | Reminder queue; recalls due/upcoming; gone quiet | Row list | recall window segmented | 6 / 8 at a time | `:297`, `:345` |
| 7 | Day close `/app/day-close` | `DayClose.jsx:255`, `:305` | Money in; billing checks | Table + row list | day picker | checks 6, then show all | `:281`, `:333` |
| 8 | Doctors & staff `/app/team` | `Team.jsx:250`, `:301`, `:330` | Members; roles matrix; pending invites | Card grid + row list | tabs | none | — |
| 9 | Reports `/app/reports` | `Reports.jsx:92`, `:104` | Doctor performance; payments by date; six chart summaries (methods, categories, footfall, diagnoses, outcomes, sources) | Table ×2 + `BarList`/`Donut`/`Columns` | month, doctor | none | inline "no data" text |
| 10 | Patient detail `/app/patients/:id` | `PatientDetail.jsx:220`, `:322`, `:368`, `:390` | Timeline; visits; prescriptions; invoices | Row list per tab (`overview`/`appointments`/`visits`/`prescriptions`/`billing`) | tabs | timeline 6 | `:246`, `:360`, `:377` |
| 11 | Patient history `/app/patients/:id/history` | `PatientHistory.jsx:23` | Every visit, full notes | Row list | none | none | `:28` |
| 12 | Subscription `/app/subscription` | `Subscription.jsx:288`, `:202` | Plans; seats | Card grid + row list | monthly/yearly toggle | none | — |

## 3. Secondary lists (inside a screen)

| Screen | File:line | Lists |
| --- | --- | --- |
| Dashboard | `Dashboard.jsx:172`, `:254`, `:294` | Today's OPD queue (first 7), follow-ups due (first 5), doctor performance bars |
| Queue | `Queue.jsx:267`, `:391` | Up next (first 3), completed tokens |
| Appointments | `Appointments.jsx:192` | Week strip — 7 day cells |
| Settings · Plan & data | `PlanDataTab.jsx:96` | Plan cards |
| Settings · Branches | `BranchesTab.jsx:83`, `:109`, `:133` | Visible branches, branch rows, staff assignments |
| Settings · Appearance | `AppearanceTab.jsx:60` | Accent swatches |
| Settings · Offline & sync | `SyncCenter.jsx:112`, `:138` | Pending operations, conflicts |
| Team | `BranchAssignmentModal.jsx:69`, `:91` | Branch checkboxes and picks |
| Token workspace | `TokenAttendance.jsx:73` | Today's issued tokens |
| Consultation form | `MedicinePicker.jsx:195` | Medicine suggestions — `role="listbox"` |
| Appointment form / Token form | `AppointmentForm.jsx:148`, `:157`, `TokenForm.jsx:212`, `:220` | Patient and doctor search results |
| Public booking `/book` | `PublicBooking.jsx:283`, `:328`, `:346` | Doctors, days, slot groups |

## 4. Editable line-item lists (forms)

| Form | File:line | Rows |
| --- | --- | --- |
| Invoice | `InvoiceForm.jsx:189` | Service lines: service, qty, rate, discount, GST |
| Consultation | `ConsultationForm.jsx` | Prescription drugs: drug, dose, frequency, duration |
| Token | `TokenForm.jsx` | Visit details |
| Appointment | `AppointmentForm.jsx` | Visit details |

## 5. Global search

`AppLayout.jsx:302` — "Jump to anything": quick actions when empty, then matching
patients, invoices, appointments and pages as `.list-item` rows. Gated by capability, so a
doctor's palette cannot surface an invoice they may not open.

## 6. Print-only tables — frozen

Not list views in the app shell and not to be styled by the screen tokens:
`InvoiceView.jsx`, `PrescriptionView.jsx`, and the `Reports` printout
(`Reports.jsx:66`, inside `<table class="workspace-print-flow" role="presentation">`).
Re-verified after the UI pass: 9 PDFs, page counts 1/1/1/3/2/3/2/1/3.

## 7. What is uniform, and what is not

Uniform, because the tokens and the kit enforce it:

- One row anatomy everywhere: `.list-item` → avatar or icon, `.li-main` with `.li-title`
  and a meta line, then actions on the right.
- One table style: `.data` with `.num` for figures, tabular numerals.
- Search is the same component (`SearchInput`) and the same keyboard hint on all four
  screens that have one.
- Fifteen screens use the shared `EmptyState`, which names the next action rather than
  saying "no data". The rest handle emptiness their own way: Reports prints a muted
  line, Subscription always has plans, and Team's empty members grid renders as blank
  space — the one place the pattern is genuinely missing.

Not uniform — measured, not guessed:

| Difference | Detail |
| --- | --- |
| Paging thresholds | Patients 200/12, Billing 80/12, Follow-ups 6 and 8, Day close 6. Four numbers, one idea |
| Sort | only Patients has a sort control; every other list is locked to one order |
| Column sets | only the three semantic tables have headers; row lists carry the same fields as loose meta text |
| Bulk selection | none anywhere — no list can select multiple rows |
| Selection state | rows navigate on click; none expose a persistent "selected" style |
| `role` attributes | the day board declares `role="list"` on its slot columns and the visit-progress strip uses `role="list"`/`role="listitem"`; the row lists rely on real `<button>` children, which is the stronger choice — but the two conventions sit side by side in the same app |
| Mobile | row lists collapse via CSS media queries; the three tables scroll inside `.table-wrap` instead |

If the paging and sorting above are worth unifying, that is a small, well-defined next
step: one `usePaged` hook with a single page size, and a shared sort control wired to the
same order vocabulary (most recent, name, amount). Neither exists today.

## 8. How to check this list is still true

```bash
grep -rn 'className="list-item' --include=*.jsx src | wc -l   # row-list views
grep -rln "<table" --include=*.jsx src/pages src/components    # semantic tables
MYCLINIC_PLAYWRIGHT=./shim.mjs MYCLINIC_QA_URL=http://localhost:5199 \
  node scripts/qa/ui-consistency.mjs                          # do they all measure the same
```
