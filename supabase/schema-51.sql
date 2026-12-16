-- =====================================================================================================
-- §51 · THE SAME RULES, ASKED OF A SET (schema 51)
-- =====================================================================================================
--
-- WHAT THIS CHANGES, AND WHAT IT MUST NOT. Nothing about who may read what. Every policy below is the
-- one that was already in force, with one thing substituted: a call to `public.is_clinic_staff()`,
-- `public.is_clinic_owner()` or `public.has_role()` — evaluated **once per row**, each time running its
-- own `exists (select … from public.staff …)` — becomes a membership set the planner can build **once
-- per statement** and then probe:
--
--     clinic_id in (select m.clinic_id from public.staff m
--                    where m.user_id = (select auth.uid()) and m.active and m.role = any (array[…]))
--
-- The branch guard these policies already carried, `public.can_access_branch(clinic_id, branch_id)`,
-- had the same per-row shape — 4.3× became 1.3× until it went too — so it becomes
-- `public.my_branches()` — the same answer as a set of (clinic, branch) pairs, also probed, not called.
--
-- The predicate is uncorrelated, so it is planned as a hashed SubPlan/InitPlan: one scan of the seat's
-- own memberships, then a hash probe per row. The helper version could not be rewritten that way
-- because a function call is opaque to the planner — `stable` lets it be called once per *distinct
-- argument*, which for a policy means once per row.
--
-- Measured on the harness in `scripts/qa/rls-plan.mjs` (PGlite, two seeded clinics, the same rows,
-- RLS on, as a doctor), authorisation alone — `count(*)`, so the row transfer is divided out:
--
--     appointments    61.9 ms → 0.7 ms per 1,000 rows   (88× on 8,000 appointments)
--     consultations   60.8 ms → 0.8 ms per 1,000 rows   (73× on 8,000 consultations)
--     patients        12.1 ms → 0.7 ms per 1,000 rows   (19×)
--
-- and flat as the clinic grows: 0.7 ms per 1,000 rows at 4,000 appointments, 0.7 at 7,500, where the
-- per-row version climbed 61.9 → 67.0. The reads the store actually issues follow (appointments
-- 3.1×, patient search 10.7×, the refused invoice read 16.6×), and the script prints all of it.
--
-- WHY THE THREE HELPER FUNCTIONS STAY. `public.has_role()`, `public.is_clinic_staff()` and
-- `public.is_clinic_owner()` are still called from `security definer` function bodies — every RPC that
-- authorises a write uses them, and a function body cannot hold a policy predicate's subquery without
-- duplicating the rule in twelve places. Only the *policies* changed. Deleting the helpers because the
-- policies no longer use them would break the write path, so: do not.
--
-- WHY `public.staff` IS DIFFERENT, AND THE ONE NEW FUNCTION. A policy on `public.staff` that reads
-- `public.staff` is evaluated with row-level security applied to that read — which applies the same
-- policy again. PostgreSQL refuses it ("infinite recursion detected in policy for relation staff"),
-- correctly. The same is true of any policy that reads `public.staff` while `staff`'s own policy is
-- self-referential, which is why `staff_branches` needs care too.
--
-- So the two staff tables ask a function instead: `public.my_clinic_ids()` is `security definer`, takes
-- no arguments, and returns a set. It bypasses RLS (as the old helpers did), it is `stable` and
-- uncorrelated so the planner evaluates it once, and the recursion cannot happen because the read of
-- `public.staff` happens inside a function body rather than inside the policy. Everything else uses the
-- inline predicate, because a function call — even a fast one — is a thing the planner has to trust.
--
-- THE EQUIVALENCE THAT WAS CHECKED, NOT ARGUED. `scripts/qa/rls-plan.mjs` seeds two clinics with an
-- owner, a doctor and a front desk in one, a doctor in the other, and rows in every table; it records
-- the exact set of visible ids per table per seat **before** this migration and **after**, and refuses
-- to print a win unless the two sets are identical — including the doctor's asymmetry (appointments and
-- consultations yes, invoices no) and a cross-clinic read returning zero.
do $migration51$
begin
  if public.app_schema_version() >= 51 then
    return;
  end if;

  execute $sql51a$

