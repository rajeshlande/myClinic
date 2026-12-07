import { chromium } from 'playwright';
import fs from 'node:fs';
const AXE = fs.readFileSync('./node_modules/axe-core/axe.min.js', 'utf8');
const TABS = ['Clinic', 'Logos & branding', 'Billing & invoices', 'My account', 'Appearance & colours', 'Offline & sync', 'About & version', 'Plan', 'Branches'];
const browser = await chromium.launch({ executablePath: '/home/user/.cache/ms-playwright/chromium-1208/chrome-linux64/chrome' });
const results = {};
for (const ui of ['classic', 'boardui']) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 140)); });
  page.on('pageerror', (e) => errors.push('PAGEERROR ' + String(e).slice(0, 140)));
  await page.addInitScript(() => { try { localStorage.setItem('myclinic.theme', 'light'); } catch {} });
  await page.goto(`http://localhost:5199/#/app/settings${ui === 'boardui' ? '?ui=boardui' : ''}`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(1200);
  await page.addScriptTag({ content: AXE });
  for (const tab of TABS) {
    const clicked = await page.getByText(tab, { exact: true }).first().click().then(() => true, () => false);
    await page.waitForTimeout(700);
    const info = await page.evaluate(() => {
      const inputs = [...document.querySelectorAll('input, select, textarea, [role="combobox"], [role="button"][aria-haspopup]')];
      const named = inputs.filter((el) => {
        if (el.getAttribute('aria-label') || el.getAttribute('aria-labelledby')) return true;
        if (el.id && document.querySelector(`label[for="${el.id}"]`)) return true;
        return Boolean(el.closest('label'));
      });
      return {
        text: (document.body.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 120),
        controls: inputs.length,
        named: named.length,
        crash: document.body.innerText.includes('This screen stopped working'),
      };
    });
    const axe = await page.evaluate(async () => {
      const r = await window.axe.run(document, { runOnly: ['wcag2a', 'wcag2aa'] });
      return r.violations.map((v) => `${v.id}(${v.nodes.length})`);
    });
    results[ui] ??= {};
    results[ui][tab] = { clicked, ...info, axe };
    await page.screenshot({ path: `/tmp/m-${ui}-${tab.replace(/[^a-z]/gi, '')}.png` });
  }
  results[ui].__errors = errors.slice(0, 4);
  await ctx.close();
}
await browser.close();
for (const tab of TABS) {
  const c = results.classic[tab], b = results.boardui[tab];
  console.log(`${tab.padEnd(22)} classic: ctl=${c.controls} named=${c.named} axe=${c.axe.join(',') || '-'} | boardui: ctl=${b.controls} named=${b.named} axe=${b.axe.join(',') || '-'} crash=${b.crash}`);
}
console.log('classic errors:', results.classic.__errors);
console.log('boardui errors:', results.boardui.__errors);
