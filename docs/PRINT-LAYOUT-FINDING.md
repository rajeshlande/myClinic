# Prescription print pagination: long-content finding

**Status:** Fix implemented after explicit approval; independent clinical and printer/browser validation remain open. **Observed:** 2 December 2026. **Baseline:** `8953d43`; the documented pre-fix result was recorded at `8b31c38` on `feature/redesign-preclinic`.

## Finding

Before the repair, a deliberately demanding, fictional prescription with 25 medicine rows, long wrapped medicine names and notes, a long complaint and a long advice section produced **four physical A4 PDF pages**, although the application generated and labelled **three logical sheets**. On the first physical PDF page no page-number footer appeared; the next physical pages contained page labels from adjacent logical sheets. This was observed in Chromium for English and Marathi, with both square and wide fictional logos. The same behavior and raster output occurred at the pre-reskin baseline, so this is not a newly introduced reskin regression.

All 25 medicine names and the end markers for the complaint and advice were present in extracted PDF text in this particular test. **That does not establish that the layout is safe or readable for other records.** Page identity and ordering matter for clinical documents: matching the old output does not make this acceptable. The repaired output must still be reviewed in the actual print preview and on every physical page before any clinical use; clinical and printer validation remain open.

The pre-fix app paginated printed pages by medicine row count (`src/lib/paginate.mjs`) rather than measured content height. The test's generated sheet elements had a fixed height of about 1,020 CSS pixels, while their scroll heights ranged from about 1,358 to 1,857 pixels. Font, browser and record content can affect the threshold.

## Reproduce safely

Use a **disposable browser profile**, the unconfigured **demo build**, and fictional data only. Do not perform this on a real clinic or with real patient data. The snippet replaces the demo workspace snapshot in that browser profile. It does not submit to Supabase, but it does overwrite that profile's local demo state. Load Dashboard once first so the demo snapshot exists. In the browser developer console, run:

```js
const key = 'myclinic.demo.v1';
const state = JSON.parse(localStorage.getItem(key));
if (!state || state.mode !== 'demo' || !state.consultations?.length) {
  throw new Error('Open the unconfigured demo dashboard in a disposable profile first.');
}
const rx = structuredClone(state.consultations[0]);
rx.id = 'qa-long-rx';
rx.rx_number = 'TEST-STRESS';
rx.complaint = 'Fictional assessment notes, with additional details for pagination. '.repeat(15) + 'END-COMPLAINT';
rx.advice = 'Fictional advice text for layout testing with deliberately longer sentences. '.repeat(25) + 'END-ADVICE';
rx.prescription = Array.from({ length: 25 }, (_, i) => ({
  drug: `Fictional medicine ${String(i + 1).padStart(2, '0')} with extended multiword descriptive text for wrapping`,
  salt: 'Example compound with an extended descriptive generic name',
  form: 'tablet', dose: '1 tablet', frequency: 'Twice a day',
  duration: '5 days', instructions: 'After food',
  notes: 'Fictional note for print layout and wrapping checks.',
}));
const logo = '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><rect width="100" height="100" fill="#6840b4"/><circle cx="50" cy="50" r="32" fill="white"/></svg>';
state.clinic.name = 'Fictional Clinic';
state.clinic.brand_color = '#6840b4';
state.clinic.logo_square_url = `data:image/svg+xml,${encodeURIComponent(logo)}`;
state.clinic.logo_wide_url = null;
state.clinic.logo_on_documents = true;
state.consultations.unshift(rx);
localStorage.setItem(key, JSON.stringify(state));
location.hash = '#/prescription/qa-long-rx';
location.reload();
```

In Chromium, choose English or Marathi, open **Print / PDF**, select A4, turn off browser-generated headers and footers, and inspect the physical page count, page labels and repeated identity. Allow fonts to load. Before the fix, the test produced four physical pages with wrong labels; after the fix in the tested Chromium environment, it produced six pages correctly numbered one through six. Exact fragmentation may differ by environment. Record browser, OS, printer/PDF settings, screenshots and whether content or page identity is lost; use no real data. Dispose of the test profile when finished.

## Implemented repair and evidence