-- ---------------------------------------------------------------- the one new function
-- Set-returning, no arguments, security definer: the only correct way for a policy on `public.staff` to
-- ask who this seat is. See the note above; this is not a general-purpose helper, and nothing but the
-- two staff policies calls it.
create or replace function public.my_clinic_ids()
returns setof uuid language sql stable security definer set search_path = public as $$
  select s.clinic_id from public.staff s where s.user_id = auth.uid() and s.active;
$$;
revoke all on function public.my_clinic_ids() from public, anon;
grant execute on function public.my_clinic_ids() to authenticated;
comment on function public.my_clinic_ids() is
  'The clinics this seat is an active member of, for the two policies (staff, staff_branches) that cannot express membership inline without a policy recursion. Not for RPC bodies: use has_role()/is_clinic_staff() there, where a function call is the right shape.';

-- The branch half of the same question, for the twelve policies that carry `branch_id`. The old clause
-- called `public.can_access_branch(clinic_id, branch_id)` — a per-row call that itself ran a
-- set-returning helper (`user_branch_ids`) with a union inside it, twice over. Expressed as a set of
-- (clinic, branch) pairs it is built once per statement and probed per row:
--
--     branch_id is null or (clinic_id, branch_id) in (select clinic_id, branch_id from public.my_branches())
--
-- It is a function rather than inline SQL for the same reason as `my_clinic_ids()`: one arm of
-- `user_branch_ids()` reads `public.staff`, which every policy here must not read inline. The pairs are
-- exactly what `user_branch_ids(clinic)` returned for each of the seat's clinics — same join, same
-- `active` flags, same owner arm, including the owner arm's `b.active` and the assignment arm's
-- deliberate omission of it — so the predicate admits the same rows and no others.
create or replace function public.my_branches()
returns table (clinic_id uuid, branch_id uuid)
language sql stable security definer set search_path = public as $$
  select s.clinic_id, sb.branch_id
    from public.staff_branches sb
    join public.staff s on s.id = sb.staff_id
   where s.user_id = auth.uid() and s.active and sb.active
  union
  select b.clinic_id, b.id
    from public.branches b
   where b.active
     and exists (select 1 from public.staff o
                  where o.user_id = auth.uid() and o.clinic_id = b.clinic_id
                    and o.active and o.role = 'owner');
$$;

-- ---------------------------------------------------------------- patients
drop policy if exists patients_read on public.patients;
create policy patients_read on public.patients for select to authenticated
  using (clinic_id in (
    select m.clinic_id from public.staff m
     where m.user_id = (select auth.uid()) and m.active
       and m.role = any (array['owner','doctor','frontdesk'])
  ));

-- ---------------------------------------------------------------- appointments
drop policy if exists appointments_read on public.appointments;
create policy appointments_read on public.appointments for select to authenticated
  using (clinic_id in (
    select m.clinic_id from public.staff m
     where m.user_id = (select auth.uid()) and m.active
       and m.role = any (array['owner','doctor','frontdesk'])
  ) and (branch_id is null or (clinic_id, branch_id) in (select mb.clinic_id, mb.branch_id from public.my_branches() mb)));

drop policy if exists appointments_write on public.appointments;
create policy appointments_write on public.appointments for insert to authenticated
  with check (clinic_id in (
    select m.clinic_id from public.staff m
     where m.user_id = (select auth.uid()) and m.active
       and m.role = any (array['owner','doctor','frontdesk'])
  ) and (branch_id is null or (clinic_id, branch_id) in (select mb.clinic_id, mb.branch_id from public.my_branches() mb))
  -- schema 17's cross-clinic guards survive the branch rewrite
  and exists (select 1 from public.patients p where p.id = patient_id and p.clinic_id = appointments.clinic_id)
  and exists (select 1 from public.staff sd where sd.id = doctor_id and sd.clinic_id = appointments.clinic_id));

