-- =============================================================================
-- SCRATCH-ONLY DESIGN PROTOTYPE — NOT A MIGRATION, NOT A FIX, NOT DEPLOYABLE
-- =============================================================================
-- Purpose: test whether the billing gaps described in
-- docs/BILLING-LEDGER-CONTRACT.md can be closed in PostgreSQL and enforced for
-- *every* writer, not only for the browser:
--   * an append-only payment ledger instead of an overwritten paid_paise;
--   * invoice totals that cannot drift from the ledger (deferred check);
--   * idempotent payment recording with an explicit actor;
--   * a bill-level discount combined with GST blocked for manual review;
--   * voiding an invoice that has money on it refused.
--
-- Not in supabase/schema.sql, no release migration, never applied to Supabase,
-- staging or production. Requires a Unix socket, the exact scratch database
-- name, schema 22, the write-stop prototype absent, an explicit acknowledgement
-- and a database where this prototype is not already installed.
-- =============================================================================

\set ON_ERROR_STOP on
\if :{?scratch_ack}
\else
  \set scratch_ack ''
\endif
select set_config('myclinic.scratch_ack', :'scratch_ack', false);

do $gate$
begin
  if current_database() <> 'myclinic_lockdown_scratch' then
    raise exception 'refusing to run: database must be myclinic_lockdown_scratch';
  end if;
  if inet_server_addr() is not null then
    raise exception 'refusing to run: connect over the private Unix socket (TCP disabled)';
  end if;
  if public.app_schema_version() is distinct from 22 then
    raise exception 'refusing to run: expected schema 22, found %', public.app_schema_version();
  end if;
  if to_regprocedure('public.myclinic_scratch_write_stop()') is not null then
    raise exception 'refusing to run: write-stop prototype is installed in this database';
  end if;
  if to_regprocedure('public.myclinic_scratch_record_payment(uuid,uuid,bigint,text,date,text,uuid)') is not null then
    raise exception 'refusing to run: prototype already installed; drop the scratch database instead';
  end if;
  if coalesce(current_setting('myclinic.scratch_ack', true), '') <>
     'I_UNDERSTAND_THIS_IS_A_DISPOSABLE_SCRATCH_DESIGN_PROTOTYPE' then
    raise exception 'refusing to run: pass -v scratch_ack=I_UNDERSTAND_THIS_IS_A_DISPOSABLE_SCRATCH_DESIGN_PROTOTYPE';
  end if;
end $gate$;

-- ------------------------------------------------------------------- ledger
-- Append-only. `key` is per clinic, so a retried request cannot double-charge.
create table if not exists public.myclinic_scratch_payments (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references public.clinics(id) on delete cascade,
  invoice_id uuid not null references public.invoices(id) on delete restrict,
  amount_paise bigint not null check (amount_paise > 0),
  -- 'credit' is a billing term, not money received, so it is not a payment.
  method text not null check (method in ('cash','upi','card','insurance')),
  received_on date not null,
  reference text not null default '' check (char_length(reference) <= 60),
  recorded_by uuid references public.staff(id) on delete set null,
  key uuid not null,
  created_at timestamptz not null default now(),
  unique (clinic_id, key)
);
create index if not exists myclinic_scratch_payments_invoice_idx
  on public.myclinic_scratch_payments(invoice_id, created_at);
alter table public.myclinic_scratch_payments enable row level security;
revoke all on public.myclinic_scratch_payments from anon, authenticated;

-- A ledger that can be edited is not a ledger.
create or replace function public.myclinic_scratch_payment_immutable()
returns trigger language plpgsql as $$
begin
  raise exception 'payment:immutable' using errcode = 'P0001';
end $$;
drop trigger if exists myclinic_scratch_payment_no_update on public.myclinic_scratch_payments;
create trigger myclinic_scratch_payment_no_update before update or delete
  on public.myclinic_scratch_payments for each row
  execute function public.myclinic_scratch_payment_immutable();

