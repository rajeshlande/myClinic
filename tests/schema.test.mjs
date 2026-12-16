import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { ROLES, can } from '../src/lib/permissions.js';
import { APP_VERSION, SCHEMA_VERSION } from '../src/lib/version.js';
import { registryProblems, rowFor, releasedVersions } from './helpers/schema-registry.mjs';
import { GATES } from '../scripts/release-gate.mjs';

/**
 * Guards on `supabase/schema.sql`.
 *
 * These are not a substitute for running the file — `supabase/schema-tests.sql`
 * does that against a real Postgres. They are the cheap checks that catch the two
 * mistakes that stopped schema 8 from applying at all, plus a few structural
 * properties the file depends on, in the second it takes `npm test` to run.
 */
const sql = readFileSync(new URL('../supabase/schema.sql', import.meta.url), 'utf8');

/**
 * A `schema_migrations` row records the release that *first* shipped its level — so the version in it
 * is history, not `APP_VERSION`. Comparing every row with the current build asserted that no level can
 * be older than the release in progress, which went red on the first patch bump and invited a rewrite
 * of the historical rows. The per-section assertions below check that the level and its name are
 * registered; `tests/helpers/schema-registry.mjs` checks what the recorded version must be.
 */
const registryRow = (n, name) => new RegExp(`\\(${n}, '${name}', '\\d+\\.\\d+\\.\\d+'`);

/** SQL with `--` comments removed, so prose about a bug is not read as the bug. */
const code = sql.replace(/--[^\n]*/g, '');

/** The body of `create or replace function public.<name>(` up to its closing `$$;`. */
function functionBody(name) {
  const start = sql.indexOf(`create or replace function public.${name}(`);
  assert.ok(start !== -1, `public.${name}() is not defined in schema.sql`);
  const end = sql.indexOf('$$;', start);
  return sql.slice(start, end);
}

