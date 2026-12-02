// Optional browser/PDF regression; see docs/PRINT-LAYOUT-FINDING.md.
// Runs against a local unconfigured demo server in isolated browser contexts.
import { pathToFileURL } from 'node:url';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
const playwrightModule = process.env.MYCLINIC_PLAYWRIGHT
  ? pathToFileURL(path.resolve(process.env.MYCLINIC_PLAYWRIGHT)).href
  : 'playwright';
const { chromium } = await import(playwrightModule);
const base = new URL(process.env.MYCLINIC_QA_URL || 'http://localhost:5173');
if (
  !['localhost', '127.0.0.1', '[::1]'].includes(base.hostname) ||
  base.protocol !== 'http:'
)
  throw new Error('Use an unconfigured demo server on loopback only.');
const template = process.env.MYCLINIC_QA_TEMPLATE || 'pad';
assert.ok(['pad', 'clean', 'classic'].includes(template), 'Unknown template');
const out =
  process.env.MYCLINIC_QA_OUTPUT ||
  path.join(os.tmpdir(), 'myclinic-prescription-print-qa');
fs.mkdirSync(out, { recursive: true });
const b = await chromium.launch();
const initial = await b.newPage();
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
  'Start an unconfigured demo server; never run this against a live clinic.',
);
const svg = (wide) =>
  `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${wide ? 300 : 100}" height="100"><rect width="100%" height="100%" fill="#6840b4"/><circle cx="50" cy="50" r="32" fill="white"/></svg>`)}`;
let manifest = [];
for (const logo of ['none', 'square', 'wide']) {
  const s = structuredClone(seed);
  s.clinic.name = 'Fictional Clinic';
  s.clinic.logo_square_url = logo === 'square' ? svg(false) : null;
  s.clinic.logo_wide_url = logo === 'wide' ? svg(true) : null;
  s.clinic.logo_on_documents = true;
  const person = s.patients.find((p) => p.id === s.consultations[0].patient_id);
  assert.ok(person.code);
  person.allergies = 'Fictional Allergy QA-ALLERGY';
  for (const count of [0, 1, 9, 25]) {
    const c = structuredClone(s.consultations[0]);
    c.id = `test-${count}`;
    c.rx_number = `TEST-${count}`;
    c.complaint =
      count === 25
        ? 'Fictional assessment notes, with additional details for pagination. '.repeat(
            15,
          ) + 'END-COMPLAINT'
        : 'Fictional complaint END-COMPLAINT';
    if (count === 1) {
      c.diagnoses = ['Fictional diagnosis QA-DIAGNOSIS'];
      c.investigations = ['Fictional investigation QA-TEST'];
      c.follow_up_on = '2026-12-25';
    }
    c.advice =
      count === 25
        ? 'Fictional advice text for layout testing with deliberately longer sentences. '.repeat(
            25,
          ) + 'END-ADVICE'
        : 'Fictional advice END-ADVICE';
    c.prescription = Array.from({ length: count }, (_, i) => ({
      drug: `Fictional medicine ${String(i + 1).padStart(2, '0')} ${count === 25 ? 'with extended multiword descriptive text for wrapping' : ''}`,
      salt:
        count === 25
          ? 'Example compound with an extended descriptive generic name'
          : 'Example generic',
      form: 'tablet',
      dose: '1 tablet',
      frequency: 'Twice a day',
      duration: '5 days',
      instructions: 'After food',
      schedule: count === 1 ? 'H1' : undefined,
      notes:
        count === 25
          ? 'Fictional note for print layout and wrapping checks.'
          : count === 1
            ? 'Fictional medicine note QA-NOTE'
            : '',
    }));
    s.consultations.unshift(c);
  }
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
  await ctx.addInitScript(
    ([v, chosen]) => {
      localStorage.setItem('myclinic.demo.v1', JSON.stringify(v));
      localStorage.setItem('myclinic.prescription-template', chosen);
    },
    [s, template],
  );
  const p = await ctx.newPage();
  let errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  for (const count of [0, 1, 9, 25]) {
    await p.emulateMedia({ media: 'screen' });
    await p.goto(`${base.origin}/#/prescription/test-${count}`, {
      waitUntil: 'networkidle',
    });
    await p.locator('.rx-sheet').first().waitFor();
    assert.equal(
      await p.getByRole('button', { name: 'Print / PDF' }).isEnabled(),
      true,
    );
    assert.equal(await p.locator('.rx-table tbody tr').count(), count);
    assert.equal(
      await p.locator('.rx-document').getAttribute('data-rx-template'),
      template,
    );
    assert.equal(
      await p
        .locator(`input[name="prescription-template"][value="${template}"]`)
        .isChecked(),
      true,
    );
    assert.equal(await p.locator('.rx-pad-letterhead').isVisible(), false);
    assert.equal(
      await p.locator('.rx-pad-logo').count(),
      logo === 'none' ? 0 : 1,
    );
    assert.ok(
      await p
        .getByText('Screen sections may differ from printed pages.', {
          exact: false,
        })
        .isVisible(),
    );
    for (const lang of count === 9 || count === 25
      ? ['en', 'hi', 'mr', 'gu', 'bn', 'ta', 'te', 'kn', 'ml', 'pa']
      : ['en']) {
      await p.emulateMedia({ media: 'screen' });
      await p.locator(`.lang-chip[lang="${lang}"]`).click();
      await p.emulateMedia({ media: 'print' });
      await p.evaluate(() => document.fonts.ready);
      assert.equal(await p.locator('.rx-pad-letterhead').isVisible(), true);
      assert.equal(await p.locator('.rx-screen-letterhead').isVisible(), false);
      const file = `${logo}-${count}-${lang}.pdf`;
      await p.pdf({
        path: `${out}/${file}`,
        format: 'A4',
        printBackground: true,
      });
      manifest.push({
        file,
        count,
        lang,
        logo,
        patient: person.full_name,
        code: person.code,
        rx: `TEST-${count}`,
        detailed: count === 1,
      });
    }
  }
  assert.deepEqual(errors, []);
  await ctx.close();
}
// One exceptionally tall medicine row and long unbroken word: exercise browser
// fragmentation within a row rather than just between medicine rows.
const extremeSeed = structuredClone(seed);
const extreme = structuredClone(extremeSeed.consultations[0]);
extreme.id = 'test-extreme';
extreme.rx_number = 'TEST-EXTREME';
extreme.complaint = 'ComplaintWord '.repeat(180) + 'END-COMPLAINT';
extreme.advice = 'AdviceWord '.repeat(600) + 'END-ADVICE';
extreme.prescription = [
  {
    drug: 'Fictional medicine 01 ' + 'Z'.repeat(350) + 'ENDDRUG',
    dose: '1 tablet',
    frequency: 'Twice a day',
    duration: '5 days',
    instructions: 'After food',
    notes: 'NoteWord '.repeat(650) + 'END-NOTES',
  },
];
extremeSeed.consultations.unshift(extreme);
extremeSeed.clinic.name = 'Fictional Clinic';
const extremePerson = extremeSeed.patients.find(
  (p) => p.id === extreme.patient_id,
);
const extremeContext = await b.newContext({
  viewport: { width: 1440, height: 900 },
});
await extremeContext.addInitScript(
  ([v, chosen]) => {
    localStorage.setItem('myclinic.demo.v1', JSON.stringify(v));
    localStorage.setItem('myclinic.prescription-template', chosen);
  },
  [extremeSeed, template],
);
const extremePage = await extremeContext.newPage();
await extremePage.goto(`${base.origin}/#/prescription/test-extreme`, {
  waitUntil: 'networkidle',
});
await extremePage.locator('.rx-sheet').waitFor();
assert.equal(
  await extremePage.locator('.rx-document').getAttribute('data-rx-template'),
  template,
);
await extremePage.emulateMedia({ media: 'print' });
await extremePage.evaluate(() => document.fonts.ready);
await extremePage.pdf({
  path: `${out}/extreme.pdf`,
  format: 'A4',
  printBackground: true,
});
manifest.push({
  file: 'extreme.pdf',
  count: 1,
  extreme: true,
  patient: extremePerson.full_name,
  code: extremePerson.code,
  rx: 'TEST-EXTREME',
});
await extremeContext.close();
// Exercise a long but plausible branded pad header without real patient data.
const headerSeed = structuredClone(seed);
const headerVisit = structuredClone(headerSeed.consultations[0]);
headerVisit.id = 'test-pad-header';
headerVisit.rx_number = 'TEST-PAD-HEADER';
headerVisit.complaint = 'Fictional complaint END-COMPLAINT';
headerVisit.advice = 'Fictional advice END-ADVICE';
headerVisit.prescription = [
  {
    drug: 'Fictional medicine 01',
    dose: '1 tablet',
    frequency: 'Twice a day',
    duration: '5 days',
    instructions: 'After food',
  },
];
headerSeed.consultations.unshift(headerVisit);
headerSeed.clinic.name =
  'Fictional Clinic Multispecialty Family Health and Wellness Centre QA-CLINIC-END';
