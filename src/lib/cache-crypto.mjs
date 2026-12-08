/**
 * The clinic snapshot, encrypted on the device (SEC-05b).
 *
 * ## What this does and does not protect against
 *
 * The threat it is for: **a clinic machine that is not in the room.** A stolen laptop, a
 * backup that sweeps `localStorage`, a technician's disk image, a browser profile copied off
 * a shared desktop. Before this, twelve hours of a clinic's patients sat in `localStorage` as
 * readable JSON — names, phone numbers, allergies, notes.
 *
 * The threat it is *not* for: active script in the same origin. The key has to be reachable
 * by the app without a person typing anything (otherwise offline is dead), so it is a
 * non-extractable `CryptoKey` in IndexedDB — script running on this origin can still ask it
 * to decrypt. What stops that is the CSP, the absence of any HTML sink, and the fact that
 * nothing from a patient is ever interpolated into markup (`check:contributing` enforces the
 * last two). Anyone who reads this file should understand that ordering.
 *
 * The outbox is deliberately **not** encrypted here: every save is written synchronously
 * before anything else happens, and putting an `await` on that path trades durability for
 * confidentiality. It keeps the twelve-hour TTL and the forced purge instead.
 *
 * ## Shape
 *
 * `{ v: 1, alg: 'A256GCM', iv: <b64>, ct: <b64> }` — and the write is not the plaintext of
 * the state, it is the plaintext of the cache *entry* (`{ savedAt, state }`), so the TTL
 * survives and is authenticated too.
 *
 * ## Why the additional data matters
 *
 * AES-GCM's `additionalData` binds a tag to context. Here it is
 * `myclinic.cache|<userId>|<clinicId>`, so a ciphertext lifted from one clinic's key and
 * pasted into another's cannot be decrypted even with a valid key, and a snapshot moved
 * between users fails the tag check rather than silently becoming somebody else's clinic.
 */

/** Bumped only if the envelope changes shape; a mismatch is treated as "no cache". */
export const CACHE_ENVELOPE_VERSION = 1;

/** 96-bit IV, the size AES-GCM is specified for. A fresh one per write, never reused. */
const IV_BYTES = 12;

const subtle = () => globalThis.crypto?.subtle ?? null;

/** True when this browser can do the work at all (needs a secure context). */
export function isCryptoAtRestAvailable() {
  // Both halves are required: WebCrypto to encrypt, and IndexedDB to hold a key that nobody
  // can export. A browser with `subtle` but no IndexedDB (private mode, blocked site data)
  // cannot keep the guarantee, so it must not claim to.
  return Boolean(subtle()) && typeof indexedDB !== 'undefined';
}

export function bytesToBase64(bytes) {
  const view = new Uint8Array(bytes);
  let binary = '';
  for (let i = 0; i < view.length; i += 1) binary += String.fromCharCode(view[i]);
  return btoa(binary);
}

export function base64ToBytes(value) {
  const binary = atob(String(value));
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
  return out;
}

/** The binding string. Exported because a test asserting it is a test of the guarantee. */
export function cacheAad(userId, clinicId) {
  return `myclinic.cache|${userId ?? 'anon'}|${clinicId ?? 'none'}`;
}

export function isEnvelope(value) {
  return Boolean(value && typeof value === 'object' && value.v === CACHE_ENVELOPE_VERSION
    && typeof value.iv === 'string' && typeof value.ct === 'string');
}

/**
 * A non-extractable AES-GCM key. `extractable: false` is the whole point: the raw bytes
 * cannot be read back out of the browser, so a copy of the profile takes a key that only
 * works inside a context that already has it.
 */
export async function createCacheKey() {
  const webcrypto = subtle();
  if (!webcrypto) throw new Error('This browser cannot encrypt the offline cache.');
  return webcrypto.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

export async function encryptEntry(entry, key, { userId, clinicId } = {}) {
  const webcrypto = subtle();
  if (!webcrypto) throw new Error('This browser cannot encrypt the offline cache.');
  const iv = webcrypto.getRandomValues ? webcrypto.getRandomValues(new Uint8Array(IV_BYTES)) : globalThis.crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const plaintext = new TextEncoder().encode(JSON.stringify(entry));
  const ct = await webcrypto.encrypt(
    { name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(cacheAad(userId, clinicId)) },
    key,
    plaintext,
  );
  return { v: CACHE_ENVELOPE_VERSION, alg: 'A256GCM', iv: bytesToBase64(iv), ct: bytesToBase64(ct) };
}

/**
 * Decrypt, or throw. Nothing here returns a default: a caller must decide what a cache it
 * cannot read means, and "pretend there is none" is the caller's decision, not this one's.
 */
export async function decryptEntry(envelope, key, { userId, clinicId } = {}) {
  const webcrypto = subtle();
  if (!webcrypto) throw new Error('This browser cannot decrypt the offline cache.');
  if (!isEnvelope(envelope)) throw new Error('Not an encrypted cache entry.');
  const plaintext = await webcrypto.decrypt(
    {
      name: 'AES-GCM',
      iv: base64ToBytes(envelope.iv),
      additionalData: new TextEncoder().encode(cacheAad(userId, clinicId)),
    },
    key,
    base64ToBytes(envelope.ct),
  );
  return JSON.parse(new TextDecoder().decode(plaintext));
}

/**
 * What a cache that cannot be read means, in words a person can act on — and, crucially,
 * not an error: the snapshot is re-derivable from the server, so an undecryptable one is a
 * cold start, not a data loss. A *thrown* error here would be a white screen on boot.
 */
export function cacheFailureReason(error) {
  const message = String(error?.message ?? error ?? '');
  const name = String(error?.name ?? '');
  if (/cannot (en|de)crypt the offline cache/.test(message)) return 'unsupported';
  // WebCrypto reports a failed GCM tag as `OperationError`, and in some engines with an
  // empty message — so the *name* is what identifies it, not the text.
  if (name === 'OperationError' || /OperationError|decrypt|tag/i.test(message)) return 'undecryptable';
  return 'unreadable';
}
