-- SCRATCH-ONLY test for supabase/prototypes/scratch-billing-ledger.sql.
-- Fictional money and fixtures, one transaction, rolled back at the end.
\set ON_ERROR_STOP on

do $gate$ begin
  if current_database() <> 'myclinic_lockdown_scratch' or inet_server_addr() is not null then
    raise exception 'refusing to run: scratch database over a Unix socket only';
  end if;
  if to_regprocedure('public.myclinic_scratch_record_payment(uuid,uuid,bigint,text,date,text,uuid)') is null then
    raise exception 'refusing to run: install the scratch prototype first';
  end if;
end $gate$;

begin;

insert into auth.users(id,email,raw_user_meta_data) values
 ('14000000-0000-4000-8000-000000000001','owner@fiction.invalid','{}'),
 ('14000000-0000-4000-8000-000000000002','desk@fiction.invalid','{}'),
 ('14000000-0000-4000-8000-000000000003','other@fiction.invalid','{}');

insert into public.clinics(id,name,slug) values
 ('24000000-0000-4000-8000-000000000001','Fictional Billing Clinic','fictional-billing'),
 ('24000000-0000-4000-8000-000000000002','Fictional Other Billing','fictional-billing-other');

insert into public.staff(id,clinic_id,user_id,full_name,role) values
 ('34000000-0000-4000-8000-000000000001','24000000-0000-4000-8000-000000000001',
  '14000000-0000-4000-8000-000000000001','Fictional Owner','owner'),
 ('34000000-0000-4000-8000-000000000002','24000000-0000-4000-8000-000000000001',
  '14000000-0000-4000-8000-000000000002','Fictional Desk','frontdesk'),
 ('34000000-0000-4000-8000-000000000003','24000000-0000-4000-8000-000000000002',
  '14000000-0000-4000-8000-000000000003','Fictional Outsider','owner');

insert into public.patients(id,clinic_id,code,full_name) values
 ('44000000-0000-4000-8000-000000000001','24000000-0000-4000-8000-000000000001','PT-B1','Fictional Billing Patient'),
 ('44000000-0000-4000-8000-000000000002','24000000-0000-4000-8000-000000000002','PT-B2','Fictional Other Patient');

insert into public.invoices(id,clinic_id,number,patient_id,issued_on,subtotal_paise,total_paise,status) values
 ('64000000-0000-4000-8000-000000000001','24000000-0000-4000-8000-000000000001','INV/2526/0001','44000000-0000-4000-8000-000000000001',current_date - 1,1000,1000,'unpaid'),
 ('64000000-0000-4000-8000-000000000002','24000000-0000-4000-8000-000000000001','INV/2526/0002','44000000-0000-4000-8000-000000000001',current_date - 1,500,500,'unpaid'),
 ('64000000-0000-4000-8000-000000000003','24000000-0000-4000-8000-000000000001','INV/2526/0003','44000000-0000-4000-8000-000000000001',current_date - 1,400,400,'unpaid'),
 ('64000000-0000-4000-8000-000000000004','24000000-0000-4000-8000-000000000001','INV/2526/0004','44000000-0000-4000-8000-000000000001',current_date - 1,800,800,'draft'),
 ('64000000-0000-4000-8000-000000000005','24000000-0000-4000-8000-000000000001','INV/2526/0005','44000000-0000-4000-8000-000000000001',current_date - 1,600,600,'unpaid');

select set_config('request.jwt.claims',
  '{"sub":"14000000-0000-4000-8000-000000000002","role":"authenticated"}', true);
set local role authenticated;

-- 1 + 2 + 4: part payment, replay, then the balance.
do $t$ declare r record; n int; begin
  select * into r from public.myclinic_scratch_record_payment(
    '24000000-0000-4000-8000-000000000001','64000000-0000-4000-8000-000000000001',
    300,'upi', current_date, 'FICTIONAL-UTR-1', '74000000-0000-4000-8000-000000000001');
  if r.paid_paise <> 300 or r.status <> 'partial' or r.balance_paise <> 700 then
    raise exception 'part payment wrong: % / % / %', r.paid_paise, r.status, r.balance_paise;
  end if;
  raise notice 'PASS: a 300 part payment leaves 700 outstanding and status partial';

  select * into r from public.myclinic_scratch_record_payment(
    '24000000-0000-4000-8000-000000000001','64000000-0000-4000-8000-000000000001',
    300,'upi', current_date, 'FICTIONAL-UTR-1', '74000000-0000-4000-8000-000000000001');
  if r.paid_paise <> 300 then raise exception 'replay changed the paid total: %', r.paid_paise; end if;
  -- The ledger is not readable by the app role at all; count it as the owner.
  execute 'reset role';
  select count(*) into n from public.myclinic_scratch_payments
   where invoice_id = '64000000-0000-4000-8000-000000000001';
  execute 'set role authenticated';
  if n <> 1 then raise exception 'replay wrote % ledger rows', n; end if;
  raise notice 'PASS: identical retry returned the recorded payment and wrote nothing';

  select * into r from public.myclinic_scratch_record_payment(
    '24000000-0000-4000-8000-000000000001','64000000-0000-4000-8000-000000000001',
    700,'cash', current_date, '', '74000000-0000-4000-8000-000000000002');
  if r.paid_paise <> 1000 or r.status <> 'paid' or r.balance_paise <> 0 then
    raise exception 'settlement wrong: % / % / %', r.paid_paise, r.status, r.balance_paise;
  end if;
  raise notice 'PASS: the balance settles the invoice and status becomes paid';
