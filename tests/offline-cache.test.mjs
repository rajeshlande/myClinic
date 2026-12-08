import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';

import {
  cacheKey, clearAllCache, flushCacheWrites, purgeExpiredCache, readAnyCache, readCache, writeCache,
} from '../src/lib/offline.js';
import { ensureCacheKey, forgetCacheKey, listKeyOwners, readCacheKey, resetKeyStoreForTests } from '../src/lib/cache-key.js';
import { createCacheKey, decryptEntry, isEnvelope } from '../src/lib/cache-crypto.mjs';

/**
 * The offline cache holds patients, consultations and invoices, so its lifetime is a security
 * property and not just a freshness one. Since SEC-05b it is also ciphertext: the key is a
 * non-extractable `CryptoKey` in IndexedDB, so these tests supply both a `localStorage` and a
 * fake `indexedDB` — the same seam `cache-key.js` was given for exactly this reason.
 */
if (!globalThis.crypto?.subtle) globalThis.crypto = webcrypto;
if (!globalThis.btoa) {
  globalThis.btoa = (s) => Buffer.from(s, 'binary').toString('base64');
  globalThis.atob = (s) => Buffer.from(s, 'base64').toString('binary');
}

function memoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: (k) => { map.delete(k); },
    clear: () => map.clear(),
    get length() { return map.size; },
    key: (i) => [...map.keys()][i] ?? null,
  };
}

/**
 * The smallest IndexedDB that `cache-key.js` actually uses: one object store, `get`, `put`,
 * `delete`, `getAllKeys`, and transactions that complete immediately. Real IndexedDB is a far
 * bigger surface; pretending otherwise in a fake would test the fake.
 */
