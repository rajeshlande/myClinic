// Optional cross-engine UI/print-media check; see docs/PRINT-LAYOUT-FINDING.md.
// The prescription remains fictional and browser contexts are disposable.
import assert from 'node:assert/strict';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const moduleName = process.env.MYCLINIC_PLAYWRIGHT
  ? pathToFileURL(path.resolve(process.env.MYCLINIC_PLAYWRIGHT)).href
  : 'playwright';
const { chromium, firefox, webkit } = await import(moduleName);
const base = new URL(process.env.MYCLINIC_QA_URL || 'http://localhost:5173');
if (!['localhost', '127.0.0.1', '[::1]'].includes(base.hostname) || base.protocol !== 'http:') {
  throw new Error('Use an unconfigured demo server on loopback only.');
}

const setup = await chromium.launch();
const first = await setup.newPage();
await first.goto(`${base.origin}/#/app/dashboard`, { waitUntil: 'networkidle' });
const seed = await first.evaluate(() => JSON.parse(localStorage.getItem('myclinic.demo.v1')));
await setup.close();
assert.equal(seed?.mode, 'demo', 'Start an unconfigured demo server; never use live clinic data.');
seed.clinic.logo_square_url = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect width="40" height="40" fill="purple"/></svg>')}`;
seed.clinic.logo_on_documents = false;
seed.clinic.brand_color = '#6840b4';
const sample = structuredClone(seed.consultations[0]);
sample.id = 'browser-qa-rx';
sample.rx_number = 'QA-BROWSER-RX';
sample.prescription = Array.from({ length: 9 }, (_, i) => ({
  drug: `Fictional medicine ${String(i + 1).padStart(2, '0')}`,
  dose: '1 tablet', frequency: 'Twice a day', duration: '5 days', instructions: 'After food',
}));
seed.consultations.unshift(sample);

for (const [name, engine] of Object.entries({ chromium, firefox, webkit })) {
  const browser = await engine.launch();
  for (const theme of ['light', 'dark']) {
    for (const width of [390, 1440]) {
      const context = await browser.newContext({ viewport: { width, height: 900 }, colorScheme: theme });
      await context.addInitScript(({ state, selectedTheme }) => {
        localStorage.setItem('myclinic.demo.v1', JSON.stringify(state));
        localStorage.setItem('myclinic.theme', selectedTheme);
      }, { state: seed, selectedTheme: theme });
      const page = await context.newPage();
      const pageErrors = [];
      page.on('pageerror', (error) => pageErrors.push(error.message));
      await page.goto(`${base.origin}/#/prescription/browser-qa-rx`, { waitUntil: 'networkidle' });
      await page.locator('.rx-sheet').first().waitFor();
      const enabled = await page.getByRole('button', { name: 'Print / PDF' }).isEnabled();
      // These are the engines/versions used for this regression. If another
      // engine begins passing the parser probe, physically inspect its PDFs
      // before changing the expected result: parser support alone is not proof.
      assert.equal(enabled, name === 'chromium', `${name}: changed support requires physical PDF review`);
      assert.equal(await page.locator('.rx-sheet').count(), 2);
      assert.equal(await page.locator('.rx-table tbody tr').count(), 9);
      assert.equal(await page.locator('.rx-pad-letterhead').isVisible(), false);
      assert.equal(await page.locator('.rx-pad-logo').count(), 0);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth), false);
      if (!enabled) assert.match(await page.getByRole('alert').first().innerText(), /desktop Chrome or Edge/);
      await page.emulateMedia({ media: 'print' });
      assert.equal(await page.locator('.rx-print-flow').isVisible(), enabled);
      assert.equal(await page.locator('.rx-print-unavailable').isVisible(), !enabled);
      assert.equal(await page.locator('.rx-pad-letterhead').isVisible(), enabled);
      if (enabled) assert.equal(await page.locator('.rx-pad-letterhead').evaluate((el) => getComputedStyle(el).borderTopColor), 'rgb(104, 64, 180)');
      assert.deepEqual(pageErrors, []);
      console.log(`${name} ${browser.version()} · ${theme} · ${width}px · print ${enabled ? 'enabled' : 'warning'} · PASS`);
      await context.close();
    }
  }
  await browser.close();
}
