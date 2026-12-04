-- DIAGNOSTIC ONLY: a deliberately incomplete, temporary modification of the
-- legacy RPC to expose issues hidden behind its generate_series error. Not a fix
-- or migration. Use ONLY a fully disposable local socket-only PostgreSQL cluster.
-- Run on a fresh schema-22 myclinic_lockdown_scratch BEFORE installing any stop.
-- All fixtures and the modified function are rolled back in the final transaction.
\set ON_ERROR_STOP on

do $$ begin
  if current_database() <> 'myclinic_lockdown_scratch' or inet_server_addr() is not null then
    raise exception 'wrong database or non-local connection';
  end if;
  if public.app_schema_version() is distinct from 22 then raise exception 'wrong schema'; end if;
  if to_regprocedure('public.myclinic_scratch_write_stop()') is not null then
    raise exception 'requires fresh database without prototype stop';
  end if;
end $$;

begin;
insert into auth.users(id,email,raw_user_meta_data) values ('11000000-0000-4000-8000-000000000001','test@fiction.invalid','{}');
insert into public.clinics(id,name,slug,closed_dates) values ('21000000-0000-4000-8000-000000000001','Fictional Clinic','fictional-token-test',array[current_date]);
insert into public.staff(id,clinic_id,user_id,full_name,role,day_start,day_end,closed_dates) values
 ('31000000-0000-4000-8000-000000000001','21000000-0000-4000-8000-000000000001','11000000-0000-4000-8000-000000000001','Fictional Owner','owner','09:00','13:00',array[current_date]),
 ('31000000-0000-4000-8000-000000000002','21000000-0000-4000-8000-000000000001',null,'Fictional Desk','frontdesk','09:00','13:00','{}');
insert into public.patients(id,clinic_id,code,full_name) values
 ('41000000-0000-4000-8000-000000000001','21000000-0000-4000-8000-000000000001','PT-T1','Fictional One'),
 ('41000000-0000-4000-8000-000000000002','21000000-0000-4000-8000-000000000001','PT-T2','Fictional Two');
insert into public.appointments(id,clinic_id,patient_id,doctor_id,scheduled_on,scheduled_at,duration_minutes,status)
 values ('51000000-0000-4000-8000-000000000001','21000000-0000-4000-8000-000000000001','41000000-0000-4000-8000-000000000002','31000000-0000-4000-8000-000000000001',current_date,'09:00',60,'booked');
select set_config('request.jwt.claims','{"sub":"11000000-0000-4000-8000-000000000001","role":"authenticated"}',true);
set local role authenticated;
do $$ begin
  begin
    perform public.issue_token('21000000-0000-4000-8000-000000000001','41000000-0000-4000-8000-000000000001','31000000-0000-4000-8000-000000000001');
    raise exception 'FAIL: original issue_token unexpectedly succeeded';
  exception when undefined_function then
    if sqlerrm not like 'function generate_series(time without time zone, time without time zone, interval) does not exist%' then raise; end if;
    raise notice 'PASS: reproduced exact unsupported time-valued generate_series error';
  end;
end $$;
reset role;

-- DO NOT COPY THIS CHANGE INTO THE APP. It ONLY converts time inputs to local
-- timestamp inputs; it intentionally preserves every other unsafe legacy choice.
-- The replacement is transactional, must match exactly, and is rolled back.
do $patch$
declare original text; changed text;
begin
 select pg_get_functiondef('public.issue_token(uuid,uuid,uuid,text,text,integer)'::regprocedure) into original;
 changed := replace(original,
   '      staff_row.day_start,
      staff_row.day_end - interval ''15 min'',',
   '      current_date + staff_row.day_start,
      current_date + staff_row.day_end - interval ''15 min'',');
 if changed = original then raise exception 'legacy function did not match expected diagnostic patch'; end if;
 execute changed;
end
$patch$;

set local role authenticated;
do $$ declare first_row public.appointments; second_row public.appointments; desk_row public.appointments; n int; begin
  first_row := public.issue_token('21000000-0000-4000-8000-000000000001','41000000-0000-4000-8000-000000000001','31000000-0000-4000-8000-000000000001');
  if first_row.scheduled_at <> time '09:15' or first_row.duration_minutes <> 15 then
    raise exception 'unexpected overlap scenario: %', first_row.scheduled_at;
  end if;
  -- Clinic and doctor both have today listed as closed; a 09:00-10:00 booking
  -- also overlaps the returned 09:15-09:30 appointment.
  if not exists(select 1 from public.appointments a where a.id='51000000-0000-4000-8000-000000000001'
    and a.scheduled_at < first_row.scheduled_at + make_interval(mins => first_row.duration_minutes)
    and first_row.scheduled_at < a.scheduled_at + make_interval(mins => a.duration_minutes)) then
    raise exception 'expected interval overlap not observed';
  end if;
  raise notice 'OBSERVED: diagnostic-only patched RPC issued on a clinic/doctor closed date and overlapped an existing appointment';
  -- Same arguments again model a retry after a lost response, not distinct intent.
  second_row := public.issue_token('21000000-0000-4000-8000-000000000001','41000000-0000-4000-8000-000000000001','31000000-0000-4000-8000-000000000001');
  if second_row.id = first_row.id or second_row.token_no = first_row.token_no then raise exception 'expected duplicate not observed'; end if;
  select count(*) into n from public.appointments where clinic_id=first_row.clinic_id and patient_id=first_row.patient_id and doctor_id=first_row.doctor_id and scheduled_on=current_date and token_no is not null;
  if n <> 2 then raise exception 'expected two tokens; got %', n; end if;
  raise notice 'OBSERVED: identical retry issued a second appointment and token';
  desk_row := public.issue_token('21000000-0000-4000-8000-000000000001','41000000-0000-4000-8000-000000000001','31000000-0000-4000-8000-000000000002');
  if desk_row.doctor_id <> '31000000-0000-4000-8000-000000000002'::uuid then raise exception 'expected desk issue not observed'; end if;
  raise notice 'OBSERVED: active frontdesk staff accepted as the treating doctor';
end $$;
rollback;

-- Verify rollback actually restored original behavior and removed fixtures.
do $$ begin
 if exists(select 1 from public.clinics where id='21000000-0000-4000-8000-000000000001') then raise exception 'fixture rollback failed'; end if;
 if position('      staff_row.day_start,' in pg_get_functiondef('public.issue_token(uuid,uuid,uuid,text,text,integer)'::regprocedure)) = 0 then
   raise exception 'legacy function was not restored';
 end if;
 raise notice 'ALL TOKEN DIAGNOSTIC CHECKS PASSED; fixtures and temporary patch rolled back';
end $$;
