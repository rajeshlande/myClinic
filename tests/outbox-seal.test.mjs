/**
 * The queue while the machine is unattended (SEC-05b, second half).
 *
 * The outbox is the only store that *cannot* be re-derived from the server — it is work the
 * server has never seen — and it is written synchronously on every save, because a save that
 * waits for WebCrypto is a save a crash can lose. So the encryption happens at the one moment
 * when waiting is free: when the device locks.
 *
 * What these tests defend, in order of how badly it would hurt to get wrong:
 *
 *   1. **Nothing is ever lost.** Seal writes ciphertext before deleting plaintext; unseal writes
 *      plaintext before deleting ciphertext; a queue that cannot be unsealed keeps its bytes.
 *   2. **Nothing is ever counted as zero.** A sealed queue is work that exists, so sign-out is
 *      blocked and the screen is told it cannot count it — not that there is nothing there.
 *   3. **Nothing readable is left behind.** After a seal, the patient's name is not in
 *      `localStorage`, in any key, in any encoding.
 */
import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';

import {
  clearAllCache, hasSealedWork, pendingWork, readConflicts, readOutbox, sealOfflineWork,
  unsealOfflineWork, writeConflicts, writeOutbox,
} from '../src/lib/offline.js';
import { forgetCacheKey, resetKeyStoreForTests } from '../src/lib/cache-key.js';
import { isEnvelope } from '../src/lib/cache-crypto.mjs';

if (!globalThis.crypto?.subtle) globalThis.crypto = webcrypto;
if (!globalThis.btoa) {
  globalThis.btoa = (s) => Buffer.from(s, 'binary').toString('base64');
  globalThis.atob = (s) => Buffer.from(s, 'base64').toString('binary');
}

const USER = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';

function memoryStorage() {
  const map = new Map();
  return {
    map,
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: (k) => { map.delete(k); },
    clear: () => map.clear(),
    get length() { return map.size; },
    key: (i) => [...map.keys()][i] ?? null,
  };
}

/**
 * Transactions complete only after the requests they queued, which is what real IndexedDB does
 * and what `cache-key.js` relies on. An eager fake made every key read look like a miss.
 */
function fakeIndexedDb() {
  const stores = new Map();
  const store = (name) => {
    if (!stores.has(name)) stores.set(name, new Map());
    return stores.get(name);
  };
  const queue = (tx, run) => {
    const req = { result: undefined, error: null, onsuccess: null, onerror: null };
    tx.pending += 1;
    queueMicrotask(() => {
      try { req.result = run(); } catch (e) { req.error = e; req.onerror?.(); }
      tx.pending -= 1;
      req.onsuccess?.();
      if (tx.pending === 0 && !tx.completed) {
        tx.completed = true;
        queueMicrotask(() => tx.oncomplete?.());
      }
    });
    return req;
  };
  return {
    open() {
      const db = {
        objectStoreNames: { contains: (n) => stores.has(n) },
        createObjectStore: (n) => store(n),
        transaction(n) {
          const tx = { pending: 0, completed: false, error: null, oncomplete: null, onerror: null, onabort: null };
          tx.objectStore = () => ({
            get: (k) => queue(tx, () => store(n).get(k)),
            put: (v, k) => queue(tx, () => { store(n).set(k, v); }),
            delete: (k) => queue(tx, () => { store(n).delete(k); }),
            getAllKeys: () => queue(tx, () => [...store(n).keys()]),
          });
          return tx;
        },
      };
      const req = { result: db, error: null, onsuccess: null, onupgradeneeded: null, onerror: null };
      queueMicrotask(() => { req.onupgradeneeded?.(); req.onsuccess?.(); });
      return req;
    },
  };
}

const PATIENT_NOTE = {
  op_id: 'op-1',
  type: 'create',
  table: 'patients',
  row: { full_name: 'Meera Joshi', phone: '9876543210', allergies: 'penicillin' },
};

beforeEach(() => {
  globalThis.localStorage = memoryStorage();
  globalThis.indexedDB = fakeIndexedDb();
  resetKeyStoreForTests();
});

const everyStoredByte = () => {
  const out = [];
  for (let i = 0; i < localStorage.length; i += 1) {
    const k = localStorage.key(i);
    out.push(k, localStorage.getItem(k) ?? '');
  }
  return out.join('\n');
};

