/**
 * SEC-16 — the Central migration, gated.
 *
 * The migration is applied to a project whose keys are not here. What *can* be gated is everything
 * that would make applying it wrong, and everything that would make it rot:
 *
 *   1. **The vendored schema is the real one.** It is pinned by sha256, so when the authority
 *      repository moves, this file stops matching and somebody re-reads the migration on purpose.
 *   2. **Central's function is never edited.** Not "tested that it still behaves" — the migration
 *      may not contain a `create or replace function public.sync_clinic_subscription_legacy` at
 *      all. A rename plus a resolver cannot drift; a copy can.
 *   3. **The digest is the client's, character for character** — the one drift that would make a
 *      licence that exists read as missing.
 *   4. **It is additive, idempotent and transactional**, targets the tables that actually exist in
 *      Central (`public.subscriptions.customer_email`), and refuses to guess.
 *
 * `npm run qa:central` executes the same files against the real schema in PostgreSQL-in-WASM; this
 * file is the part that runs with no database at all, including in CI.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';

// The digest prefix is a **server** constant since 1.60.0. The browser no longer computes it: the owner's address
// stopped leaving the device when the client-side platform call was deleted, and this file now pins the platform's
// own migration rather than a client/server pair.
const CENTRAL_EMAIL_HASH_PREFIX = 'myclinic:central:email:v1' + String.fromCharCode(9247);
const hashEmailInput = (raw) => String(raw ?? '').replace(/^[ \t\r\n\f\v]+|[ \t\r\n\f\v]+$/g, '').toLowerCase();

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const MIGRATION = 'supabase/central/2026-12-02-owner-email-hash.sql';
const ROLLBACK = 'supabase/central/2026-12-02-owner-email-hash.rollback.sql';
const VENDOR = 'supabase/central/vendor/myClinicLicenseAuthority-schema-v4.sql';

const migration = read(MIGRATION);
const rollback = read(ROLLBACK);
const vendor = read(VENDOR);
const source = read('supabase/central/vendor/SOURCE.md');
const doc = read('docs/CENTRAL-EMAIL-HASH.md');

/** Executable lines only: a rule that mentions `delete` in prose is not a `delete`. */
const code = (sql) => sql.split('\n').filter((line) => !/^\s*--/.test(line)).join('\n');
const MIGRATION_CODE = code(migration);
const ROLLBACK_CODE = code(rollback);

/* --------------------------------------------------------------- the fixture is the real thing */

