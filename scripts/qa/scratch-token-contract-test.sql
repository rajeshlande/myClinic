-- SCRATCH-ONLY test for supabase/prototypes/scratch-token-contract.sql.
-- Fictional fixtures, one transaction, rolled back at the end. Run only on a
-- disposable socket-only cluster after schema.sql + the prototype.
\set ON_ERROR_STOP on

do $gate$ begin
  if current_database() <> 'myclinic_lockdown_scratch' or inet_server_addr() is not null then
    raise exception 'refusing to run: scratch database over a Unix socket only';
  end if;
  if to_regprocedure('public.myclinic_scratch_issue_token(uuid,uuid,uuid,date,text,integer,uuid)') is null then
    raise exception 'refusing to run: install the scratch prototype first';
  end if;
end $gate$;

begin;

insert into auth.users(id,email,raw_user_meta_data) values
 ('12000000-0000-4000-8000-000000000001','doctor@fiction.invalid','{}'),
 ('12000000-0000-4000-8000-000000000002','desk@fiction.invalid','{}'),
 ('12000000-0000-4000-8000-000000000003','outsider@fiction.invalid','{}');

insert into public.clinics(id,name,slug,sessions,closed_dates,closed_weekdays) values
 ('22000000-0000-4000-8000-000000000001','Fictional Contract Clinic','fictional-contract',
  '[{"start":"09:00","end":"10:00"}]'::jsonb, array[current_date + 3], '{}'),
 ('22000000-0000-4000-8000-000000000002','Fictional Other Clinic','fictional-other',
  '[{"start":"09:00","end":"10:00"}]'::jsonb, '{}', '{}');

insert into public.staff(id,clinic_id,user_id,full_name,role,sessions,slot_minutes) values
 ('32000000-0000-4000-8000-000000000001','22000000-0000-4000-8000-000000000001',
  '12000000-0000-4000-8000-000000000001','Fictional Doctor A','doctor',
  '[{"start":"09:00","end":"10:00"}]'::jsonb, 15),
 ('32000000-0000-4000-8000-000000000002','22000000-0000-4000-8000-000000000001',
  '12000000-0000-4000-8000-000000000002','Fictional Desk','frontdesk',
  '[{"start":"09:00","end":"10:00"}]'::jsonb, 15),
 ('32000000-0000-4000-8000-000000000003','22000000-0000-4000-8000-000000000002',
  '12000000-0000-4000-8000-000000000003','Fictional Outsider','owner',
  '[{"start":"09:00","end":"10:00"}]'::jsonb, 15);

insert into public.patients(id,clinic_id,code,full_name) values
 ('42000000-0000-4000-8000-000000000001','22000000-0000-4000-8000-000000000001','PT-C1','Fictional One'),
 ('42000000-0000-4000-8000-000000000002','22000000-0000-4000-8000-000000000001','PT-C2','Fictional Two'),
 ('42000000-0000-4000-8000-000000000003','22000000-0000-4000-8000-000000000001','PT-C3','Fictional Three'),
 ('42000000-0000-4000-8000-000000000004','22000000-0000-4000-8000-000000000001','PT-C4','Fictional Four'),
 ('42000000-0000-4000-8000-000000000005','22000000-0000-4000-8000-000000000001','PT-C5','Fictional Five'),
 ('42000000-0000-4000-8000-000000000006','22000000-0000-4000-8000-000000000002','PT-C6','Fictional Six');

