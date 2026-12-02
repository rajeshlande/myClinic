// Optional fictional invoice browser/Firefox PDF checks. See docs/TOKEN-INVOICE-PRINT-QA.md.
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';
import { formatMoney } from '../../src/lib/money.mjs';

const playwrightModule = process.env.MYCLINIC_PLAYWRIGHT
  ? pathToFileURL(path.resolve(process.env.MYCLINIC_PLAYWRIGHT)).href
  : 'playwright';
const { chromium, firefox, webkit } = await import(playwrightModule);
const base = new URL(process.env.MYCLINIC_QA_URL || 'http://localhost:5173');
if (
  base.protocol !== 'http:' ||
  !['localhost', '127.0.0.1', '[::1]'].includes(base.hostname)
)
  throw new Error('Use an unconfigured demo server on loopback only.');
const url = base.origin,
  out = path.resolve(
    process.env.MYCLINIC_QA_OUTPUT || '/tmp/myclinic-firefox-invoices',
  );
fs.mkdirSync(out, { recursive: true });
let b = await chromium.launch(),
  p = await b.newPage();
await p.goto(url + '/#/app/dashboard', { waitUntil: 'networkidle' });
const s = await p.evaluate(() =>
  JSON.parse(localStorage.getItem('myclinic.demo.v1')),
);
assert.equal(
  s?.mode,
  'demo',
  'Start an unconfigured demo server; never use live clinic data.',
);
await b.close();
s.clinic.upi_id = 'fictional@upi';
s.clinic.upi_qr_on_invoices = true;
for (const n of [1, 30])
  for (const status of ['paid', 'partial', 'unpaid']) {
    let inv = structuredClone(s.invoices[0]);
    inv.id = `qa-invoice-${n}-${status}`;
    inv.number = `QA-${n}-${status.toUpperCase()}`;
    inv.lines = Array.from({ length: n }, (_, i) => ({
      name: `Fictional Service ${String(i + 1).padStart(2, '0')}`,
      category: 'Sample',
      qty: 1,
      rate_paise: Math.floor(1234567890 / n),
      discount: 0,
      tax_rate: 0,
      total: Math.floor(1234567890 / n),
    }));
    inv.subtotal_paise = inv.lines.reduce((sum, line) => sum + line.total, 0);
    inv.discount_paise = 12345;
    inv.tax_paise = 50000;
    inv.total_paise = inv.subtotal_paise - inv.discount_paise + inv.tax_paise;
    inv.paid_paise =
      status === 'paid' ? inv.total_paise : status === 'partial' ? 20000000 : 0;
    inv.status = status;
    inv.method = 'cash';
    s.invoices.unshift(inv);
  }
