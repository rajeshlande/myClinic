/**
 * SEC-16 — the owner's email stops leaving the device.
 *
 * The finding was that Central's licence check posted the owner's address, this deployment's
 * origin and a device id to a *second* project, where the address sat in a table nobody at the
 * clinic could see. Disclosure (task 11) made that honest; this makes it unnecessary: the client
 * posts a digest, and Central matches on the digest.
 *
 * Three properties matter here, and the third is the one that keeps licensed clinics working:
 *
 *   1. the digest is computed over the **normalised** address, or a licence that exists reads as
 *      missing;
 *   2. the address itself never appears in the request that carries the digest — not as a
 *      fallback field, not in a header, not "just in case";
 *   3. a Central older than this migration is detected from its own error, and the client falls
 *      back to the address **once**, so deploying the app cannot break a self-hosted clinic whose
 *      Central has not moved yet.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  CENTRAL_EMAIL_HASH_PREFIX, CENTRAL_RPC, centralIdentityLabel, emailLookupHash,
  hashEmailInput, normalizeEmail, syncCentralSubscription,
} from '../src/lib/central-sync.mjs';

const origin = 'https://Clinic.Example.github.io/';
const email = 'Owner@Clinic.Example ';

const fakeStorage = () => {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: (k) => { map.delete(k); },
  };
};

const config = () => ({
  enabled: true,
  url: 'https://central.example.supabase.co',
  anonKey: 'publishable-fixture-key',
  error: '',
});

const activeAnswer = (extra = {}) => ({
  ok: true,
  allowed: true,
  status: 'active',
  tier: 'growth',
  code: 'ACTIVE',
  expires_at: '2027-01-01T00:00:00.000Z',
  grace_until: '2027-01-08T00:00:00.000Z',
  match_mode: 'email+url',
  ...extra,
});

/** A Response-like object, the shape the module reads (`text()` first, then `json()`). */
const reply = (payload, status = 200) => ({
  ok: status < 400,
  status,
  text: async () => JSON.stringify(payload),
});

/** What PostgREST answers when the function has no such signature. */
const missingFunction = () => reply({
  code: 'PGRST202',
  message: 'Could not find the function public.sync_clinic_subscription(p_email_hash, p_device_id, p_origin) in the schema cache',
  details: 'Searched for the function public.sync_clinic_subscription with parameters p_email_hash, p_device_id, p_origin.',
  hint: null,
}, 404);

/* ------------------------------------------------------------------ the digest */

test('the digest is over the address as Central matches it', async () => {
  const canonical = await emailLookupHash('owner@clinic.example');
  assert.match(canonical, /^[a-f0-9]{64}$/, 'sha-256, lowercase hex');
  // Case and surrounding space are not part of the identity: a licence pinned from
  // "Owner@Clinic.Example" must match a browser that typed " owner@clinic.example".
  assert.equal(await emailLookupHash(' Owner@Clinic.Example '), canonical);
  assert.equal(await emailLookupHash('OWNER@CLINIC.EXAMPLE'), canonical);
  assert.equal(await emailLookupHash('owner@clinic.example '), canonical);
  // Postgres' one-argument btrim() strips spaces only, so the hash trims an explicit ASCII set:
  // a tab or a newline pasted in with the address must not change the identity.
  assert.equal(await emailLookupHash('\tOWNER@Clinic.Example\n'), canonical, 'tabs and newlines are trimmed too');
  assert.equal(await emailLookupHash('  owner@clinic.example\r\n'), canonical);
  // …but a different address is a different digest.
  assert.notEqual(await emailLookupHash('someone@clinic.example'), canonical);
  // The normalisation used for the hash is the same function the address path uses — one
  // definition, so the two can never disagree about what "the same address" means.
  const viaManual = createHash('sha256')
    .update(`${CENTRAL_EMAIL_HASH_PREFIX}${hashEmailInput(email)}`, 'utf8')
    .digest('hex');
  assert.equal(await emailLookupHash(email), viaManual, 'documented construction, reproducible in SQL');
});

test('the separator is one PostgreSQL can actually hold', async () => {
  // NUL is not a legal character in a Postgres text value (chr(0) raises 54000), so a separator
  // of '\u0000' could never have been reproduced on the Central side. U+241F is three UTF-8
  // bytes and survives the round trip.
  assert.equal(CENTRAL_EMAIL_HASH_PREFIX.endsWith('\u241f'), true, 'U+241F, not NUL');
  assert.equal(Buffer.from(CENTRAL_EMAIL_HASH_PREFIX, 'utf8').length, 28, '25 ASCII + a 3-byte separator');
  assert.equal(Buffer.from(CENTRAL_EMAIL_HASH_PREFIX, 'utf8').includes(0), false, 'no NUL byte in the prefix');
});

test('there is no digest of nothing, and no digest without WebCrypto', async () => {
  assert.equal(await emailLookupHash(''), '');
  assert.equal(await emailLookupHash('   '), '');
  assert.equal(await emailLookupHash(null), '');
  const saved = globalThis.crypto;
  try {
    // A non-secure context has no `subtle`. The sync must fall back, not throw and not send an
    // empty digest — an empty digest matches nothing, which would read as "unlicensed".
    Object.defineProperty(globalThis, 'crypto', { value: {}, configurable: true, writable: true });
    assert.equal(await emailLookupHash(email), '');
  } finally {
    Object.defineProperty(globalThis, 'crypto', { value: saved, configurable: true, writable: true });
  }
});

