-- SCRATCH-ONLY PROTOTYPE. DO NOT APPLY TO A DEPLOYED OR SHARED DATABASE.
-- Emergency stop, not a transaction-safe replacement for clinical or billing RPCs.
-- Deliberately restricted to a database named myclinic_lockdown_scratch and a Unix-socket connection, and requires
-- an explicit session opt-in. This will halt bookings, cancellation, consultations,
-- invoices, payment updates, day-close, clinic setup/settings and staff writes.
-- It is NOT part of schema.sql and is NOT a release migration.
--
-- It blocks statement-level INSERT/UPDATE/DELETE/TRUNCATE on the six tables the
-- current app already guards, including writes inside SECURITY DEFINER functions.
-- Even a no-op update is rejected. ENABLE ALWAYS also affects replication apply.
-- Table owners / privileged users can disable or alter triggers; this is not an
-- authorization boundary against privileged admins. Unlisted tables and external
-- systems are not protected. Real activation needs an independently reviewed
-- runbook, inventory, downtime approval, data reconciliation and recovery plan.

begin;
do $scratch_preflight$
begin
  if current_database() <> 'myclinic_lockdown_scratch' or inet_server_addr() is not null or
     current_setting('myclinic.scratch_write_stop', true) is distinct from 'I_UNDERSTAND_THIS_IS_A_DESTRUCTIVE_SCRATCH_TEST' then
    raise exception 'Scratch-only safety prototype: wrong database or missing explicit acknowledgement' using errcode = '55000';
  end if;
  if public.app_schema_version() is distinct from 22 then
    raise exception 'Scratch-only safety prototype requires schema 22' using errcode = '55000';
  end if;
  if to_regprocedure('public.myclinic_scratch_write_stop()') is not null then
    raise exception 'Scratch write-stop already exists; inspect the test database rather than replacing it' using errcode = '55000';
  end if;
end
$scratch_preflight$;

-- DDL holds a lock until COMMIT. Old transactions must finish before the stop
-- becomes active; work committed before activation still needs reconciliation.
lock table public.appointments, public.consultations, public.invoices, public.day_closes,
           public.clinics, public.staff in access exclusive mode;

create function public.myclinic_scratch_write_stop() returns trigger
language plpgsql set search_path = pg_catalog as $$
begin
  raise exception 'Scratch write-stop is active: this database statement was rejected' using errcode = '55000';
end $$;
revoke all on function public.myclinic_scratch_write_stop() from public;

do $install$
declare t text;
begin
  foreach t in array array['appointments','consultations','invoices','day_closes','clinics','staff'] loop
    execute format('create trigger myclinic_scratch_write_stop before insert or update or delete or truncate on public.%I for each statement execute function public.myclinic_scratch_write_stop()', t);
    execute format('alter table public.%I enable always trigger myclinic_scratch_write_stop', t);
  end loop;
end
$install$;
commit;
