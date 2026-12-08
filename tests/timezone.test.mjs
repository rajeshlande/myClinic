/**
 * The clinic's day is not UTC's day (and neither is Los Angeles').
 *
 * A clinic in Panvel runs at UTC+5:30. `new Date('2026-11-09T00:00:00')` is *local* midnight, and
 * calling `.toISOString()` on it hands back the UTC date — 2026-11-08T18:30Z — so east of UTC every
 * date built that way came back one day early. That is not hypothetical: it shipped, and the owner's
 * own machine found it. `followUpDateFor` offered a follow-up on 2026-11-23 when the doctor asked
 * for fifteen days from 2026-11-09, and the date input on the patient form refused today's date for
 * the five and a half hours before 05:30 local.
 *
 * This file pins the rule from both sides:
 *
 *   1. behaviour — the date helpers are run in two very different zones, in child processes, and must
 *      agree with the local calendar in both;
 *   2. shape — `toISOString().slice(0, 10)` is banned in `src/`, because that expression *is* the bug
 *      and it reads as harmless. A timestamp may use `toISOString()`; a calendar date may not.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

/**
 * Run a snippet in a fresh process with a fixed zone. `process.env.TZ` is read when the process
 * starts, so the child is the only honest way to test more than one zone in one suite.
 */
function inZone(tz, code) {
  const src = `import * as dates from ${JSON.stringify(new URL('../src/lib/dates.mjs', import.meta.url).href)};
import * as flow from ${JSON.stringify(new URL('../src/lib/visit-flow.mjs', import.meta.url).href)};
${code}`;
  return execFileSync(process.execPath, ['--input-type=module', '-e', src], {
    env: { ...process.env, TZ: tz },
    encoding: 'utf8',
  }).trim();
}

/** Zones on both sides of UTC, plus a half-hour offset — the one that broke. */
const ZONES = ['UTC', 'Asia/Kolkata', 'America/Los_Angeles', 'Pacific/Kiritimati'];

test('a follow-up date is the same number of days away in every zone', () => {
  for (const tz of ZONES) {
    const out = inZone(tz, `
      console.log(JSON.stringify({
        fifteen: flow.followUpDateFor({ follow_up_on: '' }, { days: 15, today: '2026-11-09' }),
        defaulted: flow.followUpDateFor(null, { days: 0, today: '2026-11-09' }),
        thirty: flow.followUpDateFor({ follow_up_on: null }, { days: 30, today: '2026-12-01' }),
        leap: flow.followUpDateFor({}, { days: 1, today: '2028-02-28' }),
        yearEnd: flow.followUpDateFor({}, { days: 1, today: '2026-12-31' }),
      }));`);
    assert.deepEqual(JSON.parse(out), {
      fifteen: '2026-11-24',
      defaulted: '2026-11-24',
      thirty: '2026-12-31',
      leap: '2028-02-29',
      yearEnd: '2027-01-01',
    }, `${tz} disagrees — a calendar date must not be built from a UTC round-trip`);
  }
});

test('addDays and today() speak the local calendar in every zone', () => {
  for (const tz of ZONES) {
    const out = inZone(tz, `
      const d = new Date(2026, 10, 9, 0, 30);          // 00:30 local on 9 November 2026
      console.log(JSON.stringify({
        local: dates.localISO(d),
        added: dates.addDays('2026-11-09', 15),
        back: dates.addDays(dates.addDays('2026-11-09', 400), -400),
        today: dates.today().length,
      }));`);
    const got = JSON.parse(out);
    assert.equal(got.local, '2026-11-09', `${tz}: a 00:30 local timestamp is that local date`);
    assert.equal(got.added, '2026-11-24', `${tz}: fifteen days from 9 November`);
    assert.equal(got.back, '2026-11-09', `${tz}: adding and subtracting a year round-trips`);
    assert.equal(got.today, 10, `${tz}: today() is an ISO date`);
  }
});

test('the financial year turns over on 1 April in every zone', () => {
  for (const tz of ZONES) {
    const out = inZone(tz, `
      // 1 April is the turnover. On the 31st of March the old series must still be open.
      console.log(JSON.stringify({
        before: dates.financialYear('2026-03-31'),
        on: dates.financialYear('2026-04-01'),
        january: dates.financialYear('2027-01-15'),
        fromLocalDate: dates.financialYear(new Date(2026, 3, 1, 0, 5)),
      }));`);
    assert.deepEqual(JSON.parse(out), {
      before: '25-26',
      on: '26-27',
      january: '26-27',
      fromLocalDate: '26-27',
    }, `${tz}: the prescription series restarts on 1 April, whatever the offset`);
  }
});

test('no calendar date is built from a date-only string', () => {
  // `new Date('2026-04-01')` is UTC midnight — 31 March in Los Angeles — so a fixture written that
  // way restarts the prescription series a day late. Build a local date from parts instead.
  const SKIP = new Set(['node_modules', '.git', 'dist']);
  const offenders = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      if (SKIP.has(name)) continue;
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else if (/\.(?:js|jsx|mjs)$/.test(name)) {
        const code = readFileSync(path, 'utf8');
        for (const line of code.split('\n')) {
          const stripped = line.replace(/\/\/.*$/, '');
          if (/new Date\(\s*['"]\d{4}-\d{2}-\d{2}['"]\s*\)/.test(stripped)) {
            offenders.push(`${relative(ROOT, path).replace(/\\/g, '/')}: ${line.trim().slice(0, 90)}`);
          }
        }
      }
    }
  };
  walk(join(ROOT, 'src'));
  walk(join(ROOT, 'tests'));
  assert.deepEqual(offenders, [],
    'a date-only string is parsed as UTC midnight, which is the previous day west of UTC. '
    + 'Use `new Date(y, m - 1, d)` for a local date, or an ISO string with the date helpers.');
});

test('no source file builds a calendar date from toISOString', () => {
  const SKIP = new Set(['node_modules', '.git', 'dist']);
  const offenders = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      if (SKIP.has(name)) continue;
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else if (/\.(?:js|jsx|mjs)$/.test(name)) {
        const code = readFileSync(path, 'utf8');
        for (const line of code.split('\n')) {
          // The bug is the *slice*: it turns an instant into a UTC calendar date.
          if (/toISOString\(\)\s*\.\s*slice\(\s*0\s*,\s*10\s*\)/.test(line)) {
            offenders.push(`${relative(ROOT, path).replace(/\\/g, '/')}: ${line.trim().slice(0, 90)}`);
          }
        }
      }
    }
  };
  walk(join(ROOT, 'src'));
  assert.deepEqual(offenders, [],
    'a calendar date built with `new Date(...).toISOString().slice(0, 10)` is one day early east of '
    + 'UTC. Use `localISO()` / `today()` / `addDays()` from src/lib/dates.mjs.');
});
