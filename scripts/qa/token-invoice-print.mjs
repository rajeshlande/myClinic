// Optional fictional-data print regression. See docs/TOKEN-INVOICE-PRINT-QA.md.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  tokenSlipModel,
  tokenSlipSvg,
  tokenSlipDataUrl,
} from '../../src/lib/token-slip.mjs';
import { formatMoney } from '../../src/lib/money.mjs';

const moduleName = process.env.MYCLINIC_PLAYWRIGHT
  ? pathToFileURL(path.resolve(process.env.MYCLINIC_PLAYWRIGHT)).href
  : 'playwright';
const { chromium, firefox, webkit } = await import(moduleName);
const base = new URL(process.env.MYCLINIC_QA_URL || 'http://localhost:5173');
if (
  !['localhost', '127.0.0.1', '[::1]'].includes(base.hostname) ||
  base.protocol !== 'http:'
)
  throw new Error('Use an unconfigured demo server on loopback only.');
const out =
  process.env.MYCLINIC_QA_OUTPUT ||
  path.join(os.tmpdir(), 'myclinic-token-invoice-qa');
fs.mkdirSync(out, { recursive: true });

// SVG is the same source for token preview, print and downloaded PNG.
const specimens = [
  [
    'normal',
    'Sunrise Multispecialty OPD',
    'Fictional Patient',
    'Doctor Example',
    'Simple address',
  ],
  ['wide', 'W'.repeat(26), 'W'.repeat(26), 'W'.repeat(24), 'W'.repeat(46)],
  [
    'indic',
    'स्वास्थ्य सेवा क्लिनिक चिकित्सालय',
    'स्वतंत्रता विश्वनाथ शृंगारपुरे',
    'डॉ. आनंद महादेवराव',
    'महाराष्ट्र मुंबई ठाणे'.repeat(3),
  ],
  ['symbols', '🏥'.repeat(30), '🧑'.repeat(30), '★'.repeat(24), '@'.repeat(46)],
];
for (const [engineName, engine] of Object.entries({
  chromium,
  firefox,
  webkit,
})) {
  const browser = await engine.launch();
  const page = await browser.newPage({
    viewport: { width: 640, height: 1040 },
  });
  for (const [kind, clinic, patient, doctor, address] of specimens) {
    const model = tokenSlipModel({
      clinic: { name: clinic, address },
      patient: { full_name: patient, code: 'W'.repeat(16) },
      doctor: { full_name: doctor },
      appointment: {
        token_no: 999,
        scheduled_on: '2026-12-02',
        scheduled_at: '10:30',
        kind: 'W'.repeat(22),
      },
      feePaise: 9999999999,
      ahead: 20000,
      etaMinutes: 20000,
    });
    assert.equal(model.feeLabel, '₹9,99,99,999.99');
    assert.doesNotThrow(() => tokenSlipDataUrl(model));
    await page.setContent(tokenSlipSvg(model));
    await page.evaluate(() => document.fonts.ready);
    const boxes = await page.locator('text').evaluateAll((nodes) =>
      nodes.map((node) => {
        const r = node.getBBox();
        return {
          text: node.textContent,
          left: r.x,
          right: r.x + r.width,
          top: r.y,
          bottom: r.y + r.height,
        };
      }),
    );
    const find = (text) => {
      const box = boxes.find((b) => b.text === text);
      assert.ok(box, `${engineName}/${kind}: missing ${text}`);
      return box;
    };
    const within = (text, left, right) => {
      const b = find(text);
      assert.ok(
        b.left >= left - 4 && b.right <= right + 4,
        `${engineName}/${kind}: ${text} escapes its box`,
      );
    };
    within(model.clinicName, 80, 300);
    within(model.clinicLine, 80, 300);
    within(model.patientName, 20, 300);
    within(model.doctorName, 90, 300);
    within(model.visitKind, 90, 300);
    within(model.feeLabel, 90, 300);
    within(model.queueLabel, 32, 288);
    assert.ok(
      find('TOKEN').top > find(model.clinicLine).bottom,
      `${engineName}/${kind}: header overlaps`,
    );
    assert.ok(
      find(model.token).right < find(model.timeLabel).left,
      `${engineName}/${kind}: token overlaps time`,
    );
    console.log(`${engineName} ${browser.version()} · token ${kind} · PASS`);
  }
  await browser.close();
}

