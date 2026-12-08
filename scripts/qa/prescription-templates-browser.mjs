// Optional selector and fallback regression with fictional demo data only.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const moduleName = process.env.MYCLINIC_PLAYWRIGHT
  ? pathToFileURL(path.resolve(process.env.MYCLINIC_PLAYWRIGHT)).href
  : 'playwright';
const { chromium, firefox, webkit } = await import(moduleName);
const base = new URL(process.env.MYCLINIC_QA_URL || 'http://localhost:5173');
if (
  base.protocol !== 'http:' ||
  !['localhost', '127.0.0.1', '[::1]'].includes(base.hostname)
)
  throw new Error('Use an unconfigured demo server on loopback only.');
const setup = await chromium.launch();
const initial = await setup.newPage();
await initial.route('**/*', (route) => new URL(route.request().url()).origin === base.origin ? route.continue() : route.abort());
await initial.goto(`${base.origin}/#/app/dashboard`, {
  waitUntil: 'domcontentloaded',
});
const seed = await initial.evaluate(() =>
  JSON.parse(localStorage.getItem('myclinic.demo.v1')),
);
await setup.close();
assert.equal(
  seed?.mode,
  'demo',
  'Start an unconfigured demo server; never use live clinic data.',
);
const visit = structuredClone(seed.consultations[0]);
visit.id = 'template-qa';
visit.rx_number = 'TEMPLATE-QA';
visit.prescription = Array.from({ length: 9 }, (_, i) => ({
  drug: `Fictional medicine ${String(i + 1).padStart(2, '0')}`,
  dose: '1 tablet',
  frequency: 'Twice a day',
  duration: '5 days',
  instructions: 'After food',
}));
seed.consultations.unshift(visit);
const axeSource = process.env.MYCLINIC_AXE_JS
  ? fs.readFileSync(process.env.MYCLINIC_AXE_JS, 'utf8')
  : null;
const engines = { chromium, firefox, webkit };
const requestedEngine = process.env.MYCLINIC_QA_ENGINE;
const requestedTheme = process.env.MYCLINIC_QA_THEME;
const requestedWidth = process.env.MYCLINIC_QA_WIDTH ? Number(process.env.MYCLINIC_QA_WIDTH) : null;
if (requestedEngine && !engines[requestedEngine]) throw new Error('Unknown engine');
if (requestedTheme && !['light', 'dark'].includes(requestedTheme)) throw new Error('Unknown theme');
if (process.env.MYCLINIC_QA_WIDTH && ![390, 1440].includes(requestedWidth)) throw new Error('Unknown width');
for (const [name, engine] of Object.entries(engines).filter(([id]) => !requestedEngine || id === requestedEngine)) {
  const browser = await engine.launch();
  for (const theme of ['light', 'dark'].filter((item) => !requestedTheme || item === requestedTheme))
    for (const width of [390, 1440].filter((item) => !requestedWidth || item === requestedWidth)) {
      const context = await browser.newContext({
        viewport: { width, height: 900 },
        colorScheme: theme,
      });
      await context.route('**/*', (route) => new URL(route.request().url()).origin === base.origin ? route.continue() : route.abort());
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
      await page.goto(`${base.origin}/#/prescription/template-qa`, {
        waitUntil: 'domcontentloaded',
      });
      await page.locator('.rx-sheet').first().waitFor();
      const group = page.getByRole('group', {
        name: 'Prescription PDF template',
      });
      assert.equal(await group.getByRole('radio').count(), 3);
      const radio = (id) =>
        page.locator(`input[name="prescription-template"][value="${id}"]`);
      assert.equal(await radio('pad').isChecked(), true);
      await radio('pad').focus();
      await page.keyboard.press('ArrowRight');
      assert.equal(await radio('clean').isChecked(), true);
      assert.equal(
        await page.locator('.rx-document').getAttribute('data-rx-template'),
        'clean',
      );
      await radio('classic').check();
      assert.equal(
        await page.evaluate(() =>
          localStorage.getItem('myclinic.prescription-template'),
        ),
        'classic',
      );
      await page.reload({ waitUntil: 'domcontentloaded' });
      assert.equal(await radio('classic').isChecked(), true);
      assert.equal(
        await page.locator('.rx-document').getAttribute('data-rx-template'),
        'classic',
      );
      assert.equal(
        await page.evaluate(
          () =>
            document.documentElement.scrollWidth >
            document.documentElement.clientWidth,
        ),
        false,
      );
      assert.equal(await page.locator('.rx-table tbody tr').count(), 9);
      if (axeSource) {
        // Runtime.evaluate, not addScriptTag — `script-src 'self'` refuses an inline
        // <script>, which is what addScriptTag creates.
        await page.evaluate(axeSource);
        const violations = await page.evaluate(async () =>
          (
            await window.axe.run('.rx-template-card', {
              runOnly: {
                type: 'tag',
                values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'],
              },
            })
          ).violations.map((x) => ({
            id: x.id,
            nodes: x.nodes.map((n) => n.target),
          })),
        );
        assert.deepEqual(
          violations,
          [],
          `${name}/${theme}/${width}: selector axe failures`,
        );
      }
      for (const id of ['pad', 'clean', 'classic']) {
        await radio(id).check();
        await page.emulateMedia({ media: 'print' });
        assert.equal(
          await page.locator('.rx-print-flow').isVisible(),
          name === 'chromium',
        );
        assert.equal(
          await page.locator('.rx-print-unavailable').isVisible(),
          name !== 'chromium',
        );
        if (name === 'chromium')
          assert.equal(
            await page.locator('.rx-document').getAttribute('data-rx-template'),
            id,
          );
        await page.emulateMedia({ media: 'screen' });
      }
      // A denied preference write must not break the current screen selection.
      await page.evaluate(() => {
        const original = Storage.prototype.setItem;
        Storage.prototype.setItem = function (key, value) {
          if (key === 'myclinic.prescription-template')
            throw new Error('simulated blocked storage');
          return original.call(this, key, value);
        };
      });
      await radio('clean').check();
      assert.equal(await radio('clean').isChecked(), true);
      assert.equal(
        await page.locator('.rx-document').getAttribute('data-rx-template'),
        'clean',
      );
      assert.deepEqual(errors, []);
      console.log(
        `${name} ${browser.version()} · ${theme} · ${width}px · selector and fallback PASS${axeSource ? ' · axe PASS' : ''}`,
      );
      await context.close();
    }
  await browser.close();
}
