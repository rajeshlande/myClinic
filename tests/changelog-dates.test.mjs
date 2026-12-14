import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

/**
 * 1.76.0 — the changelog's dates are a record, so they have to be dates.
 *
 * Five consecutive releases — 1.71.0 through 1.75.0 — all carried `2026-12-02` while the three releases above them
 * carried `2026-12-14`: a heading copied forward. Nothing caught it, because the only test over CHANGELOG.md asked
 * whether a heading *exists* for the current version, not whether the history it describes is ordered.
 */

const changelog = readFileSync(new URL('../CHANGELOG.md', import.meta.url), 'utf8');

/** Every release heading, in file order (newest first, by the file's own convention). */
const releases = [...changelog.matchAll(/^## \[(\d+\.\d+\.\d+)\] — (\d{4})-(\d{2})-(\d{2})(.*)$/gm)].map((m) => ({
  version: m[1],
  date: `${m[2]}-${m[3]}-${m[4]}`,
  y: Number(m[2]),
  m: Number(m[3]),
  d: Number(m[4]),
  rest: m[5],
}));

const asDate = (r) => new Date(Date.UTC(r.y, r.m - 1, r.d));

test('every release heading is a version, an em dash and an ISO date', () => {
  const headings = [...changelog.matchAll(/^## \[[^\]]+\].*$/gm)].map((m) => m[0]);
  assert.ok(releases.length > 40, `expected the whole history, parsed ${releases.length} headings`);
  const unparsed = headings.filter((h) => !/^## \[\d+\.\d+\.\d+\] — \d{4}-\d{2}-\d{2}( · |$)/.test(h));
  assert.deepEqual(unparsed, [], `these headings do not read "## [x.y.z] — YYYY-MM-DD":\n${unparsed.join('\n')}`);
});

test('every date is a day that exists', () => {
  for (const r of releases) {
    const back = new Date(Date.UTC(r.y, r.m - 1, r.d));
    assert.equal(back.getUTCMonth(), r.m - 1, `${r.version}: month ${r.m} does not exist`);
    assert.equal(back.getUTCDate(), r.d, `${r.version}: ${r.date} is not a real day (2026-02-30 is a typo, not a date)`);
    assert.ok(r.y >= 2026, `${r.version}: ${r.date} predates this project`);
  }
});

/**
 * Releases whose changelog date is later than the entry above them, decided on their merits rather than to zero the
 * count. All four predate 1.50.0: the entry was written on the day the work finished and the tag was made when the
 * release was cut, days later — `v1.23.0`'s commit is dated 2026-11-09 while its entry reads 2026-11-02. The order of
 * the file is right and the dates are the day each entry was written, so there is nothing to correct from the
 * repository. The list is exact: a new inversion anywhere fails this test, and fixing one of these means deleting its
 * line here.
 */
const KNOWN_INVERSIONS = new Set(['1.29.0', '1.22.4', '1.22.0', '1.11.5']);

test('the history is ordered: no release is dated after the one above it', () => {
  const wrong = [];
  for (let i = 1; i < releases.length; i += 1) {
    const above = releases[i - 1];
    const here = releases[i];
    if (asDate(here) > asDate(above) && !KNOWN_INVERSIONS.has(here.version)) {
      wrong.push(`${here.version} (${here.date}) is dated after ${above.version} (${above.date}) but sits below it`);
    }
  }
  assert.deepEqual(wrong, [], `dates must not increase as you read down the file:\n${wrong.join('\n')}`);
  const stillInverted = [...KNOWN_INVERSIONS].filter((v) => {
    const i = releases.findIndex((r) => r.version === v);
    return i > 0 && asDate(releases[i]) > asDate(releases[i - 1]);
  });
  assert.deepEqual(stillInverted, [...KNOWN_INVERSIONS], 'a waived inversion has been fixed — delete its line from KNOWN_INVERSIONS');
});

test('the newest entry is the version the app reports, and it is the newest date', () => {
  const version = readFileSync(new URL('../src/lib/version.js', import.meta.url), 'utf8')
    .match(/APP_VERSION = '([^']+)'/)[1];
  assert.equal(releases[0].version, version, 'the top of CHANGELOG.md names the build in src/lib/version.js');
  const newest = Math.max(...releases.map((r) => asDate(r).getTime()));
  assert.equal(asDate(releases[0]).getTime(), newest, 'the top entry carries the newest date in the file');
});

test('every version appears exactly once', () => {
  // Until 1.76.0 the file held two copies of everything from 1.66.2 down to 1.0.0 — 4,435 duplicated lines,
  // headings and prose, in a 9,246-line file. Nothing complained: the only reader was a regex taking the *set* of
  // versions, and a set does not notice a second copy.
  const versions = releases.map((r) => r.version);
  const seen = new Map();
  for (const v of versions) seen.set(v, (seen.get(v) ?? 0) + 1);
  const twice = [...seen].filter(([, n]) => n > 1).map(([v, n]) => `${v} appears ${n} times`);
  assert.deepEqual(twice, [], `each release gets one heading:\n${twice.join('\n')}`);
});
