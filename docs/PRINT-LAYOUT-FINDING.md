# Prescription print pagination: long-content finding

**Status:** Open, pre-existing; not fixed in the reskin-only scope. **Observed:** 2 December 2026. **Baseline:** `8953d43`; branch under review: `feature/redesign-preclinic` at `8b31c38`.

## Finding

A deliberately demanding, fictional prescription with 25 medicine rows, long wrapped medicine names and notes, a long complaint and a long advice section produced **four physical A4 PDF pages**, although the application generated and labelled **three logical sheets**. On the first physical PDF page no page-number footer appeared; the next physical pages contained page labels from adjacent logical sheets. This was observed in Chromium for English and Marathi, with both square and wide fictional logos. The same behavior and raster output occurred at the pre-reskin baseline, so this is not a newly introduced reskin regression.

All 25 medicine names and the end markers for the complaint and advice were present in extracted PDF text in this particular test. **That does not establish that the layout is safe or readable for other records.** Page identity and ordering matter for clinical documents: matching the old output does not make this acceptable. Do not rely on page numbering for affected long prescriptions; review the actual print preview and every physical page before any clinical use. Escalate to the product owner for a print-layout fix and clinical review.

The app paginates by medicine row count (`src/lib/paginate.mjs`) rather than measured content height. The test's generated sheet elements had a fixed height of about 1,020 CSS pixels, while their scroll heights ranged from about 1,358 to 1,857 pixels. This is a likely contributor; it is not a complete root-cause analysis or a proposed fix. Font, browser and record content can affect the threshold.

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

In Chromium, choose English or Marathi, open **Print / PDF**, select A4 and inspect physical page count and footer labels. Allow fonts to load. The exact fragmentation may differ by environment. Record browser, OS, printer/PDF settings, screenshots and whether content or page identity is lost; use no real data. Dispose of the test profile when finished.

## Acceptance criteria for separately approved repair

- All medicine rows, patient identity, relevant instructions and signature/follow-up content remain visible and in order, without overlapping or clipping, for long and short records.
- Each physical page carries correct patient/document identity and an accurate physical page number and total. The test must inspect actual generated pages, not just the DOM's logical page labels.
- Cover long complaints, long advice, long drug names and notes, localization, and square/wide/no-logo cases; include regular single- and multi-page records and actual printer/browser checks.
- Preserve clinical content and transactional behavior. Have clinical and language reviewers assess representative output. Changing pagination or document layout breaks strict pixel parity and requires explicit scope approval.
