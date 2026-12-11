/**
 * myClinic offline-first sync engine.
 *
 * Design contract
 * ---------------
 * 1. Every write goes to the local cache first (optimistic) and is appended to a
 *    durable outbox. The UI never waits for the network.
 * 2. The outbox is replayed in order when connectivity returns. Each mutation
 *    carries a client-generated id, so replay is idempotent: a retry after a
 *    timeout cannot create a duplicate row.
 * 3. Conflicts are resolved per field with a documented policy, never silently:
 *
 *      policy              when it applies                     winner
 *      ---------------------------------------------------------------------
 *      server-wins         money & audit fields                server
 *      client-wins         the row was created locally and     client
 *                          has never been on the server
 *      merge-by-field      ordinary edits                      newest
 *                          (last-writer-wins on the fields     change per
 *                           that actually changed)             field
 *      manual              status / paid_paise / total_paise    neither
 *                          changed on both sides since the      (surfaced
 *                          local base version                  to the user)
 *
 * 4. Nothing is ever dropped silently: a conflict that needs a human is queued in
 *    `conflicts` and surfaced in the UI with both versions.
 */

export const TABLES = ['staff', 'patients', 'appointments', 'consultations', 'invoices', 'day_closes', 'reminders'];

/**
 * Which offline bookkeeping columns each table actually has, mirroring §1 of
 * supabase/schema.sql.
 *
 * Assuming they were everywhere was a real outage. `staff` and `invoices` have no
 * `client_updated_at`, so every queued staff edit — and every queued invoice
 * create, which sent `client_id` — came back 400 / PGRST204 ("Could not find the
 * 'client_updated_at' column of 'staff'"). That error is neither a conflict nor a
 * network failure, so the operation was retried forever *and* held up every write
 * queued behind it.
 *
 * Idempotent replay does not depend on `client_id`: the client generates the row's
 * primary key too, so a replayed insert hits the duplicate key and is recognised
 * as already applied. `client_id` therefore stays an optimisation, not a
 * requirement.
 */
export const OFFLINE_COLUMNS = {
  patients:      { client_id: true,  client_updated_at: true },
  appointments:  { client_id: true,  client_updated_at: true },
  consultations: { client_id: true,  client_updated_at: true },
  day_closes:    { client_id: true,  client_updated_at: false },
  reminders:     { client_id: true,  client_updated_at: false },
  invoices:      { client_id: false, client_updated_at: false },
  staff:         { client_id: false, client_updated_at: false },
};

/** True when `table` declares `column` — the client must not send it otherwise. */
export function supportsColumn(table, column) {
  return Boolean(OFFLINE_COLUMNS[table]?.[column]);
}

/** The tables that carry a last-local-edit stamp. */
export const CLIENT_STAMPED = Object.keys(OFFLINE_COLUMNS).filter((t) => OFFLINE_COLUMNS[t].client_updated_at);

/** Add `client_updated_at` only where the database has a column to put it in. */
export function stampUpdate(table, patch, at) {
  return supportsColumn(table, 'client_updated_at') ? { ...patch, client_updated_at: at } : patch;
}

/**
 * The column PostgREST or Postgres named as missing, or null.
 *
 *   {"code":"PGRST204","message":"Could not find the 'client_updated_at' column of 'staff' in the schema cache"}
 *   column "client_updated_at" of relation "staff" does not exist
 */