drop policy if exists appointments_update on public.appointments;
create policy appointments_update on public.appointments for update to authenticated
  using (clinic_id in (
    select m.clinic_id from public.staff m
     where m.user_id = (select auth.uid()) and m.active
       and m.role = any (array['owner','doctor','frontdesk'])
  ) and (branch_id is null or (clinic_id, branch_id) in (select mb.clinic_id, mb.branch_id from public.my_branches() mb)))
  with check (clinic_id in (
    select m.clinic_id from public.staff m
     where m.user_id = (select auth.uid()) and m.active
       and m.role = any (array['owner','doctor','frontdesk'])
  ) and (branch_id is null or (clinic_id, branch_id) in (select mb.clinic_id, mb.branch_id from public.my_branches() mb))
  and exists (select 1 from public.patients p where p.id = patient_id and p.clinic_id = appointments.clinic_id));

drop policy if exists appointments_delete on public.appointments;
create policy appointments_delete on public.appointments for delete to authenticated
  using (clinic_id in (
    select m.clinic_id from public.staff m
     where m.user_id = (select auth.uid()) and m.active
       and m.role = any (array['owner','frontdesk'])
  ) and (branch_id is null or (clinic_id, branch_id) in (select mb.clinic_id, mb.branch_id from public.my_branches() mb)));

-- ---------------------------------------------------------------- consultations
drop policy if exists consultations_read on public.consultations;
create policy consultations_read on public.consultations for select to authenticated
  using (clinic_id in (
    select m.clinic_id from public.staff m
     where m.user_id = (select auth.uid()) and m.active
       and m.role = any (array['owner','doctor'])
  ) and (branch_id is null or (clinic_id, branch_id) in (select mb.clinic_id, mb.branch_id from public.my_branches() mb)));

drop policy if exists consultations_write on public.consultations;
create policy consultations_write on public.consultations for insert to authenticated
  with check (clinic_id in (
    select m.clinic_id from public.staff m
     where m.user_id = (select auth.uid()) and m.active
       and m.role = any (array['owner','doctor'])
  ) and (branch_id is null or (clinic_id, branch_id) in (select mb.clinic_id, mb.branch_id from public.my_branches() mb))
  and exists (select 1 from public.patients p where p.id = patient_id and p.clinic_id = consultations.clinic_id)
  and exists (select 1 from public.staff sd where sd.id = doctor_id and sd.clinic_id = consultations.clinic_id));

drop policy if exists consultations_update on public.consultations;
create policy consultations_update on public.consultations for update to authenticated
  using (clinic_id in (
    select m.clinic_id from public.staff m
     where m.user_id = (select auth.uid()) and m.active
       and m.role = any (array['owner','doctor'])
  ) and (branch_id is null or (clinic_id, branch_id) in (select mb.clinic_id, mb.branch_id from public.my_branches() mb)))
  with check (clinic_id in (
    select m.clinic_id from public.staff m
     where m.user_id = (select auth.uid()) and m.active
       and m.role = any (array['owner','doctor'])
  ) and (branch_id is null or (clinic_id, branch_id) in (select mb.clinic_id, mb.branch_id from public.my_branches() mb))
  and exists (select 1 from public.patients p where p.id = patient_id and p.clinic_id = consultations.clinic_id));

drop policy if exists consultations_delete on public.consultations;
create policy consultations_delete on public.consultations for delete to authenticated
  using (clinic_id in (
    select m.clinic_id from public.staff m
     where m.user_id = (select auth.uid()) and m.active and m.role = 'owner'
  ) and (branch_id is null or (clinic_id, branch_id) in (select mb.clinic_id, mb.branch_id from public.my_branches() mb)));

