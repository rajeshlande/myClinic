import test from 'node:test';
import assert from 'node:assert/strict';
import { enqueue, readOutbox, writeOutbox, writeConflicts, assertNoPendingWork, clearAllCache, mergeReplayedOutbox, assertFinalWriteAvailable, containsGuardedWrites } from '../src/lib/offline.js';

function storage() {
  const m = new Map();
  return { getItem: k => m.has(k) ? m.get(k) : null, setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k), key: i => [...m.keys()][i] ?? null, get length() { return m.size; } };
}

test('quota failure does not report successful enqueue', () => {
  globalThis.localStorage = storage();
  localStorage.setItem = () => { throw new Error('quota'); };
  assert.throws(() => enqueue('u', {op_id:'a', type:'create', table:'patients'}), /could not save/);
  assert.deepEqual(readOutbox('u'), []);
});

test('unreadable queue fails closed and is not overwritten', () => {
  globalThis.localStorage = storage();
  localStorage.setItem('myclinic.outbox.v2.u', '{bad');
  assert.throws(() => enqueue('u', {op_id:'a'}), /unreadable/);
  assert.throws(() => assertNoPendingWork(), /cannot be read/);
  assert.equal(localStorage.getItem('myclinic.outbox.v2.u'), '{bad');
});

test('conflicts for any user block sign-out and survive a cache clear', async () => {
  globalThis.localStorage = storage();
  writeConflicts('other', [{id:'c'}]);
  writeOutbox('u', []);
  await assert.rejects(clearAllCache(), /unsynced or unresolved/);
  assert.match(localStorage.getItem('myclinic.conflicts.v1.other'), /"c"/);
});

test('replay merge keeps operations enqueued during an in-flight flush', () => {
  const a = {op_id:'a'}, b = {op_id:'b'}, c = {op_id:'c'};
  assert.deepEqual(mergeReplayedOutbox([a,b], [a,b,c], [{...b,attempts:1}]), [{...b,attempts:1},c]);
});

test('guarded live writes fail closed and legacy queued actions are detected', () => {
  for (const table of ['patients','appointments','consultations','invoices','day_closes','staff']) {
    assert.throws(() => assertFinalWriteAvailable('live', table), /was not saved.*Nothing was queued/s);
    assert.doesNotThrow(() => assertFinalWriteAvailable('demo', table));
    assert.equal(containsGuardedWrites([{table}]), true);
  }
  // A patient row is a clinical record too: unconfirmed patient writes are not a lesser risk.
  assert.throws(() => assertFinalWriteAvailable('live', 'patients'), /was not saved.*Nothing was queued/s);
  assert.equal(containsGuardedWrites([{table:'patients'}]), true);
  // Reminders stay unguarded: they are staff-owned message logs, not clinical or financial records.
  assert.doesNotThrow(() => assertFinalWriteAvailable('live', 'reminders'));
  assert.equal(containsGuardedWrites([{table:'reminders'}]), false);
});
