-- =====================================================================================
-- Central: match licences on a digest of the owner's address, not the address (SEC-16)
-- =====================================================================================
--
-- Written against **myClinic License Authority schema v4** as published at
-- `rajeshlande/myClinicLicenseAuthority@da36c7b` (2026-11-11), vendored byte-for-byte at
-- `supabase/central/vendor/myClinicLicenseAuthority-schema-v4.sql`. The whole migration is
-- applied to that real schema by `npm run qa:central`, not to a model of it.
--
--   psql "$CENTRAL_DATABASE_URL" -v ON_ERROR_STOP=1 \
--     -f supabase/central/2026-12-02-owner-email-hash.sql
--
-- WHAT THIS CHANGES, AND WHAT IT DELIBERATELY DOES NOT
--
-- The clinic app used to post the owner's address to Central every thirty minutes. It now posts
-- `sha256("myclinic:central:email:v1" || U+241F || lower(trim(address)))` — a digest that is only
-- ever a lookup key. Central still *holds* the address (dropping it is a retention decision, §3.4
-- of `docs/CENTRAL-EMAIL-HASH.md`); what changes is that it no longer needs to *receive* it.
--
-- `sync_clinic_subscription` in that repository is ~570 lines of routing, TOFU origin locking,
-- per-IP rate limiting, seat fingerprinting, refusal auditing and tier mapping. **None of it is
-- copied here and none of it is edited.** This migration:
--
--   1. renames the existing function to `sync_clinic_subscription_legacy` — the body is untouched,
--      byte for byte, and the check suite proves it by comparing `md5(prosrc)` before and after;
--   2. puts a small resolver in front of it under the original name, which turns a digest back into
--      the address Central already holds, then calls the legacy function with it.
--
-- So every behaviour Central has today — dual routing, near-miss attribution, seat limits, the
-- 60/min and 15-miss budgets, the `SUBSCRIPTION_PAUSED` path — is *inherited*, not reimplemented.
-- An old client that still sends the address skips the resolver entirely and gets the same answer
-- it always did, which is what makes the deploy order free.
--
-- ── Why a resolver and not a rewrite ────────────────────────────────────────────────
-- Copying that function into this repository would drift the first time Central adds a branch, and
-- a stale copy of a licence check fails in the worst possible direction. A rename plus a wrapper
-- cannot drift: if Central changes its routing, the change is inherited automatically.
--
-- ── What the resolver costs ─────────────────────────────────────────────────────────
-- One indexed lookup before the function it wraps. When the digest matches no row, the call is
-- delegated with no address at all, so Central answers `SUBSCRIPTION_NOT_FOUND` exactly as it does
-- for an unknown address — and, because the address was never in the request, the refusal audit
-- row for that case carries the origin but not a masked-email hint. That is stated in
-- `docs/CENTRAL-EMAIL-HASH.md` §3.5 rather than papered over.
-- =====================================================================================

-- One transaction: psql autocommits statement by statement, so a guard that raises half-way would
-- otherwise leave the column backfilled and the function renamed with no resolver in front of it —
-- the one state where every new client gets `PGRST202` and falls back to sending the address.
begin;

-- ---------------------------------------------------------------------------------------
-- 0. The digest, in exactly one place.
--
--    No caller re-types the expression: the backfill, the trigger and any future reader all call
--    this function, so the client and the database cannot drift by a character. The two load-bearing
--    details, both found by executing SQL rather than reading it:
--
--      * the separator is U+241F (`chr(9247)`), not NUL — PostgreSQL refuses `chr(0)` outright;
--      * the trim set is explicit `E' \t\r\n\f\v'` — one-argument `btrim()` strips spaces only,
--        while the browser's `trim()` also strips tabs and newlines, so an address pasted with a
--        trailing newline used to hash differently on the two sides.
-- ---------------------------------------------------------------------------------------
create or replace function public.owner_email_hash(p_email text)
returns text
language sql
immutable
security invoker
set search_path = public, extensions
as $$
  select case
    when nullif(btrim(coalesce(p_email, ''), E' \t\r\n\f\v'), '') is null then null
    else encode(
      digest(
        'myclinic:central:email:v1' || chr(9247) || lower(btrim(p_email, E' \t\r\n\f\v')),
        'sha256'
      ), 'hex')
  end;
$$;

revoke all on function public.owner_email_hash(text) from public, anon;
grant execute on function public.owner_email_hash(text) to authenticated;

do $guard$
begin
  -- `digest` resolves through `search_path = public, extensions`. Say so plainly instead of failing
  -- with `function digest(text, unknown) does not exist` in the middle of a backfill.
  if public.owner_email_hash('Probe@Clinic.Example') is null then
    raise exception 'owner_email_hash() returned null for a non-empty address — check that pgcrypto is installed and reachable from public/extensions';
  end if;
