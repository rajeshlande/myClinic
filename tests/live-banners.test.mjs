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

test('the queue carries no banner at all, and the refusal speaks when it is pressed', () => {
  const queue = read('src/pages/Queue.jsx');
  const offline = read('src/lib/offline.js');
  // No standing strip: not the false one ("live token changes remain disabled"), not a true replacement for it.
  assert.doesNotMatch(queue, /[Ll]ive token( and status)? changes remain disabled/);
  assert.doesNotMatch(queue, /Issuing a token is saved by the server/);
  assert.doesNotMatch(queue, /var\(--warn-bg\)/);
  // The refresh affordance it carried is a control in the header now, where a refresh belongs.
  assert.match(queue, /icon=\{RefreshCw\} onClick=\{\(\) => store\.refresh\(\)\}/);
  // Attendance is the server's since schema 42: the queue asks the database to move the token, and never patches
  // the row itself. The guarded table stays guarded — as a belt on a call site that is no longer there — and its
  // words no longer name a refusal that has been lifted.
  assert.match(queue, /await store\.setAppointmentStatus\(appt, \{ status, late \}\)/);
  assert.doesNotMatch(queue, /store\.update\('appointments'/);
  assert.match(offline, /GUARDED_FINAL_TABLES = Object\.freeze\(\[[^\]]*'appointments'/);
  assert.match(offline, /are moved by the server/);
  assert.doesNotMatch(offline, /does not confirm that write yet/);
  assert.doesNotMatch(offline, /Issuing a token, saving a visit and taking a payment all still work/);
  assert.doesNotMatch(offline, /clinical, billing, patient-record, staff or clinic-settings action is temporarily disabled/);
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

test('the sync screens describe what the queue carries now, not what it carried in 1.49', () => {
  // Both sentences were written when every clinical and billing write was going through the
  // outbox. Since §36–§42 those writes are refused offline instead of queued, so a screen
  // promising "clinical and billing actions are temporarily disabled" told a clinic its app
  // was broken while it was working exactly as designed.
  const centre = read('src/components/SyncCenter.jsx');
  const tab = read('src/components/settings/SyncTab.jsx');
  assert.doesNotMatch(centre, /Live clinical and billing actions are temporarily disabled/);
  assert.doesNotMatch(tab, /Live appointment, consultation and invoice changes are temporarily disabled/);
  // And they say the thing that is true: confirmed by the server, never queued, refused
  // offline rather than replayed.
  assert.match(centre, /confirmed by the server — none of those is queued/);
  assert.match(tab, /Confirmed by the server, never queued/);
  assert.match(tab, /refused with a sentence rather than replayed later/);
  // The only queue that still needs reconciliation is the sealed work of an older build.
  assert.match(tab, /older than 1\.50\.0 still needs manual reconciliation/);
});