test('btrim/ltrim/rtrim are never given the BOTH/FROM form', () => {
  // `btrim(x, '-')` is a function with two arguments. `trim(both '-' from x)` is
  // the standard form. Mixing them is a syntax error, and because the migration
  // runs its body through EXECUTE the error surfaces as "at or near both" on a
  // half-applied database rather than at the line that caused it.
  const offenders = [...code.matchAll(/\b(btrim|ltrim|rtrim)\s*\(\s*(both|leading|trailing)\b/gi)];
  assert.deepEqual(offenders.map((m) => m[0]), []);
  for (const m of code.matchAll(/\b(btrim|ltrim|rtrim)\s*\(([^();]*\bfrom\b[^();]*)\)/gi)) {
    assert.fail(`invalid ${m[1]}() call: ${m[0]}`);
  }
});

test('the slug rule lives in one function and the migration calls it', () => {
  assert.match(sql, /create or replace function public\.clinic_slug\(\s*p_name text\s*\)/);
  const body = functionBody('clinic_slug');
  // the fallback the URL needs when a name has no ASCII letters at all
  assert.match(body, /'clinic'/, 'clinic_slug should fall back to a literal slug');
  assert.match(body, /btrim\([\s\S]*'-'[\s\S]*\)/, "clinic_slug should trim end hyphens with btrim(x, '-')");
  assert.match(sql, /base := left\(public\.clinic_slug\(r\.name\), 32\);/);
});

test('public_book does not name a variable after a column', () => {
  // `code text;` next to `patients.code` makes every reference ambiguous, and the
  // failure only appears when a stranger books with a phone nobody has used yet.
  const body = functionBody('public_book');
  assert.doesNotMatch(body, /^\s*code\s+text/m, 'a variable named `code` is ambiguous with patients.code');
  assert.match(body, /patient_code text;/);
  assert.match(body, /patient_code := 'PT-'/);
});

test('every security definer function pins search_path', () => {
  const re = /create or replace function public\.(\w+)\([^]*?\$\$/g;
  const unpinned = [];
  for (const m of sql.matchAll(re)) {
    const head = m[0];
    if (!/security definer/i.test(head)) continue;
    if (!/set search_path/i.test(head)) unpinned.push(m[1]);
  }
  assert.deepEqual(unpinned, [], `definer functions without a pinned search_path: ${unpinned.join(', ')}`);
});

test('schema 47 puts the second factor in front of the money doors, and only there', () => {
  // S-1 of the audit: the step-up was enforced in React and nowhere else, so a stolen password was
  // an `aal1` token that could POST straight to the four functions that move money or rewrite the
  // clinic. The guard is the last thing in the file, so the last definition of each door is the one
  // with the guard in it — that is what this reads.
  const block = sql.slice(sql.indexOf('§47 · THE BOUNDARY ASKS FOR THE FACTOR'));
  assert.ok(block.length > 1000, 'the block exists');

  for (const door of ['record_payment', 'issue_invoice', 'void_invoice', 'save_clinic_settings']) {
    assert.match(block, new RegExp(`alter function public\\.${door}\\(uuid, jsonb\\) rename to ${door}_impl`),
      `${door} moves its body behind a door`);
    const wrapper = block.slice(block.indexOf(`create or replace function public.${door}(`));
    const body = wrapper.slice(0, wrapper.indexOf('end $fn$'));
    assert.match(body, /if not public\.aal_ok\(\) then/, `${door} asks the guard`);
    assert.match(body, /raise exception 'mfa:stepup' using errcode = '42501'/, `${door} names the refusal`);
    assert.match(body, new RegExp(`return public\\.${door}_impl\\(`), `${door} then does the work`);
    assert.match(block, new RegExp(`revoke all on function public\\.${door}_impl\\(uuid, jsonb\\) from public, anon, authenticated`),
      `the body is not a second door`);
  }

  // The guard itself: an aal2 session passes, a signed-out operator passes, and the floor only
  // applies to an account that actually holds a factor. Enrolment is a nag, not a wall.
  const guard = block.slice(block.indexOf('create or replace function public.aal_ok()'));
  const guardBody = guard.slice(0, guard.indexOf('end $fn$'));
  assert.match(guardBody, /if v_uid is null then\s+return true/, 'no browser, no step-up');
  assert.match(guardBody, /if v_aal = 'aal2' then\s+return true/, 'the presented factor passes');
  assert.match(guardBody, /from auth\.mfa_factors f[\s\S]*?f\.status = 'verified'/, 'enrolment is read, not assumed');
  assert.match(guardBody, /exception when insufficient_privilege or undefined_table then[\s\S]*?return true/,
    'an unreadable auth schema fails open rather than locking a clinic out');
  assert.match(block, /revoke all on function public\.aal_ok\(\) from public, anon, authenticated/,
    'the guard is internal');

  // What is deliberately not here, so nobody "completes" the list later without the decision.
  assert.doesNotMatch(block, /alter function public\.save_staff/, 'save_staff is team:write, not a step-up capability');
});

test('schema 47 puts the public caller budget on an address the caller does not choose', () => {
  const block = sql.slice(sql.indexOf('§47 · THE BOUNDARY ASKS FOR THE FACTOR'));
  for (const [fn, limit] of [['public_book', 30], ['public_booking_lookup', 60], ['public_cancel_booking', 40], ['public_booking_token', 60]]) {
    const wrapper = block.slice(block.indexOf(`create or replace function public.${fn}(`));
    const body = wrapper.slice(0, wrapper.indexOf('end $fn$'));
    assert.match(body, new RegExp(`public\\.anon_rate_hit\\('[a-z]+:ip', v_ip, ${limit}, 3600\\)`), `${fn} spends an address budget`);
    assert.match(body, /v_ip text := public\.anon_caller_ip\(\)/, `${fn} takes the address from the platform header`);
    assert.match(body, /if v_ip <> '' and/, `${fn} does not put every caller without a header in one budget`);
  }
});

test('the ten public RPCs are executable by anon and nothing else is granted to it', () => {
  // A set, not a list: schema 17 drops public_book to change its signature and
  // re-grants it afterwards, so the same function is granted twice by design.
  const granted = [...new Set(
    [...sql.matchAll(/grant execute on function public\.(\w+)\([^)]*\) to anon/gi)].map((m) => m[1]),
  )];
  assert.deepEqual(granted.sort(), [
    'public_book', 'public_booking_busy', 'public_booking_lookup', 'public_booking_token',
    'public_cancel_booking', 'public_clinic_profile',
    // Schema 46: the waiting-room board is the second public surface, and like the booking
    // RPCs it publishes numbers only.
    // Schema 49: the two doors into a patient's own place in that room. `claim` is keyed on a
    // mobile number and a name and may answer with the token and the position and nothing else;
    // `by_code` is keyed on the booking reference the desk shares, which is 28^8 wide, and may
    // therefore name the doctor and the time.
    'public_queue_by_code', 'public_queue_claim',
    'public_waiting_board',
  ]);
});

test('the booking RPC that took a new argument re-grants itself after the drop', () => {
  // Dropping a function drops its privileges with it. The migration that replaced
  // public_book with an 8-argument version has to grant it back, or the public
  // booking page stops working on the next deploy.
  const block = sql.slice(sql.indexOf('§17 · THE AUDIT FIXES'));
  assert.match(block, /drop function if exists public\.public_book\(text, uuid, date, time, text, text, text\)/);
  assert.match(block, /grant execute on function public\.public_book\(text, uuid, date, time, text, text, text, uuid\) to anon/);
  assert.match(block, /p_client uuid default null/);
});

test('the operator licence switch is not granted to the tenant', () => {
  const block = sql.slice(sql.indexOf('§17 · THE AUDIT FIXES'));
  assert.match(block, /revoke all on function public\.set_license_status\(uuid, text\) from public, authenticated/);
  assert.match(block, /grant execute on function public\.set_license_status\(uuid, text\) to service_role/);
});

test('the booking RPCs are revoked from public before being handed to anon', () => {
  for (const fn of ['public_clinic_profile', 'public_booking_busy', 'public_book', 'public_booking_lookup', 'public_cancel_booking']) {
    assert.match(
      sql,
      new RegExp(`revoke all on function public\\.${fn}\\([^)]*\\) from public;`, 'i'),
      `${fn} should be revoked from public`,
    );
  }
});

test('schema 8 does not skip itself when its own objects are missing', () => {
  // A paste that stopped half-way can leave app_meta at 8 with the functions gone.
  // The migration therefore asks for public_book as well as the version number.
  const block = sql.slice(sql.indexOf('do $migration$', sql.indexOf('§8 · PUBLIC BOOKING')));
  assert.match(block, /public\.app_schema_version\(\) >= 8[\s\S]{0,400}proname = 'public_book'/);
});

test('the file is one transaction, so a failure leaves nothing behind', () => {
  assert.match(sql.trimStart(), /^--[^\n]*\n[\s\S]*?\nbegin;/);
  assert.match(sql.trimEnd(), /commit;$/);
});

test('every dollar-quoted block is closed', () => {
  const tags = new Map();
  for (const m of sql.matchAll(/\$([a-z_]*)\$/gi)) {
    const tag = m[1] || '';
    tags.set(tag, (tags.get(tag) || 0) + 1);
  }
  for (const [tag, count] of tags) {
    assert.equal(count % 2, 0, `dollar-quote $${tag}$ opens ${count} times (even expected)`);
  }
});

/** The `create table ... ( … );` block for one table. */
function tableBlock(name) {
  const start = sql.indexOf(`create table if not exists public.${name} (`);
  assert.notEqual(start, -1, `public.${name} is not created in schema.sql`);
  const end = sql.indexOf('\n);', start);
  return sql.slice(start, end);
}

test('the offline capability map matches the columns the schema actually has', async () => {
  // This is the guard for the outage that started it all: the client stamped
  // client_updated_at on every table and sent client_id to every table, but only
  // some of them declare those columns. PostgREST answers 400 / PGRST204 and the
  // outbox retried forever.
  const { OFFLINE_COLUMNS } = await import('../src/lib/offline.js');
  for (const [table, caps] of Object.entries(OFFLINE_COLUMNS)) {
    const block = tableBlock(table);
    assert.equal(/\bclient_id\b/.test(block), caps.client_id,
      `${table}.client_id: client says ${caps.client_id}, schema says ${/\bclient_id\b/.test(block)}`);
    assert.equal(/\bclient_updated_at\b/.test(block), caps.client_updated_at,
      `${table}.client_updated_at: client says ${caps.client_updated_at}, schema says ${/\bclient_updated_at\b/.test(block)}`);
  }
});

test('the migration registry knows about schema 8', () => {
  assert.match(sql, /\(8, 'public-booking', '1\.11\.0'/);
  assert.match(sql, /set schema_version = 8/);
});

test('schema 20 branch policies keep the schema 17 cross-clinic guards', () => {
  // Replacing the visit/invoice policies for branch access must not silently
  // re-open IDOR: a row may still only name a patient and doctor of its clinic.
  //
  // The block ends where §21 begins, not at the end of the file: later sections restate these same
  // policies (schema 51 rewrote all 34 of them) and each restatement carries the guards again, which
  // would make a count over "§20 onwards" pass for the wrong reason — and hide a §20 that had lost one.
  const next = sql.indexOf('-- §21 · ', sql.indexOf('§20 · v1.41.0'));
  assert.notEqual(next, -1, '§21 no longer follows §20 in schema.sql');
  const block = sql.slice(sql.indexOf('§20 · v1.41.0'), next);
  for (const [table, count] of [['appointments', 2], ['consultations', 2], ['invoices', 1]]) {
    const matches = [...block.matchAll(new RegExp(
      `where p\\.id = patient_id and p\\.clinic_id = ${table}\\.clinic_id`, 'g',
    ))];
    assert.equal(matches.length, count, `${table} must keep ${count} patient-ownership check(s)`);
  }
  assert.match(block, /where sd\.id = doctor_id and sd\.clinic_id = appointments\.clinic_id/);
  assert.match(block, /where sd\.id = doctor_id and sd\.clinic_id = consultations\.clinic_id/);
  assert.match(block, /doctor_id is null or exists \(select 1 from public\.staff sd/);
});

test('schema 20 adds branches without changing create_clinic() or destructive SQL', () => {
  const block = sql.slice(sql.indexOf('§20 · v1.41.0'));
  assert.match(block, /set schema_version = 20/);
  assert.match(block, /\(20, 'branches', '1\.41\.0'/);
  assert.match(block, /create table if not exists public\.branches \(/);
  assert.match(block, /create table if not exists public\.staff_branches \(/);
  assert.match(block, /alter table public\.profiles add column if not exists active_branch_id/);
  for (const table of ['appointments', 'consultations', 'invoices']) {
    assert.match(block, new RegExp(`alter table public\\.${table} add column if not exists branch_id`));
  }
  for (const fn of ['create_branch', 'set_staff_branches', 'set_active_branch']) {
    assert.match(block, new RegExp(`grant execute on function public\\.${fn}\\([^)]*\\) to authenticated`));
  }
  assert.match(block, /create trigger appointments_tag_branch/);
  assert.match(block, /create trigger clinics_default_branch/);
  assert.match(block, /create trigger staff_default_branch/);
  assert.match(block, /create trigger branches_owner_assignment/);
  assert.match(block, /execute function public\.tag_branch\(\)/);
  assert.doesNotMatch(block, /delete\s+from/i, 'schema 20 retires assignments with active=false, not DELETE');
  // The final function body is untouched: default branches are made by a trigger.
  const start = sql.lastIndexOf('create or replace function public.create_clinic(');
  const createClinic = sql.slice(start, sql.indexOf('$$;', start));
  assert.match(createClinic, /public\.next_clinic_slug\(clinic_name\)/);
  assert.doesNotMatch(createClinic, /public\.branches/, 'create_clinic() keeps its schema-19 body');
});


test('schema 21 scopes day close and carries a branch on invitations', () => {
  const block = sql.slice(sql.indexOf('§21 ·'));
  assert.match(block, /migration 21 · app v1\.42\.0/);
  assert.match(block, /set schema_version = 21/);
  assert.match(sql, /do \$keep_accept_invite\$[\s\S]*app_schema_version\(\) >= 21/, 'a re-run must not restore the old accept_invite body');
  assert.match(block, /\(21, 'branch-views', '1\.42\.0'/);
  assert.match(block, /alter table public\.profiles add column if not exists branch_scope text not null default 'all'/);
  assert.match(block, /alter table public\.day_closes alter column branch_id set not null/);
  assert.match(block, /create policy day_closes_write[\s\S]{0,260}can_access_branch/);
  assert.match(block, /create policy day_closes_update[\s\S]{0,360}can_access_branch/);
  assert.match(block, /create or replace function public\.set_branch_scope\(p_scope text\)/);
  assert.match(block, /only a clinic owner can view all branches/);
  assert.match(block, /create or replace function public\.invite_staff\([\s\S]{0,320}p_branch uuid\s*\)/);
  assert.match(block, /update public\.staff_branches[\s\S]{0,220}active = false/);
  assert.match(block, /set active_branch_id = inv\.branch_id, branch_scope = 'branch'/);
  assert.doesNotMatch(block, /\bdelete\s+from\b/i, 'schema 21 stays additive');
  assert.doesNotMatch(block, /\bdrop\s+column\b/i, 'no column is dropped');
  assert.doesNotMatch(block, /\bdrop\s+table\b/i, 'no table is dropped');
});

/* ---------------------------------------------------------------- SEC-01 */

test('schema 23 makes the booking reference a credential, not a guessable code', () => {
  const from = sql.indexOf('§23 · THE BOOKING REFERENCE IS A CREDENTIAL');
  const block = sql.slice(from, sql.indexOf('§24 · THE ANON SURFACE HAS A SPEED LIMIT', from));
  assert.ok(block.length > 2000, 'schema 23 is in the file');

  // 1. unique across every clinic — the old index was (clinic_id, booking_ref), which
  //    is what let two clinics issue the same reference.
  assert.match(block, /drop index if exists public\.appointments_booking_ref_key/);
  assert.match(block, /create unique index if not exists appointments_booking_ref_global\s*\n\s*on public\.appointments \(booking_ref\)/);
  assert.doesNotMatch(block, /appointments_booking_ref_global[\s\S]{0,120}clinic_id/,
    'the new index must not be scoped to a clinic again');

  // 2. drawn from a CSPRNG, not from random()'s LCG. Comments are stripped first:
  //    the explanation of the old bug must not read as the bug.
  const strip = (text) => text.replace(/--[^\n]*/g, '');
  const genStart = block.indexOf('function public.new_booking_ref(');
  const generator = strip(block.slice(genStart, block.indexOf('end $fn$;', genStart)));
  assert.match(generator, /get_byte\(gen_random_bytes\(1\), 0\)/);
  assert.doesNotMatch(generator, /\brandom\(\)/, 'random() is not a credential generator');
  //    …and the public_book this section installs uses it too, rather than quietly
  //    keeping the six-character generator from schema 8.
  const bookStart = block.indexOf('function public.public_book(');
  const book = strip(block.slice(bookStart, block.indexOf('end $fn$;', bookStart)));
  assert.match(book, /public\.new_booking_ref\(v_prefix\)/);
  assert.doesNotMatch(book, /\brandom\(\)/, 'the installed public_book must not draw its own reference');
  // 3. unbiased: the rejection cut-off is derived from the alphabet, not hardcoded
  assert.match(generator, /ceiling integer := 256 - \(256 % char_length\(alphabet\)\)/);

  // 4. spending the reference costs the phone's last four digits
  for (const fn of ['public_booking_lookup', 'public_cancel_booking']) {
    const body = block.slice(block.indexOf(`function public.${fn}(p_ref text, p_last4 text)`));
    assert.ok(body.length > 100, `${fn} takes a second argument`);
    assert.match(body.slice(0, 2200), /right\(regexp_replace\(coalesce\(p2\.phone/,
      `${fn} compares the last four digits of the booking phone`);
    assert.match(body.slice(0, 2200), /not found then[\s\S]{0,120}found', false|not found then[\s\S]{0,160}'missing'/,
      `${fn} answers a wrong number the same way it answers a wrong reference`);
  }

  // 5. the one-argument versions are dropped, so an old caller fails loudly rather
  //    than quietly going on working without the phone check.
  assert.match(block, /drop function if exists public\.public_booking_lookup\(text\)/);
  assert.match(block, /drop function if exists public\.public_cancel_booking\(text\)/);

  // 6. additive, like every other migration here
  assert.doesNotMatch(block, /\bdelete\s+from\b/i, 'schema 23 deletes nothing');
  assert.doesNotMatch(block, /\bdrop\s+column\b/i, 'no column is dropped');
  assert.doesNotMatch(block, /\bdrop\s+table\b/i, 'no table is dropped');
  assert.match(block, registryRow(23, 'booking-ref-credential'));
  assert.match(block, /set schema_version = 23/);
});

test('the client sends the second factor on every booking lookup, cancel and token claim', () => {
  const src = readFileSync(new URL('../src/lib/public-booking.mjs', import.meta.url), 'utf8');
  // Both RPCs carry p_last4. A call that forgets it would still type-check and would
  // simply return found:false for every patient — silent breakage, not an error.
  assert.match(src, /rpc\('public_booking_lookup', \{\s*p_ref: cleanRef\(ref\),\s*p_last4: last4Digits\(last4\),/);
  assert.match(src, /rpc\('public_cancel_booking', \{\s*p_ref: cleanRef\(ref\),\s*p_last4: last4Digits\(last4\),/);
  // Schema 45: claiming the queue number is a public write, so it asks for the same pair.
  assert.match(src, /rpc\('public_booking_token', \{\s*p_ref: cleanRef\(ref\),\s*p_last4: last4Digits\(last4\),/);
  // Schema 24: all three calls carry the device key, so the counter has a caller
  // dimension. A call that drops it still works — it just spends the shared,
  // unmetered budget.
  assert.equal((src.match(/p_client: anonDeviceId\(\) \|\| null,/g) ?? []).length, 3,
    'lookup, cancel and token all send p_client');

  // The demo path enforces the same rule, so the two do not disagree about who can
  // open a booking while somebody is clicking through the demo.
  assert.match(src, /function demoLookup\(ref, last4\)[\s\S]{0,400}last4Digits\(/);
  assert.match(src, /function demoCancel\(ref, last4\)[\s\S]{0,400}last4Digits\(/);

  // The page must not look anything up before four digits exist.
  const page = readFileSync(new URL('../src/pages/BookingManage.jsx', import.meta.url), 'utf8');
  assert.match(page, /bookingApi\.lookup\(ref, last4\)/);
  assert.match(page, /bookingApi\.cancel\(ref, last4\)/);
  assert.match(page, /if \(!ready \|\| asked\.current ===/, 'no lookup without four digits');
});

test('schema 24 puts a counter in front of every anon booking RPC', () => {
  const from = sql.indexOf('§24 · THE ANON SURFACE HAS A SPEED LIMIT');
  const block = sql.slice(from);
  assert.ok(block.length > 3000, 'schema 24 is in the file');

  // the counter table is bounded by construction: a fixed ring, no prune, no delete
  assert.match(block, /create table if not exists public\.anon_rate_counters/);
  assert.match(block, /slot integer not null check \(slot >= 0 and slot < 4096\)/);
  assert.match(block, /alter table public\.anon_rate_counters enable row level security/);
  assert.match(block, /revoke all on public\.anon_rate_counters from anon, authenticated/);
  assert.doesNotMatch(block, /\bdelete\s+from\b/i, 'a counter that needs pruning is a counter that can be flooded');

  // hashed keys: the caller is never stored in the clear
  assert.match(block, /encode\(digest\(coalesce\(p_key, ''\), 'sha256'\)/);
  assert.match(block, /current_setting\('request\.headers', true\)::jsonb/);

  // every one of the three anon RPCs spends budget before doing anything else
  for (const [fn, token] of [
    ['public_book', "anon_rate_hit('book:caller'"],
    ['public_booking_lookup', "anon_rate_hit('lookup:ref'"],
    ['public_cancel_booking', "anon_rate_hit('cancel:ref'"],
  ]) {
    const at = block.indexOf(`function public.${fn}(`);
    assert.ok(at > 0, `${fn} is redefined in schema 24`);
    const body = block.slice(at, block.indexOf('end $fn$;', at));
    assert.ok(body.includes(token), `${fn} counts attempts (${token})`);
    assert.ok(body.includes("raise exception 'booking:slow'"), `${fn} refuses with a message the page can show`);
    // the guard must come before the lookup/cancel work, not after it
    assert.ok(body.indexOf(token) < body.indexOf('select '), `${fn} counts before it queries`);
  }

  // the reference is always a dimension, because it is the one key a caller cannot fake
  assert.match(block, /anon_rate_hit\('lookup:ref', v_ref, 12, 3600\)/);
  assert.match(block, /anon_rate_hit\('lookup:pair', v_ref \|\| '\|' \|\| v_caller, 6, 3600\)/);
  assert.match(block, /anon_rate_hit\('cancel:ref', v_ref, 6, 3600\)/);
  assert.match(block, /anon_rate_hit\('cancel:pair', v_ref \|\| '\|' \|\| v_caller, 3, 3600\)/);

  // the helpers are internal only
  assert.match(block, /revoke all on function public\.anon_rate_hit\(text, text, integer, integer, integer\) from public, anon, authenticated/);
  assert.doesNotMatch(block, /grant execute on function public\.anon_rate_hit/);

  // additive, and the version lists move together
  assert.doesNotMatch(block, /\bdrop\s+table\b/i);
  assert.doesNotMatch(block, /\bdrop\s+column\b/i);
  assert.match(block, registryRow(24, 'anon-rate-limits'));
  assert.match(block, /set schema_version = 24/);
});

test('the numbers in the code are the numbers in the security page', () => {
  const doc = readFileSync(new URL('../docs/SECURITY.md', import.meta.url), 'utf8');
  const section = doc.slice(doc.indexOf('## Booking surface rate limits (schema 24)'));
  assert.ok(section.length > 500, 'the limits are written down, as SEC-09 asked');
  // every limit in the SQL appears in the table a reviewer reads
  for (const limit of ['6 / hour', '3 / day', '40 / hour', '12 / hour', '30 / hour', '20 / hour']) {
    assert.ok(section.includes(limit), `docs/SECURITY.md documents ${limit}`);
  }
  assert.match(section, /x-forwarded-for/, 'the doc says where the caller key comes from');
  assert.match(section, /Cloudflare rate-limiting rule/, 'and what is still missing at the edge');
});

test('schema 25 refuses an archive from anyone but a doctor or owner', () => {
  const from = sql.indexOf('§25 · ARCHIVING A PATIENT IS NOT A FRONT-DESK DECISION');
  assert.ok(from > 0, 'schema 25 is in the file');
  const block = sql.slice(from);
  const guard = block.slice(block.indexOf('function public.patients_guard('), block.indexOf('end $fn$;', block.indexOf('function public.patients_guard(')));
  assert.ok(guard.length > 500, 'the guard exists');

  // the trigger covers the row arriving as well as the row changing: an insert that is
  // already archived hides a patient just as effectively as archiving one
  assert.match(guard, /if tg_op = 'INSERT' then/);
  assert.match(guard, /new\.archived and not public\.has_role\(new\.clinic_id, array\['owner','doctor'\]\)/);
  assert.match(guard, /new\.archived is distinct from old\.archived/);
  assert.match(block, /create trigger patients_guard_trg before insert or update on public\.patients/);
  // service role and migrations (no JWT) keep working
  assert.match(guard, /if auth\.uid\(\) is null then/);
  // re-pointing a patient at another clinic is refused, like every other guard here
  assert.match(guard, /a patient cannot be moved between clinics/);
  // the refusals are 42501, which the offline queue already treats as a conflict
  assert.match(guard, /errcode = '42501'/);
  // and none of it deletes anything
  assert.doesNotMatch(block, /\bdelete\s+from\b/i);
  assert.match(block, registryRow(25, 'patient-archive-guard'));
  assert.match(block, /set schema_version = 25/);
});

test('the archive rule in the database is the rule the app publishes', () => {
  const guard = sql.slice(sql.indexOf('function public.patients_guard('));
  const roles = (guard.slice(0, guard.indexOf('end $fn$;')).match(/array\['owner','doctor'(?:,'frontdesk')?\]/g) ?? []);
  assert.ok(roles.length > 0, 'the guard names roles');
  assert.ok(roles.every((r) => r === "array['owner','doctor']"),
    `the guard must name exactly the seats the capability does, found ${roles.join(', ')}`);
  const expected = ROLES.filter((role) => can(role, 'patient:archive')).sort();
  assert.deepEqual(expected, ['doctor', 'owner'], 'patient:archive is a doctor/owner capability');
});

test('a refused archive is explained, not printed as a database error', async () => {
  const { explainError } = await import('../src/lib/errors.mjs');
  const out = explainError({ code: '42501', message: 'only a doctor or owner can change archive status' }, { context: 'Archive patient' });
  assert.match(out.title, /only a doctor or owner can archive or restore a patient/i);
  assert.equal(out.fix, 'role');
  assert.doesNotMatch(out.message, /42501|plpgsql|errcode/i);
  // and a different 42501 still gets the generic seat message
  const generic = explainError({ code: '42501', message: 'permission denied for table invoices' }, { context: 'Invoice' });
  assert.match(generic.title, /this seat is not allowed to change that/i);
});

test('every schema level records a release that exists, and the newest records this one', () => {
  // Rules, in tests/helpers/schema-registry.mjs: a recorded version must be a released CHANGELOG
  // heading, must not be newer than this build, levels must be contiguous, and the level this build
  // requires (SCHEMA_VERSION) must name this release. That last clause is the one the old assertion
  // was reaching for when it pinned *every* row to APP_VERSION.
  const changelog = readFileSync(new URL('../CHANGELOG.md', import.meta.url), 'utf8');
  const problems = registryProblems({ sql, changelog, schemaVersion: SCHEMA_VERSION, appVersion: APP_VERSION });
  assert.deepEqual(problems, []);
  assert.ok(releasedVersions(changelog).includes(APP_VERSION), `CHANGELOG has a heading for this build (${APP_VERSION})`);
});

test('the registry gate rejects a version that never shipped', () => {
  // The gate is only worth having if it fails for the reason it claims, so feed it the mistakes it
  // exists to catch rather than trusting its shape.
  const changelog = '## [1.46.0] — 2026-12-02\n\n## [1.47.0] — 2026-12-09\n';
  const row = (level, version) => `values (${level}, 'level-${level}', '${version}', 'x')`;
  const sql = `${row(1, '1.46.0')}\n${row(2, '9.9.9')}`;
  const problems = registryProblems({ sql, changelog, schemaVersion: 2, appVersion: '1.47.0' });
  assert.ok(problems.some((p) => /9\.9\.9.*not a released heading/.test(p)), 'invented version is caught');
  // A build may not require a level that has no row — including the level it declares.
  assert.ok(registryProblems({ sql: row(1, '1.46.0'), changelog, schemaVersion: 3, appVersion: '1.47.0' })
    .some((p) => /§3 row|contiguous/.test(p)), 'a missing level row is caught');
  const future = `${row(1, '1.46.0')}\n${row(2, '1.99.0')}`;
  assert.ok(registryProblems({ sql: future, changelog, schemaVersion: 2, appVersion: '1.47.0' })
    .some((p) => /newer than this build/.test(p)), 'a future release is caught');
  const gap = `${row(1, '1.46.0')}\n${row(3, '1.47.0')}`;
  assert.ok(registryProblems({ sql: gap, changelog, schemaVersion: 3, appVersion: '1.47.0' })
    .some((p) => /contiguous/.test(p)), 'a gap is caught');
});

/* ------------------------------------------------------------ schema 29 · patients */

test('schema 29 allocates patient codes under a lock, not by counting rows', () => {
  const from = sql.indexOf('§29 · SERVER-CONFIRMED PATIENTS');
  assert.ok(from > 0, 'schema 29 is in the file');
  const block = sql.slice(from, sql.indexOf('end $migration29$;', from));
  assert.ok(block.length > 2000, 'the block is there in full');
  assert.match(block, registryRow(29, 'server-confirmed-patients'));

  // The allocator: one locked row, incremented in the writing transaction.
  assert.match(block, /create table if not exists public\.clinic_counters/);
  assert.match(block, /primary key \(clinic_id, kind, scope\)/);
  assert.match(block, /update public\.clinic_counters[\s\S]*?set next_value = next_value \+ 1[\s\S]*?returning next_value - 1 into n/);
  // The mistake this level exists to remove: `count(*) + 1`, which re-issues the code of every
  // patient who was ever deleted. Comments are stripped first — the block explains the old
  // allocator, and prose about a bug is not the bug.
  assert.doesNotMatch(block.replace(/--[^\n]*/g, ''), /count\(\*\)\s*\+\s*1/);
  // Starting the counter after the codes the old allocator already handed out.
  assert.match(block, /coalesce\(max\(nullif\(regexp_replace\(p\.code/);
});

test('schema 29 writes patients from one definer function and nothing else', () => {
  const from = sql.indexOf('§29 · SERVER-CONFIRMED PATIENTS');
  const block = sql.slice(from, sql.indexOf('end $migration29$;', from));
  const fn = block.slice(block.indexOf('create or replace function public.upsert_patient('),
                         block.indexOf('$fn$;', block.indexOf('create or replace function public.upsert_patient(')));
  // Definer, and it authorises for itself: the clinic id in the payload is only trusted after
  // `has_role` binds the caller to it.
  assert.match(fn, /security definer/);
  assert.match(fn, /set search_path = public/);
  assert.match(fn, /public\.has_role\(v_clinic, array\['owner','doctor','frontdesk'\]\)/);
  assert.match(fn, /public\.clinic_can_write\(v_clinic\)/);
  // The code is allocated here, never accepted from the caller.
  assert.match(fn, /'PT-' \|\| lpad\(public\.next_counter\(v_clinic, 'patient'\)::text, 5, '0'\)/);
  assert.doesNotMatch(fn, /p_patient->>'code'/);
  // Idempotent: the request row is read first and written last.
  assert.match(fn, /from public\.write_requests w[\s\S]*?w\.request_id = p_request_id/);
  assert.match(fn, /insert into public\.write_requests \(clinic_id, request_id, rpc, result\)/);
});

test('schema 29 revokes the direct patient writes and their policies', () => {
  const from = sql.indexOf('§29 · SERVER-CONFIRMED PATIENTS');
  const block = sql.slice(from, sql.indexOf('end $migration29$;', from));
  // A revoke is a grant-table fact and a permissive policy is a policy fact: leaving the policy
  // behind re-opens the hole for whoever grants next, which is why both go.
  assert.match(block, /revoke insert, update, delete on public\.patients from anon, authenticated/);
  for (const policy of ['patients_write', 'patients_update', 'patients_delete']) {
    assert.match(block, new RegExp(`drop policy if exists ${policy} on public\\.patients`), policy);
  }
  // The function is reachable over RPC; the allocator is not reachable at all.
  assert.match(block, /grant execute on function public\.upsert_patient\(uuid, jsonb\) to authenticated/);
  assert.match(block, /revoke all on function public\.next_counter\(uuid, text, text\) from public, anon, authenticated/);
  assert.match(block, /revoke all on public\.clinic_counters, public\.write_requests from anon, authenticated/);
  // Idempotent migration: it skips itself rather than failing on a second run.
  assert.match(block, /raise notice 'schema 29 \(server-confirmed patients\) already applied - skipping'/);
});

/* ------------------------------------------------------------ schema 30 · tokens */

const token30 = () => {
  const from = sql.indexOf('§30 · SERVER-CONFIRMED TOKENS');
  assert.ok(from > 0, 'schema 30 is in the file');
  const block = sql.slice(from, sql.indexOf('end $migration30$;', from));
  assert.ok(block.length > 2000, 'the block is there in full');
  return block;
};

test('schema 30 allocates tokens from the counter, under a lock', () => {
  const block = token30();
  assert.match(block, registryRow(30, 'server-confirmed-tokens'));
  // The interpolated counter, not `max(token_no) + 1` read and then inserted: the update takes the
  // row lock, so two desks in the same millisecond get two different numbers.
  assert.match(block, /update public\.clinic_counters c[\s\S]*?set next_value = c\.next_value \+ 1/);
  assert.match(block, /returning c\.next_value - 1 into v_no/);
  // ...and it starts after whatever the old client-side allocator already handed out today.
  assert.match(block, /coalesce\(\(select max\(a\.token_no\) from public\.appointments a/);
  // No `count(*) + 1` and no client-supplied number, in code (comments stripped: the block explains
  // both mistakes on purpose).
  const code = block.replace(/--[^\n]*/g, '');
  assert.doesNotMatch(code, /count\(\*\)\s*\+\s*1/);
  assert.doesNotMatch(code, /p_token->>'token_no'/);
});

test('schema 30 enforces one token per patient per day in the database', () => {
  const block = token30();
  assert.match(block, /a\.patient_id = v_patient and a\.scheduled_on = current_date/);
  assert.match(block, /a\.token_no is not null and coalesce\(a\.status, ''\) <> 'cancelled'/);
  // The answer says which of the two happened, so the desk knows whether to print a slip.
  assert.match(block, /jsonb_build_object\('existing', true, 'token', to_jsonb\(v_existing\)\)/);
  assert.match(block, /jsonb_build_object\('existing', false, 'token', to_jsonb\(v_row\)\)/);
});

test('schema 30 closes the licence hole in token issuance', () => {
  const block = token30();
  // Both the new function and the legacy one it replaces.
  assert.equal((block.match(/if not public\.clinic_can_write\(p_clinic\)/g) ?? []).length, 1);
  assert.equal((block.match(/if not public\.clinic_can_write\(v_clinic\)/g) ?? []).length, 1);
  assert.match(block, /renew it before issuing tokens/);
});

test('schema 30 leaves only the RPC able to number a token', () => {
  const block = token30();
  assert.match(block, /revoke insert on public\.appointments from anon, authenticated/);
  assert.match(block, /grant execute on function public\.issue_token_confirmed\(uuid, jsonb\) to authenticated/);
  assert.match(block, /revoke all on function public\.issue_token_confirmed\(uuid, jsonb\) from public, anon/);
  // Idempotent on the request id, like the patient write.
  assert.match(block, /from public\.write_requests w[\s\S]*?w\.request_id = p_request_id/);
  assert.match(block, /on conflict \(clinic_id, request_id\) do nothing/);
  // Skips itself on a second paste.
  assert.match(block, /raise notice 'schema 30 \(server-confirmed tokens\) already applied - skipping'/);
});

/* ------------------------------------------------------------ schema 31 · bookings */

const bookings31 = () => {
  const from = sql.indexOf('§31 · SERVER-CONFIRMED BOOKINGS');
  assert.ok(from > 0, 'schema 31 is in the file');
  const block = sql.slice(from, sql.indexOf('end $migration31$;', from));
  assert.ok(block.length > 2000, 'the block is there in full');
  return block;
};

test('schema 31 refuses overlap, not only equal start times', () => {
  const block = bookings31();
  assert.match(block, registryRow(31, 'server-confirmed-bookings'));
  // The per-doctor, per-day lock: two desks booking the same doctor's morning always wait for each other.
  assert.match(block, /perform pg_advisory_xact_lock\(hashtext\(v_doctor::text \|\| v_on::text\)\)/);
  // Interval overlap, which `unique (doctor_id, scheduled_on, scheduled_at)` never covered.
  assert.match(block, /a\.scheduled_at < \(v_at \+ \(v_duration \|\| ' minutes'\)::interval\)/);
  assert.match(block, /v_at < \(a\.scheduled_at \+ \(a\.duration_minutes \|\| ' minutes'\)::interval\)/);
  assert.match(block, /using errcode = '23P01'/);
  // A walk-in is not an appointment to be moved.
  assert.match(block, /a\.token_no is null/);
  assert.match(block, /cannot be rescheduled/);
});

test('schema 31 books for this clinic only, and honours the licence', () => {
  const block = bookings31();
  assert.match(block, /if not public\.has_role\(v_clinic, array\['owner', 'doctor', 'frontdesk'\]\)/);
  assert.match(block, /public\.clinic_can_write\(v_clinic\)/);
  assert.match(block, /patient does not belong to this clinic/);
  assert.match(block, /doctor does not belong to this clinic/);
  assert.match(block, /v_on < current_date/);
  assert.match(block, /from public\.write_requests w[\s\S]*?w\.request_id = p_request_id/);
  assert.match(block, /revoke insert on public\.appointments from anon, authenticated/);
  assert.match(block, /raise notice 'schema 31 \(server-confirmed bookings\) already applied - skipping'/);
});

test('the exclusion constraint is documented, not pasted', () => {
  // It is a data operation: it must not be born inside a migration that could fail halfway, and a
  // clinic with pre-existing overlaps has to see them first.
  const block = bookings31();
  assert.doesNotMatch(block, /exclude using gist/);
  const doc = readFileSync(new URL('../docs/SERVER-CONFIRMED-WRITES.md', import.meta.url), 'utf8');
  assert.match(doc, /create extension if not exists btree_gist/);
  assert.match(doc, /exclude using gist/);
  assert.match(doc, /token_no is null/);
  // The `||` form is STABLE, not IMMUTABLE, so an exclusion constraint rejects it (42P17). The doc has
  // to carry the form that actually applies, or the next reader pastes the broken one again.
  assert.match(doc, /make_interval\(mins => duration_minutes\)/);
  assert.doesNotMatch(doc.split('## The exclusion constraint')[1], /duration_minutes \|\| ' minutes'\]\)::interval/);
  // The reason `branch_id` is absent has to travel with the statement, or someone will add it back.
  assert.match(doc, /branch_id[\s\S]{0,200}nullable/i);
});

test('the paste rehearsal is a gate CI actually runs, not a script in a drawer', () => {
  // A rehearsal nobody runs is a script, and the failure it exists to catch — a level that
  // only applies to a blank database — would reach the owner exactly as before. So the
  // wiring is pinned: CI runs it, `npm run verify` reaches it, and it takes the level from
  // the schema rather than naming 45 and going stale on §46. Since 1.76.0 `verify` is an alias of
  // the release gate, so the chain to prove is verify → release:gate → the gate list → qa:paste;
  // asserting the old command string would have been asserting a coincidence.
  const ci = readFileSync(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8');
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  const script = readFileSync(new URL('../scripts/qa/paste-rehearsal.mjs', import.meta.url), 'utf8');
  assert.match(ci, /node scripts\/qa\/paste-rehearsal\.mjs/);
  assert.equal(pkg.scripts['qa:paste'], 'node scripts/qa/paste-rehearsal.mjs');
  assert.equal(pkg.scripts.verify, 'npm run release:gate');
  assert.equal(pkg.scripts['release:gate'], 'node scripts/release-gate.mjs');
  assert.ok(GATES.some(([name, , argv]) => name === 'paste' && argv.join(' ') === 'run qa:paste'), 'the release gate runs qa:paste');
  // Generic: the newest marker is read, and no level number is written into the script.
  assert.match(script, /\/\^-- §\(\\d\+\) · \/gm/);
  assert.doesNotMatch(script, /§45|level 45|=== 45/);
});

/**
 * Schema 49 — the waiting room, for the patient in it.
 *
 * Four claims, and each one is a sentence the block makes that a later edit could quietly break:
 * the timestamps are stamped for every writer and not by a second copy of §42; "ahead" is decided in
 * one function and means *checked in*, never *booked*; the narrow door says the token and the
 * position and nothing else; and both doors refund nothing — one refusal shape for every failure.
 */
const s49 = sql.slice(sql.indexOf('§49 · THE WAITING ROOM'));

test('schema 49 records the times on every status change, and does not restate §42 to do it', () => {
  assert.ok(s49.length > 2000, '§49 was not found in the file');
  assert.match(s49, /alter table public\.appointments add column if not exists called_at timestamptz/);
  assert.match(s49, /alter table public\.appointments add column if not exists completed_at timestamptz/);

  // The trigger, and the one state that is a call.
  assert.match(s49, /create trigger appointments_stamp_times\s+before update of status on public\.appointments/);
  assert.match(s49, /new\.called_at := coalesce\(old\.called_at, now\(\)\)/);
  assert.match(s49, /new\.completed_at := coalesce\(old\.completed_at, now\(\)\)/);

  // The reason the trigger exists instead of a paragraph in §42: one copy of the rule. A second
  // definition of the attendance door in this block would be the drift this test is here to prevent.
  assert.doesNotMatch(s49, /create or replace function public\.set_appointment_status/);

  // Deferred, and the block must not add it: prose may name the deferred feature, code may not carry it.
  const executable = s49.replace(/^\s*--.*$/gm, '');
  assert.doesNotMatch(executable, /show_wait_estimate/);
  assert.doesNotMatch(sql, /add column if not exists show_wait_estimate/);
});

test('schema 49 decides "ahead" in one function, and it means checked in — never booked', () => {
  const start = s49.indexOf('create or replace function public.queue_position(');
  assert.ok(start > 0, 'queue_position() is missing');
  // A `language sql` body has no `end $fn$`; it closes at `$fn$;`.
  const body = s49.slice(start, s49.indexOf('$fn$;', start));

  assert.match(body, /'serving',/, 'the token in the room is part of the position');
  assert.match(body, /'ahead',[\s\S]*a\.status = 'checked-in'/, 'ahead counts checked-in tokens');
  assert.match(body, /and a\.token_no < p_token/, 'ahead counts tokens numbered below mine');
  assert.match(body, /order by a\.token_no limit 2/, 'next is exactly two numbers');
  // The decision the block agonises over: a patient who has not arrived is not a person in the queue.
  assert.doesNotMatch(body, /'booked'/, 'a booked token must never be counted as ahead');

  // Internal. Reachable only through a door that has already spent its budget.
  assert.match(s49, /revoke all on function public\.queue_position\(uuid, uuid, date, integer\) from public, anon, authenticated/);

  // All three doors ask the same function, or the desk, the wall and the tab are reading three rules.
  const callers = [...s49.matchAll(/public\.queue_position\(a\.clinic_id, a\.doctor_id, a\.scheduled_on/g)];
  assert.equal(callers.length, 4, 'the claim, the code door and both branches of the token door share one arithmetic');
});

test('schema 49 keeps the narrow door narrow: a token, a position, and nothing that names anybody', () => {
  const start = s49.indexOf('create or replace function public.public_queue_claim(');
  assert.ok(start > 0, 'public_queue_claim() is missing');
  const body = s49.slice(start, s49.indexOf('end $fn$', start));

  assert.match(body, /return jsonb_build_object\('found', true, 'token_no', a\.token_no, 'status', a\.status\)\s*\|\|\s*public\.queue_position\(/);

  // What the weak door must not say. A phone number is not a secret, so a lucky guess has to be worth
  // nothing: no doctor, no time of day, no clinic name, no patient name, no reference. The name is
  // *compared* once, in the WHERE clause, because that is how a name is checked — it is never returned.
  assert.equal((body.match(/full_name/g) ?? []).length, 1, 'the name is read once, to match it, and never output');
  const answers = [...body.matchAll(/return jsonb_build_object\([^;]*;/g)].map((m) => m[0]);
  assert.equal(answers.length, (body.match(/return jsonb_build_object\(/g) ?? []).length);
  for (const answer of answers) {
    for (const forbidden of ["'doctor'", "'at'", "'clinic'", "'ref'", 'full_name', 'scheduled_at']) {
      assert.ok(!answer.includes(forbidden), `a claim answer must not carry ${forbidden}: ${answer.slice(0, 90)}`);
    }
  }

  // Every failure is the same failure: a wrong name, a phone with no booking, a cancelled booking, a
  // booking for another day, a clinic with its page off, and a place with no number yet.
  const refusals = [...body.matchAll(/return jsonb_build_object\('found', false\)/g)].length;
  assert.ok(refusals >= 3, `every refusal in the narrow door answers {found:false} (found ${refusals})`);
  assert.doesNotMatch(body, /'not_today'|'read_only'/, 'the narrow door never explains which of them it was');

  // Today only, and only a place that exists.
  assert.match(body, /a2\.scheduled_on = current_date/);
  assert.match(body, /a2\.token_no is not null/);
  assert.doesNotMatch(body, /p_client/, 'a key the caller types is not a budget, so the new doors do not take one');

  // The budget is spent before the lookup, and it is keyed on the phone the clinic asked for.
  const budget = body.indexOf("anon_rate_hit('claim:phone', v_digits, 5, 3600)");
  const lookup = body.indexOf('from public.appointments a2');
  assert.ok(budget > 0 && budget < lookup, 'the phone budget is spent before anything is looked up');
  assert.match(body, /anon_rate_hit\('claim:caller', v_caller, 20, 3600\)/);
});

test('schema 49 opens the wide door on the code the desk already shares', () => {
  const start = s49.indexOf('create or replace function public.public_queue_by_code(');
  assert.ok(start > 0, 'public_queue_by_code() is missing');
  const body = s49.slice(start, s49.indexOf('end $fn$', start));

  // The credential is the booking reference: eight characters, 28^8 wide, globally unique (§23), and
  // already printed. Not a new secret, and not a second table.
  assert.match(body, /upper\(regexp_replace\(coalesce\(p_code, ''\), '\[\^A-Za-z0-9-\]', '', 'g'\)\)/);
  assert.match(body, /a2\.booking_ref = v_code/);
  assert.match(body, /split_part\(a2\.booking_ref, '-', 2\) = v_code/, 'the eight characters are enough without the prefix');
  assert.match(body, /char_length\(v_code\) < 8/, 'a shorter string is not a guess, and is not looked up');

  // This one may name the doctor and the time: it is the patient's own booking, opened with a
  // credential that is 28^8 wide.
  assert.match(body, /'doctor', coalesce\(d\.full_name, 'the doctor'\)/);
  assert.match(body, /'at', to_char\(a\.scheduled_at, 'HH24:MI'\)/);

  // Both doors are revoked from public before being handed to anon, the way every public door is.
  for (const fn of ['public_queue_by_code(text)', 'public_queue_claim(text, text, text)']) {
    const grant = s49.indexOf(`grant execute on function public.${fn} to anon, authenticated`);
    const revoke = s49.indexOf(`revoke all on function public.${fn} from public`);
    assert.ok(revoke > 0 && grant > revoke, `${fn} is revoked from public before it is granted to anon`);
  }
});