for (const [name, engine] of Object.entries({ firefox, webkit })) {
  b = await engine.launch();
  for (const theme of ['light', 'dark'])
    for (const width of [390, 1440]) {
      const c = await b.newContext({
        viewport: { width, height: 900 },
        colorScheme: theme,
      });
      await c.addInitScript(
        ([state, selectedTheme]) => {
          localStorage.setItem('myclinic.demo.v1', JSON.stringify(state));
          localStorage.setItem('myclinic.theme', selectedTheme);
        },
        [s, theme],
      );
      p = await c.newPage();
      const errors = [];
      p.on('pageerror', (e) => errors.push(e.message));
      for (const n of [1, 30])
        for (const status of ['paid', 'partial', 'unpaid']) {
          await p.emulateMedia({ media: 'screen' });
          await p.goto(`${url}/#/invoice/qa-invoice-${n}-${status}`, {
            waitUntil: 'networkidle',
          });
          await p.locator('.invoice-sheet').waitFor();
          assert.equal(
            await p.locator('html').getAttribute('data-theme'),
            theme,
          );
          await p.emulateMedia({ media: 'print' });
          await p.evaluate(() => document.fonts.ready);
          const font = await p
            .locator('.invoice-sheet')
            .evaluate((el) => getComputedStyle(el).fontFamily);
          assert.equal(
            font.startsWith('Arial'),
            name === 'firefox',
            `${name}: unexpected print font ${font}`,
          );
          assert.equal(await p.locator('.doc-table-wrap').isVisible(), true);
          assert.equal(await p.locator('.doc-lines').isVisible(), false);
          assert.equal(await p.locator('.doc-table tbody tr').count(), n);
          assert.equal(
            await p.locator('.inv-upi-code').count(),
            status === 'paid' ? 0 : 1,
          );
          const dims = await p.locator('.inv-total-row').evaluateAll((nodes) =>
            nodes.map((node) => {
              const b = node.getBoundingClientRect();
              return {
                top: b.top,
                bottom: b.bottom,
                children: [...node.children].map((x) => {
                  const r = x.getBoundingClientRect();
                  return {
                    left: r.left,
                    right: r.right,
                    top: r.top,
                    bottom: r.bottom,
                  };
                }),
              };
            }),
          );
          for (let i = 1; i < dims.length; i++)
            assert.ok(dims[i].top >= dims[i - 1].bottom - 0.1);
          for (const r of dims)
            if (r.children[1].top < r.children[0].bottom - 1)
              assert.ok(r.children[0].right <= r.children[1].left + 1);
          assert.deepEqual(errors, []);
          console.log(name, b.version(), width, theme, n, status, 'PASS');
        }
      await c.close();
    }
  await b.close();
}
let manifest = [];
for (const [width, theme, n, status] of [
  [390, 'dark', 1, 'unpaid'],
  [1440, 'light', 1, 'paid'],
  [390, 'dark', 30, 'partial'],
  [1440, 'light', 30, 'unpaid'],
]) {
  let file = `firefox-${width}-${theme}-${n}-${status}.pdf`,
    output = `${out}/${file}`;
  try {
    fs.unlinkSync(output);
  } catch {}
  const prefs = {
    'print.always_print_silent': true,
    'print.show_print_progress': false,
    print_printer: 'Mozilla Save to PDF',
    'print.printer_Mozilla_Save_to_PDF.print_to_file': true,
    'print.printer_Mozilla_Save_to_PDF.print_to_filename': output,
    'print.print_headerleft': '',
    'print.print_headerright': '',
    'print.print_footerleft': '',
    'print.print_footerright': '',
  };
  b = await firefox.launch({ firefoxUserPrefs: prefs });
  const c = await b.newContext({
    viewport: { width, height: 900 },
    colorScheme: theme,
  });
  await c.addInitScript(
    ([state, t]) => {
      localStorage.setItem('myclinic.demo.v1', JSON.stringify(state));
      localStorage.setItem('myclinic.theme', t);
    },
    [s, theme],
  );
  p = await c.newPage();
  await p.goto(`${url}/#/invoice/qa-invoice-${n}-${status}`, {
    waitUntil: 'networkidle',
  });
  await p.locator('.invoice-sheet').waitFor();
  await p.evaluate(() => document.fonts.ready);
  await p.getByRole('button', { name: 'Print / PDF' }).click();
  await p.waitForTimeout(4000);
  assert.ok(fs.existsSync(output) && fs.statSync(output).size > 1000, output);
  await b.close();
  const inv = s.invoices.find((i) => i.id === `qa-invoice-${n}-${status}`);
  manifest.push({
    file,
    count: n,
    status,
    invoice: inv.number,
    lineAmount: formatMoney(inv.lines[0].total),
    amounts: [
      inv.subtotal_paise,
      inv.discount_paise,
      inv.tax_paise,
      inv.total_paise,
      inv.paid_paise,
      inv.total_paise - inv.paid_paise,
    ].map(formatMoney),
  });
  console.log(file, 'created');
}
fs.writeFileSync(out + '/manifest.json', JSON.stringify(manifest, null, 2));