const browser = await chromium.launch();
const initial = await browser.newPage();
await initial.goto(`${base.origin}/#/app/dashboard`, {
  waitUntil: 'networkidle',
});
const seed = await initial.evaluate(() =>
  JSON.parse(localStorage.getItem('myclinic.demo.v1')),
);
await initial.close();
assert.equal(
  seed?.mode,
  'demo',
  'Start an unconfigured demo server; never use live clinic data.',
);
seed.clinic.upi_id = 'fictional@upi';
seed.clinic.upi_qr_on_invoices = true;
for (const count of [1, 30]) {
  for (const status of ['paid', 'partial', 'unpaid']) {
    const invoice = structuredClone(seed.invoices[0]);
    invoice.id = `qa-invoice-${count}-${status}`;
    invoice.number = `QA-${count}-${status.toUpperCase()}`;
    invoice.lines = Array.from({ length: count }, (_, i) => ({
      name: `Fictional Service ${String(i + 1).padStart(2, '0')}`,
      category: 'Sample',
      qty: 1,
      rate_paise: Math.floor(1234567890 / count),
      discount: 0,
      tax_rate: 0,
      total: Math.floor(1234567890 / count),
    }));
    invoice.subtotal_paise = invoice.lines.reduce(
      (sum, line) => sum + line.total,
      0,
    );
    invoice.discount_paise = 12345;
    invoice.tax_paise = 50000;
    invoice.total_paise =
      invoice.subtotal_paise - invoice.discount_paise + invoice.tax_paise;
    invoice.paid_paise =
      status === 'paid'
        ? invoice.total_paise
        : status === 'partial'
          ? 20000000
          : 0;
    invoice.status = status;
    invoice.method = 'cash';
    seed.invoices.unshift(invoice);
  }
}
const manifest = [];
for (const theme of ['light', 'dark']) {
  for (const width of [390, 1440]) {
    const context = await browser.newContext({
      viewport: { width, height: 900 },
      colorScheme: theme,
    });
    await context.addInitScript(
      ([state, selectedTheme]) => {
        localStorage.setItem('myclinic.demo.v1', JSON.stringify(state));
        localStorage.setItem('myclinic.theme', selectedTheme);
      },
      [seed, theme],
    );
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    for (const count of [1, 30]) {
      for (const status of ['paid', 'partial', 'unpaid']) {
        await page.emulateMedia({ media: 'screen' });
        await page.goto(
          `${base.origin}/#/invoice/qa-invoice-${count}-${status}`,
          { waitUntil: 'networkidle' },
        );
        await page.locator('.invoice-sheet').waitFor();
        await page.emulateMedia({ media: 'print' });
        await page.evaluate(() => document.fonts.ready);
        assert.equal(await page.locator('.doc-table-wrap').isVisible(), true);
        assert.equal(await page.locator('.doc-lines').isVisible(), false);
        assert.equal(
          await page.locator('.inv-upi-code').count(),
          status === 'paid' ? 0 : 1,
        );
        const rows = await page.locator('.inv-total-row').evaluateAll((nodes) =>
          nodes.map((node) => {
            const r = node.getBoundingClientRect();
            return {
              top: r.top,
              bottom: r.bottom,
              children: [...node.children].map((child) => {
                const b = child.getBoundingClientRect();
                return {
                  left: b.left,
                  right: b.right,
                  top: b.top,
                  bottom: b.bottom,
                };
              }),
            };
          }),
        );
        for (let i = 1; i < rows.length; i++)
          assert.ok(
            rows[i].top >= rows[i - 1].bottom - 0.1,
            'totals overlap vertically',
          );
        for (const row of rows)
          if (row.children[1].top < row.children[0].bottom - 1)
            assert.ok(
              row.children[0].right <= row.children[1].left + 1,
              'total label overlaps amount',
            );
        const invoice = seed.invoices.find(
          (item) => item.id === `qa-invoice-${count}-${status}`,
        );
        const file = `${width}-${theme}-${count}-${status}.pdf`;
        await page.pdf({
          path: path.join(out, file),
          format: 'A4',
          printBackground: true,
        });
        manifest.push({
          file,
          count,
          status,
          invoice: invoice.number,
          lineAmount: formatMoney(invoice.lines[0].total),
          amounts: [
            invoice.subtotal_paise,
            invoice.discount_paise,
            invoice.tax_paise,
            invoice.total_paise,
            invoice.paid_paise,
            invoice.total_paise - invoice.paid_paise,
          ].map((amount) => formatMoney(amount)),
        });
        console.log(`Invoice ${file} · PASS`);
      }
    }
    assert.deepEqual(errors, []);
    await context.close();
  }
}