test('a locked device keeps the queue, encrypted, and loses nothing', async () => {
  writeOutbox(USER, [PATIENT_NOTE]);
  writeConflicts(USER, [{ id: 'c1', row: { full_name: 'Meera Joshi' } }]);

  const result = await sealOfflineWork(USER);
  assert.equal(result.sealed, true);
  assert.equal(result.stores, 2, 'both the queue and its conflicts');

  // nothing readable is left anywhere in localStorage
  const stored = everyStoredByte();
  for (const secret of ['Meera', 'Joshi', '9876543210', 'penicillin', 'full_name']) {
    assert.equal(stored.includes(secret), false, `"${secret}" survived the seal`);
  }
  assert.equal(hasSealedWork(USER), true);
  // and the plaintext keys are gone rather than duplicated
  assert.equal(localStorage.getItem(`myclinic.outbox.v2.${USER}`), null);
  assert.equal(localStorage.getItem(`myclinic.conflicts.v1.${USER}`), null);
  // what is there is a real envelope
  assert.equal(isEnvelope(JSON.parse(localStorage.getItem(`myclinic.outbox.sealed.v1.${USER}`))), true);

  // unlocking restores the exact same work, in order, with the payload intact
  const back = await unsealOfflineWork(USER);
  assert.equal(back.ok, true);
  assert.equal(back.outbox, 1);
  assert.equal(back.conflicts, 1);
  assert.deepEqual(readOutbox(USER), [PATIENT_NOTE]);
  assert.equal(readConflicts(USER)[0].row.full_name, 'Meera Joshi');
  assert.equal(hasSealedWork(USER), false, 'the ciphertext is removed once it is readable again');
});

test('a sealed queue is work that exists — never a zero the screen can discard', async () => {
  writeOutbox(USER, [PATIENT_NOTE]);
  await sealOfflineWork(USER);

  const pending = pendingWork();
  assert.equal(pending.sealed, 1);
  assert.equal(pending.unreadable, true, 'it cannot be read, and that is not the same as empty');
  assert.deepEqual(pending.accountIds, [USER], 'and it names whose work it is');

  // sign-out must refuse, exactly as it does for a readable queue
  await assert.rejects(clearAllCache(), /cannot be read|unsynced or unresolved/);
  assert.equal(hasSealedWork(USER), true, 'the refusal deleted nothing');

  // the deliberate discard does clear it, and takes the key with it
  const removed = await clearAllCache({ force: true });
  assert.ok(removed >= 1);
  assert.equal(hasSealedWork(USER), false);
  assert.equal(localStorage.getItem(`myclinic.outbox.sealed.v1.${USER}`), null);
});

test('a queue that cannot be decrypted keeps its bytes and is reported', async () => {
  writeOutbox(USER, [PATIENT_NOTE]);
  await sealOfflineWork(USER);

  // the key is shredded by a sign-out in another tab: the ciphertext is now noise
  const sealedBefore = localStorage.getItem(`myclinic.outbox.sealed.v1.${USER}`);
  await forgetCacheKey(USER);

  const back = await unsealOfflineWork(USER);
  assert.equal(back.ok, false);
  assert.equal(back.unreadable, true);
  assert.equal(back.reason, 'no-key');
  assert.equal(localStorage.getItem(`myclinic.outbox.sealed.v1.${USER}`), sealedBefore,
    'an unreadable queue is kept, because unlike the snapshot it cannot be re-derived');

  // the fresh key that a later write would create must not be used to pretend it opened
  assert.equal(readOutbox(USER).length, 0);
  assert.equal(pendingWork().unreadable, true);
});

test('a save that races the seal is merged, not overwritten', async () => {
  writeOutbox(USER, [PATIENT_NOTE]);
  const sealing = sealOfflineWork(USER);
  // a save lands in the same tick: it reads an empty queue and writes one operation
  await sealing;
  writeOutbox(USER, [{ op_id: 'op-2', type: 'create', table: 'patients', row: { full_name: 'Asha Kulkarni' } }]);

  const back = await unsealOfflineWork(USER);
  assert.equal(back.outbox, 2, 'the sealed operation is not lost to the one written after it');
  assert.deepEqual(readOutbox(USER).map((op) => op.op_id), ['op-1', 'op-2']);

  // the same op arriving on both sides is not duplicated
  writeOutbox(USER, [PATIENT_NOTE, { op_id: 'op-3', type: 'create', table: 'patients', row: {} }]);
  await sealOfflineWork(USER);
  writeOutbox(USER, [PATIENT_NOTE]);
  await unsealOfflineWork(USER);
  assert.deepEqual(readOutbox(USER).map((op) => op.op_id), ['op-1', 'op-3']);
});

test('sealing is per account, and unsealing one does not touch another', async () => {
  writeOutbox(USER, [PATIENT_NOTE]);
  writeOutbox(OTHER, [{ op_id: 'other-1', type: 'create', table: 'patients', row: { full_name: 'Imran Sheikh' } }]);

  await sealOfflineWork(USER);
  assert.equal(hasSealedWork(USER), true);
  assert.equal(readOutbox(OTHER).length, 1, 'the other account is untouched');

  // Both accounts have their own key; a blob sealed for one must not open under the other's,
  // even though both keys are live and neither is extractable.
  await sealOfflineWork(OTHER);
  const stolen = JSON.parse(localStorage.getItem(`myclinic.outbox.sealed.v1.${USER}`));
  localStorage.setItem(`myclinic.outbox.sealed.v1.${OTHER}`, JSON.stringify(stolen));
  const back = await unsealOfflineWork(OTHER);
  assert.equal(back.ok, false, 'a blob bound to one account does not open under another');
  assert.equal(back.reason, 'undecryptable');
  assert.equal(readOutbox(OTHER).length, 0, 'and nothing is invented in its place');
});

