/**
 * Leaving the machine.
 *
 * The bug this closes is a trap, not a leak: `clearAllCache()` refused to run while the
 * outbox held anything, and sign-out calls it, so on a shared front-desk machine the
 * person at the keyboard could not sign the previous one out. A clinic stayed readable on
 * the counter because the app was being careful.
 *
 * The guard is not weakened here — nothing is deleted without being counted and named
 * first. These tests pin that: what the count says, what the refusal carries, what the
 * kept file contains, and that only an explicit discard clears the device.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  clearAllCache, pendingWork, writeCache, writeConflicts, writeOutbox, readOutbox,
  readCache, flushCacheWrites, SHIFT_TTL_MS,
} from '../src/lib/offline.js';
import {
  PendingWorkError, pendingFileName, pendingSummaryText, pendingWorkFile,
} from '../src/lib/sign-out.mjs';

function storage() {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
    key: (i) => [...m.keys()][i] ?? null,
    get length() { return m.size; },
    dump: () => [...m.keys()],
  };
}

test('the count is what the screen asks the question with', () => {
  globalThis.localStorage = storage();
  assert.deepEqual(pendingWork(), { outbox: 0, conflicts: 0, sealed: 0, unreadable: false, accounts: 0, accountIds: [] });

  writeOutbox('u1', [{ op_id: 'a' }, { op_id: 'b' }]);
  writeConflicts('u1', [{ id: 'c1' }]);
  writeOutbox('u2', [{ op_id: 'z' }]);
  // u1 owns two keys and is still one account
  assert.deepEqual(pendingWork(), { outbox: 3, conflicts: 1, sealed: 0, unreadable: false, accounts: 2, accountIds: ['u1', 'u2'] });

  // an unreadable queue is reported, not silently counted as empty
  localStorage.setItem('myclinic.outbox.v2.u3', '{bad');
  assert.equal(pendingWork().unreadable, true);
  // and the account ids travel too, so the screen can say whose work it is
  assert.deepEqual(pendingWork().accountIds, ['u1', 'u2']);
});

test('the refusal carries the number, and says what to do', () => {
  const error = new PendingWorkError({ outbox: 2, conflicts: 1 });
  assert.equal(error.name, 'PendingWorkError', 'the UI tells this apart from a network failure');
  assert.deepEqual(error.pending, { outbox: 2, conflicts: 1, sealed: 0, unreadable: false, accounts: 0, accountIds: [] });
  assert.match(error.message, /2 unsynced changes and 1 unresolved conflict/);
  // A queue sealed by the idle lock has no readable count — the screen must not say "0 changes".
  assert.match(pendingSummaryText({ sealed: 1 }), /has not unlocked to count/);
  assert.match(error.message, /discard/);
  // singular reads like English
  assert.match(new PendingWorkError({ outbox: 1 }).message, /1 unsynced change\./);
  assert.equal(pendingSummaryText({}), '');
});

test('discarding is the only thing that deletes, and it must be asked for', async () => {
  globalThis.localStorage = storage();
  writeCache('u1', 'c1', { patients: [] });
  await flushCacheWrites();
  writeOutbox('u1', [{ op_id: 'a' }]);
  writeConflicts('u1', [{ id: 'c1' }]);

  // the default path still refuses, and leaves everything where it was
  await assert.rejects(clearAllCache(), /unsynced or unresolved/);
  assert.equal(readOutbox('u1').length, 1);

  // the deliberate path clears the queue, the conflicts and the snapshot
  const removed = await clearAllCache({ force: true });
  assert.equal(removed, 3);
  assert.equal(readOutbox('u1').length, 0);
  assert.equal(await readCache('u1', 'c1'), null);
});

test('the kept copy is the queue, not the session', () => {
  const file = pendingWorkFile({
    outbox: [{ op_id: 'a', table: 'patients', row: { full_name: 'Anita Rao' } }],
    conflicts: [],
    at: '2026-12-02T09:00:00.000Z',
    app: '1.45.0',
    clinic: 'Sunrise Ops',
  });
  assert.equal(file.format, 'myclinic.pending/1');
  assert.deepEqual(file.counts, { outbox: 1, conflicts: 0 });
  assert.equal(file.outbox[0].row.full_name, 'Anita Rao', 'the payload is the point');
  assert.match(file.warning, /patient data/i);
  const text = JSON.stringify(file);
  for (const secret of ['access_token', 'refresh_token', 'sb-', 'Authorization']) {
    assert.equal(text.includes(secret), false, `the copy must not carry ${secret}`);
  }
  assert.equal(pendingFileName(new Date('2026-12-02T09:15:42.000Z'), 'Sunrise Ops'),
    'myclinic-pending-sunrise-ops-2026-12-02T09-15-42.json');
});

test('a cached clinic expires at the end of a shift, not at the end of a day', async () => {
  globalThis.localStorage = storage();
  const t0 = 1_700_000_000_000;
  writeCache('u1', 'c1', { patients: [] }, t0);
  await flushCacheWrites();
  assert.equal(SHIFT_TTL_MS, 12 * 60 * 60 * 1000);
  assert.ok(await readCache('u1', 'c1', t0 + SHIFT_TTL_MS - 1000), 'inside the shift it is usable');
  assert.equal(await readCache('u1', 'c1', t0 + SHIFT_TTL_MS + 1000), null, 'after it, never');
});

test('every door goes through the flow that asks', () => {
  const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
  const auth = read('../src/lib/auth-context.jsx');
  const layout = read('../src/components/AppLayout.jsx');
  const account = read('../src/components/settings/AccountTab.jsx');
  const flow = read('../src/components/SignOutDialog.jsx');

  // the auth context refuses with the count instead of an exception with no reason
  assert.match(auth, /throw new PendingWorkError\(waiting\)/);
  assert.match(auth, /clearAllCache\(\{ force: discardPending \}\)/);
  // neither door calls signOut() on its own
  assert.doesNotMatch(layout, /await signOut\(/);
  assert.doesNotMatch(account, /await signOut\(/);
  // both use the one flow, and both render its dialog
  assert.equal((layout.match(/useSignOutFlow\(/g) ?? []).length, 1);
  assert.equal((account.match(/useSignOutFlow\(/g) ?? []).length, 1);
  assert.equal((layout.match(/signOutFlow\.dialog/g) ?? []).length, 1);
  assert.equal((account.match(/signOutFlow\.dialog/g) ?? []).length, 1);
  // and the destructive button names how much it deletes
  assert.match(flow, /Sign out and discard \{text \|\| 'these changes'\}/);
});