end
$guard$;

-- ---------------------------------------------------------------------------------------
-- 1. The column, next to the address it is derived from. Nullable: a URL-only subscription has no
--    address, and no digest either.
-- ---------------------------------------------------------------------------------------
alter table public.subscriptions
  add column if not exists customer_email_hash text;

alter table public.subscriptions
  drop constraint if exists subscriptions_customer_email_hash_valid;
alter table public.subscriptions
  add constraint subscriptions_customer_email_hash_valid
  check (customer_email_hash is null or customer_email_hash ~ '^[a-f0-9]{64}$');

-- ---------------------------------------------------------------------------------------
-- 2. Keep it true for rows written *after* this migration.
--
--    `create_subscription_with_license()` and `update_subscription_routing()` write
--    `customer_email` directly; without this trigger a subscription created tomorrow would have no
--    digest, and its clinic would be told *no subscription* — the failure this whole change exists
--    to prevent. A trigger beats patching both functions: it cannot be bypassed by a future admin
--    path that this repository does not know about.
-- ---------------------------------------------------------------------------------------
create or replace function public.touch_customer_email_hash()
returns trigger
language plpgsql
security invoker
set search_path = public, extensions
as $$
begin
  new.customer_email_hash := public.owner_email_hash(new.customer_email);
  return new;
end;
$$;

drop trigger if exists trg_subscriptions_email_hash on public.subscriptions;
create trigger trg_subscriptions_email_hash
  before insert or update of customer_email on public.subscriptions
  for each row execute function public.touch_customer_email_hash();

-- ---------------------------------------------------------------------------------------
-- 3. Backfill. Row-scoped and idempotent: a second run updates nothing, and a digest written by
--    anything else is only replaced when it disagrees with the address on the same row.
-- ---------------------------------------------------------------------------------------
update public.subscriptions s
   set customer_email_hash = public.owner_email_hash(s.customer_email)
 where s.customer_email is not null
   and s.customer_email_hash is distinct from public.owner_email_hash(s.customer_email);

-- ---------------------------------------------------------------------------------------
-- 3b. Refuse to guess between two rows the digest cannot tell apart.
--
--     The resolver returns one address; if two subscriptions share that address *and* the same
--     pinned origin, Central's own `order by … limit 1` decides which licence a clinic gets. That
--     ambiguity predates this migration, but hashing makes it invisible to the operator sitting in
--     front of a screen. Stop and name the rows instead.
-- ---------------------------------------------------------------------------------------
do $dup$
declare
  v_dupes integer;
begin
  select count(*) into v_dupes from (
    select s.customer_email_hash, coalesce(lower(s.allowed_origin), '')
      from public.subscriptions s
     where s.customer_email_hash is not null
     group by s.customer_email_hash, coalesce(lower(s.allowed_origin), '')
    having count(*) > 1) d;

  if v_dupes > 0 then
    raise exception '% address(es) appear twice in public.subscriptions with the same origin — merge them first, or a clinic will be given one licence and shown another', v_dupes;
  end if;
end
$dup$;

-- ---------------------------------------------------------------------------------------
-- 4. The index the resolver looks up.
-- ---------------------------------------------------------------------------------------
create index if not exists idx_subscriptions_customer_email_hash
  on public.subscriptions (customer_email_hash)
  where customer_email_hash is not null;

-- ---------------------------------------------------------------------------------------
-- 5. The original function, kept whole, under a name the public surface no longer reaches.
-- ---------------------------------------------------------------------------------------
do $rename$
declare
  v_public_src text;
  v_legacy_src text;
begin
  select md5(p.prosrc) into v_public_src
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'sync_clinic_subscription' and p.pronargs = 3;
  select md5(p.prosrc) into v_legacy_src
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'sync_clinic_subscription_legacy' and p.pronargs = 3;

  if v_public_src is null then
    -- Nothing to move: this is a re-run, and the public name already belongs to the resolver.
    return;
  elsif v_legacy_src is null then
    -- The first run: take the original out of the public namespace, body untouched.
    alter function public.sync_clinic_subscription(text, text, text)
      rename to sync_clinic_subscription_legacy;
  elsif v_public_src = v_legacy_src then
    -- `supabase/schema.sql` was re-run in the authority repository after this migration was
    -- applied (that file is "run it whole, any time"), and its `create or replace function`
    -- re-created the three-argument function next to the preserved copy. Two functions under one
    -- name make a three-argument call ambiguous — PostgREST answers 300, and every old client
    -- stops resolving. The bodies are identical, so the preserved copy is the real one: drop the
    -- duplicate. This is the only `drop function` in this file, and it is guarded by that digest
    -- comparison.
    drop function public.sync_clinic_subscription(text, text, text);
  else
    raise exception 'sync_clinic_subscription exists as a three-argument function whose body differs from the preserved legacy copy — Central changed shape after this migration was applied. Review the two bodies before re-running; this migration will not choose between them.';
  end if;