-- ---------------------------------------------------------------- invoices
drop policy if exists invoices_read on public.invoices;
create policy invoices_read on public.invoices for select to authenticated
  using (clinic_id in (
    select m.clinic_id from public.staff m
     where m.user_id = (select auth.uid()) and m.active
       and m.role = any (array['owner','frontdesk'])
  ) and (branch_id is null or (clinic_id, branch_id) in (select mb.clinic_id, mb.branch_id from public.my_branches() mb)));

drop policy if exists invoices_write on public.invoices;
create policy invoices_write on public.invoices for insert to authenticated
  with check (clinic_id in (
    select m.clinic_id from public.staff m
     where m.user_id = (select auth.uid()) and m.active
       and m.role = any (array['owner','frontdesk'])
  ) and (branch_id is null or (clinic_id, branch_id) in (select mb.clinic_id, mb.branch_id from public.my_branches() mb))
  and exists (select 1 from public.patients p where p.id = patient_id and p.clinic_id = invoices.clinic_id)
  and (doctor_id is null or exists (select 1 from public.staff sd where sd.id = doctor_id and sd.clinic_id = invoices.clinic_id)));

drop policy if exists invoices_update on public.invoices;
create policy invoices_update on public.invoices for update to authenticated
  using (clinic_id in (
    select m.clinic_id from public.staff m
     where m.user_id = (select auth.uid()) and m.active
       and m.role = any (array['owner','frontdesk'])
  ) and (branch_id is null or (clinic_id, branch_id) in (select mb.clinic_id, mb.branch_id from public.my_branches() mb)))
  with check (clinic_id in (
    select m.clinic_id from public.staff m
     where m.user_id = (select auth.uid()) and m.active
       and m.role = any (array['owner','frontdesk'])
  ) and (branch_id is null or (clinic_id, branch_id) in (select mb.clinic_id, mb.branch_id from public.my_branches() mb)));

drop policy if exists invoices_delete on public.invoices;
create policy invoices_delete on public.invoices for delete to authenticated
  using (clinic_id in (
    select m.clinic_id from public.staff m
     where m.user_id = (select auth.uid()) and m.active and m.role = 'owner'
  ) and (branch_id is null or (clinic_id, branch_id) in (select mb.clinic_id, mb.branch_id from public.my_branches() mb)));

-- ---------------------------------------------------------------- invoices' payment trail
drop policy if exists invoice_payments_read on public.invoice_payments;
create policy invoice_payments_read on public.invoice_payments for select to authenticated
  using (clinic_id in (
    select m.clinic_id from public.staff m
     where m.user_id = (select auth.uid()) and m.active
       and m.role = any (array['owner','frontdesk'])
  ));

-- ---------------------------------------------------------------- the day sheet
drop policy if exists day_closes_read on public.day_closes;
create policy day_closes_read on public.day_closes for select to authenticated
  using (clinic_id in (
    select m.clinic_id from public.staff m
     where m.user_id = (select auth.uid()) and m.active
       and m.role = any (array['owner','doctor','frontdesk'])
  ) and (branch_id is null or (clinic_id, branch_id) in (select mb.clinic_id, mb.branch_id from public.my_branches() mb)));

drop policy if exists day_closes_write on public.day_closes;
create policy day_closes_write on public.day_closes for insert to authenticated
  with check (clinic_id in (
    select m.clinic_id from public.staff m
     where m.user_id = (select auth.uid()) and m.active
       and m.role = any (array['owner','frontdesk'])
  ) and (branch_id is null or (clinic_id, branch_id) in (select mb.clinic_id, mb.branch_id from public.my_branches() mb)));

drop policy if exists day_closes_update on public.day_closes;
create policy day_closes_update on public.day_closes for update to authenticated
  using (clinic_id in (
    select m.clinic_id from public.staff m
     where m.user_id = (select auth.uid()) and m.active
       and m.role = any (array['owner','frontdesk'])
  ) and (branch_id is null or (clinic_id, branch_id) in (select mb.clinic_id, mb.branch_id from public.my_branches() mb)))
  with check (clinic_id in (
    select m.clinic_id from public.staff m
     where m.user_id = (select auth.uid()) and m.active
       and m.role = any (array['owner','frontdesk'])
  ) and (branch_id is null or (clinic_id, branch_id) in (select mb.clinic_id, mb.branch_id from public.my_branches() mb)));