end $t$;

-- 3: the same key with a different amount is a different request, and refused.
do $t$ begin
  begin
    perform public.myclinic_scratch_record_payment(
      '24000000-0000-4000-8000-000000000001','64000000-0000-4000-8000-000000000001',
      400,'upi', current_date, 'FICTIONAL-UTR-1', '74000000-0000-4000-8000-000000000001');
    raise exception 'expected payment:idempotency-mismatch';
  exception when others then
    if sqlerrm <> 'payment:idempotency-mismatch' then raise; end if;
    raise notice 'PASS: a reused key with a different amount is refused';
  end;
end $t$;

-- 5 + 6: overpayment and the non-payment method.
do $t$ begin
  begin
    perform public.myclinic_scratch_record_payment(
      '24000000-0000-4000-8000-000000000001','64000000-0000-4000-8000-000000000001',
      100,'cash', current_date, '', '74000000-0000-4000-8000-000000000003');
    raise exception 'expected payment:overpaid';
  exception when others then
    if sqlerrm <> 'payment:overpaid' then raise; end if;
    raise notice 'PASS: paying more than the balance is refused';
  end;
  begin
    perform public.myclinic_scratch_record_payment(
      '24000000-0000-4000-8000-000000000001','64000000-0000-4000-8000-000000000002',
      100,'credit', current_date, '', '74000000-0000-4000-8000-000000000004');
    raise exception 'expected payment:method';
  exception when others then
    if sqlerrm <> 'payment:method' then raise; end if;
    raise notice 'PASS: clinic credit is not accepted as money received';
  end;
end $t$;

-- 7: the ledger cannot be rewritten.
reset role;
do $t$ begin
  begin
    update public.myclinic_scratch_payments set amount_paise = 1
     where key = '74000000-0000-4000-8000-000000000001';
    raise exception 'expected payment:immutable on update';
  exception when others then
    if sqlerrm <> 'payment:immutable' then raise; end if;
    raise notice 'PASS: a recorded payment cannot be updated';
  end;
  begin
    delete from public.myclinic_scratch_payments
     where key = '74000000-0000-4000-8000-000000000001';
    raise exception 'expected payment:immutable on delete';
  exception when others then
    if sqlerrm <> 'payment:immutable' then raise; end if;
    raise notice 'PASS: a recorded payment cannot be deleted';
  end;
end $t$;

-- 8: a writer that inserts a ledger row without updating the invoice is caught
-- before commit, not silently ignored.
do $t$ begin
  begin
    insert into public.myclinic_scratch_payments
      (clinic_id, invoice_id, amount_paise, method, received_on, key)
    values ('24000000-0000-4000-8000-000000000001','64000000-0000-4000-8000-000000000005',
            100,'cash', current_date, '74000000-0000-4000-8000-000000000005');
    set constraints all immediate;
    raise exception 'expected payment:ledger-mismatch';
  exception when others then
    if sqlerrm <> 'payment:ledger-mismatch' then raise; end if;
    raise notice 'PASS: a ledger row that the invoice does not reflect is refused';
  end;
end $t$;
set constraints all deferred;