function fakeIndexedDb() {
  const stores = new Map();   // name → Map(key → value)
  const store = (name) => {
    if (!stores.has(name)) stores.set(name, new Map());
    return stores.get(name);
  };
  // A transaction completes only once every request it queued has resolved — which is what
  // real IndexedDB does, and the ordering `cache-key.js` relies on. A fake that completes
  // eagerly would have made `run()` resolve before the `get` had a result.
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

const USER = '11111111-1111-4111-8111-111111111111';
const OTHER_USER = '22222222-2222-4222-8222-222222222222';
const CLINIC = 'aaaaaaaa-0000-4000-8000-000000000001';
const DAY = 24 * 60 * 60 * 1000;
const state = { clinic: { id: CLINIC }, patients: [{ id: 'p1', full_name: 'Patient Alpha', allergies: 'penicillin' }] };

beforeEach(() => {
  globalThis.localStorage = memoryStorage();
  globalThis.indexedDB = fakeIndexedDb();
  resetKeyStoreForTests();
});

test('a written snapshot is ciphertext on disk and a clinic on screen', async () => {
  writeCache(USER, CLINIC, state);
  await flushCacheWrites();

  const raw = globalThis.localStorage.getItem(cacheKey(USER, CLINIC));
  assert.ok(raw, 'something was written');
  // the point of the whole exercise: the bytes on the device say nothing
  for (const secret of ['Patient Alpha', 'penicillin', CLINIC]) {
    assert.ok(!raw.includes(secret), `the stored snapshot leaks "${secret}"`);
  }
  assert.ok(isEnvelope(JSON.parse(raw)), 'what is stored is an envelope, not a state');

  const read = await readCache(USER, CLINIC);
  assert.equal(read.state.patients[0].full_name, 'Patient Alpha');
});

test('the key is per account and cannot be exported', async () => {
  const key = await ensureCacheKey(USER);
  assert.equal(key.extractable, false);
  assert.equal(await readCacheKey(OTHER_USER), null, 'reading must not create a key');
  const other = await ensureCacheKey(OTHER_USER);
  assert.notEqual(other, key);
  assert.deepEqual((await listKeyOwners()).sort(), [USER, OTHER_USER].sort());
});

test('another account cannot read a snapshot even with the bytes in hand', async () => {
  writeCache(USER, CLINIC, state);
  await flushCacheWrites();
  const raw = globalThis.localStorage.getItem(cacheKey(USER, CLINIC));

  // same device, another signed-in account: its own key, so the ciphertext is noise
  const otherKey = await ensureCacheKey(OTHER_USER);
  await assert.rejects(() => decryptEntry(JSON.parse(raw), otherKey, { userId: USER, clinicId: CLINIC }));
  assert.equal(await readCache(OTHER_USER, CLINIC), null, 'and the read path agrees');
});

test('an expired snapshot is refused on read and deleted on purge', async () => {
  writeCache(USER, CLINIC, state, Date.now() - 2 * DAY);
  await flushCacheWrites();

  assert.equal(await readCache(USER, CLINIC), null, 'the read path already refused it');
  assert.ok(globalThis.localStorage.getItem(cacheKey(USER, CLINIC)), 'but the bytes were still there');

  assert.equal(purgeExpiredCache(), 1);
  assert.equal(globalThis.localStorage.getItem(cacheKey(USER, CLINIC)), null);
});

test('a fresh snapshot survives the purge', async () => {
  writeCache(USER, CLINIC, state);
  await flushCacheWrites();
  assert.equal(purgeExpiredCache(), 0);
  assert.equal((await readCache(USER, CLINIC)).state.patients[0].full_name, 'Patient Alpha');
});

test('a snapshot written before 5b is still readable, and is replaced by ciphertext', async () => {
  // What a device that upgraded this morning still holds: plaintext `{ savedAt, state }`.
  globalThis.localStorage.setItem(cacheKey(USER, CLINIC), JSON.stringify({ savedAt: Date.now(), state }));
  assert.equal((await readCache(USER, CLINIC)).state.patients[0].full_name, 'Patient Alpha', 'the upgrade must not look like data loss');

  writeCache(USER, CLINIC, { ...state, patients: [{ id: 'p1', full_name: 'Patient Beta' }] });
  await flushCacheWrites();
  const raw = globalThis.localStorage.getItem(cacheKey(USER, CLINIC));
  assert.ok(isEnvelope(JSON.parse(raw)));
  assert.ok(!raw.includes('Patient Beta'));
});

test('a shredded key means the snapshot reads as absent, not as an error', async () => {
  writeCache(USER, CLINIC, state);
  await flushCacheWrites();
  await forgetCacheKey(USER);
  resetKeyStoreForTests();
  assert.equal(await readCache(USER, CLINIC), null, 'a cold start, not a crash');
  // and the ciphertext is still there, useless — which is what crypto-shredding means
  assert.ok(globalThis.localStorage.getItem(cacheKey(USER, CLINIC)));
});

test('any cached clinic for this account can be found by a cold boot', async () => {
  writeCache(USER, 'another-clinic', { ...state, clinic: { id: 'another-clinic' } });
  await flushCacheWrites();
  const any = await readAnyCache(USER);
  assert.equal(any.state.clinic.id, 'another-clinic');
  assert.equal(await readAnyCache(OTHER_USER), null, 'never another account’s');
});

test('the last write wins when several land together', async () => {
  writeCache(USER, CLINIC, { ...state, patients: [{ id: 'p1', full_name: 'First' }] });
  writeCache(USER, CLINIC, { ...state, patients: [{ id: 'p1', full_name: 'Second' }] });
  writeCache(USER, CLINIC, { ...state, patients: [{ id: 'p1', full_name: 'Third' }] });
  await flushCacheWrites();
  assert.equal((await readCache(USER, CLINIC)).state.patients[0].full_name, 'Third');
});

test('sign-out refuses to erase any account’s pending work', async () => {
  writeCache(USER, CLINIC, state);
  await flushCacheWrites();
  globalThis.localStorage.setItem(`myclinic.outbox.v2.${USER}`, JSON.stringify([{ op_id: 'o1' }]));
  await assert.rejects(() => clearAllCache(), /unsynced or unresolved/);
  assert.ok(globalThis.localStorage.getItem(cacheKey(USER, CLINIC)));
  assert.ok(globalThis.localStorage.getItem(`myclinic.outbox.v2.${USER}`));
});

test('sign-out shreds the keys before the bytes, and keeps non-clinical preferences', async () => {
  writeCache(USER, CLINIC, state);
  await flushCacheWrites();
  globalThis.localStorage.setItem(`myclinic.outbox.v2.${USER}`, '[]');
  globalThis.localStorage.setItem('myclinic.theme', 'dark');

  const removed = await clearAllCache();
  assert.equal(removed, 2);
  assert.equal(globalThis.localStorage.getItem('myclinic.theme'), 'dark');
  resetKeyStoreForTests();
  assert.deepEqual(await listKeyOwners(), [], 'no key survives a sign-out');
  assert.equal(await readCacheKey(USER), null);
});