end
$rename$;

-- `anon` used to be able to execute it under its old name, and a rename carries the ACL with it.
-- The public surface must be exactly one function.
revoke all on function public.sync_clinic_subscription_legacy(text, text, text)
  from public, anon, authenticated;

-- ---------------------------------------------------------------------------------------
-- 6. The resolver.
--
--    Same name, same argument names, one extra defaulted argument, so PostgREST resolves both an
--    old call and a new one to this one function — two overloads would answer 300 instead.
-- ---------------------------------------------------------------------------------------
create or replace function public.sync_clinic_subscription(
  p_email_hash text default null,
  p_origin     text default null,
  p_device_id  text default null,
  p_email      text default null      -- accepted until no deployed client sends it
) returns jsonb
language plpgsql
volatile
security definer
set search_path = public, extensions
as $$
declare
  v_hash   text := nullif(btrim(coalesce(p_email_hash, ''), E' \t\r\n\f\v'), '');
  v_email  text := nullif(btrim(coalesce(p_email, ''), E' \t\r\n\f\v'), '');
  v_origin text := public.normalize_clinic_origin(p_origin);
begin
  -- An old client, or no identity at all (the health probe, a malformed call): hand the request
  -- to the original function untouched. Every one of its refusals — INVALID_EMAIL,
  -- MISSING_IDENTITY, ORIGIN_MISMATCH — therefore keeps working exactly as deployed.
  if v_email is not null or v_hash is null then
    return public.sync_clinic_subscription_legacy(p_email, p_origin, p_device_id);
  end if;

  -- A digest. Resolve it to the address Central already holds, preferring a row pinned to the
  -- origin this deployment claims: with two subscriptions on one address, the one pinned to *this*
  -- clinic URL is the one that answered before hashing and must answer now.
  begin
    select s.customer_email
      into strict v_email
      from public.subscriptions s
     where s.customer_email_hash = v_hash
       and s.customer_email is not null
       and (s.allowed_origin is null
            or v_origin is null
            or lower(s.allowed_origin) = v_origin)
     order by (case when s.allowed_origin is null then 1 else 0 end) asc,
              s.updated_at desc
     limit 1;
  exception
    when no_data_found then
      -- No subscription carries this digest. Delegate with no address, so the original function
      -- answers SUBSCRIPTION_NOT_FOUND (or matches a URL-only row) and records the refusal against
      -- the origin it knows. Nothing about which addresses exist leaks: it is the same answer an
      -- unknown address has always produced.
      --
      -- The handler covers the lookup only. Wrapping the delegation too would mean a failure
      -- inside the legacy function caused a *second* call — two rate-limit charges, two audit rows
      -- — which is how a wrapper turns someone else's error into two of its own.
      return public.sync_clinic_subscription_legacy('', p_origin, p_device_id);
  end;

  return public.sync_clinic_subscription_legacy(v_email, p_origin, p_device_id);
end;
$$;

revoke all on function public.sync_clinic_subscription(text, text, text, text) from public;
grant execute on function public.sync_clinic_subscription(text, text, text, text) to anon, authenticated;

-- ---------------------------------------------------------------------------------------
-- 7. Verify in the database rather than trusting the script's exit code.
-- ---------------------------------------------------------------------------------------
do $verify$
declare
  v_bad   integer;
  v_public integer;
  v_legacy integer;
begin
  select count(*) into v_bad
    from public.subscriptions s
   where s.customer_email is not null
     and s.customer_email_hash is distinct from public.owner_email_hash(s.customer_email);

  if v_bad > 0 then
    raise exception 'backfill left % row(s) whose digest does not match the address', v_bad;
  end if;

  select count(*) into v_public
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'sync_clinic_subscription';
  select count(*) into v_legacy
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'sync_clinic_subscription_legacy';

  if v_public <> 1 then
    raise exception 'expected exactly one sync_clinic_subscription, found % — two overloads make a named-argument call ambiguous', v_public;
  end if;
  if v_legacy <> 1 then
    raise exception 'expected exactly one sync_clinic_subscription_legacy, found % — the original function was not preserved', v_legacy;
  end if;
end
$verify$;

commit;

-- =====================================================================================
-- NOT INCLUDED, ON PURPOSE: dropping the stored addresses.
--
--   update public.subscriptions set customer_email = null where customer_email_hash is not null;
--
-- A URL-only subscription is a supported shape, so the column already allows null — but nulling it
-- is a retention decision for whoever runs Central, not a mechanical step: it is irreversible here,
-- it does not reach backups or point-in-time recovery, and it must not happen while any deployed
-- client still sends `p_email`. `docs/CENTRAL-EMAIL-HASH.md` §3.4 argues it.
-- =====================================================================================