select set_config('request.jwt.claims',
  '{"sub":"12000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
set local role authenticated;

-- 1 + 2 + 4: first issue, interval-aware stepping, replay of the same key.
do $t$ declare a public.appointments; b public.appointments; c public.appointments; n int; begin
  a := public.myclinic_scratch_issue_token(
        '22000000-0000-4000-8000-000000000001','42000000-0000-4000-8000-000000000001',
        '32000000-0000-4000-8000-000000000001', (current_date + 1), 'New consultation', 30,
        '52000000-0000-4000-8000-000000000001');
  if a.token_no <> 1 or a.scheduled_at <> time '09:00' then
    raise exception 'first token wrong: % at %', a.token_no, a.scheduled_at;
  end if;
  raise notice 'PASS: first token is 1 at 09:00';

  -- The 09:00 visit runs to 09:30, so the next start must be 09:30. A fixed
  -- 15-minute grid (the legacy behaviour) would offer the overlapping 09:15.
  b := public.myclinic_scratch_issue_token(
        '22000000-0000-4000-8000-000000000001','42000000-0000-4000-8000-000000000002',
        '32000000-0000-4000-8000-000000000001', (current_date + 1), 'New consultation', 15,
        '52000000-0000-4000-8000-000000000002');
  if b.scheduled_at <> time '09:30' or b.token_no <> 2 then
    raise exception 'duration overlap not respected: % at %', b.token_no, b.scheduled_at;
  end if;
  raise notice 'PASS: the next start follows the previous visit''s 30-minute duration (09:30)';

  c := public.myclinic_scratch_issue_token(
        '22000000-0000-4000-8000-000000000001','42000000-0000-4000-8000-000000000001',
        '32000000-0000-4000-8000-000000000001', (current_date + 1), 'New consultation', 30,
        '52000000-0000-4000-8000-000000000001');
  if c.id <> a.id or c.token_no <> a.token_no then
    raise exception 'replay created a different appointment';
  end if;
  select count(*) into n from public.appointments
   where patient_id = '42000000-0000-4000-8000-000000000001'
     and doctor_id = '32000000-0000-4000-8000-000000000001' and scheduled_on = (current_date + 1);
  if n <> 1 then raise exception 'replay duplicated the appointment (% rows)', n; end if;
  raise notice 'PASS: identical retry returned the recorded appointment and token';
end $t$;

-- 3: a second, different request for the same patient/doctor/day is refused.
do $t$ begin
  begin
    perform public.myclinic_scratch_issue_token(
      '22000000-0000-4000-8000-000000000001','42000000-0000-4000-8000-000000000001',
      '32000000-0000-4000-8000-000000000001', (current_date + 1), 'New consultation', 15,
      '52000000-0000-4000-8000-000000000003');
    raise exception 'expected token:duplicate';
  exception when others then
    if sqlerrm <> 'token:duplicate' then raise; end if;
    raise notice 'PASS: same patient/doctor/day refused with token:duplicate';
  end;
end $t$;

-- 5: same key with different parameters is an error, not a silent re-use.
do $t$ begin
  begin
    perform public.myclinic_scratch_issue_token(
      '22000000-0000-4000-8000-000000000001','42000000-0000-4000-8000-000000000001',
      '32000000-0000-4000-8000-000000000001', (current_date + 1), 'New consultation', 15,
      '52000000-0000-4000-8000-000000000001');
    raise exception 'expected token:idempotency-mismatch';
  exception when others then
    if sqlerrm <> 'token:idempotency-mismatch' then raise; end if;
    raise notice 'PASS: reused key with different duration refused';
  end;
end $t$;

-- 6: a full day reports token:full instead of inventing a start time.
do $t$ begin
  begin
    perform public.myclinic_scratch_issue_token(
      '22000000-0000-4000-8000-000000000001','42000000-0000-4000-8000-000000000003',
      '32000000-0000-4000-8000-000000000001', (current_date + 1), 'New consultation', 30,
      '52000000-0000-4000-8000-000000000004');
    raise exception 'expected token:full';
  exception when others then
    if sqlerrm <> 'token:full' then raise; end if;
    raise notice 'PASS: no free slot is token:full, never a current-time fallback';
  end;
end $t$;

-- 7: front desk is never the treating doctor.
do $t$ begin
  begin
    perform public.myclinic_scratch_issue_token(
      '22000000-0000-4000-8000-000000000001','42000000-0000-4000-8000-000000000003',
      '32000000-0000-4000-8000-000000000002', (current_date + 1), 'New consultation', 15,
      '52000000-0000-4000-8000-000000000005');
    raise exception 'expected token:doctor';
  exception when others then
    if sqlerrm <> 'token:doctor' then raise; end if;
    raise notice 'PASS: front-desk staff refused as the treating doctor';
  end;
end $t$;

-- 8: a missing request key is refused outright.
do $t$ begin
  begin
    perform public.myclinic_scratch_issue_token(
      '22000000-0000-4000-8000-000000000001','42000000-0000-4000-8000-000000000003',
      '32000000-0000-4000-8000-000000000001', (current_date + 1), 'New consultation', 15, null);
    raise exception 'expected token:idempotency-required';
  exception when others then
    if sqlerrm <> 'token:idempotency-required' then raise; end if;
    raise notice 'PASS: request without an idempotency key refused';
  end;
end $t$;

-- 9: an isolated direct insert that overlaps is refused by the constraint, not by
-- the function — the guarantee has to hold for writers that never call it.
reset role;
do $t$ begin
  begin
    insert into public.appointments
      (clinic_id,patient_id,doctor_id,scheduled_on,scheduled_at,duration_minutes,status,token_no)
    values ('22000000-0000-4000-8000-000000000001','42000000-0000-4000-8000-000000000004',
            '32000000-0000-4000-8000-000000000001', (current_date + 1), '09:10', 15, 'booked', 99);
    raise exception 'expected exclusion_violation from a direct insert';
  exception when exclusion_violation then
    raise notice 'PASS: direct overlapping insert refused by the exclusion constraint';
  end;
end $t$;

-- 10: cancelling releases the interval, so the same start becomes available.
update public.appointments set status = 'cancelled'
 where id = (select id from public.appointments
              where patient_id = '42000000-0000-4000-8000-000000000001'
                and doctor_id = '32000000-0000-4000-8000-000000000001'
                and scheduled_on = (current_date + 1));
select set_config('request.jwt.claims',
  '{"sub":"12000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
set local role authenticated;
do $t$ declare c public.appointments; begin
  c := public.myclinic_scratch_issue_token(
        '22000000-0000-4000-8000-000000000001','42000000-0000-4000-8000-000000000005',
        '32000000-0000-4000-8000-000000000001', (current_date + 1), 'New consultation', 15,
        '52000000-0000-4000-8000-000000000006');
  if c.scheduled_at <> time '09:00' then
    raise exception 'cancelled interval not released: %', c.scheduled_at;
  end if;
  raise notice 'PASS: a cancelled interval is re-issued at 09:00';
end $t$;

-- 11: closed days are refused, and a replay still answers.
reset role;
update public.clinics set closed_dates = array[(current_date + 1)]
 where id = '22000000-0000-4000-8000-000000000001';
set local role authenticated;
do $t$ declare c public.appointments; begin
  -- Replay of an accepted request must still return, even though "today" is now
  -- marked closed.
  c := public.myclinic_scratch_issue_token(
        '22000000-0000-4000-8000-000000000001','42000000-0000-4000-8000-000000000005',
        '32000000-0000-4000-8000-000000000001', (current_date + 1), 'New consultation', 15,
        '52000000-0000-4000-8000-000000000006');
  if c.token_no is null then raise exception 'replay on a closed day failed'; end if;
  raise notice 'PASS: retry still returns its recorded token after the day is closed';
  begin
    perform public.myclinic_scratch_issue_token(
      '22000000-0000-4000-8000-000000000001','42000000-0000-4000-8000-000000000003',
      '32000000-0000-4000-8000-000000000001', (current_date + 1), 'New consultation', 15,
      '52000000-0000-4000-8000-000000000007');
    raise exception 'expected token:closed';
  exception when others then
    if sqlerrm <> 'token:closed' then raise; end if;
    raise notice 'PASS: a new request on a clinic closed date is token:closed';
  end;
end $t$;
reset role;
update public.clinics set closed_dates = array[current_date + 3]
 where id = '22000000-0000-4000-8000-000000000001';

-- 12: another clinic's staff cannot issue here, and cannot read this key.
do $t$ begin
  perform set_config('request.jwt.claims',
    '{"sub":"12000000-0000-4000-8000-000000000003","role":"authenticated"}', true);
  begin
    perform public.myclinic_scratch_issue_token(
      '22000000-0000-4000-8000-000000000001','42000000-0000-4000-8000-000000000003',
      '32000000-0000-4000-8000-000000000001', (current_date + 1), 'New consultation', 15,
      '52000000-0000-4000-8000-000000000008');
    raise exception 'expected token:forbidden';
  exception when others then
    if sqlerrm <> 'token:forbidden' then raise; end if;
    raise notice 'PASS: another clinic''s owner cannot issue a token here';
  end;
end $t$;
set local role authenticated;
do $t$ declare n int; begin
  select count(*) into n from public.myclinic_scratch_token_status('52000000-0000-4000-8000-000000000001');
  if n <> 0 then raise exception 'cross-clinic status read leaked % row(s)', n; end if;
  raise notice 'PASS: token status lookup is empty for another clinic''s staff';
end $t$;

-- 13: the owner of the key sees exactly one row; an unknown key sees none.
do $t$ declare n int; r record; begin
  perform set_config('request.jwt.claims',
    '{"sub":"12000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
  select count(*) into n from public.myclinic_scratch_token_status('52000000-0000-4000-8000-000000000001');
  if n <> 1 then raise exception 'expected one status row, got %', n; end if;
  select * into r from public.myclinic_scratch_token_status('52000000-0000-4000-8000-000000000001');
  if r.token_no is null then raise exception 'status row has no token'; end if;
  select count(*) into n from public.myclinic_scratch_token_status('52000000-0000-4000-8000-0000000000ff');
  if n <> 0 then raise exception 'unknown key returned a row'; end if;
  raise notice 'PASS: status lookup returns the recorded token, and nothing for an unknown key';
end $t$;

-- 14: a second doctor numbers independently from 1 on the same day.
reset role;
insert into public.staff(id,clinic_id,user_id,full_name,role,sessions,slot_minutes) values
 ('32000000-0000-4000-8000-000000000004','22000000-0000-4000-8000-000000000001',null,
  'Fictional Doctor B','doctor','[{"start":"09:00","end":"10:00"}]'::jsonb, 15);
set local role authenticated;
do $t$ declare b public.appointments; begin
  b := public.myclinic_scratch_issue_token(
        '22000000-0000-4000-8000-000000000001','42000000-0000-4000-8000-000000000003',
        '32000000-0000-4000-8000-000000000004', (current_date + 1), 'New consultation', 15,
        '52000000-0000-4000-8000-000000000009');
  if b.token_no <> 1 then raise exception 'second doctor token not 1: %', b.token_no; end if;
  raise notice 'PASS: token numbers restart per doctor';
end $t$;

-- 15: the legacy function was not touched by this prototype.
reset role;
do $t$ declare body text; begin
  body := pg_get_functiondef('public.issue_token(uuid,uuid,uuid,text,text,integer)'::regprocedure);
  if position('generate_series(' in body) = 0 or position('current_time' in body) = 0 then
    raise exception 'legacy function body changed unexpectedly';
  end if;
  raise notice 'PASS: legacy issue_token is unchanged and still unused';
end $t$;

rollback;
do $t$ begin
  if exists (select 1 from public.clinics where id = '22000000-0000-4000-8000-000000000001') then
    raise exception 'fixture rollback failed';
  end if;
  raise notice 'ALL SCRATCH TOKEN CONTRACT CHECKS PASSED (fictional fixtures rolled back)';
end $t$;