-- 9 + 10: the reverse direction, and voiding an invoice that holds money.
-- The schema already refuses a void on a paid invoice unless the caller is the
-- clinic owner, so act as the owner from here on.
select set_config('request.jwt.claims',
  '{"sub":"14000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
do $t$ begin
  begin
    update public.invoices set paid_paise = 400, status = 'partial'
     where id = '64000000-0000-4000-8000-000000000003';
    set constraints all immediate;
    raise exception 'expected payment:ledger-mismatch';
  exception when others then
    if sqlerrm <> 'payment:ledger-mismatch' then raise; end if;
    raise notice 'PASS: paid_paise without ledger rows is refused';
  end;
end $t$;
set constraints all deferred;

do $t$ begin
  begin
    update public.invoices set status = 'paid'
     where id = '64000000-0000-4000-8000-000000000005';
    set constraints all immediate;
    raise exception 'expected payment:status-mismatch';
  exception when others then
    if sqlerrm <> 'payment:status-mismatch' then raise; end if;
    raise notice 'PASS: an invoice cannot claim paid status without a ledger';
  end;
end $t$;
set constraints all deferred;

do $t$ begin
  begin
    update public.invoices set status = 'void'
     where id = '64000000-0000-4000-8000-000000000001';
    set constraints all immediate;
    raise exception 'expected payment:void-reconciliation';
  exception when others then
    if sqlerrm <> 'payment:void-reconciliation' then raise; end if;
    raise notice 'PASS: voiding a paid invoice requires reconciliation first';
  end;
end $t$;
set constraints all deferred;

-- 11 + 12: a draft cannot take money, and dates are checked.
select set_config('request.jwt.claims',
  '{"sub":"14000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
set local role authenticated;
do $t$ begin
  begin
    perform public.myclinic_scratch_record_payment(
      '24000000-0000-4000-8000-000000000001','64000000-0000-4000-8000-000000000004',
      100,'cash', current_date, '', '74000000-0000-4000-8000-000000000006');
    raise exception 'expected payment:draft';
  exception when others then
    if sqlerrm <> 'payment:draft' then raise; end if;
    raise notice 'PASS: a draft invoice cannot receive a payment';
  end;
  begin
    perform public.myclinic_scratch_record_payment(
      '24000000-0000-4000-8000-000000000001','64000000-0000-4000-8000-000000000005',
      100,'cash', current_date + 1, '', '74000000-0000-4000-8000-000000000007');
    raise exception 'expected payment:future';
  exception when others then
    if sqlerrm <> 'payment:future' then raise; end if;
    raise notice 'PASS: money cannot be received in the future';
  end;
  begin
    perform public.myclinic_scratch_record_payment(
      '24000000-0000-4000-8000-000000000001','64000000-0000-4000-8000-000000000005',
      100,'cash', current_date - 5, '', '74000000-0000-4000-8000-000000000008');
    raise exception 'expected payment:date-before-invoice';
  exception when others then
    if sqlerrm <> 'payment:date-before-invoice' then raise; end if;
    raise notice 'PASS: money cannot be dated before the invoice';
  end;
end $t$;

-- 13: bill-level discount with GST is blocked for every writer.
reset role;
do $t$ begin
  begin
    insert into public.invoices
      (clinic_id,number,patient_id,issued_on,subtotal_paise,discount_paise,tax_paise,total_paise)
    values ('24000000-0000-4000-8000-000000000001','INV/2526/0099',
            '44000000-0000-4000-8000-000000000001',current_date,1000,100,90,990);
    raise exception 'expected billing:discount-tax-review';
  exception when others then
    if sqlerrm <> 'billing:discount-tax-review' then raise; end if;
    raise notice 'PASS: a bill discount combined with GST is refused for manual review';
  end;
end $t$;

do $t$ declare v_id uuid; begin
  insert into public.invoices
    (clinic_id,number,patient_id,issued_on,subtotal_paise,discount_paise,tax_paise,total_paise)
  values ('24000000-0000-4000-8000-000000000001','INV/2526/0100',
          '44000000-0000-4000-8000-000000000001',current_date,1000,0,90,1090)
  returning id into v_id;
  raise notice 'PASS: an invoice with GST and no bill discount is accepted (line discounts remain available)';
end $t$;

-- 14: another clinic cannot put money on this invoice.
do $t$ declare r record; begin
  perform set_config('request.jwt.claims',
    '{"sub":"14000000-0000-4000-8000-000000000003","role":"authenticated"}', true);
  begin
    perform public.myclinic_scratch_record_payment(
      '24000000-0000-4000-8000-000000000001','64000000-0000-4000-8000-000000000002',
      100,'cash', current_date, '', '74000000-0000-4000-8000-000000000009');
    raise exception 'expected payment:forbidden';
  exception when others then
    if sqlerrm <> 'payment:forbidden' then raise; end if;
    raise notice 'PASS: another clinic''s owner cannot record a payment here';
  end;
  if (select count(*) from public.myclinic_scratch_payment_status('74000000-0000-4000-8000-000000000001')) > 0 then
    raise exception 'payment status leaked across clinics';
  end if;
  raise notice 'PASS: payment status lookup is empty for another clinic';
end $t$;

-- 15: the desk can reconcile its own key, and an unknown key shows nothing.
set local role authenticated;
do $t$ declare n int; r record; begin
  perform set_config('request.jwt.claims',
    '{"sub":"14000000-0000-4000-8000-000000000002","role":"authenticated"}', true);
  select count(*) into n from public.myclinic_scratch_payment_status('74000000-0000-4000-8000-000000000001');
  if n <> 1 then raise exception 'expected one status row, got %', n; end if;
  select * into r from public.myclinic_scratch_payment_status('74000000-0000-4000-8000-000000000001');
  if r.amount_paise <> 300 or r.paid_paise <> 1000 or r.invoice_status <> 'paid' then
    raise exception 'status row wrong: % / % / %', r.amount_paise, r.paid_paise, r.invoice_status;
  end if;
  select count(*) into n from public.myclinic_scratch_payment_status('74000000-0000-4000-8000-0000000000ff');
  if n <> 0 then raise exception 'unknown key returned a row'; end if;
  raise notice 'PASS: the recorded payment is reconcilable by key, and unknown keys show nothing';
end $t$;

rollback;
do $t$ begin
  if exists (select 1 from public.invoices where id = '64000000-0000-4000-8000-000000000001') then
    raise exception 'fixture rollback failed';
  end if;
  raise notice 'ALL SCRATCH BILLING LEDGER CHECKS PASSED (fictional fixtures rolled back)';
end $t$;