// Issue a fictional token through the real demo UI and verify all output paths.
seed.clinic.name = 'Sunrise Multispecialty OPD';
seed.staff.forEach((staff) => {
  if (staff.role !== 'frontdesk') staff.fee_paise = 9999999999;
});
const context = await browser.newContext({
  viewport: { width: 1440, height: 900 },
});
await context.addInitScript(
  (state) => { if (!localStorage.getItem('myclinic.demo.v1')) localStorage.setItem('myclinic.demo.v1', JSON.stringify(state)); },
  seed,
);
const page = await context.newPage();
const errors = [];
page.on('pageerror', (error) => errors.push(error.message));
await page.goto(`${base.origin}/#/app/queue`, { waitUntil: 'networkidle' });
await page
  .locator('.hero-actions')
  .getByRole('button', { name: 'Issue token' })
  .click();
await page.getByRole('heading', { name: 'Issue a token' }).waitFor();
await page.getByRole('button', { name: /register a new patient/i }).click();
await page.getByRole('heading', { name: 'Register a patient' }).waitFor();
const patientForm = page.locator('.consultation-workspace');
await patientForm.getByLabel('Full name *').fill('Fictional Test Patient');
await patientForm.getByLabel('Mobile number').fill('9876501234');
await patientForm
  .getByRole('button', { name: 'Register patient', exact: true })
  .click();
await page.getByRole('heading', { name: 'Issue a token' }).waitFor();
await page.getByRole('button', { name: /^Issue T-/ }).click();
await page.getByRole('heading', { name: 'Token issued' }).waitFor();
const preview = await page
  .locator('.token-slip-preview img')
  .first()
  .getAttribute('src');
assert.equal(
  preview,
  await page.locator('.token-slip-print img').getAttribute('src'),
);
assert.ok(
  decodeURIComponent(preview.split(',')[1]).includes('₹9,99,99,999.99'),
);
const downloaded = page.waitForEvent('download');
await page.getByRole('button', { name: 'Download slip image' }).click();
await (await downloaded).saveAs(path.join(out, 'token.png'));
await page.evaluate(() => {
  window.print = () => {};
});
await page.getByRole('button', { name: 'Print slip' }).click();
assert.equal(
  await page.evaluate(() => document.body.dataset.tokenPrint),
  'true',
);
await page.emulateMedia({ media: 'print' });
await page.pdf({
  path: path.join(out, 'token.pdf'),
  preferCSSPageSize: true,
  printBackground: true,
});
assert.deepEqual(errors, []);
await context.close();
await browser.close();
fs.writeFileSync(
  path.join(out, 'manifest.json'),
  JSON.stringify(manifest, null, 2),
);
console.log(
  `Generated ${manifest.length} invoice PDFs, token PDF and PNG in ${out}`,
);
