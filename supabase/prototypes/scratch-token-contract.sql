-- =============================================================================
-- SCRATCH-ONLY DESIGN PROTOTYPE — NOT A MIGRATION, NOT A FIX, NOT DEPLOYABLE
-- =============================================================================
-- Purpose: prove that the token contract described in
-- docs/TOKEN-ISSUE-CONTRACT.md can be expressed and tested in PostgreSQL, and
-- that the hazards observed in the legacy public.issue_token() are refused.
-- The legacy function is NOT modified, replaced or granted here.
--
-- This file:
--   * refuses to run unless connected over a Unix socket to a database named
--     exactly myclinic_lockdown_scratch, at schema 22, with the write-stop
--     prototype absent and an explicit session acknowledgement;
--   * installs an exclusion constraint on public.appointments and a prototype
--     function with a myclinic_scratch_ prefix;
--   * is never loaded by supabase/schema.sql, has no release migration, and has
--     not been run against Supabase, staging or production.
--
-- A real migration would need: data cleanup before the constraint, a decision on
-- btree_gist availability in the hosted project, every writer (public_book,
-- imports, other RPCs) adopting the same constraint, clinic timezone handling
-- instead of the server's localtime, and clinical/front-desk sign-off.
-- =============================================================================

\set ON_ERROR_STOP on
-- An omitted -v scratch_ack=... must reach the gate as an empty acknowledgement
-- (a readable refusal) rather than as a psql interpolation error.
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
  if to_regprocedure('public.myclinic_scratch_issue_token(uuid,uuid,uuid,date,text,integer,uuid)') is not null then
    raise exception 'refusing to run: prototype already installed; drop the scratch database instead';
  end if;
  if coalesce(current_setting('myclinic.scratch_ack', true), '') <>
     'I_UNDERSTAND_THIS_IS_A_DISPOSABLE_SCRATCH_DESIGN_PROTOTYPE' then
    raise exception 'refusing to run: pass -v scratch_ack=I_UNDERSTAND_THIS_IS_A_DISPOSABLE_SCRATCH_DESIGN_PROTOTYPE';
  end if;
end $gate$;

-- btree_gist lets an exclusion constraint combine `doctor_id WITH =` and an
-- interval overlap. Hosted availability is an open question, not verified here.
create extension if not exists btree_gist;

-- ---------------------------------------------------------------- constraints
-- Interval overlap per doctor per day, for live (non-cancelled) rows. This is
-- what makes the guarantee hold for *every* writer, including direct inserts,
-- public booking and old clients, instead of only for the function below.
alter table public.appointments
  drop constraint if exists myclinic_scratch_appointments_no_overlap;
alter table public.appointments
  add constraint myclinic_scratch_appointments_no_overlap
  exclude using gist (
    doctor_id with =,
    scheduled_on with =,
    tsrange(
      scheduled_on + scheduled_at,
      scheduled_on + scheduled_at + (duration_minutes * interval '1 minute')
    ) with &&
  ) where (status <> 'cancelled');

