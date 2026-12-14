# Reskin QA and outstanding release checks

**Date:** 2 December 2026

**Scope:** approved Option A (reskin only), clinic teal default. Comparison baseline: commit `8953d43`; reskin and follow-up branch: `feature/redesign-preclinic`. The Option B dashboard recomposition was not approved and is not part of this work.

## Completed checks

The original print-parity checks below describe the reskin **before** separately approved prescription, invoice and token print repairs. Those documents now intentionally differ from the original baseline.

- All 38 previously tracked images in `screenshots/` were recaptured from the production preview using fictional demo data. Desktop captures use 1440 × 1000; phone captures use 390 × 844. This refresh covers the existing curated screenshot set, **not** every screen, role, state, and viewport combination. The offline captures use the local demo, not a connected clinic or a real sync queue. Git history retains the earlier images.
- A production-build service worker was installed and given control after an online reload. Dashboard, queue, appointments, patients and reports were each visited while online and then loaded offline. A fictional patient created offline in demo mode persisted after reload and reconnect. This does **not** test a live Supabase outbox, conflict resolution, or an uncached page.
- In the same Chromium environment and using the same demo records, the invoice and one prescription were rendered before and after the reskin. The prescription was rendered in each of the ten available instruction languages. The rasterized pages and extracted text matched the pre-reskin baseline for these samples after restoring print-only theme tokens. The invoice and English prescription also matched in a dark-theme comparison.
  **Superseded in 1.71.0:** that match was produced with the dark tokens re-declared inside `@media print`, which is why
  it held — the documents are drawn in fixed hex and ignored them. What the override did reach was the text that reads
  the tokens, which came out near-white on white paper (a prescription's dose column at 2.6:1). The dark print palette
  and the black print canvas are gone; a dark-theme print now matches the light-theme print because there is only one
  print theme. See `DESIGN-REVIEW.md` §7 and `tests/print-theme.test.mjs`. A token issued to a fixed-time fictional patient matched the pre-reskin token-slip output. The sample prescription fit on one page in each language without scroll overflow.
- Additional multi-page print comparison used the same fictional demo snapshot in both production builds in Chromium at 1440 × 900, A4 PDF with print backgrounds. A nine-medicine prescription generated two pages and a 25-medicine prescription generated three pages in each of the ten instruction languages. Every numbered page and all fictional medicine rows were present in the extracted text; the measured page boxes had no DOM scroll overflow or browser page errors. All 20 PDFs matched the baseline in extracted text and raster pixels. A separate 30-line fictional invoice produced two pages, retained all service rows and the repeated table heading, and also matched baseline text and pixels. Print media was selected and `document.fonts.ready` awaited before capturing: a premature capture produced a transient font-glyph difference. These tests compare rendering, not medical content or translations.
- Custom-branding follow-up compared square and wide fictional SVG logos, a purple clinic document colour and a selected violet app accent, in English and Marathi. Moderate-length two-page prescription samples and single-page invoice samples matched baseline text and pixels. A deliberately long 25-row prescription also matched baseline pixels and text, but **failed physical pagination**: three logical sheets fragmented into four PDF pages and page labels did not correspond to the physical pages. See [`PRINT-LAYOUT-FINDING.md`](PRINT-LAYOUT-FINDING.md) for reproduction, safety note and proposed acceptance criteria. A separate prescription-only print-layout repair was subsequently approved and implemented; clinical, cross-browser and printer review remain open.
- The comparison is **not exhaustive**: it does not cover all patient records, long free-text fields, branding or accent combinations, printer drivers, other browsers or fonts. It does not verify medical translations or guarantee that content never overlaps or clips. The three paper defects this paragraph named were **not** all addressed by that later work, and 1.72.0 measured the difference: the token slip's header no longer collides at any clinic-name length and now has a box-model test (`tests/token-slip-layout.test.mjs`); crowded invoice totals were real — an amount could break between "₹1,23,45" and "6.00" — and cannot now; the grey paper area was the workspace's screen background painting the print canvas, and the canvas is white. A matching pre-fix baseline was never treated as a clean layout.
- After the approved prescription fix, 67 fictional Chromium PDF cases passed physical-page-number, repeated-identity, marker and page-bounds checks; one extreme case split a single tall medicine row over several pages. The unsupported-browser fallback was simulated. Node 26 verification passed 764 tests, the production build, page/contributing checks and the local security and online strict audit scripts. A separate light/dark invoice comparison (one and 30 lines) remained pixel/text identical to baseline. See [`PRINT-LAYOUT-FINDING.md`](PRINT-LAYOUT-FINDING.md) for repeatable test commands and important limitations. Subsequent headless Firefox and Linux WebKit checks exercised the warning path; a Firefox silent PDF contained only the warning. See the finding for engine versions and limitations. No actual printer, clinician or Safari validation was performed.
- A separate approved token/invoice print repair was exercised with four token text specimens across Chromium, Firefox and Linux WebKit, a Chromium token issue/print/PNG workflow, and 24 Chromium invoice PDFs. Sixteen fictional unpaid/partial-payment UPI QR codes decoded to the expected payee, currency and balance. See [`TOKEN-INVOICE-PRINT-QA.md`](TOKEN-INVOICE-PRINT-QA.md) for reproduction, limitations and the pre-existing name-shortening behavior. No actual printer, payment app or clinical review was performed.
- Follow-up browser coverage checked 24 invoice print-media states each in Playwright Firefox and Linux WebKit. A Firefox-only invoice print font fallback addressed missing or garbled text extraction from the sampled Linux headless Firefox PDFs; four subsequent PDFs retained the sampled rows and amounts, and three sample unpaid/partial QRs decoded correctly. This is not a PDF accessibility certification, an actual Safari test or a physical-print review. See [`TOKEN-INVOICE-PRINT-QA.md`](TOKEN-INVOICE-PRINT-QA.md).
- The user-supplied prescription-pad design was adapted for PDF output while retaining the repaired physical-page counters, browser fallback and existing clinical fields. A 68-case fictional Chromium PDF matrix, 12 cross-engine screen/print-media checks and the invoice regression passed. See [`PRINT-LAYOUT-FINDING.md`](PRINT-LAYOUT-FINDING.md) for the comparison and limitations. No clinician, physical printer, Safari or Edge was tested.
- Three selectable prescription PDF templates share clinical content and pagination safeguards; the selection is a local browser preference. Each passed 68 fictional Chromium PDF cases, and the selector passed 12 Playwright cross-engine screen, keyboard, storage and scoped axe checks. See [`PRINT-LAYOUT-FINDING.md`](PRINT-LAYOUT-FINDING.md); these are not clinical, screen-reader or actual-printer certification.
- Earlier automated accessibility checks covered selected desktop and phone states, light and dark modes, and keyboard navigation. These are not an accessibility certification and do not replace testing with a real screen reader and representative users.
- Follow-up chart accessibility work adds a screen-reader-accessible revenue data table, named visit counts and full dates for the week strip. Chromium accessibility-tree checks covered dashboard and reports at 390 and 1440 pixels in light and dark themes. Mobile axe checks on landing, dashboard, queue, appointments and reports found no WCAG 2/2.1 A/AA violations; keyboard checks covered tabs, validation and nested dialogs at both widths. Node 26 verification passed 762 tests, the production build, page checks, contributing checks and the local security and online strict audit scripts. These checks do not establish how a real screen reader announces the charts or exercise a live database.

## Remaining decisions / work

Practical procedures and safety precautions are in [`REDESIGN-MANUAL-CHECKLIST.md`](REDESIGN-MANUAL-CHECKLIST.md). None of those human or live-project steps has been performed in this pass.

1. A human should test the key flows with NVDA or VoiceOver and report issues. No real screen-reader session was performed in this environment.
2. Test live offline queueing, reconnect and conflict handling in a **scratch** Supabase project with no real patient data. Demo persistence is not evidence of server sync.
3. Independently review the approved prescription, token and invoice repairs with clinical users, target browsers and actual printers before release. Verify sample UPI codes with a real scanner/payment app without making a payment.
4. If desired, expand the screenshot and print matrix to more screen states, roles, branding combinations, long and unusual records, other browsers, and actual printers. Review localized instructions with qualified language and clinical reviewers.
5. Merge and deployment remain separate actions; this branch has not been merged or deployed by this QA pass.

Unsupported marketing claims remain removed or qualified. They should only be restored with owner-provided evidence and applicable conditions.

## Standalone consultation workspace

The consultation editor now uses `/#/app/consultations/new` rather than a modal.
The route requires `consultation:write`; navigation retains only patient and
appointment IDs, rejects missing or mismatched records, and returns to the
originating screen when possible. While this screen is open, changing branch
view and signing out are disabled; return from the workspace first so the
unsaved-changes guard can run. Unsaved notes are not persisted as drafts.

Fictional demo-mode browser checks in `scripts/qa/consultation-workspace.mjs`
cover all five entry points, return navigation, duplicate-name patient
selection, patient changes, unsaved changes, validation and safety
acknowledgements, keyboard save, appointment completion, Save & bill, role
guards and scoped accessibility. Chromium 145 passed at 390px and 1440px.
Firefox 146 passed the earlier full browser suite before the final UI permission
and branch-lock additions; a final rerun passed through invalid-link checks but timed out at the
front-desk route check. Linux WebKit 26 passed entry points, unsaved
navigation and patient switching in an earlier run but did not complete its
full suite. These headless browser checks are not actual Safari or human
accessibility testing. Beforeunload prompt behavior was directly exercised in
Chromium; headless Firefox may suppress native prompts.

Run against a local, **unconfigured demo server only** (uses isolated browser
contexts with fictional data): `MYCLINIC_QA_URL=http://localhost:4173
MYCLINIC_PLAYWRIGHT=/absolute/path/to/playwright/index.mjs
MYCLINIC_AXE_JS=/absolute/path/to/axe.min.js node
scripts/qa/consultation-workspace.mjs`. The optional engine variable is
`MYCLINIC_QA_ENGINE=chromium|firefox|webkit`; axe is optional. Do not point it
at a real clinic or configured Supabase environment.

Limitations: no live Supabase, real device/printer, clinician or screen-reader
review was performed. The existing save sequence creates the consultation,
then completes the appointment and optionally creates an invoice as separate
operations. A failure after the first operation can leave a partially completed
visit; reconcile the chart and invoice before retrying. This change does not
make those pre-existing operations atomic.

## Patient and invoice workspaces

Patient registration/editing and invoice creation/editing now use dedicated
routes instead of modal forms. Patient registration started from a token or
appointment continues that flow with the new patient selected; the prior
in-progress token/appointment values are carried in navigation state. Patient
and invoice editors warn before discarding unsaved changes and disallow branch
switching and sign-out until the user leaves. Missing patient/invoice links and
void-invoice editing fail closed. Doctors cannot open invoice editors.

Invoice editing does not write the recorded payment amount, and rejects a total
below the payment amount visible in the editor. Further payments are collected
separately. This is not an atomic concurrent-payment guarantee: a payment on
another device while an invoice is being edited needs live-system concurrency
validation and reconciliation, especially for status and totals.

Fictional demo-only Chromium checks exercised registration, patient editing,
invoice creation and editing, payment preservation, below-paid validation,
unsaved navigation, token and appointment continuation, invalid IDs, and
owner/doctor/front-desk routes. Scoped axe checks passed on the new forms at
390px. The existing Chromium consultation suite also passed. Run the optional
browser smoke with `MYCLINIC_PLAYWRIGHT=/absolute/path/to/playwright/index.mjs
MYCLINIC_QA_URL=http://localhost:4173 node scripts/qa/record-workspaces.mjs`;
it must be an unconfigured local demo server, never a real clinic. These are not
live Supabase, clinician, real-device or screen-reader validation.

## Appointment, token and patient-history workspaces

New/rescheduled appointments and token issuing now use separate screens. Their
existing patient, doctor and scheduling defaults are carried between entry
points; registration from either editor returns to that editor with its draft
and newly registered patient. Unsaved edits are guarded, including after that
return, and branch switching and sign-out are disabled while editing. The token
screen retains the existing duplicate-token checks, issued slip, print,
download and WhatsApp actions. Post-consultation follow-up booking pre-fills
the visit context and returns to the patient chart.

The old consultations history overlay had no active opener. It has been removed;
a new patient-history screen is linked from consultation rows and patient
charts, and is protected by `consultation:read`. The consultation editor's
inline history remains available without leaving an in-progress note.

Fictional demo-mode Chromium browser checks covered appointment registration
continuation, rejected discard, booking and rescheduling; token registration,
issuing and next patient; history navigation; post-visit follow-up context;
invalid IDs and doctor/front-desk route guards. Scoped axe and overflow checks
passed for all three screens at 390px and 1440px. Run
`MYCLINIC_PLAYWRIGHT=/absolute/path/to/playwright/index.mjs
MYCLINIC_QA_URL=http://localhost:4173 node scripts/qa/visit-workspaces.mjs`
against an unconfigured local demo server only. These checks do not establish
live Supabase behavior, multi-device concurrent token/booking safety, real-device
behavior, clinical review, or screen-reader usability.
