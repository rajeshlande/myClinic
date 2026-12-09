import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
const read = (p) => readFile(new URL(`../${p}`, import.meta.url), 'utf8');

test('invoice uses recorded values, a repeated identity and an explicitly fictional demo print', async () => {
  const view = await read('src/pages/InvoiceView.jsx');
  assert.match(view, /PrintIdentity clinic=\{clinic\}/);
  assert.match(view, /DEMO · NOT SERVER-CONFIRMED · NOT FOR PAYMENT/);
  assert.match(view, /CACHED \/ OFFLINE COPY · VERIFY BEFORE PAYMENT/);
  assert.match(view, /store\.mode !== 'demo' && !needsVerification && !isVoid && !isDraft && !settled/);
  for (const field of ['subtotal_paise','discount_paise','tax_paise','total_paise','paid_paise']) assert.ok(view.includes(`invoice.${field}`), field);
  assert.match(view, /amountInWords\(invoice\.total_paise\)/);
  // 1.54.0 put drafts on the same stamp line, so the check follows the variable, not the property path.
  assert.match(view, /isVoid \? 'Void' : isDraft \? 'Draft'/);
  assert.match(view, /No balance due/);
  assert.doesNotMatch(view, /Bank Name|Due Date|CGST|SGST|Recurring Invoice/);
});

test('printouts identify the selected scope and retain readable data in dark mode', async () => {
  const [chrome, report, chart, prescription, css] = await Promise.all(['src/components/DocumentChrome.jsx','src/pages/Reports.jsx','src/pages/PatientDetail.jsx','src/pages/PrescriptionView.jsx','src/styles.css'].map(read));
  for (const view of [report, chart]) { assert.match(view,/PrintIdentity/);assert.match(view,/WorkspacePrintHeader/);assert.match(view,/DocumentFooter/); }
  assert.match(chart,/Only the displayed chart section is included/);
  assert.match(report,/branchScopeLabel/);assert.match(report,/scopedDoctorLabel/);
  assert.match(prescription,/DEMO · NOT FOR CLINICAL USE/);
  assert.match(chrome,/logoOnDocuments\(clinic\)/);
  assert.match(css,/\.workspace-print-flow > thead \{ display: table-header-group/);
  assert.match(css,/\.patient-chart-print button\.li-main \{ display: block !important/);
  assert.match(css,/\.workspace-print-document \{[\s\S]*?--surface: #fff/);
});