test('sealing nothing does nothing, and an unreadable queue is never sealed away', async () => {
  const empty = await sealOfflineWork(USER);
  assert.equal(empty.sealed, false);
  assert.equal(localStorage.length, 0, 'an empty device does not grow a key and a blob');

  localStorage.setItem(`myclinic.outbox.v2.${USER}`, '{not json');
  const broken = await sealOfflineWork(USER);
  assert.equal(broken.sealed, false, 'garbage is not encrypted, deleted or "repaired"');
  assert.equal(localStorage.getItem(`myclinic.outbox.v2.${USER}`), '{not json');
});

test('without WebCrypto the queue is left exactly as it was', async () => {
  const saved = globalThis.crypto;
  try {
    // a non-secure context: no `subtle`. Encrypting into a form this device cannot open again
    // would be worse than leaving it, so the seal declines and says why.
    Object.defineProperty(globalThis, 'crypto', { value: {}, configurable: true, writable: true });
    writeOutbox(USER, [PATIENT_NOTE]);
    const result = await sealOfflineWork(USER);
    assert.equal(result.sealed, false);
    assert.equal(result.reason, 'no-crypto');
    assert.equal(readOutbox(USER).length, 1);
  } finally {
    Object.defineProperty(globalThis, 'crypto', { value: saved, configurable: true, writable: true });
  }
});

test('the lock and the sign-out are the only doors that seal or unseal', async () => {
  const { readFileSync } = await import('node:fs');
  const { fileURLToPath } = await import('node:url');
  const { dirname, join } = await import('node:path');
  const root = join(dirname(fileURLToPath(import.meta.url)), '..');
  const read = (p) => readFileSync(join(root, p), 'utf8');

  const layout = read('src/components/AppLayout.jsx');
  assert.match(layout, /sealOfflineWork\(store\.userId\)/, 'the lock seals');
  assert.match(layout, /await unsealOfflineWork\(store\.userId\)/, 'and the unlock unseals before it opens');
  // the unseal has to finish before the lock comes down, or the first read sees an empty queue
  const unlock = layout.slice(layout.indexOf('const handleUnlocked'), layout.indexOf('const toggleTheme'));
  assert.ok(unlock.indexOf('await unsealOfflineWork') < unlock.indexOf('setLocked(null)'),
    'the queue is readable before the workspace is');

  const store = read('src/lib/store.jsx');
  assert.match(store, /hasSealedWork\(userId\)/, 'a session that boots locked unseals first');
  const dialog = read('src/components/SignOutDialog.jsx');
  assert.match(dialog, /unsealOfflineWork\(user\.id\)/, 'the sign-out door can count what it is about to ask about');
  // and the plaintext queue is still written synchronously — the durability guarantee
  const offline = read('src/lib/offline.js');
  assert.match(offline, /export function writeOutbox\(userId, ops\) \{ writeWorkList/,
    'saves stay synchronous: the seal is not on the save path');
});

test('a device that cannot seal is told so, instead of believing it is protected', async () => {
  // `sealOfflineWork` returns { sealed, reason }. Its own comment says the caller must surface the
  // reason when sealing is impossible (no WebCrypto, no IndexedDB, a non-secure http:// origin),
  // and the only caller used to throw the answer away — so the lock screen looked like protection
  // over a queue that stayed plaintext for its whole TTL. This is the contract, pinned.
  const { readFileSync } = await import('node:fs');
  const { fileURLToPath } = await import('node:url');
  const { dirname, join } = await import('node:path');
  const root = join(dirname(fileURLToPath(import.meta.url)), '..');
  const read = (p) => readFileSync(join(root, p), 'utf8');

  const layout = read('src/components/AppLayout.jsx');
  const effect = layout.slice(layout.indexOf('sealOfflineWork(store.userId)'));
  const guarded = effect.slice(0, effect.indexOf('.catch('));
  assert.match(guarded, /result\?\.sealed \|\| !result\?\.reason/, 'the answer is inspected');
  assert.match(guarded, /sealWarningShown\.current/, 'and said once per session, not on every lock');
  assert.match(guarded, /toast\.error\(/, 'it reaches the person, not just the console');
  assert.match(layout, /cannot encrypt unsynced work while the screen is locked/,
    'the sentence names what is unprotected rather than saying "something failed"');
  assert.match(layout, /Sign out before leaving the desk/, 'and what to do about it');

  // Nothing to seal is not a failure: an empty queue answers `{ sealed: false }` with no reason and
  // must stay quiet, which is why the guard tests `reason` rather than `sealed`.
  assert.match(read('src/lib/offline.js'), /return \{ sealed: false, reason: 'no-crypto' \}/);
});
