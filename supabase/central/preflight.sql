-- =====================================================================================
-- Pre-flight for 2026-12-02-owner-email-hash.sql — paste this into Central → SQL Editor
-- BEFORE running the migration. It is read-only and changes nothing.
--
-- It answers one question: will the migration apply cleanly to *this* data, or will one of
-- its guards stop it? Read down the `pass` column; a `false` on a guarding row names what to
-- fix first.
-- =====================================================================================

with base as (
  select
    (select public.app_schema_version()) as schema_version,
    (select count(*) from public.subscriptions) as subscriptions,
    (select count(*) from public.subscriptions where customer_email is not null) as with_address,
    (select count(*) from public.subscriptions where customer_email is null) as url_only,

    -- Already applied? Then this is a re-run, and the answers below come from the hashes.
    (select count(*) from information_schema.columns
      where table_schema = 'public' and table_name = 'subscriptions'
        and column_name = 'customer_email_hash') as already_has_column,
    (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.proname = 'sync_clinic_subscription_legacy') as already_renamed,

    -- The digest is only computable if pgcrypto is reachable from public/extensions.
    (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname in ('public', 'extensions') and p.proname = 'digest') as pgcrypto_visible,

    -- THE GUARD THAT STOPS THE MIGRATION: two rows one digest cannot tell apart.
    -- The identity is the address (case- and padding-insensitive) *and* the pinned origin,
    -- because that pair is what Central matches on.
    (select count(*) from (
       select lower(btrim(s.customer_email, E' \t\r\n\f\v')) as address,
              coalesce(lower(s.allowed_origin), '') as origin
         from public.subscriptions s
        where s.customer_email is not null
        group by 1, 2
       having count(*) > 1) d) as duplicate_identities,

    -- Legal, but worth knowing: one address on two subscriptions with *different* origins —
    -- the resolver picks the row pinned to the origin the deployment claims.
    (select count(*) from (
       select lower(btrim(s.customer_email, E' \t\r\n\f\v')) as address
         from public.subscriptions s
        where s.customer_email is not null
        group by 1
       having count(*) > 1) d) as address_on_several_rows,

    -- Nothing should be able to reach these, but say so rather than assume.
    (select count(*) from public.subscriptions s
      where s.customer_email is not null
        and nullif(btrim(s.customer_email, E' \t\r\n\f\v'), '') is null) as empty_addresses
)
select 'the project is the schema version the migration targets' as check_name,
       schema_version::text as actual, '4' as expected, schema_version = 4 as pass from base
union all select 'pgcrypto is reachable from public/extensions',
       pgcrypto_visible::text, '>= 1', pgcrypto_visible >= 1 from base
union all select 'no two subscriptions share an address and origin (the duplicate guard)',
       duplicate_identities::text, '0', duplicate_identities = 0 from base
union all select 'no address is blank once trimmed',
       empty_addresses::text, '0', empty_addresses = 0 from base
union all select 'subscriptions in total (informational)',
       subscriptions::text, '—', true from base
union all select 'with an owner address / URL-only (informational)',
       with_address::text || ' / ' || url_only::text, '—', true from base
union all select 'already migrated? (informational — a re-run is a no-op)',
       case when already_has_column > 0 and already_renamed > 0 then 'yes'
            when already_has_column > 0 or already_renamed > 0 then 'partially'
            else 'no' end, '—', true from base
union all select 'addresses sitting on more than one subscription (legal, informational)',
       address_on_several_rows::text, '—', true from base
order by pass asc, check_name;

-- If `duplicate_identities` is a false, list the rows to merge:
--
--   select id, customer_email, allowed_origin, status, tier, expires_at, created_at
--     from public.subscriptions
--    where (lower(btrim(customer_email, E' \t\r\n\f\v')), coalesce(lower(allowed_origin), ''))
--          in (select lower(btrim(customer_email, E' \t\r\n\f\v')), coalesce(lower(allowed_origin), '')
--                from public.subscriptions
--               where customer_email is not null
--               group by 1, 2 having count(*) > 1)
--    order by customer_email, created_at;
