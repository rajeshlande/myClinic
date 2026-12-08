/**
 * Where the snapshot's key lives (SEC-05b).
 *
 * One AES-GCM key per account, in IndexedDB, **non-extractable**: the browser will use it
 * and will not hand out its bytes. Deleting the record is what makes the ciphertext already
 * on disk worthless — crypto-shredding — so sign-out and "discard" drop the key before they
 * even get to the bytes, and a crash halfway through still leaves nothing readable.
 *
 * The key is per *user*, not per clinic: a clinic switch re-encrypts under the same key with
 * different additional data (`cacheAad`), which is what stops one clinic's snapshot being
 * pasted into another's slot.
 *
 * IndexedDB and not `localStorage` because a `CryptoKey` is a structured-cloneable object,
 * and `localStorage` only holds strings — the only way to put it there would be to export
 * it, which would defeat the point.
 */

import { createCacheKey } from './cache-crypto.mjs';

const DB_NAME = 'myclinic-keys';
const DB_VERSION = 1;
const STORE = 'keys';

let dbPromise = null;

function openDb(factory = globalThis.indexedDB) {
  if (!factory) return Promise.reject(new Error('This browser has no IndexedDB.'));
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const request = factory.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Could not open the key store.'));
  });
  return dbPromise;
}

const run = (db, mode, fn) => new Promise((resolve, reject) => {
  const tx = db.transaction(STORE, mode);
  const store = tx.objectStore(STORE);
  let result;
  try { result = fn(store); } catch (e) { reject(e); return; }
  tx.oncomplete = () => resolve(result?.result ?? undefined);
  tx.onerror = () => reject(tx.error ?? new Error('The key store refused the operation.'));
  tx.onabort = () => reject(tx.error ?? new Error('The key store aborted the operation.'));
});

/** The key for this account, or null. Never creates one — reading must not have side effects. */
export async function readCacheKey(userId, { factory } = {}) {
  try {
    const db = await openDb(factory);
    const record = await run(db, 'readonly', (store) => store.get(String(userId ?? 'anon')));
    return record?.key ?? null;
  } catch { return null; }
}

/**
 * The key for this account, creating it on first use. A second tab racing this one is fine:
 * IndexedDB serialises the transaction and the loser reads the winner's key back.
 */
export async function ensureCacheKey(userId, { factory, createKey = createCacheKey } = {}) {
  const existing = await readCacheKey(userId, { factory });
  if (existing) return existing;
  const key = await createKey();
  const db = await openDb(factory);
  await run(db, 'readwrite', (store) => store.put({ key, createdAt: Date.now(), version: 1 }, String(userId ?? 'anon')));
  // Read it back rather than trusting the local reference: if another tab won the race, this
  // is the key the ciphertext will actually have been written with.
  return (await readCacheKey(userId, { factory })) ?? key;
}

/** Crypto-shredding: after this, the ciphertext on disk is noise. */
export async function forgetCacheKey(userId, { factory } = {}) {
  try {
    const db = await openDb(factory);
    await run(db, 'readwrite', (store) => store.delete(String(userId ?? 'anon')));
    return true;
  } catch { return false; }
}

/** Every account this device holds a key for. Used by the "discard everything" path. */
export async function listKeyOwners({ factory } = {}) {
  try {
    const db = await openDb(factory);
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readonly');
      const request = tx.objectStore(STORE).getAllKeys();
      request.onsuccess = () => resolve(request.result ?? []);
      request.onerror = () => reject(request.error);
      tx.onabort = () => reject(tx.error);
    });
  } catch { return []; }
}

/** Test seam: forget the cached connection so a fake factory can replace it. */
export function resetKeyStoreForTests() {
  dbPromise = null;
}
