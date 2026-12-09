import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { APP_VERSION, compareVersions } from '../src/lib/version.js';
import { rowFor } from './helpers/schema-registry.mjs';

/**
 * SEC-08: a seat is claimed by a *confirmed* address.
 *
 * `accept_invite()` used to grant the seat to whoever was signed in with the invited
 * address. Whether that address had ever been proved was a hosted-project setting
 * (`Confirm email`), so the guarantee depended on an operator not flipping a switch.
 * Schema 27 checks `auth.users.email_confirmed_at` inside the function instead.
 */
const schema = readFileSync(new URL('../supabase/schema.sql', import.meta.url), 'utf8');
const stripped = schema.replace(/--[^\n]*/g, '');

const section = (() => {
  const start = schema.indexOf('§27 ·');
  const end = schema.indexOf('update public.app_meta', start);
  return start === -1 || end === -1 ? '' : schema.slice(start, end);
})();

const body = (() => {
  const start = section.indexOf('create or replace function public.accept_invite');
  const end = section.indexOf('revoke all on function public.accept_invite', start);
  return start === -1 ? '' : section.slice(start, end);
})();

test('schema 27 replaces accept_invite and lands on 27', () => {
  assert.ok(section.length > 1000, '§27 is present');
  assert.match(stripped, /update public\.app_meta set schema_version = 27, applied_at = now\(\)/);
  // The registry row names the release that first shipped §27. It must be a release that exists and
  // must not be newer than this build; it must not be APP_VERSION, because later releases ship other
  // levels and §27's history does not move. tests/schema.test.mjs owns the whole-registry rules.
  const row = rowFor(schema, 27);
  assert.ok(row, '§27 is registered');
  assert.equal(row.name, 'verified-email-invites');
  assert.ok(compareVersions(row.version, APP_VERSION) <= 0, `§27 records ${row.version}, not a future release`);
  assert.match(section, /if public\.app_schema_version\(\) >= 27 then/);
  // idempotent: the block skips itself rather than failing on a second run
  assert.match(section, /raise notice 'schema 27 \(verified-email invites\) already applied - skipping'/);
});

test('the check reads the authoritative row, not the JWT alone', () => {
  assert.match(body, /from auth\.users where id = auth\.uid\(\)/);
  assert.match(body, /select true, email_confirmed_at into v_account_exists, v_confirmed/);
  // the JWT claim is honoured as well, if a token ever carries it...
  assert.match(body, /nullif\(auth\.jwt\(\) ->> 'email_confirmed_at', ''\) is null/);
  // ...but the absence of a confirmed row alone is enough to refuse
  assert.match(body, /if v_confirmed is null\s*and nullif\(auth\.jwt\(\) ->> 'email_confirmed_at', ''\) is null then/);
});

test('and refuses with 42501, so the client can explain it', () => {
  assert.match(body, /raise exception 'confirm your email address before joining a clinic' using errcode = '42501'/);
  assert.match(body, /raise exception 'this account has no confirmed address' using errcode = '42501'/);
  // an account that does not exist must not read like an unconfirmed one
  assert.match(body, /if not coalesce\(v_account_exists, false\) then/);
});

test('the seat is granted only after the check', () => {
  const confirmAt = body.indexOf("email_confirmed_at', ''");
  const insertAt = body.indexOf('insert into public.staff');
  assert.ok(confirmAt > -1 && insertAt > -1);
  assert.ok(confirmAt < insertAt, 'the confirmation check must run before the staff insert');
  // and the invite is only consumed on the accepted path
  const inviteAt = body.indexOf('update public.invites set accepted_at = now()');
  assert.ok(inviteAt > insertAt);
});

test('everything the accept path did before still happens', () => {
  // branch invitations land on their branch (§21 behaviour must survive the rewrite)
  assert.match(body, /insert into public.staff_branches \(staff_id, branch_id, active\)/);
  assert.match(body, /update public.profiles\s*set active_branch_id = inv\.branch_id, branch_scope = 'branch'/);
  // the seat insert stays idempotent, and the profile keeps its first default clinic
  assert.match(body, /on conflict do nothing\s*returning id into v_staff/);
  assert.match(body, /update public.profiles set default_clinic_id = inv\.clinic_id/);
  // the invite still has to match this address, be unexpired and unaccepted
  assert.match(body, /where lower\(email\) = email_now\s*and accepted_at is null\s*and expires_at > now\(\)/);
});

test('it stays a definer function with a pinned search path, and anon cannot call it', () => {
  assert.match(body, /security definer set search_path = public/);
  assert.match(section, /revoke all on function public\.accept_invite\(uuid\) from public, anon/);
  assert.match(section, /grant execute on function public\.accept_invite\(uuid\) to authenticated/);
});

test('the definition that wins is the guarded one', () => {
  // `accept_invite` appears three times in this file (a bootstrap block, §8, §21); only the
  // last is effective, so the guard has to be in that one and not in an earlier copy.
  const last = schema.lastIndexOf('create or replace function public.accept_invite');
  const end = schema.indexOf('revoke all on function public.accept_invite', last);
  const effective = schema.slice(last, end === -1 ? undefined : end);
  assert.match(effective, /confirm your email address before joining a clinic/);
  assert.match(effective, /from auth\.users where id = auth\.uid\(\)/);
  // exactly one schema-27 definition
  assert.equal((section.match(/create or replace function public\.accept_invite/g) ?? []).length, 1);
});

test('the reason this is not a JWT check is written down where the next person looks', () => {
  assert.match(section, /Supabase's access token does not carry/);
  assert.match(section, /`email_confirmed_at`, so a check on it would have failed closed/);
  assert.match(section, /fails? closed/i);
});