-- ------------------------------------------------- billed discount and GST
-- The browser already refuses a bill-level discount on an invoice carrying GST.
-- This makes it a rule of the database, so imports, scripts and old clients meet
-- it too. Staff use reviewed line-level discounts instead.
create or replace function public.myclinic_scratch_discount_review()
returns trigger language plpgsql as $$
begin
  if new.discount_paise > 0 and new.tax_paise > 0 then
    raise exception 'billing:discount-tax-review' using errcode = 'P0001';
  end if;
  return new;
end $$;
drop trigger if exists myclinic_scratch_discount_review on public.invoices;
create trigger myclinic_scratch_discount_review before insert or update of discount_paise, tax_paise
  on public.invoices for each row
  execute function public.myclinic_scratch_discount_review();

-- ------------------------------------------------------ totals vs the ledger
-- Deferred so a payment and the invoice it settles can be written in one
-- transaction, then checked before commit. Fires for inserts on both tables, so
-- a writer that inserts ledger rows without touching the invoice (or the
-- reverse) is caught too.
create or replace function public.myclinic_scratch_invoice_ledger_check()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_invoice public.invoices;
  v_sum bigint;
  v_id uuid;
begin
  -- One function serves both tables; read the id through jsonb so the row type
  -- does not have to match.
  if tg_table_name = 'invoices' then
    v_id := (to_jsonb(new)->>'id')::uuid;
  else
    v_id := (to_jsonb(new)->>'invoice_id')::uuid;
  end if;

  select * into v_invoice from public.invoices where id = v_id;
  if not found then return null; end if;

  select coalesce(sum(p.amount_paise), 0) into v_sum
    from public.myclinic_scratch_payments p where p.invoice_id = v_invoice.id;

  if v_invoice.paid_paise <> v_sum then
    raise exception 'payment:ledger-mismatch' using errcode = 'P0001';
  end if;
  if v_invoice.status = 'void' and v_sum > 0 then
    raise exception 'payment:void-reconciliation' using errcode = 'P0001';
  end if;
  if v_sum = 0 and v_invoice.status in ('partial','paid') then
    raise exception 'payment:status-mismatch' using errcode = 'P0001';
  end if;
  if v_sum > 0 and v_sum < v_invoice.total_paise and v_invoice.status <> 'partial' then
    raise exception 'payment:status-mismatch' using errcode = 'P0001';
  end if;
  if v_sum > 0 and v_sum = v_invoice.total_paise and v_invoice.status <> 'paid' then
    raise exception 'payment:status-mismatch' using errcode = 'P0001';
  end if;
  return null;
end $$;

drop trigger if exists myclinic_scratch_invoice_ledger_check on public.invoices;
create constraint trigger myclinic_scratch_invoice_ledger_check
  after insert or update on public.invoices
  deferrable initially deferred
  for each row execute function public.myclinic_scratch_invoice_ledger_check();

drop trigger if exists myclinic_scratch_payment_ledger_check on public.myclinic_scratch_payments;
create constraint trigger myclinic_scratch_payment_ledger_check
  after insert on public.myclinic_scratch_payments
  deferrable initially deferred
  for each row execute function public.myclinic_scratch_invoice_ledger_check();

-- ISO date + non-negative amount checks live in the column constraints; the
-- function adds the business rules that need the invoice.
create or replace function public.myclinic_scratch_record_payment(
  p_clinic uuid,
  p_invoice uuid,
  p_amount bigint,
  p_method text,
  p_received_on date,
  p_reference text default '',
  p_key uuid default null
) returns table (payment_id uuid, paid_paise bigint, status text, balance_paise bigint)
language plpgsql security definer set search_path = public as $$
declare
  v_invoice public.invoices;
  v_existing public.myclinic_scratch_payments;
  v_staff uuid;
  v_payment uuid;
  v_paid bigint;
  v_status text;
