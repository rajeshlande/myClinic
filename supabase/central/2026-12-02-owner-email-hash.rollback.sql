-- =====================================================================================
-- Rollback for 2026-12-02-owner-email-hash.sql
-- =====================================================================================
--
-- Restores `sync_clinic_subscription` to the three-argument function it was, byte for byte: the
-- original body was never edited, only renamed, so this is a rename back.
--
--   psql "$CENTRAL_DATABASE_URL" -v ON_ERROR_STOP=1 \
--     -f supabase/central/2026-12-02-owner-email-hash.rollback.sql
--
-- Because the resolver accepts every argument as defaulted, an app built before this change and an
-- app built after it both keep working across the rollback — the resolver being gone only means a
-- client that sends `p_email_hash` gets `PGRST202` and falls back to the address, exactly as it does
-- against a Central that was never migrated.
--
-- What it deliberately does NOT undo:
--
--   * `customer_email_hash`, its trigger and the backfill stay. Dropping them would destroy data
--     that costs nothing to keep, and re-applying the migration would then have to recompute hashes
--     from addresses that may since have been nulled under the retention step.
--   * `owner_email_hash()` stays: it is a pure function nothing else calls yet.
--
-- If the column must go anyway — a compliance requirement, not an incident — that is a separate
-- decision with its own review; the statements are at the bottom, commented.
begin;

drop function if exists public.sync_clinic_subscription(text, text, text, text);

do $rename$
begin
  if exists (
    select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname = 'sync_clinic_subscription_legacy'
  ) and not exists (
    select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname = 'sync_clinic_subscription'
  ) then
    alter function public.sync_clinic_subscription_legacy(text, text, text)
      rename to sync_clinic_subscription;
  end if;
end
$rename$;

revoke all on function public.sync_clinic_subscription(text, text, text) from public;
grant execute on function public.sync_clinic_subscription(text, text, text) to anon, authenticated;

commit;

-- Only with a separate, reviewed decision — see the header.
-- drop trigger if exists trg_subscriptions_email_hash on public.subscriptions;
-- drop function if exists public.touch_customer_email_hash();
-- drop index if exists public.idx_subscriptions_customer_email_hash;
-- alter table public.subscriptions drop column if exists customer_email_hash;
-- drop function if exists public.owner_email_hash(text);