- Screen row groups are labelled **sections**, not physical pages. Printed content flows by available space instead of forcing those groups into fixed-height sheets. A repeating print-table header includes clinic, patient name and ID, prescription reference and date; the print page margin carries the browser's physical page counter. The final document footer remains after the last content. Print output intentionally no longer has strict pre-reskin pixel parity.
- A CSS parser feature check disables the Print / PDF button when the required margin rules cannot be parsed. A browser-level print shortcut in that condition prints a warning rather than the prescription. This is a conservative fallback; parser detection does **not** prove a browser or printer rendered the counters correctly. Turn off browser-generated headers and footers in the print dialog: in a Chromium test they added the document URL and an extra page count. The document’s own page counter remains. Always inspect the actual print preview and all physical pages.
- On one Chromium/Linux environment, 67 fictional production-build PDF cases were checked: zero, one, nine and 25 medicines; no logo, square logo and wide logo; the nine- and 25-row samples in all ten instruction languages; plus an exceptionally tall single row and unbroken word. The checker verified physical numbering and patient/document identity on every page, medicine markers, selected long-text markers/counts, and extracted-word page bounds. The former failure reproduced as six correctly numbered physical pages. A simulated unsupported parser produced the warning rather than the prescription. Screen axe and horizontal-overflow checks passed at 390 and 1440 pixels in light and dark for the sampled prescription. A separate one- and 30-line invoice in light/dark matched baseline pixels and text.
- Follow-up headless Linux testing exercised Chromium 145.0.7632.6, Firefox 146.0.1 and Playwright WebKit 26.0 at 390 and 1440 pixels in light and dark. Chromium enabled printing; Firefox and this WebKit build showed the conservative unsupported warning, hid prescription content in print media and disabled the print button. Axe found no WCAG 2/2.1 A/AA violations in the sampled screen states. A Firefox silent Save to PDF run produced a one-page warning without prescription content. For WebKit, only print-media visibility was inspected; an actual WebKit PDF or print dialog was not tested. Playwright's Linux WebKit is **not** a test of Safari on macOS or iOS.
- These are **not** clinical, translation, actual-printer or cross-browser certification. Safari, Edge, real print dialogs and physical printers were not tested. The parser check is deliberately conservative and may reject a browser that could otherwise print correctly. Extreme header or field content, different fonts and paper settings may behave differently. Clinical review and representative device/printer validation are required before release. Continue to inspect every page; do not use an output with missing content or identity.

## Prescription-pad PDF adaptation

The supplied `PrescriptionView (1).jsx` was compared with the current view and its **PDF styling** was adapted: a clinic-colour top bar, doctor on the left, clinic details/logo on the right, underlined patient fields, ruled medicine rows and a larger ℞. The normal on-screen prescription view is retained. Actual configured document logos and clinic details are used, with no invented clinic opening hours.

The uploaded version was **not** substituted wholesale. It paginates by row count and labels logical sheets as physical pages, removes the unsupported-browser guard, omits some clinical/identity content including medicine notes and schedule, and inserts 14 blank ruled lines. The adaptation keeps existing complaint and diagnosis, allergy, vitals, medicine notes, dose/pattern/quantity, directions and language fallback, investigations, advice, follow-up and signature, while preserving the repaired physical pagination and repeated identity. Decorative blank lines were omitted because they can add misleading extra physical pages. The changes are presentation-only; clinical content and records are not altered.

Production-build Chromium regression generated **68 fictional PDF cases**: the original 67-case matrix plus a long doctor/clinic/address and wide-logo case in dark theme at a phone viewport. The checker verified page numbers and repeated identity, medicine and long-text markers, sampled allergy, diagnosis, notes, schedule, dose, quantity, investigation and follow-up, and text page bounds. Logo on/off and square/wide cases were checked in the DOM; the long-header block positions did not overlap. Twelve cross-engine screen/print-media checks retained Chromium support and Firefox/Linux WebKit warning behavior. A 24-case Chromium invoice matrix and 16 fictional QR decodes also passed after the CSS change. These checks do not establish clinical safety, translated medical accuracy, complete visual legibility or actual printer performance. The fallback and print-preview instructions remain in force.