-- ------------------------------------------------------------------- requests
-- One row per accepted request, so a retry after a lost response returns the
-- recorded appointment instead of issuing a second token.
create table if not exists public.myclinic_scratch_token_requests (
  key uuid primary key,
  clinic_id uuid not null references public.clinics(id) on delete cascade,
  doctor_id uuid not null references public.staff(id) on delete cascade,
  patient_id uuid not null references public.patients(id) on delete cascade,
  scheduled_on date not null,
  kind text not null,
  duration_minutes integer not null,
  appointment_id uuid not null references public.appointments(id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.myclinic_scratch_token_requests enable row level security;
revoke all on public.myclinic_scratch_token_requests from anon, authenticated;

-- ------------------------------------------------------------------- function
create or replace function public.myclinic_scratch_issue_token(
  p_clinic uuid,
  p_patient uuid,
  p_doctor uuid,
  p_on date,
  p_kind text default 'New consultation',
  p_duration integer default 15,
  p_key uuid default null
) returns public.appointments
language plpgsql security definer set search_path = public as $$
declare
  v_clinic public.clinics;
  v_staff public.staff;
  v_patient uuid;
  v_req public.myclinic_scratch_token_requests;
  v_row public.appointments;
  v_sessions jsonb;
  v_session jsonb;
  v_start time;
  v_session_end time;
  v_slot time;
  v_tok integer;
  v_branch uuid;
  v_branches uuid[];
  v_kind text := coalesce(nullif(btrim(coalesce(p_kind, '')), ''), 'New consultation');
  v_duration integer := coalesce(p_duration, 15);
begin
  -- A caller-chosen request key is required: without one, a retry cannot be told
  -- apart from a second patient visit, and that is exactly how duplicates arose.
  if p_key is null then
    raise exception 'token:idempotency-required' using errcode = 'P0001';
  end if;

  if not public.has_role(p_clinic, array['owner','doctor','frontdesk']) then
    raise exception 'token:forbidden' using errcode = '42501';
  end if;

  select * into v_clinic from public.clinics where id = p_clinic;
  if not found then
    raise exception 'token:forbidden' using errcode = '42501';
  end if;

  select id into v_patient from public.patients where id = p_patient and clinic_id = p_clinic;
  if v_patient is null then
    raise exception 'token:forbidden' using errcode = '42501';
  end if;

  -- The treating doctor must be a doctor (or the owner). A front-desk row may
  -- issue on the desk's behalf but it is never recorded as the clinician.
  select * into v_staff from public.staff
   where id = p_doctor and clinic_id = p_clinic and active;
  if v_staff.id is null or v_staff.role not in ('owner','doctor') then
    raise exception 'token:doctor' using errcode = 'P0001';
  end if;

  if v_duration < 5 or v_duration > 240 then
    raise exception 'token:duration' using errcode = 'P0001';
  end if;

  -- Branch scope. Provisional: a caller with no assignment at all may use the
  -- resolved branch; a caller with assignments must be entitled to it. The real
  -- rule needs front-desk sign-off before it constrains production.
  v_branch := public.current_branch_id(p_clinic);
  v_branches := array(select public.user_branch_ids(p_clinic));
  if v_branch is null then
    raise exception 'token:branch' using errcode = 'P0001';
  end if;
  if cardinality(v_branches) > 0 and not (v_branch = any (v_branches)) then
    raise exception 'token:branch:forbidden' using errcode = '42501';
  end if;

  -- Replay first, before every date/availability check: a retry of an accepted
  -- request must return what was accepted, even if it is now "too late".
  select * into v_req from public.myclinic_scratch_token_requests r where r.key = p_key;
  if found then
    if v_req.clinic_id <> p_clinic then
      raise exception 'token:idempotency-conflict' using errcode = '42501';
    end if;
    if v_req.doctor_id <> p_doctor
       or v_req.patient_id <> v_patient
       or v_req.scheduled_on <> p_on
       or v_req.kind <> v_kind
       or v_req.duration_minutes <> v_duration then
      raise exception 'token:idempotency-mismatch' using errcode = 'P0001';
    end if;
    select * into v_row from public.appointments where id = v_req.appointment_id;
    return v_row;
  end if;

  -- Closed days, clinic first and then the doctor's own.
  if p_on < current_date then
    raise exception 'token:past' using errcode = 'P0001';
  end if;
  if v_clinic.closed_weekdays @> array[extract(dow from p_on)::smallint]
     or v_staff.closed_weekdays @> array[extract(dow from p_on)::smallint] then
    raise exception 'token:closed' using errcode = 'P0001';
  end if;
  if v_clinic.closed_dates @> array[p_on] or v_staff.closed_dates @> array[p_on] then
    raise exception 'token:closed' using errcode = 'P0001';
  end if;

  -- One live token per patient per doctor per day. A follow-up needs an explicit
  -- staff decision (cancel/re-issue), never a silent second number.
  if exists (
    select 1 from public.appointments a
     where a.patient_id = v_patient and a.doctor_id = p_doctor
       and a.scheduled_on = p_on and a.status <> 'cancelled' and a.token_no is not null
  ) then
    raise exception 'token:duplicate' using errcode = 'P0001';
  end if;

  -- Every writer that takes this lock or the constraint is serialised; the lock
  -- alone is not the guarantee, the exclusion constraint is.
  perform pg_advisory_xact_lock(hashtext(p_doctor::text || p_on::text));

  select coalesce(max(token_no), 0) + 1 into v_tok
    from public.appointments
   where doctor_id = p_doctor and scheduled_on = p_on;

  -- Candidate starts come from the doctor's sessions inside the clinic's hours,
  -- stepping by the doctor's own slot size and requiring the whole requested
  -- duration to fit. No fixed 15-minute grid, no fallback to the clock.
  v_sessions := case when coalesce(jsonb_array_length(v_staff.sessions), 0) > 0
                     then v_staff.sessions else v_clinic.sessions end;
  if coalesce(jsonb_array_length(v_sessions), 0) = 0 then
    raise exception 'token:no-sessions' using errcode = 'P0001';
  end if;

  for v_session in select value from jsonb_array_elements(v_sessions) loop
    v_start := (v_session->>'start')::time;
    v_session_end := (v_session->>'end')::time;
    while v_start + (v_duration * interval '1 minute') <= v_session_end loop
      if (p_on > current_date or v_start >= localtime)
         and not exists (
           select 1 from public.appointments a
            where a.doctor_id = p_doctor and a.scheduled_on = p_on
              and a.status <> 'cancelled'
              and a.scheduled_at < v_start + (v_duration * interval '1 minute')
              and v_start < a.scheduled_at + (a.duration_minutes * interval '1 minute')
         ) then
        v_slot := v_start;
        exit;
      end if;
      v_start := v_start + (v_staff.slot_minutes * interval '1 minute');
    end loop;
    exit when v_slot is not null;
  end loop;

  if v_slot is null then
    raise exception 'token:full' using errcode = 'P0001';
  end if;

  insert into public.appointments
    (clinic_id, patient_id, doctor_id, scheduled_on, scheduled_at, duration_minutes,
     kind, source, status, token_no)
  values
    (p_clinic, v_patient, p_doctor, p_on, v_slot, v_duration,
     v_kind, 'walk-in', 'checked-in', v_tok)
  returning * into v_row;

  insert into public.myclinic_scratch_token_requests
    (key, clinic_id, doctor_id, patient_id, scheduled_on, kind, duration_minutes, appointment_id)
  values
    (p_key, p_clinic, p_doctor, v_patient, p_on, v_kind, v_duration, v_row.id);

  return v_row;
exception
  when exclusion_violation then
    raise exception 'token:slot-taken' using errcode = 'P0001';
  when unique_violation then
    raise exception 'token:conflict' using errcode = 'P0001';
end $$;

revoke all on function public.myclinic_scratch_issue_token(uuid,uuid,uuid,date,text,integer,uuid) from public;
grant execute on function public.myclinic_scratch_issue_token(uuid,uuid,uuid,date,text,integer,uuid) to authenticated;

-- Read-back for ambiguous outcomes: the UI asks what its key produced instead of
-- retrying blind. Only clinic members may look a key up, and only within their
-- own clinic.
create or replace function public.myclinic_scratch_token_status(p_key uuid)
returns table (appointment_id uuid, token_no integer, scheduled_on date,
               scheduled_at time, status text, branch_id uuid)
language sql stable security definer set search_path = public as $$
  select a.id, a.token_no, a.scheduled_on, a.scheduled_at, a.status, a.branch_id
    from public.myclinic_scratch_token_requests r
    join public.appointments a on a.id = r.appointment_id
   where r.key = p_key
     and public.is_clinic_staff(r.clinic_id);
$$;

revoke all on function public.myclinic_scratch_token_status(uuid) from public;
grant execute on function public.myclinic_scratch_token_status(uuid) to authenticated;

do $done$ begin
  raise notice 'scratch token contract prototype installed (NOT a migration)';
end $done$;