headerSeed.clinic.address =
  'Fictional street address and regional building information for layout testing QA-ADDRESS-END';
headerSeed.clinic.logo_wide_url = svg(true);
headerSeed.clinic.logo_on_documents = true;
const headerDoctor = headerSeed.staff.find(
  (staff) => staff.id === headerVisit.doctor_id,
);
assert.ok(headerDoctor);
headerDoctor.full_name =
  'Dr. Fictional Medical Practitioner Extended Name QA-DOCTOR-END';
const headerPerson = headerSeed.patients.find(
  (patient) => patient.id === headerVisit.patient_id,
);
const headerContext = await b.newContext({
  viewport: { width: 390, height: 844 },
  colorScheme: 'dark',
});
await headerContext.addInitScript(
  ([v, chosen]) => {
    localStorage.setItem('myclinic.demo.v1', JSON.stringify(v));
    localStorage.setItem('myclinic.theme', 'dark');
    localStorage.setItem('myclinic.prescription-template', chosen);
  },
  [headerSeed, template],
);
const headerPage = await headerContext.newPage();
await headerPage.goto(`${base.origin}/#/prescription/test-pad-header`, {
  waitUntil: 'networkidle',
});
await headerPage.locator('.rx-sheet').first().waitFor();
assert.equal(
  await headerPage.locator('.rx-document').getAttribute('data-rx-template'),
  template,
);
await headerPage.emulateMedia({ media: 'print' });
await headerPage.evaluate(() => document.fonts.ready);
const positions = await headerPage
  .locator('.rx-pad-letterhead')
  .evaluate((element) => {
    const box = (node) => {
      const r = node.getBoundingClientRect();
      return { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
    };
    return {
      header: box(element),
      doctor: box(element.querySelector('.rx-pad-doctor')),
      clinic: box(element.querySelector('.rx-pad-clinic')),
    };
  });
assert.ok(
  positions.doctor.right <= positions.clinic.left ||
    positions.clinic.right <= positions.doctor.left,
  'doctor and clinic blocks overlap',
);
assert.ok(
  positions.doctor.bottom <= positions.header.bottom &&
    positions.clinic.bottom <= positions.header.bottom,
  'header content escapes header',
);
await headerPage.pdf({
  path: `${out}/pad-long-header.pdf`,
  format: 'A4',
  printBackground: true,
});
manifest.push({
  file: 'pad-long-header.pdf',
  count: 1,
  patient: headerPerson.full_name,
  code: headerPerson.code,
  rx: 'TEST-PAD-HEADER',
  markers: ['QA-DOCTOR-END', 'QA-ADDRESS-END', 'QA-CLINIC-END'],
});
await headerContext.close();
const unsupported = await b.newContext({
  viewport: { width: 390, height: 844 },
});
await unsupported.addInitScript(
  ([v, chosen]) => {
    localStorage.setItem('myclinic.demo.v1', JSON.stringify(v));
    localStorage.setItem('myclinic.prescription-template', chosen);
    const original = CSSStyleSheet.prototype.insertRule;
    CSSStyleSheet.prototype.insertRule = function (rule, ...args) {
      if (rule.includes('@page myclinic-probe'))
        throw new Error('Simulated unsupported browser');
      return original.call(this, rule, ...args);
    };
  },
  [seed, template],
);
const fallback = await unsupported.newPage();
await fallback.goto(
  `${base.origin}/#/prescription/${seed.consultations[0].id}`,
  { waitUntil: 'networkidle' },
);
await fallback.locator('.rx-sheet').first().waitFor();
assert.equal(
  await fallback.getByRole('button', { name: 'Print / PDF' }).isDisabled(),
  true,
);
assert.equal(await fallback.getByRole('alert').first().isVisible(), true);
await fallback.emulateMedia({ media: 'print' });
assert.equal(await fallback.locator('.rx-print-flow').isVisible(), false);
assert.equal(await fallback.locator('.rx-print-unavailable').isVisible(), true);
await fallback.pdf({
  path: `${out}/unsupported.pdf`,
  format: 'A4',
  printBackground: true,
});
await unsupported.close();
fs.writeFileSync(`${out}/manifest.json`, JSON.stringify(manifest, null, 2));
await b.close();
console.log(
  'Generated',
  manifest.length,
  'case PDFs and unsupported-browser fallback in',
  out,
);
