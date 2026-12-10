import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

/**
 * Schema 41 — one licence authority, and it is not the browser.
 *
 * These are the assertions that would have caught the three holes §41 closes: a browser grant on the licence
 * row, a verdict that could raise a licence, and an answer that could be applied twice. The behaviour itself is
 * proven against a real PostgreSQL in `scripts/qa/schema-pglite.mjs`; what is pinned here is that the shipped
 * text still says what it says — the shape of every door, and who may open it.
 */

const source = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const sql = source('supabase/schema.sql');
const fn = source('supabase/functions/license-sync/index.ts');

const block = (() => {
  const start = sql.indexOf('-- §41 · ONE LICENCE AUTHORITY');
  assert.ok(start > 0, 'schema.sql carries §41');
  return sql.slice(start, sql.indexOf('end $migration41$;', start));
})();

/* ------------------------------------------------------------------ no browser writes */

test('no browser can write the licence row, and every seat can still read it', () => {
  assert.match(block, /revoke insert, update, delete on public\.clinic_subscriptions from anon, authenticated/);
  assert.match(block, /drop policy if exists clinic_subscriptions_owner_write on public\.clinic_subscriptions/);
  // The read policy predates §41 and is deliberately not touched: the banner is drawn from this row.
  assert.doesNotMatch(block, /drop policy if exists clinic_subscriptions_read/);
});