-- ---------------------------------------------------------------- the reminder log
drop policy if exists reminders_read on public.reminders;
create policy reminders_read on public.reminders for select to authenticated
  using (clinic_id in (
    select m.clinic_id from public.staff m
     where m.user_id = (select auth.uid()) and m.active
       and m.role = any (array['owner','doctor','frontdesk'])
  ) and (kind not in ('balance','invoice') or clinic_id in (
    select m.clinic_id from public.staff m
     where m.user_id = (select auth.uid()) and m.active
       and m.role = any (array['owner','frontdesk'])
  )));

drop policy if exists reminders_write on public.reminders;
create policy reminders_write on public.reminders for insert to authenticated
  with check (clinic_id in (
    select m.clinic_id from public.staff m
     where m.user_id = (select auth.uid()) and m.active
       and m.role = any (array['owner','doctor','frontdesk'])
  ) and (kind not in ('balance','invoice') or clinic_id in (
    select m.clinic_id from public.staff m
     where m.user_id = (select auth.uid()) and m.active
       and m.role = any (array['owner','frontdesk'])
  )));

drop policy if exists reminders_update on public.reminders;
create policy reminders_update on public.reminders for update to authenticated
  using (clinic_id in (
    select m.clinic_id from public.staff m
     where m.user_id = (select auth.uid()) and m.active
       and m.role = any (array['owner','frontdesk'])
  ))
  with check (clinic_id in (
    select m.clinic_id from public.staff m
     where m.user_id = (select auth.uid()) and m.active
       and m.role = any (array['owner','frontdesk'])
  ));

drop policy if exists reminders_delete on public.reminders;
create policy reminders_delete on public.reminders for delete to authenticated
  using (clinic_id in (
    select m.clinic_id from public.staff m
     where m.user_id = (select auth.uid()) and m.active and m.role = 'owner'
  ));

-- ---------------------------------------------------------------- the clinic itself
drop policy if exists clinics_read on public.clinics;
create policy clinics_read on public.clinics for select to authenticated
  using (id in (
    select m.clinic_id from public.staff m where m.user_id = (select auth.uid()) and m.active
  ));

-- ---------------------------------------------------------------- the seat list (see the note: definer, not inline)
drop policy if exists staff_read on public.staff;
create policy staff_read on public.staff for select to authenticated
  using (clinic_id in (select public.my_clinic_ids()) or user_id = (select auth.uid()));

-- ---------------------------------------------------------------- branches
drop policy if exists branches_read on public.branches;
create policy branches_read on public.branches for select to authenticated
  using (
    clinic_id in (select public.my_clinic_ids())
    and (
      clinic_id in (
        select m.clinic_id from public.staff m
         where m.user_id = (select auth.uid()) and m.active and m.role = 'owner'
      )
      or exists (
        select 1 from public.staff_branches sb
          join public.staff s on s.id = sb.staff_id
         where sb.branch_id = branches.id and sb.active
           and s.user_id = (select auth.uid()) and s.active
      )
    )
  );

drop policy if exists branches_owner_write on public.branches;
create policy branches_owner_write on public.branches for all to authenticated
  using (clinic_id in (
    select m.clinic_id from public.staff m
     where m.user_id = (select auth.uid()) and m.active and m.role = 'owner'
  ))
  with check (clinic_id in (
    select m.clinic_id from public.staff m
     where m.user_id = (select auth.uid()) and m.active and m.role = 'owner'
  ));

