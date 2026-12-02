# Token and invoice print repair QA

**Scope:** Separately approved print-layout changes on `feature/redesign-preclinic`; the earlier pixel-parity requirement no longer applies to these two documents. All test records, UPI details and amounts below are fictional. No live payment, clinical user or physical printer was involved.

## Changes

- The token slip's decorative TOKEN label has its own header line. Variable-width clinic, address, patient, doctor, visit, fee and queue text is fitted within the slip rather than relying on character count alone. Preview, print and downloaded/shared PNG continue to use the same SVG. Text clipping uses grapheme boundaries when the browser supports `Intl.Segmenter`, with a code-point fallback.
- The token fee no longer truncates the formatted amount: the full rupee and paise digits are retained. This changes presentation only; it does not alter the recorded fee or invoice calculations.
- In Firefox invoice print only, a system-font stack replaces the app’s variable fonts. This addresses a reproduced Linux headless Firefox PDF problem in which some visually present invoice text was missing or garbled during text extraction. Other browsers and the screen layout retain their existing fonts. This is not a claim that the resulting PDFs are tagged or fully accessible.
- Printed invoice totals are a vertical ledger. Phone-width print output uses the complete line-item table, including quantity, rate, discount, GST and amount, rather than the compact screen-only line list. Column widths and wrapping allow the sampled large amounts to remain readable. The paper backdrop below the invoice and token footer is white.

## Checks performed

- In headless Chromium 145.0.7632.6, Firefox 146.0.1 and Linux WebKit 26.0, four synthetic token SVG cases used ordinary names, wide letters, Indic text and emoji. Bounding boxes for the variable header, patient, doctor, visit, fee and queue fields stayed inside their intended areas in these samples; the TOKEN label did not overlap the clinic line. The full sample fee was `₹9,99,99,999.99`.
- A Chromium demo workflow registered a fictional patient and issued a token. Its preview and print portal used the same SVG; PNG download was 960 × 1560 and the printed PDF was a single 80 × 170 mm page. The full sample fee was present in the SVG, and the sampled paper background below the slip was white.
- The production build was rechecked with 67 fictional prescription PDFs after the shared stylesheet change; pagination, repeated identity, row markers and page bounds passed the existing checker.
- Chromium printed 24 fictional invoices: one or 30 service rows; paid, partial and unpaid; light/dark; 390/1440-pixel browser viewports. The production-build test checked separate totals, all service markers and full sampled monetary values, the complete printed table, page text bounds and a white backdrop sample. The 30-row samples produced two pages. The rate/amount for the sampled long figure remained on one line.
- In Playwright Firefox 146.0.1 and Linux WebKit 26.0, print-media DOM checks covered the same 24 invoice combinations per engine: the complete row count and appropriate QR were present, totals were separate, and there were no page errors. These are layout-tree checks, **not** printed PDFs or actual Safari.
- Linux headless Firefox’s silent Save to PDF was additionally exercised through the invoice print button for four sample combinations: one/30 rows, two viewport/theme combinations, and paid/partial/unpaid. After the font fallback, PyMuPDF extracted all sampled row markers, invoice IDs and formatted amounts; page-bound and paper-background samples passed. The two 30-row invoices were two pages. OpenCV decoded all three unpaid/partial sample QRs with the correct fictional payee, currency and balance. The pre-fix variable-font PDFs had missing or garbled extracted text even where the raster appeared legible. The fallback was tested on this Linux environment only; PDF search, copying, reading order, tagging and screen-reader usability still require independent platform review.
- OpenCV decoded all 16 partial/unpaid sample UPI QR codes from the PDFs and checked the fictional payee, INR currency and balance amount against each invoice. This does not test a real payment app, scanner, bank or payment transaction.
- Automated checks cannot guarantee legibility, absence of overlap or content retention for every record, browser, font, page size or printer. Token clinic and patient names remain shortened after 26 graphemes (doctor after 24) by the pre-existing model; a code-point fallback applies when grapheme segmentation is unavailable. Long text may be compressed to fit, so review the actual output for legibility and identity. Actual printer, scanner, clinical and representative browser review remain necessary before release.

## Repeat the optional automated checks

Use an unconfigured demo server on loopback and disposable contexts, never real clinic data. These test tools are installed outside the app and are not production dependencies. With Node 26 and Python 3:

```bash
npm install --prefix /tmp/myclinic-print-tools playwright@1.58.2
/tmp/myclinic-print-tools/node_modules/.bin/playwright install chromium firefox webkit
python3 -m pip install --target /tmp/myclinic-print-python pymupdf
# Start the unconfigured demo app separately: npm run dev
MYCLINIC_PLAYWRIGHT=/tmp/myclinic-print-tools/node_modules/playwright/index.mjs node scripts/qa/token-invoice-print.mjs
PYTHONPATH=/tmp/myclinic-print-python python3 scripts/qa/token-invoice-print-check.py
# Optional QR verification: install OpenCV and NumPy in the test environment first.
PYTHONPATH=/tmp/myclinic-print-python python3 scripts/qa/token-invoice-print-check.py --qr

# Firefox/WebKit print-media matrix plus four Firefox silent PDFs:
MYCLINIC_PLAYWRIGHT=/tmp/myclinic-print-tools/node_modules/playwright/index.mjs node scripts/qa/invoice-browser.mjs
MYCLINIC_QA_OUTPUT=/tmp/myclinic-firefox-invoices PYTHONPATH=/tmp/myclinic-print-python python3 scripts/qa/token-invoice-print-check.py --invoices-only --qr
```

System libraries may be required for Firefox and WebKit. The Firefox silent-PDF procedure uses Linux Firefox preferences and may not work unchanged on other systems; it does not exercise the normal print dialog. The script defaults to `http://localhost:5173`, rejects non-loopback URLs and checks that the seed workspace is demo mode. Set `MYCLINIC_QA_URL` for a different local HTTP origin and `MYCLINIC_QA_OUTPUT` for a disposable output directory. The generated PDFs and PNG contain fictional data. PDF text and bounding-box assertions are not a substitute for visually checking each sheet.