test('the client-facing licence functions keep the signatures the app already calls', () => {
  for (const signature of [
    'public.license_state(p_clinic uuid)',
    'public.clinic_can_write(p_clinic uuid)',
    'public.plan_seat_limit(p_plan text, p_kind text)',
  ]) {
    assert.ok(sql.includes(signature), `${signature} still exists`);
  }
  // §41 redefines license_state() to publish one more key; the authority block it already published stays.
  const body = block.slice(block.indexOf('create or replace function public.license_state'));
  assert.match(body, /'authority', jsonb_build_object\(/);
  assert.match(body, /'bound', s\.authority_subscription_id is not null/);
  assert.match(body, /'sync_requested_at', v_asked/);
  assert.match(body, /'can_write', v_status in \('trial','active','grace'\)/);
});

/* ------------------------------------------------------------------ who may raise a licence */

test('the three doors are service_role only, and the client gets one door that changes nothing', () => {
  // `apply_authority_license` was revoked from the tenant in §18 and is not re-granted here; the rest are revoked
  // and granted in §41. Either way the only grantee is `service_role` — checked against the whole file, because
  // a door is as shut as the last grant in the file says it is.
  for (const door of ['apply_authority_license', 'apply_keyless_grant', 'record_authority_answer',
    'license_sync_due', 'mark_license_refresh_served']) {
    assert.match(sql, new RegExp(`grant execute on function public\\.${door}[^\\n]*to service_role`), door);
    assert.doesNotMatch(sql, new RegExp(`grant execute on function public\\.${door}[^\\n]*to authenticated`), door);
    assert.doesNotMatch(sql, new RegExp(`grant execute on function public\\.${door}[^\\n]*to anon`), door);
  }
  assert.match(block, /revoke all on function public\.request_license_refresh\(uuid\) from public, anon;/);
  assert.match(block, /grant execute on function public\.request_license_refresh\(uuid\) to authenticated;/);
  // …and it queues rather than answers: no licence value is returned to the caller.
  const ask = block.slice(block.indexOf('create or replace function public.request_license_refresh'),
    block.indexOf('create or replace function public.license_sync_due'));
  assert.match(ask, /insert into public\.license_refresh_requests/);
  assert.doesNotMatch(ask, /'status'/);
  assert.doesNotMatch(ask, /'plan'/);
});

test('the verdict door declares itself, because auth.uid() cannot tell the platform from the tenant', () => {
  const door = block.slice(block.indexOf('create or replace function public.apply_authority_license'),
    block.indexOf('-- 6c. the answer is recorded once'));
  assert.match(door, /perform set_config\('myclinic\.license_writer', 'authority', true\)/);
});

test('the guard judges the writer: down always, up only against a receipt', () => {
  const guard = block.slice(block.indexOf('create or replace function public.license_transition_guard'));
  assert.match(guard, /if v_up and v_bound_before then/);
  assert.match(guard, /a licence can only be lowered here/);
  assert.match(guard, /a bound clinic cannot be rebound to another subscription/);
  // The receipt is looked up, checked for its clinic, its age and its use, and consumed — all in one place.
  assert.match(guard, /from public\.authority_grants g\s*\n\s*where g\.id = grant_id and g\.clinic_id = new\.clinic_id for update/);
  assert.match(guard, /that receipt has already been spent/);
  assert.match(guard, /interval '30 minutes'/);
  assert.match(guard, /update public\.authority_grants set consumed_at = now\(\)/);
  // A signed-in person is a `clinic` act, and a bound clinic refuses it outright.
  assert.match(guard, /writer := case when auth\.uid\(\) is null then 'admin' else 'clinic' end/);
  assert.match(guard, /raise exception 'license:managed'/);
  // Both the platform's changes and the operator's are written down.
  assert.match(guard, /insert into public\.license_events/);
});

test('a receipt cannot be minted, replayed or hoarded', () => {
  assert.match(block, /receipt_nonce uuid not null unique/);
  assert.match(block, /revoke insert, update, delete on public\.authority_grants from anon, authenticated/);
  const grant = block.slice(block.indexOf('create or replace function public.apply_keyless_grant'));
  assert.match(grant, /on conflict \(receipt_nonce\) do nothing/);
  assert.match(grant, /that receipt has already been spent/);
  assert.match(grant, /this clinic licenses itself/);
});

test('an answer is recorded once, and never out of order', () => {
  // The table's key is the replay guard; the function's freshness and ordering rules sit on top of it.
  assert.match(block, /create table if not exists public\.authority_reports[\s\S]*?primary key \(clinic_id, nonce\)/);
  const record = block.slice(block.indexOf('create or replace function public.record_authority_answer'));
  assert.match(record, /that answer is older than the one already applied/);
  assert.match(record, /interval '10 minutes'/);
  assert.match(record, /that answer has already been applied - a verdict cannot be replayed/);
});

/* ------------------------------------------------------------------ the sync function */

test('the secret lives in the Edge Function and nowhere in the bundle', () => {
  assert.match(fn, /CENTRAL_HMAC_SECRET/);
  assert.doesNotMatch(source('src/lib/licensing-adapter.js'), /HMAC|hmac/i);
  for (const path of ['src/lib/store.jsx', 'src/pages/Subscription.jsx']) {
    assert.doesNotMatch(source(path), /CENTRAL_HMAC_SECRET/, `${path} never sees the secret`);
  }
});

test('an answer is verified before it is believed, in the order that matters', () => {
  // signature over the exact bytes, the timestamp we sent, the nonce we asked with
  assert.match(fn, /hmacSha256\(env\.CENTRAL_HMAC_SECRET, `\$\{timestamp\}\.\$\{nonce\}\.\$\{raw\}`\)/);
  assert.match(fn, /equalInConstantTime/);
  assert.match(fn, /MAX_SKEW_SECONDS = 300/);
  assert.match(fn, /verdict\.nonce !== nonce/);
  // the nonce is spent before the licence is touched
  const sync = fn.slice(fn.indexOf('async function syncOneClinic'));
  assert.ok(sync.indexOf('record_authority_answer') < sync.indexOf('apply_authority_license'),
    'the replay guard runs before the verdict is applied');
  // upward needs a receipt from the signed body, and nothing else
  assert.match(sync, /if \(!verdict\.receipt\?\.nonce\)/);
  assert.match(sync, /apply_keyless_grant/);
});

test('the clinic is derived from the caller, never accepted from them', () => {
  assert.match(fn, /auth\/v1\/user/);
  assert.match(fn, /role=eq\.owner/);
  // No clinic id is read out of the request body or the query string.
  assert.doesNotMatch(fn, /searchParams\.get\('clinic/);
  assert.doesNotMatch(fn, /body\.\w*clinic/i);
});

test('fail-open: an unreachable Central writes nothing at all', () => {
  const sync = fn.slice(fn.indexOf('async function syncOneClinic'), fn.indexOf('/* ------------------------------------------------------------------ the handler'));
  const catchBlock = sync.slice(sync.indexOf('} catch {'), sync.indexOf('} finally {'));
  assert.match(catchBlock, /central-unreachable/);
  assert.doesNotMatch(catchBlock, /rpc\(/);
});