test('the vendored schema is Central v4, pinned by digest', () => {
  assert.match(vendor, /myClinic License Authority — Single Source-of-Truth Database Schema \(v4\)/);
  assert.match(vendor, /create table if not exists public\.subscriptions/);
  assert.match(vendor, /create or replace function public\.sync_clinic_subscription\(/);
  assert.match(vendor, /'refused-attempt-audit'/, 'schema v3 is present');
  assert.match(vendor, /'activity-log-and-invoices'/, 'schema v4 is present');

  const sha = createHash('sha256').update(vendor, 'utf8').digest('hex');
  assert.ok(source.includes(sha),
    `the vendored schema does not match the sha256 recorded in SOURCE.md (${sha}) — refresh it deliberately, then re-read the migration`);
  assert.match(source, /da36c7be4938acee46a6ff63ec81ac5ee63d0af2/,
    'and the commit it came from is recorded, so the drift is attributable');
});

test('the migration targets the columns Central actually has', () => {
  // A migration written against an imagined schema is the failure this whole file exists to catch.
  assert.match(MIGRATION_CODE, /alter table public\.subscriptions\s+add column if not exists customer_email_hash text/i);
  assert.match(MIGRATION_CODE, /alter table public\.subscriptions\s+drop constraint if exists subscriptions_customer_email_hash_valid/i);
  assert.equal(MIGRATION_CODE.includes('clinic_subscriptions'), false,
    'there is no `clinic_subscriptions` table in Central — that was the model this replaced');
  assert.equal(MIGRATION_CODE.includes('owner_email '), false,
    'and no `owner_email` column: Central calls it `customer_email`');
});

/* ---------------------------------------------------- Central's function is untouched, always */

test("Central's RPC body is never copied or rewritten", () => {
  // The load-bearing rule of the whole design. A copy drifts on Central's next release, and a stale
  // licence check fails in the worst direction, so the migration is only ever allowed to rename it.
  assert.equal(/create or replace function public\.sync_clinic_subscription_legacy/i.test(MIGRATION_CODE), false,
    'the migration must not define the legacy function — it renames the one Central ships');
  assert.equal(/create or replace function public\.sync_clinic_subscription_legacy/i.test(ROLLBACK_CODE), false);
  assert.match(MIGRATION_CODE, /alter function public\.sync_clinic_subscription\(text, text, text\)\s+rename to sync_clinic_subscription_legacy/i,
    'it renames it instead');
  assert.match(ROLLBACK_CODE, /alter function public\.sync_clinic_subscription_legacy\(text, text, text\)\s+rename to sync_clinic_subscription/i,
    'and the rollback renames it back');
  // The rename is a three-way decision, made by comparing bodies:
  //   no 3-arg under the public name  -> nothing to do (a re-run);
  //   3-arg, no legacy copy           -> the first run: rename;
  //   3-arg and a legacy copy that match -> `schema.sql` was re-run; drop the duplicate;
  //   3-arg and a legacy copy that differ -> stop and let a human look.
  assert.match(MIGRATION_CODE, /select md5\(p\.prosrc\) into v_public_src[\s\S]{0,300}v_legacy_src/,
    'both bodies are digested before anything is moved');
  assert.match(MIGRATION_CODE, /if v_public_src is null then[\s\S]{0,200}elsif v_legacy_src is null then[\s\S]{0,200}elsif v_public_src = v_legacy_src then[\s\S]{0,400}else[\s\S]{0,300}raise exception/,
    'and the four cases are handled explicitly, with a refusal for the one it cannot decide');
});

/* ---------------------------------------------------------------- the digest, character for character */

test('the SQL digest is defined once, and no client computes it any more', () => {
  // The prefix and separator are the platform's contract with its own past rows. Nothing in `src/` may rebuild this
  // digest: the only paths that touch it are this migration, its verification script, and the function that applies
  // a verdict — all server-side.
  const clientSources = ['src/lib', 'src/pages', 'src/components'];
  const offenders = [];
  const walk = (dir) => {
    for (const entry of readdirSync(new URL(`../${dir}/`, import.meta.url), { withFileTypes: true })) {
      const rel = `${dir}/${entry.name}`;
      if (entry.isDirectory()) { walk(rel); continue; }
      if (!/\.(mjs|js|jsx)$/.test(entry.name)) continue;
      const body = readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
      if (/central:email:v1|owner_email_hash|digest\(/.test(body)) offenders.push(rel);
    }
  };
  for (const dir of clientSources) walk(dir);
  assert.deepEqual(offenders, [], 'the email digest is computed server-side only');
  assert.equal(CENTRAL_EMAIL_HASH_PREFIX.endsWith(String.fromCharCode(9247)), true, 'v1 label plus U+241F');
  assert.ok(MIGRATION_CODE.includes(`'myclinic:central:email:v1' || chr(9247)`),
    'the migration concatenates the same prefix with the same separator, in one function');
  assert.equal(/chr\(\s*0\s*\)/.test(MIGRATION_CODE), false,
    'chr(0) is refused by PostgreSQL outright, so it can never be the separator');
  assert.equal(MIGRATION_CODE.includes('\u0000'), false, 'and no literal NUL either');
  // One place computes it: the helper. Everything else calls the helper.
  assert.equal((MIGRATION_CODE.match(/extensions\.digest|\bdigest\s*\(/g) ?? []).length, 1,
    'exactly one digest() call in the whole migration');
  assert.match(MIGRATION_CODE, /create or replace function public\.owner_email_hash\(p_email text\)/i);
  assert.match(MIGRATION_CODE, /public\.owner_email_hash\(/i, 'and the backfill calls it by name');
});

test('the normalisation is one explicit character set on both sides', () => {
  // `btrim(x)` strips spaces only; `String.trim()` also strips tabs and newlines. An address pasted
  // with a trailing newline hashed differently on the two sides until both trimmed one explicit set.
  const escapes = (text) => [...text.matchAll(/\\[trnfv]/g)].map((m) => m[0]).sort().join('');
  // `(?<!\w)` so that the `E` inside 'ACTIVE', 'status' is not read as an E-string prefix.
  const sqlSets = [...MIGRATION_CODE.matchAll(/(?<![A-Za-z0-9_])E'([^']*)'/g)].map((m) => m[1]);
  assert.ok(sqlSets.length >= 3, `${sqlSets.length} explicit trim sets`);
  for (const set of sqlSets) {
    assert.equal(set.startsWith(' '), true, 'the set starts with a space, as the browser does');
    assert.equal(escapes(set), escapes('\\t\\r\\n\\f\\v'), `the set is exactly space + \\t\\r\\n\\f\\v: ${JSON.stringify(set)}`);
  }
  // The one place that still normalises is the SQL helper; the reference implementation below is what the vector test
  // checks it against. If a future client ever hashes an address again, this is the set it must trim.
  assert.equal(hashEmailInput('\t A@B.example \r\n'), 'a@b.example');
  assert.equal(hashEmailInput(' owner@clinic.example '), 'owner@clinic.example');
});

/* ------------------------------------------------------------- safe to apply, safe to re-run */

test('the migration is one transaction, so a guard cannot leave half of it applied', () => {
  assert.equal(MIGRATION_CODE.trim().startsWith('begin;'), true);
  assert.equal(MIGRATION_CODE.includes('commit;'), true);
  assert.equal(/^\s*(begin|commit|rollback)\s*;/gm.test(MIGRATION_CODE.replace(/^\s*begin\s*;|^\s*commit\s*;/gm, '')), false,
    'exactly one begin/commit pair');
  // Including the resolver: a renamed function with no resolver in front would make every new
  // client get PGRST202 and fall back to sending the address.
  const commitAt = MIGRATION_CODE.indexOf('commit;');
  for (const marker of ['rename to sync_clinic_subscription_legacy', 'create or replace function public.sync_clinic_subscription(']) {
    assert.ok(MIGRATION_CODE.indexOf(marker) < commitAt, `${marker} happens before the commit`);
  }
});

test('it is additive: nothing is dropped except the function it recreates', () => {
  assert.equal(/\bdelete\s+from\b/i.test(MIGRATION_CODE), false, 'no deletes');
  assert.equal(/\btruncate\b/i.test(MIGRATION_CODE), false, 'no truncates');
  assert.equal(/\bdrop\s+table\b/i.test(MIGRATION_CODE), false, 'no dropped tables');
  assert.equal(/\bdrop\s+column\b/i.test(MIGRATION_CODE), false, 'no dropped columns');
  // One `drop function` is allowed, and only for the duplicate that a `schema.sql` re-run leaves
  // behind — guarded by a body comparison, never blind.
  const drops = [...MIGRATION_CODE.matchAll(/drop\s+function[^;]*/gi)].map((m) => m[0].replace(/\s+/g, ' ').trim());
  assert.deepEqual(drops, ['drop function public.sync_clinic_subscription(text, text, text)'],
    'the only drop is the duplicate a schema reload re-creates');
  assert.match(MIGRATION_CODE, /v_public_src = v_legacy_src/, 'and it happens only when the bodies match');
  assert.equal(/alter column customer_email/i.test(MIGRATION_CODE), false, 'the address column is left alone');
  assert.match(MIGRATION_CODE, /create index if not exists idx_subscriptions_customer_email_hash/i);
});

test('the backfill is row-scoped and cannot rewrite a digest that already agrees', () => {
  const update = MIGRATION_CODE.match(/update public\.subscriptions[\s\S]*?;/i)?.[0] ?? '';
  assert.ok(update, 'the backfill exists');
  assert.match(update, /where s\.customer_email is not null/i);
  assert.match(update, /customer_email_hash is distinct from public\.owner_email_hash/i,
    'it only touches rows whose digest disagrees with the address');
  assert.equal((MIGRATION_CODE.match(/set customer_email_hash/gi) ?? []).length, 1, 'one write to the column');
});

test('a trigger owns the digest, so a subscription created tomorrow is not born unlicensed', () => {
  // `create_subscription_with_license()` and `update_subscription_routing()` write customer_email
  // directly. Without this, a new subscription would have no digest and its clinic would be told
  // "no subscription" — the exact failure the change exists to prevent.
  assert.match(MIGRATION_CODE, /create or replace function public\.touch_customer_email_hash\(\)/i);
  assert.match(MIGRATION_CODE, /before insert or update of customer_email on public\.subscriptions/i);
  assert.match(MIGRATION_CODE, /new\.customer_email_hash := public\.owner_email_hash\(new\.customer_email\)/i);
  assert.match(MIGRATION_CODE, /drop trigger if exists trg_subscriptions_email_hash/i, 'idempotent');
});

test('it refuses to guess when the data would collapse', () => {
  assert.match(MIGRATION_CODE, /raise exception '.*appear twice in public\.subscriptions/i,
    'two rows the digest cannot tell apart stop the migration');
  assert.match(MIGRATION_CODE, /raise exception 'backfill left % row\(s\) whose digest does not match/i,
    'a digest that disagrees with its own address stops it');
  assert.match(MIGRATION_CODE, /owner_email_hash\(\) returned null for a non-empty address/i,
    'and so does a project where pgcrypto is out of reach');
  const commitAt = MIGRATION_CODE.indexOf('commit;');
  for (const guard of ['returned null for a non-empty address', 'appear twice in public.subscriptions', 'digest does not match']) {
    assert.ok(MIGRATION_CODE.indexOf(guard) < commitAt, `${guard} is checked before the commit`);
  }
});

test('the public surface is one function, defaulted, and it is the resolver', () => {
  const creates = [...MIGRATION_CODE.matchAll(/create or replace function public\.sync_clinic_subscription\(([\s\S]*?)\)\s*returns/gi)];
  assert.equal(creates.length, 1, 'exactly one function is created under the public name');
  const params = creates[0][1];
  for (const name of ['p_email_hash', 'p_origin', 'p_device_id', 'p_email']) {
    assert.match(params, new RegExp(`${name}\\s+text\\s+default`, 'i'), `${name} is defaulted`);
  }
  assert.match(MIGRATION_CODE, /revoke all on function public\.sync_clinic_subscription_legacy\(text, text, text\)\s+from public, anon, authenticated/i,
    'the function behind it is taken off the public surface, by name and by role');
  assert.match(MIGRATION_CODE, /grant execute on function public\.sync_clinic_subscription\(text, text, text, text\) to anon, authenticated/i);
  assert.match(MIGRATION_CODE, /security definer/i);
  assert.match(MIGRATION_CODE, /set search_path = public, extensions/i);
});

test('the stored addresses are not deleted by the migration', () => {
  assert.equal(/set customer_email = null/i.test(MIGRATION_CODE), false,
    'nulling the addresses is a retention decision, and it stays out of the script');
  assert.match(migration, /--\s*update public\.subscriptions set customer_email = null/,
    'the statement is present, commented, with its reasoning');
});

test('the rollback is a rename, and keeps the data', () => {
  assert.match(ROLLBACK_CODE, /drop function if exists public\.sync_clinic_subscription\(text, text, text, text\)/i);
  assert.equal(/create or replace function/i.test(ROLLBACK_CODE), false,
    'it recreates nothing — the original body was never destroyed');
  assert.equal(/drop column/i.test(ROLLBACK_CODE), false);
  assert.equal(/\bdelete\s+from\b/i.test(ROLLBACK_CODE), false);
  assert.match(ROLLBACK_CODE, /grant execute on function public\.sync_clinic_subscription\(text, text, text\) to anon, authenticated/i,
    'and it puts anon back on the three-argument function');
});

test('the pre-flight and the verifier are read-only, and test what they claim', () => {
  for (const file of ['supabase/central/preflight.sql', 'supabase/central/verify-applied.sql']) {
    const sql = read(file).split('\n').filter((l) => !/^\s*--/.test(l)).join('\n');
    assert.equal(/\b(insert|update|delete|truncate|drop|alter|create|grant|revoke)\b/i.test(sql), false,
      `${file} must only read: an operator pastes it into a live project`);
  }
  const pre = read('supabase/central/preflight.sql');
  // The one guard that is likely to stop a real migration, predicted from the data instead of the
  // error message: two rows one digest cannot tell apart.
  assert.match(pre, /having count\(\*\) > 1/i);
  assert.match(pre, /duplicate_identities/);
  assert.match(pre, /pgcrypto is reachable/i);
  assert.match(pre, /already migrated\?/, 'and it says so when it is a re-run');
});

test('the SQL the operator pastes to verify itself is gated too', () => {
  // A verification script that has drifted is worse than none: it prints green over a migration
  // that did not take. Its one hard-coded value is the digest test vector, and that vector is
  // recomputed here from the client's own constants.
  const verify = read('supabase/central/verify-applied.sql');
  const vector = /'([a-f0-9]{64})'/.exec(verify)?.[1];
  assert.ok(vector, 'the file carries one digest test vector');
  const expected = createHash('sha256')
    .update(Buffer.from(CENTRAL_EMAIL_HASH_PREFIX + hashEmailInput('owner@clinic.example'), 'utf8'))
    .digest('hex');
  assert.equal(vector, expected,
    'the vector in verify-applied.sql must be the digest the client computes — refresh it when the prefix moves');
  // And it must not write anything: it is pasted into a live project's SQL Editor.
  assert.equal(/\b(insert|update|delete|truncate|drop|alter|create)\b/i.test(verify.split('\n').filter((l) => !/^\s*--/.test(l)).join('\n')), false,
    'the verification script only reads');
});

/* ------------------------------------------------------------- what the repository promises */

test('the documents name the files that exist, not a snippet that drifted', () => {
  assert.ok(doc.includes(MIGRATION), 'the runbook names the migration file');
  assert.ok(doc.includes('npm run qa:central'), 'and the script that proves it');
  assert.ok(doc.includes('myClinicLicenseAuthority'), 'and the repository the schema came from');
  assert.equal(/written out below/i.test(doc), false,
    'the runbook no longer describes the migration as a snippet to copy out of the document');
  assert.match(doc, /It is still \*\*not\s+applied\*\*/, 'while still being honest that it is unapplied');
  assert.ok(read('supabase/central/README.md').includes('vendor/'), 'the README points at the vendored schema');
});
