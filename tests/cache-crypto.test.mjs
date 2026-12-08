import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';

import {
  CACHE_ENVELOPE_VERSION, base64ToBytes, bytesToBase64, cacheAad, cacheFailureReason,
  createCacheKey, decryptEntry, encryptEntry, isCryptoAtRestAvailable, isEnvelope,
} from '../src/lib/cache-crypto.mjs';

/**
 * SEC-05b: the clinic snapshot, encrypted at rest.
 *
 * Node has the same WebCrypto the browser does, so the crypto here is the real thing — AES-GCM
 * with a non-extractable key — not a stand-in. What is *not* covered by this file is IndexedDB
 * (no such thing in Node), which is why `cache-key.js` takes its factory as an argument and
 * `tests/offline-cache.test.mjs` drives the whole store with a fake one.
 */
if (!globalThis.crypto?.subtle) globalThis.crypto = webcrypto;
if (!globalThis.btoa) {
  globalThis.btoa = (s) => Buffer.from(s, 'binary').toString('base64');
  globalThis.atob = (s) => Buffer.from(s, 'base64').toString('binary');
}

const USER = '11111111-1111-4111-8111-111111111111';
const OTHER_USER = '22222222-2222-4222-8222-222222222222';
const CLINIC = 'aaaaaaaa-0000-4000-8000-000000000001';
const OTHER_CLINIC = 'aaaaaaaa-0000-4000-8000-000000000002';

const entry = {
  savedAt: 1_700_000_000_000,
  state: {
    clinic: { id: CLINIC, name: 'Sunrise' },
    patients: [{ id: 'p1', full_name: 'Meera Joshi', phone: '9876543210', allergies: 'penicillin' }],
  },
};

test('the browser can do this work here, so the rest of the file proves something', () => {
  assert.ok(crypto.subtle, 'WebCrypto is the cipher');
  // The guarantee needs both halves: a cipher *and* a store for a key nobody can export.
  assert.equal(isCryptoAtRestAvailable(), false, 'no IndexedDB in bare Node, so no at-rest claim');
  const saved = globalThis.indexedDB;
  globalThis.indexedDB = { open() {} };
  try {
    assert.equal(isCryptoAtRestAvailable(), true);
  } finally {
    if (saved === undefined) delete globalThis.indexedDB; else globalThis.indexedDB = saved;
  }
});

test('a snapshot round-trips through AES-GCM', async () => {
  const key = await createCacheKey();
  const envelope = await encryptEntry(entry, key, { userId: USER, clinicId: CLINIC });
  assert.equal(envelope.v, CACHE_ENVELOPE_VERSION);
  assert.equal(envelope.alg, 'A256GCM');
  assert.ok(isEnvelope(envelope));
  assert.deepEqual(await decryptEntry(envelope, key, { userId: USER, clinicId: CLINIC }), entry);
});

test('nothing readable is left in what gets stored', async () => {
  const key = await createCacheKey();
  const envelope = await encryptEntry(entry, key, { userId: USER, clinicId: CLINIC });
  const stored = JSON.stringify(envelope);
  for (const secret of ['Meera', 'Joshi', '9876543210', 'penicillin', 'Sunrise', 'patients']) {
    assert.ok(!stored.includes(secret), `the ciphertext leaks "${secret}"`);
  }
  assert.match(stored, /^[^A-Za-z]*(?:"v"|"iv"|"ct")/);
});

test('the key cannot be exported — that is the whole point', async () => {
  const key = await createCacheKey();
  assert.equal(key.extractable, false);
  await assert.rejects(() => globalThis.crypto.subtle.exportKey('raw', key));
});

test('a ciphertext moved to another clinic or another account does not decrypt', async () => {
  const key = await createCacheKey();
  const envelope = await encryptEntry(entry, key, { userId: USER, clinicId: CLINIC });
  // same key, different binding: the tag check fails rather than silently handing over a
  // snapshot that belongs somewhere else
  await assert.rejects(() => decryptEntry(envelope, key, { userId: USER, clinicId: OTHER_CLINIC }));
  await assert.rejects(() => decryptEntry(envelope, key, { userId: OTHER_USER, clinicId: CLINIC }));
  assert.equal(cacheAad(USER, CLINIC).includes(CLINIC), true);
});

test('a different key does not decrypt, and a flipped byte does not either', async () => {
  const key = await createCacheKey();
  const other = await createCacheKey();
  const envelope = await encryptEntry(entry, key, { userId: USER, clinicId: CLINIC });
  await assert.rejects(() => decryptEntry(envelope, other, { userId: USER, clinicId: CLINIC }));

  const bytes = base64ToBytes(envelope.ct);
  bytes[3] ^= 0xff;
  await assert.rejects(
    () => decryptEntry({ ...envelope, ct: bytesToBase64(bytes) }, key, { userId: USER, clinicId: CLINIC }),
    'a modified ciphertext must fail its tag',
  );
});

test('every write gets a fresh IV', async () => {
  const key = await createCacheKey();
  const a = await encryptEntry(entry, key, { userId: USER, clinicId: CLINIC });
  const b = await encryptEntry(entry, key, { userId: USER, clinicId: CLINIC });
  assert.notEqual(a.iv, b.iv, 'IV reuse would break GCM badly');
  assert.notEqual(a.ct, b.ct, 'the same plaintext must not produce the same ciphertext');
});

test('what a reader is told when a snapshot cannot be opened', async () => {
  const key = await createCacheKey();
  const envelope = await encryptEntry(entry, key, { userId: USER, clinicId: CLINIC });
  const other = await createCacheKey();
  const real = await decryptEntry(envelope, key, { userId: USER, clinicId: CLINIC }).catch((e) => e);
  assert.deepEqual(real, entry);
  const failure = await decryptEntry(envelope, other, { userId: USER, clinicId: CLINIC }).then(() => null, (e) => e);
  assert.equal(cacheFailureReason(failure), 'undecryptable');
  assert.equal(cacheFailureReason(new Error('Not an encrypted cache entry.')), 'unreadable');
  assert.equal(cacheFailureReason(new Error('This browser cannot decrypt the offline cache.')), 'unsupported');
});

test('an envelope is recognised by shape, and a plaintext entry is not', async () => {
  const key = await createCacheKey();
  const envelope = await encryptEntry(entry, key, { userId: USER, clinicId: CLINIC });
  assert.equal(isEnvelope(envelope), true);
  assert.equal(isEnvelope({ savedAt: 1, state: {} }), false);
  assert.equal(isEnvelope(null), false);
  assert.equal(isEnvelope({ v: 99, iv: 'x', ct: 'y' }), false, 'a future version is not this one');
});
