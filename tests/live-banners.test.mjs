import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

/**
 * What a live clinic is told, and whether it is still true.
 *
 * Two kinds of sentence have gone stale in this app and both cost the same: the one that named a refusal after
 * the refusal was lifted (the yellow strip, retired in 1.55.1), and the one that names a refusal that was never
 * there. This file pins the live-mode banners to what the code below them actually does — the Queue one is the
 * case that mattered: it said tokens could not be issued live, and the desk had been issuing them since 1.48.0.
 */

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

test('the queue says tokens work and attendance does not, because that is what the code does', () => {
  const queue = read('src/pages/Queue.jsx');
  // Token issuance is the server's (schema 30), so no live banner may claim otherwise.
  assert.match(read('src/components/TokenForm.jsx'), /store\.issueToken\(/);
  assert.doesNotMatch(queue, /[Ll]ive token( and status)? changes remain disabled/);
  assert.match(queue, /Issuing a token is saved by the server/);
  // Attendance and status still go through the queue-backed path, which refuses a guarded table in live mode.
  assert.match(queue, /await store\.update\('appointments', appt\.id, \{ status \}\)/);
  assert.match(queue, /Called in, arrived, completed and no-show are not server-confirmed yet/);
  assert.match(read('src/lib/offline.js'), /GUARDED_FINAL_TABLES = Object\.freeze\(\[[^\]]*'appointments'/);
});

test('no live-mode screen carries a standing warning about healthy operation', () => {
  // Settings had one from 1.56.0 to 1.59.0: accurate, drawn in the warning colour, on every tab.
  const settings = read('src/pages/Settings.jsx');
  assert.doesNotMatch(settings, /className="notice warn"/);
  assert.doesNotMatch(settings, /notice=/);

  // Follow-ups: the refusal is real, and it is said on the control that is refused.
  const followUps = read('src/pages/FollowUps.jsx');
  assert.doesNotMatch(followUps, /Server-confirmed reminder logging and cross-device deduplication/);
  assert.match(followUps, /Reminder actions are disabled in live mode/);
});

test('a schema warning names the schema that is missing, not a level from two years ago', () => {
  for (const page of ['src/pages/FollowUps.jsx', 'src/pages/DayClose.jsx']) {
    const text = read(page);
    assert.doesNotMatch(text, /needs schema \d+/, `${page} does not pin an ancient schema number`);
  }
  assert.match(read('src/pages/FollowUps.jsx'), /The reminder log is missing from this database/);
});