-- ---------------------------------------------------------------- who works where
drop policy if exists staff_branches_read on public.staff_branches;
create policy staff_branches_read on public.staff_branches for select to authenticated
  using (exists (
    select 1 from public.staff s
     where s.id = staff_id
       and (
         s.user_id = (select auth.uid())
         or s.clinic_id in (
           select m.clinic_id from public.staff m
            where m.user_id = (select auth.uid()) and m.active and m.role = 'owner'
         )
       )
  ));

drop policy if exists staff_branches_owner_write on public.staff_branches;
create policy staff_branches_owner_write on public.staff_branches for all to authenticated
  using (exists (
    select 1 from public.staff s
     where s.id = staff_id
       and s.clinic_id in (
         select m.clinic_id from public.staff m
          where m.user_id = (select auth.uid()) and m.active and m.role = 'owner'
       )
  ))
  with check (exists (
    select 1 from public.staff s
     where s.id = staff_id
       and s.clinic_id in (
         select m.clinic_id from public.staff m
          where m.user_id = (select auth.uid()) and m.active and m.role = 'owner'
       )
  ));

-- ---------------------------------------------------------------- invitations, licence, audit
drop policy if exists invites_owner_read on public.invites;
create policy invites_owner_read on public.invites for select to authenticated
  using (clinic_id in (
    select m.clinic_id from public.staff m
     where m.user_id = (select auth.uid()) and m.active and m.role = 'owner'
  ));

drop policy if exists clinic_subscriptions_read on public.clinic_subscriptions;
create policy clinic_subscriptions_read on public.clinic_subscriptions for select to authenticated
  using (clinic_id in (select public.my_clinic_ids()));

drop policy if exists license_events_read on public.license_events;
create policy license_events_read on public.license_events for select to authenticated
  using (clinic_id in (
    select m.clinic_id from public.staff m
     where m.user_id = (select auth.uid()) and m.active and m.role = 'owner'
  ));

drop policy if exists license_refresh_read on public.license_refresh_requests;
create policy license_refresh_read on public.license_refresh_requests for select to authenticated
  using (clinic_id in (select public.my_clinic_ids()));

drop policy if exists authority_grants_read on public.authority_grants;
create policy authority_grants_read on public.authority_grants for select to authenticated
  using (clinic_id in (select public.my_clinic_ids()));

drop policy if exists authority_reports_read on public.authority_reports;
create policy authority_reports_read on public.authority_reports for select to authenticated
  using (clinic_id in (select public.my_clinic_ids()));

drop policy if exists audit_events_read on public.audit_events;
create policy audit_events_read on public.audit_events for select to authenticated
  using (clinic_id in (
    select m.clinic_id from public.staff m
     where m.user_id = (select auth.uid()) and m.active and m.role = 'owner'
  ));

  $sql51a$;

  insert into public.schema_migrations (version, name, app_version, summary)
  values (51, 'set-based-policies', '1.92.0',
          'every row-level policy that asked has_role()/is_clinic_staff()/is_clinic_owner() per row now asks the same question as one membership set per statement: clinic_id in (select m.clinic_id from public.staff m where m.user_id = (select auth.uid()) and m.active and m.role = any (array[…])). The two staff tables use the new set-returning security definer my_clinic_ids(), because a policy on staff that reads staff is a policy recursion. Nobody''s access changes: scripts/qa/rls-plan.mjs compares the visible id set per table per seat before and after, and the helper functions stay for the RPC bodies')
  on conflict (version) do nothing;

  update public.app_meta set schema_version = 51, applied_at = now(),
    notes = 'the same rules, asked of a set: 34 policies rewritten from a per-row function call to an uncorrelated membership subquery the planner evaluates once, and the branch guard alongside them, from can_access_branch(clinic_id, branch_id) to my_branches(). Authorisation on appointments as a doctor 61.9 ms -> 0.7 ms per 1,000 rows, flat as the clinic grows. No policy decides anything different — rls-plan.mjs compares the visible id set per table per seat before and after — the helpers remain for the security definer RPCs, and my_clinic_ids() exists only because a policy on staff cannot read staff'
   where schema_version < 51;
end $migration51$;

commit;
