-- Fictional fixtures; LOCAL DISPOSABLE database named myclinic_lockdown_scratch ONLY.
-- Apply bootstrap and schema.sql first. This deliberately commits test fixtures and
-- installs the stop: throw away the entire database afterwards, never use production.
\set ON_ERROR_STOP on

do $$ begin
 if current_database() <> 'myclinic_lockdown_scratch' or inet_server_addr() is not null then raise exception 'wrong database'; end if;
 if public.app_schema_version() is distinct from 22 then raise exception 'wrong schema'; end if;
end $$;

insert into auth.users(id,email,raw_user_meta_data) values ('10000000-0000-4000-8000-000000000001','owner@fiction.invalid','{}');
insert into public.clinics(id,name,slug,booking_enabled,closed_weekdays,closed_dates)
 values ('20000000-0000-4000-8000-000000000001','Fictional Clinic','fictional-stop-test',true,'{}','{}');
insert into public.staff(id,clinic_id,user_id,full_name,role,active,closed_weekdays,closed_dates)
 values ('30000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','Fictional Doctor','owner',true,'{}','{}');
insert into public.patients(id,clinic_id,code,full_name,phone)
 values ('40000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','PT-00999','Fictional Patient','9000000001');
insert into public.appointments(id,clinic_id,patient_id,doctor_id,scheduled_on,scheduled_at,status,booking_ref)
 values ('50000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000001',current_date + 1,'11:00','booked','BK-QATEST');
insert into public.consultations(id,clinic_id,patient_id,doctor_id)
 values ('60000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000001');
insert into public.invoices(id,clinic_id,patient_id,number,total_paise,paid_paise,status)
 values ('70000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000001','INV-TEST',50000,0,'unpaid');
insert into public.day_closes(id,clinic_id,closed_on)
 values ('80000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001',current_date - 1);

-- Schema 22 privacy: synthetic owner, doctor, desk and another clinic. This
-- transaction is rolled back before the destructive stop prototype is installed.
begin;
insert into auth.users(id,email,raw_user_meta_data) values
 ('10000000-0000-4000-8000-000000000002','doctor@fiction.invalid','{}'),
 ('10000000-0000-4000-8000-000000000003','desk@fiction.invalid','{}'),
 ('10000000-0000-4000-8000-000000000004','other@fiction.invalid','{}');
insert into public.clinics(id,name,slug) values ('20000000-0000-4000-8000-000000000002','Other Fictional Clinic','other-fictional');
insert into public.staff(id,clinic_id,user_id,full_name,role) values
 ('30000000-0000-4000-8000-000000000002','20000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000002','Fictional Doctor','doctor'),
 ('30000000-0000-4000-8000-000000000003','20000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000003','Fictional Desk','frontdesk'),
 ('30000000-0000-4000-8000-000000000004','20000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000004','Other Owner','owner');
insert into public.reminders(id,clinic_id,draft_key,kind,channel,body) values
 ('90000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','balance:test','balance','copy','fictional financial'),
 ('90000000-0000-4000-8000-000000000002','20000000-0000-4000-8000-000000000001','invoice:test','invoice','copy','fictional invoice'),
 ('90000000-0000-4000-8000-000000000003','20000000-0000-4000-8000-000000000001','follow-up:test','follow-up','copy','fictional follow-up');
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"10000000-0000-4000-8000-000000000002","role":"authenticated"}',true);
do $$ declare n integer; begin
 select count(*) into n from public.reminders;
 if n <> 1 then raise exception 'doctor should see one non-financial reminder, saw %', n; end if;
 begin
   insert into public.reminders(clinic_id,draft_key,kind,channel) values ('20000000-0000-4000-8000-000000000001','balance:doctor','balance','copy');
   raise exception 'doctor inserted a financial reminder';
 exception when insufficient_privilege then null; end;
 begin
   insert into public.reminders(clinic_id,draft_key,kind,channel) values ('20000000-0000-4000-8000-000000000001','invoice:doctor','invoice','copy');
   raise exception 'doctor inserted an invoice reminder';
 exception when insufficient_privilege then null; end;
 insert into public.reminders(clinic_id,draft_key,kind,channel) values ('20000000-0000-4000-8000-000000000001','follow-up:doctor','follow-up','copy');
 update public.reminders set body='changed' where id='90000000-0000-4000-8000-000000000001';
 get diagnostics n = row_count;
 if n <> 0 then raise exception 'doctor updated a financial reminder'; end if;
 raise notice 'PASS: doctor cannot read, create or update financial reminders';
end $$;
select set_config('request.jwt.claims','{"sub":"10000000-0000-4000-8000-000000000003","role":"authenticated"}',true);
do $$ declare n integer; begin
 select count(*) into n from public.reminders;
 if n <> 4 then raise exception 'desk should see four clinic reminders, saw %', n; end if;
 begin
   update public.reminders set kind='follow-up' where id='90000000-0000-4000-8000-000000000001';
   raise exception 'desk changed reminder kind';
 exception when check_violation then null; end;
 raise notice 'PASS: front desk sees clinic reminders but cannot reclassify one';
end $$;
select set_config('request.jwt.claims','{"sub":"10000000-0000-4000-8000-000000000001","role":"authenticated"}',true);
do $$ declare n integer; begin
 select count(*) into n from public.reminders;
 if n <> 4 then raise exception 'owner should see four clinic reminders, saw %', n; end if;
 raise notice 'PASS: owner can read financial and clinical reminders';
