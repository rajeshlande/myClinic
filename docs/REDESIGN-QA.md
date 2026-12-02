# Reskin QA and outstanding release checks

**Date:** 2 December 2026

**Scope:** approved Option A (reskin only), clinic teal default. Comparison baseline: commit `8953d43`; reskin and follow-up branch: `feature/redesign-preclinic`. The Option B dashboard recomposition was not approved and is not part of this work.

## Completed checks

- All 38 previously tracked images in `screenshots/` were recaptured from the production preview using fictional demo data. Desktop captures use 1440 × 1000; phone captures use 390 × 844. This refresh covers the existing curated screenshot set, **not** every screen, role, state, and viewport combination. The offline captures use the local demo, not a connected clinic or a real sync queue. Git history retains the earlier images.
- A production-build service worker was installed and given control after an online reload. Dashboard, queue, appointments, patients and reports were each visited while online and then loaded offline. A fictional patient created offline in demo mode persisted after reload and reconnect. This does **not** test a live Supabase outbox, conflict resolution, or an uncached page.
- In the same Chromium environment and using the same demo records, the invoice and one prescription were rendered before and after the reskin. The prescription was rendered in each of the ten available instruction languages. The rasterized pages and extracted text matched the pre-reskin baseline for these samples after restoring print-only theme tokens. The invoice and English prescription also matched in a dark-theme comparison. A token issued to a fixed-time fictional patient matched the pre-reskin token-slip output. The sample prescription fit on one page in each language without scroll overflow.
- Additional multi-page print comparison used the same fictional demo snapshot in both production builds in Chromium at 1440 × 900, A4 PDF with print backgrounds. A nine-medicine prescription generated two pages and a 25-medicine prescription generated three pages in each of the ten instruction languages. Every numbered page and all fictional medicine rows were present in the extracted text; the measured page boxes had no DOM scroll overflow or browser page errors. All 20 PDFs matched the baseline in extracted text and raster pixels. A separate 30-line fictional invoice produced two pages, retained all service rows and the repeated table heading, and also matched baseline text and pixels. Print media was selected and `document.fonts.ready` awaited before capturing: a premature capture produced a transient font-glyph difference. These tests compare rendering, not medical content or translations.
- The comparison is **not exhaustive**: it does not cover all patient records, long free-text fields, custom branding, accents, printer drivers, other browsers or fonts. It does not verify medical translations or guarantee that content never overlaps or clips. The pre-existing token-slip header overlap with a long clinic name, crowded invoice totals, and grey area below the document footer remain outside this reskin-only work; the matching baseline has not been silently treated as a clean layout.
- Earlier automated accessibility checks covered selected desktop and phone states, light and dark modes, and keyboard navigation. These are not an accessibility certification and do not replace testing with a real screen reader and representative users.
- Follow-up chart accessibility work adds a screen-reader-accessible revenue data table, named visit counts and full dates for the week strip. Chromium accessibility-tree checks covered dashboard and reports at 390 and 1440 pixels in light and dark themes. Mobile axe checks on landing, dashboard, queue, appointments and reports found no WCAG 2/2.1 A/AA violations; keyboard checks covered tabs, validation and nested dialogs at both widths. Node 26 verification passed 762 tests, the production build, page checks, contributing checks and the local security and online strict audit scripts. These checks do not establish how a real screen reader announces the charts or exercise a live database.

## Remaining decisions / work

Practical procedures and safety precautions are in [`REDESIGN-MANUAL-CHECKLIST.md`](REDESIGN-MANUAL-CHECKLIST.md). None of those human or live-project steps has been performed in this pass.

1. A human should test the key flows with NVDA or VoiceOver and report issues. No real screen-reader session was performed in this environment.
2. Test live offline queueing, reconnect and conflict handling in a **scratch** Supabase project with no real patient data. Demo persistence is not evidence of server sync.
3. If the team wants the pre-existing print-layout defects corrected, approve a separate print-layout change; changing those documents would no longer be pixel-identical to the baseline.
4. If desired, expand the screenshot and print matrix to more screen states, roles, accents, long and unusual records, and actual printers. Review localized instructions with qualified language and clinical reviewers.
5. Merge and deployment remain separate actions; this branch has not been merged or deployed by this QA pass.

Unsupported marketing claims remain removed or qualified. They should only be restored with owner-provided evidence and applicable conditions.
