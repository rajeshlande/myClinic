import { chromium } from 'playwright';
import fs from 'node:fs';
const AXE = fs.readFileSync('./node_modules/axe-core/axe.min.js', 'utf8');
const PAGES = [['dashboard','Dashboard'],['queue','Queue'],['appointments','Appointments'],['patients','Patients'],['follow-ups','FollowUps'],['reports','Reports'],['billing','Billing'],['team','Team'],['settings','Settings']];
const browser = await chromium.launch({ executablePath: '/home/user/.cache/ms-playwright/chromium-1208/chrome-linux64/chrome' });
const rows = [];
for (const ui of ['classic','boardui']) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 110)); });
  page.on('pageerror', (e) => errors.push('PAGEERROR ' + String(e).slice(0, 110)));
  for (const [route, label] of PAGES) {
    await page.goto(`http://localhost:5199/#/app/${route}${ui === 'boardui' ? (route === 'settings' ? '?ui=boardui' : '?ui=boardui') : ''}`, { waitUntil: 'networkidle' });
    await page.waitForTimeout(1300);
    await page.addScriptTag({ content: AXE });
    const info = await page.evaluate(() => ({
      crash: document.body.innerText.includes('This screen stopped working'),
      pilot: Boolean(document.querySelector('.ui-pilot')),
      aria: document.querySelectorAll('[class*="react-aria-"]').length,
      text: document.body.innerText.replace(/\s+/g, ' ').slice(0, 60),
    }));
    const axe = await page.evaluate(async () => {
      const r = await window.axe.run(document, { runOnly: ['wcag2a','wcag2aa'] });
      return r.violations.map((v) => `${v.id}(${v.nodes.length})`);
    });
    await page.screenshot({ path: `/tmp/p-${ui}-${route}.png` });
    rows.push({ ui, route, label, ...info, axe });
  }
  rows.push({ ui, summary: true, errors });
  await ctx.close();
}
await browser.close();
for (const r of rows.filter((x) => x.summary)) console.log(r.ui, 'errors:', r.errors.length, r.errors.slice(0, 2));
for (const [route, label] of PAGES) {
  const c = rows.find((r) => r.ui === 'classic' && r.route === route);
  const b = rows.find((r) => r.ui === 'boardui' && r.route === route);
  console.log(`${label.padEnd(12)} classic: pilot=${c.pilot} aria=${c.aria} axe=${c.axe.join(',')||'clean'} crash=${c.crash} | boardui: pilot=${b.pilot} aria=${b.aria} axe=${b.axe.join(',')||'clean'} crash=${b.crash}`);
}