export function unknownColumn(error) {
  const msg = String(error?.message ?? error ?? '');
  const m = msg.match(/Could not find the '([A-Za-z0-9_]+)' column/i)
    || msg.match(/column ["']?([A-Za-z0-9_]+)["']? of relation/i)
    || msg.match(/column ["']?([A-Za-z0-9_]+)["']? does not exist/i);
  return m ? m[1] : null;
}

/**
 * Tables where an update to a missing row should *create* it rather than raise a
 * "deleted at the clinic" conflict.
 *
 * `profiles` is the one row this applies to: its primary key is the signed-in
 * user's own id, so a profile row that is not there does not mean somebody
 * deleted it — it means this account predates the trigger that writes one, or the
 * row was never created. Telling a doctor "someone at the clinic deleted your
 * account profile" and asking them to discard their own name is nonsense: the row
 * is theirs, the id is known, and writing it is the whole fix.
 */
export const UPSERT_ON_MISSING = ['profiles'];

/** Fields where an automatic merge is never acceptable. */
export const MANUAL_FIELDS = {
  invoices: ['total_paise', 'paid_paise', 'status', 'lines', 'method'],
  appointments: ['status', 'token_no'],
  consultations: ['diagnoses', 'prescription'],
  patients: ['code'],
  staff: ['role', 'clinic_id', 'user_id'],
  // A day is closed once: the snapshot and the count must not be merged by halves.
  day_closes: ['totals', 'closed_on', 'counted_cash_paise', 'variance_paise'],
  // The send log is evidence, so it is appended, never merged.
  reminders: ['draft_key', 'status', 'channel', 'body'],
};

/** Fields the server always owns once a row exists. */
const SERVER_OWNED = ['id', 'created_at', 'updated_at', 'clinic_id'];

import { cacheFailureReason, decryptEntry, encryptEntry, isCryptoAtRestAvailable } from './cache-crypto.mjs';
import { ensureCacheKey, forgetCacheKey, listKeyOwners, readCacheKey } from './cache-key.js';
import { noteFault } from './global-errors.mjs';

/**
 * How long a cached clinic may sit on a device.
 *
 * It was twenty-four hours, which is not a shift: a machine signed in on Monday morning
 * still held Monday's patients at Tuesday breakfast. Twelve hours covers the longest
 * clinic day including the evening catch-up, and anything older is not data anybody is
 * about to need offline.
 */
export const SHIFT_TTL_MS = 12 * 60 * 60 * 1000;
const CACHE_TTL_MS = SHIFT_TTL_MS;

export function cacheKey(userId, clinicId) {
  return `myclinic.cache.v2.${userId ?? 'anon'}.${clinicId ?? 'none'}`;
}
const OUTBOX_KEY = (userId) => `myclinic.outbox.v2.${userId ?? 'anon'}`;
const META_KEY = 'myclinic.sync.meta';
const CONFLICT_KEY = (userId) => `myclinic.conflicts.v1.${userId ?? 'anon'}`;

/**
 * Where the same work lives while the machine is unattended (SEC-05b, second half).
 *
 * The queue is written **synchronously** on every save — that is the durability guarantee, and
 * WebCrypto cannot do that. So the plaintext queue is what a crash-safe save produces, and the
 * encryption happens at the one moment when waiting is free: **when the device locks**. While
 * somebody is working, the queue is plaintext in `localStorage`, exactly as a save needs it to
 * be; from the moment the idle lock covers the screen (10 minutes idle, 2 minutes hidden, or
 * anyone pressing "Lock now"), what is on disk is ciphertext under the same non-extractable key
 * as the clinic snapshot. Unlocking, booting a locked session, and signing out all unseal it
 * first — and sign-out deletes the key, so a device that is signed out cannot open either form.
 *
 * The two prefixes are *inside* `myclinic.outbox.` / `myclinic.conflicts.` on purpose: every
 * existing scan — `pendingWork`, `clearAllCache` — already treats that namespace as clinical
 * data, so a sealed queue can never be mistaken for something safe to leave behind.
 */
const SEALED_OUTBOX_KEY = (userId) => `myclinic.outbox.sealed.v1.${userId ?? 'anon'}`;
const SEALED_CONFLICT_KEY = (userId) => `myclinic.conflicts.sealed.v1.${userId ?? 'anon'}`;

/** Which stores are sealed, and how to reach them. One table so the two stay in step. */
const WORK_STORES = [
  { name: 'outbox', plain: OUTBOX_KEY, sealed: SEALED_OUTBOX_KEY },
  { name: 'conflicts', plain: CONFLICT_KEY, sealed: SEALED_CONFLICT_KEY },
];

/* ------------------------------------------------------------------ storage */

function safeParse(raw) {
  if (!raw) return null;
  try { return JSON.parse(raw); } catch { return null; }
}

/**
 * Read a snapshot back, decrypting it (SEC-05b).
 *
 * Asynchronous because the key is a `CryptoKey` in IndexedDB and WebCrypto is async. That is
 * the price of the guarantee: a synchronous encryption either needs a key we can read the
 * bytes of, or a cipher we wrote ourselves. Neither is worth having.
 *
 * A snapshot that cannot be read is **not** an error — it is re-derivable from the server, so
 * every failure below returns null and the caller does a cold start. Only a genuinely
 * unexpected failure reaches `noteFault`, because an unreadable cache is a fact about this
 * device, not a bug in the clinic's data.
 */
export async function readCache(userId, clinicId, now = Date.now()) {
  const stored = safeParse(localStorage.getItem(cacheKey(userId, clinicId)));
  if (!stored) return null;

  let entry = stored;
  if (stored.v && stored.iv && stored.ct) {
    const key = await readCacheKey(userId);
    if (!key) return null;                 // the key was shredded: the bytes are noise now
    try {
      entry = await decryptEntry(stored, key, { userId, clinicId });
    } catch (e) {
      const why = cacheFailureReason(e);
      if (why === 'unreadable') noteFault(e, 'Reading the encrypted offline copy');
      return null;
    }
  }
  // A pre-5b entry is plaintext `{ savedAt, state }`. It stays readable for exactly one more
  // write, and the next `writeCache` replaces it with ciphertext — no migration pass, no
  // window where a support call needs somebody to clear browser data.
  if (!entry?.savedAt || !entry.state) return null;
  if (now - entry.savedAt > CACHE_TTL_MS) return null;   // expired, never reused
  return entry;
}

/**
 * Queue a snapshot to be encrypted and stored.
 *
 * Deliberately synchronous and cheap: it is called from inside React state updaters, up to
 * several times a second while somebody types. The plaintext it carries lives in memory and
 * is written a moment later; if the tab dies in between, the snapshot is stale by one edit
 * and the server is still the truth. Nothing here can lose a *change* — that is the outbox,
 * which is a different store and is not touched by this.
 */
const pendingWrites = new Map();
let writeChain = Promise.resolve();
let flushQueued = false;

export function writeCache(userId, clinicId, state, now = Date.now()) {
  pendingWrites.set(cacheKey(userId, clinicId), { userId, clinicId, entry: { savedAt: now, state } });
  if (flushQueued) return;
  flushQueued = true;
  writeChain = writeChain.then(async () => {
    flushQueued = false;
    const batch = [...pendingWrites.entries()];
    pendingWrites.clear();
    for (const [key, { userId: owner, clinicId: clinic, entry }] of batch) {
      try {
        if (!isCryptoAtRestAvailable()) {
          // No secure context (an old browser, or a page served over plain http). Writing
          // plaintext is worse than writing nothing for anybody who reads this, so the app
          // still works — but the fact is recorded rather than hidden.
          localStorage.setItem(key, JSON.stringify(entry));
          noteFault(new Error('This browser cannot encrypt the offline copy — it was stored unencrypted.'), 'Saving the offline copy');
          continue;
        }
        if (!localStorage.getItem(key) && !entry.state) continue;
        const cryptoKey = await ensureCacheKey(owner);
        const envelope = await encryptEntry(entry, cryptoKey, { userId: owner, clinicId: clinic });
        localStorage.setItem(key, JSON.stringify({ savedAt: entry.savedAt, ...envelope }));
      } catch (e) {
        // Encryption failed for a reason that is not quota — most often the key store is
        // blocked (private mode, site data denied). Keep the app usable offline by storing
        // plaintext, but never quietly: the same note the no-WebCrypto path raises.
        if (/quota|denied|storage/i.test(String(e?.message ?? ''))) continue;
        try {
          localStorage.setItem(key, JSON.stringify(entry));
          noteFault(e, 'Saving the encrypted offline copy — stored unencrypted instead');
        } catch (inner) {
          noteFault(inner, 'Saving the offline copy');   // quota after all: nothing persisted
        }
      }
    }
  }).catch(() => { /* the chain must never reject: one bad write cannot stop the next */ });
}

/** Wait for every queued write to land. Used by sign-out and by the tests. */
export function flushCacheWrites() { return writeChain; }

/** Any cached clinic for this account, when the one we asked for is gone. */
export async function readAnyCache(userId, now = Date.now()) {
  const prefix = `myclinic.cache.v2.${userId}.`;
  for (let i = 0; i < localStorage.length; i += 1) {
    const key = localStorage.key(i);
    if (!key || !key.startsWith(prefix)) continue;
    const clinicId = key.slice(prefix.length);
    const entry = await readCache(userId, clinicId, now);
    if (entry) return entry;
  }
  return null;
}

/**
 * Delete cached workspaces whose TTL has passed.
 *
 * readCache() refuses an expired entry, which is enough to stop the app showing
 * stale data — but the bytes were still on the device, and a device that is never
 * signed out never cleared them. Called on boot, so the 24-hour promise is about
 * storage as well as about the read path.
 */
export function purgeExpiredCache(now = Date.now()) {
  const doomed = [];
  for (let i = 0; i < localStorage.length; i += 1) {
    const k = localStorage.key(i);
    if (!k || !k.startsWith('myclinic.cache.')) continue;
    const entry = safeParse(localStorage.getItem(k));
    if (!entry || !entry.savedAt || now - entry.savedAt > CACHE_TTL_MS) doomed.push(k);
  }
  doomed.forEach((k) => localStorage.removeItem(k));
  return doomed.length;
}

/**
 * What is still waiting on this device, across every account that has signed in on it.
 *
 * The count is the point. A sign-out that is simply *refused* while work is queued
 * (`assertNoPendingWork` below) turned a data-safety guard into a trap: on a shared
 * front-desk machine the next person cannot sign the previous one out, so a full clinic
 * stays readable on the counter. The number lets the screen ask a real question —
 * "one change has not synced; discard it or send it first?" — instead of a wall.
 */
export function pendingWork(storage = globalThis.localStorage) {
  const summary = { outbox: 0, conflicts: 0, sealed: 0, unreadable: false, accounts: 0, accountIds: [] };
  const accounts = new Set();
  for (let i = 0; i < storage.length; i += 1) {
    const key = storage.key(i);
    if (!key) continue;
    // A queue that is sealed (the device locked before this pass) is work that certainly exists
    // and certainly cannot be read right now. Counting it as zero would let a sign-out delete a
    // doctor's unsynced notes without ever having shown them to anybody, so it is counted as
    // pending *and* as unreadable — the two states that block a silent clear.
    if (key.startsWith('myclinic.outbox.sealed.') || key.startsWith('myclinic.conflicts.sealed.')) {
      summary.sealed += 1;
      summary.unreadable = true;
      accounts.add(key.replace(/^myclinic\.(?:outbox|conflicts)\.sealed\.v\d+\./, ''));
      continue;
    }
    const isOutbox = key.startsWith('myclinic.outbox.');
    const isConflicts = key.startsWith('myclinic.conflicts.');
    if (!isOutbox && !isConflicts) continue;
    let value;
    try { value = JSON.parse(storage.getItem(key)); } catch { summary.unreadable = true; continue; }
    if (!Array.isArray(value)) { summary.unreadable = true; continue; }
    if (isOutbox) summary.outbox += value.length;
    else summary.conflicts += value.length;
    // One account can own two keys (a queue and its conflicts); count the account once.
    if (value.length) accounts.add(key.replace(/^myclinic\.(?:outbox|conflicts)\.v\d+\./, ''));
  }
  summary.accounts = accounts.size;
  // Named, because work queued by a *different* sign-in on this machine cannot be sent
  // or exported by this one — the screen has to say that instead of offering a button
  // that would produce an empty file.
  summary.accountIds = [...accounts];
  return summary;
}

/** Fail closed if any account on this device has unsynced or unresolved work. */
export function assertNoPendingWork(storage = globalThis.localStorage) {
  const summary = pendingWork(storage);
  if (summary.unreadable) throw new Error('A saved sync queue cannot be read. Resolve it before signing out.');
  if (summary.outbox || summary.conflicts) {
    throw new Error('This device has unsynced or unresolved changes. Open Offline & sync and resolve them before signing out.');
  }
}

/**
 * Wipe clinical device data.
 *
 * `force` is what a deliberate "sign out and discard" passes: the person was shown the
 * count and chose. Without it the guard stands, so nothing is deleted by a path that
 * never asked.
 */
export async function clearAllCache({ force = false } = {}) {
  if (!force) assertNoPendingWork();
  // Let any write in flight land first, then drop the *keys* before the bytes: if the tab dies
  // between the two, what is left on disk is ciphertext nobody can open (crypto-shredding).
  await flushCacheWrites().catch((e) => noteFault(e, 'Flushing the cache before sign-out'));
  pendingWrites.clear();
  for (const owner of await listKeyOwners()) await forgetCacheKey(owner);
  const doomed = [];
  for (let i = 0; i < localStorage.length; i += 1) {
    const k = localStorage.key(i);
    if (k && (k.startsWith('myclinic.cache.') || k.startsWith('myclinic.outbox.') || k.startsWith('myclinic.conflicts.'))) doomed.push(k);
  }
  doomed.forEach((k) => localStorage.removeItem(k));
  return doomed.length;
}

/* -------------------------------------------------------------------- outbox */
function readWorkList(key) {
  const raw = localStorage.getItem(key);
  if (raw == null) return [];
  let parsed;
  try { parsed = JSON.parse(raw); } catch { throw new Error('The saved sync queue is unreadable. Do not clear browser data; contact support.'); }
  if (!Array.isArray(parsed)) throw new Error('The saved sync queue is invalid. Do not clear browser data; contact support.');
  return parsed;
}
function writeWorkList(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); }
  catch { throw new Error('This device could not save the sync queue. The change was not saved; free storage or reconnect and try again.'); }
}
/* ------------------------------------------------- the queue while unattended */

/**
 * Encrypt the queued work, then remove the plaintext. Called when the device locks.
 *
 * Order matters and is the same rule as sign-out: the ciphertext is written **before** the
 * plaintext is deleted, so a tab that dies halfway leaves two readable copies of work that was
 * already safely on disk — never zero. If the key store is unavailable (a browser with
 * WebCrypto but no IndexedDB, or a non-secure `http://` deployment) nothing is touched: the
 * queue stays plaintext and the caller surfaces why, rather than encrypting into a form this
 * device could not open again.
 */
export async function sealOfflineWork(userId) {
  if (!isCryptoAtRestAvailable()) return { sealed: false, reason: 'no-crypto' };
  let key;
  try {
    key = await ensureCacheKey(userId);
  } catch (e) {
    noteFault(e, 'Sealing unsynced work while the device is locked');
    return { sealed: false, reason: 'no-key' };
  }

  let sealed = 0;
  for (const store of WORK_STORES) {
    let ops;
    try {
      ops = readWorkList(store.plain(userId));
    } catch {
      // An unreadable queue is not sealed and not deleted: turning garbage into nothing is the
      // one outcome that loses a change. It stays exactly as it is, and the UI says so.
      continue;
    }
    if (!ops.length) continue;
    const envelope = await encryptEntry({ savedAt: Date.now(), state: ops }, key, { userId, clinicId: store.name });
    localStorage.setItem(store.sealed(userId), JSON.stringify(envelope));
    localStorage.removeItem(store.plain(userId));
    sealed += 1;
  }
  return { sealed: sealed > 0, stores: sealed };
}

/**
 * Decrypt the queued work back into its plaintext form. Called at unlock, at boot when the
 * device was left locked, and before the sign-out dialog needs a count or a send.
 *
 * **Nothing is lost on failure.** A queue that cannot be decrypted — the key was shredded by a
 * sign-out in another tab, or the bytes were tampered with — keeps its ciphertext where it is
 * and is reported as unreadable, because unlike the clinic snapshot this data cannot be
 * re-derived from the server. `merge` is not decoration either: if a write raced the unseal, the
 * two lists are combined in order rather than one overwriting the other.
 */
export async function unsealOfflineWork(userId) {
  let key = null;
  const restored = { outbox: 0, conflicts: 0, unreadable: false, reason: '' };

  for (const store of WORK_STORES) {
    const raw = localStorage.getItem(store.sealed(userId));
    if (!raw) continue;
    let envelope;
    try { envelope = JSON.parse(raw); } catch { envelope = null; }
    if (!envelope) { restored.unreadable = true; restored.reason = restored.reason || 'unreadable'; continue; }

    if (!key) {
      try { key = await readCacheKey(userId); } catch { key = null; }
      if (!key) {
        restored.unreadable = true;
        restored.reason = restored.reason || 'no-key';
        continue;
      }
    }

    let decrypted;
    try {
      decrypted = await decryptEntry(envelope, key, { userId, clinicId: store.name });
    } catch (e) {
      restored.unreadable = true;
      restored.reason = restored.reason || cacheFailureReason(e);
      continue;
    }
    const sealedOps = Array.isArray(decrypted?.state) ? decrypted.state : [];

    // A plaintext list written after the seal (a save that landed between lock and seal) is
    // appended, not discarded. Identity is `op_id` for work and `id` for conflicts.
    let current = [];
    try { current = readWorkList(store.plain(userId)); } catch { current = []; }
    const seen = new Set(sealedOps.map((op) => op?.op_id ?? op?.id).filter(Boolean));
    const merged = [...sealedOps, ...current.filter((op) => !seen.has(op?.op_id ?? op?.id))];

    writeWorkList(store.plain(userId), merged);
    localStorage.removeItem(store.sealed(userId));
    restored[store.name] = merged.length;
  }

  return { ...restored, ok: !restored.unreadable };
}

/** Is there work on this device that is still sealed? Used by the boot path and by diagnostics. */
export function hasSealedWork(userId) {
  return WORK_STORES.some((store) => localStorage.getItem(store.sealed(userId)) != null);
}

export function readOutbox(userId) { return readWorkList(OUTBOX_KEY(userId)); }
export function writeOutbox(userId, ops) { writeWorkList(OUTBOX_KEY(userId), ops); }
export function readConflicts(userId) { return readWorkList(CONFLICT_KEY(userId)); }
export function writeConflicts(userId, conflicts) { writeWorkList(CONFLICT_KEY(userId), conflicts); }

// These legacy writes cannot provide atomic clinical/financial finalization or safe numbering.
/** `patients` joined this list after a clinic owner reported entering real patient records into a
 *  live build: a patient row queued to the outbox is a record the operator believes exists and the
 *  server may never have confirmed. A patient code allocated on the client can also collide. Viewing,
 *  demo mode and every un-numbered table are unaffected. */
export const GUARDED_FINAL_TABLES = Object.freeze(['patients', 'appointments', 'consultations', 'invoices', 'day_closes', 'staff', 'clinics']);
/**
 * What a refused write says.
 *
 * It used to list clinical work, billing, patient records, staff and clinic settings as disabled — which became
 * untrue one slice at a time (§36–§40 gave every one of those a server path), and the last one, the queue's
 * attendance row, got its own door in §42. So no live screen reaches this function any more: it is the belt
 * behind the braces, the thing that refuses a write if a call site is added back by accident. The words say what
 * did not happen and do not claim a feature is missing when it is not.
 */
const GUARDED_LABELS = Object.freeze({
  patients: 'patient', consultations: 'visit', invoices: 'bill', day_closes: 'day-close',
  staff: 'roster', clinics: 'clinic-setting', appointments: 'queue',
});

export function guardedWriteMessage(table) {
  if (table === 'appointments') {
    // Called in, arrived, completed and no-show have been server-confirmed since schema 42
    // (`set_appointment_status()`), so this branch is a guard against a call site being added back, not a
    // description of what the product cannot do. It names the door that does work and stops there.
    return 'A queue status change was not saved through the local queue: called in, arrived, completed and '
      + 'no-show are moved by the server. Nothing was queued.';
  }
  const label = GUARDED_LABELS[table] ?? 'that';
  return `That ${label} change was not saved: this screen still uses a write path the server does not confirm. `
    + 'Nothing was queued.';
}

export function assertFinalWriteAvailable(mode, table) {
  if (mode === 'live' && GUARDED_FINAL_TABLES.includes(table)) {
    throw new Error(guardedWriteMessage(table));
  }
}
export function containsGuardedWrites(ops) { return ops.some((op) => GUARDED_FINAL_TABLES.includes(op.table)); }

/**
 * Tables that may be written live **only** through `store.updateNow`, which is confirm-first by
 * construction: it refuses to run offline, reads the current row, refuses a save when another device
 * changed the same field, writes `where id = … and updated_at = …` so a lost race cannot overwrite,
 * and persists *the row the server returned*. Nothing is queued, so nothing can be replayed twice.
 *
 * `clinics` qualifies because a settings row is one row: no numbering, no money moving, no multi-row
 * atomic boundary, and the database already restricts the update to the clinic owner
 * (`clinics_owner_write`). That is exactly the set of risks the stop exists for, and none of them is
 * present here. Everything that creates a branch, moves a patient, records a payment or closes a day
 * stays guarded: those still need the transactional RPCs in docs/SERVER-CONFIRMED-WRITES.md.
 */
export const CONFIRM_FIRST_TABLES = Object.freeze(['clinics']);

/** Preserve new operations appended while an earlier snapshot was replaying. */
export function mergeReplayedOutbox(snapshot, current, remaining) {
  const attempted = new Set(snapshot.map((op) => op.op_id));
  const retained = new Map(remaining.map((op) => [op.op_id, op]));
  return current.flatMap((op) => attempted.has(op.op_id) ? (retained.has(op.op_id) ? [retained.get(op.op_id)] : []) : [op]);
}

/**
 * Append an operation to the outbox.
 * `op.op_id` identifies the queued operation; `op.id` is the id of the row it
 * targets. They are deliberately different keys — conflating them was a real bug.
 */
export function enqueue(userId, op, { coalesce = true } = {}) {
  const ops = readOutbox(userId);
  const record = { ...op, op_id: op.op_id ?? newClientId(), attempts: op.attempts ?? 0 };

  // Coalesce rapid edits of the same row into one pending operation.
  if (coalesce && record.type === 'update') {
    const prior = ops.find((o) => o.type === 'update' && o.table === record.table && o.id === record.id);
    if (prior) {
      prior.patch = { ...prior.patch, ...record.patch };
      prior.attempts = 0;
      prior.queued_at = record.queued_at;
      writeOutbox(userId, ops);
      return prior;
    }
  }
  ops.push(record);
  writeOutbox(userId, ops);
  return record;
}

/** Stable id for a locally created row so replay is idempotent. */
export function newClientId() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}

/* ---------------------------------------------------------------- conflicts */

/**
 * Three-way merge of a local patch against the server row using the base version
 * the client last saw. Returns { patch, conflicts } where `conflicts` lists fields
 * needing a human decision.
 */
export function mergeFields({ table, base, local, remote }) {
  const manual = MANUAL_FIELDS[table] ?? [];
  const patch = {};
  const conflicts = [];

  // `local` is a patch: a key that is absent was not changed on this device.
  // Iterating only its keys is what keeps `undefined` out of the outgoing UPDATE.
  const keys = Object.keys(local ?? {});
  for (const key of keys) {
    if (SERVER_OWNED.includes(key)) continue;
    const localChanged = !same(local[key], base?.[key]);
    const remoteChanged = !same(remote?.[key], base?.[key]);
    if (!localChanged && !remoteChanged) continue;
    if (localChanged && !remoteChanged) { patch[key] = local[key]; continue; }
    if (!localChanged && remoteChanged) continue;              // server already has it
    // Both sides changed the same field.
    if (same(local[key], remote[key])) continue;               // converged by luck
    if (manual.includes(key)) {
      conflicts.push({ field: key, local: local[key], remote: remote[key] });
    } else {
      patch[key] = local[key];                                 // newest local edit wins
    }
  }
  // Money and status move as one unit: if any manual field needs a decision, hold
  // back every locally-changed manual field so the human resolves a coherent
  // financial state instead of half of one.
  const manualConflicts = conflicts.filter((c) => manual.includes(c.field));
  if (manualConflicts.length) {
    for (const key of manual) {
      if (key in patch) {
        if (!conflicts.some((c) => c.field === key)) {
          conflicts.push({ field: key, local: patch[key], remote: remote?.[key] });
        }
        delete patch[key];
      }
    }
  }

  return { patch, conflicts };
}

function same(a, b) {
  if (a === b) return true;
  if (a == null && b == null) return true;
  if (typeof a === 'object' || typeof b === 'object') {
    try { return JSON.stringify(a) === JSON.stringify(b); } catch { return false; }
  }
  return false;
}

/**
 * Decide what to do with a failed replay.
 * Returns 'retry' | 'drop' | 'conflict' | 'fatal'.
 */
export function classifySyncError(error, status) {
  const msg = String(error?.message ?? error ?? '').toLowerCase();
  const code = String(error?.code ?? '');
  if (/offline|failed to fetch|networkerror|load failed|timeout|timed out/.test(msg)) return 'retry';
  if (status === 0 || status === 408 || status === 429 || (status >= 500 && status < 600)) return 'retry';
  if (code === '23505' || /duplicate key/.test(msg)) return 'drop';        // already applied
  if (code === '23503' || /foreign key/.test(msg)) return 'retry';          // parent not synced yet
  if (code === '23514' || code === '42501' || /permission denied|row-level security|violates check/.test(msg)) return 'conflict';
  if (status === 404 || code === 'PGRST116') return 'conflict';             // row vanished remotely
  if (code === 'PGRST204' || /could not find the '.*' column|column .* does not exist/.test(msg)) return 'repair';
  if (status === 401 || status === 403) return 'retry';                     // session refresh pending
  return 'fatal';
}

/**
 * How many times a *permanent* failure is retried before it is put in front of a
 * human. Without a cap, one un-sendable row sits at the head of the outbox and
 * every later write waits behind it — which is what a browser full of repeating
 * 400s looks like from the outside.
 */
export const MAX_SYNC_ATTEMPTS = 5;

/** Exponential backoff with jitter, hard-capped so a device never sleeps for minutes. */
export const MAX_BACKOFF_MS = 30000;
export function backoffMs(attempts, rand = Math.random()) {
  const base = 1000 * 2 ** Math.max(0, attempts - 1);
  const jittered = base * (0.75 + rand * 0.5);
  return Math.round(Math.min(MAX_BACKOFF_MS, jittered));
}

/* --------------------------------------------------------------- watermark */

export function readSyncMeta() { return safeParse(localStorage.getItem(META_KEY)) ?? {}; }
export function writeSyncMeta(patch) {
  try { localStorage.setItem(META_KEY, JSON.stringify({ ...readSyncMeta(), ...patch })); } catch { /* quota or private mode: the watermark is cosmetic and recomputed after the next flush */ }
}

/** Human label for a queued/pending operation, used in the sync UI. */
export function describeOp(op, patients = []) {
  const who = patients.find((p) => p.id === (op.row?.patient_id ?? op.patch?.patient_id))?.full_name;
  const nouns = {
    patients: 'patient', appointments: 'appointment', consultations: 'consultation',
    invoices: 'invoice', staff: 'staff member',
  };
  const noun = nouns[op.table] ?? op.table;
  const verb = { create: 'Created', update: 'Edited', delete: 'Deleted', appointment_status: 'Updated' }[op.type] ?? 'Changed';
  return `${verb} ${noun}${who ? ` · ${who}` : ''}`;
}

/* ------------------------------------------------------------------ replay */

/**
 * Replay the outbox against a database adapter. Pure enough to unit-test: the
 * adapter is the only side effect, so a fake database exercises the whole
 * idempotency, merge and conflict machinery without a network.
 *
 * db = {
 *   selectOne(table, filter)  -> row | null      (filter: { id } | { client_id })
 *   insert(table, row)        -> row
 *   update(table, id, patch)  -> row
 *   remove(table, id)         -> void
 * }
 *
 * Returns { remaining, conflicts, errors, stopped } where `remaining` is the ops
 * still to retry, `conflicts` need a human, and `stopped` is the error that
 * halted the run (network) so the caller can back off.
 */
/**
 * Run one write, and if the server says a column does not exist, drop just that
 * column and try once more.
 *
 * A device running a newer build than the database is normal during an upgrade
 * (and permanent if someone forgets the SQL). Losing one field is recoverable;
 * losing the whole write — forever — is not.
 */
async function writeWithColumnRepair(run, payload, onRepair) {
  try {
    return await run(payload);
  } catch (e) {
    const column = unknownColumn(e);
    if (!column || !Object.prototype.hasOwnProperty.call(payload, column)) throw e;
    const stripped = { ...payload };
    delete stripped[column];
    const saved = await run(stripped);
    onRepair(column);
    return saved;
  }
}

export async function replayOutbox({ ops, db, now = () => new Date().toISOString() }) {
  const remaining = [...ops];
  const conflicts = [];
  const applied = [];
  const repaired = [];
  let stopped = null;

  const drop = (op) => {
    const i = remaining.findIndex((o) => o.op_id === op.op_id);
    if (i >= 0) remaining.splice(i, 1);
  };

  for (const op of ops) {
    if (stopped) break;
    try {
      if (op.type === 'create') {
        const row = { ...op.row, client_id: op.row.client_id ?? op.client_id };
        delete row._offline;
        if (!supportsColumn(op.table, 'client_id')) delete row.client_id;
        // Dedupe on the client id where it exists, otherwise on the primary key the
        // client generated — either way a replay of the same create lands once.
        const probe = supportsColumn(op.table, 'client_id')
          ? { client_id: op.row.client_id ?? op.client_id }
          : { id: row.id };
        if (probe.client_id || probe.id) {
          const existing = await db.selectOne(op.table, probe);
          if (existing) { drop(op); applied.push({ op, row: existing, deduped: true }); continue; }
        }
        const saved = await writeWithColumnRepair(
          (payload) => db.insert(op.table, payload),
          row,
          (column) => repaired.push({ op_id: op.op_id, table: op.table, column }),
        );
        drop(op);
        applied.push({ op, row: saved, deduped: false });
      } else if (op.type === 'update') {
        const current = await db.selectOne(op.table, { id: op.id });
        if (!current && UPSERT_ON_MISSING.includes(op.table)) {
          // First write for this row: create it with the edit already applied.
          const row = { id: op.id, ...op.patch };
          const saved = await writeWithColumnRepair(
            (payload) => db.insert(op.table, payload),
            row,
            (column) => repaired.push({ op_id: op.op_id, table: op.table, column }),
          );
          drop(op);
          applied.push({ op, row: saved, created: true });
          continue;
        }
        if (!current) {
          conflicts.push({
            id: op.op_id, table: op.table, kind: 'deleted-remotely',
            // `recordId` travels so the screen can offer "Recreate" with the right
            // primary key — the op id is the queue's, not the row's.
            recordId: op.id, local: op.patch, remote: null, opId: op.op_id, at: now(),
          });
          drop(op);
          continue;
        }
        const { patch, conflicts: fieldConflicts } = mergeFields({
          table: op.table, base: op.base ?? null, local: op.patch, remote: current,
        });
        if (fieldConflicts.length) {
          conflicts.push({
            id: `${op.op_id}:${fieldConflicts.map((f) => f.field).join(',')}`,
            table: op.table, kind: 'field', fields: fieldConflicts,
            recordId: op.id, local: op.patch, remote: current, opId: op.op_id, at: now(),
          });
        }
        if (Object.keys(patch).length) {
          const saved = await writeWithColumnRepair(
            (payload) => db.update(op.table, op.id, payload),
            stampUpdate(op.table, patch, now()),
            (column) => repaired.push({ op_id: op.op_id, table: op.table, column }),
          );
          applied.push({ op, row: saved });
        }
        drop(op);
      } else if (op.type === 'delete') {
        await db.remove(op.table, op.id);
        drop(op);
        applied.push({ op, row: null });
      }
    } catch (e) {
      const verdict = classifySyncError(e, Number(e?.status ?? 0));
      if (verdict === 'drop') { drop(op); applied.push({ op, row: null, deduped: true }); continue; }
      if (verdict === 'conflict') {
        conflicts.push({
          id: op.op_id, table: op.table, kind: 'rejected',
          message: e.message ?? 'The server rejected this change.',
          recordId: op.id, local: op.patch ?? op.row, remote: null, opId: op.op_id, at: now(),
        });
        drop(op);
        continue;
      }
      // A permanent failure that has already been retried MAX_SYNC_ATTEMPTS times
      // goes to a human instead of blocking every later write. The queue keeps
      // draining; the sync screen shows what could not be saved.
      const attempts = (op.attempts ?? 0) + 1;
      if ((verdict === 'fatal' || verdict === 'repair') && attempts >= MAX_SYNC_ATTEMPTS) {
        conflicts.push({
          id: op.op_id, table: op.table, kind: 'rejected',
          message: e.message ?? 'The server refused this change.',
          local: op.patch ?? op.row, remote: null, opId: op.op_id, at: now(), attempts,
        });
        drop(op);
        continue;
      }

      // retry / fatal — keep it queued with a backoff stamp, stop the run.
      const i = remaining.findIndex((o) => o.op_id === op.op_id);
      if (i >= 0) {
        remaining[i] = {
          ...op, attempts, last_error: e.message ?? String(e),
          next_attempt_at: Date.now() + backoffMs(attempts),
        };
      }
      stopped = { op, error: e, verdict };
      break;
    }
  }

  return { remaining, conflicts, applied, repaired, stopped };
}