/* ----------------------------------------------------------- what goes on the wire */

test('the address itself is never on the wire when a digest can be computed', async () => {
  const seen = [];
  const result = await syncCentralSubscription({
    config: config(), clinicId: 'clinic-1', email, origin, storage: fakeStorage(),
    fetchImpl: async (url, init) => { seen.push({ url, init }); return reply(activeAnswer()); },
  });

  assert.equal(seen.length, 1);
  const raw = seen[0].init.body;
  assert.equal(JSON.parse(raw).p_email, undefined, 'no fallback field carrying the address');
  assert.equal(JSON.parse(raw).p_email_hash, await emailLookupHash(email));
  assert.equal(raw.toLowerCase().includes('owner@'), false, 'the request body never mentions the address');
  assert.equal(JSON.stringify(seen[0].init.headers).toLowerCase().includes('owner@'), false, 'nor the headers');
  assert.equal(seen[0].url, `https://central.example.supabase.co/rest/v1/rpc/${CENTRAL_RPC}`);
  assert.equal(result.allowed, true);
  assert.equal(result.identity, 'hash', 'the result says which fact identified this clinic');
});

test('a Central that predates the migration is detected, not configured', async () => {
  const seen = [];
  const result = await syncCentralSubscription({
    config: config(), clinicId: 'clinic-1', email, origin, storage: fakeStorage(),
    fetchImpl: async (url, init) => {
      seen.push(JSON.parse(init.body));
      // the first call carries the digest and is refused for having no such function;
      // the second, with the address, is the only thing an older Central understands.
      return seen.length === 1 ? missingFunction() : reply(activeAnswer());
    },
  });

  assert.equal(seen.length, 2, 'exactly one retry');
  assert.equal(seen[0].p_email_hash, await emailLookupHash(email));
  assert.equal(seen[1].p_email, normalizeEmail(email));
  assert.equal(seen[1].p_email_hash, undefined, 'the retry does not carry both');
  assert.equal(result.allowed, true, 'a licensed clinic is not lost to a lagging server');
  assert.equal(result.identity, 'email', 'and the result says the address was used');
  assert.match(centralIdentityLabel(result.identity), /expects the address/);
});

test('only a missing function triggers the fallback — not a refusal, not an outage', async () => {
  const cases = [
    // a real verdict from Central: no retry, no second call
    { name: 'a refusal', make: () => reply({ ok: false, allowed: false, code: 'SUBSCRIPTION_PAUSED', status: 'paused' }), calls: 1 },
    // a 404 that is not about the signature (a wrong URL, say) must not be papered over
    { name: 'a plain 404', make: () => reply({ message: 'Not found' }, 404), calls: 1 },
    // 5xx is an outage: the sealed lease keeps the clinic open, and no address is sent
    { name: 'a 500', make: () => reply({ message: 'boom' }, 503), calls: 1 },
  ];
  for (const c of cases) {
    const seen = [];
    await syncCentralSubscription({
      config: config(), clinicId: 'clinic-1', email, origin, storage: fakeStorage(),
      now: new Date('2026-12-02T09:00:00.000Z'),
      fetchImpl: async (url, init) => { seen.push(JSON.parse(init.body)); return c.make(); },
    });
    assert.equal(seen.length, c.calls, `${c.name}: must not spend the address on a retry`);
    assert.equal(seen[0].p_email, undefined, `${c.name}: the address was never sent`);
  }
});

test('an empty address sends neither a digest nor a lie', async () => {
  const seen = [];
  await syncCentralSubscription({
    config: config(), clinicId: 'clinic-1', email: '', origin, storage: fakeStorage(),
    fetchImpl: async (url, init) => { seen.push(JSON.parse(init.body)); return reply({ ok: false, code: 'MISSING_IDENTITY', status: 'unlicensed' }); },
  });
  assert.equal(seen.length, 1);
  assert.deepEqual(seen[0], {
    p_email: '', p_origin: 'https://clinic.example.github.io', p_device_id: seen[0].p_device_id,
  }, 'url-only matching still works, and no empty digest is sent');
});

/* ------------------------------------------------------------------ the promise */

test('the finding is closed in the module, not just in the docs', async () => {
  const { readFileSync } = await import('node:fs');
  const { fileURLToPath } = await import('node:url');
  const { dirname, join } = await import('node:path');
  const root = join(dirname(fileURLToPath(import.meta.url)), '..');
  const source = readFileSync(join(root, 'src/lib/central-sync.mjs'), 'utf8');
  // The old shape — a body built straight from the address — must not come back.
  assert.doesNotMatch(source, /p_email: normalizedEmail,\s*\n\s*p_origin/, 'the plaintext body builder is gone');
  assert.match(source, /p_email_hash: hashedEmail/);
  // The sync does not send the address as well "for compatibility": that would defeat it, so
  // exactly one builder may carry a real address — the one used for an older Central — and the
  // health-check probe carries an empty one.
  assert.equal((source.match(/p_email: normalizedEmail/g) ?? []).length, 1, 'one place may send a real address');
  assert.match(source, /CENTRAL_PROBE_BODY = Object\.freeze\(\{ p_email: ''/);
});
