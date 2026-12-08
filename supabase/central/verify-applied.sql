-- =====================================================================================
-- "Did the migration take?" — paste this into Central → SQL Editor AFTER running
-- 2026-12-02-owner-email-hash.sql.
--
-- One row per check, with `pass` last. Read down the column: every row must be `true`.
-- Nothing here writes anything.
-- =====================================================================================

with c as (
  select
    -- 1. The project you are in is the one this migration was written for.
    (select public.app_schema_version()) as schema_version,

    -- 2. The column exists.
    (select count(*) from information_schema.columns
      where table_schema = 'public'
        and table_name = 'subscriptions'
        and column_name = 'customer_email_hash') as hash_column,

    -- 3. Every stored address has the digest the clinic app computes for it.
    (select count(*) from public.subscriptions s
      where s.customer_email is not null
        and s.customer_email_hash is distinct from public.owner_email_hash(s.customer_email)) as addresses_without_digest,

    -- 4. New subscriptions will get one without anyone remembering.
    (select count(*) from pg_trigger
      where tgname = 'trg_subscriptions_email_hash' and not tgisinternal) as hash_trigger,

    -- 5. Exactly one function answers to the public name, and it is the four-argument resolver.
    (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.proname = 'sync_clinic_subscription') as public_functions,
    (select coalesce(max(p.pronargs), 0) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.proname = 'sync_clinic_subscription') as public_function_args,

    -- 6. The function Central actually ships is preserved, under its legacy name.
    (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.proname = 'sync_clinic_subscription_legacy') as legacy_functions,

    -- 7. The digest expression is the client's, character for character.
    --    `owner_email_hash('owner@clinic.example')` must equal the browser's sha256 of
    --    'myclinic:central:email:v1' + U+241F + that address.
    (select public.owner_email_hash('owner@clinic.example'))
      = '64246bca5db90355dc1fd91c798b789631fd1917a078299d1154a2001ab9600c' as digest_matches_client,

    -- 8. `anon` — what a clinic's browser has — reaches the resolver and nothing behind it.
    (select coalesce(bool_or(has_function_privilege('anon', p.oid, 'EXECUTE')), false)
       from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.proname = 'sync_clinic_subscription') as anon_can_sync,
    (select coalesce(bool_or(has_function_privilege('anon', p.oid, 'EXECUTE')), false)
       from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.proname = 'sync_clinic_subscription_legacy') as anon_can_reach_legacy,

    -- 9. How much of the estate has a digest — informational, not a pass/fail.
    (select count(*) from public.subscriptions) as subscriptions,
    (select count(*) from public.subscriptions where customer_email_hash is not null) as with_digest
)
select 'schema is v4 (the version this migration targets)' as check_name, schema_version::text as actual, '4' as expected,
       schema_version = 4 as pass from c
union all select 'customer_email_hash column exists', hash_column::text, '1', hash_column = 1 from c
union all select 'every stored address has a matching digest', addresses_without_digest::text, '0', addresses_without_digest = 0 from c
union all select 'trigger keeps the digest true for new rows', hash_trigger::text, '1', hash_trigger = 1 from c
union all select 'exactly one public sync_clinic_subscription', public_functions::text, '1', public_functions = 1 from c
union all select '...and it is the four-argument resolver', public_function_args::text, '4', public_function_args = 4 from c
union all select 'Central''s original function is preserved', legacy_functions::text, '1', legacy_functions = 1 from c
union all select 'the digest expression is the client''s', digest_matches_client::text, 'true', digest_matches_client from c
union all select 'anon can call the resolver', anon_can_sync::text, 'true', anon_can_sync from c
union all select 'anon cannot reach the function behind it', anon_can_reach_legacy::text, 'false', anon_can_reach_legacy = false from c
union all select 'subscriptions with a digest (informational)', with_digest::text || ' of ' || subscriptions::text, '—', true from c
order by pass asc, check_name;