begin
  if p_key is null then
    raise exception 'payment:idempotency-required' using errcode = 'P0001';
  end if;
  if not public.has_role(p_clinic, array['owner','doctor','frontdesk']) then
    raise exception 'payment:forbidden' using errcode = '42501';
  end if;
  if p_amount is null or p_amount <= 0 then
    raise exception 'payment:amount' using errcode = 'P0001';
  end if;
  if p_method not in ('cash','upi','card','insurance') then
    raise exception 'payment:method' using errcode = 'P0001';
  end if;
  if p_received_on is null then
    raise exception 'payment:date' using errcode = 'P0001';
  end if;

  -- The invoice row is the serialisation point for this invoice's money.
  select * into v_invoice from public.invoices
   where id = p_invoice and clinic_id = p_clinic
   for update;
  if not found then
    raise exception 'payment:forbidden' using errcode = '42501';
  end if;

  select s.id into v_staff from public.staff s
   where s.clinic_id = p_clinic and s.user_id = auth.uid() and s.active
   order by s.created_at limit 1;

  select * into v_existing from public.myclinic_scratch_payments
   where clinic_id = p_clinic and key = p_key;
  if found then
    if v_existing.invoice_id <> p_invoice
       or v_existing.amount_paise <> p_amount
       or v_existing.method <> p_method
       or v_existing.received_on <> p_received_on then
      raise exception 'payment:idempotency-mismatch' using errcode = 'P0001';
    end if;
    return query select v_existing.id, v_invoice.paid_paise, v_invoice.status,
                        greatest(v_invoice.total_paise - v_invoice.paid_paise, 0);
    return;
  end if;

  if v_invoice.status = 'void' then
    raise exception 'payment:void' using errcode = 'P0001';
  end if;
  if v_invoice.status = 'draft' then
    raise exception 'payment:draft' using errcode = 'P0001';
  end if;
  if p_received_on < v_invoice.issued_on then
    raise exception 'payment:date-before-invoice' using errcode = 'P0001';
  end if;
  if p_received_on > current_date then
    raise exception 'payment:future' using errcode = 'P0001';
  end if;
  if p_amount > v_invoice.total_paise - v_invoice.paid_paise then
    raise exception 'payment:overpaid' using errcode = 'P0001';
  end if;

  insert into public.myclinic_scratch_payments
    (clinic_id, invoice_id, amount_paise, method, received_on, reference, recorded_by, key)
  values
    (p_clinic, p_invoice, p_amount, p_method, p_received_on,
     coalesce(btrim(p_reference), ''), v_staff, p_key)
  returning id into v_payment;

  v_paid := v_invoice.paid_paise + p_amount;
  v_status := case when v_paid = v_invoice.total_paise then 'paid' else 'partial' end;

  update public.invoices
     set paid_paise = v_paid,
         status = v_status,
         paid_on = p_received_on,
         method = p_method,
         payment_ref = coalesce(btrim(p_reference), '')
   where id = p_invoice;

  return query select v_payment, v_paid, v_status, greatest(v_invoice.total_paise - v_paid, 0);
end $$;

revoke all on function public.myclinic_scratch_record_payment(uuid,uuid,bigint,text,date,text,uuid) from public;
grant execute on function public.myclinic_scratch_record_payment(uuid,uuid,bigint,text,date,text,uuid) to authenticated;

-- Read-back for a lost response: what did this key record?
create or replace function public.myclinic_scratch_payment_status(p_key uuid)
returns table (payment_id uuid, invoice_id uuid, amount_paise bigint, method text,
               received_on date, paid_paise bigint, invoice_status text)
language sql stable security definer set search_path = public as $$
  select p.id, p.invoice_id, p.amount_paise, p.method, p.received_on,
         i.paid_paise, i.status
    from public.myclinic_scratch_payments p
    join public.invoices i on i.id = p.invoice_id
   where p.key = p_key
     and public.is_clinic_staff(p.clinic_id);
$$;

revoke all on function public.myclinic_scratch_payment_status(uuid) from public;
grant execute on function public.myclinic_scratch_payment_status(uuid) to authenticated;

do $done$ begin
  raise notice 'scratch billing ledger prototype installed (NOT a migration)';
end $done$;