end $$;
select set_config('request.jwt.claims','{"sub":"10000000-0000-4000-8000-000000000004","role":"authenticated"}',true);
do $$ declare n integer; begin
 select count(*) into n from public.reminders;
 if n <> 0 then raise exception 'cross-clinic reminder leak (%)', n; end if;
 raise notice 'PASS: other clinic cannot read reminders';
end $$;
rollback;

-- A fixture-only SECURITY DEFINER verifies the guard even when its owner bypasses RLS.
create function public.scratch_definer_invoice_write() returns void language plpgsql security definer set search_path=public as $$
begin
  update public.invoices set paid_paise=1000 where id='70000000-0000-4000-8000-000000000001';
end $$;
revoke all on function public.scratch_definer_invoice_write() from public;
grant execute on function public.scratch_definer_invoice_write() to authenticated;

-- Before installation a stop must not be present and the public booking helper
-- must be callable; later tests check its mutations are rejected and rolled back.
do $$ begin
 if (select count(*) from pg_trigger where tgname='myclinic_scratch_write_stop' and not tgisinternal) <> 0 then raise exception 'test database is not fresh'; end if;
end $$;
set myclinic.scratch_write_stop = 'I_UNDERSTAND_THIS_IS_A_DESTRUCTIVE_SCRATCH_TEST';
\ir ../../supabase/prototypes/scratch-write-stop.sql

create function pg_temp.expect_stop(command text) returns void language plpgsql as $$
begin
  begin
    execute command;
    raise exception 'FAIL: write did not stop: %', command;
  exception when sqlstate '55000' then
    if sqlerrm <> 'Scratch write-stop is active: this database statement was rejected' then raise; end if;
  end;
end $$;

do $$ declare t text; n int; begin
 select count(*) into n from pg_trigger t join pg_class c on c.oid=t.tgrelid join pg_namespace s on s.oid=c.relnamespace
 where t.tgname='myclinic_scratch_write_stop' and s.nspname='public' and t.tgenabled='A' and not t.tgisinternal;
 if n <> 6 then raise exception 'expected six always-enabled triggers, got %', n; end if;
 foreach t in array array['appointments','consultations','invoices','day_closes','clinics','staff'] loop
   perform pg_temp.expect_stop(format('insert into public.%I select * from public.%I where false', t, t));
   perform pg_temp.expect_stop(format('update public.%I set updated_at=now()', t));
   perform pg_temp.expect_stop(format('delete from public.%I', t));
   perform pg_temp.expect_stop(format('truncate table public.%I cascade', t));
 end loop;
 raise notice 'PASS: inserts, updates, deletes and truncates stopped on all six tables, including owner-level calls';
end $$;

begin;
select set_config('request.jwt.claims','{"sub":"10000000-0000-4000-8000-000000000001","role":"authenticated"}',true);
set local role authenticated;
do $$ declare n int; begin
 select count(*) into n from public.invoices where id='70000000-0000-4000-8000-000000000001';
 if n <> 1 then raise exception 'owner cannot read own invoice'; end if;
 perform pg_temp.expect_stop($q$update public.invoices set paid_paise=1000 where id='70000000-0000-4000-8000-000000000001'$q$);
 perform pg_temp.expect_stop($q$select public.scratch_definer_invoice_write()$q$);
 -- Existing issue_token fails even earlier on standard PostgreSQL 17: time-valued
 -- generate_series is unavailable. Record the separate defect, not as stop coverage.
 begin
   perform public.issue_token('20000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000001');
   raise exception 'FAIL: issue_token unexpectedly succeeded';
 exception when undefined_function then
   raise notice 'KNOWN GAP: issue_token uses unsupported time-valued generate_series on this PostgreSQL';
 end;
 raise notice 'PASS: authenticated read remains; direct and security-definer payment mutations are stopped';
end $$;
rollback;

-- ENABLE ALWAYS is intended to cover replication-role execution, too. This test
-- uses the scratch superuser; it does not simulate a real logical replication setup.
begin;
set local session_replication_role = replica;
do $$ begin
 perform pg_temp.expect_stop($q$update public.invoices set paid_paise=1000 where id='70000000-0000-4000-8000-000000000001'$q$);
 raise notice 'PASS: trigger remains active with session_replication_role=replica';
end $$;
rollback;

begin;
set local role service_role;
do $$ begin
 perform pg_temp.expect_stop($q$update public.invoices set paid_paise=1000 where id='70000000-0000-4000-8000-000000000001'$q$);
 raise notice 'PASS: service_role bypassrls still encounters stop';
end $$;
rollback;

begin;
set local role anon;
do $$ begin
 perform pg_temp.expect_stop($q$select public.public_book('fictional-stop-test','30000000-0000-4000-8000-000000000001',current_date + 2,'10:00','New Fictional Patient','9000000002','',gen_random_uuid())$q$);
 perform pg_temp.expect_stop($q$select public.public_cancel_booking('BK-QATEST')$q$);
 raise notice 'PASS: public booking and cancellation security-definer mutations stopped';
end $$;
rollback;

do $$ declare n int; begin
 select count(*) into n from public.patients where phone='9000000002';
 if n <> 0 then raise exception 'public booking left a partial patient'; end if;
 if (select status from public.appointments where id='50000000-0000-4000-8000-000000000001') <> 'booked' then raise exception 'appointment unexpectedly changed'; end if;
 if (select paid_paise from public.invoices where id='70000000-0000-4000-8000-000000000001') <> 0 then raise exception 'invoice unexpectedly changed'; end if;
 raise notice 'PASS: public-booking intermediate patient rolled back and existing records unchanged';
 raise notice 'ALL SCRATCH WRITE-STOP CHECKS PASSED';
end $$;