## Selectable prescription PDF templates

The prescription screen now offers **Clinic pad**, **Clean** and **Classic** as print/PDF presentation choices. They share the same clinical content and the same physical-page identity, counter and unsupported-browser guard. The screen prescription remains unchanged; open the browser print preview to see the selected design. Clinic pad remains the default. The selected template identifier (not patient data) is remembered in browser local storage when available; it is a device/browser preference, not a clinic-wide setting, and may reset when browser data is cleared or storage is blocked.

In one Chromium/Linux production-build environment, each template passed 68 fictional PDF cases (204 PDFs total), including all ten instruction languages in multi-page cases, no/square/wide logos, long notes/advice, a seven-page extreme row and a long dark-theme header. The checker inspected sampled medicine and clinical detail markers, physical page numbers and patient/document identity, page text bounds and the unsupported-browser warning. Content is shared, but these samples do not establish clinical correctness or comprehensive visual legibility. The selector, keyboard arrows, remembered preference, blocked-storage fallback, print-warning behavior and scoped axe checks were exercised in 12 Playwright Chromium/Firefox/Linux WebKit screen cases at 390/1440 pixels and light/dark. Firefox and Linux WebKit remained on the warning path; this does not validate real Safari, Edge or a printer. Human screen-reader, clinician, translation and physical-printer review remain open.

## Repeat the automated PDF checks

Use an unconfigured demo server on loopback and a disposable browser context, never a clinic with real data. The optional tools below are installed outside the repository and are not application dependencies. With Node 26 and Python 3 available:

```bash
npm install --prefix /tmp/myclinic-print-tools playwright@1.58.2
/tmp/myclinic-print-tools/node_modules/.bin/playwright install chromium
python3 -m pip install --target /tmp/myclinic-print-python pymupdf
# In another terminal, start the unconfigured demo app: npm run dev
MYCLINIC_PLAYWRIGHT=/tmp/myclinic-print-tools/node_modules/playwright/index.mjs node scripts/qa/prescription-print.mjs
PYTHONPATH=/tmp/myclinic-print-python python3 scripts/qa/prescription-print-check.py
# Optional cross-engine screen and print-media checks; install system libraries as needed
/tmp/myclinic-print-tools/node_modules/.bin/playwright install firefox webkit
MYCLINIC_PLAYWRIGHT=/tmp/myclinic-print-tools/node_modules/playwright/index.mjs node scripts/qa/prescription-browser.mjs
```

Set `MYCLINIC_QA_TEMPLATE=pad`, `clean` or `classic` to run the PDF matrix for a selected template; set a separate `MYCLINIC_QA_OUTPUT` directory for each run. `scripts/qa/prescription-templates-browser.mjs` exercises the selector; pass `MYCLINIC_AXE_JS` as a path to an externally installed `axe.min.js` to enable its optional scoped axe scan. The browser script defaults to `http://localhost:5173`, rejects non-loopback URLs, and verifies that its snapshot is demo mode. Optionally set `MYCLINIC_QA_URL` to another loopback HTTP origin and `MYCLINIC_QA_OUTPUT` to a disposable directory. It writes fictional PDFs and a manifest to the output directory. The PDF checks compare extracted text and geometry, not medical meaning or visual overlap; review selected pages visually as well. The cross-engine script checks the observed support states and fails if Firefox or WebKit begins passing the parser probe, so that physical PDF output can be reviewed before changing the expectation. It does not generate Firefox or WebKit PDFs.

## Acceptance criteria for release review

- All medicine rows, patient identity, relevant instructions and signature/follow-up content remain visible and in order, without overlapping or clipping, for long and short records.
- Each physical page carries correct patient/document identity and an accurate physical page number and total. The test must inspect actual generated pages, not just the DOM's logical page labels.
- Cover long complaints, long advice, long drug names and notes, localization, and square/wide/no-logo cases; include regular single- and multi-page records and actual printer/browser checks.
- Preserve clinical content and transactional behavior. Have clinical and language reviewers assess representative output. Changing pagination or document layout breaks strict pixel parity and requires explicit scope approval.
