-- =============================================================================
-- myClinic — database schema
--
--   ██  THIS IS THE ONLY SQL FILE THE APP NEEDS.
--
--   Run it whole, top to bottom, in Supabase → SQL Editor.
--   Or:  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/schema.sql
--
-- It is idempotent and additive: safe to re-run on any version, from a blank
-- project to the current one. It never drops a table, never deletes a clinical
-- or billing record, and never rewrites a row you have already changed.
--
-- ── What is inside ───────────────────────────────────────────────────────────
--   §0  version + migration registry     how the database learns where it is
--   §1  core tables                      clinics, staff, patients, appointments…
--   §2  row-level security               the role matrix, enforced by Postgres
--   §3  subscriptions and licensing      trial → active → grace → read-only
--   §4  clinic branding                  logos on documents and messages
--   §5  helper functions                 tokens, invoice numbers, provisioning
--   §6  prescription numbering           RX series + safety acknowledgement log
--   §7  day close + reminder log         cash reconciliation + what was sent
--   §8  public booking                   a stranger books a slot, and only that
--   §9  clinic slug                      one clinic, one public address
--  §10  who reads what                  the role matrix, seat by seat
--  §11  WhatsApp consent + log          what was sent, to whom, and when
--  §12  sessions, days off, slots        3–45 minute visits, clinic hours
--  §13  a profile row per account       names that survive a re-login
--  §14  drug directory                  brand → salt, dose and class
--  §15  drug search at 240k rows        ranking by edit distance
--  §16  investigations advised          its own list on the prescription
--  §17  the audit fixes                 booking, licence, counters, writes
--  §18  the licence authority           a signed verdict, recorded server-side
--  §19  what set-up collects             hours, GSTIN, follow-up window
--  §20  branches + assignments           child branches, branch-tagged rows
--  §21  branch views + invitations       switcher state, scoped day close, branch invites
--  §22  reminder role privacy            financial reminders owner/front desk only
--  §23  the booking reference            global, prefixed, crypto, phone-verified
--  §24  the anon surface has a limit     attempt counters inside the booking RPCs
--  §25  archiving a patient             owner/doctor only, enforced by trigger
--  §26  who wrote this, who looked      attribution columns + append-only audit
--  §27  a confirmed email claims a seat  accept_invite() refuses an unverified address
--  §28  the schema version is not public  metadata off the wire; guardian consent
--  §48  the caller dimension is a hop  the edge's address, not the caller's claim
--  §49  the waiting room, for the patient   their token, the count, the next two
--  §50  the ping                             one call, one push, no scheduler
--  §51  the same rules, asked of a set       membership once per query, not per row
--
-- ── Versioning ───────────────────────────────────────────────────────────────
--   `public.app_schema_version()` reports this schema. The app compares it with
--   SCHEMA_VERSION in src/lib/version.js and warns when the database is behind.
--
--   The migration registry (`schema_migrations`, see §0) records every release
--   that touched the database. Each migration below is written to be skipped
--   when it has already been applied — so a half-upgraded database finishes the
--   upgrade on the next run instead of failing.
--
--   Released schema versions
--     1  core clinic management          v1.0.0
--     2  role matrix, offline sync       v1.2.0
--     3  subscriptions and licensing     v1.3.0
--     4  clinic branding (logos)         v1.5.0
--     5  UPI collection                  v1.7.0
--     6  prescription numbering          v1.8.0
--     7  day close + reminder log        v1.10.0
--     8  public booking                  v1.11.0
--     9  clinic slug                     v1.11.5
--    10  role split                      v1.11.6
--    11  WhatsApp consent + log          v1.12.0
--    12  two sessions, days off, 3–45 d  v1.13.0
--    13  a profile row per account     v1.13.1
--    14  drug directory (brand→salt)    v1.14.0
--    15  drug search at 240k rows       v1.14.1
--    16  investigations advised        v1.16.0
--    17  the audit fixes                v1.19.1
--    18  the licence authority          v1.20.0
--    19  what set-up collects             v1.34.0
--    20  branches + assignments           v1.41.0
--    21  branch views + invitations       v1.42.0
--    22  reminder role privacy            v1.44.1
--    23  the booking reference            v1.46.0
--    24  the anon surface has a limit     v1.46.0
--    25  archiving a patient             v1.46.0
--    26  who wrote this, who looked      v1.46.0
--    27  a confirmed email claims a seat  v1.46.0
--    28  the schema version is not public v1.46.0
--    29  server-confirmed patients      v1.47.0
--    30  server-confirmed tokens        v1.48.0
--    31  server-confirmed bookings      v1.49.0
--    32  server-confirmed visits        v1.50.0
--    33  server-confirmed payments      v1.51.0
--    34  server-confirmed day close     v1.52.0
--    35  server-confirmed void          v1.53.0
--    36  server-confirmed bills         v1.54.0
--    37  server-confirmed bill edit     v1.55.0
--    38  server-confirmed settings     v1.56.0
--    39  server-confirmed roster      v1.57.0
--    40  server-confirmed invitations v1.58.0
--    41  one licence authority, not the browser v1.59.0
--    42  the queue is server-confirmed        v1.61.0
--    43  an invitation that arrives           v1.62.0
--    44  an attempt is not a send            v1.64.0
--    45  a token the patient can ask for      v1.65.0
--    46  the waiting room, without the names  v1.67.0
--    47  the boundary asks for the factor      v1.80.0
--    48  the caller dimension is a hop        v1.83.0
--    49  the waiting room, for the patient   v1.85.0
--    50  the ping                            v1.86.0
--    51  the same rules, asked of a set       v1.92.0
--
-- To add a migration: append a numbered block at the end of the file, inside its
-- own `do $migration$ … $migration$` guard (it returns early when
-- `app_schema_version()` is already at that number), insert its row and bump
-- `app_meta.schema_version` inside that same block, add it to this list, and bump
-- SCHEMA_VERSION in src/lib/version.js. `npm run check:contributing` fails if this
-- list and SCHEMA_VERSION disagree, because they have disagreed before.
-- =============================================================================
begin;

create extension if not exists "pgcrypto";

-- =============================================================================
-- §0 · VERSION + MIGRATION REGISTRY
-- =============================================================================
-- A single row table: `schema_version` is the number the app reads, and
-- `schema_migrations` is the audit trail of what produced it.
create table if not exists public.app_meta (
  id boolean primary key default true check (id),
  schema_version integer not null,
  applied_at timestamptz not null default now(),
  notes text not null default ''
);

create table if not exists public.schema_migrations (
  version integer primary key,
  name text not null,
  applied_at timestamptz not null default now(),
  app_version text not null default '',
  summary text not null default ''
);

-- A blank project starts at version 1; an existing project keeps whatever
-- version it has already reached.
insert into public.app_meta (schema_version, notes)
select 1, 'initial schema'
where not exists (select 1 from public.app_meta);

-- The registry is the source of truth for "which releases has this database
-- seen". `on conflict do nothing` means re-running never rewrites history.
insert into public.schema_migrations (version, name, app_version, summary) values
  (1, 'core',           '1.0.0', 'clinics, staff, profiles, patients, appointments, consultations, invoices'),
  (2, 'roles-offline',  '1.2.0', 'row-level security role matrix, offline sync, token queue'),
  (3, 'licensing',      '1.3.0', 'subscriptions, seats, grace period, read-only write gate'),
  (4, 'branding',       '1.5.0', 'square and wide clinic logos, print toggle'),
  (5, 'upi-collection', '1.7.0', 'clinic UPI VPA, payment reference and paid-on date')
on conflict (version) do nothing;

-- Report where the database is. Called by the app on boot; also handy by hand.
--
-- `security definer` from the first line, not from §28: §28 takes the select grant off
-- these two tables and leaves the functions as the only way in, and this file re-runs
-- `create or replace` on every pass — an invoker-rights version here would silently undo
-- the whole of §28 on the second run. The attribute belongs to the definition, not to the
-- migration that needed it.
create or replace function public.app_schema_version()
returns integer language sql stable security definer set search_path = public as $$
  select schema_version from public.app_meta limit 1;
$$;

-- Newest migration first, for the Settings → About screen and support calls.
create or replace function public.app_migrations()
returns table (version integer, name text, app_version text, applied_at timestamptz, summary text)
language sql stable security definer set search_path = public as $$
  select version, name, app_version, applied_at, summary
  from public.schema_migrations order by version desc;
$$;

-- The version is what a client may know before it has an identity (§28 keeps it that way).
grant execute on function public.app_schema_version() to authenticated, anon;

-- =============================================================================
-- §1 · CORE TABLES
-- =============================================================================

-- ---------------------------------------------------------------- helpers
create or replace function public.touch_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;

-- One clinic name → one URL segment: lower-case ASCII, hyphenated, with the
-- hyphens the regexp leaves at either end trimmed off, and 'clinic' when nothing
-- survives (a name written entirely in a script with no ASCII letters).
--
-- Two forms to avoid here, both of which look right and are not:
--   btrim(x both '-' from y)  — `btrim` has no BOTH/FROM form, that is `trim`
--   leaving end hyphens        — '--clinic--' reads as a broken link in an email
--
-- Kept out of the migration that first needed it so a clinic created or renamed
-- later gets the same rule, and so the test suite can call it directly.
create or replace function public.clinic_slug(p_name text)
returns text language sql immutable set search_path = public as $$
  select coalesce(
    nullif(btrim(regexp_replace(lower(coalesce(p_name, '')), '[^a-z0-9]+', '-', 'g'), '-'), ''),
    'clinic');
$$;

-- ---------------------------------------------------------------- clinics
create table if not exists public.clinics (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(trim(name)) between 1 and 120),
  slug text unique,
  clinic_type text not null default 'General Practice',
  phone text not null default '' check (char_length(phone) <= 24),
  email text not null default '' check (char_length(email) <= 120),
  address text not null default '' check (char_length(address) <= 400),
  gstin text not null default '' check (char_length(gstin) <= 20),
  consultation_fee_paise bigint not null default 50000 check (consultation_fee_paise between 0 and 99999999),
  follow_up_fee_paise bigint not null default 25000 check (follow_up_fee_paise between 0 and 99999999),
  follow_up_days integer not null default 15 check (follow_up_days between 0 and 180),
  slot_minutes integer not null default 15 check (slot_minutes in (5,10,15,20,30,45,60)),
  open_time time not null default '09:00',
  close_time time not null default '20:00',
  gst_enabled boolean not null default true,
  gst_rate numeric(5,2) not null default 0 check (gst_rate between 0 and 28),
  invoice_prefix text not null default 'INV' check (char_length(invoice_prefix) between 1 and 8),
  brand_color text not null default '#0f766e' check (brand_color ~ '^#[0-9a-fA-F]{6}$'),
  -- Branding. Data URLs, so a logo needs no storage bucket, no CORS and no
  -- second fetch on clinic wifi. The size guard keeps a clinic row small enough
  -- for the offline snapshot (a 512px PNG lands around 40-60 KB).
  logo_square_url text check (logo_square_url is null or (logo_square_url like 'data:image/%' and char_length(logo_square_url) <= 700000)),
  logo_wide_url   text check (logo_wide_url   is null or (logo_wide_url   like 'data:image/%' and char_length(logo_wide_url)   <= 900000)),
  logo_on_documents boolean not null default true,
  -- UPI collection. The VPA is what an unpaid invoice's QR code points at, so the
  -- patient pays the clinic directly and the money never passes through the app.
  upi_id text not null default '' check (char_length(upi_id) <= 64),
  upi_payee_name text not null default '' check (char_length(upi_payee_name) <= 60),
  upi_qr_on_invoices boolean not null default true,
  plan text not null default 'growth' check (plan in ('solo','growth','chain')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
drop trigger if exists clinics_touch on public.clinics;
create trigger clinics_touch before update on public.clinics for each row execute function public.touch_updated_at();

-- ---------------------------------------------------------------- staff
create table if not exists public.staff (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references public.clinics(id) on delete cascade,
  user_id uuid references auth.users(id) on delete set null,
  full_name text not null check (char_length(trim(full_name)) between 1 and 80),
  role text not null default 'doctor' check (role in ('owner','doctor','frontdesk')),
  specialty text not null default '' check (char_length(specialty) <= 80),
  qualification text not null default '' check (char_length(qualification) <= 120),
  registration_no text not null default '' check (char_length(registration_no) <= 40),
  phone text not null default '' check (char_length(phone) <= 24),
  email text not null default '' check (char_length(email) <= 120),
  color text not null default '#0f766e' check (color ~ '^#[0-9a-fA-F]{6}$'),
  day_start time not null default '09:00',
  day_end time not null default '13:00',
  slot_minutes integer not null default 15 check (slot_minutes in (5,10,15,20,30,45,60)),
  fee_paise bigint not null default 50000 check (fee_paise between 0 and 99999999),
  follow_up_fee_paise bigint not null default 25000 check (follow_up_fee_paise between 0 and 99999999),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists staff_one_owner_per_clinic on public.staff(clinic_id) where role = 'owner';
create index if not exists staff_clinic_idx on public.staff(clinic_id);
create index if not exists staff_user_idx on public.staff(user_id);
drop trigger if exists staff_touch on public.staff;
create trigger staff_touch before update on public.staff for each row execute function public.touch_updated_at();

-- ---------------------------------------------------------------- role helpers
-- Defined before every table and policy that uses them: a policy may only call a
-- function that already exists. (Earlier revisions defined these 250 lines below
-- the `invites` policies that call them, which made a *fresh* install fail part
-- way through — the upgrade path worked only because the functions were present
-- from a previous run.)
create or replace function public.has_role(target uuid, roles text[])
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.staff s
    where s.clinic_id = target and s.user_id = auth.uid() and s.active and s.role = any (roles)
  );
$$;

create or replace function public.is_clinic_staff(target uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.staff s
    where s.clinic_id = target and s.user_id = auth.uid() and s.active
  );
$$;

create or replace function public.clinic_role(target uuid)
returns text language sql stable security definer set search_path = public as $$
  select s.role from public.staff s
  where s.clinic_id = target and s.user_id = auth.uid() and s.active
  limit 1;
$$;

create or replace function public.is_clinic_owner(target uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select public.has_role(target, array['owner']);
$$;

-- ---------------------------------------------------------------- invitations
-- Membership is granted, never self-asserted (see security audit run 1):
-- an owner creates an invite for an email; the invited user claims it by
-- signing up/signing in with that email. No staff row is written by the client.
create table if not exists public.invites (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references public.clinics(id) on delete cascade,
  email text not null check (char_length(email) between 3 and 120),
  role text not null default 'frontdesk' check (role in ('doctor','frontdesk')),
  full_name text not null default '' check (char_length(full_name) <= 80),
  specialty text not null default '',
  qualification text not null default '',
  phone text not null default '',
  invited_by uuid references auth.users(id) on delete set null,
  token uuid not null default gen_random_uuid(),
  accepted_at timestamptz,
  expires_at timestamptz not null default now() + interval '14 days',
  created_at timestamptz not null default now()
);
create index if not exists invites_clinic_idx on public.invites(clinic_id);
create unique index if not exists invites_one_pending_per_email
  on public.invites(clinic_id, lower(email)) where accepted_at is null;

alter table public.invites enable row level security;

drop policy if exists invites_owner_read on public.invites;
create policy invites_owner_read on public.invites for select to authenticated
  using (public.is_clinic_owner(clinic_id));

-- The invitee may see their own pending invite (matched on the verified email).
drop policy if exists invites_invitee_read on public.invites;
create policy invites_invitee_read on public.invites for select to authenticated
  using (lower(email) = lower(coalesce(auth.jwt() ->> 'email', '')));

drop policy if exists invites_owner_write on public.invites;
create policy invites_owner_write on public.invites for insert to authenticated
  with check (public.is_clinic_owner(clinic_id) and invited_by = auth.uid());

drop policy if exists invites_owner_delete on public.invites;
create policy invites_owner_delete on public.invites for delete to authenticated
  using (public.is_clinic_owner(clinic_id));

create or replace function public.invite_staff(
  p_clinic uuid, p_email text, p_role text default 'frontdesk', p_name text default ''
) returns public.invites
language plpgsql security definer set search_path = public as $$
declare row_out public.invites;
begin
  if not public.is_clinic_owner(p_clinic) then
    raise exception 'only a clinic owner can invite staff' using errcode = '42501';
  end if;
  if p_role not in ('doctor','frontdesk') then
    raise exception 'invalid role' using errcode = '22023';
  end if;
  insert into public.invites (clinic_id, email, role, full_name, invited_by)
  values (p_clinic, lower(trim(p_email)), p_role, coalesce(p_name, ''), auth.uid())
  on conflict do nothing
  returning * into row_out;

  if row_out.id is null then
    select * into row_out from public.invites
      where clinic_id = p_clinic and lower(email) = lower(trim(p_email)) and accepted_at is null;
  end if;
  return row_out;
end $$;

-- The signed-in user claims any pending invite addressed to their verified email.
-- Schema 21 replaces this function with a branch-aware version. Because this
-- definition sits at the top level, a second paste of schema.sql must not put
-- the old body back after the migration has run.
do $keep_accept_invite$
begin
  if public.app_schema_version() >= 21 then
    return;
  end if;
  execute $legacy_accept$
create or replace function public.accept_invite(p_token uuid default null)
returns uuid language plpgsql security definer set search_path = public as $fn$
declare inv public.invites; email_now text;
begin
  email_now := lower(coalesce(auth.jwt() ->> 'email', ''));
  if email_now = '' then raise exception 'not authenticated' using errcode = '42501'; end if;

  select * into inv from public.invites
    where lower(email) = email_now
      and accepted_at is null
      and expires_at > now()
      and (p_token is null or token = p_token)
    order by created_at desc
    limit 1;

  if inv.id is null then raise exception 'no pending invitation for this email' using errcode = '42501'; end if;

  insert into public.staff (clinic_id, user_id, full_name, role, specialty, qualification, phone, email)
  values (inv.clinic_id, auth.uid(),
          coalesce(nullif(inv.full_name, ''), split_part(email_now, '@', 1)),
          inv.role, inv.specialty, inv.qualification, inv.phone, email_now)
  on conflict do nothing;

  update public.invites set accepted_at = now() where id = inv.id;
  update public.profiles set default_clinic_id = inv.clinic_id where id = auth.uid() and default_clinic_id is null;
  return inv.clinic_id;
end $fn$;
$legacy_accept$;
end $keep_accept_invite$;

grant execute on function public.invite_staff(uuid, text, text, text) to authenticated;
grant execute on function public.accept_invite(uuid) to authenticated;

-- ---------------------------------------------------------------- profiles
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text not null default '' check (char_length(full_name) <= 80),
  phone text not null default '' check (char_length(phone) <= 24),
  designation text not null default '' check (char_length(designation) <= 80),
  theme text not null default 'system' check (theme in ('light','dark','system')),
  density text not null default 'comfortable' check (density in ('comfortable','compact')),
  reminders_enabled boolean not null default true,
  reminder_lead_hours integer not null default 24 check (reminder_lead_hours in (1,2,4,12,24,48)),
  quiet_hours text not null default '21:00-08:00' check (char_length(quiet_hours) <= 20),
  default_clinic_id uuid references public.clinics(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
drop trigger if exists profiles_touch on public.profiles;
create trigger profiles_touch before update on public.profiles for each row execute function public.touch_updated_at();

-- ---------------------------------------------------------------- patients
create table if not exists public.patients (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references public.clinics(id) on delete cascade,
  code text not null check (char_length(code) between 2 and 24),
  full_name text not null check (char_length(trim(full_name)) between 1 and 120),
  phone text not null default '' check (char_length(phone) <= 24),
  email text not null default '' check (char_length(email) <= 120),
  gender text not null default 'Other' check (gender in ('Female','Male','Other')),
  dob date,
  age_years integer check (age_years between 0 and 130),
  blood_group text not null default '' check (blood_group in ('','A+','A-','B+','B-','AB+','AB-','O+','O-')),
  address text not null default '' check (char_length(address) <= 300),
  city text not null default '' check (char_length(city) <= 80),
  emergency_contact text not null default '' check (char_length(emergency_contact) <= 120),
  tags text[] not null default '{}',
  allergies text not null default '' check (char_length(allergies) <= 500),
  notes text not null default '' check (char_length(notes) <= 2000),
  archived boolean not null default false,
  client_id uuid,
  client_updated_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (clinic_id, code)
);
create index if not exists patients_clinic_idx on public.patients(clinic_id);
create index if not exists patients_clinic_name_idx on public.patients(clinic_id, lower(full_name));
create index if not exists patients_phone_idx on public.patients(clinic_id, phone);
drop trigger if exists patients_touch on public.patients;
create trigger patients_touch before update on public.patients for each row execute function public.touch_updated_at();

-- ---------------------------------------------------------------- appointments
create table if not exists public.appointments (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references public.clinics(id) on delete cascade,
  patient_id uuid not null references public.patients(id) on delete cascade,
  doctor_id uuid not null references public.staff(id) on delete restrict,
  scheduled_on date not null default current_date,
  scheduled_at time not null,
  duration_minutes integer not null default 15 check (duration_minutes between 5 and 240),
  kind text not null default 'New consultation',
  status text not null default 'booked' check (status in ('booked','checked-in','in-consult','completed','cancelled','no-show')),
  reason text not null default '' check (char_length(reason) <= 300),
  notes text not null default '' check (char_length(notes) <= 1000),
  source text not null default 'walk-in' check (source in ('walk-in','phone','online','referral')),
  token_no integer check (token_no is null or token_no between 1 and 999),
  client_id uuid,               -- offline-generated id, used for idempotent replay
  client_updated_at timestamptz, -- last local edit; powers opt-in conflict detection
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (doctor_id, scheduled_on, scheduled_at)
);
-- Token queue: one live token per doctor per day. Tokens restart every morning.
create unique index if not exists appointments_token_per_doctor_day
  on public.appointments(doctor_id, scheduled_on, token_no) where token_no is not null;
create index if not exists appointments_token_queue_idx
  on public.appointments(clinic_id, scheduled_on, status) where token_no is not null;
create index if not exists appointments_clinic_day_idx on public.appointments(clinic_id, scheduled_on);
create index if not exists appointments_patient_idx on public.appointments(patient_id);
create index if not exists appointments_doctor_idx on public.appointments(doctor_id);
drop trigger if exists appointments_touch on public.appointments;
create trigger appointments_touch before update on public.appointments for each row execute function public.touch_updated_at();

-- ---------------------------------------------------------------- consultations
create table if not exists public.consultations (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references public.clinics(id) on delete cascade,
  patient_id uuid not null references public.patients(id) on delete cascade,
  doctor_id uuid not null references public.staff(id) on delete restrict,
  appointment_id uuid references public.appointments(id) on delete set null,
  visited_on date not null default current_date,
  vitals jsonb not null default '{}'::jsonb,
  complaint text not null default '' check (char_length(complaint) <= 2000),
  examination text not null default '' check (char_length(examination) <= 2000),
  diagnoses text[] not null default '{}',
  advice text not null default '' check (char_length(advice) <= 4000),
  prescription jsonb not null default '[]'::jsonb,
  follow_up_on date,
  follow_up_done boolean not null default false,
  rx_language text not null default 'en' check (rx_language in ('en','hi','mr','ta','te','bn','gu','kn','ml','pa')),
  client_id uuid,
  client_updated_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists consultations_clinic_day_idx on public.consultations(clinic_id, visited_on);
create index if not exists consultations_patient_idx on public.consultations(patient_id);
create index if not exists consultations_followup_idx on public.consultations(clinic_id, follow_up_on) where follow_up_done = false;
drop trigger if exists consultations_touch on public.consultations;
create trigger consultations_touch before update on public.consultations for each row execute function public.touch_updated_at();

-- ---------------------------------------------------------------- invoices
create table if not exists public.invoices (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references public.clinics(id) on delete cascade,
  number text not null check (char_length(number) between 3 and 32),
  patient_id uuid not null references public.patients(id) on delete restrict,
  doctor_id uuid references public.staff(id) on delete set null,
  appointment_id uuid references public.appointments(id) on delete set null,
  issued_on date not null default current_date,
  lines jsonb not null default '[]'::jsonb,
  subtotal_paise bigint not null default 0 check (subtotal_paise >= 0),
  discount_paise bigint not null default 0 check (discount_paise >= 0),
  tax_paise bigint not null default 0 check (tax_paise >= 0),
  total_paise bigint not null default 0 check (total_paise >= 0),
  paid_paise bigint not null default 0 check (paid_paise >= 0),
  method text not null default 'cash' check (method in ('cash','upi','card','insurance','credit')),
  -- Collection trail on the invoice itself: when the last payment landed and the
  -- reference the front desk was given (UPI UTR, card last-4, receipt number).
  paid_on date,
  payment_ref text not null default '' check (char_length(payment_ref) <= 60),
  status text not null default 'unpaid' check (status in ('draft','unpaid','partial','paid','void')),
  notes text not null default '' check (char_length(notes) <= 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (clinic_id, number),
  check (paid_paise <= total_paise)
);
create index if not exists invoices_clinic_day_idx on public.invoices(clinic_id, issued_on);
create index if not exists invoices_patient_idx on public.invoices(patient_id);
create index if not exists invoices_status_idx on public.invoices(clinic_id, status);
drop trigger if exists invoices_touch on public.invoices;
create trigger invoices_touch before update on public.invoices for each row execute function public.touch_updated_at();

-- =============================================================================
-- RLS — v2 role matrix
-- Principle: membership is granted, never self-asserted; role is server-owned;
-- every policy names the roles it exists for.
--   owner    : everything, including team, settings, voids and destructive deletes
--   doctor   : clinical records, prescriptions, follow-ups; reads billing
--   frontdesk: patients, appointments, tokens, invoices and payment collection
-- =============================================================================
alter table public.clinics enable row level security;
alter table public.staff enable row level security;
alter table public.profiles enable row level security;
alter table public.patients enable row level security;
alter table public.appointments enable row level security;
alter table public.consultations enable row level security;
alter table public.invoices enable row level security;

-- ---------------------------------------------------------------- clinics
drop policy if exists clinics_read on public.clinics;
create policy clinics_read on public.clinics for select to authenticated
  using (public.is_clinic_staff(id));

-- Creation happens only through create_clinic() (security definer, atomic).
drop policy if exists clinics_insert on public.clinics;

drop policy if exists clinics_owner_write on public.clinics;
create policy clinics_owner_write on public.clinics for update to authenticated
  using (public.is_clinic_owner(id)) with check (public.is_clinic_owner(id));

-- ---------------------------------------------------------------- staff
-- Members can read the roster of their clinic (and their own row everywhere).
drop policy if exists staff_read on public.staff;
create policy staff_read on public.staff for select to authenticated
  using (public.is_clinic_staff(clinic_id) or user_id = auth.uid());

-- Only an owner may add staff. The owner row itself is created by create_clinic().
-- A user may still claim an invite that was addressed to their email (see accept_invite()).
drop policy if exists staff_insert on public.staff;
create policy staff_insert on public.staff for insert to authenticated
  with check (
    public.is_clinic_owner(clinic_id)
    and role <> 'owner'                       -- owner transfer has its own function
    and user_id is distinct from auth.uid()   -- no self-enrolment
  );

-- Only an owner may change someone else; nobody may change their own role or clinic.
drop policy if exists staff_update on public.staff;
create policy staff_update on public.staff for update to authenticated
  using (public.is_clinic_owner(clinic_id))
  with check (
    public.is_clinic_owner(clinic_id)
    and role <> 'owner'
  );

-- A member may edit only their own non-security profile columns (name, phone, colour...).
-- Enforced by the trigger below so the policy can stay simple.
drop policy if exists staff_self_update on public.staff;
create policy staff_self_update on public.staff for update to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

drop policy if exists staff_delete on public.staff;
create policy staff_delete on public.staff for delete to authenticated
  using (public.is_clinic_owner(clinic_id) and role <> 'owner');

-- Column-level guard: even with a permissive policy, a member cannot promote
-- themselves, move clinics, or unlink someone else's account.
create or replace function public.staff_guard()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then return new; end if;                -- service_role / migrations
  if public.is_clinic_owner(old.clinic_id) then return new; end if;  -- owners keep full control

  if new.role is distinct from old.role then
    raise exception 'only a clinic owner can change a role' using errcode = '42501';
  end if;
  if new.clinic_id is distinct from old.clinic_id then
    raise exception 'a staff row cannot be moved between clinics' using errcode = '42501';
  end if;
  if new.user_id is distinct from old.user_id then
    raise exception 'only a clinic owner can relink an account' using errcode = '42501';
  end if;
  if new.active is distinct from old.active then
    raise exception 'only a clinic owner can (de)activate staff' using errcode = '42501';
  end if;
  return new;
end $$;
drop trigger if exists staff_guard_trg on public.staff;
create trigger staff_guard_trg before update on public.staff
  for each row execute function public.staff_guard();

-- ---------------------------------------------------------------- profiles
drop policy if exists profiles_self on public.profiles;
create policy profiles_self on public.profiles for all to authenticated
  using (id = auth.uid()) with check (id = auth.uid());

-- ---------------------------------------------------------------- patients
-- Front desk and above run the register; doctors and owners read it.
drop policy if exists patients_read on public.patients;
create policy patients_read on public.patients for select to authenticated
  using (public.has_role(clinic_id, array['owner','doctor','frontdesk']));

drop policy if exists patients_write on public.patients;
create policy patients_write on public.patients for insert to authenticated
  with check (public.has_role(clinic_id, array['owner','doctor','frontdesk']));

drop policy if exists patients_update on public.patients;
create policy patients_update on public.patients for update to authenticated
  using (public.has_role(clinic_id, array['owner','doctor','frontdesk']))
  with check (public.has_role(clinic_id, array['owner','doctor','frontdesk']));

drop policy if exists patients_delete on public.patients;
create policy patients_delete on public.patients for delete to authenticated
  using (public.is_clinic_owner(clinic_id));

-- These are the schema-2 starting policies. Later migrations (10, 17 and 20)
-- replace them with narrower role and branch rules; on a re-run of schema.sql
-- those migrations skip, so this block must not put the old rules back.
do $keep_policies$
begin
  if public.app_schema_version() < 20 then
    execute $legacy$
-- ---------------------------------------------------------------- appointments
drop policy if exists appointments_read on public.appointments;
create policy appointments_read on public.appointments for select to authenticated
  using (public.has_role(clinic_id, array['owner','doctor','frontdesk']));

drop policy if exists appointments_write on public.appointments;
create policy appointments_write on public.appointments for insert to authenticated
  with check (public.has_role(clinic_id, array['owner','doctor','frontdesk']));

drop policy if exists appointments_update on public.appointments;
create policy appointments_update on public.appointments for update to authenticated
  using (public.has_role(clinic_id, array['owner','doctor','frontdesk']))
  with check (public.has_role(clinic_id, array['owner','doctor','frontdesk']));

drop policy if exists appointments_delete on public.appointments;
create policy appointments_delete on public.appointments for delete to authenticated
  using (public.has_role(clinic_id, array['owner','frontdesk']));

-- ---------------------------------------------------------------- consultations
-- Clinical content is the consulting room: owner and doctor read and write it.
-- The front desk books, registers and bills, and reads no note at all (schema 10
-- narrowed this — it used to include 'frontdesk', and the Team page said it did
-- not, so the table and the policy disagreed).
drop policy if exists consultations_read on public.consultations;
create policy consultations_read on public.consultations for select to authenticated
  using (public.has_role(clinic_id, array['owner','doctor']));

drop policy if exists consultations_write on public.consultations;
create policy consultations_write on public.consultations for insert to authenticated
  with check (public.has_role(clinic_id, array['owner','doctor']));

drop policy if exists consultations_update on public.consultations;
create policy consultations_update on public.consultations for update to authenticated
  using (public.has_role(clinic_id, array['owner','doctor']))
  with check (public.has_role(clinic_id, array['owner','doctor']));

drop policy if exists consultations_delete on public.consultations;
create policy consultations_delete on public.consultations for delete to authenticated
  using (public.is_clinic_owner(clinic_id));

-- ---------------------------------------------------------------- invoices
-- Money is the counter's: owner and front desk raise, read and settle bills; a
-- doctor reads and writes only the chart (schema 10). Changing an amount after it
-- is paid, or voiding, is still an owner operation (see invoice_guard()).
drop policy if exists invoices_read on public.invoices;
create policy invoices_read on public.invoices for select to authenticated
  using (public.has_role(clinic_id, array['owner','frontdesk']));

drop policy if exists invoices_write on public.invoices;
create policy invoices_write on public.invoices for insert to authenticated
  with check (public.has_role(clinic_id, array['owner','frontdesk']));

drop policy if exists invoices_update on public.invoices;
create policy invoices_update on public.invoices for update to authenticated
  using (public.has_role(clinic_id, array['owner','frontdesk']))
  with check (public.has_role(clinic_id, array['owner','frontdesk']));

drop policy if exists invoices_delete on public.invoices;
create policy invoices_delete on public.invoices for delete to authenticated
  using (public.is_clinic_owner(clinic_id));

    $legacy$;
  end if;
end $keep_policies$;

-- Financial guard: a paid invoice may only be amended by an owner, and only the
-- owner may void one. Money fields must stay internally consistent.
create or replace function public.invoice_guard()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then return new; end if;
  if public.is_clinic_owner(new.clinic_id) then return new; end if;

  -- Void is terminal: an offline edit must never resurrect a cancelled bill.
  if old.status = 'void' then
    raise exception 'this invoice is void; only an owner can change it' using errcode = '42501';
  end if;
  if old.status = 'paid' and new.status = 'void' then
    raise exception 'only a clinic owner can void a paid invoice' using errcode = '42501';
  end if;
  if old.status = 'paid' and (new.total_paise is distinct from old.total_paise
      or new.paid_paise is distinct from old.paid_paise
      or new.lines is distinct from old.lines) then
    raise exception 'only a clinic owner can change a paid invoice' using errcode = '42501';
  end if;
  if new.paid_paise > new.total_paise then
    raise exception 'paid amount cannot exceed the total' using errcode = '23514';
  end if;
  if new.patient_id is distinct from old.patient_id or new.clinic_id is distinct from old.clinic_id then
    raise exception 'an invoice cannot be re-pointed' using errcode = '42501';
  end if;
  return new;
end $$;
drop trigger if exists invoice_guard_trg on public.invoices;
create trigger invoice_guard_trg before update on public.invoices
  for each row execute function public.invoice_guard();

-- ---------------------------------------------------------------- versioning
-- The app_meta table, the migration registry and app_schema_version() live in
-- §0 at the top of this file, so the version is readable before anything else
-- runs. Only the RLS policy belongs here, next to the other policies.
-- No read policy on either table, and none is coming back: the version is read through
-- `app_schema_version()` and everything else about the platform's own history is support's
-- business, not a seat's (SEC-13, §28). RLS stays on, so the default is denial.
alter table public.app_meta enable row level security;
alter table public.schema_migrations enable row level security;

-- =============================================================================
-- §3 · SUBSCRIPTIONS AND LICENSING                   migration 3 · app v1.3.0
-- =============================================================================
-- Model
--   clinic_subscriptions  one row per clinic: plan, status, trial and period end
--                         dates, interval, and who pays
--   license_state()       the view the app renders (status, days_left, can_write)
--
-- Nothing here trusts the client. A clinic cannot write unless its subscription
-- is trial / active / grace, and seat limits are enforced by a trigger on staff
-- — so an offline client that skipped the banner still gets rejected here.
--
-- Guarded: once the database has reached version 3 this whole block is skipped,
-- which is what makes this file safe to re-run on a live database. Everything
-- inside the guard is itself `if not exists` / `create or replace`, so a
-- half-applied migration finishes on the next run.
-- =============================================================================
do $migration$
begin
  if public.app_schema_version() >= 3 then
    raise notice 'schema 3 (licensing) already applied - skipping';
    return;
  end if;
  raise notice 'applying schema 3 (licensing)';

  execute $sql$
  -- ---------------------------------------------------------------- plan limits
  -- One place to change a limit. The client mirrors this in src/lib/license.mjs.
  create or replace function public.plan_seat_limit(p_plan text, p_kind text)
  returns integer language sql immutable as $$
    select case p_plan
      when 'solo'   then case p_kind when 'doctors' then 1   when 'frontdesk' then 1  when 'branches' then 1 end
      when 'growth' then case p_kind when 'doctors' then 5   when 'frontdesk' then 3  when 'branches' then 1 end
      when 'chain'  then null            -- unlimited
    end;
  $$;

  create or replace function public.plan_price_paise(p_plan text, p_interval text default 'monthly')
  returns bigint language sql immutable as $$
    select case
      -- 12 months less 20%. These three constants were a factor of ten too large
      -- until tests/schema-parity.test.mjs compared them with planPrice() in
      -- src/lib/plans.mjs: the mirror said ₹9,590.40 and the authority said
      -- ₹95,904. Nothing called this function, so no invoice was ever wrong — but
      -- the numbers a future caller would have trusted were wrong.
      when p_plan = 'solo'   then case when p_interval = 'yearly' then 959040   else 99900 end
      when p_plan = 'growth' then case when p_interval = 'yearly' then 2399040  else 249900 end
      when p_plan = 'chain'  then case when p_interval = 'yearly' then 5759040  else 599900 end
    end;
  $$;

  -- ---------------------------------------------------------------- the table
  create table if not exists public.clinic_subscriptions (
    clinic_id uuid primary key references public.clinics(id) on delete cascade,
    plan text not null default 'growth' check (plan in ('solo','growth','chain')),
    status text not null default 'trial' check (status in ('trial','active','grace','read_only','expired')),
    interval text not null default 'monthly' check (interval in ('monthly','yearly')),
    trial_started_at timestamptz not null default now(),
    trial_ends_at timestamptz not null default (now() + interval '14 days'),
    current_period_start timestamptz,
    current_period_end timestamptz,
    -- who sold/collects it; the app never stores card data
    billing_name text not null default '' check (char_length(billing_name) <= 120),
    billing_email text not null default '' check (char_length(billing_email) <= 160),
    billing_phone text not null default '' check (char_length(billing_phone) <= 24),
    billing_gstin text not null default '' check (char_length(billing_gstin) <= 20),
    collection_ref text not null default '' check (char_length(collection_ref) <= 120),
    notes text not null default '' check (char_length(notes) <= 400),
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
  );

  drop trigger if exists clinic_subscriptions_touch on public.clinic_subscriptions;
  create trigger clinic_subscriptions_touch before update on public.clinic_subscriptions
    for each row execute function public.touch_updated_at();

  alter table public.clinic_subscriptions enable row level security;

  -- Any staff member may read the licence (the UI needs to show the banner);
  -- only the owner may change it, and only through the RPCs below.
  drop policy if exists clinic_subscriptions_read on public.clinic_subscriptions;
  create policy clinic_subscriptions_read on public.clinic_subscriptions for select to authenticated
    using (public.is_clinic_staff(clinic_id));

  drop policy if exists clinic_subscriptions_owner_write on public.clinic_subscriptions;
  create policy clinic_subscriptions_owner_write on public.clinic_subscriptions for update to authenticated
    using (public.is_clinic_owner(clinic_id))
    with check (public.is_clinic_owner(clinic_id));

  -- ---------------------------------------------------------------- state
  -- Returns the licence view the client renders. Everything is derived from the
  -- row, so a client cannot claim a plan it does not pay for.
  -- volatile, not stable: this function may INSERT a default subscription for a
  -- clinic created before licensing existed. A `stable` function cannot write,
  -- and Postgres rejects the whole call the moment the INSERT is reached — which
  -- made the first read of state fail on a legacy clinic.
  create or replace function public.license_state(p_clinic uuid)
  returns jsonb language plpgsql volatile security definer set search_path = public as $$
  declare
    s public.clinic_subscriptions;
    v_status text;
    v_ends timestamptz;
    v_days integer;
    v_doctors integer;
    v_frontdesk integer;
  begin
    if not public.is_clinic_staff(p_clinic) then
      raise exception 'not a member of this clinic' using errcode = '42501';
    end if;

    select * into s from public.clinic_subscriptions where clinic_id = p_clinic;
    if not found then
      -- Legacy clinics created before v3: give them a fresh trial rather than
      -- locking them out of their own data.
      insert into public.clinic_subscriptions (clinic_id) values (p_clinic) returning * into s;
    end if;

    v_status := s.status;
    v_ends := case when s.status = 'trial' then s.trial_ends_at else s.current_period_end end;
    v_days := case when v_ends is null then null else ceil(extract(epoch from (v_ends - now())) / 86400)::int end;

    -- A stale 'active' row whose period has passed is downgraded on read.
    if v_status = 'active' and v_ends is not null and v_ends < now() then
      v_status := case when now() - v_ends <= interval '7 days' then 'grace' else 'read_only' end;
    elsif v_status = 'trial' and v_ends is not null and v_ends < now() then
      v_status := 'read_only';
    end if;

    select count(*) filter (where role in ('owner','doctor')),
           count(*) filter (where role = 'frontdesk')
      into v_doctors, v_frontdesk
      from public.staff where clinic_id = p_clinic and active;

    return jsonb_build_object(
      'clinic_id', p_clinic,
      'plan', s.plan,
      'status', v_status,
      'interval', s.interval,
      'days_left', v_days,
      'ends_at', v_ends,
      'trial_ends_at', s.trial_ends_at,
      'current_period_end', s.current_period_end,
      'billing_email', s.billing_email,
      'collection_ref', s.collection_ref,
      'limits', jsonb_build_object(
        'doctors', public.plan_seat_limit(s.plan, 'doctors'),
        'frontdesk', public.plan_seat_limit(s.plan, 'frontdesk'),
        'branches', public.plan_seat_limit(s.plan, 'branches')
      ),
      'usage', jsonb_build_object(
        'doctors', coalesce(v_doctors, 0),
        'frontdesk', coalesce(v_frontdesk, 0),
        'branches', 1
      ),
      'can_write', v_status in ('trial','active','grace')
    );
  end $$;

  grant execute on function public.license_state(uuid) to authenticated;

  -- Cheap boolean for RLS policies and triggers.
  create or replace function public.clinic_can_write(p_clinic uuid)
  returns boolean language sql stable security definer set search_path = public as $$
    select coalesce((
      select case
        when s.status = 'trial'   then s.trial_ends_at > now()
        when s.status = 'active'  then coalesce(s.current_period_end, now()) + interval '7 days' > now()
        when s.status = 'grace'   then coalesce(s.current_period_end, now()) + interval '7 days' > now()
        else false
      end
      from public.clinic_subscriptions s where s.clinic_id = p_clinic
    ), true);   -- no row yet = legacy clinic = allowed (license_state() creates one)
  $$;

  -- ---------------------------------------------------------------- seat limits
  create or replace function public.seat_guard()
  returns trigger language plpgsql security definer set search_path = public as $$
  declare
    v_kind text := case when new.role = 'frontdesk' then 'frontdesk' else 'doctors' end;
    v_limit integer;
    v_used integer;
    v_plan text;
  begin
    if coalesce(new.active, true) = false then return new; end if;

    select s.plan into v_plan from public.clinic_subscriptions s where s.clinic_id = new.clinic_id;
    v_plan := coalesce(v_plan, 'growth');
    v_limit := public.plan_seat_limit(v_plan, v_kind);
    if v_limit is null then return new; end if;               -- unlimited plan

    select count(*) into v_used
      from public.staff
     where clinic_id = new.clinic_id
       and active
       and id is distinct from new.id
       and (case when v_kind = 'frontdesk' then role = 'frontdesk' else role in ('owner','doctor') end);

    if v_used + 1 > v_limit then
      raise exception 'the % plan includes % % seat(s) and they are all in use — upgrade the plan to add another',
        v_plan, v_limit, v_kind using errcode = '53400';
    end if;
    return new;
  end $$;

  drop trigger if exists staff_seat_guard on public.staff;
  create trigger staff_seat_guard before insert or update of role, active on public.staff
    for each row execute function public.seat_guard();

  -- ---------------------------------------------------------------- lifecycle RPCs
  -- Start (or restart) the free trial. Once per clinic, enforced server-side.
  create or replace function public.start_trial(p_clinic uuid)
  returns jsonb language plpgsql security definer set search_path = public as $$
  declare s public.clinic_subscriptions;
  begin
    if not public.is_clinic_owner(p_clinic) then
      raise exception 'only a clinic owner can change the subscription' using errcode = '42501';
    end if;

    select * into s from public.clinic_subscriptions where clinic_id = p_clinic;
    if found and (s.trial_started_at is not null and s.trial_ends_at > now() or s.status in ('active','grace')) then
      raise exception 'a trial has already been used for this clinic' using errcode = '53400';
    end if;

    insert into public.clinic_subscriptions (clinic_id, plan, status, trial_started_at, trial_ends_at)
    values (p_clinic, 'growth', 'trial', now(), now() + interval '14 days')
    on conflict (clinic_id) do update
      set plan = 'growth', status = 'trial',
          trial_started_at = now(), trial_ends_at = now() + interval '14 days';

    return public.license_state(p_clinic);
  end $$;

  grant execute on function public.start_trial(uuid) to authenticated;

  -- Owner changes plan / billing interval. Downgrades below current usage are
  -- refused so nobody strands their own staff.
  create or replace function public.change_plan(
    p_clinic uuid,
    p_plan text,
    p_interval text default 'monthly',
    p_billing jsonb default '{}'::jsonb
  ) returns jsonb language plpgsql security definer set search_path = public as $$
  declare
    v_doctors integer;
    v_frontdesk integer;
    v_limit integer;
  begin
    if not public.is_clinic_owner(p_clinic) then
      raise exception 'only a clinic owner can change the subscription' using errcode = '42501';
    end if;
    if p_plan not in ('solo','growth','chain') then
      raise exception 'unknown plan %', p_plan using errcode = '22023';
    end if;
    if p_interval not in ('monthly','yearly') then
      raise exception 'interval must be monthly or yearly' using errcode = '22023';
    end if;

    select count(*) filter (where role in ('owner','doctor')), count(*) filter (where role = 'frontdesk')
      into v_doctors, v_frontdesk from public.staff where clinic_id = p_clinic and active;

    v_limit := public.plan_seat_limit(p_plan, 'doctors');
    if v_limit is not null and v_doctors > v_limit then
      raise exception 'this clinic has % doctors; the % plan allows %', v_doctors, p_plan, v_limit
        using errcode = '53400';
    end if;
    v_limit := public.plan_seat_limit(p_plan, 'frontdesk');
    if v_limit is not null and v_frontdesk > v_limit then
      raise exception 'this clinic has % front-desk seats; the % plan allows %', v_frontdesk, p_plan, v_limit
        using errcode = '53400';
    end if;

    insert into public.clinic_subscriptions as s (
      clinic_id, plan, status, interval, current_period_start, current_period_end,
      billing_name, billing_email, billing_phone, billing_gstin
    ) values (
      p_clinic, p_plan, 'active', p_interval, now(),
      now() + case when p_interval = 'yearly' then interval '365 days' else interval '30 days' end,
      coalesce(p_billing->>'name',''), coalesce(p_billing->>'email',''),
      coalesce(p_billing->>'phone',''), coalesce(p_billing->>'gstin','')
    )
    on conflict (clinic_id) do update set
      plan = excluded.plan,
      status = 'active',
      interval = excluded.interval,
      current_period_start = now(),
      current_period_end = excluded.current_period_end,
      billing_name  = coalesce(nullif(excluded.billing_name,''),  s.billing_name),
      billing_email = coalesce(nullif(excluded.billing_email,''), s.billing_email),
      billing_phone = coalesce(nullif(excluded.billing_phone,''), s.billing_phone),
      billing_gstin = coalesce(nullif(excluded.billing_gstin,''), s.billing_gstin),
      collection_ref = coalesce(nullif(p_billing->>'collection_ref',''), s.collection_ref),
      notes = coalesce(nullif(p_billing->>'notes',''), s.notes);

    return public.license_state(p_clinic);
  end $$;

  grant execute on function public.change_plan(uuid, text, text, jsonb) to authenticated;

  -- Payment received: renew from today (or extend the current period if it is
  -- still running). This is what a UPI/bank-transfer collection calls.
  create or replace function public.renew_subscription(
    p_clinic uuid,
    p_reference text default '',
    p_months integer default null
  ) returns jsonb language plpgsql security definer set search_path = public as $$
  declare s public.clinic_subscriptions; v_from timestamptz; v_add interval;
  begin
    if not public.is_clinic_owner(p_clinic) then
      raise exception 'only a clinic owner can change the subscription' using errcode = '42501';
    end if;
    if p_months is not null and (p_months < 1 or p_months > 36) then
      raise exception 'months must be between 1 and 36' using errcode = '22023';
    end if;

    select * into s from public.clinic_subscriptions where clinic_id = p_clinic;
    if not found then raise exception 'no subscription for this clinic' using errcode = '02000'; end if;

    v_from := greatest(coalesce(s.current_period_end, now()), now());
    v_add := coalesce(make_interval(months => p_months),
                      case when s.interval = 'yearly' then interval '365 days' else interval '30 days' end);

    update public.clinic_subscriptions
       set status = 'active',
           current_period_start = coalesce(current_period_start, now()),
           current_period_end = v_from + v_add,
           collection_ref = coalesce(nullif(p_reference, ''), collection_ref)
     where clinic_id = p_clinic;

    return public.license_state(p_clinic);
  end $$;

  grant execute on function public.renew_subscription(uuid, text, integer) to authenticated;

  -- Operator/support switch (also used by the payment webhook later).
  create or replace function public.set_license_status(p_clinic uuid, p_status text)
  returns jsonb language plpgsql security definer set search_path = public as $$
  begin
    if not public.is_clinic_owner(p_clinic) then
      raise exception 'only a clinic owner can change the subscription' using errcode = '42501';
    end if;
    if p_status not in ('trial','active','grace','read_only','expired') then
      raise exception 'unknown status %', p_status using errcode = '22023';
    end if;
    update public.clinic_subscriptions set status = p_status where clinic_id = p_clinic;
    return public.license_state(p_clinic);
  end $$;

  grant execute on function public.set_license_status(uuid, text) to authenticated;

  -- ---------------------------------------------------------------- new clinics
  -- Every new clinic starts on the 14-day Growth trial. create_clinic() is
  -- redefined here (not in schema.sql) so the licensing file stays additive.
  create or replace function public.create_clinic(p_clinic jsonb, p_owner jsonb)
  returns uuid language plpgsql security definer set search_path = public as $$
  declare
    new_clinic uuid;
    owner_name text := coalesce(p_owner->>'full_name', 'Clinic owner');
  begin
    if auth.uid() is null then raise exception 'not authenticated'; end if;

    insert into public.clinics (name, clinic_type, phone, email, address, consultation_fee_paise, follow_up_fee_paise, slot_minutes)
    values (
      coalesce(p_clinic->>'name', 'My clinic'),
      coalesce(p_clinic->>'clinic_type', 'General Practice'),
      coalesce(p_clinic->>'phone', ''),
      coalesce(p_clinic->>'email', ''),
      coalesce(p_clinic->>'address', ''),
      coalesce((p_clinic->>'consultation_fee_paise')::bigint, 50000),
      coalesce((p_clinic->>'follow_up_fee_paise')::bigint, 25000),
      coalesce((p_clinic->>'slot_minutes')::int, 15)
    ) returning id into new_clinic;

    insert into public.clinic_subscriptions (clinic_id, plan, status, trial_started_at, trial_ends_at)
    values (new_clinic, coalesce(p_clinic->>'plan', 'growth'), 'trial', now(), now() + interval '14 days')
    on conflict (clinic_id) do nothing;

    insert into public.staff (clinic_id, user_id, full_name, role, specialty, qualification, phone, email)
    values (new_clinic, auth.uid(), owner_name, 'owner',
      coalesce(p_owner->>'specialty', 'General Physician'),
      coalesce(p_owner->>'qualification', 'MBBS'),
      coalesce(p_owner->>'phone', ''),
      coalesce(p_owner->>'email', ''));

    update public.profiles set default_clinic_id = new_clinic where id = auth.uid();
    return new_clinic;
  end $$;

  grant execute on function public.create_clinic(jsonb, jsonb) to authenticated;

  -- ---------------------------------------------------------------- write gate
  -- One trigger per clinical table: a read-only clinic can read and export, but
  -- cannot create or change records. Exception: the owner may still edit the
  -- clinic row itself (phone, address) so a lapsed clinic can fix its details.
  create or replace function public.subscription_write_guard()
  returns trigger language plpgsql security definer set search_path = public as $$
  declare v_clinic uuid;
  begin
    v_clinic := coalesce(
      case when tg_op = 'DELETE' then (to_jsonb(old)->>'clinic_id')::uuid else (to_jsonb(new)->>'clinic_id')::uuid end,
      null
    );
    if v_clinic is null then return coalesce(new, old); end if;
    if auth.uid() is null then return coalesce(new, old); end if;   -- migrations / service role
    if not public.clinic_can_write(v_clinic) then
      raise exception 'subscription is read-only: renew the plan to make changes (your data is still readable and exportable)'
        using errcode = '53401';
    end if;
    return coalesce(new, old);
  end $$;

  do $$
  declare t text;
  begin
    foreach t in array array['patients','appointments','consultations','invoices'] loop
      execute format('drop trigger if exists %I on public.%I', t || '_subscription_guard', t);
      execute format(
        'create trigger %I before insert or update or delete on public.%I for each row execute function public.subscription_write_guard()',
        t || '_subscription_guard', t
      );
    end loop;
  end $$;
  $sql$;

  insert into public.schema_migrations (version, name, app_version, summary)
  values (3, 'licensing', '1.3.0', 'subscriptions, seats, grace period, read-only write gate')
  on conflict (version) do nothing;

  update public.app_meta
     set schema_version = 3, applied_at = now(), notes = 'subscription licensing'
   where schema_version < 3;
end $migration$;

-- =============================================================================
-- §4 · CLINIC BRANDING                               migration 4 · app v1.5.0
-- =============================================================================
-- Logos are stored as data URLs on the clinic row: no storage bucket, no CORS,
-- and a logo prints on clinic wifi that is down. The caps keep the row - and so
-- the offline snapshot that carries it - small.
-- =============================================================================
do $migration$
begin
  if public.app_schema_version() >= 4 then
    raise notice 'schema 4 (branding) already applied - skipping';
    return;
  end if;
  raise notice 'applying schema 4 (branding)';

  execute $sql$
  -- ------------------------------------------------------------------ columns
  alter table public.clinics
    add column if not exists logo_square_url text,
    add column if not exists logo_wide_url text,
    add column if not exists logo_on_documents boolean not null default true;

  -- Logos are stored as data URLs: no storage bucket, no CORS, no second fetch
  -- when a clinic prints on a weak connection. The caps keep the clinic row (and
  -- therefore the offline snapshot) small.
  alter table public.clinics drop constraint if exists clinics_logo_square_size;
  alter table public.clinics add constraint clinics_logo_square_size
    check (logo_square_url is null
      or (logo_square_url like 'data:image/%' and char_length(logo_square_url) <= 700000));

  alter table public.clinics drop constraint if exists clinics_logo_wide_size;
  alter table public.clinics add constraint clinics_logo_wide_size
    check (logo_wide_url is null
      or (logo_wide_url like 'data:image/%' and char_length(logo_wide_url) <= 900000));
  $sql$;

  insert into public.schema_migrations (version, name, app_version, summary)
  values (4, 'branding', '1.5.0', 'square and wide clinic logos, print toggle')
  on conflict (version) do nothing;

  update public.app_meta
     set schema_version = 4, applied_at = now(), notes = 'clinic branding'
   where schema_version < 4;
end $migration$;

-- =============================================================================
-- Schema 5 — UPI collection
--
-- Two small, additive changes so an unpaid invoice can be settled on the spot:
--
--   clinics.upi_id           the VPA the invoice QR code encodes
--   invoices.paid_on         the day the last payment was recorded
--   invoices.payment_ref     UPI UTR / card last-4 / receipt number
--
-- No new table: a payment only ever reduces an invoice balance here, and the
-- invoice row already travels to every device in the offline snapshot. Keeping
-- the trail on that row means a payment recorded on the front desk laptop shows
-- up on paper and on the doctor's phone with no extra sync surface.
-- =============================================================================
do $migration$
begin
  if public.app_schema_version() >= 5 then
    raise notice 'schema 5 (upi collection) already applied - skipping';
    return;
  end if;
  raise notice 'applying schema 5 (upi collection)';

  execute $sql$
  -- ------------------------------------------------------------------ columns
  alter table public.clinics
    add column if not exists upi_id text not null default '',
    add column if not exists upi_payee_name text not null default '',
    add column if not exists upi_qr_on_invoices boolean not null default true;

  alter table public.invoices
    add column if not exists paid_on date,
    add column if not exists payment_ref text not null default '';

  -- ------------------------------------------------------------------ guards
  -- A VPA that cannot be parsed is worse than none: it prints a QR that fails in
  -- the patient's app. Empty string means "not configured yet" and passes.
  alter table public.clinics drop constraint if exists clinics_upi_id_shape;
  alter table public.clinics add constraint clinics_upi_id_shape
    check (upi_id = '' or upi_id ~ '^[a-z0-9][a-z0-9._-]{0,63}@[a-z][a-z0-9]{1,31}$');

  alter table public.clinics drop constraint if exists clinics_upi_id_len;
  alter table public.clinics add constraint clinics_upi_id_len
    check (char_length(upi_id) <= 64);

  alter table public.clinics drop constraint if exists clinics_upi_payee_len;
  alter table public.clinics add constraint clinics_upi_payee_len
    check (char_length(upi_payee_name) <= 60);

  alter table public.invoices drop constraint if exists invoices_payment_ref_len;
  alter table public.invoices add constraint invoices_payment_ref_len
    check (char_length(payment_ref) <= 60);
  $sql$;

  insert into public.schema_migrations (version, name, app_version, summary)
  values (5, 'upi-collection', '1.7.0', 'clinic UPI VPA, payment reference and paid-on date')
  on conflict (version) do nothing;

  update public.app_meta
     set schema_version = 5, applied_at = now(), notes = 'upi collection'
   where schema_version < 5;
end $migration$;

-- =============================================================================
-- §6 · PRESCRIPTION NUMBERING & SAFETY LOG        migration 6 · app v1.8.0
-- =============================================================================
-- A prescription is an independent document: it gets its own RX/<fy>/<seq>
-- series so that a consultation re-billed twice still has one prescription, and
-- a reprinted prescription carries an auditable identity. `rx_safety` stores
-- what the safety engine found and which high-severity findings the prescriber
-- explicitly accepted - the defence a doctor needs if a case is questioned.
-- =============================================================================
do $migration$
begin
  if public.app_schema_version() >= 6 then
    raise notice 'schema 6 (prescription numbering) already applied - skipping';
    return;
  end if;
  raise notice 'applying schema 6 (prescription numbering)';

  execute $sql$
  -- ------------------------------------------------------------------ columns
  alter table public.consultations
    add column if not exists rx_number text not null default '',
    add column if not exists rx_version integer not null default 1,
    add column if not exists rx_safety jsonb not null default '{}'::jsonb;

  -- ------------------------------------------------------------------ guards
  -- Only the shape the app mints: RX/<fy>/<4-digit sequence>, or empty for rows
  -- written before this migration existed.
  alter table public.consultations drop constraint if exists consultations_rx_number_shape;
  alter table public.consultations add constraint consultations_rx_number_shape
    check (rx_number = '' or rx_number ~ '^RX/[0-9]{2}-[0-9]{2}/[0-9]{4,6}$');

  alter table public.consultations drop constraint if exists consultations_rx_version_positive;
  alter table public.consultations add constraint consultations_rx_version_positive
    check (rx_version >= 1);

  -- ------------------------------------------------------------------ index
  -- Unique per clinic, ignoring the empty pre-migration rows, so two devices
  -- offline cannot mint the same prescription number.
  create unique index if not exists consultations_rx_number_unique
    on public.consultations (clinic_id, rx_number)
    where rx_number <> '';
  $sql$;

  insert into public.schema_migrations (version, name, app_version, summary)
  values (6, 'prescription-numbering', '1.8.0', 'RX/<fy>/<seq> number, version and safety acknowledgement log')
  on conflict (version) do nothing;

  update public.app_meta
     set schema_version = 6, applied_at = now(), notes = 'prescription numbering'
   where schema_version < 6;
end $migration$;

-- =============================================================================
-- §7 · DAY CLOSE & REMINDER LOG                     migration 7 · app v1.10.0
-- =============================================================================
-- Two records the clinic needs in order to finish a day inside the app:
--
--   day_closes  one row per clinic per day. The totals are a snapshot taken at
--               closing time, not a query re-run later — a printed day sheet and
--               the app must agree even after tomorrow's invoices arrive. The
--               counted cash and the variance sit beside the snapshot because
--               that difference is the thing an accountant asks about.
--
--   reminders   what the front desk actually did about a recall: the draft it
--               worked from (`draft_key`), the channel, and a status that never
--               claims more than it can prove — copied, opened, sent, skipped.
--               It is append-only evidence, so a patient is not messaged twice.
--
-- Neither table may ever be needed for the app to open: the client reads them
-- tolerantly, so a database at schema 6 still runs every other screen.
-- =============================================================================
do $migration$
begin
  if public.app_schema_version() >= 7 then
    raise notice 'schema 7 (day close) already applied - skipping';
    return;
  end if;
  raise notice 'applying schema 7 (day close and reminder log)';

  execute $sql$
  -- ---------------------------------------------------------------- day close
  create table if not exists public.day_closes (
    id uuid primary key default gen_random_uuid(),
    clinic_id uuid not null references public.clinics(id) on delete cascade,
    closed_on date not null,
    -- The frozen day: money, visits, payment split. jsonb so a new figure can be
    -- added to the sheet without a migration.
    totals jsonb not null default '{}'::jsonb,
    expected_cash_paise bigint not null default 0 check (expected_cash_paise >= 0),
    counted_cash_paise bigint check (counted_cash_paise is null or counted_cash_paise >= 0),
    variance_paise bigint,
    note text not null default '' check (char_length(note) <= 500),
    status text not null default 'closed' check (status in ('closed','reopened')),
    closed_by uuid references public.staff(id) on delete set null,
    closed_at timestamptz not null default now(),
    client_id uuid,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    -- One close per day. Re-closing updates that row instead of stacking a second.
    unique (clinic_id, closed_on)
  );
  create index if not exists day_closes_clinic_idx on public.day_closes(clinic_id, closed_on desc);
  drop trigger if exists day_closes_touch on public.day_closes;
  create trigger day_closes_touch before update on public.day_closes for each row execute function public.touch_updated_at();

  -- ---------------------------------------------------------------- reminders
  create table if not exists public.reminders (
    id uuid primary key default gen_random_uuid(),
    clinic_id uuid not null references public.clinics(id) on delete cascade,
    patient_id uuid references public.patients(id) on delete cascade,
    -- "appointment:<uuid>" / "follow-up:<uuid>" / "balance:<invoice uuid>".
    -- One idempotency key per thing being chased.
    draft_key text not null check (char_length(draft_key) between 3 and 120),
    kind text not null check (kind in ('appointment','follow-up','balance')),
    ref_id uuid,
    channel text not null default 'whatsapp' check (channel in ('whatsapp','sms','call','copy')),
    -- Deliberately conservative: "sent" is a person saying they sent it.
    status text not null default 'copied' check (status in ('copied','opened','sent','skipped')),
    body text not null default '' check (char_length(body) <= 1200),
    logged_on date not null default current_date,
    sent_at timestamptz,
    sent_by uuid references public.staff(id) on delete set null,
    client_id uuid,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
  );
  create index if not exists reminders_clinic_day_idx on public.reminders(clinic_id, logged_on desc);
  create index if not exists reminders_key_idx on public.reminders(clinic_id, draft_key, logged_on desc);
  drop trigger if exists reminders_touch on public.reminders;
  create trigger reminders_touch before update on public.reminders for each row execute function public.touch_updated_at();

  -- ---------------------------------------------------------------- RLS
  alter table public.day_closes enable row level security;
  alter table public.reminders enable row level security;

  -- The day sheet is money: everyone in the clinic may read it, the owner and the
  -- front desk write it. A close is never deleted — it is reopened, which keeps
  -- the audit trail honest.
  drop policy if exists day_closes_read on public.day_closes;
  create policy day_closes_read on public.day_closes for select to authenticated
    using (public.has_role(clinic_id, array['owner','doctor','frontdesk']));

  drop policy if exists day_closes_write on public.day_closes;
  create policy day_closes_write on public.day_closes for insert to authenticated
    with check (public.has_role(clinic_id, array['owner','frontdesk']));

  drop policy if exists day_closes_update on public.day_closes;
  create policy day_closes_update on public.day_closes for update to authenticated
    using (public.has_role(clinic_id, array['owner','frontdesk']))
    with check (public.has_role(clinic_id, array['owner','frontdesk']));

  -- Everyone who speaks to a patient may log a reminder; only an owner may erase
  -- one from the log.
  drop policy if exists reminders_read on public.reminders;
  create policy reminders_read on public.reminders for select to authenticated
    using (public.has_role(clinic_id, array['owner','doctor','frontdesk']));

  drop policy if exists reminders_write on public.reminders;
  create policy reminders_write on public.reminders for insert to authenticated
    with check (public.has_role(clinic_id, array['owner','doctor','frontdesk']));

  drop policy if exists reminders_update on public.reminders;
  create policy reminders_update on public.reminders for update to authenticated
    using (public.has_role(clinic_id, array['owner','frontdesk']))
    with check (public.has_role(clinic_id, array['owner','frontdesk']));

  drop policy if exists reminders_delete on public.reminders;
  create policy reminders_delete on public.reminders for delete to authenticated
    using (public.is_clinic_owner(clinic_id));
  $sql$;

  insert into public.schema_migrations (version, name, app_version, summary)
  values (7, 'day-close', '1.10.0', 'day close snapshot with cash reconciliation, reminder send log')
  on conflict (version) do nothing;

  update public.app_meta
     set schema_version = 7, applied_at = now(), notes = 'day close and reminder log'
   where schema_version < 7;
end $migration$;

-- ---------------------------------------------------------------- onboarding
-- Creates a profile row for every new auth user.
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, full_name)
  values (new.id, coalesce(new.raw_user_meta_data->>'full_name', ''))
  on conflict (id) do nothing;
  return new;
end $$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- ------------------------------------------------------------- the booking link
-- `public.clinic_slug()` (see §1) turns a name into the shape; this steps around
-- the clinics that already answer on that shape: sunrise-opd, sunrise-opd-1, …
create or replace function public.next_clinic_slug(p_name text, p_exclude uuid default null)
returns text language plpgsql stable security definer set search_path = public as $$
declare
  base text := btrim(left(public.clinic_slug(p_name), 32), '-');
  candidate text;
  n integer := 0;
begin
  if base is null or base = '' then base := 'clinic'; end if;
  candidate := base;
  while exists (
    select 1 from public.clinics c
     where c.slug = candidate and (p_exclude is null or c.id <> p_exclude)
  ) loop
    n := n + 1;
    candidate := base || '-' || n;
  end loop;
  return candidate;
end $$;

-- The one write path for the address Settings shows. Normalises what the owner
-- typed, refuses to hand back an address another clinic already answers on, and
-- falls back to the clinic's name when the field is cleared.
create or replace function public.set_clinic_slug(p_clinic uuid, p_slug text)
returns text language plpgsql security definer set search_path = public as $$
declare
  requested text := btrim(coalesce(p_slug, ''));
  current public.clinics;
  wanted text;
begin
  if not public.is_clinic_owner(p_clinic) then
    raise exception 'only a clinic owner can change the booking link' using errcode = '42501';
  end if;

  select * into current from public.clinics where id = p_clinic;
  if not found then
    raise exception 'clinic not found' using errcode = 'P0002';
  end if;

  if requested = '' then
    wanted := public.next_clinic_slug(current.name, p_clinic);
  else
    wanted := btrim(left(public.clinic_slug(requested), 40), '-');
    if wanted is null or wanted = '' then
      wanted := public.next_clinic_slug(current.name, p_clinic);
    elsif exists (select 1 from public.clinics c where c.slug = wanted and c.id <> p_clinic) then
      wanted := public.next_clinic_slug(wanted, p_clinic);
    end if;
  end if;

  update public.clinics set slug = wanted where id = p_clinic;
  return wanted;
end $$;

-- Functions are executable by PUBLIC unless told otherwise, so an anon visitor
-- holding the anon key could otherwise rename a clinic's booking address.
revoke all on function public.set_clinic_slug(uuid, text) from public;
grant execute on function public.set_clinic_slug(uuid, text) to authenticated;

-- Atomic clinic creation: clinic + owner staff row in one transaction.
-- The clinic's public address is minted here: a clinic that is created without a
-- slug is a clinic whose booking link goes nowhere, and its owner has no reason
-- to suspect it.
do $keep_create_clinic$
begin
  if public.app_schema_version() < 19 then
    execute $legacy$
create or replace function public.create_clinic(p_clinic jsonb, p_owner jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  new_clinic uuid;
  -- An onboarding form submitted before the name was typed used to fail on
  -- staff.full_name's check constraint. Fill it in instead of erroring.
  owner_name text := coalesce(nullif(btrim(p_owner->>'full_name'), ''), 'Clinic owner');
  clinic_name text := coalesce(nullif(btrim(p_clinic->>'name'), ''), 'My clinic');
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  insert into public.clinics (name, slug, clinic_type, phone, email, address, consultation_fee_paise, follow_up_fee_paise, slot_minutes)
  values (
    clinic_name,
    public.next_clinic_slug(clinic_name),
    coalesce(p_clinic->>'clinic_type', 'General Practice'),
    coalesce(p_clinic->>'phone', ''),
    coalesce(p_clinic->>'email', ''),
    coalesce(p_clinic->>'address', ''),
    coalesce((p_clinic->>'consultation_fee_paise')::bigint, 50000),
    coalesce((p_clinic->>'follow_up_fee_paise')::bigint, 25000),
    coalesce((p_clinic->>'slot_minutes')::int, 15)
  ) returning id into new_clinic;

  insert into public.staff (clinic_id, user_id, full_name, role, specialty, qualification, phone, email)
  values (new_clinic, auth.uid(), owner_name, 'owner',
    coalesce(p_owner->>'specialty', 'General Physician'),
    coalesce(p_owner->>'qualification', 'MBBS'),
    coalesce(p_owner->>'phone', ''),
    coalesce(p_owner->>'email', ''));

  update public.profiles set default_clinic_id = new_clinic where id = auth.uid();
  return new_clinic;
end $$;
    $legacy$;
  end if;
end $keep_create_clinic$;

-- Next sequence values (server-side, race-safe).
create or replace function public.next_patient_code(p_clinic uuid)
returns text language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  if not public.has_role(p_clinic, array['owner','doctor','frontdesk']) then
    raise exception 'not a member of this clinic' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtext('code:' || p_clinic::text));
  select count(*) + 1 into n from public.patients where clinic_id = p_clinic;
  return 'PT-' || lpad(n::text, 5, '0');
end $$;

-- Next token for a doctor today (race-safe: call inside an insert transaction).
create or replace function public.next_token_no(p_doctor uuid, p_on date default current_date)
returns integer language plpgsql stable security definer set search_path = public as $$
declare v_clinic uuid;
begin
  select clinic_id into v_clinic from public.staff where id = p_doctor;
  if v_clinic is null or not public.is_clinic_staff(v_clinic) then
    raise exception 'not a member of this clinic' using errcode = '42501';
  end if;
  return (select coalesce(max(token_no), 0) + 1 from public.appointments
           where doctor_id = p_doctor and scheduled_on = p_on);
end $$;

-- Issue a walk-in token atomically: creates the patient's same-day appointment
-- with the next free token and returns the row. Every referenced id is
-- re-resolved under the caller's clinic (see security audit run 1, finding
-- idor/issue-token-cross-clinic), and the doctor's day is row-locked so two
-- desks can never mint the same number.
create or replace function public.issue_token(
  p_clinic uuid, p_patient uuid, p_doctor uuid,
  p_kind text default 'New consultation',
  p_reason text default '',
  p_duration integer default 15
) returns public.appointments
language plpgsql security definer set search_path = public as $$
declare
  tok integer;
  slot time;
  staff_row public.staff;
  patient_ok uuid;
  row_out public.appointments;
begin
  if not public.has_role(p_clinic, array['owner','doctor','frontdesk']) then
    raise exception 'not a member of this clinic' using errcode = '42501';
  end if;

  -- The patient must belong to this clinic.
  select id into patient_ok from public.patients where id = p_patient and clinic_id = p_clinic;
  if patient_ok is null then
    raise exception 'patient does not belong to this clinic' using errcode = '42501';
  end if;

  -- The doctor must belong to this clinic and be active.
  select * into staff_row from public.staff
    where id = p_doctor and clinic_id = p_clinic and active;
  if staff_row.id is null then
    raise exception 'doctor does not belong to this clinic' using errcode = '42501';
  end if;

  -- Serialise per doctor per day: the advisory lock removes the read-then-insert race.
  perform pg_advisory_xact_lock(hashtext(p_doctor::text || current_date::text));

  select coalesce(max(token_no), 0) + 1 into tok from public.appointments
    where doctor_id = p_doctor and scheduled_on = current_date;

  select staff_row.day_start + (n * interval '15 min') into slot
    from generate_series(0, 95) n
   where staff_row.day_start + (n * interval '15 min')
           <= staff_row.day_end - interval '15 min'
     and not exists (
       select 1 from public.appointments a
       where a.doctor_id = p_doctor and a.scheduled_on = current_date
         and a.scheduled_at = staff_row.day_start + (n * interval '15 min'))
   order by n limit 1;
  slot := coalesce(slot, current_time);

  insert into public.appointments
    (clinic_id, patient_id, doctor_id, scheduled_on, scheduled_at, duration_minutes, kind, reason, source, status, token_no)
  values (p_clinic, p_patient, p_doctor, current_date, slot, coalesce(p_duration, 15),
          coalesce(p_kind, 'New consultation'), coalesce(p_reason, ''), 'walk-in', 'checked-in', tok)
  returning * into row_out;

  return row_out;
end $$;

grant execute on function public.next_token_no(uuid, date) to authenticated;
grant execute on function public.issue_token(uuid, uuid, uuid, text, text, integer) to authenticated;

create or replace function public.next_invoice_number(p_clinic uuid, p_prefix text)
returns text language plpgsql stable security definer set search_path = public as $$
declare n bigint;
begin
  if not public.has_role(p_clinic, array['owner','doctor','frontdesk']) then
    raise exception 'not a member of this clinic' using errcode = '42501';
  end if;
  select count(*) + 1 into n from public.invoices where clinic_id = p_clinic;
  return p_prefix || '/2526/' || lpad(n::text, 4, '0');
end $$;

grant execute on function public.is_clinic_staff(uuid) to authenticated;
grant execute on function public.clinic_role(uuid) to authenticated;
grant execute on function public.create_clinic(jsonb, jsonb) to authenticated;
grant execute on function public.next_patient_code(uuid) to authenticated;
grant execute on function public.next_invoice_number(uuid, text) to authenticated;

-- =============================================================================
-- §8 · PUBLIC BOOKING                                migration 8 · app v1.11.0
-- =============================================================================
-- A patient with a link and no account books one appointment, then cancels it with
-- the reference they were given.
--
-- The whole surface is five security-definer functions. There is no policy that
-- lets `anon` touch a table: what crosses the wire is the clinic's public profile,
-- which minutes of a doctor's day are *busy* (a time and a length — never who),
-- and the single row a reference points at. A stranger can never enumerate
-- patients, invoices or consultations, because no function returns a set of them.
--
-- Three rules only the database can keep:
--   one live appointment per (doctor, date, time)     partial unique index below
--   no two patients winning the last slot             advisory lock in public_book
--   no flood from one phone or one clinic             counted in public_book
--
-- Slots are still computed by the client from `availableSlots` — the same function
-- the front desk uses — so an online booking and a walk-in cannot disagree about
-- what is free, and the checks here are the backstop rather than the rulebook.
-- =============================================================================
do $migration$
begin
  -- The version number alone is not proof: a paste that stopped half-way (or a
  -- fragment run by hand) can leave app_meta at 8 with the functions missing.
  -- Re-applying is idempotent, so ask for the objects as well.
  if public.app_schema_version() >= 8
     and exists (select 1 from pg_proc f join pg_namespace ns on ns.oid = f.pronamespace
                  where ns.nspname = 'public' and f.proname = 'public_book') then
    raise notice 'schema 8 (public booking) already applied - skipping';
    return;
  end if;
  raise notice 'applying schema 8 (public booking)';

  execute $sql$

  -- ------------------------------------------------------- clinics: switches
  -- Defaults are on: an existing clinic that upgrades gets a working booking page
  -- at /#/book/<slug> the moment it is deployed, with the diary opened 14 days.
  alter table public.clinics add column if not exists booking_enabled boolean not null default true;
  alter table public.clinics add column if not exists booking_horizon_days integer not null default 14;
  alter table public.clinics add column if not exists booking_note text not null default '';

  do $constraints$
  begin
    if not exists (select 1 from pg_constraint where conname = 'clinics_booking_horizon_range') then
      alter table public.clinics
        add constraint clinics_booking_horizon_range check (booking_horizon_days between 1 and 60);
    end if;
    if not exists (select 1 from pg_constraint where conname = 'clinics_booking_note_len') then
      alter table public.clinics
        add constraint clinics_booking_note_len check (char_length(booking_note) <= 120);
    end if;
  end $constraints$;

  -- Every clinic needs an address to be reachable at all. Existing rows may have a
  -- null slug (the column was added for branding in migration 4 and never filled),
  -- so derive one from the name and step around collisions rather than failing.
  do $slugs$
  declare
    r record;
    base text;
    candidate text;
    n integer;
  begin
    for r in select id, name, slug from public.clinics where slug is null or btrim(slug) = '' loop
      base := left(public.clinic_slug(r.name), 32);
      candidate := base;
      n := 0;
      while exists (select 1 from public.clinics c where c.slug = candidate and c.id <> r.id) loop
        n := n + 1;
        candidate := base || '-' || n;
      end loop;
      update public.clinics set slug = candidate where id = r.id;
    end loop;
  end $slugs$;

  -- --------------------------------------------------- appointments: the ref
  -- booking_ref is what the patient keeps. Unique per clinic so a reference can
  -- never point at two appointments; nullable because every desk booking made
  -- before today has none.
  alter table public.appointments add column if not exists booking_ref text;
  alter table public.appointments add column if not exists cancelled_at timestamptz;
  create unique index if not exists appointments_booking_ref_key
    on public.appointments (clinic_id, booking_ref) where booking_ref is not null;

  -- A cancellation has to release its slot. Until now the full unique constraint
  -- meant a cancelled 10:30 could never be re-booked without deleting history —
  -- the desk's own re-book screen had the same problem — while the client
  -- scheduler already treats cancelled rows as free (DEAD_STATUSES). Dropping the
  -- constraint for a partial index is strictly weaker: no row that satisfied the
  -- old rule can violate the new one.
  alter table public.appointments drop constraint if exists appointments_doctor_id_scheduled_on_scheduled_at_key;
  create unique index if not exists appointments_slot_unique
    on public.appointments (doctor_id, scheduled_on, scheduled_at) where status <> 'cancelled';

  -- Public bookings look a patient up by phone digits, not by the formatter's
  -- spacing, so ' 98200 11223' and '+919820011223' are the same person.
  create index if not exists patients_phone_digits_idx
    on public.patients (clinic_id, regexp_replace(phone, '[^0-9]', '', 'g'));

  -- --------------------------------------------------------- public profile
  create or replace function public.public_clinic_profile(p_slug text)
  returns jsonb language plpgsql stable security definer set search_path = public as $$
  declare
    c public.clinics;
    roster jsonb;
  begin
    select * into c from public.clinics where slug = lower(btrim(p_slug));
    if not found then
      return null;
    end if;

    -- A clinic that has closed online booking still answers — with its phone
    -- number and nothing else — so a link on an old poster stays useful.
    if not c.booking_enabled then
      return jsonb_build_object(
        'enabled', false,
        'clinic', jsonb_build_object('name', c.name, 'phone', c.phone, 'address', c.address));
    end if;

    select coalesce(jsonb_agg(jsonb_build_object(
             'id', s.id,
             'full_name', s.full_name,
             'specialty', s.specialty,
             'qualification', s.qualification,
             'fee_paise', s.fee_paise,
             'follow_up_fee_paise', s.follow_up_fee_paise,
             'day_start', to_char(s.day_start, 'HH24:MI'),
             'day_end', to_char(s.day_end, 'HH24:MI'),
             'slot_minutes', s.slot_minutes,
             'color', s.color) order by s.full_name), '[]'::jsonb)
      into roster
      from public.staff s
     where s.clinic_id = c.id and s.active and s.role in ('owner', 'doctor');

    return jsonb_build_object(
      'enabled', true,
      'clinic', jsonb_build_object(
        'name', c.name, 'slug', c.slug, 'clinic_type', c.clinic_type,
        'address', c.address, 'phone', c.phone, 'brand_color', c.brand_color,
        'booking_note', c.booking_note, 'booking_horizon_days', c.booking_horizon_days),
      'doctors', roster);
  end $$;

  -- ------------------------------------------------------------ busy minutes
  -- Times and lengths only. This is the one read that spans the diary, so it is
  -- deliberately blind: no patient id, no name, no reason, no status detail
  -- beyond "this minute is gone".
  create or replace function public.public_booking_busy(p_slug text, p_doctor uuid)
  returns jsonb language plpgsql stable security definer set search_path = public as $$
  declare
    c public.clinics;
    busy jsonb;
  begin
    select * into c from public.clinics where slug = lower(btrim(p_slug)) and booking_enabled;
    if not found then
      return jsonb_build_object('busy', '[]'::jsonb);
    end if;
    if not exists (select 1 from public.staff s
                    where s.id = p_doctor and s.clinic_id = c.id and s.active and s.role in ('owner', 'doctor')) then
      return jsonb_build_object('busy', '[]'::jsonb);
    end if;

    select coalesce(jsonb_agg(jsonb_build_object(
             'iso', a.scheduled_on,
             'at', to_char(a.scheduled_at, 'HH24:MI'),
             'minutes', a.duration_minutes) order by a.scheduled_on, a.scheduled_at), '[]'::jsonb)
      into busy
      from public.appointments a
     where a.doctor_id = p_doctor
       and a.status <> 'cancelled'
       and a.scheduled_on between current_date and current_date + c.booking_horizon_days;

    return jsonb_build_object('busy', busy);
  end $$;

  -- ---------------------------------------------------------------- book it
  create or replace function public.public_book(
    p_slug text,
    p_doctor uuid,
    p_date date,
    p_time time,
    p_name text,
    p_phone text,
    p_reason text default '')
  returns jsonb language plpgsql security definer set search_path = public as $$
  declare
    alphabet constant text := 'ACDEFGHJKLMNPQRTUVWXY2346789';
    c public.clinics;
    d public.staff;
    pat public.patients;
    appt public.appointments;
    existing public.appointments;
    digits text := regexp_replace(coalesce(p_phone, ''), '[^0-9]', '', 'g');
    clean_name text := btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g'));
    ref text := 'BK-';
    -- Not `code`: a plpgsql variable with a column's name makes every reference
    -- in a query ambiguous, and this one is read while generating the next one.
    patient_code text;
    seq bigint;
    i integer;
    recent integer;
  begin
    select * into c from public.clinics where slug = lower(btrim(p_slug));
    if not found or not c.booking_enabled then
      raise exception 'booking:closed' using errcode = 'P0001';
    end if;

    select * into d from public.staff
     where id = p_doctor and clinic_id = c.id and active and role in ('owner', 'doctor');
    if not found then
      raise exception 'booking:doctor' using errcode = 'P0001';
    end if;

    if char_length(clean_name) < 2 or char_length(clean_name) > 80 then
      raise exception 'booking:name' using errcode = 'P0001';
    end if;
    if char_length(digits) not in (10, 11, 12) then
      raise exception 'booking:phone' using errcode = 'P0001';
    end if;
    if p_date < current_date or p_date > current_date + c.booking_horizon_days then
      raise exception 'booking:date' using errcode = 'P0001';
    end if;
    if p_time < d.day_start
       or p_time + make_interval(mins => d.slot_minutes) > d.day_end
       or mod(round(extract(epoch from (p_time - d.day_start)) / 60)::int, d.slot_minutes) <> 0 then
      raise exception 'booking:slot' using errcode = 'P0001';
    end if;
    -- Same half-hour rule the page applies: no slot that starts in the next 30 min.
    if p_date = current_date and p_time < localtime + interval '30 minutes' then
      raise exception 'booking:past' using errcode = 'P0001';
    end if;

    -- One slot at a time. The lock is taken on the pair that can collide, so two
    -- patients tapping 10:30 at 11pm are serialised and the second gets
    -- 'slot_taken' instead of a duplicate row.
    perform pg_advisory_xact_lock(hashtextextended(d.id::text || ':' || p_date::text, 0));

    -- Already booked with this doctor that day? Sending the same tap twice must
    -- not book twice, and a second appointment at a different time is almost
    -- always a mistake — hand back the one they have.
    select a.* into existing
      from public.appointments a
      join public.patients p on p.id = a.patient_id
     where a.doctor_id = d.id and a.scheduled_on = p_date and a.status = 'booked'
       and p.clinic_id = c.id and regexp_replace(p.phone, '[^0-9]', '', 'g') = digits
     order by a.scheduled_at
     limit 1;
    if found then
      if existing.scheduled_at = p_time and existing.booking_ref is not null then
        return jsonb_build_object(
          'ref', existing.booking_ref, 'iso', existing.scheduled_on,
          'at', to_char(existing.scheduled_at, 'HH24:MI'),
          'doctor', d.full_name, 'clinic', c.name,
          'minutes', existing.duration_minutes, 'duplicate', true);
      end if;
      -- RAISE cannot carry both a format string and USING MESSAGE, so the time
      -- travels as an argument: 'booking:already:16:30'.
      raise exception 'booking:already:%', to_char(existing.scheduled_at, 'HH24:MI')
        using errcode = 'P0001';
    end if;

    -- Flood guards: a phone gets three online bookings a day, a clinic forty an
    -- hour. Both are far above real use and cheap enough to count.
    select count(*) into recent
      from public.appointments a
      join public.patients p on p.id = a.patient_id
     where p.clinic_id = c.id and a.source = 'online'
       and regexp_replace(p.phone, '[^0-9]', '', 'g') = digits
       and a.created_at::date = current_date;
    if recent >= 3 then
      raise exception 'booking:toomany' using errcode = 'P0001';
    end if;

    select count(*) into recent
      from public.appointments a
     where a.clinic_id = c.id and a.source = 'online'
       and a.created_at > now() - interval '1 hour';
    if recent >= 40 then
      raise exception 'booking:busy' using errcode = 'P0001';
    end if;

    -- The slot itself. Inside the lock, so this read cannot go stale before the
    -- insert below; the unique index is the second half of the same guarantee.
    if exists (select 1 from public.appointments a
                where a.doctor_id = d.id and a.scheduled_on = p_date
                  and a.status <> 'cancelled'
                  and a.scheduled_at < p_time + make_interval(mins => d.slot_minutes)
                  and a.scheduled_at + make_interval(mins => a.duration_minutes) > p_time) then
      raise exception 'booking:slot_taken' using errcode = 'P0001';
    end if;

    -- Patient: matched on phone digits, created only if nobody answers to them.
    -- The clinic-wide lock keeps two simultaneous new patients from taking the
    -- same code.
    perform pg_advisory_xact_lock(hashtextextended('patient:' || c.id::text, 0));
    select * into pat from public.patients p
     where p.clinic_id = c.id and regexp_replace(p.phone, '[^0-9]', '', 'g') = digits
     order by p.created_at
     limit 1;

    if not found then
      select coalesce(max(nullif(regexp_replace(p.code, '[^0-9]', '', 'g'), '')::bigint), 0) + 1
        into seq
        from public.patients p
       where p.clinic_id = c.id and p.code ~ '^PT-[0-9]+$';
      patient_code := 'PT-' || lpad(coalesce(seq, 1)::text, 5, '0');
      insert into public.patients (clinic_id, code, full_name, phone, notes)
      values (c.id, patient_code, clean_name, btrim(p_phone), 'Registered from the online booking page.')
      returning * into pat;
    end if;

    for i in 1..6 loop
      ref := ref || substr(alphabet, 1 + floor(random() * char_length(alphabet))::int, 1);
    end loop;

    begin
      insert into public.appointments
        (clinic_id, patient_id, doctor_id, scheduled_on, scheduled_at, duration_minutes,
         kind, status, reason, source, booking_ref)
      values
        (c.id, pat.id, d.id, p_date, p_time, d.slot_minutes,
         'New consultation', 'booked', left(coalesce(p_reason, ''), 120), 'online', ref)
      returning * into appt;
    exception when unique_violation then
      raise exception 'booking:slot_taken' using errcode = 'P0001';
    end;

    return jsonb_build_object(
      'ref', appt.booking_ref, 'iso', appt.scheduled_on,
      'at', to_char(appt.scheduled_at, 'HH24:MI'),
      'doctor', d.full_name, 'clinic', c.name,
      'minutes', appt.duration_minutes, 'duplicate', false);
  end $$;

  -- ------------------------------------------------------------------ lookup
  create or replace function public.public_booking_lookup(p_ref text)
  returns jsonb language plpgsql stable security definer set search_path = public as $$
  declare
    a public.appointments;
    c public.clinics;
    d public.staff;
    p public.patients;
  begin
    select * into a from public.appointments where booking_ref = upper(btrim(p_ref)) limit 1;
    if not found then
      return jsonb_build_object('found', false);
    end if;

    select * into c from public.clinics where id = a.clinic_id;
    select * into d from public.staff where id = a.doctor_id;
    select * into p from public.patients where id = a.patient_id;

    return jsonb_build_object(
      'found', true,
      'ref', a.booking_ref,
      'iso', a.scheduled_on,
      'at', to_char(a.scheduled_at, 'HH24:MI'),
      'status', a.status,
      'doctor', coalesce(d.full_name, 'the doctor'),
      'clinic', coalesce(c.name, 'the clinic'),
      'phone', coalesce(c.phone, ''),
      'address', coalesce(c.address, ''),
      'patient_first', split_part(coalesce(p.full_name, ''), ' ', 1));
  end $$;

  -- ------------------------------------------------------------------ cancel
  -- The reference is the credential. Cancelling releases the slot (the partial
  -- unique index above makes that real) and keeps the row: a clinic that sees
  -- cancellations needs the history more than the patient needs the tidiness.
  create or replace function public.public_cancel_booking(p_ref text)
  returns jsonb language plpgsql security definer set search_path = public as $$
  declare
    a public.appointments;
  begin
    select * into a from public.appointments where booking_ref = upper(btrim(p_ref)) for update;
    if not found then
      return jsonb_build_object('cancelled', false, 'status', 'missing');
    end if;
    if a.status <> 'booked' then
      return jsonb_build_object('cancelled', false, 'status', a.status);
    end if;
    if a.scheduled_on < current_date then
      return jsonb_build_object('cancelled', false, 'status', 'past');
    end if;

    update public.appointments
       set status = 'cancelled', cancelled_at = now(), updated_at = now()
     where id = a.id;

    return jsonb_build_object('cancelled', true, 'status', 'cancelled');
  end $$;

  -- ------------------------------------------------------------------ grants
  -- Execute is revoked from PUBLIC and handed to anon explicitly: the public
  -- pages are the only callers that are not signed in, and nothing else is.
  revoke all on function public.public_clinic_profile(text) from public;
  revoke all on function public.public_booking_busy(text, uuid) from public;
  revoke all on function public.public_book(text, uuid, date, time, text, text, text) from public;
  revoke all on function public.public_booking_lookup(text) from public;
  revoke all on function public.public_cancel_booking(text) from public;

  grant execute on function public.public_clinic_profile(text) to anon, authenticated;
  grant execute on function public.public_booking_busy(text, uuid) to anon, authenticated;
  grant execute on function public.public_book(text, uuid, date, time, text, text, text) to anon, authenticated;
  grant execute on function public.public_booking_lookup(text) to anon, authenticated;
  grant execute on function public.public_cancel_booking(text) to anon, authenticated;
  $sql$;

  insert into public.schema_migrations (version, name, app_version, summary)
  values (8, 'public-booking', '1.11.0', 'public booking page: five anon-granted RPCs, booking references, slot release on cancel')
  on conflict (version) do nothing;

  update public.app_meta
     set schema_version = 8, applied_at = now(), notes = 'public booking'
   where schema_version < 8;
end $migration$;

-- =============================================================================
-- §9 · EVERY CLINIC HAS A PUBLIC ADDRESS              migration 9 · app v1.11.5
-- =============================================================================
-- A booking link is only as good as the slug inside it. `create_clinic()` never
-- set one, so a clinic created after schema 8 was reachable at nothing: Settings
-- showed a link built from a slug the database did not have, and every patient
-- who opened it was told "no clinic is published at this address".
--
-- Three things change here, and nothing else:
--   * a new clinic gets a free slug at insert time (in create_clinic, above)
--   * an existing clinic with no slug (or one that can never match, because the
--     lookup lowercases the incoming address) is given one
--   * the owner can set it explicitly, and a collision steps aside instead of
--     failing with a duplicate key
-- =============================================================================
do $migration$
begin
  if public.app_schema_version() >= 9 then
    raise notice 'schema 9 (clinic slug) already applied - skipping';
    return;
  end if;
  raise notice 'applying schema 9 (clinic slug)';

  execute $sql$

  -- ---------------------------------------------------------- fill in the gaps
  -- Row by row, not one UPDATE: each pass has to see the slug the previous pass
  -- took, or two clinics with the same name would fight over the same address.
  -- An upper-case slug is included because the lookup lowercases what a patient
  -- typed, so 'Sunrise' could never be reached.
  do $backfill$
  declare
    r record;
  begin
    -- Anything the lookup can never match is rewritten too: an empty slug, an
    -- upper-case one (the lookup lowercases the address), punctuation the URL
    -- cannot carry, or a slug longer than the column's constraint allows.
    for r in select id, name, slug from public.clinics
              where slug is null
                 or btrim(slug) = ''
                 or slug !~ '^[a-z0-9][a-z0-9-]*$'
                 or char_length(slug) > 40
    loop
      update public.clinics
         set slug = public.next_clinic_slug(coalesce(nullif(btrim(r.slug), ''), r.name), r.id)
       where id = r.id;
    end loop;
  end $backfill$;

  do $constraints$
  begin
    if not exists (select 1 from pg_constraint where conname = 'clinics_slug_format') then
      alter table public.clinics
        add constraint clinics_slug_format
        check (slug is null or (slug ~ '^[a-z0-9][a-z0-9-]*$' and char_length(slug) between 1 and 40));
    end if;
  end $constraints$;
  $sql$;

  insert into public.schema_migrations (version, name, app_version, summary)
  values (9, 'clinic-slug', '1.11.5', 'every clinic has a public address: slug on provisioning, backfill, and an owner-editable set_clinic_slug()')
  on conflict (version) do nothing;

  update public.app_meta
     set schema_version = 9, applied_at = now(), notes = 'clinic slug'
   where schema_version < 9;
end $migration$;

-- =============================================================================
-- §10 · WHO READS WHAT                              migration 10 · app v1.11.6
-- =============================================================================
-- The clinic has two halves and each role owns one: the doctor owns the clinical
-- record, the front desk owns the money, the owner owns both. The app said so on
-- the Team page, but the two policies below said "all three roles" — so a doctor
-- could read and raise invoices over the API, and a front-desk member could read
-- every consultation note, whether or not any screen offered it.
--
-- Nothing is deleted and nothing is added: two SELECT/INSERT/UPDATE policies are
-- narrowed to the roles the product actually grants. The owner keeps both halves;
-- the clinician keeps the chart; the desk keeps the till.
-- =============================================================================
do $migration$
begin
  if public.app_schema_version() >= 10 then
    raise notice 'schema 10 (role split) already applied - skipping';
    return;
  end if;
  raise notice 'applying schema 10 (role split)';

  execute $sql$

  -- Clinical notes: owner and doctor. The desk books, registers and bills; it does
  -- not read what was written in the consulting room.
  drop policy if exists consultations_read on public.consultations;
  create policy consultations_read on public.consultations for select to authenticated
    using (public.has_role(clinic_id, array['owner','doctor']));

  -- Money: owner and front desk. A doctor writes the chart, the desk raises and
  -- collects the bill.
  drop policy if exists invoices_read on public.invoices;
  create policy invoices_read on public.invoices for select to authenticated
    using (public.has_role(clinic_id, array['owner','frontdesk']));

  drop policy if exists invoices_write on public.invoices;
  create policy invoices_write on public.invoices for insert to authenticated
    with check (public.has_role(clinic_id, array['owner','frontdesk']));

  drop policy if exists invoices_update on public.invoices;
  create policy invoices_update on public.invoices for update to authenticated
    using (public.has_role(clinic_id, array['owner','frontdesk']))
    with check (public.has_role(clinic_id, array['owner','frontdesk']));
  $sql$;

  insert into public.schema_migrations (version, name, app_version, summary)
  values (10, 'role-split', '1.11.6', 'consultations readable by owner+doctor, invoices writable by owner+frontdesk — the split the Team page prints')
  on conflict (version) do nothing;

  update public.app_meta
     set schema_version = 10, applied_at = now(), notes = 'role split'
   where schema_version < 10;
end $migration$;

-- =============================================================================
-- Schema 11 · WhatsApp consent, and a send log that can hold every message
--
-- The clinic already messages patients by hand. Two things were missing for it
-- to be a feature rather than a habit:
--
--   1. Consent. "Do not message me" lived in the paper file, so a reminder could
--      go to a patient who had asked not to be messaged. It is a column now, and
--      the composer refuses with a sentence the desk can act on.
--   2. One log for every message. The reminder queue's log knew three kinds
--      (appointment, follow-up, balance); the token, the bill and the slip had
--      nowhere to be recorded, so "was this patient sent their bill?" was a
--      question nobody could answer.
--
-- Additive only: two columns and one CHECK widened. No row is touched, so every
-- existing patient defaults to opted-in — they were being messaged before this
-- column existed.
-- =============================================================================
do $migration$
begin
  if public.app_schema_version() >= 11 then
    raise notice 'schema 11 (whatsapp consent) already applied - skipping';
    return;
  end if;
  raise notice 'applying schema 11 (whatsapp consent)';

  execute $sql$

  -- Opt-out is a fact, with the date it happened. wa_opt_in defaults to true so
  -- the column lands without rewriting history.
  alter table public.patients
    add column if not exists wa_opt_in boolean not null default true,
    add column if not exists wa_opt_out_at timestamptz;

  -- The log already has the interesting columns: draft_key (one row per thing),
  -- channel, status, body, sent_at, sent_by. It only refused three of the five
  -- kinds. Widening a CHECK drops no data.
  alter table public.reminders drop constraint if exists reminders_kind_check;
  alter table public.reminders add constraint reminders_kind_check
    check (kind in ('appointment','follow-up','balance','token','invoice','prescription'));
  $sql$;

  insert into public.schema_migrations (version, name, app_version, summary)
  values (11, 'whatsapp-consent', '1.12.0',
          'patients.wa_opt_in + wa_opt_out_at; the message log accepts token, invoice and prescription rows')
  on conflict (version) do nothing;

  update public.app_meta
     set schema_version = 11, applied_at = now(), notes = 'whatsapp consent and message log'
   where schema_version < 11;
end $migration$;

-- =============================================================================
-- Schema 12 · Two sessions a day, days off, and a 3–45 day follow-up window
--
-- A clinic day is not one window. A doctor sitting 9 AM–1 PM and 6 PM–10 PM has
-- a shut shutter in the middle, and a single open/close pair cannot say that —
-- the diary quietly offered 2 PM in an empty clinic. So hours become a list of
-- at most two sessions, for the clinic and for each doctor, and a doctor's
-- sessions must sit inside one of the clinic's.
--
-- Days off are a column, not a habit: weekday numbers (0 = Sunday) plus one-off
-- dates, on the clinic and on each person. The clinic being shut closes it for
-- everyone; a doctor's own leave closes only their column.
--
-- The follow-up window narrows from 0–180 days to the 3–45 days the product
-- actually teaches. Existing rows are clamped to the range before the CHECK is
-- added, so no clinic is left with a row the new rule would reject.
--
-- Additive only: new columns with defaults, a backfill that copies the old
-- single pair into the first session, and one constraint narrowed. No row is
-- deleted, and a database already on 12 skips the whole block.
-- =============================================================================

-- Is a session list readable? A CHECK may not raise, so a malformed value
-- answers false instead of failing the write with a stack trace.
create or replace function public.sessions_valid(p_sessions jsonb)
returns boolean language plpgsql immutable as $fn$
declare
  i integer;
  item jsonb;
  s time;
  e time;
  prev_end time := null;
begin
  if p_sessions is null or jsonb_typeof(p_sessions) <> 'array' then return false; end if;
  if jsonb_array_length(p_sessions) > 2 then return false; end if;
  for i in 0 .. jsonb_array_length(p_sessions) - 1 loop
    item := p_sessions -> i;
    if jsonb_typeof(item) <> 'object' then return false; end if;
    begin
      s := (item ->> 'start')::time;
      e := (item ->> 'end')::time;
    exception when others then
      return false;
    end;
    if s is null or e is null or e <= s then return false; end if;
    if e - s < interval '15 minutes' then return false; end if;
    if prev_end is not null and s < prev_end then return false; end if;
    prev_end := e;
  end loop;
  return true;
end $fn$;

-- Sessions with the legacy open/close pair as the fallback, so a caller never
-- has to special-case a clinic that has not been edited since schema 11.
create or replace function public.sessions_or(p_sessions jsonb, p_open time, p_close time)
returns jsonb language plpgsql immutable as $fn$
begin
  if p_sessions is not null and jsonb_typeof(p_sessions) = 'array' and jsonb_array_length(p_sessions) > 0 then
    return p_sessions;
  end if;
  if p_open is not null and p_close is not null and p_close > p_open then
    return jsonb_build_array(jsonb_build_object(
      'start', to_char(p_open, 'HH24:MI'), 'end', to_char(p_close, 'HH24:MI')));
  end if;
  return '[]'::jsonb;
end $fn$;

-- Does every inner session fit inside one outer session? This is the rule that
-- stops a doctor being booked across the clinic's break.
create or replace function public.sessions_cover(p_outer jsonb, p_inner jsonb)
returns boolean language plpgsql immutable as $fn$
declare
  i integer;
  j integer;
  inner_item jsonb;
  outer_item jsonb;
  s time;
  e time;
  os time;
  oe time;
  covered boolean;
begin
  if p_inner is null or jsonb_array_length(p_inner) = 0 then return true; end if;
  if p_outer is null or jsonb_array_length(p_outer) = 0 then return true; end if;
  for i in 0 .. jsonb_array_length(p_inner) - 1 loop
    inner_item := p_inner -> i;
    s := (inner_item ->> 'start')::time;
    e := (inner_item ->> 'end')::time;
    covered := false;
    for j in 0 .. jsonb_array_length(p_outer) - 1 loop
      outer_item := p_outer -> j;
      os := (outer_item ->> 'start')::time;
      oe := (outer_item ->> 'end')::time;
      if s >= os and e <= oe then covered := true; exit; end if;
    end loop;
    if not covered then return false; end if;
  end loop;
  return true;
exception when others then
  return false;
end $fn$;

-- Is [p_time, p_time + p_minutes) inside one session, on the slot grid?
create or replace function public.sessions_has_slot(p_sessions jsonb, p_time time, p_minutes integer)
returns boolean language plpgsql immutable as $fn$
declare
  i integer;
  item jsonb;
  s time;
  e time;
  step integer := greatest(5, coalesce(p_minutes, 15));
begin
  if p_sessions is null or jsonb_array_length(p_sessions) = 0 then return false; end if;
  for i in 0 .. jsonb_array_length(p_sessions) - 1 loop
    item := p_sessions -> i;
    s := (item ->> 'start')::time;
    e := (item ->> 'end')::time;
    if p_time >= s and p_time + make_interval(mins => step) <= e
       and mod(round(extract(epoch from (p_time - s)) / 60)::int, step) = 0 then
      return true;
    end if;
  end loop;
  return false;
end $fn$;

-- Null when open, otherwise the reason the day is shut.
create or replace function public.closed_on(p_weekdays smallint[], p_dates date[], p_day date)
returns text language plpgsql immutable as $fn$
begin
  if p_dates is not null and p_day = any(p_dates) then
    return 'holiday';
  end if;
  if p_weekdays is not null and (extract(dow from p_day)::smallint) = any(p_weekdays) then
    return 'weekday';
  end if;
  return null;
end $fn$;

do $migration$
begin
  if public.app_schema_version() >= 12 then
    raise notice 'schema 12 (sessions and days off) already applied - skipping';
    return;
  end if;
  raise notice 'applying schema 12 (sessions, days off, follow-up 3-45 days)';

  execute $sql$

  alter table public.clinics
    add column if not exists sessions jsonb not null default '[]'::jsonb,
    add column if not exists closed_weekdays smallint[] not null default '{}',
    add column if not exists closed_dates date[] not null default '{}';

  alter table public.staff
    add column if not exists sessions jsonb not null default '[]'::jsonb,
    add column if not exists closed_weekdays smallint[] not null default '{}',
    add column if not exists closed_dates date[] not null default '{}';

  -- The preference the account screen has been sending since 1.10 with no column
  -- to land in. Its absence is what made a name change fail with PGRST204.
  alter table public.profiles
    add column if not exists send_review_request boolean not null default true;

  -- Backfill: the old single pair becomes the first (and only) session. Nothing
  -- is lost and every existing clinic keeps exactly the hours it had.
  update public.clinics
     set sessions = jsonb_build_array(jsonb_build_object(
           'start', to_char(open_time, 'HH24:MI'),
           'end', to_char(close_time, 'HH24:MI')))
   where coalesce(jsonb_array_length(sessions), 0) = 0
     and close_time > open_time;

  update public.staff
     set sessions = jsonb_build_array(jsonb_build_object(
           'start', to_char(day_start, 'HH24:MI'),
           'end', to_char(day_end, 'HH24:MI')))
   where coalesce(jsonb_array_length(sessions), 0) = 0
     and day_end > day_start;

  -- Follow-up validity: 0–180 becomes 3–45. Clamp first, constrain second, so the
  -- ALTER cannot fail on a row that is already there.
  alter table public.clinics drop constraint if exists clinics_follow_up_days_check;
  -- unconditional-update: clamp every clinic's follow-up window into 3-45 before
  -- the CHECK below is added, so the ALTER cannot fail on an existing row. Touches
  -- one integer setting per clinic and never removes or rewrites any other column.
  update public.clinics set follow_up_days = least(45, greatest(3, follow_up_days));
  alter table public.clinics add constraint clinics_follow_up_days_check
    check (follow_up_days between 3 and 45);

  alter table public.clinics drop constraint if exists clinics_sessions_check;
  alter table public.clinics add constraint clinics_sessions_check
    check (public.sessions_valid(sessions));

  alter table public.staff drop constraint if exists staff_sessions_check;
  alter table public.staff add constraint staff_sessions_check
    check (public.sessions_valid(sessions));

  alter table public.clinics drop constraint if exists clinics_closed_weekdays_check;
  alter table public.clinics add constraint clinics_closed_weekdays_check
    check (closed_weekdays <@ array[0,1,2,3,4,5,6]::smallint[]);

  alter table public.staff drop constraint if exists staff_closed_weekdays_check;
  alter table public.staff add constraint staff_closed_weekdays_check
    check (closed_weekdays <@ array[0,1,2,3,4,5,6]::smallint[]);

  alter table public.clinics drop constraint if exists clinics_closed_dates_check;
  alter table public.clinics add constraint clinics_closed_dates_check
    check (cardinality(closed_dates) <= 60);

  alter table public.staff drop constraint if exists staff_closed_dates_check;
  alter table public.staff add constraint staff_closed_dates_check
    check (cardinality(closed_dates) <= 60);

  $sql$;

  -- A doctor's sessions must sit inside one of the clinic's. The check is in the
  -- trigger as well as the screen, because the API is reachable without the
  -- screen — and because a clinic that narrows its hours must not silently leave
  -- a doctor bookable at a time the doors are shut.
  execute $sql$
  create or replace function public.staff_hours_guard()
  returns trigger language plpgsql security definer set search_path = public as $body$
  declare
    c public.clinics;
  begin
    if new.role = 'frontdesk' then return new; end if;
    if coalesce(jsonb_array_length(new.sessions), 0) = 0 then return new; end if;
    select * into c from public.clinics where id = new.clinic_id;
    if not found then return new; end if;
    if coalesce(jsonb_array_length(c.sessions), 0) = 0 then return new; end if;
    if not public.sessions_cover(c.sessions, new.sessions) then
      raise exception 'staff:hours' using errcode = 'P0001';
    end if;
    return new;
  end $body$;

  drop trigger if exists staff_hours_guard on public.staff;
  create trigger staff_hours_guard before insert or update of sessions, clinic_id on public.staff
    for each row execute function public.staff_hours_guard();
  $sql$;

  -- The public page now learns the clinic's sessions and closed days, and each
  -- doctor's own. Only what a patient needs to pick a time: no names, no ids
  -- beyond the doctor's, no clinical detail.
  execute $sql$
  create or replace function public.public_clinic_profile(p_slug text)
  returns jsonb language plpgsql stable security definer set search_path = public as $$
  declare
    c public.clinics;
    roster jsonb;
  begin
    select * into c from public.clinics where slug = lower(btrim(p_slug));
    if not found then
      return null;
    end if;

    if not c.booking_enabled then
      return jsonb_build_object(
        'enabled', false,
        'clinic', jsonb_build_object('name', c.name, 'phone', c.phone, 'address', c.address));
    end if;

    select coalesce(jsonb_agg(jsonb_build_object(
             'id', s.id,
             'full_name', s.full_name,
             'specialty', s.specialty,
             'qualification', s.qualification,
             'fee_paise', s.fee_paise,
             'follow_up_fee_paise', s.follow_up_fee_paise,
             'day_start', to_char(s.day_start, 'HH24:MI'),
             'day_end', to_char(s.day_end, 'HH24:MI'),
             'slot_minutes', s.slot_minutes,
             'color', s.color,
             'sessions', public.sessions_or(s.sessions, s.day_start, s.day_end),
             'closed_weekdays', to_jsonb(s.closed_weekdays),
             'closed_dates', to_jsonb(s.closed_dates)) order by s.full_name), '[]'::jsonb)
      into roster
      from public.staff s
     where s.clinic_id = c.id and s.active and s.role in ('owner', 'doctor');

    return jsonb_build_object(
      'enabled', true,
      'clinic', jsonb_build_object(
        'name', c.name, 'slug', c.slug, 'clinic_type', c.clinic_type,
        'address', c.address, 'phone', c.phone, 'brand_color', c.brand_color,
        'booking_note', c.booking_note, 'booking_horizon_days', c.booking_horizon_days,
        'sessions', public.sessions_or(c.sessions, c.open_time, c.close_time),
        'closed_weekdays', to_jsonb(c.closed_weekdays),
        'closed_dates', to_jsonb(c.closed_dates)),
      'doctors', roster);
  end $$;
  $sql$;

  -- public_book gains the same two refusals the page shows: a day the clinic is
  -- shut, and a time outside the doctor's sessions (which now means outside the
  -- clinic's sessions too, because the trigger guarantees the containment).
  -- The rest of the body is the schema-8 function, unchanged.
  execute $sql$
  create or replace function public.public_book(
    p_slug text,
    p_doctor uuid,
    p_date date,
    p_time time,
    p_name text,
    p_phone text,
    p_reason text default '')
  returns jsonb language plpgsql security definer set search_path = public as $$
  declare
    alphabet constant text := 'ACDEFGHJKLMNPQRTUVWXY2346789';
    c public.clinics;
    d public.staff;
    pat public.patients;
    appt public.appointments;
    existing public.appointments;
    digits text := regexp_replace(coalesce(p_phone, ''), '[^0-9]', '', 'g');
    clean_name text := btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g'));
    ref text := 'BK-';
    -- Not `code`: a plpgsql variable with a column's name makes every reference
    -- in a query ambiguous, and this one is read while generating the next one.
    patient_code text;
    seq bigint;
    i integer;
    recent integer;
    v_hours jsonb;
    v_shut text;
  begin
    select * into c from public.clinics where slug = lower(btrim(p_slug));
    if not found or not c.booking_enabled then
      raise exception 'booking:closed' using errcode = 'P0001';
    end if;

    select * into d from public.staff
     where id = p_doctor and clinic_id = c.id and active and role in ('owner', 'doctor');
    if not found then
      raise exception 'booking:doctor' using errcode = 'P0001';
    end if;

    if char_length(clean_name) < 2 or char_length(clean_name) > 80 then
      raise exception 'booking:name' using errcode = 'P0001';
    end if;
    if char_length(digits) not in (10, 11, 12) then
      raise exception 'booking:phone' using errcode = 'P0001';
    end if;
    if p_date < current_date or p_date > current_date + c.booking_horizon_days then
      raise exception 'booking:date' using errcode = 'P0001';
    end if;
    -- A closed day is closed for everyone, and a doctor's own leave closes their day.
    v_shut := public.closed_on(c.closed_weekdays, c.closed_dates, p_date);
    if v_shut is not null then
      raise exception 'booking:dayoff' using errcode = 'P0001';
    end if;
    v_shut := public.closed_on(d.closed_weekdays, d.closed_dates, p_date);
    if v_shut is not null then
      raise exception 'booking:leave' using errcode = 'P0001';
    end if;

    -- The slot must sit inside one of the doctor's sessions — which schema 12
    -- guarantees are inside the clinic's — and on the doctor's slot grid.
    v_hours := public.sessions_or(d.sessions, d.day_start, d.day_end);
    if not public.sessions_has_slot(v_hours, p_time, d.slot_minutes) then
      raise exception 'booking:slot' using errcode = 'P0001';
    end if;
    -- Same half-hour rule the page applies: no slot that starts in the next 30 min.
    if p_date = current_date and p_time < localtime + interval '30 minutes' then
      raise exception 'booking:past' using errcode = 'P0001';
    end if;

    -- One slot at a time. The lock is taken on the pair that can collide, so two
    -- patients tapping 10:30 at 11pm are serialised and the second gets
    -- 'slot_taken' instead of a duplicate row.
    perform pg_advisory_xact_lock(hashtextextended(d.id::text || ':' || p_date::text, 0));

    -- Already booked with this doctor that day? Sending the same tap twice must
    -- not book twice, and a second appointment at a different time is almost
    -- always a mistake — hand back the one they have.
    select a.* into existing
      from public.appointments a
      join public.patients p on p.id = a.patient_id
     where a.doctor_id = d.id and a.scheduled_on = p_date and a.status = 'booked'
       and p.clinic_id = c.id and regexp_replace(p.phone, '[^0-9]', '', 'g') = digits
     order by a.scheduled_at
     limit 1;
    if found then
      if existing.scheduled_at = p_time and existing.booking_ref is not null then
        return jsonb_build_object(
          'ref', existing.booking_ref, 'iso', existing.scheduled_on,
          'at', to_char(existing.scheduled_at, 'HH24:MI'),
          'doctor', d.full_name, 'clinic', c.name,
          'minutes', existing.duration_minutes, 'duplicate', true);
      end if;
      -- RAISE cannot carry both a format string and USING MESSAGE, so the time
      -- travels as an argument: 'booking:already:16:30'.
      raise exception 'booking:already:%', to_char(existing.scheduled_at, 'HH24:MI')
        using errcode = 'P0001';
    end if;

    -- Flood guards: a phone gets three online bookings a day, a clinic forty an
    -- hour. Both are far above real use and cheap enough to count.
    select count(*) into recent
      from public.appointments a
      join public.patients p on p.id = a.patient_id
     where p.clinic_id = c.id and a.source = 'online'
       and regexp_replace(p.phone, '[^0-9]', '', 'g') = digits
       and a.created_at::date = current_date;
    if recent >= 3 then
      raise exception 'booking:toomany' using errcode = 'P0001';
    end if;

    select count(*) into recent
      from public.appointments a
     where a.clinic_id = c.id and a.source = 'online'
       and a.created_at > now() - interval '1 hour';
    if recent >= 40 then
      raise exception 'booking:busy' using errcode = 'P0001';
    end if;

    -- The slot itself. Inside the lock, so this read cannot go stale before the
    -- insert below; the unique index is the second half of the same guarantee.
    if exists (select 1 from public.appointments a
                where a.doctor_id = d.id and a.scheduled_on = p_date
                  and a.status <> 'cancelled'
                  and a.scheduled_at < p_time + make_interval(mins => d.slot_minutes)
                  and a.scheduled_at + make_interval(mins => a.duration_minutes) > p_time) then
      raise exception 'booking:slot_taken' using errcode = 'P0001';
    end if;

    -- Patient: matched on phone digits, created only if nobody answers to them.
    -- The clinic-wide lock keeps two simultaneous new patients from taking the
    -- same code.
    perform pg_advisory_xact_lock(hashtextextended('patient:' || c.id::text, 0));
    select * into pat from public.patients p
     where p.clinic_id = c.id and regexp_replace(p.phone, '[^0-9]', '', 'g') = digits
     order by p.created_at
     limit 1;

    if not found then
      select coalesce(max(nullif(regexp_replace(p.code, '[^0-9]', '', 'g'), '')::bigint), 0) + 1
        into seq
        from public.patients p
       where p.clinic_id = c.id and p.code ~ '^PT-[0-9]+$';
      patient_code := 'PT-' || lpad(coalesce(seq, 1)::text, 5, '0');
      insert into public.patients (clinic_id, code, full_name, phone, notes)
      values (c.id, patient_code, clean_name, btrim(p_phone), 'Registered from the online booking page.')
      returning * into pat;
    end if;

    for i in 1..6 loop
      ref := ref || substr(alphabet, 1 + floor(random() * char_length(alphabet))::int, 1);
    end loop;

    begin
      insert into public.appointments
        (clinic_id, patient_id, doctor_id, scheduled_on, scheduled_at, duration_minutes,
         kind, status, reason, source, booking_ref)
      values
        (c.id, pat.id, d.id, p_date, p_time, d.slot_minutes,
         'New consultation', 'booked', left(coalesce(p_reason, ''), 120), 'online', ref)
      returning * into appt;
    exception when unique_violation then
      raise exception 'booking:slot_taken' using errcode = 'P0001';
    end;

    return jsonb_build_object(
      'ref', appt.booking_ref, 'iso', appt.scheduled_on,
      'at', to_char(appt.scheduled_at, 'HH24:MI'),
      'doctor', d.full_name, 'clinic', c.name,
      'minutes', appt.duration_minutes, 'duplicate', false);
  end $$;
  $sql$;

  -- Replacing a function keeps its privileges, so nothing is re-granted here: the
  -- anon surface stays exactly the five RPCs schema 8 opened, and the suite that
  -- counts them keeps counting five.

  insert into public.schema_migrations (version, name, app_version, summary)
  values (12, 'sessions-and-days-off', '1.13.0',
          'clinics.sessions + closed_weekdays/closed_dates, staff.sessions + own days off, profiles.send_review_request, follow-up window narrowed to 3-45 days')
  on conflict (version) do nothing;

  update public.app_meta
     set schema_version = 12, applied_at = now(), notes = 'two sessions a day, days off, follow-up 3-45 days'
   where schema_version < 12;
end $migration$;

-- =============================================================================
-- Schema 13 · every account has a profile row
--
-- The account screen has been saving `{full_name, phone, designation, prefs}` to
-- `public.profiles` since 1.10. Accounts that existed before `handle_new_user()`
-- did had no row there, and the client's update then had nothing to attach to —
-- which surfaced as a sync conflict reading "this record was deleted at the
-- clinic" for a row that was never written, on the one record that is only ever
-- the signed-in user's own.
--
-- Two fixes, both additive:
--   1. this backfill writes the missing row for every existing account;
--   2. the client writes its own row on sign-in and on save (allowed by the
--      existing `profiles_self` policy), so the situation cannot come back.
--
-- No row is read, changed or deleted beyond the missing ones being created.
-- =============================================================================
do $migration$
begin
  if public.app_schema_version() >= 13 then
    raise notice 'schema 13 (profile backfill) already applied - skipping';
    return;
  end if;
  raise notice 'applying schema 13 (every account gets a profile row)';

  execute $sql$
  insert into public.profiles (id, full_name)
  select u.id, left(coalesce(u.raw_user_meta_data->>'full_name', ''), 80)
    from auth.users u
   where not exists (select 1 from public.profiles p where p.id = u.id)
  on conflict (id) do nothing;
  $sql$;

  insert into public.schema_migrations (version, name, app_version, summary)
  values (13, 'profiles-backfill', '1.13.1',
          'a profile row for every existing account — the missing row that made the account screen unsaveable')
  on conflict (version) do nothing;

  update public.app_meta
     set schema_version = 13, applied_at = now(), notes = 'every account has a profile row'
   where schema_version < 13;
end $migration$;

-- =============================================================================
-- §14 · DRUG DIRECTORY                                migration 14 · app v1.14.0
--
-- The prescription field has always searched a catalogue that ships inside the
-- app: instant, offline, and only 59 brands deep. This adds the table a real
-- directory is imported into, and the function the field calls once typing
-- pauses: "Pantocid 40", "Augmentin 625 Duo", "Zerodol SP" — the name printed
-- on the strip in the patient's hand, not the molecule the clinic wishes it were.
--
-- Why a table and not more hard-coded brands
--   1. India has over a lakh formulary brands; nobody ships that inside a JS
--      bundle, and nobody should have to redeploy to add one.
--   2. The composition has to travel with the brand, because the chemist reads
--      the molecule, the inspector checks it, and the app's safety rules key on
--      it (duplicate therapy, allergies, interactions).
--   3. Typo tolerance belongs in an index. pg_trgm plus a GiST index answers
--      "augmentn", "amoxycillin" and "metformn" without the app guessing.
--
-- What this migration deliberately does NOT do
--   • It does not replace the shipped catalogue. The browser still answers on the
--     first keystroke, offline, from src/lib/medicines.mjs; directory rows are
--     merged underneath (src/lib/drug-search.mjs), never in front of a habit.
--   • It does not let the app write to `medicines`. Every signed-in seat can read
--     it; nobody can edit it from the UI. Imports run as the service role:
--     scripts/import-medicines.mjs.
--   • It does not touch a prescription. A prescription keeps its own copy of the
--     brand and molecule it was written with, so a later directory edit can never
--     rewrite what a patient was handed.
--
-- The search function mirrors the browser's ranking — exact, prefix, word-start,
-- composition, keyword, then trigram similarity — so the two layers interleave
-- instead of fighting.
-- =============================================================================
do $migration$
declare
  v_trgm boolean := false;
begin
  if public.app_schema_version() >= 14 then
    raise notice 'schema 14 (drug directory) already applied - skipping';
    return;
  end if;
  raise notice 'applying schema 14 (drug directory: brands, compositions, typo-tolerant search)';

  -- pg_trgm carries the typo tolerance. A locked-down server that cannot create
  -- it still gets the table and a prefix-matching function; the browser's own
  -- fuzzy search keeps working either way.
  begin
    create extension if not exists pg_trgm;
    v_trgm := true;
  exception when others then
    raise notice 'pg_trgm could not be enabled (%) - drug search falls back to prefix matching', sqlerrm;
  end;

  execute $sql$
  create table if not exists public.medicines (
    id uuid primary key default gen_random_uuid(),
    brand_name text not null,
    composition text not null default '',
    form text,
    strength text,
    manufacturer text,
    schedule text,
    classes text[] not null default '{}',
    keywords text not null default '',
    source text not null default 'formulary',
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    constraint medicines_brand_not_blank check (btrim(brand_name) <> ''),
    constraint medicines_schedule_known check (schedule is null or schedule in ('OTC', 'H', 'H1', 'X'))
  );

  comment on table public.medicines is
    'Read-only drug directory: Indian brand name -> generic composition. Seeded with the starter formulary; import the long tail with scripts/import-medicines.mjs.';
  $sql$;

  -- Identity is brand + strength + form: "Augmentin 625" (tablet) and "Augmentin
  -- 625 Duo" (sachet) are different rows even though both say Amoxicillin.
  execute $q$
    create unique index if not exists medicines_identity
      on public.medicines (lower(brand_name), lower(coalesce(strength, '')), lower(coalesce(form, '')))
  $q$;

  if v_trgm then
    execute $q$create index if not exists medicines_brand_trgm on public.medicines using gist (brand_name gist_trgm_ops)$q$;
    execute $q$create index if not exists medicines_composition_trgm on public.medicines using gist (composition gist_trgm_ops)$q$;
  else
    execute $q$create index if not exists medicines_brand_prefix on public.medicines (lower(brand_name) text_pattern_ops)$q$;
  end if;

  -- Read-only reference data. RLS is on, one SELECT policy for signed-in seats,
  -- and no INSERT/UPDATE/DELETE grant at all: an import is a service-role job.
  execute $q$alter table public.medicines enable row level security$q$;
  execute $q$drop policy if exists medicines_read on public.medicines$q$;
  execute $q$create policy medicines_read on public.medicines for select to authenticated using (true)$q$;
  execute $q$revoke all on public.medicines from anon, authenticated$q$;
  execute $q$grant select on public.medicines to authenticated$q$;

  -- ---- the search function -------------------------------------------------
  -- security invoker, not definer: the table's own policy decides who may read
  -- it, so a future tightening of the policy cannot be bypassed by this call.
  if v_trgm then
    execute $body$
    create or replace function public.search_medicine_brands(p_term text, p_limit integer default 8)
    returns table (
      id uuid, brand_name text, composition text, form text, strength text,
      manufacturer text, schedule text, classes text[], score real
    )
    language sql
    stable
    security invoker
    set search_path = public, extensions
    as $fn$
      with q as (
        select btrim(lower(coalesce(p_term, ''))) as term
      )
      select m.id, m.brand_name, m.composition, m.form, m.strength, m.manufacturer,
             m.schedule, m.classes,
             (case
                when lower(m.brand_name) = q.term then 1.00
                when lower(m.brand_name) like translate(q.term, ' ', '%') || '%' then 0.95
                when lower(m.brand_name) like '% ' || translate(q.term, ' ', '%') || '%' then 0.88
                when lower(m.composition) = q.term then 0.85
                when lower(m.composition) like translate(q.term, ' ', '%') || '%' then 0.82
                when lower(m.composition) like '%' || translate(q.term, ' ', '%') || '%' then 0.72
                when lower(m.keywords) like '%' || translate(q.term, ' ', '%') || '%' then 0.60
                else greatest(similarity(m.brand_name, q.term), similarity(m.composition, q.term) * 0.92)
              end)::real as score
        from public.medicines m, q
       where char_length(q.term) >= 2
         and (
              lower(m.brand_name) like '%' || translate(q.term, ' ', '%') || '%'
           or lower(m.composition) like '%' || translate(q.term, ' ', '%') || '%'
           or lower(m.keywords) like '%' || translate(q.term, ' ', '%') || '%'
           or similarity(m.brand_name, q.term) >= 0.30
           or similarity(m.composition, q.term) >= 0.30
         )
       order by score desc, m.brand_name asc
       limit greatest(1, least(coalesce(p_limit, 8), 25));
    $fn$;
    $body$;
  else
    execute $body$
    create or replace function public.search_medicine_brands(p_term text, p_limit integer default 8)
    returns table (
      id uuid, brand_name text, composition text, form text, strength text,
      manufacturer text, schedule text, classes text[], score real
    )
    language sql
    stable
    security invoker
    set search_path = public
    as $fn$
      with q as (
        select btrim(lower(coalesce(p_term, ''))) as term
      )
      select m.id, m.brand_name, m.composition, m.form, m.strength, m.manufacturer,
             m.schedule, m.classes,
             (case
                when lower(m.brand_name) = q.term then 1.00
                when lower(m.brand_name) like translate(q.term, ' ', '%') || '%' then 0.95
                when lower(m.brand_name) like '% ' || translate(q.term, ' ', '%') || '%' then 0.88
                when lower(m.composition) = q.term then 0.85
                when lower(m.composition) like translate(q.term, ' ', '%') || '%' then 0.82
                when lower(m.composition) like '%' || translate(q.term, ' ', '%') || '%' then 0.72
                else 0.60
              end)::real as score
        from public.medicines m, q
       where char_length(q.term) >= 2
         and (
              lower(m.brand_name) like '%' || translate(q.term, ' ', '%') || '%'
           or lower(m.composition) like '%' || translate(q.term, ' ', '%') || '%'
           or lower(m.keywords) like '%' || translate(q.term, ' ', '%') || '%'
         )
       order by score desc, m.brand_name asc
       limit greatest(1, least(coalesce(p_limit, 8), 25));
    $fn$;
    $body$;
  end if;

  execute $q$revoke all on function public.search_medicine_brands(text, integer) from public$q$;
  -- Signed-in seats only: a public booking page has no business reading the
  -- clinic's formulary, and anon is the one role that never signs in.
  execute $q$grant execute on function public.search_medicine_brands(text, integer) to authenticated$q$;

  -- ---- the starter rows ----------------------------------------------------
  -- The same 59 brands the app ships with, so the directory is useful the
  -- minute the SQL has run — and so an offline device and an online one agree
  -- on the composition of "Dolo 650". `on conflict do nothing` means a clinic
  -- that has already imported the long tail keeps its own rows untouched.

  insert into public.medicines (brand_name, composition, form, strength, classes, schedule, keywords) values
    ('Dolo 650', 'Paracetamol', 'Tablet', '650 mg', array['paracetamol', 'analgesic', 'antipyretic']::text[], 'OTC', 'fever pain body ache headache dolo crocin dolo 650 paracetamol'),
    ('Crocin Advance', 'Paracetamol', 'Tablet', '500 mg', array['paracetamol', 'analgesic', 'antipyretic']::text[], 'OTC', 'fever pain crocin advance paracetamol'),
    ('Calpol 250', 'Paracetamol', 'Syrup', '250 mg/5 ml', array['paracetamol', 'analgesic', 'antipyretic']::text[], 'OTC', 'fever child paediatric calpol 250 paracetamol'),
    ('Brufen', 'Ibuprofen', 'Tablet', '400 mg', array['nsaid', 'analgesic', 'antipyretic']::text[], 'H', 'pain fever inflammation brufen ibuprofen'),
    ('Voveran', 'Diclofenac', 'Tablet', '50 mg', array['nsaid', 'analgesic']::text[], 'H', 'pain joint back knee voveran diclofenac'),
    ('Zerodol-P', 'Aceclofenac + Paracetamol', 'Tablet', '100 mg + 325 mg', array['nsaid', 'paracetamol', 'analgesic']::text[], 'H', 'pain inflammation dental zerodol-p aceclofenac + paracetamol'),
    ('Ecosprin', 'Aspirin', 'Tablet', '75 mg', array['antiplatelet', 'nsaid']::text[], 'H', 'blood thinner heart clot ecosprin aspirin'),
    ('Suminat', 'Sumatriptan', 'Tablet', '50 mg', array['triptan']::text[], 'H', 'migraine headache suminat sumatriptan'),
    ('Mox', 'Amoxicillin', 'Capsule', '500 mg', array['penicillin', 'antibiotic']::text[], 'H', 'infection throat chest mox amoxicillin'),
    ('Augmentin 625', 'Amoxicillin + Clavulanic acid', 'Tablet', '500 mg + 125 mg', array['penicillin', 'antibiotic']::text[], 'H', 'infection chest throat dental augmentin 625 amoxicillin + clavulanic acid'),
    ('Azithral', 'Azithromycin', 'Tablet', '500 mg', array['macrolide', 'antibiotic']::text[], 'H', 'infection chest cough atypical azithral azithromycin'),
    ('Taxim-PH O', 'Cefixime', 'Tablet', '200 mg', array['cephalosporin', 'antibiotic']::text[], 'H', 'infection urine throat taxim-ph o cefixime'),
    ('Ciplox', 'Ciprofloxacin', 'Tablet', '500 mg', array['fluoroquinolone', 'antibiotic']::text[], 'H', 'infection urine diarrhoea ciplox ciprofloxacin'),
    ('Levoflox', 'Levofloxacin', 'Tablet', '500 mg', array['fluoroquinolone', 'antibiotic']::text[], 'H', 'infection pneumonia urine levoflox levofloxacin'),
    ('Doxt-SL', 'Doxycycline', 'Tablet', '100 mg', array['tetracycline', 'antibiotic']::text[], 'H1', 'infection acne scrub typhus doxt-sl doxycycline'),
    ('Flagyl', 'Metronidazole', 'Tablet', '400 mg', array['nitroimidazole', 'antibiotic']::text[], 'H', 'diarrhoea amoebic dental infection flagyl metronidazole'),
    ('Septran DS', 'Sulfamethoxazole + Trimethoprim', 'Tablet', '800 mg + 160 mg', array['sulfonamide', 'antibiotic']::text[], 'H', 'infection urine sulfa septran ds sulfamethoxazole + trimethoprim'),
    ('Dalacin', 'Clindamycin', 'Capsule', '300 mg', array['lincosamide', 'antibiotic']::text[], 'H', 'infection dental skin dalacin clindamycin'),
    ('Zentel', 'Albendazole', 'Tablet', '400 mg', array['anthelmintic']::text[], 'OTC', 'worm deworming zentel albendazole'),
    ('Pan 40', 'Pantoprazole', 'Tablet', '40 mg', array['ppi']::text[], 'H', 'acidity reflux gastritis pan 40 pantoprazole'),
    ('Omez', 'Omeprazole', 'Capsule', '20 mg', array['ppi']::text[], 'H', 'acidity reflux gastritis omez omeprazole'),
    ('Razo', 'Rabeprazole', 'Tablet', '20 mg', array['ppi']::text[], 'H', 'acidity reflux gastritis razo rabeprazole'),
    ('Emeset', 'Ondansetron', 'Tablet', '4 mg', array['antiemetic']::text[], 'H', 'vomiting nausea emeset ondansetron'),
    ('Domstal', 'Domperidone', 'Tablet', '10 mg', array['prokinetic']::text[], 'H', 'vomiting nausea bloating domstal domperidone'),
    ('Duphalac', 'Lactulose', 'Syrup', '10 g/15 ml', array['laxative']::text[], 'OTC', 'constipation duphalac lactulose'),
    ('Electral', 'Oral rehydration salts', 'Sachet', '20.5 g', array['ors']::text[], 'OTC', 'diarrhoea dehydration electral oral rehydration salts'),
    ('Mucolite', 'Ambroxol', 'Syrup', '30 mg/5 ml', array['mucolytic']::text[], 'OTC', 'cough phlegm chest mucolite ambroxol'),
    ('Alerid', 'Cetirizine', 'Tablet', '10 mg', array['antihistamine']::text[], 'OTC', 'allergy rhinitis itching alerid cetirizine'),
    ('Levocet', 'Levocetirizine', 'Tablet', '5 mg', array['antihistamine']::text[], 'H', 'allergy rhinitis itching levocet levocetirizine'),
    ('Allegra', 'Fexofenadine', 'Tablet', '120 mg', array['antihistamine']::text[], 'H', 'allergy urticaria allegra fexofenadine'),
    ('Montair-LC', 'Montelukast + Levocetirizine', 'Tablet', '10 mg + 5 mg', array['antihistamine', 'leukotriene']::text[], 'H', 'allergy asthma rhinitis montair-lc montelukast + levocetirizine'),
    ('Avil', 'Pheniramine', 'Tablet', '25 mg', array['antihistamine']::text[], 'H', 'allergy itching injection avil pheniramine'),
    ('Asthalin', 'Salbutamol', 'Inhaler', '100 mcg', array['saba']::text[], 'H', 'wheeze asthma breathless inhaler asthalin salbutamol'),
    ('Foracort 200', 'Budesonide + Formoterol', 'Inhaler', '200 mcg + 6 mcg', array['ics', 'laba']::text[], 'H', 'asthma inhaler controller foracort 200 budesonide + formoterol'),
    ('Budecort', 'Budesonide', 'Nebuliser', '0.5 mg/2 ml', array['ics']::text[], 'H', 'nebuliser asthma wheeze budecort budesonide'),
    ('Wysolone', 'Prednisolone', 'Tablet', '10 mg', array['corticosteroid']::text[], 'H', 'steroid inflammation asthma allergy wysolone prednisolone'),
    ('Dexona', 'Dexamethasone', 'Injection', '4 mg/ml', array['corticosteroid']::text[], 'H', 'steroid injection dexona dexamethasone'),
    ('Amlong', 'Amlodipine', 'Tablet', '5 mg', array['ccb']::text[], 'H', 'blood pressure hypertension amlong amlodipine'),
    ('Telma', 'Telmisartan', 'Tablet', '40 mg', array['arb']::text[], 'H', 'blood pressure hypertension telma telmisartan'),
    ('Envas', 'Enalapril', 'Tablet', '5 mg', array['acei']::text[], 'H', 'blood pressure hypertension heart envas enalapril'),
    ('Metolar-XR', 'Metoprolol', 'Tablet', '50 mg', array['beta_blocker']::text[], 'H', 'blood pressure heart rate angina metolar-xr metoprolol'),
    ('Atorva', 'Atorvastatin', 'Tablet', '10 mg', array['statin']::text[], 'H', 'cholesterol lipid atorva atorvastatin'),
    ('Rosuvas', 'Rosuvastatin', 'Tablet', '10 mg', array['statin']::text[], 'H', 'cholesterol lipid rosuvas rosuvastatin'),
    ('Clopilet', 'Clopidogrel', 'Tablet', '75 mg', array['antiplatelet']::text[], 'H', 'blood thinner clot stent clopilet clopidogrel'),
    ('Warf', 'Warfarin', 'Tablet', '5 mg', array['anticoagulant']::text[], 'H', 'blood thinner clot anticoagulant warf warfarin'),
    ('Glycomet', 'Metformin', 'Tablet', '500 mg', array['biguanide']::text[], 'H', 'diabetes sugar glycomet metformin'),
    ('Amaryl', 'Glimepiride', 'Tablet', '2 mg', array['sulfonylurea']::text[], 'H', 'diabetes sugar amaryl glimepiride'),
    ('Januvia', 'Sitagliptin', 'Tablet', '100 mg', array['gliptin']::text[], 'H', 'diabetes sugar januvia sitagliptin'),
    ('Thyronorm', 'Levothyroxine', 'Tablet', '50 mcg', array['thyroid', 'levothyroxine']::text[], 'H', 'thyroid hypothyroid thyronorm levothyroxine'),
    ('Gabapin', 'Gabapentin', 'Capsule', '300 mg', array['gabapentinoid']::text[], 'H', 'nerve pain neuropathy gabapin gabapentin'),
    ('Pregeb', 'Pregabalin', 'Capsule', '75 mg', array['gabapentinoid']::text[], 'H', 'nerve pain neuropathy pregeb pregabalin'),
    ('Amitril', 'Amitriptyline', 'Tablet', '10 mg', array['tca']::text[], 'H', 'nerve pain sleep migraine prophylaxis amitril amitriptyline'),
    ('Uprise D3 60K', 'Cholecalciferol', 'Sachet', '60000 IU', array['vitamin_d']::text[], 'OTC', 'vitamin d deficiency bone uprise d3 60k cholecalciferol'),
    ('Shelcal 500', 'Calcium + Vitamin D3', 'Tablet', '500 mg + 250 IU', array['calcium']::text[], 'OTC', 'calcium bone shelcal 500 calcium + vitamin d3'),
    ('Autrin', 'Ferrous fumarate + Folic acid', 'Tablet', '100 mg + 1.5 mg', array['iron']::text[], 'OTC', 'iron anaemia haemoglobin autrin ferrous fumarate + folic acid'),
    ('Nurokind', 'Methylcobalamin', 'Tablet', '1500 mcg', array['vitamin_b12']::text[], 'OTC', 'b12 nerve vitamin nurokind methylcobalamin'),
    ('Candid-B', 'Clotrimazole + Beclomethasone', 'Cream', '1% + 0.025%', array['antifungal', 'corticosteroid']::text[], 'H', 'fungal ringworm itch cream candid-b clotrimazole + beclomethasone'),
    ('T-Bact', 'Mupirocin', 'Ointment', '2%', array['antibiotic']::text[], 'H', 'skin infection wound ointment t-bact mupirocin'),
    ('Ciplox Eye Drops', 'Ciprofloxacin', 'Drops', '0.3%', array['fluoroquinolone', 'antibiotic']::text[], 'H', 'eye infection conjunctivitis ciplox eye drops ciprofloxacin')
  on conflict do nothing;

  insert into public.schema_migrations (version, name, app_version, summary)
  values (14, 'drug-directory', '1.14.0',
          'medicines table (brand, composition, form, strength, schedule), pg_trgm GiST indexes, search_medicine_brands() for signed-in seats, 59 starter rows')
  on conflict (version) do nothing;

  update public.app_meta
     set schema_version = 14, applied_at = now(), notes = 'drug directory: brand to composition, typo-tolerant search'
   where schema_version < 14;
end $migration$;

-- =============================================================================
-- §15 · DRUG SEARCH AT 240,000 ROWS                migration 15 · app v1.14.1
--
-- Schema 14 shipped the directory and a search for it, tested against the 59
-- brands that ship in the app. Then the real Indian Medicine Dataset went in:
-- 253,973 rows, 242,178 importable brands. Every query still answered —
-- correctly, but at half a second, because schema 14's function ORs a trigram
-- similarity into its WHERE clause and Postgres cannot use an index for that:
-- it read all 242,238 rows and scored each one.
--
-- Measuring also turned up a wrong answer, which matters more than the clock:
-- for "augmentn", "Augmentox" outranked "Augmentin 625". Both share the same
-- seven trigrams with the query, so both score 0.737 — and the shorter brand
-- won the tie. A doctor typing with a patient in the chair would have read the
-- wrong drug. Edit distance says what a chemist would: "augmentn" is one
-- deletion from "Augmentin" and two keystrokes from "Augmentox".
--
-- What changes
--   1. The candidate query becomes a UNION of index-usable branches — brand
--      prefix, brand contains, first-word fuzzy, first-molecule fuzzy — so the
--      planner only ranks rows the indexes already found.
--   2. GIN replaces GiST on the trigram indexes. This table is written by an
--      import job and read by every prescription; GIN is ~10x faster to query
--      and is the right trade when writes are rare and batched.
--   3. drug_edit_distance() breaks trigram ties, so a one-keystroke typo beats a
--      two-keystroke near-miss whatever their letters look like.
--   4. The function keeps its signature and its invoker rights: the app does not
--      change, and RLS still applies.
--
-- Measured on a scratch Postgres 17 holding all 242,238 rows (see
-- docs/DRUG-DIRECTORY.md for the table): "augmentn" 2.8 ms, "crocn" 1.8 ms,
-- "pantocid" 10.7 ms, "paracetamol" 18.8 ms, and the worst case in the test
-- set — a three-letter "cef" that legitimately matches 4,831 brands — 88 ms.
-- Schema 14 answered the same queries in 435–563 ms.
-- =============================================================================
do $migration$
declare
  v_trgm boolean := false;
begin
  if public.app_schema_version() >= 15 then
    raise notice 'schema 15 (drug search ranking) already applied - skipping';
    return;
  end if;
  raise notice 'applying schema 15 (drug search: index-usable candidates, edit distance)';

  begin
    create extension if not exists pg_trgm;
    v_trgm := true;
  exception when others then
    raise notice 'pg_trgm is unavailable (%) - the prefix search stays as it is', sqlerrm;
  end;

  -- Edit distance settles what trigram similarity cannot. Small, immutable, and
  -- capped: it is called once per candidate, never once per row in the table.
  execute $q$
    create or replace function public.drug_edit_distance(a text, b text, max_distance integer default 3)
    returns integer language plpgsql immutable parallel safe as $fn$
    declare
      s text := lower(coalesce(a, ''));
      t text := lower(coalesce(b, ''));
      la integer; lb integer; i integer; j integer; best integer; cost integer;
      prev integer[]; cur integer[];
    begin
      if s = t then return 0; end if;
      la := char_length(s); lb := char_length(t);
      if la = 0 then return lb; end if;
      if lb = 0 then return la; end if;
      if abs(la - lb) > max_distance then return max_distance + 1; end if;
      prev := array(select generate_series(0, lb));
      for i in 1..la loop
        cur := array[i];
        best := i;
        for j in 1..lb loop
          cost := case when substr(s, i, 1) = substr(t, j, 1) then 0 else 1 end;
          cur := cur || least(prev[j + 1] + 1, cur[j] + 1, prev[j] + cost);
          if cur[j + 1] < best then best := cur[j + 1]; end if;
        end loop;
        if best > max_distance then return max_distance + 1; end if;
        prev := cur;
      end loop;
      return prev[lb + 1];
    end $fn$
  $q$;

  execute $q$comment on function public.drug_edit_distance(text, text, integer) is
    'Capped Levenshtein distance: how many keystrokes separate two drug names. Breaks trigram ties in search_medicine_brands().'$q$;

  if v_trgm then
    -- The GiST pair from schema 14 is superseded: same columns, different access
    -- method, and keeping both would cost 62 MB and slow every import down.
    execute $q$drop index if exists public.medicines_brand_trgm$q$;
    execute $q$drop index if exists public.medicines_composition_trgm$q$;
    -- Queries arrive lowercased, so the indexes are on lower(): a trigram index
    -- on raw text would never be used by them.
    execute $q$create index if not exists medicines_brand_gin on public.medicines using gin (lower(brand_name) gin_trgm_ops)$q$;
    execute $q$create index if not exists medicines_brandword_gin on public.medicines using gin (split_part(lower(brand_name), ' ', 1) gin_trgm_ops)$q$;
    execute $q$create index if not exists medicines_molecule_gin on public.medicines using gin (split_part(lower(composition), ' + ', 1) gin_trgm_ops)$q$;
    -- A half-typed molecule ("para", "amox") is a prefix, not a typo: similarity
    -- between "paracetamol" and "para" is 0.25, under any sane fuzzy threshold,
    -- so it needs its own index or the branch never fires.
    execute $q$create index if not exists medicines_composition_prefix on public.medicines (lower(composition) text_pattern_ops)$q$;

    -- The function the prescription field calls. Same name, same signature, same
    -- invoker rights as schema 14: only the way it looks for candidates changes.
    execute $q$
      create or replace function public.search_medicine_brands(p_term text, p_limit integer default 8)
      returns table (
        id uuid, brand_name text, composition text, form text, strength text,
        manufacturer text, schedule text, classes text[], score real
      )
      language sql stable security invoker set search_path = public, extensions
      set pg_trgm.similarity_threshold = '0.4'
      as $fn$
        with q as (select btrim(lower(coalesce(p_term, ''))) as term),
        t as (
          -- wide: long enough to fuzz; mol: long enough to mean a molecule.
          -- Three letters of a molecule ("cef") match a dozen different drugs,
          -- so the molecule branches wait until the term is four long.
          select term, translate(term, ' ', '%') as pat,
                 char_length(term) >= 3 as wide, char_length(term) >= 4 as mol
            from q where char_length(term) >= 2
        ),
        -- Every branch below can be answered from an index. That is the whole
        -- difference from schema 14: the planner collects a few hundred rows
        -- instead of scoring two hundred and forty thousand.
        cand as (
          select m.* from public.medicines m, t where lower(m.brand_name) like t.pat || '%'
          union
          select m.* from public.medicines m, t
           where t.wide and lower(m.brand_name) like '%' || t.pat || '%'
          union
          select m.* from public.medicines m, t where t.mol and lower(m.composition) like t.pat || '%'
          union
          select m.* from public.medicines m, t
           where t.wide and split_part(lower(m.brand_name), ' ', 1) % t.term
          union
          select m.* from public.medicines m, t
           where t.mol and split_part(lower(m.composition), ' + ', 1) % t.term
        ),
        tiered as (
          select c.id, c.brand_name, c.composition, c.form, c.strength, c.manufacturer,
                 c.schedule, c.classes, t.term,
            (case
               when lower(c.brand_name) = t.term then 1.00
               when lower(c.brand_name) like t.pat || '%' then 0.95
               when lower(c.brand_name) like '% ' || t.pat || '%' then 0.88
               when lower(c.composition) = t.term then 0.85
               when lower(c.composition) like t.pat || '%' then 0.82
               when lower(c.composition) like '%' || t.pat || '%' then 0.72
             end)::real as tier
          from cand c, t
        )
        select id, brand_name, composition, form, strength, manufacturer, schedule, classes,
          coalesce(tier,
            least(0.99, greatest(
              similarity(lower(brand_name), term),
              similarity(split_part(lower(brand_name), ' ', 1), term),
              (case public.drug_edit_distance(term, split_part(lower(brand_name), ' ', 1), 2)
                 when 1 then similarity(split_part(lower(brand_name), ' ', 1), term) + 0.15
                 when 2 then similarity(split_part(lower(brand_name), ' ', 1), term) + 0.06
                 else 0::real
               end),
              similarity(lower(composition), term) * 0.92
            )))::real as score
        from tiered
        order by score desc, brand_name asc
        limit greatest(1, least(coalesce(p_limit, 8), 25));
      $fn$
    $q$;
  else
    -- No pg_trgm: same tiers, minus the two fuzzy branches. The browser still
    -- fuzzes its own list, and typing the start of a brand still works.
    execute $q$
      create or replace function public.search_medicine_brands(p_term text, p_limit integer default 8)
      returns table (
        id uuid, brand_name text, composition text, form text, strength text,
        manufacturer text, schedule text, classes text[], score real
      )
      language sql stable security invoker set search_path = public
      as $fn$
        with q as (select btrim(lower(coalesce(p_term, ''))) as term),
        t as (
          select term, translate(term, ' ', '%') as pat, char_length(term) >= 3 as wide
            from q where char_length(term) >= 2
        ),
        cand as (
          select m.* from public.medicines m, t where lower(m.brand_name) like t.pat || '%'
          union
          select m.* from public.medicines m, t
           where t.wide and lower(m.brand_name) like '%' || t.pat || '%'
          union
          select m.* from public.medicines m, t
           where t.wide and lower(m.composition) like '%' || t.pat || '%'
        )
        select c.id, c.brand_name, c.composition, c.form, c.strength, c.manufacturer,
               c.schedule, c.classes,
          (case
             when lower(c.brand_name) = t.term then 1.00
             when lower(c.brand_name) like t.pat || '%' then 0.95
             when lower(c.brand_name) like '% ' || t.pat || '%' then 0.88
             when lower(c.composition) = t.term then 0.85
             when lower(c.composition) like t.pat || '%' then 0.82
             else 0.72
           end)::real as score
        from cand c, t
        order by score desc, c.brand_name asc
        limit greatest(1, least(coalesce(p_limit, 8), 25));
      $fn$
    $q$;
  end if;

  begin
    execute $q$grant execute on function public.search_medicine_brands(text, integer) to authenticated$q$;
  exception when others then
    raise notice 'grant on search_medicine_brands skipped (%)', sqlerrm;
  end;

  execute $q$analyze public.medicines$q$;

  insert into public.schema_migrations (version, name, app_version, summary)
  values (15, 'drug-search-rank', '1.14.1',
          'search_medicine_brands() collects candidates from index-usable branches, GIN trigram indexes replace GiST, drug_edit_distance() breaks typo ties')
  on conflict (version) do nothing;

  update public.app_meta
     set schema_version = 15, applied_at = now(),
         notes = 'drug search at directory scale: index-usable candidates, edit-distance tie-break'
   where schema_version < 15;
end $migration$;

-- =============================================================================
-- §16 · INVESTIGATIONS ADVISED                     migration 16 · app v1.16.0
--
-- A prescription in India is judged against a format: prescriber details with
-- the State Medical Council registration number, the patient's name, age, sex
-- and address, the drug in generic form with dose, frequency, duration and the
-- quantity dispensed, the clinical findings that justified it, and the advice —
-- including the investigations the doctor wants done next.
--
-- Everything on that list except one was already stored. The missing one was the
-- investigations: "CBC, HbA1c after 3 months" lived in the free-text advice, so
-- it could not be listed, ticked off at the next visit, or printed under its own
-- heading. This adds the column that holds them.
--
-- Additive and idempotent: an older database gains one nullable-free column with
-- a default, and nothing else changes. A database already at 16 skips the block.
-- =============================================================================
do $migration$
begin
  if public.app_schema_version() >= 16 then
    raise notice 'schema 16 (investigations advised) already applied - skipping';
    return;
  end if;
  raise notice 'applying schema 16 (investigations advised, as a list on the consultation)';

  execute $q$
    alter table public.consultations
      add column if not exists investigations text[] not null default '{}'
  $q$;

  -- A consultation note is not a lab report: the list is short by design. The
  -- guard is on the joined length so a pasted report cannot arrive here.
  execute $q$
    do $guard$
    begin
      if not exists (
        select 1 from pg_constraint
         where conrelid = 'public.consultations'::regclass
           and conname = 'consultations_investigations_len'
      ) then
        alter table public.consultations
          add constraint consultations_investigations_len
          check (char_length(array_to_string(investigations, ', ')) <= 1000);
      end if;
    end $guard$
  $q$;

  execute $q$comment on column public.consultations.investigations is
    'Tests advised at this visit (CBC, HbA1c, X-ray chest). Printed under their own heading on the prescription.'$q$;

  insert into public.schema_migrations (version, name, app_version, summary)
  values (16, 'investigations', '1.16.0',
          'consultations.investigations: the tests advised at the visit, printed on the slip and carried to the next one')
  on conflict (version) do nothing;

  update public.app_meta
     set schema_version = 16, applied_at = now(),
         notes = 'investigations advised: a list on the consultation, a heading on the prescription'
   where schema_version < 16;
end $migration$;

-- =============================================================================
-- §17 · THE AUDIT FIXES                              migration 17 · app v1.19.1
--
-- Five findings from the first full security audit run (see
-- `security-audit-skill/myclinic/run-1/`), fixed where they belong — in the
-- database, at the last trusted decision point.
--
--   1. The public booking reference was obtainable with nothing but a phone
--      number: public_book() handed the existing booking's reference (and its
--      time, in an error message) to whoever named that number and guessed the
--      slot. The reference cancels the appointment, so that was an
--      unauthenticated takeover. Now a booking's reference is returned only to
--      the device that created it (a client id it supplies and we store), and
--      everyone else learns only that a booking exists.
--
--   2. The tenant could write its own entitlement: change_plan() switched a
--      clinic to 'active', renew_subscription() extended it for 36 months with
--      an empty reference, set_license_status() was the operator's switch handed
--      to the customer, and start_trial() could be restarted after expiry. There
--      is now one door — renew_subscription() with a reference it records — and
--      the operator switch is service_role only.
--
--   3. Two sequence helpers were security definer with no membership check, so
--      any signed-in user could read another clinic's token and invoice counters.
--
--   4. A row could name another clinic's patient: the write policies checked the
--      row's clinic and never the patient's. Same-clinic is now a condition of
--      the insert.
--
-- Additive and idempotent: functions are replaced, four policies are replaced,
-- one table is added, and a database already at 17 skips the block.
-- =============================================================================
do $migration$
begin
  if public.app_schema_version() >= 17 then
    raise notice 'schema 17 (audit fixes) already applied - skipping';
    return;
  end if;
  raise notice 'applying schema 17 (booking reference, entitlement, counters, cross-clinic writes)';

  -- ------------------------------------------------------- 1. the booking reference
  -- A new signature (p_client), so the old one has to go; grants are re-issued
  -- below because dropping a function drops its privileges with it.
  execute $q$drop function if exists public.public_book(text, uuid, date, time, text, text, text)$q$;

  execute $q$
  create or replace function public.public_book(
    p_slug text,
    p_doctor uuid,
    p_date date,
    p_time time,
    p_name text,
    p_phone text,
    p_reason text default '',
    p_client uuid default null)
  returns jsonb language plpgsql security definer set search_path = public as $fn$
  declare
    alphabet constant text := 'ACDEFGHJKLMNPQRTUVWXY2346789';
    c public.clinics;
    d public.staff;
    pat public.patients;
    appt public.appointments;
    existing public.appointments;
    digits text := regexp_replace(coalesce(p_phone, ''), '[^0-9]', '', 'g');
    clean_name text := btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g'));
    ref text := 'BK-';
    patient_code text;
    seq bigint;
    i integer;
    recent integer;
    v_hours jsonb;
    v_shut text;
  begin
    select * into c from public.clinics where slug = lower(btrim(p_slug));
    if not found or not c.booking_enabled then
      raise exception 'booking:closed' using errcode = 'P0001';
    end if;

    select * into d from public.staff
     where id = p_doctor and clinic_id = c.id and active and role in ('owner', 'doctor');
    if not found then
      raise exception 'booking:doctor' using errcode = 'P0001';
    end if;

    if char_length(clean_name) < 2 or char_length(clean_name) > 80 then
      raise exception 'booking:name' using errcode = 'P0001';
    end if;
    if char_length(digits) not in (10, 11, 12) then
      raise exception 'booking:phone' using errcode = 'P0001';
    end if;
    if p_date < current_date or p_date > current_date + c.booking_horizon_days then
      raise exception 'booking:date' using errcode = 'P0001';
    end if;

    v_shut := public.closed_on(c.closed_weekdays, c.closed_dates, p_date);
    if v_shut is not null then
      raise exception 'booking:dayoff' using errcode = 'P0001';
    end if;
    v_shut := public.closed_on(d.closed_weekdays, d.closed_dates, p_date);
    if v_shut is not null then
      raise exception 'booking:leave' using errcode = 'P0001';
    end if;

    v_hours := public.sessions_or(d.sessions, d.day_start, d.day_end);
    if not public.sessions_has_slot(v_hours, p_time, d.slot_minutes) then
      raise exception 'booking:slot' using errcode = 'P0001';
    end if;
    if p_date = current_date and p_time < localtime + interval '30 minutes' then
      raise exception 'booking:past' using errcode = 'P0001';
    end if;

    perform pg_advisory_xact_lock(hashtextextended(d.id::text || ':' || p_date::text, 0));

    -- Already booked with this doctor that day? The device that made the booking
    -- may collect its reference again (a retried submit); anyone else learns only
    -- that a booking exists — no time, no reference. Handing the reference to a
    -- caller who merely knows the phone number made the phone a credential.
    select a.* into existing
      from public.appointments a
      join public.patients p on p.id = a.patient_id
     where a.doctor_id = d.id and a.scheduled_on = p_date and a.status = 'booked'
       and p.clinic_id = c.id and regexp_replace(p.phone, '[^0-9]', '', 'g') = digits
     order by a.scheduled_at
     limit 1;
    if found then
      if p_client is not null
         and existing.client_id is not null
         and existing.client_id = p_client
         and existing.booking_ref is not null then
        return jsonb_build_object(
          'ref', existing.booking_ref, 'iso', existing.scheduled_on,
          'at', to_char(existing.scheduled_at, 'HH24:MI'),
          'doctor', d.full_name, 'clinic', c.name,
          'minutes', existing.duration_minutes, 'duplicate', true);
      end if;
      raise exception 'booking:already' using errcode = 'P0001';
    end if;

    -- Flood guards: a phone gets three online bookings a day, a clinic forty an
    -- hour. Both are far above real use and cheap enough to count.
    select count(*) into recent
      from public.appointments a
      join public.patients p on p.id = a.patient_id
     where p.clinic_id = c.id and a.source = 'online'
       and regexp_replace(p.phone, '[^0-9]', '', 'g') = digits
       and a.created_at::date = current_date;
    if recent >= 3 then
      raise exception 'booking:toomany' using errcode = 'P0001';
    end if;

    select count(*) into recent
      from public.appointments a
     where a.clinic_id = c.id and a.source = 'online'
       and a.created_at > now() - interval '1 hour';
    if recent >= 40 then
      raise exception 'booking:busy' using errcode = 'P0001';
    end if;

    if exists (select 1 from public.appointments a
                where a.doctor_id = d.id and a.scheduled_on = p_date
                  and a.status <> 'cancelled'
                  and a.scheduled_at < p_time + make_interval(mins => d.slot_minutes)
                  and a.scheduled_at + make_interval(mins => a.duration_minutes) > p_time) then
      raise exception 'booking:slot_taken' using errcode = 'P0001';
    end if;

    perform pg_advisory_xact_lock(hashtextextended('patient:' || c.id::text, 0));
    select * into pat from public.patients p
     where p.clinic_id = c.id and regexp_replace(p.phone, '[^0-9]', '', 'g') = digits
     order by p.created_at
     limit 1;

    if not found then
      select coalesce(max(nullif(regexp_replace(p.code, '[^0-9]', '', 'g'), '')::bigint), 0) + 1
        into seq
        from public.patients p
       where p.clinic_id = c.id and p.code ~ '^PT-[0-9]+$';
      patient_code := 'PT-' || lpad(coalesce(seq, 1)::text, 5, '0');
      insert into public.patients (clinic_id, code, full_name, phone, notes)
      values (c.id, patient_code, clean_name, btrim(p_phone), 'Registered from the online booking page.')
      returning * into pat;
    end if;

    for i in 1..6 loop
      ref := ref || substr(alphabet, 1 + floor(random() * char_length(alphabet))::int, 1);
    end loop;

    begin
      insert into public.appointments
        (clinic_id, patient_id, doctor_id, scheduled_on, scheduled_at, duration_minutes,
         kind, status, reason, source, booking_ref, client_id)
      values
        (c.id, pat.id, d.id, p_date, p_time, d.slot_minutes,
         'New consultation', 'booked', left(coalesce(p_reason, ''), 120), 'online', ref, p_client)
      returning * into appt;
    exception when unique_violation then
      raise exception 'booking:slot_taken' using errcode = 'P0001';
    end;

    return jsonb_build_object(
      'ref', appt.booking_ref, 'iso', appt.scheduled_on,
      'at', to_char(appt.scheduled_at, 'HH24:MI'),
      'doctor', d.full_name, 'clinic', c.name,
      'minutes', appt.duration_minutes, 'duplicate', false);
  end $fn$
  $q$;

  execute $q$revoke all on function public.public_book(text, uuid, date, time, text, text, text, uuid) from public$q$;
  execute $q$grant execute on function public.public_book(text, uuid, date, time, text, text, text, uuid) to anon, authenticated$q$;

  -- The reference is a credential, so the lookup that spends it should at least
  -- not be free to hammer: one clinic-scoped booking per reference, no sets.
  execute $q$
  comment on column public.appointments.client_id is
    'Offline-generated id. For an online booking it is also the proof that the caller is the device that made it.'
  $q$;

  -- --------------------------------------------- 2. counters need a membership
  execute $q$
  create or replace function public.next_token_no(p_doctor uuid, p_on date default current_date)
  returns integer language plpgsql stable security definer set search_path = public as $fn$
  declare v_clinic uuid;
  begin
    select clinic_id into v_clinic from public.staff where id = p_doctor;
    if v_clinic is null or not public.is_clinic_staff(v_clinic) then
      raise exception 'not a member of this clinic' using errcode = '42501';
    end if;
    return (select coalesce(max(token_no), 0) + 1 from public.appointments
             where doctor_id = p_doctor and scheduled_on = p_on);
  end $fn$
  $q$;

  execute $q$
  create or replace function public.next_invoice_number(p_clinic uuid, p_prefix text)
  returns text language plpgsql stable security definer set search_path = public as $fn$
  declare n bigint;
  begin
    if not public.has_role(p_clinic, array['owner','doctor','frontdesk']) then
      raise exception 'not a member of this clinic' using errcode = '42501';
    end if;
    select count(*) + 1 into n from public.invoices where clinic_id = p_clinic;
    return p_prefix || '/2526/' || lpad(n::text, 4, '0');
  end $fn$
  $q$;

  -- --------------------------------------- 3. a row's patient is in the row's clinic
  execute $q$drop policy if exists appointments_write on public.appointments$q$;
  execute $q$
  create policy appointments_write on public.appointments for insert to authenticated
    with check (
      public.has_role(clinic_id, array['owner','doctor','frontdesk'])
      and exists (select 1 from public.patients p
                   where p.id = patient_id and p.clinic_id = appointments.clinic_id)
      and exists (select 1 from public.staff sd
                   where sd.id = doctor_id and sd.clinic_id = appointments.clinic_id)
    )
  $q$;

  execute $q$drop policy if exists consultations_write on public.consultations$q$;
  execute $q$
  create policy consultations_write on public.consultations for insert to authenticated
    with check (
      public.has_role(clinic_id, array['owner','doctor'])
      and exists (select 1 from public.patients p
                   where p.id = patient_id and p.clinic_id = consultations.clinic_id)
      and exists (select 1 from public.staff sd
                   where sd.id = doctor_id and sd.clinic_id = consultations.clinic_id)
    )
  $q$;

  execute $q$drop policy if exists invoices_write on public.invoices$q$;
  execute $q$
  create policy invoices_write on public.invoices for insert to authenticated
    with check (
      public.has_role(clinic_id, array['owner','frontdesk'])
      and exists (select 1 from public.patients p
                   where p.id = patient_id and p.clinic_id = invoices.clinic_id)
      and (doctor_id is null or exists (select 1 from public.staff sd
                                         where sd.id = doctor_id and sd.clinic_id = invoices.clinic_id))
    )
  $q$;

  -- The update policies get the same treatment: re-pointing a row at another
  -- clinic's patient is the same defect with an extra step.
  execute $q$drop policy if exists appointments_update on public.appointments$q$;
  execute $q$
  create policy appointments_update on public.appointments for update to authenticated
    using (public.has_role(clinic_id, array['owner','doctor','frontdesk']))
    with check (
      public.has_role(clinic_id, array['owner','doctor','frontdesk'])
      and exists (select 1 from public.patients p
                   where p.id = patient_id and p.clinic_id = appointments.clinic_id)
    )
  $q$;

  execute $q$drop policy if exists consultations_update on public.consultations$q$;
  execute $q$
  create policy consultations_update on public.consultations for update to authenticated
    using (public.has_role(clinic_id, array['owner','doctor']))
    with check (
      public.has_role(clinic_id, array['owner','doctor'])
      and exists (select 1 from public.patients p
                   where p.id = patient_id and p.clinic_id = consultations.clinic_id)
    )
  $q$;

  -- ------------------------------------------------- 4. one door to a paid state
  -- The collection log: who claimed a payment, for what reference, for how long.
  -- The operator reconciles it against the bank and can revert; the tenant can
  -- read its own rows and write none.
  execute $q$
  create table if not exists public.license_events (
    id uuid primary key default gen_random_uuid(),
    clinic_id uuid not null references public.clinics(id) on delete cascade,
    actor uuid references auth.users(id) on delete set null,
    kind text not null check (kind in ('renew','plan','trial','status')),
    plan text not null default '',
    months integer,
    reference text not null default '' check (char_length(reference) <= 120),
    amount_paise bigint,
    note text not null default '' check (char_length(note) <= 400),
    created_at timestamptz not null default now()
  )
  $q$;
  execute $q$create index if not exists license_events_clinic_idx on public.license_events(clinic_id, created_at desc)$q$;
  execute $q$alter table public.license_events enable row level security$q$;
  execute $q$drop policy if exists license_events_read on public.license_events$q$;
  execute $q$
  create policy license_events_read on public.license_events for select to authenticated
    using (public.is_clinic_owner(clinic_id))
  $q$;

  -- The operator switch is not the customer's to flip.
  execute $q$revoke all on function public.set_license_status(uuid, text) from public, authenticated$q$;
  execute $q$grant execute on function public.set_license_status(uuid, text) to service_role$q$;

  -- A plan change is a plan change, not a payment. It updates what is being sold
  -- and when it renews, and leaves the entitlement exactly as it was.
  execute $q$
  create or replace function public.change_plan(
    p_clinic uuid,
    p_plan text,
    p_interval text default 'monthly',
    p_billing jsonb default '{}'::jsonb
  ) returns jsonb language plpgsql security definer set search_path = public as $fn$
  declare
    v_doctors integer;
    v_frontdesk integer;
    v_limit integer;
  begin
    if not public.is_clinic_owner(p_clinic) then
      raise exception 'only a clinic owner can change the subscription' using errcode = '42501';
    end if;
    if p_plan not in ('solo','growth','chain') then
      raise exception 'unknown plan %', p_plan using errcode = '22023';
    end if;
    if p_interval not in ('monthly','yearly') then
      raise exception 'interval must be monthly or yearly' using errcode = '22023';
    end if;

    select count(*) filter (where role in ('owner','doctor')), count(*) filter (where role = 'frontdesk')
      into v_doctors, v_frontdesk from public.staff where clinic_id = p_clinic and active;

    v_limit := public.plan_seat_limit(p_plan, 'doctors');
    if v_limit is not null and v_doctors > v_limit then
      raise exception 'this clinic has % doctors; the % plan allows %', v_doctors, p_plan, v_limit
        using errcode = '53400';
    end if;
    v_limit := public.plan_seat_limit(p_plan, 'frontdesk');
    if v_limit is not null and v_frontdesk > v_limit then
      raise exception 'this clinic has % front-desk seats; the % plan allows %', v_frontdesk, p_plan, v_limit
        using errcode = '53400';
    end if;

    -- A clinic that has no subscription row yet (created before licensing) gets
    -- one from license_state's own defaults, and keeps whatever status that is.
    insert into public.clinic_subscriptions (clinic_id) values (p_clinic)
    on conflict (clinic_id) do nothing;

    update public.clinic_subscriptions s set
      plan = p_plan,
      interval = p_interval,
      billing_name  = coalesce(nullif(p_billing->>'name',''),  s.billing_name),
      billing_email = coalesce(nullif(p_billing->>'email',''), s.billing_email),
      billing_phone = coalesce(nullif(p_billing->>'phone',''), s.billing_phone),
      billing_gstin = coalesce(nullif(p_billing->>'gstin',''), s.billing_gstin),
      collection_ref = coalesce(nullif(p_billing->>'collection_ref',''), s.collection_ref),
      notes = coalesce(nullif(p_billing->>'notes',''), s.notes)
    where s.clinic_id = p_clinic;

    insert into public.license_events (clinic_id, actor, kind, plan, note)
    values (p_clinic, auth.uid(), 'plan', p_plan, coalesce(p_billing->>'notes',''));

    return public.license_state(p_clinic);
  end $fn$
  $q$;

  -- Renewal is the one door: a collection reference is required, the term is
  -- capped at a year, and the claim is written down where the operator can see
  -- it. A clinic that has not paid cannot move itself into a paid state.
  execute $q$
  create or replace function public.renew_subscription(
    p_clinic uuid,
    p_reference text default '',
    p_months integer default null
  ) returns jsonb language plpgsql security definer set search_path = public as $fn$
  declare s public.clinic_subscriptions; v_from timestamptz; v_add interval; v_months integer;
  begin
    if not public.is_clinic_owner(p_clinic) then
      raise exception 'only a clinic owner can change the subscription' using errcode = '42501';
    end if;
    if char_length(btrim(coalesce(p_reference, ''))) < 4 then
      raise exception 'a collection reference is required (UPI UTR, receipt number or bank reference)'
        using errcode = '22023';
    end if;

    select * into s from public.clinic_subscriptions where clinic_id = p_clinic;
    if not found then raise exception 'no subscription for this clinic' using errcode = '02000'; end if;

    v_months := coalesce(p_months, case when s.interval = 'yearly' then 12 else 1 end);
    if v_months < 1 or v_months > 12 then
      raise exception 'months must be between 1 and 12' using errcode = '22023';
    end if;

    v_from := greatest(coalesce(s.current_period_end, now()), now());
    v_add := make_interval(months => v_months);

    update public.clinic_subscriptions
       set status = 'active',
           current_period_start = coalesce(current_period_start, now()),
           current_period_end = v_from + v_add,
           collection_ref = btrim(p_reference)
     where clinic_id = p_clinic;

    insert into public.license_events (clinic_id, actor, kind, plan, months, reference)
    values (p_clinic, auth.uid(), 'renew', s.plan, v_months, btrim(p_reference));

    return public.license_state(p_clinic);
  end $fn$
  $q$;

  -- A free trial is a one-time thing. It used to be restartable the moment the
  -- old one lapsed, which made the trial a permanent free plan.
  execute $q$
  create or replace function public.start_trial(p_clinic uuid)
  returns jsonb language plpgsql security definer set search_path = public as $fn$
  declare s public.clinic_subscriptions;
  begin
    if not public.is_clinic_owner(p_clinic) then
      raise exception 'only a clinic owner can change the subscription' using errcode = '42501';
    end if;

    select * into s from public.clinic_subscriptions where clinic_id = p_clinic;

    if found and s.status = 'trial' and s.trial_ends_at > now() then
      return public.license_state(p_clinic);          -- already running: idempotent
    end if;
    if found and s.trial_started_at is not null then
      raise exception 'a trial has already been used for this clinic' using errcode = '53400';
    end if;

    insert into public.clinic_subscriptions (clinic_id, plan, status, trial_started_at, trial_ends_at)
    values (p_clinic, 'growth', 'trial', now(), now() + interval '14 days')
    on conflict (clinic_id) do update
      set plan = 'growth', status = 'trial',
          trial_started_at = coalesce(public.clinic_subscriptions.trial_started_at, now()),
          trial_ends_at = now() + interval '14 days';

    insert into public.license_events (clinic_id, actor, kind, plan, months)
    values (p_clinic, auth.uid(), 'trial', 'growth', 0);

    return public.license_state(p_clinic);
  end $fn$
  $q$;

  insert into public.schema_migrations (version, name, app_version, summary)
  values (17, 'audit-1-fixes', '1.19.1',
          'booking reference only for the device that made it; one door to a paid state with a collection log; membership checks on the counter helpers; same-clinic patient on every clinical write')
  on conflict (version) do nothing;

  update public.app_meta
     set schema_version = 17, applied_at = now(),
         notes = 'audit run 1 fixes: booking reference disclosure, entitlement self-grant, counter helpers, cross-clinic writes'
   where schema_version < 17;
end $migration$;

-- =============================================================================
-- §18 · THE LICENCE AUTHORITY                        migration 18 · app v1.20.0
--
-- A clinic's subscription can now be owned by an external authority instead of
-- the clinic's own database. `myClinicLicenseAuthority` issues a short-lived
-- RS256 capability JWT (7 days) from its Supabase Edge Function; the clinic's
-- Supabase project verifies that token and records the verdict here.
--
-- What changes, and why it is a schema migration rather than a client feature:
--
--   1. `clinic_subscriptions` remembers the authority's verdict — which
--      subscription, which tier, which hardware/origin fingerprint, when the
--      token expires and when we last heard from the authority.
--
--   2. `apply_authority_license()` is the *only* way that verdict is written.
--      It is service_role only, so the clinic's Edge Function (which holds that
--      key) is the one caller. A signed-in owner cannot call it, which is the
--      whole point: the tenant stops being the authority over its own licence.
--
--   3. A bound clinic cannot renew, change plan or restart a trial locally.
--      `renew_subscription()`, `change_plan()` and `start_trial()` raise
--      `license:managed` (42501) once `authority_subscription_id` is set. This
--      closes the last tenant-writable door left open by the schema-17 audit
--      fixes: before, an owner could still renew itself with a made-up UPI
--      reference; now, when an authority is bound, it cannot.
--
--   4. `license_state()` publishes the binding so the app can show a real
--      authority card instead of a self-service plan picker.
--
-- Offline behaviour is deliberately unchanged: the authority's own expiry date
-- lands in `current_period_end`, so the existing grace (7 days) and read-only
-- decay apply by themselves when we stop hearing from it. A clinic that is
-- offline with a valid period keeps working; one whose period has passed
-- degrades exactly like a lapsed local subscription.
--
-- Additive and idempotent. A database already at 18 skips the block.
-- =============================================================================
do $migration$
begin
  if public.app_schema_version() >= 18 then
    raise notice 'schema 18 (licence authority binding) already applied - skipping';
    return;
  end if;
  raise notice 'applying schema 18 (licence authority binding)';

  -- ------------------------------------------------------- 1. the binding columns
  execute $q$
    alter table public.clinic_subscriptions
      add column if not exists authority_subscription_id text,
      add column if not exists authority_tier text,
      add column if not exists authority_fingerprint text,
      add column if not exists authority_origin text,
      add column if not exists authority_token_exp timestamptz,
      add column if not exists authority_synced_at timestamptz
  $q$;

  -- Constraints are dropped and re-added by name: `add column if not exists`
  -- cannot carry one, and the block may be pasted twice.
  execute $q$alter table public.clinic_subscriptions
    drop constraint if exists clinic_subscriptions_authority_tier_check$q$;
  execute $q$alter table public.clinic_subscriptions
    add constraint clinic_subscriptions_authority_tier_check
    check (authority_tier is null or authority_tier in ('solo','standard','growth','chain','enterprise'))$q$;

  execute $q$alter table public.clinic_subscriptions
    drop constraint if exists clinic_subscriptions_authority_lengths_check$q$;
  execute $q$alter table public.clinic_subscriptions
    add constraint clinic_subscriptions_authority_lengths_check
    check (
      (authority_subscription_id is null or char_length(authority_subscription_id) between 1 and 120)
      and (authority_fingerprint is null or char_length(authority_fingerprint) between 1 and 512)
      and (authority_origin is null or char_length(authority_origin) between 1 and 200)
    )$q$;

  execute $q$create index if not exists clinic_subscriptions_authority_idx
    on public.clinic_subscriptions(authority_subscription_id)$q$;

  -- `license_events` gains one kind. The table's own check constraint is
  -- replaced rather than duplicated, so the log stays honest about what it holds.
  execute $q$alter table public.license_events drop constraint if exists license_events_kind_check$q$;
  execute $q$alter table public.license_events
    add constraint license_events_kind_check
    check (kind in ('renew','plan','trial','status','sync'))$q$;

  -- ------------------------------------------- 2. the one door for the verdict
  -- Called by the clinic's `sync-clinic-license` Edge Function with the
  -- service_role key, after it has verified the authority's RS256 token.
  execute $q$
  create or replace function public.apply_authority_license(
    p_clinic uuid,
    p_subscription_id text,
    p_tier text,
    p_fingerprint text,
    p_expires_at timestamptz,
    p_token_exp timestamptz,
    p_origin text default null
  ) returns jsonb language plpgsql security definer set search_path = public as $fn$
  declare
    v_plan text;
    v_status text;
    v_status_before text;
    v_plan_before text;
  begin
    if p_clinic is null then
      raise exception 'a clinic is required' using errcode = '22023';
    end if;
    if char_length(btrim(coalesce(p_subscription_id, ''))) not between 1 and 120 then
      raise exception 'the authority subscription id is required' using errcode = '22023';
    end if;
    if char_length(btrim(coalesce(p_fingerprint, ''))) not between 1 and 512 then
      raise exception 'the authority machine fingerprint is required' using errcode = '22023';
    end if;
    if p_expires_at is null then
      raise exception 'the authority expiry date is required' using errcode = '22023';
    end if;

    v_plan := case lower(btrim(coalesce(p_tier, '')))
                when 'solo' then 'solo'
                when 'standard' then 'growth'
                when 'growth' then 'growth'
                when 'chain' then 'chain'
                when 'enterprise' then 'chain'
                else null
              end;
    if v_plan is null then
      raise exception 'unknown authority tier %', p_tier using errcode = '22023';
    end if;

    -- The authority is the judge of paid/unpaid; we only translate it. An
    -- expired contract is read-only rather than expired, because the clinic can
    -- still read and export its own records — same courtesy the local states get.
    v_status := case when p_expires_at > now() then 'active' else 'read_only' end;

    insert into public.clinic_subscriptions (clinic_id) values (p_clinic)
    on conflict (clinic_id) do nothing;

    select plan, status into v_plan_before, v_status_before
      from public.clinic_subscriptions where clinic_id = p_clinic;

    update public.clinic_subscriptions
       set plan = v_plan,
           status = v_status,
           current_period_start = coalesce(current_period_start, now()),
           current_period_end = p_expires_at,
           collection_ref = left('RS256 · ' || coalesce(nullif(btrim(coalesce(p_origin, '')), ''), 'authority'), 120),
           authority_subscription_id = btrim(p_subscription_id),
           authority_tier = lower(btrim(p_tier)),
           authority_fingerprint = btrim(p_fingerprint),
           authority_origin = nullif(btrim(coalesce(p_origin, '')), ''),
           authority_token_exp = p_token_exp,
           authority_synced_at = now()
     where clinic_id = p_clinic;

    -- Every sync is logged, but a heartbeat that changes nothing says so in one
    -- line instead of pretending to be a new event each six hours.
    insert into public.license_events (clinic_id, actor, kind, plan, reference, note)
    values (
      p_clinic,
      null,
      'sync',
      v_plan,
      left(btrim(p_subscription_id), 120),
      left(
        case
          when v_plan = v_plan_before and v_status = v_status_before
            then format('heartbeat · %s', lower(btrim(p_tier)))
          else format('%s → %s/%s · %s', coalesce(v_status_before,'none'), v_plan, v_status, lower(btrim(p_tier)))
        end,
        400)
    );

    return jsonb_build_object(
      'clinic_id', p_clinic,
      'plan', v_plan,
      'status', v_status,
      'tier', lower(btrim(p_tier)),
      'subscription_id', btrim(p_subscription_id),
      'fingerprint', btrim(p_fingerprint),
      'current_period_end', p_expires_at,
      'token_exp', p_token_exp,
      'synced_at', now(),
      'can_write', v_status = 'active'
    );
  end $fn$
  $q$;

  -- Support escape hatch: unbinding returns the clinic to local licensing. It is
  -- not offered in the app, only to the operator, and it is logged like the rest.
  execute $q$
  create or replace function public.unbind_authority_license(p_clinic uuid, p_note text default '')
  returns jsonb language plpgsql security definer set search_path = public as $fn$
  begin
    update public.clinic_subscriptions
       set authority_subscription_id = null,
           authority_tier = null,
           authority_fingerprint = null,
           authority_origin = null,
           authority_token_exp = null,
           authority_synced_at = null
     where clinic_id = p_clinic;
    insert into public.license_events (clinic_id, actor, kind, note)
    values (p_clinic, null, 'status', left('authority unbound' || coalesce(' · ' || nullif(btrim(p_note), ''), ''), 400));
    return jsonb_build_object('clinic_id', p_clinic, 'bound', false);
  end $fn$
  $q$;

  -- ------------------------------------ 3. close the tenant doors when bound
  execute $q$
  create or replace function public.renew_subscription(
    p_clinic uuid,
    p_reference text default '',
    p_months integer default null
  ) returns jsonb language plpgsql security definer set search_path = public as $fn$
  declare s public.clinic_subscriptions; v_from timestamptz; v_add interval; v_months integer;
  begin
    if not public.is_clinic_owner(p_clinic) then
      raise exception 'only a clinic owner can change the subscription' using errcode = '42501';
    end if;
    -- Managed by a licence authority: renewal happens in its Control Room.
    if exists (select 1 from public.clinic_subscriptions
                where clinic_id = p_clinic and authority_subscription_id is not null) then
      raise exception 'license:managed' using errcode = '42501';
    end if;
    if char_length(btrim(coalesce(p_reference, ''))) < 4 then
      raise exception 'a collection reference is required (UPI UTR, receipt number or bank reference)'
        using errcode = '22023';
    end if;

    select * into s from public.clinic_subscriptions where clinic_id = p_clinic;
    if not found then raise exception 'no subscription for this clinic' using errcode = '02000'; end if;

    v_months := coalesce(p_months, case when s.interval = 'yearly' then 12 else 1 end);
    if v_months < 1 or v_months > 12 then
      raise exception 'months must be between 1 and 12' using errcode = '22023';
    end if;

    v_from := greatest(coalesce(s.current_period_end, now()), now());
    v_add := make_interval(months => v_months);

    update public.clinic_subscriptions
       set status = 'active',
           current_period_start = coalesce(current_period_start, now()),
           current_period_end = v_from + v_add,
           collection_ref = btrim(p_reference)
     where clinic_id = p_clinic;

    insert into public.license_events (clinic_id, actor, kind, plan, months, reference)
    values (p_clinic, auth.uid(), 'renew', s.plan, v_months, btrim(p_reference));

    return public.license_state(p_clinic);
  end $fn$
  $q$;

  execute $q$
  create or replace function public.change_plan(
    p_clinic uuid,
    p_plan text,
    p_interval text default 'monthly',
    p_billing jsonb default '{}'::jsonb
  ) returns jsonb language plpgsql security definer set search_path = public as $fn$
  declare
    v_doctors integer;
    v_frontdesk integer;
    v_limit integer;
  begin
    if not public.is_clinic_owner(p_clinic) then
      raise exception 'only a clinic owner can change the subscription' using errcode = '42501';
    end if;
    if exists (select 1 from public.clinic_subscriptions
                where clinic_id = p_clinic and authority_subscription_id is not null) then
      raise exception 'license:managed' using errcode = '42501';
    end if;
    if p_plan not in ('solo','growth','chain') then
      raise exception 'unknown plan %', p_plan using errcode = '22023';
    end if;
    if p_interval not in ('monthly','yearly') then
      raise exception 'interval must be monthly or yearly' using errcode = '22023';
    end if;

    select count(*) filter (where role in ('owner','doctor')), count(*) filter (where role = 'frontdesk')
      into v_doctors, v_frontdesk from public.staff where clinic_id = p_clinic and active;

    v_limit := public.plan_seat_limit(p_plan, 'doctors');
    if v_limit is not null and v_doctors > v_limit then
      raise exception 'this clinic has % doctors; the % plan allows %', v_doctors, p_plan, v_limit
        using errcode = '53400';
    end if;
    v_limit := public.plan_seat_limit(p_plan, 'frontdesk');
    if v_limit is not null and v_frontdesk > v_limit then
      raise exception 'this clinic has % front-desk seats; the % plan allows %', v_frontdesk, p_plan, v_limit
        using errcode = '53400';
    end if;

    insert into public.clinic_subscriptions (clinic_id) values (p_clinic)
    on conflict (clinic_id) do nothing;

    update public.clinic_subscriptions s set
      plan = p_plan,
      interval = p_interval,
      billing_name  = coalesce(nullif(p_billing->>'name',''),  s.billing_name),
      billing_email = coalesce(nullif(p_billing->>'email',''), s.billing_email),
      billing_phone = coalesce(nullif(p_billing->>'phone',''), s.billing_phone),
      billing_gstin = coalesce(nullif(p_billing->>'gstin',''), s.billing_gstin),
      collection_ref = coalesce(nullif(p_billing->>'collection_ref',''), s.collection_ref),
      notes = coalesce(nullif(p_billing->>'notes',''), s.notes)
    where s.clinic_id = p_clinic;

    insert into public.license_events (clinic_id, actor, kind, plan, note)
    values (p_clinic, auth.uid(), 'plan', p_plan, coalesce(p_billing->>'notes',''));

    return public.license_state(p_clinic);
  end $fn$
  $q$;

  execute $q$
  create or replace function public.start_trial(p_clinic uuid)
  returns jsonb language plpgsql security definer set search_path = public as $fn$
  declare s public.clinic_subscriptions;
  begin
    if not public.is_clinic_owner(p_clinic) then
      raise exception 'only a clinic owner can start a trial' using errcode = '42501';
    end if;
    if exists (select 1 from public.clinic_subscriptions
                where clinic_id = p_clinic and authority_subscription_id is not null) then
      raise exception 'license:managed' using errcode = '42501';
    end if;

    select * into s from public.clinic_subscriptions where clinic_id = p_clinic;
    if found and s.status = 'trial' and s.trial_ends_at > now() then
      return public.license_state(p_clinic);   -- already on a live trial
    end if;
    if found and (s.current_period_end is not null or s.status in ('active','grace','read_only')) then
      raise exception 'a trial has already been used for this clinic' using errcode = '53400';
    end if;
    if found and s.trial_ends_at < now() then
      raise exception 'a trial has already been used for this clinic' using errcode = '53400';
    end if;

    insert into public.clinic_subscriptions (clinic_id, plan, status, trial_started_at, trial_ends_at)
    values (p_clinic, 'growth', 'trial', now(), now() + interval '14 days')
    on conflict (clinic_id) do update
      set plan = 'growth', status = 'trial',
          trial_started_at = coalesce(public.clinic_subscriptions.trial_started_at, now()),
          trial_ends_at = now() + interval '14 days';

    insert into public.license_events (clinic_id, actor, kind, plan, months)
    values (p_clinic, auth.uid(), 'trial', 'growth', 0);

    return public.license_state(p_clinic);
  end $fn$
  $q$;

  -- ------------------------------------------ 4. publish the binding to the app
  execute $q$
  create or replace function public.license_state(p_clinic uuid)
  returns jsonb language plpgsql volatile security definer set search_path = public as $$
  declare
    s public.clinic_subscriptions;
    v_status text;
    v_ends timestamptz;
    v_days integer;
    v_doctors integer;
    v_frontdesk integer;
  begin
    if not public.is_clinic_staff(p_clinic) then
      raise exception 'not a member of this clinic' using errcode = '42501';
    end if;

    select * into s from public.clinic_subscriptions where clinic_id = p_clinic;
    if not found then
      insert into public.clinic_subscriptions (clinic_id) values (p_clinic) returning * into s;
    end if;

    v_status := s.status;
    v_ends := case when s.status = 'trial' then s.trial_ends_at else s.current_period_end end;
    v_days := case when v_ends is null then null else ceil(extract(epoch from (v_ends - now())) / 86400)::int end;

    if v_status = 'active' and v_ends is not null and v_ends < now() then
      v_status := case when now() - v_ends <= interval '7 days' then 'grace' else 'read_only' end;
    elsif v_status = 'trial' and v_ends is not null and v_ends < now() then
      v_status := 'read_only';
    end if;

    select count(*) filter (where role in ('owner','doctor')),
           count(*) filter (where role = 'frontdesk')
      into v_doctors, v_frontdesk
      from public.staff where clinic_id = p_clinic and active;

    return jsonb_build_object(
      'clinic_id', p_clinic,
      'plan', s.plan,
      'status', v_status,
      'interval', s.interval,
      'days_left', v_days,
      'ends_at', v_ends,
      'trial_ends_at', s.trial_ends_at,
      'current_period_end', s.current_period_end,
      'billing_email', s.billing_email,
      'collection_ref', s.collection_ref,
      'limits', jsonb_build_object(
        'doctors', public.plan_seat_limit(s.plan, 'doctors'),
        'frontdesk', public.plan_seat_limit(s.plan, 'frontdesk'),
        'branches', public.plan_seat_limit(s.plan, 'branches')
      ),
      'usage', jsonb_build_object(
        'doctors', coalesce(v_doctors, 0),
        'frontdesk', coalesce(v_frontdesk, 0),
        'branches', 1
      ),
      -- Bound to a licence authority: the app shows the verdict instead of a
      -- self-service plan picker, and the three functions above refuse.
      'authority', jsonb_build_object(
        'bound', s.authority_subscription_id is not null,
        'tier', s.authority_tier,
        'subscription_id', s.authority_subscription_id,
        'fingerprint', s.authority_fingerprint,
        'origin', s.authority_origin,
        'token_exp', s.authority_token_exp,
        'synced_at', s.authority_synced_at
      ),
      'can_write', v_status in ('trial','active','grace')
    );
  end $$;
  $q$;

  execute $q$grant execute on function public.license_state(uuid) to authenticated$q$;

  -- ------------------------------- 5. the verdict is written by the operator only
  execute $q$revoke all on function public.apply_authority_license(uuid, text, text, text, timestamptz, timestamptz, text) from public, authenticated$q$;
  execute $q$grant execute on function public.apply_authority_license(uuid, text, text, text, timestamptz, timestamptz, text) to service_role$q$;
  execute $q$revoke all on function public.unbind_authority_license(uuid, text) from public, authenticated$q$;
  execute $q$grant execute on function public.unbind_authority_license(uuid, text) to service_role$q$;

  insert into public.schema_migrations (version, name, app_version, summary)
  values (18, 'license-authority', '1.20.0',
          'clinic_subscriptions remembers an authority verdict; apply_authority_license() is the service_role-only door; a bound clinic cannot renew, change plan or restart a trial locally; license_state() publishes the binding')
  on conflict (version) do nothing;

  update public.app_meta
     set schema_version = 18, applied_at = now(),
         notes = 'licence authority binding: signed RS256 verdict recorded server-side, tenant licence doors closed when bound'
   where schema_version < 18;
end $migration$;

-- §19 · WHAT THE SET-UP SCREEN COLLECTS              migration 19 · app v1.34.0
--
-- Onboarding has always asked for the clinic's hours, its working days, the
-- follow-up window and the doctor's registration number. It sent all of them to
-- create_clinic(), which inserted the name, the type, the phone, the email, the
-- address, the two fees and the slot length — and dropped the rest on the floor. A
-- clinic set up as 10:00–19:00 with Sunday closed was created at 09:00–20:00, open
-- every day, with a 15-day follow-up window, and nobody found out until a patient
-- was booked on a Sunday.
--
-- So the function now writes what the screen collects: `gstin`, `follow_up_days`,
-- `open_time`, `close_time`, `sessions`, `closed_weekdays` on the clinic row, and
-- `registration_no`, `day_start`, `day_end`, `slot_minutes` and the two fees on the
-- owner's staff row.
--
-- No column is added and no default changes. Every new key is optional, every value
-- is range-checked against the constraint that already governs its column, and a
-- value that does not fit falls back to the default the column had before — so a
-- client from before this release, which sends none of these keys, creates exactly
-- the clinic it created yesterday.
--
-- Additive and idempotent. A database already at 19 skips the block.

do $migration$
begin
  if public.app_schema_version() >= 19 then
    raise notice 'schema 19 (what set-up collects) already applied - skipping';
    return;
  end if;
  raise notice 'applying schema 19 (what set-up collects)';

  create or replace function public.create_clinic(p_clinic jsonb, p_owner jsonb)
  returns uuid language plpgsql security definer set search_path = public as $$
  declare
    new_clinic uuid;
    owner_name text := coalesce(nullif(trim(p_owner->>'full_name'), ''), 'Clinic owner');
    -- A clinic without a slug is a clinic whose booking link goes nowhere, so the
    -- address is minted here (as it has been since §9) and never left null.
    clinic_name text := coalesce(nullif(trim(p_clinic->>'name'), ''), 'My clinic');
    v_open  time := '09:00';
    v_close time := '20:00';
    v_slot  int  := 15;
    v_days  int  := 15;
    v_sessions jsonb := '[]'::jsonb;
    v_closed smallint[] := '{}';
    v_fee bigint := 50000;
    v_follow_fee bigint := 25000;
  begin
    if auth.uid() is null then raise exception 'not authenticated'; end if;

    -- Times: only 'HH:MM' inside a day is a time; anything else keeps the default.
    if p_clinic->>'open_time'  ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then v_open  := (p_clinic->>'open_time')::time;  end if;
    if p_clinic->>'close_time' ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then v_close := (p_clinic->>'close_time')::time; end if;

    -- Slot and follow-up window: the same sets the column checks enforce.
    if (p_clinic->>'slot_minutes') ~ '^[0-9]{1,2}$' then
      v_slot := (p_clinic->>'slot_minutes')::int;
      if v_slot not in (5,10,15,20,30,45,60) then v_slot := 15; end if;
    end if;
    -- The column allows 3–45 days (schema 12); a readable number outside that is
    -- clamped to the edge rather than dropped, so 200 days means 45, not 15.
    if (p_clinic->>'follow_up_days') ~ '^[0-9]{1,3}$' then
      v_days := greatest(3, least(45, (p_clinic->>'follow_up_days')::int));
    end if;

    -- Fees: rupees turned into paise by the client; unreadable means default.
    if (p_clinic->>'consultation_fee_paise') ~ '^[0-9]{1,8}$' then
      v_fee := (p_clinic->>'consultation_fee_paise')::bigint;
      if v_fee > 99999999 then v_fee := 99999999; end if;
    end if;
    if (p_clinic->>'follow_up_fee_paise') ~ '^[0-9]{1,8}$' then
      v_follow_fee := (p_clinic->>'follow_up_fee_paise')::bigint;
      if v_follow_fee > 99999999 then v_follow_fee := 99999999; end if;
    end if;

    -- Days off: whole numbers 0–6, de-duplicated, order kept for the settings screen.
    if jsonb_typeof(p_clinic->'closed_weekdays') = 'array' then
      select coalesce(array_agg(distinct d::int), '{}')::smallint[] into v_closed
        from jsonb_array_elements_text(p_clinic->'closed_weekdays') as t(d)
       where d ~ '^[0-6]$';
    end if;

    -- Sessions: used when the app sent a valid pair, otherwise the single session
    -- that open_time–close_time already describes. A clinic with no sessions is a
    -- clinic that never set them, which is what '[]' means everywhere else.
    if jsonb_typeof(p_clinic->'sessions') = 'array'
       and jsonb_array_length(p_clinic->'sessions') between 1 and 2
       and coalesce(public.sessions_valid(p_clinic->'sessions'), false) then
      v_sessions := p_clinic->'sessions';
    else
      v_sessions := jsonb_build_array(jsonb_build_object(
        'label', 'Morning',
        'start', to_char(v_open,  'HH24:MI'),
        'end',   to_char(v_close, 'HH24:MI')));
      if not coalesce(public.sessions_valid(v_sessions), false) then
        v_sessions := '[]'::jsonb;
      end if;
    end if;

    insert into public.clinics (name, slug, clinic_type, phone, email, address, gstin,
      consultation_fee_paise, follow_up_fee_paise, follow_up_days, slot_minutes,
      open_time, close_time, sessions, closed_weekdays)
    values (
      clinic_name,
      public.next_clinic_slug(clinic_name),
      coalesce(nullif(trim(p_clinic->>'clinic_type'), ''), 'General Practice'),
      coalesce(p_clinic->>'phone', ''),
      coalesce(p_clinic->>'email', ''),
      coalesce(p_clinic->>'address', ''),
      upper(coalesce(p_clinic->>'gstin', '')),
      v_fee, v_follow_fee, v_days, v_slot,
      v_open, v_close, v_sessions, v_closed
    ) returning id into new_clinic;

    insert into public.clinic_subscriptions (clinic_id, plan, status, trial_started_at, trial_ends_at)
    values (new_clinic, coalesce(p_clinic->>'plan', 'growth'), 'trial', now(), now() + interval '14 days')
    on conflict (clinic_id) do nothing;

    -- The owner's row carries the practice's own facts, not the front desk's: the
    -- registration number that goes under the signature, the doctor's own phone,
    -- the hours they sit and the fees they charge.
    insert into public.staff (
      clinic_id, user_id, full_name, role, specialty, qualification, registration_no,
      phone, email, day_start, day_end, slot_minutes, fee_paise, follow_up_fee_paise
    ) values (
      new_clinic, auth.uid(), owner_name, 'owner',
      coalesce(nullif(trim(p_owner->>'specialty'), ''), 'General Physician'),
      coalesce(nullif(trim(p_owner->>'qualification'), ''), 'MBBS'),
      coalesce(p_owner->>'registration_no', ''),
      coalesce(p_owner->>'phone', ''),
      coalesce(nullif(trim(p_owner->>'email'), ''), p_clinic->>'email', ''),
      v_open, v_close, v_slot, v_fee, v_follow_fee
    );

    update public.profiles set default_clinic_id = new_clinic where id = auth.uid();
    return new_clinic;
  end $$;

  grant execute on function public.create_clinic(jsonb, jsonb) to authenticated;

  insert into public.schema_migrations (version, name, app_version, summary)
  values (19, 'onboarding-collects', '1.34.0',
          'create_clinic() writes the hours, days off, sessions, GSTIN, follow-up window and doctor registration the set-up screen asks for, range-checked against the column constraints and defaulted when absent')
  on conflict (version) do nothing;

  update public.app_meta
     set schema_version = 19, applied_at = now(),
         notes = 'set-up collects: hours, days off, sessions, GSTIN, follow-up window and doctor registration are persisted at clinic creation'
   where schema_version < 19;
end $migration$;

-- =============================================================================
-- §20 · v1.41.0 — branches, staff assignments and branch-tagged visits
--
-- Decisions (docs/PLAN-v1.33.md §9, confirmed 2026-11-10): a branch is a child
-- row of one clinic; patients stay shared while appointments, consultations and
-- invoices carry a branch_id; only owners hold several branches; an owner sees
-- all branches and a front-desk seat only its own. Everything here is additive:
-- schema 19 databases keep working, and a null branch_id means "not tagged yet".
-- =============================================================================
do $migration$
begin
  if public.app_schema_version() >= 20 then
    raise notice 'schema 20 (branches) already applied - skipping';
    return;
  end if;
  raise notice 'applying schema 20 (branches)';

  ------------------------------------------------------------------ tables
  create table if not exists public.branches (
    id uuid primary key default gen_random_uuid(),
    clinic_id uuid not null references public.clinics(id) on delete cascade,
    name text not null check (char_length(trim(name)) between 1 and 80),
    code text not null check (char_length(trim(code)) between 1 and 16),
    active boolean not null default true,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    unique (clinic_id, code),
    unique (clinic_id, name)
  );
  create index if not exists branches_clinic_idx on public.branches(clinic_id, active);
  drop trigger if exists branches_touch on public.branches;
  create trigger branches_touch before update on public.branches
    for each row execute function public.touch_updated_at();
  alter table public.branches enable row level security;

  -- `active` replaces DELETE: set_staff_branches() retires an assignment with an
  -- UPDATE, so the whole schema stays free of destructive statements.
  create table if not exists public.staff_branches (
    staff_id uuid not null references public.staff(id) on delete cascade,
    branch_id uuid not null references public.branches(id) on delete cascade,
    active boolean not null default true,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    primary key (staff_id, branch_id)
  );
  create index if not exists staff_branches_branch_idx on public.staff_branches(branch_id, active);
  drop trigger if exists staff_branches_touch on public.staff_branches;
  create trigger staff_branches_touch before update on public.staff_branches
    for each row execute function public.touch_updated_at();
  alter table public.staff_branches enable row level security;

  ------------------------------------------------------------- additive columns
  alter table public.profiles add column if not exists active_branch_id uuid
    references public.branches(id) on delete set null;
  alter table public.appointments add column if not exists branch_id uuid
    references public.branches(id) on delete set null;
  alter table public.consultations add column if not exists branch_id uuid
    references public.branches(id) on delete set null;
  alter table public.invoices add column if not exists branch_id uuid
    references public.branches(id) on delete set null;
  create index if not exists appointments_branch_idx on public.appointments(branch_id, scheduled_on);
  create index if not exists consultations_branch_idx on public.consultations(branch_id, visited_on);
  create index if not exists invoices_branch_idx on public.invoices(branch_id, issued_on);

  ------------------------------------------------------------------- helpers
  create or replace function public.branch_code(p_name text)
  returns text language sql immutable set search_path = public as $$
    select coalesce(
      nullif(btrim(regexp_replace(upper(coalesce(p_name, '')), '[^A-Z0-9]+', '-', 'g'), '-'), ''),
      'BRANCH');
  $$;

  -- Branch ids the signed-in member may read. Owners see every branch of the
  -- clinic; everyone else sees only active assignments on their own staff row.
  create or replace function public.user_branch_ids(p_clinic uuid)
  returns setof uuid language sql stable security definer set search_path = public as $$
    select sb.branch_id
      from public.staff_branches sb
      join public.staff s on s.id = sb.staff_id
     where s.clinic_id = p_clinic and s.user_id = auth.uid() and s.active and sb.active
     union
    select b.id
      from public.branches b
     where b.clinic_id = p_clinic and b.active and public.is_clinic_owner(p_clinic);
  $$;

  create or replace function public.can_access_branch(p_clinic uuid, p_branch uuid)
  returns boolean language sql stable security definer set search_path = public as $$
    select p_branch is null
        or exists (select 1 from public.user_branch_ids(p_clinic) u where u = p_branch);
  $$;

  -- Which branch a new visit / invoice belongs to, without changing any RPC
  -- signature: the insert trigger below fills branch_id from this answer.
  create or replace function public.current_branch_id(p_clinic uuid)
  returns uuid language sql stable security definer set search_path = public as $$
    select coalesce(
      (select p.active_branch_id
         from public.profiles p
        where p.id = auth.uid()
          and p.active_branch_id = any (array(select public.user_branch_ids(p_clinic)))),
      (select u from public.user_branch_ids(p_clinic) u limit 1),
      (select b.id from public.branches b
        where b.clinic_id = p_clinic and b.active
        order by b.created_at, b.id limit 1)
    );
  $$;

  ------------------------------------------------------------------- triggers
  create or replace function public.tag_branch()
  returns trigger language plpgsql security definer set search_path = public as $$
  begin
    if new.branch_id is null then
      new.branch_id := public.current_branch_id(new.clinic_id);
    end if;
    return new;
  end $$;
  drop trigger if exists appointments_tag_branch on public.appointments;
  create trigger appointments_tag_branch before insert on public.appointments
    for each row execute function public.tag_branch();
  drop trigger if exists consultations_tag_branch on public.consultations;
  create trigger consultations_tag_branch before insert on public.consultations
    for each row execute function public.tag_branch();
  drop trigger if exists invoices_tag_branch on public.invoices;
  create trigger invoices_tag_branch before insert on public.invoices
    for each row execute function public.tag_branch();

  create or replace function public.ensure_default_branch(p_clinic uuid)
  returns uuid language plpgsql security definer set search_path = public as $$
  declare v_id uuid;
  begin
    insert into public.branches (clinic_id, name, code, active)
    values (p_clinic, 'Main branch', 'MAIN', true)
    on conflict (clinic_id, code) do update set active = true
    returning id into v_id;
    return v_id;
  end $$;
  create or replace function public.clinics_default_branch_trg()
  returns trigger language plpgsql security definer set search_path = public as $$
  begin
    perform public.ensure_default_branch(new.id);
    return new;
  end $$;
  drop trigger if exists clinics_default_branch on public.clinics;
  create trigger clinics_default_branch after insert on public.clinics
    for each row execute function public.clinics_default_branch_trg();

  create or replace function public.assign_staff_branches(p_staff uuid)
  returns void language plpgsql security definer set search_path = public as $$
  declare v_role text; v_clinic uuid; v_user uuid; v_branch uuid;
  begin
    select s.role, s.clinic_id, s.user_id into v_role, v_clinic, v_user
      from public.staff s where s.id = p_staff;
    if v_clinic is null then return; end if;
    v_branch := public.ensure_default_branch(v_clinic);
    if v_role = 'owner' then
      insert into public.staff_branches (staff_id, branch_id, active)
      select p_staff, b.id, true from public.branches b
       where b.clinic_id = v_clinic and b.active
      on conflict (staff_id, branch_id) do update set active = true;
    else
      insert into public.staff_branches (staff_id, branch_id, active)
      values (p_staff, v_branch, true)
      on conflict (staff_id, branch_id) do update set active = true;
    end if;
    if v_user is not null then
      update public.profiles
         set active_branch_id = coalesce(active_branch_id, v_branch)
       where id = v_user and active_branch_id is null;
    end if;
  end $$;
  create or replace function public.staff_default_branch_trg()
  returns trigger language plpgsql security definer set search_path = public as $$
  begin
    perform public.assign_staff_branches(new.id);
    return new;
  end $$;
  drop trigger if exists staff_default_branch on public.staff;
  create trigger staff_default_branch after insert on public.staff
    for each row execute function public.staff_default_branch_trg();

  create or replace function public.assign_owner_to_branch(p_branch uuid)
  returns void language plpgsql security definer set search_path = public as $$
  declare v_clinic uuid;
  begin
    select clinic_id into v_clinic from public.branches where id = p_branch;
    if v_clinic is null then return; end if;
    insert into public.staff_branches (staff_id, branch_id, active)
    select s.id, p_branch, true from public.staff s
     where s.clinic_id = v_clinic and s.active and s.role = 'owner'
    on conflict (staff_id, branch_id) do update set active = true;
  end $$;
  create or replace function public.branches_owner_assignment_trg()
  returns trigger language plpgsql security definer set search_path = public as $$
  begin
    perform public.assign_owner_to_branch(new.id);
    return new;
  end $$;
  drop trigger if exists branches_owner_assignment on public.branches;
  create trigger branches_owner_assignment after insert on public.branches
    for each row execute function public.branches_owner_assignment_trg();

  -- One active branch for doctors / front desk; several for owners. A branch must
  -- belong to the staff member's own clinic.
  create or replace function public.staff_branch_guard()
  returns trigger language plpgsql security definer set search_path = public as $$
  declare v_role text; v_clinic uuid; v_count int;
  begin
    select s.role, s.clinic_id into v_role, v_clinic
      from public.staff s where s.id = new.staff_id;
    if v_clinic is null then
      raise exception 'unknown staff row' using errcode = '23503';
    end if;
    if not exists (select 1 from public.branches b
                    where b.id = new.branch_id and b.clinic_id = v_clinic) then
      raise exception 'branch belongs to another clinic' using errcode = '23503';
    end if;
    if v_role <> 'owner' and new.active then
      select count(*) into v_count
        from public.staff_branches sb
       where sb.staff_id = new.staff_id and sb.active
         and sb.branch_id is distinct from new.branch_id;
      if v_count >= 1 then
        raise exception 'only an owner can be assigned more than one branch' using errcode = '23514';
      end if;
    end if;
    return new;
  end $$;
  drop trigger if exists staff_branches_guard on public.staff_branches;
  create trigger staff_branches_guard before insert or update on public.staff_branches
    for each row execute function public.staff_branch_guard();

  ---------------------------------------------------------------------- RLS
  drop policy if exists branches_read on public.branches;
  create policy branches_read on public.branches for select to authenticated
    using (
      public.is_clinic_staff(clinic_id)
      and (
        public.is_clinic_owner(clinic_id)
        or exists (
          select 1 from public.staff_branches sb
          join public.staff s on s.id = sb.staff_id
         where sb.branch_id = branches.id and sb.active
           and s.user_id = auth.uid() and s.active
        )
      )
    );
  drop policy if exists branches_owner_write on public.branches;
  create policy branches_owner_write on public.branches for all to authenticated
    using (public.is_clinic_owner(clinic_id))
    with check (public.is_clinic_owner(clinic_id));

  drop policy if exists staff_branches_read on public.staff_branches;
  create policy staff_branches_read on public.staff_branches for select to authenticated
    using (exists (
      select 1 from public.staff s
       where s.id = staff_id
         and (s.user_id = auth.uid() or public.is_clinic_owner(s.clinic_id))
    ));
  drop policy if exists staff_branches_owner_write on public.staff_branches;
  create policy staff_branches_owner_write on public.staff_branches for all to authenticated
    using (exists (
      select 1 from public.staff s
       where s.id = staff_id and public.is_clinic_owner(s.clinic_id)
    ))
    with check (exists (
      select 1 from public.staff s
       where s.id = staff_id and public.is_clinic_owner(s.clinic_id)
    ));

  -- The old role matrix stays; branch access is an additional AND, never a
  -- replacement. A null branch_id is a pre-schema-20 row and stays readable.
  drop policy if exists appointments_read on public.appointments;
  create policy appointments_read on public.appointments for select to authenticated
    using (public.has_role(clinic_id, array['owner','doctor','frontdesk'])
      and public.can_access_branch(clinic_id, branch_id));
  drop policy if exists appointments_write on public.appointments;
  create policy appointments_write on public.appointments for insert to authenticated
    with check (public.has_role(clinic_id, array['owner','doctor','frontdesk'])
      and public.can_access_branch(clinic_id, branch_id)
      -- schema 17's cross-clinic guards survive the branch rewrite
      and exists (select 1 from public.patients p
                   where p.id = patient_id and p.clinic_id = appointments.clinic_id)
      and exists (select 1 from public.staff sd
                   where sd.id = doctor_id and sd.clinic_id = appointments.clinic_id));
  drop policy if exists appointments_update on public.appointments;
  create policy appointments_update on public.appointments for update to authenticated
    using (public.has_role(clinic_id, array['owner','doctor','frontdesk'])
      and public.can_access_branch(clinic_id, branch_id))
    with check (public.has_role(clinic_id, array['owner','doctor','frontdesk'])
      and public.can_access_branch(clinic_id, branch_id)
      and exists (select 1 from public.patients p
                   where p.id = patient_id and p.clinic_id = appointments.clinic_id));
  drop policy if exists appointments_delete on public.appointments;
  create policy appointments_delete on public.appointments for delete to authenticated
    using (public.has_role(clinic_id, array['owner','frontdesk'])
      and public.can_access_branch(clinic_id, branch_id));

  drop policy if exists consultations_read on public.consultations;
  create policy consultations_read on public.consultations for select to authenticated
    using (public.has_role(clinic_id, array['owner','doctor'])
      and public.can_access_branch(clinic_id, branch_id));
  drop policy if exists consultations_write on public.consultations;
  create policy consultations_write on public.consultations for insert to authenticated
    with check (public.has_role(clinic_id, array['owner','doctor'])
      and public.can_access_branch(clinic_id, branch_id)
      -- schema 17's cross-clinic guards survive the branch rewrite
      and exists (select 1 from public.patients p
                   where p.id = patient_id and p.clinic_id = consultations.clinic_id)
      and exists (select 1 from public.staff sd
                   where sd.id = doctor_id and sd.clinic_id = consultations.clinic_id));
  drop policy if exists consultations_update on public.consultations;
  create policy consultations_update on public.consultations for update to authenticated
    using (public.has_role(clinic_id, array['owner','doctor'])
      and public.can_access_branch(clinic_id, branch_id))
    with check (public.has_role(clinic_id, array['owner','doctor'])
      and public.can_access_branch(clinic_id, branch_id)
      and exists (select 1 from public.patients p
                   where p.id = patient_id and p.clinic_id = consultations.clinic_id));
  drop policy if exists consultations_delete on public.consultations;
  create policy consultations_delete on public.consultations for delete to authenticated
    using (public.is_clinic_owner(clinic_id)
      and public.can_access_branch(clinic_id, branch_id));

  drop policy if exists invoices_read on public.invoices;
  create policy invoices_read on public.invoices for select to authenticated
    using (public.has_role(clinic_id, array['owner','frontdesk'])
      and public.can_access_branch(clinic_id, branch_id));
  drop policy if exists invoices_write on public.invoices;
  create policy invoices_write on public.invoices for insert to authenticated
    with check (public.has_role(clinic_id, array['owner','frontdesk'])
      and public.can_access_branch(clinic_id, branch_id)
      -- schema 17's cross-clinic guards survive the branch rewrite
      and exists (select 1 from public.patients p
                   where p.id = patient_id and p.clinic_id = invoices.clinic_id)
      and (doctor_id is null or exists (select 1 from public.staff sd
                                         where sd.id = doctor_id and sd.clinic_id = invoices.clinic_id)));
  drop policy if exists invoices_update on public.invoices;
  create policy invoices_update on public.invoices for update to authenticated
    using (public.has_role(clinic_id, array['owner','frontdesk'])
      and public.can_access_branch(clinic_id, branch_id))
    with check (public.has_role(clinic_id, array['owner','frontdesk'])
      and public.can_access_branch(clinic_id, branch_id));
  drop policy if exists invoices_delete on public.invoices;
  create policy invoices_delete on public.invoices for delete to authenticated
    using (public.is_clinic_owner(clinic_id)
      and public.can_access_branch(clinic_id, branch_id));

  --------------------------------------------------------------------- RPCs
  create or replace function public.create_branch(p_clinic uuid, p_name text)
  returns public.branches language plpgsql security definer set search_path = public as $$
  declare
    v_plan text; v_limit int; v_count int;
    v_base text; v_code text; v_suffix text; v_n int := 2;
    v_name text; v_row public.branches;
  begin
    if not public.is_clinic_owner(p_clinic) then
      raise exception 'only a clinic owner can create a branch' using errcode = '42501';
    end if;
    v_name := btrim(coalesce(p_name, ''));
    if char_length(v_name) not between 1 and 80 then
      raise exception 'branch name must be 1–80 characters' using errcode = '22023';
    end if;
    select coalesce(s.plan, c.plan) into v_plan
      from public.clinics c
      left join public.clinic_subscriptions s on s.clinic_id = c.id
     where c.id = p_clinic;
    v_limit := public.plan_seat_limit(v_plan, 'branches');
    select count(*) into v_count from public.branches b
     where b.clinic_id = p_clinic and b.active;
    if v_limit is not null and v_count >= v_limit then
      raise exception 'the % plan allows % branch(es)', v_plan, v_limit using errcode = '22023';
    end if;
    v_base := left(public.branch_code(v_name), 16);
    v_code := v_base;
    while exists (select 1 from public.branches b
                   where b.clinic_id = p_clinic and b.code = v_code) loop
      v_suffix := '-' || v_n::text;
      v_code := btrim(left(v_base, 16 - char_length(v_suffix)), '-') || v_suffix;
      v_n := v_n + 1;
    end loop;
    insert into public.branches (clinic_id, name, code, active)
    values (p_clinic, v_name, v_code, true)
    returning * into v_row;
    return v_row;
  end $$;

  create or replace function public.set_staff_branches(p_staff uuid, p_branch_ids uuid[])
  returns void language plpgsql security definer set search_path = public as $$
  declare v_role text; v_clinic uuid; v_valid uuid[];
  begin
    select s.role, s.clinic_id into v_role, v_clinic
      from public.staff s where s.id = p_staff;
    if v_clinic is null then raise exception 'unknown staff row' using errcode = '23503'; end if;
    if not public.is_clinic_owner(v_clinic) then
      raise exception 'only a clinic owner can assign branches' using errcode = '42501';
    end if;
    select coalesce(array_agg(b.id), '{}'::uuid[]) into v_valid
      from public.branches b
     where b.id = any (coalesce(p_branch_ids, '{}'::uuid[]))
       and b.clinic_id = v_clinic and b.active;
    if coalesce(array_length(v_valid, 1), 0) = 0 then
      raise exception 'choose at least one branch' using errcode = '22023';
    end if;
    if v_role <> 'owner' and array_length(v_valid, 1) > 1 then
      raise exception 'only an owner can be assigned more than one branch' using errcode = '22023';
    end if;
    update public.staff_branches
       set active = false
     where staff_id = p_staff and active;
    insert into public.staff_branches (staff_id, branch_id, active)
    select p_staff, u, true from unnest(v_valid) as t(u)
    on conflict (staff_id, branch_id) do update set active = true;
  end $$;

  create or replace function public.set_active_branch(p_branch uuid)
  returns void language plpgsql security definer set search_path = public as $$
  declare v_clinic uuid;
  begin
    select clinic_id into v_clinic from public.branches
     where id = p_branch and active;
    if v_clinic is null then raise exception 'unknown branch' using errcode = '22023'; end if;
    if not public.can_access_branch(v_clinic, p_branch) then
      raise exception 'you are not assigned to this branch' using errcode = '42501';
    end if;
    update public.profiles set active_branch_id = p_branch where id = auth.uid();
  end $$;

  revoke all on function public.create_branch(uuid, text) from public, anon;
  revoke all on function public.set_staff_branches(uuid, uuid[]) from public, anon;
  revoke all on function public.set_active_branch(uuid) from public, anon;
  grant execute on function public.create_branch(uuid, text) to authenticated;
  grant execute on function public.set_staff_branches(uuid, uuid[]) to authenticated;
  grant execute on function public.set_active_branch(uuid) to authenticated;

  ----------------------------------------------------------------- backfill
  -- Every existing clinic gets a Main branch; every active staff row gets an
  -- assignment, and owners get every branch so they keep seeing all their data.
  insert into public.branches (clinic_id, name, code, active)
  select c.id, 'Main branch', 'MAIN', true
    from public.clinics c
   where not exists (select 1 from public.branches b where b.clinic_id = c.id)
  on conflict (clinic_id, code) do update set active = true;

  insert into public.staff_branches (staff_id, branch_id, active)
  select s.id, b.id, true
    from public.staff s
    join public.branches b on b.clinic_id = s.clinic_id and b.active
   where s.active and s.role = 'owner'
  on conflict (staff_id, branch_id) do update set active = true;

  insert into public.staff_branches (staff_id, branch_id, active)
  select s.id,
         (select b2.id from public.branches b2
           where b2.clinic_id = s.clinic_id and b2.active
           order by b2.created_at, b2.id limit 1),
         true
    from public.staff s
   where s.active and s.role <> 'owner'
     and not exists (select 1 from public.staff_branches sb
                      where sb.staff_id = s.id and sb.active)
  on conflict (staff_id, branch_id) do update set active = true;

  update public.appointments a
     set branch_id = (select b.id from public.branches b
                       where b.clinic_id = a.clinic_id and b.active
                       order by b.created_at, b.id limit 1)
   where a.branch_id is null;
  update public.consultations c
     set branch_id = (select b.id from public.branches b
                       where b.clinic_id = c.clinic_id and b.active
                       order by b.created_at, b.id limit 1)
   where c.branch_id is null;
  update public.invoices i
     set branch_id = (select b.id from public.branches b
                       where b.clinic_id = i.clinic_id and b.active
                       order by b.created_at, b.id limit 1)
   where i.branch_id is null;

  update public.profiles p
     set active_branch_id = (
       select sb.branch_id from public.staff_branches sb
       join public.staff s on s.id = sb.staff_id
      where s.user_id = p.id and sb.active
      order by sb.created_at limit 1)
   where p.active_branch_id is null;

  --------------------------------------------------------------- migration row
  insert into public.schema_migrations (version, name, app_version, summary)
  values (20, 'branches', '1.41.0',
          'child branches, staff_branches assignments, branch-tagged visits/invoices, default Main branch backfill and owner-only branch RPCs')
  on conflict (version) do nothing;

  update public.app_meta
     set schema_version = 20, applied_at = now(),
         notes = 'branches: one parent clinic, many child branches, owners see all, staff see assigned, visits and invoices tagged by branch'
   where schema_version < 20;
end $migration$;



-- =============================================================================
-- §21 · BRANCH VIEWS, SCOPED DAY CLOSE AND BRANCH INVITATIONS
--                                      migration 21 · app v1.42.0 · 2026-11-10
-- =============================================================================
-- v1.41.0 made branches real and tagged visits/invoices. v1.42.0 makes the
-- workspace behave like a branch: an owner may view all branches together or
-- switch to one, while a front-desk seat remains on its single assignment.
-- A day sheet belongs to one physical cash drawer, so day_closes is tagged and
-- its uniqueness becomes (clinic, branch, day). Invitations carry a branch so
-- accept_invite() can give the new seat the right assignment immediately.
-- Everything remains additive: no table, column or clinical row is dropped.
-- =============================================================================
do $migration21$
begin
  if public.app_schema_version() >= 21 then
    raise notice 'schema 21 (branch views) already applied - skipping';
    return;
  end if;
  raise notice 'applying schema 21 (branch views, day-close scope and branch invitations)';

  execute $sql21$
  --------------------------------------------------------------- additive columns
  alter table public.day_closes add column if not exists branch_id uuid
    references public.branches(id) on delete set null;
  alter table public.invites add column if not exists branch_id uuid
    references public.branches(id) on delete set null;
  alter table public.profiles add column if not exists branch_scope text not null default 'all'
    check (branch_scope in ('all','branch'));
  create index if not exists day_closes_branch_idx on public.day_closes(branch_id, closed_on desc);
  create index if not exists invites_branch_idx on public.invites(branch_id);

  ------------------------------------------------------------- same-clinic guard
  create or replace function public.branch_row_guard()
  returns trigger language plpgsql security definer set search_path = public as $$
  begin
    -- A null value is filled by tag_branch() (day close) or means the old
    -- implicit Main branch (an invitation written by a pre-schema-21 client).
    if new.branch_id is null then return new; end if;
    if not exists (
      select 1 from public.branches b
       where b.id = new.branch_id and b.clinic_id = new.clinic_id and b.active
    ) then
      raise exception 'branch belongs to another clinic or is closed' using errcode = '23503';
    end if;
    return new;
  end $$;

  drop trigger if exists day_closes_branch_guard on public.day_closes;
  create trigger day_closes_branch_guard before insert or update on public.day_closes
    for each row execute function public.branch_row_guard();
  drop trigger if exists invites_branch_guard on public.invites;
  create trigger invites_branch_guard before insert or update on public.invites
    for each row execute function public.branch_row_guard();

  ----------------------------------------------------------------- day close
  -- Existing day sheets were one-per-clinic-per-day under the implicit Main
  -- branch. Backfill them, then allow one sheet per physical branch per day.
  update public.day_closes d
     set branch_id = (select b.id from public.branches b
                       where b.clinic_id = d.clinic_id and b.active
                       order by b.created_at, b.id limit 1)
   where d.branch_id is null;
  alter table public.day_closes alter column branch_id set not null;
  alter table public.day_closes drop constraint if exists day_closes_clinic_id_closed_on_key;
  alter table public.day_closes add constraint day_closes_clinic_branch_day_key
    unique (clinic_id, branch_id, closed_on);

  drop trigger if exists day_closes_tag_branch on public.day_closes;
  create trigger day_closes_tag_branch before insert on public.day_closes
    for each row execute function public.tag_branch();

  drop policy if exists day_closes_read on public.day_closes;
  create policy day_closes_read on public.day_closes for select to authenticated
    using (public.has_role(clinic_id, array['owner','doctor','frontdesk'])
      and public.can_access_branch(clinic_id, branch_id));
  drop policy if exists day_closes_write on public.day_closes;
  create policy day_closes_write on public.day_closes for insert to authenticated
    with check (public.has_role(clinic_id, array['owner','frontdesk'])
      and public.can_access_branch(clinic_id, branch_id));
  drop policy if exists day_closes_update on public.day_closes;
  create policy day_closes_update on public.day_closes for update to authenticated
    using (public.has_role(clinic_id, array['owner','frontdesk'])
      and public.can_access_branch(clinic_id, branch_id))
    with check (public.has_role(clinic_id, array['owner','frontdesk'])
      and public.can_access_branch(clinic_id, branch_id));

  ------------------------------------------------------------- branch view RPCs
  create or replace function public.set_active_branch(p_branch uuid)
  returns void language plpgsql security definer set search_path = public as $$
  declare v_clinic uuid;
  begin
    select clinic_id into v_clinic from public.branches
     where id = p_branch and active;
    if v_clinic is null then raise exception 'unknown branch' using errcode = '22023'; end if;
    if not public.can_access_branch(v_clinic, p_branch) then
      raise exception 'you are not assigned to this branch' using errcode = '42501';
    end if;
    update public.profiles
       set active_branch_id = p_branch, branch_scope = 'branch'
     where id = auth.uid();
  end $$;

  create or replace function public.set_branch_scope(p_scope text)
  returns void language plpgsql security definer set search_path = public as $$
  begin
    if p_scope not in ('all','branch') then
      raise exception 'unknown branch scope' using errcode = '22023';
    end if;
    if p_scope = 'all' and not exists (
      select 1 from public.staff s
       where s.user_id = auth.uid() and s.role = 'owner' and s.active
    ) then
      raise exception 'only a clinic owner can view all branches' using errcode = '42501';
    end if;
    update public.profiles set branch_scope = p_scope where id = auth.uid();
  end $$;
  revoke all on function public.set_branch_scope(text) from public, anon;
  grant execute on function public.set_branch_scope(text) to authenticated;

  -- `all` is the column default: a new clinic owner starts with every branch
  -- in view. The client resolves a doctor or front-desk `all` to that seat's
  -- one assignment; only an owner can call the RPC that writes `all`.

  --------------------------------------------------------- branch invitations
  -- The original four-argument invite_staff() remains for older clients. The
  -- five-argument overload is what the branch-aware Team screen calls.
  -- No defaults on this overload: the original four-argument function must stay
  -- unambiguous for older clients and the existing role-matrix SQL suite.
  create or replace function public.invite_staff(
    p_clinic uuid, p_email text, p_role text, p_name text, p_branch uuid
  ) returns public.invites
  language plpgsql security definer set search_path = public as $$
  declare row_out public.invites;
  begin
    if not public.is_clinic_owner(p_clinic) then
      raise exception 'only a clinic owner can invite staff' using errcode = '42501';
    end if;
    if p_role not in ('doctor','frontdesk') then
      raise exception 'invalid role' using errcode = '22023';
    end if;
    insert into public.invites (clinic_id, email, role, full_name, invited_by, branch_id)
    values (p_clinic, lower(trim(p_email)), p_role, coalesce(p_name, ''), auth.uid(), p_branch)
    on conflict do nothing
    returning * into row_out;
    if row_out.id is null then
      select * into row_out from public.invites
       where clinic_id = p_clinic and lower(email) = lower(trim(p_email))
         and accepted_at is null
       order by created_at desc
       limit 1;
    end if;
    return row_out;
  end $$;
  revoke all on function public.invite_staff(uuid, text, text, text, uuid) from public, anon;
  grant execute on function public.invite_staff(uuid, text, text, text, uuid) to authenticated;

  -- A seat claimed from a branch invitation lands on that branch, not on the
  -- implicit Main assignment the staff insert trigger creates first.
  create or replace function public.accept_invite(p_token uuid default null)
  returns uuid language plpgsql security definer set search_path = public as $$
  declare inv public.invites; email_now text; v_staff uuid;
  begin
    email_now := lower(coalesce(auth.jwt() ->> 'email', ''));
    if email_now = '' then raise exception 'not authenticated' using errcode = '42501'; end if;

    select * into inv from public.invites
      where lower(email) = email_now
        and accepted_at is null
        and expires_at > now()
        and (p_token is null or token = p_token)
      order by created_at desc
      limit 1;
    if inv.id is null then raise exception 'no pending invitation for this email' using errcode = '42501'; end if;

    insert into public.staff (clinic_id, user_id, full_name, role, specialty, qualification, phone, email)
    values (inv.clinic_id, auth.uid(),
            coalesce(nullif(inv.full_name, ''), split_part(email_now, '@', 1)),
            inv.role, inv.specialty, inv.qualification, inv.phone, email_now)
    on conflict do nothing
    returning id into v_staff;
    if v_staff is null then
      select id into v_staff from public.staff
       where clinic_id = inv.clinic_id and user_id = auth.uid()
       limit 1;
    end if;

    if inv.branch_id is not null and v_staff is not null then
      update public.staff_branches
         set active = false, updated_at = now()
       where staff_id = v_staff and branch_id <> inv.branch_id and active;
      insert into public.staff_branches (staff_id, branch_id, active)
      values (v_staff, inv.branch_id, true)
      on conflict (staff_id, branch_id) do update set active = true, updated_at = now();
      update public.profiles
         set active_branch_id = inv.branch_id, branch_scope = 'branch'
       where id = auth.uid();
    end if;

    update public.invites set accepted_at = now() where id = inv.id;
    update public.profiles set default_clinic_id = inv.clinic_id
     where id = auth.uid() and default_clinic_id is null;
    return inv.clinic_id;
  end $$;

  --------------------------------------------------------------- migration row
  insert into public.schema_migrations (version, name, app_version, summary)
  values (21, 'branch-views', '1.42.0',
          'branch scope on profiles, branch-tagged day close, branch invitations, switcher RPCs and scoped day-close RLS')
  on conflict (version) do nothing;

  update public.app_meta
     set schema_version = 21, applied_at = now(),
         notes = 'branch views: owner all or one branch, front desk one branch, scoped day close, invitations carry a branch'
   where schema_version < 21;
  $sql21$;
end $migration21$;


-- =============================================================================
-- §22 · REMINDER ROLE PRIVACY
-- Financial reminder bodies can contain amounts and invoice references. A doctor
-- cannot read invoices, so the message log must not become a bypass. This policy
-- is kind-based; legacy misclassified bodies and branch-level isolation still
-- need separate data review. No reminder row is rewritten or deleted.
-- =============================================================================
do $migration22$
begin
  if public.app_schema_version() >= 22 then
    raise notice 'schema 22 (reminder role privacy) already applied - skipping';
    return;
  end if;
  execute $sql22$
    drop policy if exists reminders_read on public.reminders;
    create policy reminders_read on public.reminders for select to authenticated
      using (
        public.has_role(clinic_id, array['owner','doctor','frontdesk'])
        and (kind not in ('balance','invoice') or public.has_role(clinic_id, array['owner','frontdesk']))
      );
    drop policy if exists reminders_write on public.reminders;
    create policy reminders_write on public.reminders for insert to authenticated
      with check (
        public.has_role(clinic_id, array['owner','doctor','frontdesk'])
        and (kind not in ('balance','invoice') or public.has_role(clinic_id, array['owner','frontdesk']))
      );
    create or replace function public.reminder_kind_immutable()
    returns trigger language plpgsql set search_path = public as $guard$
    begin
      if new.kind is distinct from old.kind or new.clinic_id is distinct from old.clinic_id then
        raise exception 'reminder kind and clinic cannot be changed' using errcode = '23514';
      end if;
      return new;
    end $guard$;
    drop trigger if exists reminders_kind_immutable on public.reminders;
    create trigger reminders_kind_immutable before update on public.reminders
      for each row execute function public.reminder_kind_immutable();
  $sql22$;
  insert into public.schema_migrations (version, name, app_version, summary)
  values (22, 'reminder-role-privacy', '1.44.1', 'financial reminder read and insert limited to owner and front desk')
  on conflict (version) do nothing;
  update public.app_meta set schema_version = 22, applied_at = now(),
    notes = 'reminder role privacy' where schema_version < 22;
end $migration22$;



-- =============================================================================
-- §23 · THE BOOKING REFERENCE IS A CREDENTIAL
--
-- SEC-01. Until now the reference was: unique *per clinic* (so two clinics could mint
-- the same one), six characters from a 27-letter alphabet (~3.9e8 per clinic), drawn
-- with random() — PostgreSQL's LCG, not a CSPRNG — and lookup/cancel accepted the
-- reference alone. Anything that leaked a reference (a screenshot, a forwarded
-- WhatsApp message, an autofilled form) disclosed a patient's first name, clinic,
-- doctor and appointment time to anybody who had it, and let them cancel it.
--
-- Schema 23 makes it a real credential:
--   · globally unique across every clinic, so a reference identifies exactly one row;
--   · clinic-prefixed (SUNR-…) so a person can recognise their own clinic's reference;
--   · eight characters from the same readable alphabet, drawn from gen_random_bytes
--     with rejection sampling, so every character is equally likely (28^8 ≈ 3.8e11
--     per prefix, and no modulo bias);
--   · spending it costs the last four digits of the phone it was booked with, so the
--     reference alone discloses nothing and cancels nothing.
--
-- Nothing is deleted. Existing BK-XXXXXX references keep working — the lookup accepts
-- both shapes. The only rows that change are cross-clinic duplicates, which cannot
-- coexist under a global unique index: the earliest keeps its reference and the later
-- one is reissued. That is the one rewrite in this section, and it is row-scoped.
-- =============================================================================
do $migration23$
declare
  r record;
  v_last text := '';
  v_new text;
begin
  if public.app_schema_version() >= 23 then
    raise notice 'schema 23 (booking reference credential) already applied - skipping';
    return;
  end if;

  ---------------------------------------------------------------- the helpers
  execute $sql23a$
  -- The alphabet deliberately keeps the legacy letters (no 0/O/1/I/B/S/5) so a
  -- reference can still be dictated down a phone line without a second call.
  create or replace function public.booking_ref_alphabet()
  returns text language sql immutable as $fn$ select 'ACDEFGHJKLMNPQRTUVWXY2346789'::text $fn$;

  -- A clinic's own four characters. Derived from the slug so it needs no new column
  -- and cannot drift: 'sunrise-opd' → 'SUNR'. Blank or symbol-only slugs fall back.
  create or replace function public.clinic_booking_prefix(p_slug text)
  returns text language sql immutable as $fn$
    select coalesce(
      nullif(left(regexp_replace(upper(coalesce(p_slug, '')), '[^A-Z0-9]', '', 'g'), 4), ''),
      'CLIN')
  $fn$;

  -- Eight characters of real entropy. Rejection sampling rather than a bare modulus,
  -- because 256 is not a multiple of 28: a plain `% 28` would make the first four
  -- characters 4% likelier than the rest. Bytes at or above the largest multiple of
  -- the alphabet length are discarded instead (1.6% of draws), so every character is
  -- exactly as likely as every other. Both the modulus and the cut-off are derived
  -- from the alphabet itself, so editing the alphabet cannot quietly reintroduce a
  -- bias — or strand a character that can never be drawn.
  create or replace function public.new_booking_ref(p_prefix text, p_len integer default 8)
  returns text language plpgsql volatile set search_path = public, extensions as $fn$
  declare
    alphabet constant text := 'ACDEFGHJKLMNPQRTUVWXY2346789';
    n integer := char_length(alphabet);
    ceiling integer := 256 - (256 % char_length(alphabet));
    out text := '';
    v integer;
  begin
    while char_length(out) < greatest(6, least(12, coalesce(p_len, 8))) loop
      v := get_byte(gen_random_bytes(1), 0);
      if v < ceiling then
        out := out || substr(alphabet, 1 + (v % n), 1);
      end if;
    end loop;
    return upper(coalesce(nullif(btrim(p_prefix), ''), 'CLIN')) || '-' || out;
  end $fn$;
  $sql23a$;

  ------------------------------------------------- cross-clinic duplicates, if any
  -- A global unique index cannot be created while two clinics share a reference. The
  -- earliest row keeps it (it is the one the patient is holding); every later row is
  -- reissued with the new format so nobody's reference silently starts pointing at
  -- another clinic's appointment.
  for r in
    select a.id, a.booking_ref, c.slug
      from public.appointments a
      join public.clinics c on c.id = a.clinic_id
     where a.booking_ref is not null
       and a.booking_ref in (
         select booking_ref from public.appointments
          where booking_ref is not null
          group by booking_ref having count(*) > 1)
     order by a.booking_ref, a.created_at, a.id
  loop
    if r.booking_ref = v_last then
      loop
        v_new := public.new_booking_ref(public.clinic_booking_prefix(r.slug));
        exit when not exists (select 1 from public.appointments a where a.booking_ref = v_new);
      end loop;
      update public.appointments set booking_ref = v_new where id = r.id;
    else
      v_last := r.booking_ref;
    end if;
  end loop;

  ------------------------------------------------------------- the surfaces
  execute $sql23b$
  -- One reference, one booking, anywhere. The old index was (clinic_id, booking_ref),
  -- which is exactly what let two clinics issue the same reference.
  drop index if exists public.appointments_booking_ref_key;
  create unique index if not exists appointments_booking_ref_global
    on public.appointments (booking_ref) where booking_ref is not null;

  -- public_book, with the new generator. Only the reference lines and the collision
  -- handler differ from schema 17; the slot, hours, flood and duplicate logic is
  -- untouched, so nothing about booking behaviour changes for the patient.
  create or replace function public.public_book(
    p_slug text,
    p_doctor uuid,
    p_date date,
    p_time time,
    p_name text,
    p_phone text,
    p_reason text default '',
    p_client uuid default null)
  returns jsonb language plpgsql security definer set search_path = public, extensions as $fn$
  declare
    c public.clinics;
    d public.staff;
    pat public.patients;
    appt public.appointments;
    existing public.appointments;
    digits text := regexp_replace(coalesce(p_phone, ''), '[^0-9]', '', 'g');
    clean_name text := btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g'));
    ref text := '';
    v_prefix text := '';
    v_constraint text;
    patient_code text;
    seq bigint;
    i integer;
    recent integer;
    v_hours jsonb;
    v_shut text;
  begin
    select * into c from public.clinics where slug = lower(btrim(p_slug));
    if not found or not c.booking_enabled then
      raise exception 'booking:closed' using errcode = 'P0001';
    end if;

    select * into d from public.staff
     where id = p_doctor and clinic_id = c.id and active and role in ('owner', 'doctor');
    if not found then
      raise exception 'booking:doctor' using errcode = 'P0001';
    end if;

    if char_length(clean_name) < 2 or char_length(clean_name) > 80 then
      raise exception 'booking:name' using errcode = 'P0001';
    end if;
    if char_length(digits) not in (10, 11, 12) then
      raise exception 'booking:phone' using errcode = 'P0001';
    end if;
    if p_date < current_date or p_date > current_date + c.booking_horizon_days then
      raise exception 'booking:date' using errcode = 'P0001';
    end if;

    v_shut := public.closed_on(c.closed_weekdays, c.closed_dates, p_date);
    if v_shut is not null then
      raise exception 'booking:dayoff' using errcode = 'P0001';
    end if;
    v_shut := public.closed_on(d.closed_weekdays, d.closed_dates, p_date);
    if v_shut is not null then
      raise exception 'booking:leave' using errcode = 'P0001';
    end if;

    v_hours := public.sessions_or(d.sessions, d.day_start, d.day_end);
    if not public.sessions_has_slot(v_hours, p_time, d.slot_minutes) then
      raise exception 'booking:slot' using errcode = 'P0001';
    end if;
    if p_date = current_date and p_time < localtime + interval '30 minutes' then
      raise exception 'booking:past' using errcode = 'P0001';
    end if;

    perform pg_advisory_xact_lock(hashtextextended(d.id::text || ':' || p_date::text, 0));

    -- Already booked with this doctor that day? The device that made the booking
    -- may collect its reference again (a retried submit); anyone else learns only
    -- that a booking exists — no time, no reference. Handing the reference to a
    -- caller who merely knows the phone number made the phone a credential.
    select a.* into existing
      from public.appointments a
      join public.patients p on p.id = a.patient_id
     where a.doctor_id = d.id and a.scheduled_on = p_date and a.status = 'booked'
       and p.clinic_id = c.id and regexp_replace(p.phone, '[^0-9]', '', 'g') = digits
     order by a.scheduled_at
     limit 1;
    if found then
      if p_client is not null
         and existing.client_id is not null
         and existing.client_id = p_client
         and existing.booking_ref is not null then
        return jsonb_build_object(
          'ref', existing.booking_ref, 'iso', existing.scheduled_on,
          'at', to_char(existing.scheduled_at, 'HH24:MI'),
          'doctor', d.full_name, 'clinic', c.name,
          'minutes', existing.duration_minutes, 'duplicate', true);
      end if;
      raise exception 'booking:already' using errcode = 'P0001';
    end if;

    -- Flood guards: a phone gets three online bookings a day, a clinic forty an
    -- hour. Both are far above real use and cheap enough to count.
    select count(*) into recent
      from public.appointments a
      join public.patients p on p.id = a.patient_id
     where p.clinic_id = c.id and a.source = 'online'
       and regexp_replace(p.phone, '[^0-9]', '', 'g') = digits
       and a.created_at::date = current_date;
    if recent >= 3 then
      raise exception 'booking:toomany' using errcode = 'P0001';
    end if;

    select count(*) into recent
      from public.appointments a
     where a.clinic_id = c.id and a.source = 'online'
       and a.created_at > now() - interval '1 hour';
    if recent >= 40 then
      raise exception 'booking:busy' using errcode = 'P0001';
    end if;

    if exists (select 1 from public.appointments a
                where a.doctor_id = d.id and a.scheduled_on = p_date
                  and a.status <> 'cancelled'
                  and a.scheduled_at < p_time + make_interval(mins => d.slot_minutes)
                  and a.scheduled_at + make_interval(mins => a.duration_minutes) > p_time) then
      raise exception 'booking:slot_taken' using errcode = 'P0001';
    end if;

    perform pg_advisory_xact_lock(hashtextextended('patient:' || c.id::text, 0));
    select * into pat from public.patients p
     where p.clinic_id = c.id and regexp_replace(p.phone, '[^0-9]', '', 'g') = digits
     order by p.created_at
     limit 1;

    if not found then
      select coalesce(max(nullif(regexp_replace(p.code, '[^0-9]', '', 'g'), '')::bigint), 0) + 1
        into seq
        from public.patients p
       where p.clinic_id = c.id and p.code ~ '^PT-[0-9]+$';
      patient_code := 'PT-' || lpad(coalesce(seq, 1)::text, 5, '0');
      insert into public.patients (clinic_id, code, full_name, phone, notes)
      values (c.id, patient_code, clean_name, btrim(p_phone), 'Registered from the online booking page.')
      returning * into pat;
    end if;

    -- Schema 23: the reference is a credential, so it is generated with
    -- gen_random_bytes (a CSPRNG — random() is a predictable LCG seed), carries the
    -- clinic's own prefix, and is unique across *every* clinic rather than within one.
    v_prefix := public.clinic_booking_prefix(c.slug);
    for i in 1..8 loop
      ref := public.new_booking_ref(v_prefix);
      exit when not exists (select 1 from public.appointments a where a.booking_ref = ref);
    end loop;

    begin
      insert into public.appointments
        (clinic_id, patient_id, doctor_id, scheduled_on, scheduled_at, duration_minutes,
         kind, status, reason, source, booking_ref, client_id)
      values
        (c.id, pat.id, d.id, p_date, p_time, d.slot_minutes,
         'New consultation', 'booked', left(coalesce(p_reason, ''), 120), 'online', ref, p_client)
      returning * into appt;
    exception when unique_violation then
      -- Two different indexes can raise this, and they mean opposite things to the
      -- patient: the slot was taken by somebody else, or (astronomically unlikely) the
      -- reference collided. Reading the constraint name is the only way to tell them
      -- apart; before schema 23 every collision was reported as a taken slot.
      get stacked diagnostics v_constraint = constraint_name;
      if v_constraint = 'appointments_booking_ref_global' then
        raise exception 'booking:retry' using errcode = 'P0001';
      end if;
      raise exception 'booking:slot_taken' using errcode = 'P0001';
    end;

    return jsonb_build_object(
      'ref', appt.booking_ref, 'iso', appt.scheduled_on,
      'at', to_char(appt.scheduled_at, 'HH24:MI'),
      'doctor', d.full_name, 'clinic', c.name,
      'minutes', appt.duration_minutes, 'duplicate', false);
  end $fn$;

  revoke all on function public.public_book(text, uuid, date, time, text, text, text, uuid) from public;
  grant execute on function public.public_book(text, uuid, date, time, text, text, text, uuid) to anon, authenticated;

  -- ---------------------------------------------------------------- lookup
  -- The reference alone is no longer enough: the caller must also know the last four
  -- digits of the phone the booking was made with. A wrong reference and a wrong phone
  -- answer identically, so this is not an oracle either way.
  create or replace function public.public_booking_lookup(p_ref text, p_last4 text)
  returns jsonb language plpgsql stable security definer set search_path = public as $fn$
  declare
    a public.appointments;
    c public.clinics;
    d public.staff;
    p public.patients;
    v_ref text := upper(btrim(coalesce(p_ref, '')));
    v_digits text := regexp_replace(coalesce(p_last4, ''), '[^0-9]', '', 'g');
  begin
    if char_length(v_digits) <> 4 or v_ref = '' then
      return jsonb_build_object('found', false);
    end if;

    select a2.* into a
      from public.appointments a2
      join public.patients p2 on p2.id = a2.patient_id
     where a2.booking_ref = v_ref
       and right(regexp_replace(coalesce(p2.phone, ''), '[^0-9]', '', 'g'), 4) = v_digits
     limit 1;
    if not found then
      return jsonb_build_object('found', false);
    end if;

    select * into c from public.clinics where id = a.clinic_id;
    select * into d from public.staff where id = a.doctor_id;
    select * into p from public.patients where id = a.patient_id;

    return jsonb_build_object(
      'found', true,
      'ref', a.booking_ref,
      'iso', a.scheduled_on,
      'at', to_char(a.scheduled_at, 'HH24:MI'),
      'status', a.status,
      'doctor', coalesce(d.full_name, 'the doctor'),
      'clinic', coalesce(c.name, 'the clinic'),
      'phone', coalesce(c.phone, ''),
      'address', coalesce(c.address, ''),
      'patient_first', split_part(coalesce(p.full_name, ''), ' ', 1));
  end $fn$;

  -- ------------------------------------------------------------------ cancel
  -- Same rule for the destructive one: the reference and the phone's last four.
  create or replace function public.public_cancel_booking(p_ref text, p_last4 text)
  returns jsonb language plpgsql security definer set search_path = public as $fn$
  declare
    a public.appointments;
    v_ref text := upper(btrim(coalesce(p_ref, '')));
    v_digits text := regexp_replace(coalesce(p_last4, ''), '[^0-9]', '', 'g');
  begin
    if char_length(v_digits) <> 4 or v_ref = '' then
      return jsonb_build_object('cancelled', false, 'status', 'missing');
    end if;

    select a2.* into a
      from public.appointments a2
      join public.patients p2 on p2.id = a2.patient_id
     where a2.booking_ref = v_ref
       and right(regexp_replace(coalesce(p2.phone, ''), '[^0-9]', '', 'g'), 4) = v_digits
       for update of a2;
    if not found then
      return jsonb_build_object('cancelled', false, 'status', 'missing');
    end if;
    if a.status <> 'booked' then
      return jsonb_build_object('cancelled', false, 'status', a.status);
    end if;
    if a.scheduled_on < current_date then
      return jsonb_build_object('cancelled', false, 'status', 'past');
    end if;

    update public.appointments
       set status = 'cancelled', cancelled_at = now(), updated_at = now()
     where id = a.id;

    return jsonb_build_object('cancelled', true, 'status', 'cancelled');
  end $fn$;

  -- The one-argument versions stay gone: an old caller that still passes only the
  -- reference must fail loudly, not quietly keep working without the phone check.
  drop function if exists public.public_booking_lookup(text);
  drop function if exists public.public_cancel_booking(text);

  revoke all on function public.public_booking_lookup(text, text) from public;
  revoke all on function public.public_cancel_booking(text, text) from public;
  grant execute on function public.public_booking_lookup(text, text) to anon, authenticated;
  grant execute on function public.public_cancel_booking(text, text) to anon, authenticated;
  $sql23b$;

  insert into public.schema_migrations (version, name, app_version, summary)
  values (23, 'booking-ref-credential', '1.46.0',
          'booking references are globally unique, clinic-prefixed and drawn with gen_random_bytes; lookup and cancel require the last four digits of the booking phone')
  on conflict (version) do nothing;

  update public.app_meta set schema_version = 23, applied_at = now(),
    notes = 'booking reference credential: global uniqueness, clinic prefix, CSPRNG, phone last-4 to spend'
   where schema_version < 23;
end $migration23$;



-- =============================================================================
-- §24 · THE ANON SURFACE HAS A SPEED LIMIT
--
-- SEC-09. Schema 23 made a booking reference cost the last four digits of the booking
-- phone. Four digits is ten thousand possibilities: without a counter that is a lock with
-- no wall around it, and `public_booking_lookup` / `public_cancel_booking` — both
-- `grant execute … to anon` — had no limit of any kind. `public_book` had advisory caps
-- (three per phone per day, forty per clinic per hour) but those are counted from
-- *appointments*, so they only slow down attempts that succeed.
--
-- This section adds an attempt counter, checked inside the RPCs before any work is done.
-- The dimensions are chosen so the cheap ones cannot be evaded by lying:
--
--   · the reference itself — the caller cannot fake it, and it is what an attacker who
--     wants one particular patient's booking must hammer;
--   · the reference + caller pair — a flood against one booking from many sources;
--   · the caller — the `x-forwarded-for` the platform sets, falling back to the
--     per-browser device token, and never stored: only a SHA-256 of it is.
--
-- The numbers are in docs/SECURITY.md, because a limit nobody wrote down is a limit
-- nobody can review: book 6/h per caller · lookup 12/h per reference and 6/h per
-- reference+caller · cancel 6/h per reference and 3/h per reference+caller.
--
-- Cost control matters as much as the limit: a naive counter grows a row per device per
-- window, so a flood *becomes* the attack on the counter. Instead each bucket is a fixed
-- ring of 4096 slots keyed by a hash, so the table is bounded whatever arrives, there is
-- no pruning job, and no `delete` (this file stays free of destructive statements). Two
-- callers can share a slot; against limits of 3–30 an hour a collision costs somebody a
-- wait, never correctness.
-- =============================================================================
do $migration24$
begin
  if public.app_schema_version() >= 24 then
    raise notice 'schema 24 (anon rate limits) already applied - skipping';
    return;
  end if;

  execute $sql24a$
  create table if not exists public.anon_rate_counters (
    bucket text not null check (char_length(bucket) between 1 and 40),
    slot integer not null check (slot >= 0 and slot < 4096),
    window_start timestamptz not null default now(),
    hits integer not null default 0,
    primary key (bucket, slot)
  );
  -- Nobody reads this table through the API: it is written only from inside the
  -- SECURITY DEFINER functions below, which run as the owner. RLS on with no policy
  -- means anon and authenticated see nothing, and the revoke says so in the grants.
  alter table public.anon_rate_counters enable row level security;
  revoke all on public.anon_rate_counters from anon, authenticated;
  comment on table public.anon_rate_counters is
    'Fixed-ring attempt counters for the anon booking surface (SEC-09). Bounded by design: 4096 slots per bucket, never pruned, never deleted.';

  -- Who is calling. PostgREST puts request headers in a GUC and the platform proxy sets
  -- x-forwarded-for. Absent (a local run, or a proxy that strips it) an empty string
  -- means "no caller dimension" — the reference dimensions still apply.
  create or replace function public.anon_caller_ip()
  returns text language plpgsql stable as $fn$
  declare
    v_headers jsonb;
    v_first text;
  begin
    begin
      v_headers := current_setting('request.headers', true)::jsonb;
    exception when others then
      -- A malformed or absent header blob is not worth raising on the public booking
      -- page; it just means the caller dimension is unavailable for this request.
      return '';
    end;
    v_first := split_part(coalesce(v_headers ->> 'x-forwarded-for', ''), ',', 1);
    return left(regexp_replace(btrim(v_first), '[^0-9a-fA-F:.]', '', 'g'), 64);
  end $fn$;

  -- Count one attempt and say whether the caller is over budget: TRUE means refuse.
  -- Fixed window, not sliding — cheaper, and a burst across a boundary just gets two
  -- windows. Returns the hit count so the arithmetic is visible in a query.
  create or replace function public.anon_rate_hit(
    p_bucket text,
    p_key text,
    p_limit integer,
    p_window_seconds integer,
    p_slots integer default 4096)
  returns boolean language plpgsql security definer set search_path = public, extensions as $fn$
  declare
    v_slot integer;
    v_hits integer;
  begin
    v_slot := (
      ('x' || substr(encode(digest(coalesce(p_key, ''), 'sha256'), 'hex'), 1, 8))::bit(32)::bigint
      % greatest(1, least(4096, coalesce(p_slots, 4096)))
    )::int;

    insert into public.anon_rate_counters as c (bucket, slot, window_start, hits)
    values (left(p_bucket, 40), v_slot, now(), 1)
    on conflict (bucket, slot) do update
       set hits = case
             when c.window_start <= now() - make_interval(secs => p_window_seconds) then 1
             else c.hits + 1
           end,
           window_start = case
             when c.window_start <= now() - make_interval(secs => p_window_seconds) then now()
             else c.window_start
           end
    returning c.hits into v_hits;

    return v_hits > p_limit;
  end $fn$;

  -- Internal. Only the RPCs below call these, and they run as the owner, so no grant is
  -- needed — and none is given.
  revoke all on function public.anon_caller_ip() from public, anon, authenticated;
  revoke all on function public.anon_rate_hit(text, text, integer, integer, integer) from public, anon, authenticated;
  $sql24a$;

  ------------------------------------------------------------------- public_book
  execute $sql24b$
  create or replace function public.public_book(
    p_slug text,
    p_doctor uuid,
    p_date date,
    p_time time,
    p_name text,
    p_phone text,
    p_reason text default '',
    p_client uuid default null)
  returns jsonb language plpgsql security definer set search_path = public, extensions as $fn$
  declare
    c public.clinics;
    d public.staff;
    pat public.patients;
    appt public.appointments;
    existing public.appointments;
    digits text := regexp_replace(coalesce(p_phone, ''), '[^0-9]', '', 'g');
    clean_name text := btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g'));
    ref text := '';
    v_prefix text := '';
    v_constraint text;
    v_caller text;
    patient_code text;
    seq bigint;
    i integer;
    recent integer;
    v_hours jsonb;
    v_shut text;
  begin
    -- SEC-09. Schema 23 made a reference cost the phone's last four digits; this is the
    -- counter that makes that cost real. Counted before the clinic is looked up, so a
    -- script cannot make the database work by sending nonsense.
    v_caller := coalesce(nullif(btrim(coalesce(p_client::text, '')), ''), public.anon_caller_ip());
    if v_caller <> '' and public.anon_rate_hit('book:caller', v_caller, 6, 3600) then
      raise exception 'booking:slow' using errcode = 'P0001';
    end if;

    select * into c from public.clinics where slug = lower(btrim(p_slug));
    if not found or not c.booking_enabled then
      raise exception 'booking:closed' using errcode = 'P0001';
    end if;

    select * into d from public.staff
     where id = p_doctor and clinic_id = c.id and active and role in ('owner', 'doctor');
    if not found then
      raise exception 'booking:doctor' using errcode = 'P0001';
    end if;

    if char_length(clean_name) < 2 or char_length(clean_name) > 80 then
      raise exception 'booking:name' using errcode = 'P0001';
    end if;
    if char_length(digits) not in (10, 11, 12) then
      raise exception 'booking:phone' using errcode = 'P0001';
    end if;
    if p_date < current_date or p_date > current_date + c.booking_horizon_days then
      raise exception 'booking:date' using errcode = 'P0001';
    end if;

    v_shut := public.closed_on(c.closed_weekdays, c.closed_dates, p_date);
    if v_shut is not null then
      raise exception 'booking:dayoff' using errcode = 'P0001';
    end if;
    v_shut := public.closed_on(d.closed_weekdays, d.closed_dates, p_date);
    if v_shut is not null then
      raise exception 'booking:leave' using errcode = 'P0001';
    end if;

    v_hours := public.sessions_or(d.sessions, d.day_start, d.day_end);
    if not public.sessions_has_slot(v_hours, p_time, d.slot_minutes) then
      raise exception 'booking:slot' using errcode = 'P0001';
    end if;
    if p_date = current_date and p_time < localtime + interval '30 minutes' then
      raise exception 'booking:past' using errcode = 'P0001';
    end if;

    perform pg_advisory_xact_lock(hashtextextended(d.id::text || ':' || p_date::text, 0));

    -- Already booked with this doctor that day? The device that made the booking
    -- may collect its reference again (a retried submit); anyone else learns only
    -- that a booking exists — no time, no reference. Handing the reference to a
    -- caller who merely knows the phone number made the phone a credential.
    select a.* into existing
      from public.appointments a
      join public.patients p on p.id = a.patient_id
     where a.doctor_id = d.id and a.scheduled_on = p_date and a.status = 'booked'
       and p.clinic_id = c.id and regexp_replace(p.phone, '[^0-9]', '', 'g') = digits
     order by a.scheduled_at
     limit 1;
    if found then
      if p_client is not null
         and existing.client_id is not null
         and existing.client_id = p_client
         and existing.booking_ref is not null then
        return jsonb_build_object(
          'ref', existing.booking_ref, 'iso', existing.scheduled_on,
          'at', to_char(existing.scheduled_at, 'HH24:MI'),
          'doctor', d.full_name, 'clinic', c.name,
          'minutes', existing.duration_minutes, 'duplicate', true);
      end if;
      raise exception 'booking:already' using errcode = 'P0001';
    end if;

    -- Flood guards: a phone gets three online bookings a day, a clinic forty an
    -- hour. Both are far above real use and cheap enough to count.
    select count(*) into recent
      from public.appointments a
      join public.patients p on p.id = a.patient_id
     where p.clinic_id = c.id and a.source = 'online'
       and regexp_replace(p.phone, '[^0-9]', '', 'g') = digits
       and a.created_at::date = current_date;
    if recent >= 3 then
      raise exception 'booking:toomany' using errcode = 'P0001';
    end if;

    select count(*) into recent
      from public.appointments a
     where a.clinic_id = c.id and a.source = 'online'
       and a.created_at > now() - interval '1 hour';
    if recent >= 40 then
      raise exception 'booking:busy' using errcode = 'P0001';
    end if;

    if exists (select 1 from public.appointments a
                where a.doctor_id = d.id and a.scheduled_on = p_date
                  and a.status <> 'cancelled'
                  and a.scheduled_at < p_time + make_interval(mins => d.slot_minutes)
                  and a.scheduled_at + make_interval(mins => a.duration_minutes) > p_time) then
      raise exception 'booking:slot_taken' using errcode = 'P0001';
    end if;

    perform pg_advisory_xact_lock(hashtextextended('patient:' || c.id::text, 0));
    select * into pat from public.patients p
     where p.clinic_id = c.id and regexp_replace(p.phone, '[^0-9]', '', 'g') = digits
     order by p.created_at
     limit 1;

    if not found then
      select coalesce(max(nullif(regexp_replace(p.code, '[^0-9]', '', 'g'), '')::bigint), 0) + 1
        into seq
        from public.patients p
       where p.clinic_id = c.id and p.code ~ '^PT-[0-9]+$';
      patient_code := 'PT-' || lpad(coalesce(seq, 1)::text, 5, '0');
      insert into public.patients (clinic_id, code, full_name, phone, notes)
      values (c.id, patient_code, clean_name, btrim(p_phone), 'Registered from the online booking page.')
      returning * into pat;
    end if;

    -- Schema 23: the reference is a credential, so it is generated with
    -- gen_random_bytes (a CSPRNG — random() is a predictable LCG seed), carries the
    -- clinic's own prefix, and is unique across *every* clinic rather than within one.
    v_prefix := public.clinic_booking_prefix(c.slug);
    for i in 1..8 loop
      ref := public.new_booking_ref(v_prefix);
      exit when not exists (select 1 from public.appointments a where a.booking_ref = ref);
    end loop;

    begin
      insert into public.appointments
        (clinic_id, patient_id, doctor_id, scheduled_on, scheduled_at, duration_minutes,
         kind, status, reason, source, booking_ref, client_id)
      values
        (c.id, pat.id, d.id, p_date, p_time, d.slot_minutes,
         'New consultation', 'booked', left(coalesce(p_reason, ''), 120), 'online', ref, p_client)
      returning * into appt;
    exception when unique_violation then
      -- Two different indexes can raise this, and they mean opposite things to the
      -- patient: the slot was taken by somebody else, or (astronomically unlikely) the
      -- reference collided. Reading the constraint name is the only way to tell them
      -- apart; before schema 23 every collision was reported as a taken slot.
      get stacked diagnostics v_constraint = constraint_name;
      if v_constraint = 'appointments_booking_ref_global' then
        raise exception 'booking:retry' using errcode = 'P0001';
      end if;
      raise exception 'booking:slot_taken' using errcode = 'P0001';
    end;

    return jsonb_build_object(
      'ref', appt.booking_ref, 'iso', appt.scheduled_on,
      'at', to_char(appt.scheduled_at, 'HH24:MI'),
      'doctor', d.full_name, 'clinic', c.name,
      'minutes', appt.duration_minutes, 'duplicate', false);
  end $fn$;

  revoke all on function public.public_book(text, uuid, date, time, text, text, text, uuid) from public;
  grant execute on function public.public_book(text, uuid, date, time, text, text, text, uuid) to anon, authenticated;
  $sql24b$;

  ---------------------------------------------------------------------- lookup
  -- Six an hour per caller and twelve an hour per reference take 10,000 guesses to
  -- 833 hours against one booking, and a patient who mistypes twice notices nothing.
  -- Volatile now, because it writes the counter.
  execute $sql24c$
  create or replace function public.public_booking_lookup(p_ref text, p_last4 text, p_client text default null)
  returns jsonb language plpgsql security definer set search_path = public as $fn$
  declare
    a public.appointments;
    c public.clinics;
    d public.staff;
    p public.patients;
    v_ref text := upper(btrim(coalesce(p_ref, '')));
    v_digits text := regexp_replace(coalesce(p_last4, ''), '[^0-9]', '', 'g');
    v_caller text := coalesce(nullif(btrim(coalesce(p_client, '')), ''), public.anon_caller_ip());
  begin
    -- SEC-09. Spent before the work and before the input is validated, so a flood of
    -- malformed attempts costs the flooder as much as a real one.
    if public.anon_rate_hit('lookup:ref', v_ref, 12, 3600)
       or (v_caller <> '' and public.anon_rate_hit('lookup:caller', v_caller, 30, 3600))
       or (v_caller <> '' and public.anon_rate_hit('lookup:pair', v_ref || '|' || v_caller, 6, 3600)) then
      raise exception 'booking:slow' using errcode = 'P0001';
    end if;

    if char_length(v_digits) <> 4 or v_ref = '' then
      return jsonb_build_object('found', false);
    end if;

    select a2.* into a
      from public.appointments a2
      join public.patients p2 on p2.id = a2.patient_id
     where a2.booking_ref = v_ref
       and right(regexp_replace(coalesce(p2.phone, ''), '[^0-9]', '', 'g'), 4) = v_digits
     limit 1;
    if not found then
      return jsonb_build_object('found', false);
    end if;

    select * into c from public.clinics where id = a.clinic_id;
    select * into d from public.staff where id = a.doctor_id;
    select * into p from public.patients where id = a.patient_id;

    return jsonb_build_object(
      'found', true,
      'ref', a.booking_ref,
      'iso', a.scheduled_on,
      'at', to_char(a.scheduled_at, 'HH24:MI'),
      'status', a.status,
      'doctor', coalesce(d.full_name, 'the doctor'),
      'clinic', coalesce(c.name, 'the clinic'),
      'phone', coalesce(c.phone, ''),
      'address', coalesce(c.address, ''),
      'patient_first', split_part(coalesce(p.full_name, ''), ' ', 1));
  end $fn$;

  -- --------------------------------------------------------------------- cancel
  -- Tighter than lookup: cancelling is destructive, and a patient does it once.
  create or replace function public.public_cancel_booking(p_ref text, p_last4 text, p_client text default null)
  returns jsonb language plpgsql security definer set search_path = public as $fn$
  declare
    a public.appointments;
    v_ref text := upper(btrim(coalesce(p_ref, '')));
    v_digits text := regexp_replace(coalesce(p_last4, ''), '[^0-9]', '', 'g');
    v_caller text := coalesce(nullif(btrim(coalesce(p_client, '')), ''), public.anon_caller_ip());
  begin
    if public.anon_rate_hit('cancel:ref', v_ref, 6, 3600)
       or (v_caller <> '' and public.anon_rate_hit('cancel:caller', v_caller, 20, 3600))
       or (v_caller <> '' and public.anon_rate_hit('cancel:pair', v_ref || '|' || v_caller, 3, 3600)) then
      raise exception 'booking:slow' using errcode = 'P0001';
    end if;

    if char_length(v_digits) <> 4 or v_ref = '' then
      return jsonb_build_object('cancelled', false, 'status', 'missing');
    end if;

    select a2.* into a
      from public.appointments a2
      join public.patients p2 on p2.id = a2.patient_id
     where a2.booking_ref = v_ref
       and right(regexp_replace(coalesce(p2.phone, ''), '[^0-9]', '', 'g'), 4) = v_digits
       for update of a2;
    if not found then
      return jsonb_build_object('cancelled', false, 'status', 'missing');
    end if;
    if a.status <> 'booked' then
      return jsonb_build_object('cancelled', false, 'status', a.status);
    end if;
    if a.scheduled_on < current_date then
      return jsonb_build_object('cancelled', false, 'status', 'past');
    end if;

    update public.appointments
       set status = 'cancelled', cancelled_at = now(), updated_at = now()
     where id = a.id;

    return jsonb_build_object('cancelled', true, 'status', 'cancelled');
  end $fn$;

  -- Schema 23's two-argument versions are replaced by these. A browser still holding the
  -- previous bundle gets "Online booking needs schema 24" rather than quietly skipping
  -- the counter.
  drop function if exists public.public_booking_lookup(text, text);
  drop function if exists public.public_cancel_booking(text, text);

  revoke all on function public.public_booking_lookup(text, text, text) from public;
  revoke all on function public.public_cancel_booking(text, text, text) from public;
  grant execute on function public.public_booking_lookup(text, text, text) to anon, authenticated;
  grant execute on function public.public_cancel_booking(text, text, text) to anon, authenticated;
  $sql24c$;

  insert into public.schema_migrations (version, name, app_version, summary)
  values (24, 'anon-rate-limits', '1.46.0',
          'attempt counters inside public_book/lookup/cancel: per reference, per reference+caller and per caller, kept in a bounded hashed ring with no pruning and no deletes')
  on conflict (version) do nothing;

  update public.app_meta set schema_version = 24, applied_at = now(),
    notes = 'anon rate limits: book 6/h per caller, lookup 12/h per ref and 6/h per caller+ref, cancel 6/h per ref and 3/h per caller+ref'
   where schema_version < 24;
end $migration24$;


-- =============================================================================
-- §25 · ARCHIVING A PATIENT IS NOT A FRONT-DESK DECISION
--
-- SEC-04. `patients_update` allows owner, doctor and front desk, and a policy cannot
-- restrict columns — so a front-desk session (the account most likely to be shared, and
-- the one with the weakest credential hygiene) could hide a patient from the register
-- with one REST call, or restore one, whatever the UI offered. `patients_write` had the
-- same hole on insert: a new row could arrive already archived and never appear at all.
-- The rule existed in exactly one place, `permissions.js` → 'patient:archive', which is a
-- client control and therefore not a boundary.
--
-- This section moves the rule into the database, in the same shape as `staff_guard()` and
-- `invoice_guard()`: a BEFORE trigger on the table, so every path — the app, the outbox
-- replay, a curl with a stolen token — meets the same refusal.
--
-- Branch scope on `patients_update` was considered at the same time and deliberately not
-- added; the reasoning is in docs/SECURITY.md ("Patients are a clinic-level record"). In
-- short: `patients_read` is clinic-wide by design, the register is one list per clinic,
-- and a patient may attend two branches. Narrowing only the write would let a scoped
-- desk read a record it could not edit, and hiding a patient from the desk of the branch
-- they are standing in is not a protection anybody wants.
-- =============================================================================
do $migration25$
begin
  if public.app_schema_version() >= 25 then
    raise notice 'schema 25 (patient archive guard) already applied - skipping';
    return;
  end if;

  execute $sql25$
  create or replace function public.patients_guard()
  returns trigger language plpgsql security definer set search_path = public as $fn$
  begin
    -- Service role and migrations have no JWT; they are the operator, not a seat.
    if auth.uid() is null then
      return new;
    end if;

    if tg_op = 'INSERT' then
      -- A row that arrives archived never appears in the register, which is the same
      -- outcome as archiving one and deserves the same rule.
      if new.archived and not public.has_role(new.clinic_id, array['owner','doctor']) then
        raise exception 'only a doctor or owner can archive a patient' using errcode = '42501';
      end if;
      return new;
    end if;

    if new.clinic_id is distinct from old.clinic_id then
      raise exception 'a patient cannot be moved between clinics' using errcode = '42501';
    end if;

    -- Archive and restore are one switch: whoever may hide a record may also bring it
    -- back, and nobody else may do either.
    if new.archived is distinct from old.archived
       and not public.has_role(new.clinic_id, array['owner','doctor']) then
      raise exception 'only a doctor or owner can change archive status' using errcode = '42501';
    end if;

    return new;
  end $fn$;

  drop trigger if exists patients_guard_trg on public.patients;
  create trigger patients_guard_trg before insert or update on public.patients
    for each row execute function public.patients_guard();
  $sql25$;

  insert into public.schema_migrations (version, name, app_version, summary)
  values (25, 'patient-archive-guard', '1.46.0',
          'patients_guard trigger: archive/restore (and an insert that arrives archived) needs owner or doctor; a patient cannot be moved between clinics')
  on conflict (version) do nothing;

  update public.app_meta set schema_version = 25, applied_at = now(),
    notes = 'patient archive guard: archived is owner/doctor only, on insert and update, enforced by trigger'
   where schema_version < 25;
end $migration25$;


-- =============================================================================
-- §26 · WHO WROTE THIS, AND WHO LOOKED
--
-- SEC-03. Every clinical table carried `created_at` / `updated_at` and nothing else —
-- `grep -c "created_by\|updated_by" supabase/schema.sql` returned 0 — with attribution
-- bolted on in three unrelated places (`day_closes.closed_by`, `reminders.sent_by`,
-- `invites.invited_by`). There was no audit table. An EMR has to answer three questions
-- and this one could answer none of them: *who wrote this prescription*, *who changed the
-- fee on this invoice*, *who opened this chart*. Under DPDP 2023 that is the
-- accountability obligation; in a medico-legal dispute it is the difference between "the
-- clinic's record" and "Dr X's record".
--
-- Three parts, and one deliberate restraint:
--
--   1. `created_by` / `updated_by` on the six records tables, filled by trigger from
--      `auth.uid()` — never from the client. An UPDATE cannot rewrite `created_by`, and
--      `updated_by` is the caller, not whatever the patch said.
--   2. `audit_events`: append-only, owner-readable, written by AFTER triggers on the same
--      six tables plus one explicit "chart opened" call from the app.
--   3. The restraint: **the audit stores changed column names, not clinical text.** Values
--      are copied only for a short whitelist of status/money/identity columns. An audit
--      table that duplicates every allergy, note and prescription is a second copy of the
--      medical record with the same protection needs and none of the retention controls —
--      so this one records *that* `allergies` changed and *who* changed it, and leaves the
--      value where it lives. Money, status, role and archive changes keep their values,
--      because those are the ones a dispute is actually about.
-- =============================================================================
do $migration26$
begin
  if public.app_schema_version() >= 26 then
    raise notice 'schema 26 (attribution and audit) already applied - skipping';
    return;
  end if;

  ---------------------------------------------------------------- the columns
  execute $sql26a$
  alter table public.patients add column if not exists created_by uuid;
  alter table public.patients add column if not exists updated_by uuid;
  alter table public.appointments add column if not exists created_by uuid;
  alter table public.appointments add column if not exists updated_by uuid;
  alter table public.consultations add column if not exists created_by uuid;
  alter table public.consultations add column if not exists updated_by uuid;
  alter table public.invoices add column if not exists created_by uuid;
  alter table public.invoices add column if not exists updated_by uuid;
  alter table public.staff add column if not exists created_by uuid;
  alter table public.staff add column if not exists updated_by uuid;
  alter table public.clinics add column if not exists created_by uuid;
  alter table public.clinics add column if not exists updated_by uuid;
  $sql26a$;

  ------------------------------------------------------------- attribution
  -- One function for all six tables. The client can send these columns and it changes
  -- nothing: an UPDATE is attributed to the caller, and `created_by` is copied from the
  -- row that already exists.
  execute $sql26b$
  create or replace function public.attribution()
  returns trigger language plpgsql security definer set search_path = public as $fn$
  begin
    if tg_op = 'INSERT' then
      if new.created_by is null then
        new.created_by := auth.uid();
      end if;
      return new;
    end if;

    new.created_by := old.created_by;
    -- A background job (no JWT) keeps whatever it set; a person is always the caller.
    new.updated_by := coalesce(auth.uid(), old.updated_by);
    return new;
  end $fn$;
  $sql26b$;

  ------------------------------------------------------------------ the log
  execute $sql26c$
  create table if not exists public.audit_events (
    id uuid primary key default gen_random_uuid(),
    clinic_id uuid not null references public.clinics(id) on delete cascade,
    table_name text not null check (char_length(table_name) between 1 and 40),
    row_id uuid,
    action text not null check (action in ('insert','update','delete','view')),
    actor_id uuid,
    actor_role text not null default '',
    at timestamptz not null default now(),
    diff jsonb not null default '{}'::jsonb
  );
  create index if not exists audit_events_clinic_at_idx on public.audit_events (clinic_id, at desc);
  create index if not exists audit_events_row_idx on public.audit_events (table_name, row_id);
  create index if not exists audit_events_actor_idx on public.audit_events (actor_id, at desc);

  alter table public.audit_events enable row level security;
  -- Read: the owner. Nobody else reads the log, and nobody at all edits or removes a row.
  drop policy if exists audit_events_read on public.audit_events;
  create policy audit_events_read on public.audit_events for select to authenticated
    using (public.is_clinic_owner(clinic_id));
  revoke insert, update, delete on public.audit_events from anon, authenticated;
  comment on table public.audit_events is
    'Append-only record of who wrote what and who opened which chart (SEC-03). Values are kept only for status/money/identity columns; clinical text is recorded as a changed column name.';

  -- Append-only is enforced, not documented: an UPDATE or a DELETE on this table raises,
  -- whoever asks. (Row-level security already denies both; this is the second lock, and it
  -- is the one that also stops a future policy mistake.)
  create or replace function public.audit_events_immutable()
  returns trigger language plpgsql as $fn$
  begin
    raise exception 'the audit log is append-only' using errcode = '42501';
  end $fn$;
  drop trigger if exists audit_events_immutable_trg on public.audit_events;
  create trigger audit_events_immutable_trg before update or delete on public.audit_events
    for each row execute function public.audit_events_immutable();
  $sql26c$;

  ---------------------------------------------------------------- the writer
  execute $sql26d$
  -- Columns whose *values* are worth keeping. Everything else is recorded by name only:
  -- see the note at the top of this section.
  create or replace function public.audit_safe_value(p_column text)
  returns boolean language sql immutable as $fn$
    select p_column = any (array[
      'id','clinic_id','branch_id','patient_id','doctor_id','staff_id','appointment_id',
      'status','archived','active','role','code','kind','source','gender','blood_group',
      'total_paise','paid_paise','fee_paise','follow_up_fee_paise','consultation_fee_paise',
      'gst_rate','plan','seats','scheduled_on','scheduled_at','duration_minutes',
      'cancelled_at','voided_at','created_at','updated_at','created_by','updated_by',
      'invited_by','closed_by','sent_by','booking_ref','user_id','slot_minutes',
      'day_start','day_end','follow_up_days','booking_enabled'
    ]);
  $fn$;

  create or replace function public.audit_row()
  returns trigger language plpgsql security definer set search_path = public as $fn$
  declare
    v_before jsonb;
    v_after jsonb;
    v_changed text[] := '{}';
    v_before_safe jsonb := '{}'::jsonb;
    v_after_safe jsonb := '{}'::jsonb;
    v_clinic uuid;
    v_row uuid;
    v_key text;
    v_action text := lower(tg_op);
  begin
    if tg_op = 'DELETE' then
      v_before := to_jsonb(old);
      v_after := '{}'::jsonb;
    elsif tg_op = 'UPDATE' then
      v_before := to_jsonb(old);
      v_after := to_jsonb(new);
    else
      v_before := '{}'::jsonb;
      v_after := to_jsonb(new);
    end if;

    -- `clinics` is the one table whose clinic id is its own id.
    v_clinic := coalesce((v_after ->> 'clinic_id')::uuid, (v_before ->> 'clinic_id')::uuid,
                         nullif(v_after ->> 'id', '')::uuid, nullif(v_before ->> 'id', '')::uuid);
    v_row := coalesce(nullif(v_after ->> 'id', '')::uuid, nullif(v_before ->> 'id', '')::uuid);
    if v_clinic is null then
      return null;                      -- nothing to file it under
    end if;

    if tg_op = 'UPDATE' then
      for v_key in select jsonb_object_keys(v_after) loop
        if v_before -> v_key is distinct from v_after -> v_key then
          v_changed := array_append(v_changed, v_key);
          if public.audit_safe_value(v_key) then
            v_before_safe := v_before_safe || jsonb_build_object(v_key, v_before -> v_key);
            v_after_safe := v_after_safe || jsonb_build_object(v_key, v_after -> v_key);
          end if;
        end if;
      end loop;
      if coalesce(array_length(v_changed, 1), 0) = 0 then
        return null;                    -- a touch with no change is not an event
      end if;
    elsif tg_op = 'INSERT' then
      for v_key in select jsonb_object_keys(v_after) loop
        if public.audit_safe_value(v_key) then
          v_after_safe := v_after_safe || jsonb_build_object(v_key, v_after -> v_key);
        end if;
      end loop;
    else
      for v_key in select jsonb_object_keys(v_before) loop
        if public.audit_safe_value(v_key) then
          v_before_safe := v_before_safe || jsonb_build_object(v_key, v_before -> v_key);
        end if;
      end loop;
    end if;

    insert into public.audit_events (clinic_id, table_name, row_id, action, actor_id, actor_role, diff)
    values (v_clinic, tg_table_name, v_row, v_action, auth.uid(),
            coalesce((select s.role from public.staff s
                       where s.clinic_id = v_clinic and s.user_id = auth.uid() and s.active limit 1), ''),
            jsonb_build_object('changed', to_jsonb(v_changed), 'before', v_before_safe, 'after', v_after_safe));
    return null;
  end $fn$;

  -- One trigger per table, and one attribution trigger beside it.
  drop trigger if exists patients_attribution on public.patients;
  create trigger patients_attribution before insert or update on public.patients
    for each row execute function public.attribution();
  drop trigger if exists patients_audit on public.patients;
  create trigger patients_audit after insert or update or delete on public.patients
    for each row execute function public.audit_row();

  drop trigger if exists appointments_attribution on public.appointments;
  create trigger appointments_attribution before insert or update on public.appointments
    for each row execute function public.attribution();
  drop trigger if exists appointments_audit on public.appointments;
  create trigger appointments_audit after insert or update or delete on public.appointments
    for each row execute function public.audit_row();

  drop trigger if exists consultations_attribution on public.consultations;
  create trigger consultations_attribution before insert or update on public.consultations
    for each row execute function public.attribution();
  drop trigger if exists consultations_audit on public.consultations;
  create trigger consultations_audit after insert or update or delete on public.consultations
    for each row execute function public.audit_row();

  drop trigger if exists invoices_attribution on public.invoices;
  create trigger invoices_attribution before insert or update on public.invoices
    for each row execute function public.attribution();
  drop trigger if exists invoices_audit on public.invoices;
  create trigger invoices_audit after insert or update or delete on public.invoices
    for each row execute function public.audit_row();

  drop trigger if exists staff_attribution on public.staff;
  create trigger staff_attribution before insert or update on public.staff
    for each row execute function public.attribution();
  drop trigger if exists staff_audit on public.staff;
  create trigger staff_audit after insert or update or delete on public.staff
    for each row execute function public.audit_row();

  drop trigger if exists clinics_attribution on public.clinics;
  create trigger clinics_attribution before insert or update on public.clinics
    for each row execute function public.attribution();
  drop trigger if exists clinics_audit on public.clinics;
  create trigger clinics_audit after insert or update or delete on public.clinics
    for each row execute function public.audit_row();
  $sql26d$;

  -------------------------------------------------------- reading and opening
  execute $sql26e$
  -- The "who opened this chart" half. The client asks; the server decides who the caller
  -- is and whether they may see the patient at all, so a hand-written request cannot
  -- attribute an open to somebody else or file one against another clinic.
  create or replace function public.log_chart_open(p_patient uuid)
  returns boolean language plpgsql security definer set search_path = public as $fn$
  declare
    p public.patients;
  begin
    select * into p from public.patients where id = p_patient;
    if not found then
      return false;
    end if;
    if not public.has_role(p.clinic_id, array['owner','doctor','frontdesk']) then
      return false;
    end if;
    insert into public.audit_events (clinic_id, table_name, row_id, action, actor_id, actor_role, diff)
    values (p.clinic_id, 'patients', p.id, 'view', auth.uid(),
            coalesce((select s.role from public.staff s
                       where s.clinic_id = p.clinic_id and s.user_id = auth.uid() and s.active limit 1), ''),
            '{}'::jsonb);
    return true;
  end $fn$;
  revoke all on function public.log_chart_open(uuid) from public, anon;
  grant execute on function public.log_chart_open(uuid) to authenticated;

  -- The owner's read of the log, newest first, with the actor's name resolved. Also the
  -- export path SEC-03 asked for: the client turns this into CSV.
  create or replace function public.audit_trail(p_clinic uuid, p_limit integer default 200)
  returns jsonb language plpgsql stable security definer set search_path = public as $fn$
  declare
    v_limit integer := greatest(1, least(1000, coalesce(p_limit, 200)));
  begin
    if not public.is_clinic_owner(p_clinic) then
      raise exception 'only a clinic owner can read the audit log' using errcode = '42501';
    end if;

    return coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', e.id, 'at', e.at, 'table', e.table_name, 'row_id', e.row_id,
               'action', e.action, 'actor_id', e.actor_id, 'actor_role', e.actor_role,
               'actor', coalesce(nullif(s.full_name, ''), p2.full_name, 'Someone'),
               'changed', coalesce(e.diff -> 'changed', '[]'::jsonb),
               'before', coalesce(e.diff -> 'before', '{}'::jsonb),
               'after', coalesce(e.diff -> 'after', '{}'::jsonb)) order by e.at desc)
        from (select * from public.audit_events a
               where a.clinic_id = p_clinic order by a.at desc limit v_limit) e
        left join public.staff s on s.clinic_id = e.clinic_id and s.user_id = e.actor_id
        left join public.profiles p2 on p2.id = e.actor_id), '[]'::jsonb);
  end $fn$;
  revoke all on function public.audit_trail(uuid, integer) from public, anon;
  grant execute on function public.audit_trail(uuid, integer) to authenticated;
  $sql26e$;

  insert into public.schema_migrations (version, name, app_version, summary)
  values (26, 'attribution-and-audit', '1.46.0',
          'created_by/updated_by filled from the JWT on six records tables; append-only audit_events written by triggers, with values kept only for status/money/identity columns; log_chart_open() and an owner-only audit_trail()')
  on conflict (version) do nothing;

  update public.app_meta set schema_version = 26, applied_at = now(),
    notes = 'attribution and audit: who wrote what, who opened which chart, append-only log with clinical text recorded by column name'
   where schema_version < 26;
end $migration26$;

-- =============================================================================
-- §27 · A CONFIRMED EMAIL IS WHAT CLAIMS A SEAT
--
-- SEC-08. `accept_invite()` handed a seat to whoever was signed in with the invited
-- address — and "signed in" was the whole test, because whether that address had ever
-- been proved belonged to a hosted-project setting (`Confirm email`, on by default and
-- switchable). An invite addressed to `owner@clinic.in` could therefore be claimed by
-- someone who signed up with that address and never opened the mail: the seat, the role
-- and the clinic's data came with it. A guarantee that depends on an operator not
-- flipping a dashboard switch is not a guarantee.
--
-- The fix is one check, in the function that grants the seat: the account claiming the
-- invite must have `email_confirmed_at` set in `auth.users`. That column is written by
-- GoTrue when the confirmation link is followed, it is not in the JWT and cannot be
-- forged by the client, and a `security definer` function reads it as the owner.
--
-- Why not the JWT claim the audit suggested: Supabase's access token does not carry
-- `email_confirmed_at`, so a check on it would have failed closed for *every* invitee —
-- a migration that looks like a fix and breaks the only path it protects. The
-- authoritative row is read instead, and the JWT claim is honoured as well if a future
-- token ever carries it. A missing row fails closed with its own sentence, because "no
-- account" and "confirmed account" must not look alike.
--
-- Everything else about the function is unchanged and is copied from the last
-- definition (§21): branch landing, the `on conflict do nothing` insert, the profile's
-- default clinic.
-- =============================================================================
do $migration27$
begin
  if public.app_schema_version() >= 27 then
    raise notice 'schema 27 (verified-email invites) already applied - skipping';
    return;
  end if;

  execute $sql27a$
  create or replace function public.accept_invite(p_token uuid default null)
  returns uuid language plpgsql security definer set search_path = public as $fn$
  declare
    inv public.invites;
    email_now text;
    v_staff uuid;
    v_confirmed timestamptz;
    v_account_exists boolean;
  begin
    email_now := lower(coalesce(auth.jwt() ->> 'email', ''));
    if email_now = '' then raise exception 'not authenticated' using errcode = '42501'; end if;

    -- The account must exist and its address must have been proved. Both facts come from
    -- `auth.users`, which the client cannot write; the JWT claim is honoured too, if this
    -- project's tokens ever carry it.
    select true, email_confirmed_at into v_account_exists, v_confirmed
      from auth.users where id = auth.uid();
    if not coalesce(v_account_exists, false) then
      raise exception 'this account has no confirmed address' using errcode = '42501';
    end if;
    if v_confirmed is null
       and nullif(auth.jwt() ->> 'email_confirmed_at', '') is null then
      raise exception 'confirm your email address before joining a clinic' using errcode = '42501';
    end if;

    select * into inv from public.invites
      where lower(email) = email_now
        and accepted_at is null
        and expires_at > now()
        and (p_token is null or token = p_token)
      order by created_at desc
      limit 1;
    if inv.id is null then raise exception 'no pending invitation for this email' using errcode = '42501'; end if;

    insert into public.staff (clinic_id, user_id, full_name, role, specialty, qualification, phone, email)
    values (inv.clinic_id, auth.uid(),
            coalesce(nullif(inv.full_name, ''), split_part(email_now, '@', 1)),
            inv.role, inv.specialty, inv.qualification, inv.phone, email_now)
    on conflict do nothing
    returning id into v_staff;
    if v_staff is null then
      select id into v_staff from public.staff
       where clinic_id = inv.clinic_id and user_id = auth.uid()
       limit 1;
    end if;

    if inv.branch_id is not null and v_staff is not null then
      update public.staff_branches
         set active = false, updated_at = now()
       where staff_id = v_staff and branch_id <> inv.branch_id and active;
      insert into public.staff_branches (staff_id, branch_id, active)
      values (v_staff, inv.branch_id, true)
      on conflict (staff_id, branch_id) do update set active = true, updated_at = now();
      update public.profiles
         set active_branch_id = inv.branch_id, branch_scope = 'branch'
       where id = auth.uid();
    end if;

    update public.invites set accepted_at = now() where id = inv.id;
    update public.profiles set default_clinic_id = inv.clinic_id
     where id = auth.uid() and default_clinic_id is null;
    return inv.clinic_id;
  end $fn$;
  revoke all on function public.accept_invite(uuid) from public, anon;
  grant execute on function public.accept_invite(uuid) to authenticated;
  $sql27a$;

  insert into public.schema_migrations (version, name, app_version, summary)
  values (27, 'verified-email-invites', '1.46.0',
          'accept_invite() refuses an address that has never been confirmed, so the invite guarantee no longer depends on a hosted-project setting')
  on conflict (version) do nothing;

  update public.app_meta set schema_version = 27, applied_at = now(),
    notes = 'verified-email invites: a seat is claimed by a confirmed address, checked against auth.users inside accept_invite()'
   where schema_version < 27;
end $migration27$;


-- =============================================================================
-- §28 · THE SCHEMA VERSION IS NOT A PUBLIC TABLE
--
-- SEC-13, and the first half of SEC-12.
--
-- SEC-13. `app_meta` and `schema_migrations` carried `for select to authenticated
-- using (true)` policies, so every signed-in seat of every clinic could read the
-- whole migration history and the notes column — global platform metadata, nothing
-- to do with their clinic, and a standing invitation to read whatever column the
-- next migration adds there. The app never needed the tables: it calls
-- `app_schema_version()`. So the tables stop being readable and the function keeps
-- working, by becoming `security definer` with a pinned search_path — the same
-- shape every other privileged read in this file uses. Both read as the owner and
-- return one integer / one fixed list; nothing about a clinic is in either.
--
-- `app_migrations()` loses its grant to `authenticated`: nothing in the client calls
-- it (the About tab was cut back to the app version by product decision), and a
-- support engineer reads the registry from the SQL editor, where they are already
-- the owner.
--
-- The policies are dropped as well as the grants. A revoke is a grant-table fact and
-- a `using (true)` policy is a policy fact; leaving the policy behind means the next
-- person who grants select re-opens the hole without noticing.
--
-- SEC-12, first half: **guardian consent**. DPDP §9 wants verifiable parental consent
-- before a child's data is processed, and the schema had no place to record who gave
-- it: `patients.dob` and nothing else. Three columns, filled by the desk or the
-- booking form, are what make the notice at collection truthful — the clinic can now
-- name the adult who consented and reach them.
--
-- Verification (an OTP to the guardian) is deliberately *not* claimed here: it is a
-- product decision about how a paediatric front desk works, and `docs/DPDP.md` says
-- plainly that these columns record consent, they do not prove it.
-- =============================================================================
do $migration28$
begin
  if public.app_schema_version() >= 28 then
    raise notice 'schema 28 (metadata privacy + guardian consent) already applied - skipping';
    return;
  end if;

  execute $sql28a$
  create or replace function public.app_schema_version()
  returns integer language sql stable security definer set search_path = public as $fn$
    select schema_version from public.app_meta limit 1;
  $fn$;

  create or replace function public.app_migrations()
  returns table (version integer, name text, app_version text, applied_at timestamptz, summary text)
  language sql stable security definer set search_path = public as $fn$
    select version, name, app_version, applied_at, summary
    from public.schema_migrations order by version desc;
  $fn$;

  revoke all on function public.app_schema_version() from public;
  grant execute on function public.app_schema_version() to authenticated, anon;
  revoke all on function public.app_migrations() from public, anon, authenticated;
  grant execute on function public.app_migrations() to service_role;

  -- Row-level security stays on, and the permissive read policies go: with no policy
  -- the default is denial, so a future grant alone would not re-open the tables.
  alter table public.app_meta enable row level security;
  drop policy if exists app_meta_read on public.app_meta;
  alter table public.schema_migrations enable row level security;
  drop policy if exists schema_migrations_read on public.schema_migrations;

  revoke all on public.app_meta, public.schema_migrations from anon, authenticated;
  $sql28a$;

  execute $sql28b$
  alter table public.patients add column if not exists guardian_name text not null default ''
    check (char_length(guardian_name) <= 120);
  alter table public.patients add column if not exists guardian_phone text not null default ''
    check (char_length(guardian_phone) <= 24);
  alter table public.patients add column if not exists guardian_relation text not null default ''
    check (char_length(guardian_relation) <= 40);
  comment on column public.patients.guardian_name is
    'The adult who consented on behalf of a patient under 18 (DPDP 2023 §9). Records consent; does not prove it.';
  $sql28b$;

  insert into public.schema_migrations (version, name, app_version, summary)
  values (28, 'privacy-baseline', '1.46.0',
          'app_meta and schema_migrations stop being readable and are reached only through definer functions; patients gain guardian name, phone and relation for consent on behalf of a minor')
  on conflict (version) do nothing;

  update public.app_meta set schema_version = 28, applied_at = now(),
    notes = 'metadata privacy - the schema registry is read through a definer function, not a policy - patients carry guardian consent fields'
   where schema_version < 28;
end $migration28$;



-- =============================================================================
-- §29 · SERVER-CONFIRMED PATIENTS (schema 29)
--
-- A patient row is numbered by the clinic and read by everyone in it, so the number
-- cannot come from a browser. Until now `next_patient_code()` derived it as
-- `count(*) + 1` under an advisory lock: archive one patient and the next
-- registration re-issues a code that already belongs to somebody else, and the count
-- was never a reservation — it is a guess that happens to hold when nobody deletes.
--
-- Schema 29 moves the whole write onto the server:
--
--   * `clinic_counters` holds one locked row per (clinic, kind, scope) and is the only
--     allocator. A counter never goes down, so a deleted row cannot free a number.
--   * `write_requests` makes the call idempotent, so a lost response is a lookup
--     rather than a guess and a retry cannot register the same patient twice.
--   * `upsert_patient()` does the whole write in one transaction — authorise, allocate,
--     insert or update, record the request — and returns the committed row.
--   * the direct insert/update/delete grants *and* policies on `public.patients` go, so
--     an old deployed build or a script cannot bypass any of it. The safety stop
--     becomes a property of the database instead of a property of the build in the
--     clinic.
--
-- What this does not do: nothing in the UI calls the function yet. The live guard on
-- patient writes stays until the screen that writes them is repointed, which is the
-- next step in docs/SERVER-CONFIRMED-WRITES.md. Applying this migration is safe on its
-- own, and re-running it is a no-op.
-- =============================================================================
do $migration29$
begin
  if public.app_schema_version() >= 29 then
    raise notice 'schema 29 (server-confirmed patients) already applied - skipping';
    return;
  end if;

  execute $sql29a$
  create table if not exists public.clinic_counters (
    clinic_id uuid not null references public.clinics(id) on delete cascade,
    kind text not null check (kind in ('patient','invoice','token')),
    scope text not null default '' check (char_length(scope) <= 40),
    next_value bigint not null default 1 check (next_value > 0),
    primary key (clinic_id, kind, scope)
  );
  comment on table public.clinic_counters is
    'The only allocator of patient codes, invoice numbers and tokens. One locked row per (clinic, kind, scope); a counter never moves backwards, so a deleted row cannot hand its number to the next patient.';

  create table if not exists public.write_requests (
    clinic_id uuid not null references public.clinics(id) on delete cascade,
    request_id uuid not null,
    rpc text not null check (char_length(rpc) <= 40),
    result jsonb not null,
    created_at timestamptz not null default now(),
    primary key (clinic_id, request_id)
  );
  comment on table public.write_requests is
    'Idempotency keys for server-confirmed writes. A replayed request returns what the first attempt committed, so a lost response cannot become a second patient, a second payment or a second invoice.';

  -- Neither table is reachable through a policy: definer functions only.
  alter table public.clinic_counters enable row level security;
  alter table public.write_requests enable row level security;
  revoke all on public.clinic_counters, public.write_requests from anon, authenticated;
  $sql29a$;

  -- Start each clinic's patient counter after the highest code the client-side allocator
  -- already handed out, so the first server-allocated patient cannot collide with an
  -- existing one. A clinic whose codes carry no digits starts at 1.
  execute $sql29a2$
  insert into public.clinic_counters (clinic_id, kind, scope, next_value)
  select p.clinic_id, 'patient', '',
         coalesce(max(nullif(regexp_replace(p.code, '\D', '', 'g'), '')::bigint), 0) + 1
    from public.patients p
   group by p.clinic_id
  on conflict (clinic_id, kind, scope) do nothing;
  $sql29a2$;

  execute $sql29b$
  create or replace function public.next_counter(p_clinic uuid, p_kind text, p_scope text default '')
  returns bigint language plpgsql security definer set search_path = public as $fn$
  declare n bigint;
  begin
    insert into public.clinic_counters (clinic_id, kind, scope)
    values (p_clinic, p_kind, coalesce(p_scope, ''))
    on conflict (clinic_id, kind, scope) do nothing;

    -- The UPDATE takes the row lock, so two concurrent callers serialise here — not in a
    -- count that they both read before either wrote.
    update public.clinic_counters
       set next_value = next_value + 1
     where clinic_id = p_clinic and kind = p_kind and scope = coalesce(p_scope, '')
    returning next_value - 1 into n;

    return n;
  end $fn$;
  $sql29b$;

  execute $sql29c$
  create or replace function public.upsert_patient(p_request_id uuid, p_patient jsonb)
  returns public.patients
  language plpgsql security definer set search_path = public as $fn$
  declare
    v_clinic uuid;
    v_id uuid;
    v_row public.patients;
    v_prior jsonb;
    v_tags text[];
  begin
    if p_request_id is null then
      raise exception 'a request id is required - it is what makes a retry safe' using errcode = '22023';
    end if;
    if p_patient is null or jsonb_typeof(p_patient) <> 'object' then
      raise exception 'the patient payload must be an object' using errcode = '22023';
    end if;

    v_clinic := nullif(p_patient->>'clinic_id', '')::uuid;
    if v_clinic is null then
      raise exception 'a clinic id is required' using errcode = '22023';
    end if;
    if auth.uid() is null then
      raise exception 'sign in first' using errcode = '42501';
    end if;
    -- The clinic id comes from the payload, so it is trusted only after this check binds the
    -- caller to it. There is no path in which the body decides its own audience.
    if not public.has_role(v_clinic, array['owner','doctor','frontdesk']) then
      raise exception 'not allowed to write patient records in this clinic' using errcode = '42501';
    end if;
    if not public.clinic_can_write(v_clinic) then
      raise exception 'this clinic licence is read-only - renew it before writing patient records' using errcode = '42501';
    end if;

    -- A replay returns what the first attempt committed, whatever that was.
    select w.result into v_prior from public.write_requests w
     where w.clinic_id = v_clinic and w.request_id = p_request_id;
    if v_prior is not null then
      select * into v_row from public.patients
       where clinic_id = v_clinic and id = (v_prior->>'id')::uuid;
      if v_row.id is null then
        raise exception 'that request was committed for a patient that no longer exists' using errcode = 'P0002';
      end if;
      return v_row;
    end if;

    select coalesce(array_agg(t), '{}'::text[]) into v_tags
      from jsonb_array_elements_text(coalesce(p_patient->'tags', '[]'::jsonb)) as t;

    v_id := nullif(p_patient->>'id', '')::uuid;

    if v_id is null then
      -- The code is allocated here, in this transaction, and never accepted from the caller.
      insert into public.patients (
        clinic_id, code, full_name, phone, email, gender, dob, age_years, blood_group,
        address, city, emergency_contact, tags, allergies, notes,
        guardian_name, guardian_phone, guardian_relation, archived
      ) values (
        v_clinic,
        'PT-' || lpad(public.next_counter(v_clinic, 'patient')::text, 5, '0'),
        btrim(coalesce(p_patient->>'full_name', '')),
        coalesce(p_patient->>'phone', ''),
        coalesce(p_patient->>'email', ''),
        coalesce(nullif(p_patient->>'gender', ''), 'Other'),
        nullif(p_patient->>'dob', '')::date,
        nullif(p_patient->>'age_years', '')::integer,
        coalesce(p_patient->>'blood_group', ''),
        coalesce(p_patient->>'address', ''),
        coalesce(p_patient->>'city', ''),
        coalesce(p_patient->>'emergency_contact', ''),
        v_tags,
        coalesce(p_patient->>'allergies', ''),
        coalesce(p_patient->>'notes', ''),
        coalesce(p_patient->>'guardian_name', ''),
        coalesce(p_patient->>'guardian_phone', ''),
        coalesce(p_patient->>'guardian_relation', ''),
        coalesce((p_patient->>'archived')::boolean, false)
      ) returning * into v_row;
    else
      -- An absent key means "leave it alone"; a present key means "set it", and an empty
      -- string clears a text field. `tags`, `dob` and `archived` are only touched when the
      -- caller actually sent them, so a partial form cannot silently wipe them.
      update public.patients p set
        full_name = case when p_patient ? 'full_name' then btrim(coalesce(p_patient->>'full_name', '')) else p.full_name end,
        phone = case when p_patient ? 'phone' then coalesce(p_patient->>'phone', '') else p.phone end,
        email = case when p_patient ? 'email' then coalesce(p_patient->>'email', '') else p.email end,
        gender = case when p_patient ? 'gender' then coalesce(nullif(p_patient->>'gender', ''), 'Other') else p.gender end,
        dob = case when p_patient ? 'dob' then nullif(p_patient->>'dob', '')::date else p.dob end,
        age_years = case when p_patient ? 'age_years' then nullif(p_patient->>'age_years', '')::integer else p.age_years end,
        blood_group = case when p_patient ? 'blood_group' then coalesce(p_patient->>'blood_group', '') else p.blood_group end,
        address = case when p_patient ? 'address' then coalesce(p_patient->>'address', '') else p.address end,
        city = case when p_patient ? 'city' then coalesce(p_patient->>'city', '') else p.city end,
        emergency_contact = case when p_patient ? 'emergency_contact' then coalesce(p_patient->>'emergency_contact', '') else p.emergency_contact end,
        tags = case when p_patient ? 'tags' then v_tags else p.tags end,
        allergies = case when p_patient ? 'allergies' then coalesce(p_patient->>'allergies', '') else p.allergies end,
        notes = case when p_patient ? 'notes' then coalesce(p_patient->>'notes', '') else p.notes end,
        guardian_name = case when p_patient ? 'guardian_name' then coalesce(p_patient->>'guardian_name', '') else p.guardian_name end,
        guardian_phone = case when p_patient ? 'guardian_phone' then coalesce(p_patient->>'guardian_phone', '') else p.guardian_phone end,
        guardian_relation = case when p_patient ? 'guardian_relation' then coalesce(p_patient->>'guardian_relation', '') else p.guardian_relation end,
        archived = case when p_patient ? 'archived' then coalesce((p_patient->>'archived')::boolean, p.archived) else p.archived end
       where p.id = v_id and p.clinic_id = v_clinic
      returning * into v_row;

      if v_row.id is null then
        raise exception 'that patient is not in this clinic' using errcode = 'P0002';
      end if;
    end if;

    insert into public.write_requests (clinic_id, request_id, rpc, result)
    values (v_clinic, p_request_id, 'upsert_patient', jsonb_build_object('id', v_row.id))
    on conflict (clinic_id, request_id) do nothing;

    return v_row;
  end $fn$;
  $sql29c$;

  -- Reached over RPC, never directly: the allocator is definer-only and the write function is
  -- granted to signed-in callers, where it authorises for itself.
  revoke all on function public.next_counter(uuid, text, text) from public, anon, authenticated;
  revoke all on function public.upsert_patient(uuid, jsonb) from public, anon;
  grant execute on function public.upsert_patient(uuid, jsonb) to authenticated;

  -- The stop becomes the database's. Policies go with the grants: a revoke is a grant-table
  -- fact and `using (true)` is a policy fact, so leaving the policy behind means the next
  -- person who grants insert re-opens the hole without noticing.
  revoke insert, update, delete on public.patients from anon, authenticated;
  drop policy if exists patients_write on public.patients;
  drop policy if exists patients_update on public.patients;
  drop policy if exists patients_delete on public.patients;

  insert into public.schema_migrations (version, name, app_version, summary)
  values (29, 'server-confirmed-patients', '1.47.0',
          'patients are written only by upsert_patient(): clinic_counters allocates the code under a row lock, write_requests makes the call idempotent, and the direct insert, update and delete grants and policies are revoked so no build can bypass it')
  on conflict (version) do nothing;

  update public.app_meta set schema_version = 29, applied_at = now(),
    notes = 'server-confirmed writes (1/6) - a patient row is allocated, numbered and committed by the database, and no client may write patients directly'
   where schema_version < 29;
end $migration29$;


-- =============================================================================
-- §30 · SERVER-CONFIRMED TOKENS (schema 30)
--
-- Row 2 of `docs/SERVER-CONFIRMED-WRITES.md`. `issue_token()` has existed since schema 2 and does
-- the hard part correctly — it re-authorises the patient and the doctor against the caller's
-- clinic, takes `pg_advisory_xact_lock(hashtext(doctor || today))` and reads `max(token_no) + 1`.
-- What it could not do is lose a race with itself: the advisory lock covers *its own* insert, and
-- the client was not calling it. `TokenForm` allocated the number from `nextTokenNo(appointments)`
-- and inserted the row through the queue, so two desks on a stale board could both be told T-07.
-- A duplicated token is two people called to the same consultation.
--
-- Three things change:
--
--   1. `issue_token_confirmed(request_id, payload)` is the only way to issue one now. The number
--      comes from `clinic_counters` (kind `token`, scope = md5(doctor||day)) — the allocator §29
--      built for patient codes — under a row lock, so the counter cannot hand out a number twice
--      even if a row is deleted. It is idempotent on `request_id`, so a lost response is a lookup
--      and not a second patient in the queue.
--   2. **One token per patient per day, enforced by the database.** The desk already refused a
--      second number for the same patient (`token-policy.mjs`), from a board that could be seconds
--      old, on another device. The rule now lives where the row is written: an existing token for
--      today is returned with `existing: true`, not duplicated.
--   3. **The licence gate.** `issue_token()` never asked `clinic_can_write()`, so a lapsed clinic
--      could keep issuing tokens — the one screen a front desk cannot work without. Both functions
--      refuse now, with the same wording the patient path uses.
--
-- `insert` on `appointments` is revoked from signed-in callers: every insert in this file is inside
-- a definer function (booking, reschedule, seed, this one), and the client's own insert path was
-- already refused by `GUARDED_FINAL_TABLES`. Updates stay granted — calling the next patient,
-- marking arrival and no-show are confirm-first edits of a row that already exists, and they are
-- not what numbering is about.
--
-- The legacy `issue_token()` is kept, not dropped: `schema-tests.sql` calls it directly, and a
-- clinic mid-upgrade may still have the old build cached. It gains the gate and nothing else.
-- =============================================================================
do $migration30$
begin
  if public.app_schema_version() >= 30 then
    raise notice 'schema 30 (server-confirmed tokens) already applied - skipping';
    return;
  end if;

  execute $sql30a$
  create or replace function public.issue_token_confirmed(p_request_id uuid, p_token jsonb)
  returns jsonb language plpgsql security definer set search_path = public as $fn$
  declare
    v_clinic uuid;
    v_patient uuid;
    v_doctor uuid;
    v_staff public.staff;
    v_kind text;
    v_reason text;
    v_duration integer;
    v_priority boolean;
    v_prior jsonb;
    v_existing public.appointments;
    v_row public.appointments;
    v_scope text;
    v_no bigint;
    v_slot time;
    v_out jsonb;
  begin
    if p_request_id is null then
      raise exception 'a request id is required' using errcode = '22023';
    end if;
    if p_token is null or jsonb_typeof(p_token) <> 'object' then
      raise exception 'a token payload is required' using errcode = '22023';
    end if;

    v_clinic := nullif(btrim(coalesce(p_token->>'clinic_id', '')), '')::uuid;
    if v_clinic is null then
      raise exception 'the clinic is required' using errcode = '22023';
    end if;
    if not public.has_role(v_clinic, array['owner', 'doctor', 'frontdesk']) then
      raise exception 'not a member of this clinic' using errcode = '42501';
    end if;

    -- A replayed request returns what the first attempt committed. Read before the licence gate so
    -- a token that was issued while the clinic was current is still re-readable after it lapses.
    select w.result into v_prior from public.write_requests w
     where w.clinic_id = v_clinic and w.request_id = p_request_id;
    if v_prior is not null then
      return v_prior;
    end if;

    if not public.clinic_can_write(v_clinic) then
      raise exception 'this clinic licence is read-only - renew it before issuing tokens'
        using errcode = '42501';
    end if;

    v_patient := nullif(btrim(coalesce(p_token->>'patient_id', '')), '')::uuid;
    v_doctor := nullif(btrim(coalesce(p_token->>'doctor_id', '')), '')::uuid;
    v_kind := coalesce(nullif(btrim(coalesce(p_token->>'kind', '')), ''), 'New consultation');
    v_reason := coalesce(p_token->>'reason', '');
    v_duration := coalesce(nullif(btrim(coalesce(p_token->>'duration_minutes', '')), '')::integer, 15);
    v_priority := lower(coalesce(p_token->>'priority', 'normal')) = 'urgent';

    if v_patient is null then
      raise exception 'a patient is required' using errcode = '22023';
    end if;
    if not exists (select 1 from public.patients p where p.id = v_patient and p.clinic_id = v_clinic) then
      raise exception 'patient does not belong to this clinic' using errcode = '42501';
    end if;
    if v_doctor is null then
      raise exception 'a doctor is required' using errcode = '22023';
    end if;
    select * into v_staff from public.staff s
      where s.id = v_doctor and s.clinic_id = v_clinic and s.active;
    if v_staff.id is null then
      raise exception 'doctor does not belong to this clinic' using errcode = '42501';
    end if;

    -- One token per patient per day. Not a preference: two numbers is two names on the display and
    -- two possible bills.
    select * into v_existing from public.appointments a
     where a.clinic_id = v_clinic and a.patient_id = v_patient and a.scheduled_on = current_date
       and a.token_no is not null and coalesce(a.status, '') <> 'cancelled'
     order by a.token_no
     limit 1;
    if v_existing.id is not null then
      v_out := jsonb_build_object('existing', true, 'token', to_jsonb(v_existing));
      insert into public.write_requests (clinic_id, request_id, rpc, result)
      values (v_clinic, p_request_id, 'issue_token', v_out)
      on conflict (clinic_id, request_id) do nothing;
      return v_out;
    end if;

    -- The allocator. The scope is md5(doctor || day) rather than the readable pair because the
    -- column is capped at 40 characters and a uuid plus a date is 47; a hash is still one row per
    -- doctor per day, which is all the lock needs.
    v_scope := md5(v_doctor::text || ':' || current_date::text);
    insert into public.clinic_counters (clinic_id, kind, scope, next_value)
    select v_clinic, 'token', v_scope,
           coalesce((select max(a.token_no) from public.appointments a
                      where a.doctor_id = v_doctor and a.scheduled_on = current_date), 0) + 1
    on conflict (clinic_id, kind, scope) do nothing;

    update public.clinic_counters c
       set next_value = c.next_value + 1
     where c.clinic_id = v_clinic and c.kind = 'token' and c.scope = v_scope
    returning c.next_value - 1 into v_no;

    -- The first free slot for the day, so the slip can print a time the doctor will recognise.
    -- The first free slot for the day, enumerated as an offset from `day_start`.
    --
    -- Not `generate_series(time, time, interval)`: that overload does not exist (it is not in
    -- PostgreSQL, and the legacy function below used it — which is how a live token could fail
    -- before it ever reached its insert, invisible because the live path was refused upstream).
    -- A numbers series and `time + interval` are portable and need no date anchoring.
    select coalesce(v_staff.day_start, time '09:00')
             + (n * (v_duration || ' minutes')::interval) into v_slot
      from generate_series(0, 96) n
     where coalesce(v_staff.day_start, time '09:00') + (n * (v_duration || ' minutes')::interval)
             <= coalesce(v_staff.day_end, time '18:00') - (v_duration || ' minutes')::interval
       and not exists (
         select 1 from public.appointments a
         where a.doctor_id = v_doctor and a.scheduled_on = current_date
           and a.scheduled_at = coalesce(v_staff.day_start, time '09:00')
                                + (n * (v_duration || ' minutes')::interval))
     order by n
     limit 1;
    v_slot := coalesce(v_slot, localtime(0));

    insert into public.appointments
      (clinic_id, patient_id, doctor_id, scheduled_on, scheduled_at, duration_minutes,
       kind, reason, source, status, token_no, notes)
    values (v_clinic, v_patient, v_doctor, current_date, v_slot, v_duration,
            v_kind, v_reason, 'walk-in', 'checked-in', v_no::integer,
            case when v_priority then 'Priority token' else '' end)
    returning * into v_row;

    v_out := jsonb_build_object('existing', false, 'token', to_jsonb(v_row));
    insert into public.write_requests (clinic_id, request_id, rpc, result)
    values (v_clinic, p_request_id, 'issue_token', v_out)
    on conflict (clinic_id, request_id) do nothing;

    return v_out;
  end $fn$;
  $sql30a$;

  revoke all on function public.issue_token_confirmed(uuid, jsonb) from public, anon;
  grant execute on function public.issue_token_confirmed(uuid, jsonb) to authenticated;

  -- The legacy function stays callable and gains the gate it never had.
  execute $sql30b$
  create or replace function public.issue_token(
    p_clinic uuid, p_patient uuid, p_doctor uuid,
    p_kind text default 'New consultation',
    p_reason text default '',
    p_duration integer default 15
  ) returns public.appointments
  language plpgsql security definer set search_path = public as $$
  declare
    tok integer;
    slot time;
    staff_row public.staff;
    patient_ok uuid;
    row_out public.appointments;
  begin
    if not public.has_role(p_clinic, array['owner','doctor','frontdesk']) then
      raise exception 'not a member of this clinic' using errcode = '42501';
    end if;

    -- Schema 30. This function predates the licence gate and could keep a lapsed clinic working.
    if not public.clinic_can_write(p_clinic) then
      raise exception 'this clinic licence is read-only - renew it before issuing tokens'
        using errcode = '42501';
    end if;

    select id into patient_ok from public.patients where id = p_patient and clinic_id = p_clinic;
    if patient_ok is null then
      raise exception 'patient does not belong to this clinic' using errcode = '42501';
    end if;

    select * into staff_row from public.staff
      where id = p_doctor and clinic_id = p_clinic and active;
    if staff_row.id is null then
      raise exception 'doctor does not belong to this clinic' using errcode = '42501';
    end if;

    perform pg_advisory_xact_lock(hashtext(p_doctor::text || current_date::text));

    select coalesce(max(token_no), 0) + 1 into tok from public.appointments
      where doctor_id = p_doctor and scheduled_on = current_date;

    select staff_row.day_start + (n * interval '15 min') into slot
      from generate_series(0, 95) n
     where staff_row.day_start + (n * interval '15 min')
             <= staff_row.day_end - interval '15 min'
       and not exists (
         select 1 from public.appointments a
         where a.doctor_id = p_doctor and a.scheduled_on = current_date
           and a.scheduled_at = staff_row.day_start + (n * interval '15 min'))
     order by n limit 1;
    slot := coalesce(slot, current_time);

    insert into public.appointments
      (clinic_id, patient_id, doctor_id, scheduled_on, scheduled_at, duration_minutes, kind, reason, source, status, token_no)
    values (p_clinic, p_patient, p_doctor, current_date, slot, coalesce(p_duration, 15),
            coalesce(p_kind, 'New consultation'), coalesce(p_reason, ''), 'walk-in', 'checked-in', tok)
    returning * into row_out;

    return row_out;
  end $$;
  $sql30b$;

  grant execute on function public.issue_token(uuid, uuid, uuid, text, text, integer) to authenticated;

  -- Numbering is the database's now. Every insert into this table in this file is inside a definer
  -- function, and the client's own insert path was already refused by GUARDED_FINAL_TABLES, so the
  -- revoke changes no working behaviour — it removes the way around the allocator.
  revoke insert on public.appointments from anon, authenticated;

  insert into public.schema_migrations (version, name, app_version, summary)
  values (30, 'server-confirmed-tokens', '1.48.0',
          'tokens are issued by issue_token_confirmed(): clinic_counters allocates the number under a row lock, write_requests makes the call idempotent, one token per patient per day is enforced by the database, and appointments.insert is revoked from signed-in callers so no build can number a token itself')
  on conflict (version) do nothing;

  update public.app_meta set schema_version = 30, applied_at = now(),
    notes = 'server-confirmed writes (2/6) - a token number is allocated and committed by the database, and the licence gate covers token issuance'
   where schema_version < 30;
end $migration30$;


-- =============================================================================
-- §31 · SERVER-CONFIRMED BOOKINGS (schema 31)
--
-- Row 3 of `docs/SERVER-CONFIRMED-WRITES.md`, and the biggest hole left: a clinic books tomorrow's
-- patients, and the desk had no server-confirmed way to do it. `AppointmentForm` wrote the row through
-- the queue, so a booking made while the connection was flaky was a booking the clinic believed in and
-- the database had never heard of.
--
-- What the server guarantees (`book_appointment`), in one transaction:
--
--   1. **The patient and the doctor belong to this clinic**, re-authorised from the ids in the payload
--      — the same rule `issue_token()` has had since schema 2, applied to bookings.
--   2. **No double-booking.** Two desks holding the same calendar both see 10:00 free; one of them must
--      lose. The check runs under `pg_advisory_xact_lock(doctor, day)`, and §31's optional exclusion
--      constraint (`appointments_no_double_booking`) makes it unbypassable even from the SQL editor.
--   3. **A walk-in token and a booked appointment are different things.** Tokens are excluded from both
--      the overlap check and the constraint: a queue legitimately has several patients waiting in the
--      same window, and a constraint that forbade it would break the front desk's main screen.
--   4. **Neither in the past.** `scheduled_on >= current_date` is refused here, not only in the form.
--   5. **Exactly once.** Idempotent on `request_id`, so a lost response is a lookup, not a second
--      appointment.
--
-- Reschedule is the same call with `id` set: the row must exist in this clinic and still be `booked`.
-- Cancelling stays where it is (a status edit of a row that exists) — it is not a booking decision.
--
-- The exclusion constraint is **not** created here. It is a data operation, not a code one: it must not
-- be born inside a paste that could fail halfway, and a clinic with pre-existing overlaps needs to see
-- them first. `docs/SERVER-CONFIRMED-WRITES.md` carries the statement and the check to run before it.
-- =============================================================================
do $migration31$
begin
  if public.app_schema_version() >= 31 then
    raise notice 'schema 31 (server-confirmed bookings) already applied - skipping';
    return;
  end if;

  execute $sql31a$
  create or replace function public.book_appointment(p_request_id uuid, p_appointment jsonb)
  returns jsonb language plpgsql security definer set search_path = public as $fn$
  declare
    v_clinic uuid;
    v_id uuid;
    v_patient uuid;
    v_doctor uuid;
    v_on date;
    v_at time;
    v_duration integer;
    v_kind text;
    v_source text;
    v_reason text;
    v_notes text;
    v_prior jsonb;
    v_row public.appointments;
    v_current public.appointments;
    v_clash public.appointments;
    v_out jsonb;
  begin
    if p_request_id is null then
      raise exception 'a request id is required' using errcode = '22023';
    end if;
    if p_appointment is null or jsonb_typeof(p_appointment) <> 'object' then
      raise exception 'an appointment payload is required' using errcode = '22023';
    end if;

    v_clinic := nullif(btrim(coalesce(p_appointment->>'clinic_id', '')), '')::uuid;
    if v_clinic is null then
      raise exception 'the clinic is required' using errcode = '22023';
    end if;
    if not public.has_role(v_clinic, array['owner', 'doctor', 'frontdesk']) then
      raise exception 'not a member of this clinic' using errcode = '42501';
    end if;

    select w.result into v_prior from public.write_requests w
     where w.clinic_id = v_clinic and w.request_id = p_request_id;
    if v_prior is not null then
      return v_prior;
    end if;

    if not public.clinic_can_write(v_clinic) then
      raise exception 'this clinic licence is read-only - renew it before booking appointments'
        using errcode = '42501';
    end if;

    v_id := nullif(btrim(coalesce(p_appointment->>'id', '')), '')::uuid;
    v_patient := nullif(btrim(coalesce(p_appointment->>'patient_id', '')), '')::uuid;
    v_doctor := nullif(btrim(coalesce(p_appointment->>'doctor_id', '')), '')::uuid;
    v_on := nullif(btrim(coalesce(p_appointment->>'scheduled_on', '')), '')::date;
    v_at := nullif(btrim(coalesce(p_appointment->>'scheduled_at', '')), '')::time;
    v_duration := coalesce(nullif(btrim(coalesce(p_appointment->>'duration_minutes', '')), '')::integer, 15);
    v_kind := coalesce(nullif(btrim(coalesce(p_appointment->>'kind', '')), ''), 'New consultation');
    v_source := coalesce(nullif(btrim(coalesce(p_appointment->>'source', '')), ''), 'walk-in');
    v_reason := coalesce(p_appointment->>'reason', '');
    v_notes := coalesce(p_appointment->>'notes', '');

    if v_patient is null or v_doctor is null or v_on is null or v_at is null then
      raise exception 'a patient, a doctor, a date and a time are required' using errcode = '22023';
    end if;
    if v_duration not between 5 and 240 then
      raise exception 'a visit is between 5 and 240 minutes' using errcode = '22023';
    end if;
    if v_on < current_date then
      raise exception 'that date is in the past - choose today or a later date' using errcode = '22023';
    end if;

    if not exists (select 1 from public.patients p where p.id = v_patient and p.clinic_id = v_clinic) then
      raise exception 'patient does not belong to this clinic' using errcode = '42501';
    end if;
    if not exists (select 1 from public.staff s where s.id = v_doctor and s.clinic_id = v_clinic and s.active) then
      raise exception 'doctor does not belong to this clinic' using errcode = '42501';
    end if;

    -- One desk wins the slot. The lock is per doctor per day, so two different doctors never wait on
    -- each other and two desks booking the same doctor on the same day always do.
    perform pg_advisory_xact_lock(hashtext(v_doctor::text || v_on::text));

    -- Overlap, not equality: `unique (doctor_id, scheduled_on, scheduled_at)` already stops two rows
    -- sharing a start time, and it did nothing about 10:00 + 30 minutes against 10:15.
    select * into v_clash from public.appointments a
     where a.clinic_id = v_clinic
       and a.doctor_id = v_doctor
       and a.scheduled_on = v_on
       and a.token_no is null
       and coalesce(a.status, '') <> 'cancelled'
       and (v_id is null or a.id <> v_id)
       and a.scheduled_at < (v_at + (v_duration || ' minutes')::interval)
       and v_at < (a.scheduled_at + (a.duration_minutes || ' minutes')::interval)
     order by a.scheduled_at
     limit 1;
    if v_clash.id is not null then
      raise exception 'that time is already taken for this doctor (% for % minutes) - choose another slot',
        to_char(v_clash.scheduled_at, 'HH24:MI'), v_clash.duration_minutes
        using errcode = '23P01';
    end if;

    if v_id is null then
      insert into public.appointments
        (clinic_id, patient_id, doctor_id, scheduled_on, scheduled_at, duration_minutes,
         kind, reason, notes, source, status, token_no)
      values (v_clinic, v_patient, v_doctor, v_on, v_at, v_duration,
              v_kind, v_reason, v_notes, v_source, 'booked', null)
      returning * into v_row;
    else
      select * into v_current from public.appointments a
       where a.id = v_id and a.clinic_id = v_clinic;
      if v_current.id is null then
        raise exception 'that appointment is not in this clinic' using errcode = 'P0002';
      end if;
      -- A token is not an appointment to be moved: it belongs to today's queue, and its number is
      -- already on a slip in somebody's hand.
      if v_current.token_no is not null then
        raise exception 'this is a walk-in token, not a booked appointment - it cannot be rescheduled'
          using errcode = '22023';
      end if;
      if coalesce(v_current.status, '') <> 'booked' then
        raise exception 'only a booked appointment can be rescheduled' using errcode = '22023';
      end if;

      update public.appointments a
         set patient_id = v_patient,
             doctor_id = v_doctor,
             scheduled_on = v_on,
             scheduled_at = v_at,
             duration_minutes = v_duration,
             kind = v_kind,
             reason = v_reason,
             notes = v_notes,
             source = v_source
       where a.id = v_id and a.clinic_id = v_clinic
      returning * into v_row;
    end if;

    v_out := jsonb_build_object('existing', false, 'rescheduled', v_id is not null,
                                'appointment', to_jsonb(v_row));
    insert into public.write_requests (clinic_id, request_id, rpc, result)
    values (v_clinic, p_request_id, 'book_appointment', v_out)
    on conflict (clinic_id, request_id) do nothing;

    return v_out;
  end $fn$;
  $sql31a$;

  revoke all on function public.book_appointment(uuid, jsonb) from public, anon;
  grant execute on function public.book_appointment(uuid, jsonb) to authenticated;

  -- Bookings now have a server path, so the direct route closes. Updates stay granted: calling the
  -- next patient, arrival and no-show are status edits of a row that already exists, and cancelling is
  -- one of them.
  revoke insert on public.appointments from anon, authenticated;

  insert into public.schema_migrations (version, name, app_version, summary)
  values (31, 'server-confirmed-bookings', '1.49.0',
          'book_appointment() books and reschedules in one transaction: patient and doctor re-authorised against the clinic, the doctor/day slot locked, overlaps refused (tokens excepted - a queue may hold several patients in one window), the licence gate applied, and the call idempotent on request id')
  on conflict (version) do nothing;

  update public.app_meta set schema_version = 31, applied_at = now(),
    notes = 'server-confirmed writes (3/6) - an appointment is booked or rescheduled by the database, overlaps are refused under a per-doctor lock, and walk-in tokens are exempt because a queue is not a calendar'
   where schema_version < 31;
end $migration31$;



-- =============================================================================
-- §32 · SERVER-CONFIRMED VISITS (schema 32)
--
-- Row 5 of `docs/SERVER-CONFIRMED-WRITES.md`: the consultation. This is the one where a half-save is
-- not a duplicate but a *wrong record* — notes with no bill, a bill for a visit nobody wrote down, or a
-- prescription number that two devices both believe they own.
--
-- Three decisions were taken by the clinic owner before this was written, and they are the contract:
--
--   1. **The invoice is raised in the same transaction.** Finishing a visit that is billable commits the
--      chart entry *and* the bill, or neither. `create_invoice` is the desk's choice; when it is false
--      the visit is chart-only and the desk bills later.
--   2. **Notes stay editable, and every version is audited.** `consultations_audit` (schema 21) already
--      writes an `audit_events` row on every insert, update and delete with the actor and the diff, so
--      editability costs nothing and loses nothing. `rx_version` increments on each edit, which is the
--      number the printout and the audit trail share.
--   3. **A follow-up is recorded only when a date is given.** No phantom recall rows: `follow_up_on`
--      stays null unless the doctor set one.
--
-- Editing is the same function, twice over. `id` present and the clinical fields supplied = the doctor
-- changed the notes: the prescription number is kept and `rx_version` increments. `id` present with only
-- `follow_up_done` = the desk ticked a recall off: the version does **not** move (the slip still matches
-- the notes), while `consultations_audit` still records who ticked it and when.
--
-- Two numbers are allocated here, both from `clinic_counters` under a row lock:
--
--   * `rx_number` — `RX/<fy>/<seq>`, unique per clinic, which the client used to mint with
--     `nextRxNumber(store.consultations)`: a count of the rows *this browser* could see. The unique
--     index §16 added would have turned that collision into a failed save; it now cannot happen.
--   * the invoice `number` — `<prefix>/<fy>/<seq>`. `next_invoice_number()` (schema 3) computes
--     `count(*) + 1`, which re-issues the number of any invoice that was ever deleted. This path does
--     not use it; the legacy function stays for the legacy caller.
--
-- **Unknown fields are refused, not ignored.** The payload is checked against the exact key list below.
-- A client that starts sending a field this function does not know about gets a loud refusal instead of
-- a saved visit with a doctor's note silently missing, which is the failure mode that would not be
-- noticed until somebody read the chart.
-- =============================================================================
do $migration32$
begin
  if public.app_schema_version() >= 32 then
    raise notice 'schema 32 (server-confirmed visits) already applied - skipping';
    return;
  end if;

  -- The allocator gains a fourth kind. Every row in `clinic_counters` is already scoped and locked by
  -- (clinic, kind, scope), so a prescription series is one more scope, not one more mechanism.
  alter table public.clinic_counters drop constraint if exists clinic_counters_kind_check;
  alter table public.clinic_counters add constraint clinic_counters_kind_check
    check (kind in ('patient', 'invoice', 'token', 'rx'));

  execute $sql32a$
  create or replace function public.save_consultation(p_request_id uuid, p_consultation jsonb)
  returns jsonb language plpgsql security definer set search_path = public as $fn$
  declare
    v_clinic uuid;
    v_id uuid;
    v_appointment uuid;
    v_patient uuid;
    v_doctor uuid;
    v_visited date;
    v_kind text;
    v_staff public.staff;
    v_clinic_row public.clinics;
    v_current public.consultations;
    v_row public.consultations;
    v_appt public.appointments;
    v_prior jsonb;
    v_unknown text;
    v_fy text;
    v_scope text;
    v_n bigint;
    v_rx text;
    v_invoice public.invoices;
    v_fee bigint;
    v_want_invoice boolean;
    v_out jsonb;
    v_keys text[] := array[
      'clinic_id', 'id', 'appointment_id', 'patient_id', 'doctor_id', 'visited_on', 'branch_id',
      'vitals', 'complaint', 'examination', 'diagnoses', 'advice', 'prescription', 'investigations',
      'rx_language', 'rx_number', 'rx_version', 'rx_safety', 'follow_up_on', 'follow_up_done',
      'create_invoice'];
  begin
    if p_request_id is null then
      raise exception 'a request id is required' using errcode = '22023';
    end if;
    if p_consultation is null or jsonb_typeof(p_consultation) <> 'object' then
      raise exception 'a consultation payload is required' using errcode = '22023';
    end if;

    v_clinic := nullif(btrim(coalesce(p_consultation->>'clinic_id', '')), '')::uuid;
    if v_clinic is null then
      raise exception 'the clinic is required' using errcode = '22023';
    end if;

    -- Clinical notes are the doctor's and the owner's, exactly as the RLS policy says: a front desk
    -- seat may bill a visit, but it may not write what the doctor found.
    if not public.has_role(v_clinic, array['owner', 'doctor']) then
      raise exception 'only a doctor or the clinic owner can write a consultation'
        using errcode = '42501';
    end if;

    select w.result into v_prior from public.write_requests w
     where w.clinic_id = v_clinic and w.request_id = p_request_id;
    if v_prior is not null then
      return v_prior;
    end if;

    if not public.clinic_can_write(v_clinic) then
      raise exception 'this clinic licence is read-only - renew it before saving a consultation'
        using errcode = '42501';
    end if;

    select string_agg(k, ', ' order by k) into v_unknown
      from jsonb_object_keys(p_consultation) k
     where not (k = any (v_keys));
    if v_unknown is not null then
      raise exception 'unknown consultation field(s): % - refusing rather than dropping them',
        v_unknown using errcode = '22023';
    end if;

    v_id := nullif(btrim(coalesce(p_consultation->>'id', '')), '')::uuid;
    v_appointment := nullif(btrim(coalesce(p_consultation->>'appointment_id', '')), '')::uuid;
    v_patient := nullif(btrim(coalesce(p_consultation->>'patient_id', '')), '')::uuid;
    v_doctor := nullif(btrim(coalesce(p_consultation->>'doctor_id', '')), '')::uuid;
    v_visited := coalesce(nullif(btrim(coalesce(p_consultation->>'visited_on', '')), '')::date, current_date);
    v_want_invoice := lower(coalesce(p_consultation->>'create_invoice', 'false')) in ('true', 't', '1');

    -- The appointment, when there is one, is the anchor: it decides the patient, the doctor and the fee.
    if v_appointment is not null then
      select * into v_appt from public.appointments a
       where a.id = v_appointment and a.clinic_id = v_clinic;
      if v_appt.id is null then
        raise exception 'that appointment is not in this clinic' using errcode = 'P0002';
      end if;
      v_patient := coalesce(v_patient, v_appt.patient_id);
      v_doctor := coalesce(v_doctor, v_appt.doctor_id);
    end if;

    -- A patch names the visit and nothing else: the patient and doctor are the visit's own, and a
    -- follow-up tick must not be refused for not repeating them.
    if v_id is not null then
      select * into v_current from public.consultations c
       where c.id = v_id and c.clinic_id = v_clinic;
      if v_current.id is null then
        raise exception 'that consultation is not in this clinic' using errcode = 'P0002';
      end if;
      v_patient := coalesce(v_patient, v_current.patient_id);
      v_doctor := coalesce(v_doctor, v_current.doctor_id);
    end if;

    if v_patient is null or v_doctor is null then
      raise exception 'a patient and a doctor are required' using errcode = '22023';
    end if;
    if not exists (select 1 from public.patients p where p.id = v_patient and p.clinic_id = v_clinic) then
      raise exception 'patient does not belong to this clinic' using errcode = '42501';
    end if;
    select * into v_staff from public.staff s
      where s.id = v_doctor and s.clinic_id = v_clinic and s.active;
    -- Ticking a recall off an old visit must still work after the doctor has left: the visit row already
    -- proves the pairing, and refusing it would strand the recall on a screen nobody can clear. A new
    -- visit, or a payload that names a different doctor, needs a seat that is active today.
    if v_staff.id is null then
      if v_id is null or v_current.doctor_id is distinct from v_doctor then
        raise exception 'doctor does not belong to this clinic' using errcode = '42501';
      end if;
      select * into v_staff from public.staff s where s.id = v_doctor and s.clinic_id = v_clinic;
    end if;
    select * into v_clinic_row from public.clinics c where c.id = v_clinic;

    -- One live visit per appointment. Saving twice from two tabs must edit the visit, not create a
    -- second chart entry with its own prescription number.
    if v_id is null and v_appointment is not null then
      select * into v_current from public.consultations c
       where c.clinic_id = v_clinic and c.appointment_id = v_appointment
       order by c.created_at limit 1;
      v_id := v_current.id;
    end if;

    -- The financial year the numbers belong to: April to March, as the printed series says.
    v_fy := case when extract(month from current_date) >= 4
                 then to_char(current_date, 'YY') || '-' || to_char(current_date + interval '1 year', 'YY')
                 else to_char(current_date - interval '1 year', 'YY') || '-' || to_char(current_date, 'YY')
            end;

    if v_id is null then
      -- Prescription number: one series per clinic per financial year, seeded after whatever the old
      -- client-side minting already printed.
      v_scope := 'rx:' || v_fy;
      insert into public.clinic_counters (clinic_id, kind, scope, next_value)
      select v_clinic, 'rx', v_scope,
             coalesce((select max(nullif(regexp_replace(c.rx_number, '^.*/', ''), '')::bigint)
                         from public.consultations c
                        where c.clinic_id = v_clinic and c.rx_number like 'RX/' || v_fy || '/%'), 0) + 1
      on conflict (clinic_id, kind, scope) do nothing;
      update public.clinic_counters c
         set next_value = c.next_value + 1
       where c.clinic_id = v_clinic and c.kind = 'rx' and c.scope = v_scope
      returning c.next_value - 1 into v_n;
      v_rx := 'RX/' || v_fy || '/' || lpad(v_n::text, 4, '0');

      insert into public.consultations
        (clinic_id, patient_id, doctor_id, appointment_id, visited_on, branch_id,
         vitals, complaint, examination, diagnoses, advice, prescription, investigations,
         rx_language, rx_number, rx_version, rx_safety, follow_up_on, follow_up_done)
      values (
        v_clinic, v_patient, v_doctor, v_appointment, v_visited,
        coalesce(nullif(btrim(coalesce(p_consultation->>'branch_id', '')), '')::uuid, v_appt.branch_id),
        coalesce(p_consultation->'vitals', '{}'::jsonb),
        coalesce(p_consultation->>'complaint', ''),
        coalesce(p_consultation->>'examination', ''),
        coalesce((select array_agg(value) from jsonb_array_elements_text(coalesce(p_consultation->'diagnoses', '[]'::jsonb)) as value), '{}'),
        coalesce(p_consultation->>'advice', ''),
        coalesce(p_consultation->'prescription', '[]'::jsonb),
        coalesce((select array_agg(value) from jsonb_array_elements_text(coalesce(p_consultation->'investigations', '[]'::jsonb)) as value), '{}'),
        coalesce(nullif(btrim(coalesce(p_consultation->>'rx_language', '')), ''), 'en'),
        coalesce(nullif(btrim(coalesce(p_consultation->>'rx_number', '')), ''), v_rx),
        1,
        coalesce(p_consultation->'rx_safety', '{}'::jsonb),
        nullif(btrim(coalesce(p_consultation->>'follow_up_on', '')), '')::date,
        coalesce((p_consultation->>'follow_up_done')::boolean, false))
      returning * into v_row;
    else
      -- An edit keeps the prescription number (it is on a printed slip) and bumps the version, which is
      -- the number the audit trail and the printout share. Every field the payload did not mention keeps
      -- its value: a save that only changed the advice must not blank the vitals.
      update public.consultations c set
        patient_id = v_patient,
        doctor_id = v_doctor,
        appointment_id = coalesce(v_appointment, c.appointment_id),
        visited_on = case when p_consultation ? 'visited_on' then v_visited else c.visited_on end,
        branch_id = case when p_consultation ? 'branch_id'
                         then nullif(btrim(coalesce(p_consultation->>'branch_id', '')), '')::uuid
                         else c.branch_id end,
        vitals = case when p_consultation ? 'vitals' then coalesce(p_consultation->'vitals', '{}'::jsonb) else c.vitals end,
        complaint = case when p_consultation ? 'complaint' then coalesce(p_consultation->>'complaint', '') else c.complaint end,
        examination = case when p_consultation ? 'examination' then coalesce(p_consultation->>'examination', '') else c.examination end,
        diagnoses = case when p_consultation ? 'diagnoses'
                         then coalesce((select array_agg(value) from jsonb_array_elements_text(coalesce(p_consultation->'diagnoses', '[]'::jsonb)) as value), '{}')
                         else c.diagnoses end,
        advice = case when p_consultation ? 'advice' then coalesce(p_consultation->>'advice', '') else c.advice end,
        prescription = case when p_consultation ? 'prescription' then coalesce(p_consultation->'prescription', '[]'::jsonb) else c.prescription end,
        investigations = case when p_consultation ? 'investigations'
                              then coalesce((select array_agg(value) from jsonb_array_elements_text(coalesce(p_consultation->'investigations', '[]'::jsonb)) as value), '{}')
                              else c.investigations end,
        rx_language = case when p_consultation ? 'rx_language' then coalesce(nullif(btrim(coalesce(p_consultation->>'rx_language', '')), ''), 'en') else c.rx_language end,
        rx_safety = case when p_consultation ? 'rx_safety' then coalesce(p_consultation->'rx_safety', '{}'::jsonb) else c.rx_safety end,
        follow_up_on = case when p_consultation ? 'follow_up_on'
                            then nullif(btrim(coalesce(p_consultation->>'follow_up_on', '')), '')::date
                            else c.follow_up_on end,
        follow_up_done = case when p_consultation ? 'follow_up_done'
                              then coalesce((p_consultation->>'follow_up_done')::boolean, c.follow_up_done)
                              else c.follow_up_done end,
        -- The printed slip carries this number. Ticking a recall off does not change the notes, so it
        -- does not move the version, while changing anything clinical does.
        rx_version = case when p_consultation ?| array[
                           'visited_on', 'vitals', 'complaint', 'examination', 'diagnoses', 'advice',
                           'prescription', 'investigations', 'rx_language', 'rx_safety', 'follow_up_on']
                         then c.rx_version + 1 else c.rx_version end
       where c.id = v_id and c.clinic_id = v_clinic
      returning * into v_row;
    end if;

    -- The visit is finished, so the appointment is too. A cancelled appointment stays cancelled: the
    -- desk made a decision that a chart entry must not quietly reverse.
    if v_row.appointment_id is not null then
      update public.appointments a
         set status = 'completed'
       where a.id = v_row.appointment_id and a.clinic_id = v_clinic
         and coalesce(a.status, '') in ('booked', 'checked-in', 'in-consult');
    end if;

    -- The bill, in this transaction or not at all. One invoice per appointment: saving the same visit
    -- twice must not bill the patient twice.
    if v_want_invoice then
      select * into v_invoice from public.invoices i
       where i.clinic_id = v_clinic
         and ((v_row.appointment_id is not null and i.appointment_id = v_row.appointment_id)
              or (v_row.appointment_id is null and i.patient_id = v_row.patient_id
                  and i.issued_on = v_row.visited_on and i.doctor_id is not distinct from v_row.doctor_id))
       order by i.created_at limit 1;

      if v_invoice.id is null then
        v_kind := coalesce(v_appt.kind, 'New consultation');
        v_fee := case when v_kind = 'Follow-up'
                      then coalesce(v_staff.follow_up_fee_paise, v_clinic_row.follow_up_fee_paise)
                      else coalesce(v_staff.fee_paise, v_clinic_row.consultation_fee_paise)
                 end;

        v_scope := 'invoice:' || v_fy;
        insert into public.clinic_counters (clinic_id, kind, scope, next_value)
        select v_clinic, 'invoice', v_scope,
               coalesce((select max(nullif(regexp_replace(i.number, '^.*/', ''), '')::bigint)
                           from public.invoices i
                          where i.clinic_id = v_clinic and i.number like '%/' || v_fy || '/%'), 0) + 1
        on conflict (clinic_id, kind, scope) do nothing;
        update public.clinic_counters c
           set next_value = c.next_value + 1
         where c.clinic_id = v_clinic and c.kind = 'invoice' and c.scope = v_scope
        returning c.next_value - 1 into v_n;

        insert into public.invoices
          (clinic_id, number, patient_id, doctor_id, appointment_id, issued_on, lines,
           subtotal_paise, discount_paise, tax_paise, total_paise, paid_paise, method, status, branch_id)
        values (
          v_clinic,
          coalesce(nullif(btrim(v_clinic_row.invoice_prefix), ''), 'INV') || '/' || v_fy || '/' || lpad(v_n::text, 4, '0'),
          v_row.patient_id, v_row.doctor_id, v_row.appointment_id, v_row.visited_on,
          jsonb_build_array(jsonb_build_object(
            'service_id', 'svc-consult', 'name', v_kind, 'category', 'Consultation',
            'qty', 1, 'rate_paise', v_fee, 'discount', 0, 'tax_rate', 0, 'total', v_fee)),
          v_fee, 0, 0, v_fee, 0, 'cash', 'unpaid', v_row.branch_id)
        returning * into v_invoice;
      end if;
    end if;

    v_out := jsonb_build_object(
      'consultation', to_jsonb(v_row),
      'invoice', case when v_invoice.id is null then null else to_jsonb(v_invoice) end);
    -- The committed rows, whole: a replayed request id has to answer with the visit the clinic can
    -- already see, including the prescription number, not with a pair of ids the screen cannot print.
    insert into public.write_requests (clinic_id, request_id, rpc, result)
    values (v_clinic, p_request_id, 'save_consultation', v_out)
    on conflict (clinic_id, request_id) do nothing;

    return v_out;
  end $fn$;
  $sql32a$;

  revoke all on function public.save_consultation(uuid, jsonb) from public, anon;
  grant execute on function public.save_consultation(uuid, jsonb) to authenticated;

  insert into public.schema_migrations (version, name, app_version, summary)
  values (32, 'server-confirmed-visits', '1.50.0',
          'save_consultation() commits the chart entry, the prescription number, the appointment status and (when the desk asked for it) the draft invoice in one transaction: rx_number and the invoice number come from clinic_counters under a row lock, edits bump rx_version and are audited by consultations_audit, and unknown payload fields are refused rather than dropped')
  on conflict (version) do nothing;

  update public.app_meta set schema_version = 32, applied_at = now(),
    notes = 'server-confirmed writes (4/7) - a consultation commits its chart entry, prescription number, appointment status and draft invoice together, and a payload field this function does not know is refused, not dropped'
   where schema_version < 32;
end $migration32$;



-- =============================================================================
-- §33 · SERVER-CONFIRMED PAYMENTS (schema 33)
--
-- Row 4 of `docs/SERVER-CONFIRMED-WRITES.md`, and the one where being wrong costs money rather than a
-- duplicate record. Until now a payment had no home in the database at all: `CollectPayment` wrote
-- `paid_paise` back over the invoice row, and the history of *who took what, by which method, on which
-- day* lived in `payment_events` — a field that only exists in the demo workspace. A live payment was
-- a number overwritten in place, and the write stop refused it outright.
--
-- The clinic owner made four decisions before this was written, and they are the contract:
--
--   1. **Append-only ledger.** Every payment is its own row in `invoice_payments`. There is no update
--      and no delete: a mistake is corrected by a reversal row, which means the day's cash can always be
--      explained. `invoices.paid_paise` becomes a cached total that the ledger recomputes, never a
--      number somebody typed.
--   2. **Part payments are normal.** An invoice moves unpaid → partial → paid as the sum grows.
--   3. **Reversal is the owner's.** `reverse_payment()` is owner-only by role, and it needs a reason.
--      A front desk that took the wrong amount asks the owner; the row says who reversed it, when, and
--      why.
--   4. **Owner and front desk take money.** Exactly the people who can already read and raise a bill;
--      a doctor still writes only the chart.
--
-- Two safety rules worth naming:
--
--   * **The ledger is the truth, but never less than the column.** `paid_paise` on invoices written by
--     an older build (before the stop) may be non-zero with no ledger rows behind it. The recomputed
--     total is therefore `greatest(invoices.paid_paise, sum(ledger))`: the server never *discovers* money
--     it has already been told about, and never under-counts a bill it inherited. Those legacy amounts
--     cannot be reversed — only rows can — which is the honest limit of reconstructing a history that
--     was never written down.
--   * **A payment can never exceed the balance, and a void invoice takes no money.** Both are refused in
--     the transaction, so a stale screen cannot take a payment against a bill that changed underneath it.
--
-- The ledger has no write grant at all: `insert`, `update` and `delete` are revoked from `anon` and
-- `authenticated`, and there is no policy that would allow them. Only the two definer functions write it.
-- =============================================================================
do $migration33$
begin
  if public.app_schema_version() >= 33 then
    raise notice 'schema 33 (server-confirmed payments) already applied - skipping';
    return;
  end if;

  execute $sql33a$
  create table if not exists public.invoice_payments (
    id uuid primary key default gen_random_uuid(),
    clinic_id uuid not null references public.clinics(id) on delete cascade,
    invoice_id uuid not null references public.invoices(id) on delete cascade,
    -- 'payment' takes money in. 'reversal' takes it back out, and always says which row it undoes.
    kind text not null default 'payment' check (kind in ('payment', 'reversal')),
    amount_paise bigint not null check (amount_paise > 0),
    method text not null default 'cash' check (method in ('cash','upi','card','insurance','credit')),
    reference text not null default '' check (char_length(reference) <= 60),
    reason text not null default '' check (char_length(reason) <= 200),
    reverses_id uuid references public.invoice_payments(id),
    paid_on date not null default current_date,
    taken_by uuid references public.staff(id) on delete set null,
    created_at timestamptz not null default now(),
    check (kind = 'payment' or reverses_id is not null),
    check (kind = 'reversal' or reverses_id is null)
  );
  create index if not exists invoice_payments_invoice_idx on public.invoice_payments(invoice_id, created_at);
  create index if not exists invoice_payments_clinic_day_idx on public.invoice_payments(clinic_id, paid_on);
  -- A payment can be reversed once. Reversing it twice would refund money that was taken once.
  create unique index if not exists invoice_payments_one_reversal
    on public.invoice_payments(reverses_id) where reverses_id is not null;
  $sql33a$;

  execute $sql33b$
  alter table public.invoice_payments enable row level security;

  -- The same seats that may read a bill may read what was paid against it. No write policy exists, and
  -- none should: appending is the definer functions' job.
  drop policy if exists invoice_payments_read on public.invoice_payments;
  create policy invoice_payments_read on public.invoice_payments for select to authenticated
    using (public.has_role(clinic_id, array['owner','frontdesk']));

  revoke insert, update, delete on public.invoice_payments from anon, authenticated;
  $sql33b$;

  revoke insert on public.invoices from anon, authenticated;

  execute $sql33c$
  -- The ledger's total, and the status it implies. One definition, used by both functions, so the two
  -- can never disagree about what a bill owes.
  create or replace function public.invoice_paid_total(p_invoice uuid)
  returns bigint language sql stable security definer set search_path = public as $fn$
    select coalesce(sum(case p.kind when 'payment' then p.amount_paise else -p.amount_paise end), 0)
      from public.invoice_payments p where p.invoice_id = p_invoice;
  $fn$;

  create or replace function public.record_payment(p_request_id uuid, p_payment jsonb)
  returns jsonb language plpgsql security definer set search_path = public as $fn$
  declare
    v_clinic uuid;
    v_invoice_id uuid;
    v_amount bigint;
    v_method text;
    v_reference text;
    v_paid_on date;
    v_invoice public.invoices;
    v_paid bigint;
    v_status text;
    v_pay public.invoice_payments;
    v_staff uuid;
    v_prior jsonb;
    v_unknown text;
    v_keys text[] := array['clinic_id', 'invoice_id', 'amount_paise', 'method', 'reference', 'paid_on'];
  begin
    if p_request_id is null then
      raise exception 'a request id is required' using errcode = '22023';
    end if;
    if p_payment is null or jsonb_typeof(p_payment) <> 'object' then
      raise exception 'a payment payload is required' using errcode = '22023';
    end if;

    v_clinic := nullif(btrim(coalesce(p_payment->>'clinic_id', '')), '')::uuid;
    if v_clinic is null then
      raise exception 'the clinic is required' using errcode = '22023';
    end if;

    -- Money is the counter's: the same two seats that raise a bill settle it.
    if not public.has_role(v_clinic, array['owner', 'frontdesk']) then
      raise exception 'only the clinic owner or the front desk can record a payment'
        using errcode = '42501';
    end if;

    select w.result into v_prior from public.write_requests w
     where w.clinic_id = v_clinic and w.request_id = p_request_id;
    if v_prior is not null then
      return v_prior;
    end if;

    if not public.clinic_can_write(v_clinic) then
      raise exception 'this clinic licence is read-only - renew it before taking a payment'
        using errcode = '42501';
    end if;

    select string_agg(k, ', ' order by k) into v_unknown
      from jsonb_object_keys(p_payment) k
     where not (k = any (v_keys));
    if v_unknown is not null then
      raise exception 'unknown payment field(s): % - refusing rather than dropping them',
        v_unknown using errcode = '22023';
    end if;

    v_invoice_id := nullif(btrim(coalesce(p_payment->>'invoice_id', '')), '')::uuid;
    v_amount := coalesce(nullif(btrim(coalesce(p_payment->>'amount_paise', '')), '')::bigint, 0);
    v_method := lower(coalesce(nullif(btrim(coalesce(p_payment->>'method', '')), ''), 'cash'));
    v_reference := btrim(coalesce(p_payment->>'reference', ''));
    v_paid_on := coalesce(nullif(btrim(coalesce(p_payment->>'paid_on', '')), '')::date, current_date);

    if v_invoice_id is null then
      raise exception 'the invoice is required' using errcode = '22023';
    end if;
    if v_amount <= 0 then
      raise exception 'a payment must be more than zero' using errcode = '22023';
    end if;
    if v_method not in ('cash','upi','card','insurance','credit') then
      raise exception '% is not a payment method this clinic accepts', v_method using errcode = '22023';
    end if;
    if v_paid_on > current_date then
      raise exception 'a payment cannot be dated in the future' using errcode = '22023';
    end if;

    -- The row lock is the whole point: two counters taking the last ₹500 of one bill at the same moment
    -- cannot both succeed, because the second waits here and then reads a balance of zero.
    select * into v_invoice from public.invoices i
     where i.id = v_invoice_id and i.clinic_id = v_clinic
     for update;
    if v_invoice.id is null then
      raise exception 'that invoice is not in this clinic' using errcode = 'P0002';
    end if;
    if v_invoice.status = 'void' then
      raise exception 'this invoice is void, so no payment can be taken against it' using errcode = '22023';
    end if;

    -- Never less than the column: an invoice paid by a build from before the write stop carries a
    -- balance the ledger cannot see, and the server must not forget money the clinic has already counted.
    v_paid := greatest(coalesce(v_invoice.paid_paise, 0), public.invoice_paid_total(v_invoice.id));
    if v_paid + v_amount > v_invoice.total_paise then
      raise exception 'the payment is more than the balance (% due)', 
        to_char((v_invoice.total_paise - v_paid) / 100.0, 'FM999999990.00')
        using errcode = '22023';
    end if;

    select s.id into v_staff from public.staff s
     where s.clinic_id = v_clinic and s.user_id = auth.uid() and s.active;

    insert into public.invoice_payments
      (clinic_id, invoice_id, kind, amount_paise, method, reference, paid_on, taken_by)
    values (v_clinic, v_invoice.id, 'payment', v_amount, v_method, left(v_reference, 60), v_paid_on, v_staff)
    returning * into v_pay;

    v_paid := v_paid + v_amount;
    v_status := case
      when v_paid >= v_invoice.total_paise then 'paid'
      when v_paid > 0 then 'partial'
      else 'unpaid'
    end;

    update public.invoices i set
      paid_paise = v_paid,
      status = v_status,
      -- The document prints the last collection, which is what the desk was handed.
      method = v_method,
      paid_on = v_paid_on,
      payment_ref = left(v_reference, 60)
    where i.id = v_invoice.id;

    select * into v_invoice from public.invoices i where i.id = v_invoice.id;

    insert into public.write_requests (clinic_id, request_id, rpc, result)
    values (v_clinic, p_request_id, 'record_payment',
            jsonb_build_object('invoice', to_jsonb(v_invoice), 'payment', to_jsonb(v_pay)))
    on conflict (clinic_id, request_id) do nothing;

    return jsonb_build_object('invoice', to_jsonb(v_invoice), 'payment', to_jsonb(v_pay));
  end $fn$;

  -- Reversal: the owner's correction, with a reason. The payment it undoes is chosen under the same lock
  -- the payment was taken under, so two owners pressing at once cannot reverse one payment twice (the
  -- unique index on reverses_id would refuse the second anyway).
  create or replace function public.reverse_payment(p_request_id uuid, p_reversal jsonb)
  returns jsonb language plpgsql security definer set search_path = public as $fn$
  declare
    v_clinic uuid;
    v_invoice_id uuid;
    v_payment_id uuid;
    v_reason text;
    v_invoice public.invoices;
    v_pay public.invoice_payments;
    v_rev public.invoice_payments;
    v_paid bigint;
    v_status text;
    v_staff uuid;
    v_prior jsonb;
    v_unknown text;
    v_keys text[] := array['clinic_id', 'invoice_id', 'payment_id', 'reason'];
  begin
    if p_request_id is null then
      raise exception 'a request id is required' using errcode = '22023';
    end if;
    if p_reversal is null or jsonb_typeof(p_reversal) <> 'object' then
      raise exception 'a reversal payload is required' using errcode = '22023';
    end if;

    v_clinic := nullif(btrim(coalesce(p_reversal->>'clinic_id', '')), '')::uuid;
    if v_clinic is null then
      raise exception 'the clinic is required' using errcode = '22023';
    end if;

    if not public.has_role(v_clinic, array['owner']) then
      raise exception 'only the clinic owner can reverse a payment' using errcode = '42501';
    end if;

    select w.result into v_prior from public.write_requests w
     where w.clinic_id = v_clinic and w.request_id = p_request_id;
    if v_prior is not null then
      return v_prior;
    end if;

    if not public.clinic_can_write(v_clinic) then
      raise exception 'this clinic licence is read-only - renew it before reversing a payment'
        using errcode = '42501';
    end if;

    select string_agg(k, ', ' order by k) into v_unknown
      from jsonb_object_keys(p_reversal) k
     where not (k = any (v_keys));
    if v_unknown is not null then
      raise exception 'unknown reversal field(s): % - refusing rather than dropping them',
        v_unknown using errcode = '22023';
    end if;

    v_invoice_id := nullif(btrim(coalesce(p_reversal->>'invoice_id', '')), '')::uuid;
    v_payment_id := nullif(btrim(coalesce(p_reversal->>'payment_id', '')), '')::uuid;
    v_reason := btrim(coalesce(p_reversal->>'reason', ''));
    if v_reason = '' then
      raise exception 'a reversal needs a reason' using errcode = '22023';
    end if;
    if v_invoice_id is null then
      raise exception 'the invoice is required' using errcode = '22023';
    end if;

    select * into v_invoice from public.invoices i
     where i.id = v_invoice_id and i.clinic_id = v_clinic
     for update;
    if v_invoice.id is null then
      raise exception 'that invoice is not in this clinic' using errcode = 'P0002';
    end if;

    -- With no payment named, the newest payment that still stands is the one that gets undone — the
    -- mistake the desk just made, rather than one from last week.
    if v_payment_id is null then
      select p.* into v_pay from public.invoice_payments p
       where p.invoice_id = v_invoice.id and p.kind = 'payment'
         and not exists (select 1 from public.invoice_payments r
                          where r.reverses_id = p.id and r.kind = 'reversal')
       order by p.created_at desc, p.id desc limit 1;
    else
      select p.* into v_pay from public.invoice_payments p
       where p.id = v_payment_id and p.invoice_id = v_invoice.id and p.kind = 'payment';
    end if;
    if v_pay.id is null then
      raise exception 'there is no payment to reverse on this invoice' using errcode = 'P0002';
    end if;
    if exists (select 1 from public.invoice_payments r where r.reverses_id = v_pay.id) then
      raise exception 'that payment has already been reversed' using errcode = '22023';
    end if;

    select s.id into v_staff from public.staff s
     where s.clinic_id = v_clinic and s.user_id = auth.uid() and s.active;

    insert into public.invoice_payments
      (clinic_id, invoice_id, kind, amount_paise, method, reference, reason, reverses_id, paid_on, taken_by)
    values (v_clinic, v_invoice.id, 'reversal', v_pay.amount_paise, v_pay.method, v_pay.reference,
            left(v_reason, 200), v_pay.id, current_date, v_staff)
    returning * into v_rev;

    v_paid := greatest(coalesce(v_invoice.paid_paise, 0) - v_pay.amount_paise, 0);
    v_status := case
      when v_paid >= v_invoice.total_paise then 'paid'
      when v_paid > 0 then 'partial'
      else 'unpaid'
    end;

    update public.invoices i set paid_paise = v_paid, status = v_status
     where i.id = v_invoice.id;
    select * into v_invoice from public.invoices i where i.id = v_invoice.id;

    insert into public.write_requests (clinic_id, request_id, rpc, result)
    values (v_clinic, p_request_id, 'reverse_payment',
            jsonb_build_object('invoice', to_jsonb(v_invoice), 'reversal', to_jsonb(v_rev)))
    on conflict (clinic_id, request_id) do nothing;

    return jsonb_build_object('invoice', to_jsonb(v_invoice), 'reversal', to_jsonb(v_rev));
  end $fn$;
  $sql33c$;

  revoke all on function public.record_payment(uuid, jsonb) from public, anon;
  revoke all on function public.reverse_payment(uuid, jsonb) from public, anon;
  grant execute on function public.record_payment(uuid, jsonb) to authenticated;
  grant execute on function public.reverse_payment(uuid, jsonb) to authenticated;

  insert into public.schema_migrations (version, name, app_version, summary)
  values (33, 'server-confirmed-payments', '1.51.0',
          'a payment is an append-only row in invoice_payments, written only by record_payment() under the invoice row lock; invoices.paid_paise is the ledger''s cached total, never a typed number; a reversal is an owner-only row with a reason that undoes one payment exactly once; the ledger has no write grant at all')
  on conflict (version) do nothing;

  update public.app_meta set schema_version = 33, applied_at = now(),
    notes = 'server-confirmed writes (5/7) - a payment is an append-only ledger row taken under the invoice lock, an invoice''s paid total is the ledger''s sum, and a reversal is an owner-only row with a reason'
   where schema_version < 33;
end $migration33$;



-- =============================================================================
-- §34 · SERVER-CONFIRMED DAY CLOSE (schema 34)
--
-- Row 6 of `docs/SERVER-CONFIRMED-WRITES.md`, and the row that only became possible in schema 33: a day
-- close is a *statement about money*, and until a payment was a ledger row there was nothing to state.
-- The screen used to compute every figure itself and write the whole snapshot into `day_closes`, which
-- meant the totals were the browser's opinion — and in live mode the write stop refused it outright, so a
-- clinic could take money all day and never close the drawer.
--
-- The clinic owner made three decisions before this was written:
--
--   1. **One drawer, one branch.** A close is per branch per day, not per clinic: two branches keep two
--      cash boxes and two counts. `day_closes` gains `branch_id`, the old clinic-wide uniqueness is
--      replaced by (clinic, branch, day), and every existing row is backfilled to the clinic's first
--      branch — the same "Main branch" schema 20 created and filled in.
--   2. **Money that lands after the close is allowed, and marked.** The counter must never be told
--      "the day is closed, the patient cannot pay". A payment dated into a day that already has a close
--      is written with `post_close = true` and its own closed-day id, so the sheet can show *"taken after
--      close"* as a separate line instead of quietly changing a figure somebody already signed.
--   3. **The desk may close its own drawer; a difference must be explained.** Owner and front desk both
--      close. A variance of any size needs a note — a mismatch with no explanation is exactly the record a
--      clinic needs months later, and exactly the one nobody writes afterwards.
--
-- What the server computes and what the screen sends is the whole point of this migration:
--
--   the screen sends   { clinic, branch, day, counted cash, note }
--   the database says   billed · collected · cash · by method · taken after close · visits · tokens
--
-- The totals are read from `invoices`, `invoice_payments` and `consultations` inside the transaction, under
-- a per-(clinic, branch, day) advisory lock, so two people pressing Close at the same moment cannot write
-- two different versions of one drawer. They are stored as `totals` with `snapshotVersion: 3` and
-- `source: "ledger"`, so an old snapshot (version 2, computed by a browser) can never be mistaken for one
-- the database produced.
-- =============================================================================
do $migration34$
begin
  if public.app_schema_version() >= 34 then
    raise notice 'schema 34 (server-confirmed day close) already applied - skipping';
    return;
  end if;

  execute $sql34a$
  -- Per branch, per day.
  alter table public.day_closes add column if not exists branch_id uuid references public.branches(id) on delete restrict;

  -- Backfill before the column earns its NOT NULL: the clinic's first branch is the "Main branch" schema 20
  -- created, and every clinic has one.
  update public.day_closes d
     set branch_id = coalesce(d.branch_id,
           (select b.id from public.branches b where b.clinic_id = d.clinic_id order by b.created_at, b.id limit 1))
   where d.branch_id is null;

  -- Re-running on a database whose clinics already have branches must also work, and a clinic with no
  -- branch at all would leave a NULL — so the unique index below is created on the coalesced pair and the
  -- NOT NULL arrives only when every row has one.
  do $inner$
  begin
    if not exists (select 1 from public.day_closes where branch_id is null) then
      alter table public.day_closes alter column branch_id set not null;
    end if;
  end $inner$;

  alter table public.day_closes drop constraint if exists day_closes_clinic_id_closed_on_key;
  create unique index if not exists day_closes_one_per_branch_day
    on public.day_closes(clinic_id, branch_id, closed_on);

  -- The payment gains a drawer and a post-close marker, so cash can be summed per branch and late money
  -- can be shown as late.
  alter table public.invoice_payments add column if not exists branch_id uuid references public.branches(id) on delete restrict;
  alter table public.invoice_payments add column if not exists post_close boolean not null default false;
  alter table public.invoice_payments add column if not exists closed_day_id uuid references public.day_closes(id) on delete set null;

  update public.invoice_payments p
     set branch_id = coalesce(p.branch_id, i.branch_id,
           (select b.id from public.branches b where b.clinic_id = p.clinic_id order by b.created_at, b.id limit 1))
    from public.invoices i
   where i.id = p.invoice_id and p.branch_id is null;

  create index if not exists invoice_payments_branch_day_idx
    on public.invoice_payments(clinic_id, branch_id, paid_on);
  $sql34a$;

  execute $sql34b$
  -- record_payment, again: same contract, two more columns. A payment now carries the drawer it belongs to
  -- and whether that drawer had already been closed when it landed.
  create or replace function public.record_payment(p_request_id uuid, p_payment jsonb)
  returns jsonb language plpgsql security definer set search_path = public as $fn$
  declare
    v_clinic uuid;
    v_invoice_id uuid;
    v_amount bigint;
    v_method text;
    v_reference text;
    v_paid_on date;
    v_invoice public.invoices;
    v_branch uuid;
    v_close uuid;
    v_paid bigint;
    v_status text;
    v_pay public.invoice_payments;
    v_staff uuid;
    v_prior jsonb;
    v_unknown text;
    v_keys text[] := array['clinic_id', 'invoice_id', 'amount_paise', 'method', 'reference', 'paid_on'];
  begin
    if p_request_id is null then
      raise exception 'a request id is required' using errcode = '22023';
    end if;
    if p_payment is null or jsonb_typeof(p_payment) <> 'object' then
      raise exception 'a payment payload is required' using errcode = '22023';
    end if;

    v_clinic := nullif(btrim(coalesce(p_payment->>'clinic_id', '')), '')::uuid;
    if v_clinic is null then
      raise exception 'the clinic is required' using errcode = '22023';
    end if;

    if not public.has_role(v_clinic, array['owner', 'frontdesk']) then
      raise exception 'only the clinic owner or the front desk can record a payment'
        using errcode = '42501';
    end if;

    select w.result into v_prior from public.write_requests w
     where w.clinic_id = v_clinic and w.request_id = p_request_id;
    if v_prior is not null then
      return v_prior;
    end if;

    if not public.clinic_can_write(v_clinic) then
      raise exception 'this clinic licence is read-only - renew it before taking a payment'
        using errcode = '42501';
    end if;

    select string_agg(k, ', ' order by k) into v_unknown
      from jsonb_object_keys(p_payment) k
     where not (k = any (v_keys));
    if v_unknown is not null then
      raise exception 'unknown payment field(s): % - refusing rather than dropping them',
        v_unknown using errcode = '22023';
    end if;

    v_invoice_id := nullif(btrim(coalesce(p_payment->>'invoice_id', '')), '')::uuid;
    v_amount := coalesce(nullif(btrim(coalesce(p_payment->>'amount_paise', '')), '')::bigint, 0);
    v_method := lower(coalesce(nullif(btrim(coalesce(p_payment->>'method', '')), ''), 'cash'));
    v_reference := btrim(coalesce(p_payment->>'reference', ''));
    v_paid_on := coalesce(nullif(btrim(coalesce(p_payment->>'paid_on', '')), '')::date, current_date);

    if v_invoice_id is null then
      raise exception 'the invoice is required' using errcode = '22023';
    end if;
    if v_amount <= 0 then
      raise exception 'a payment must be more than zero' using errcode = '22023';
    end if;
    if v_method not in ('cash','upi','card','insurance','credit') then
      raise exception '% is not a payment method this clinic accepts', v_method using errcode = '22023';
    end if;
    if v_paid_on > current_date then
      raise exception 'a payment cannot be dated in the future' using errcode = '22023';
    end if;

    select * into v_invoice from public.invoices i
     where i.id = v_invoice_id and i.clinic_id = v_clinic
     for update;
    if v_invoice.id is null then
      raise exception 'that invoice is not in this clinic' using errcode = 'P0002';
    end if;
    if v_invoice.status = 'void' then
      raise exception 'this invoice is void, so no payment can be taken against it' using errcode = '22023';
    end if;

    v_paid := greatest(coalesce(v_invoice.paid_paise, 0), public.invoice_paid_total(v_invoice.id));
    if v_paid + v_amount > v_invoice.total_paise then
      raise exception 'the payment is more than the balance (% due)',
        to_char((v_invoice.total_paise - v_paid) / 100.0, 'FM999999990.00')
        using errcode = '22023';
    end if;

    -- Which drawer this money goes into. A bill knows its branch; one that predates branches falls back to
    -- the clinic's first.
    v_branch := coalesce(v_invoice.branch_id,
      (select b.id from public.branches b where b.clinic_id = v_clinic order by b.created_at, b.id limit 1));

    -- Late money is allowed and marked: the counter is never told "the day is closed". The closed row is
    -- recorded so the sheet can show it as its own line rather than change a signed figure.
    select d.id into v_close from public.day_closes d
     where d.clinic_id = v_clinic and d.branch_id = v_branch
       and d.closed_on = v_paid_on and d.status = 'closed'
     order by d.closed_at desc limit 1;

    select s.id into v_staff from public.staff s
     where s.clinic_id = v_clinic and s.user_id = auth.uid() and s.active;

    insert into public.invoice_payments
      (clinic_id, invoice_id, kind, amount_paise, method, reference, paid_on, taken_by,
       branch_id, post_close, closed_day_id)
    values (v_clinic, v_invoice.id, 'payment', v_amount, v_method, left(v_reference, 60), v_paid_on, v_staff,
            v_branch, v_close is not null, v_close)
    returning * into v_pay;

    v_paid := v_paid + v_amount;
    v_status := case
      when v_paid >= v_invoice.total_paise then 'paid'
      when v_paid > 0 then 'partial'
      else 'unpaid'
    end;

    update public.invoices i set
      paid_paise = v_paid,
      status = v_status,
      method = v_method,
      paid_on = v_paid_on,
      payment_ref = left(v_reference, 60)
    where i.id = v_invoice.id;

    select * into v_invoice from public.invoices i where i.id = v_invoice.id;

    insert into public.write_requests (clinic_id, request_id, rpc, result)
    values (v_clinic, p_request_id, 'record_payment',
            jsonb_build_object('invoice', to_jsonb(v_invoice), 'payment', to_jsonb(v_pay)))
    on conflict (clinic_id, request_id) do nothing;

    return jsonb_build_object('invoice', to_jsonb(v_invoice), 'payment', to_jsonb(v_pay));
  end $fn$;
  $sql34b$;

  execute $sql34c$
  -- A reversal carries the drawer too, so a refund of yesterday's cash lands in today's close.
  create or replace function public.reverse_payment(p_request_id uuid, p_reversal jsonb)
  returns jsonb language plpgsql security definer set search_path = public as $fn$
  declare
    v_clinic uuid;
    v_invoice_id uuid;
    v_payment_id uuid;
    v_reason text;
    v_invoice public.invoices;
    v_branch uuid;
    v_close uuid;
    v_pay public.invoice_payments;
    v_rev public.invoice_payments;
    v_paid bigint;
    v_status text;
    v_staff uuid;
    v_prior jsonb;
    v_unknown text;
    v_keys text[] := array['clinic_id', 'invoice_id', 'payment_id', 'reason'];
  begin
    if p_request_id is null then
      raise exception 'a request id is required' using errcode = '22023';
    end if;
    if p_reversal is null or jsonb_typeof(p_reversal) <> 'object' then
      raise exception 'a reversal payload is required' using errcode = '22023';
    end if;

    v_clinic := nullif(btrim(coalesce(p_reversal->>'clinic_id', '')), '')::uuid;
    if v_clinic is null then
      raise exception 'the clinic is required' using errcode = '22023';
    end if;

    if not public.has_role(v_clinic, array['owner']) then
      raise exception 'only the clinic owner can reverse a payment' using errcode = '42501';
    end if;

    select w.result into v_prior from public.write_requests w
     where w.clinic_id = v_clinic and w.request_id = p_request_id;
    if v_prior is not null then
      return v_prior;
    end if;

    if not public.clinic_can_write(v_clinic) then
      raise exception 'this clinic licence is read-only - renew it before reversing a payment'
        using errcode = '42501';
    end if;

    select string_agg(k, ', ' order by k) into v_unknown
      from jsonb_object_keys(p_reversal) k
     where not (k = any (v_keys));
    if v_unknown is not null then
      raise exception 'unknown reversal field(s): % - refusing rather than dropping them',
        v_unknown using errcode = '22023';
    end if;

    v_invoice_id := nullif(btrim(coalesce(p_reversal->>'invoice_id', '')), '')::uuid;
    v_payment_id := nullif(btrim(coalesce(p_reversal->>'payment_id', '')), '')::uuid;
    v_reason := btrim(coalesce(p_reversal->>'reason', ''));
    if v_reason = '' then
      raise exception 'a reversal needs a reason' using errcode = '22023';
    end if;
    if v_invoice_id is null then
      raise exception 'the invoice is required' using errcode = '22023';
    end if;

    select * into v_invoice from public.invoices i
     where i.id = v_invoice_id and i.clinic_id = v_clinic
     for update;
    if v_invoice.id is null then
      raise exception 'that invoice is not in this clinic' using errcode = 'P0002';
    end if;

    if v_payment_id is null then
      select p.* into v_pay from public.invoice_payments p
       where p.invoice_id = v_invoice.id and p.kind = 'payment'
         and not exists (select 1 from public.invoice_payments r
                          where r.reverses_id = p.id and r.kind = 'reversal')
       order by p.created_at desc, p.id desc limit 1;
    else
      select p.* into v_pay from public.invoice_payments p
       where p.id = v_payment_id and p.invoice_id = v_invoice.id and p.kind = 'payment';
    end if;
    if v_pay.id is null then
      raise exception 'there is no payment to reverse on this invoice' using errcode = 'P0002';
    end if;
    if exists (select 1 from public.invoice_payments r where r.reverses_id = v_pay.id) then
      raise exception 'that payment has already been reversed' using errcode = '22023';
    end if;

    v_branch := coalesce(v_pay.branch_id, v_invoice.branch_id,
      (select b.id from public.branches b where b.clinic_id = v_clinic order by b.created_at, b.id limit 1));

    select d.id into v_close from public.day_closes d
     where d.clinic_id = v_clinic and d.branch_id = v_branch
       and d.closed_on = current_date and d.status = 'closed'
     order by d.closed_at desc limit 1;

    select s.id into v_staff from public.staff s
     where s.clinic_id = v_clinic and s.user_id = auth.uid() and s.active;

    insert into public.invoice_payments
      (clinic_id, invoice_id, kind, amount_paise, method, reference, reason, reverses_id, paid_on, taken_by,
       branch_id, post_close, closed_day_id)
    values (v_clinic, v_invoice.id, 'reversal', v_pay.amount_paise, v_pay.method, v_pay.reference,
            left(v_reason, 200), v_pay.id, current_date, v_staff,
            v_branch, v_close is not null, v_close)
    returning * into v_rev;

    v_paid := greatest(coalesce(v_invoice.paid_paise, 0) - v_pay.amount_paise, 0);
    v_status := case
      when v_paid >= v_invoice.total_paise then 'paid'
      when v_paid > 0 then 'partial'
      else 'unpaid'
    end;

    update public.invoices i set paid_paise = v_paid, status = v_status
     where i.id = v_invoice.id;
    select * into v_invoice from public.invoices i where i.id = v_invoice.id;

    insert into public.write_requests (clinic_id, request_id, rpc, result)
    values (v_clinic, p_request_id, 'reverse_payment',
            jsonb_build_object('invoice', to_jsonb(v_invoice), 'reversal', to_jsonb(v_rev)))
    on conflict (clinic_id, request_id) do nothing;

    return jsonb_build_object('invoice', to_jsonb(v_invoice), 'reversal', to_jsonb(v_rev));
  end $fn$;
  $sql34c$;

  execute $sql34d$
  create or replace function public.close_day(p_request_id uuid, p_close jsonb)
  returns jsonb language plpgsql security definer set search_path = public as $fn$
  declare
    v_clinic uuid;
    v_branch uuid;
    v_day date;
    v_counted bigint;
    v_note text;
    v_staff uuid;
    v_prior jsonb;
    v_unknown text;
    v_billed bigint;
    v_invoices int;
    v_collected bigint;
    v_cash bigint;
    v_post_close bigint;
    v_reversed bigint;
    v_visits int;
    v_appointments int;
    v_no_shows int;
    v_new_patients int;
    v_by_method jsonb;
    v_variance bigint;
    v_row public.day_closes;
    v_totals jsonb;
    v_keys text[] := array['clinic_id', 'branch_id', 'closed_on', 'counted_cash_paise', 'note'];
  begin
    if p_request_id is null then
      raise exception 'a request id is required' using errcode = '22023';
    end if;
    if p_close is null or jsonb_typeof(p_close) <> 'object' then
      raise exception 'a close payload is required' using errcode = '22023';
    end if;

    v_clinic := nullif(btrim(coalesce(p_close->>'clinic_id', '')), '')::uuid;
    if v_clinic is null then
      raise exception 'the clinic is required' using errcode = '22023';
    end if;

    -- The desk that holds the cash closes its drawer. It is the same two seats that take the money.
    if not public.has_role(v_clinic, array['owner', 'frontdesk']) then
      raise exception 'only the clinic owner or the front desk can close a day'
        using errcode = '42501';
    end if;

    select w.result into v_prior from public.write_requests w
     where w.clinic_id = v_clinic and w.request_id = p_request_id;
    if v_prior is not null then
      return v_prior;
    end if;

    if not public.clinic_can_write(v_clinic) then
      raise exception 'this clinic licence is read-only - renew it before closing a day'
        using errcode = '42501';
    end if;

    select string_agg(k, ', ' order by k) into v_unknown
      from jsonb_object_keys(p_close) k
     where not (k = any (v_keys));
    if v_unknown is not null then
      raise exception 'unknown day-close field(s): % - refusing rather than dropping them',
        v_unknown using errcode = '22023';
    end if;

    v_day := coalesce(nullif(btrim(coalesce(p_close->>'closed_on', '')), '')::date, current_date);
    v_branch := nullif(btrim(coalesce(p_close->>'branch_id', '')), '')::uuid;
    if v_branch is null then
      select b.id into v_branch from public.branches b
       where b.clinic_id = v_clinic order by b.created_at, b.id limit 1;
    end if;
    if v_branch is null or not exists (
      select 1 from public.branches b where b.id = v_branch and b.clinic_id = v_clinic) then
      raise exception 'that branch is not in this clinic' using errcode = '42501';
    end if;
    if v_day > current_date then
      raise exception 'a day cannot be closed before it has happened' using errcode = '22023';
    end if;

    v_counted := nullif(btrim(coalesce(p_close->>'counted_cash_paise', '')), '')::bigint;
    if v_counted is not null and v_counted < 0 then
      raise exception 'cash counted cannot be negative' using errcode = '22023';
    end if;
    v_note := btrim(coalesce(p_close->>'note', ''));
    if char_length(v_note) > 500 then
      raise exception 'the note is longer than 500 characters' using errcode = '22023';
    end if;

    -- One drawer, one close at a time: two people pressing Close at the same instant queue here, and the
    -- second one recomputes after the first has committed.
    perform pg_advisory_xact_lock(hashtextextended(
      'day-close|' || v_clinic::text || '|' || v_branch::text || '|' || v_day::text, 0));

    -- The figures, from the tables that own them. Nothing here comes from the screen.
    select count(*)::int, coalesce(sum(i.total_paise), 0)
      into v_invoices, v_billed
      from public.invoices i
     where i.clinic_id = v_clinic
       and coalesce(i.branch_id, v_branch) = v_branch
       and i.issued_on = v_day
       and i.status <> 'void';

    select
      coalesce(sum(case p.kind when 'payment' then p.amount_paise else -p.amount_paise end), 0),
      coalesce(sum(case when p.kind = 'payment' and p.method = 'cash' then p.amount_paise
                        when p.kind = 'reversal' and p.method = 'cash' then -p.amount_paise else 0 end), 0),
      coalesce(sum(case when p.kind = 'payment' and p.post_close then p.amount_paise else 0 end), 0),
      coalesce(sum(case when p.kind = 'reversal' then p.amount_paise else 0 end), 0)
      into v_collected, v_cash, v_post_close, v_reversed
      from public.invoice_payments p
     where p.clinic_id = v_clinic and p.branch_id = v_branch and p.paid_on = v_day;

    select coalesce(jsonb_agg(jsonb_build_object('method', m.method, 'count', m.n, 'amount', m.amount)
                              order by m.amount desc), '[]'::jsonb)
      into v_by_method
      from (
        select p.method,
               count(*)::int as n,
               sum(case p.kind when 'payment' then p.amount_paise else -p.amount_paise end) as amount
          from public.invoice_payments p
         where p.clinic_id = v_clinic and p.branch_id = v_branch and p.paid_on = v_day
         group by p.method
        having sum(case p.kind when 'payment' then p.amount_paise else -p.amount_paise end) <> 0
      ) m;

    select count(*)::int into v_visits
      from public.consultations c
     where c.clinic_id = v_clinic and c.visited_on = v_day
       and coalesce(c.branch_id, v_branch) = v_branch;

    select count(*)::int,
           count(*) filter (where a.status = 'no-show')::int
      into v_appointments, v_no_shows
      from public.appointments a
     where a.clinic_id = v_clinic and a.scheduled_on = v_day
       and coalesce(a.branch_id, v_branch) = v_branch
       and a.token_no is null;

    -- Patients are clinic-wide records, not branch ones: the register is shared, so this count is the
    -- clinic's new patients that day. Nothing else on the sheet is shared.
    select count(*)::int into v_new_patients
      from public.patients p
     where p.clinic_id = v_clinic and p.created_at::date = v_day;

    -- Money that arrived after this drawer was already closed is not folded into the figure: it is its own
    -- line, so a sheet somebody signed stays the sheet they signed.
    v_totals := jsonb_build_object(
      'snapshotVersion', 3,
      'source', 'ledger',
      'iso', v_day,
      'branchId', v_branch,
      'invoices', v_invoices,
      'billed', v_billed,
      'collected', v_collected,
      'cash', v_cash,
      'reversed', v_reversed,
      'collectedAfterClose', v_post_close,
      'byMethod', v_by_method,
      'visits', v_visits,
      'appointments', v_appointments,
      'noShows', v_no_shows,
      'newPatients', v_new_patients);

    v_variance := case when v_counted is null then null else v_counted - v_cash end;
    if v_variance is not null and v_variance <> 0 and v_note = '' then
      raise exception 'the drawer is % - a cash difference needs a note',
        case when v_variance < 0 then 'short' else 'over' end
        using errcode = '22023';
    end if;

    select s.id into v_staff from public.staff s
     where s.clinic_id = v_clinic and s.user_id = auth.uid() and s.active;

    insert into public.day_closes
      (clinic_id, branch_id, closed_on, totals, expected_cash_paise, counted_cash_paise, variance_paise,
       note, status, closed_by, closed_at)
    values (v_clinic, v_branch, v_day, v_totals, v_cash, v_counted, v_variance,
            left(v_note, 500), 'closed', v_staff, now())
    on conflict (clinic_id, branch_id, closed_on) do update set
      totals = excluded.totals,
      expected_cash_paise = excluded.expected_cash_paise,
      counted_cash_paise = excluded.counted_cash_paise,
      variance_paise = excluded.variance_paise,
      note = excluded.note,
      status = 'closed',
      closed_by = excluded.closed_by,
      closed_at = excluded.closed_at
    returning * into v_row;

    -- Payments that landed after the earlier close of this same drawer are marked now, so the next sheet
    -- shows them as late rather than as an unexplained difference.
    update public.invoice_payments p
       set post_close = true, closed_day_id = v_row.id
     where p.clinic_id = v_clinic and p.branch_id = v_branch and p.paid_on = v_day
       and p.post_close = false and p.created_at > v_row.closed_at;

    insert into public.write_requests (clinic_id, request_id, rpc, result)
    values (v_clinic, p_request_id, 'close_day', jsonb_build_object('close', to_jsonb(v_row)))
    on conflict (clinic_id, request_id) do nothing;

    return jsonb_build_object('close', to_jsonb(v_row));
  end $fn$;
  $sql34d$;

  revoke all on function public.close_day(uuid, jsonb) from public, anon;
  grant execute on function public.close_day(uuid, jsonb) to authenticated;

  -- A close is written by the function, never by a browser: the totals have to be the database's.
  revoke insert, update, delete on public.day_closes from anon, authenticated;

  insert into public.schema_migrations (version, name, app_version, summary)
  values (34, 'server-confirmed-day-close', '1.52.0',
          'close_day() computes billed, collected, cash, method split, post-close money, visits and appointments from invoices/invoice_payments/consultations under a per-(clinic,branch,day) advisory lock; day_closes is per branch per day with the clinic-wide uniqueness replaced, a variance needs a note, and money that lands after a close is marked post_close instead of changing a signed figure')
  on conflict (version) do nothing;

  update public.app_meta set schema_version = 34, applied_at = now(),
    notes = 'server-confirmed writes (6/7) - a day close is computed by the database from the payment ledger, per branch, under a lock, and money taken after a close is marked as late instead of changing the figure'
   where schema_version < 34;
end $migration34$;

-- §35 · SERVER-CONFIRMED VOID (schema 35)
--
-- The other half of the billing gap the banner has been naming since 1.47.2: a bill can be raised by a
-- visit (schema 32) and paid against (schema 33), but there has never been a way to say *"this bill should
-- not have existed"*. `void_invoice()` is that way, and it is deliberately the narrowest write in the set.
--
-- The clinic owner made three decisions before this was written:
--
--   1. **Only the owner voids.** Reversing a payment already is an owner act because it takes money back
--      out of the day's takings; voiding a bill is the same act with a wider blast radius — it removes a
--      whole document from `billed`. The front desk asks. No seat other than owner passes.
--   2. **Money must be gone before the bill is.** A void is refused while any payment still stands, and
--      says how many. The owner reverses each payment first, one by one, each with its own reason — so the
--      ledger shows two decisions and the money trail shows who took what back and why. A single
--      "void and refund" would compress both into one sentence, and a sentence is not an audit trail.
--   3. **A closed day is history.** A bill from a drawer that has already been closed can still be voided
--      — the owner is not told to wait — but the void is stamped `post_close` with the id of the close it
--      landed after. The signed sheet does not change; the day screen shows *"voided after close"* as its
--      own line, the same way late money is shown as its own line.
--
-- What a void does *not* do: it does not renumber anything, it does not delete a row, and it does not
-- touch the payments. `invoices.number` stays unique for the clinic, so a voided bill's number is never
-- handed to another patient. The row keeps `void_reason`, `voided_at` and `voided_by` for as long as the
-- clinic exists.
--
-- `close_day()` already excludes void bills from `billed` and its invoice count (schema 34), so a void
-- that lands before the close simply is not billed; a void that lands after it is a marked line, not a
-- changed figure.

do $migration35$
begin
  if public.app_schema_version() >= 35 then
    return;
  end if;

  execute $sql35a$
  -- The stamp: who voided it, why, when, and which closed drawer it landed after.
  alter table public.invoices add column if not exists voided_at timestamptz;
  alter table public.invoices add column if not exists voided_by uuid references public.staff(id) on delete set null;
  alter table public.invoices add column if not exists void_reason text not null default '';
  alter table public.invoices add column if not exists post_close boolean not null default false;
  alter table public.invoices add column if not exists closed_day_id uuid references public.day_closes(id) on delete set null;
  $sql35a$;

  execute $sql35b$
  create or replace function public.void_invoice(p_request_id uuid, p_void jsonb)
  returns jsonb language plpgsql security definer set search_path = public as $fn$
  declare
    v_clinic uuid;
    v_invoice_id uuid;
    v_reason text;
    v_invoice public.invoices;
    v_branch uuid;
    v_close uuid;
    v_staff uuid;
    v_prior jsonb;
    v_unknown text;
    v_standing int;
    v_standing_paise bigint;
    v_voided public.invoices;
    v_keys text[] := array['clinic_id', 'invoice_id', 'reason'];
  begin
    if p_request_id is null then
      raise exception 'a request id is required' using errcode = '22023';
    end if;
    if p_void is null or jsonb_typeof(p_void) <> 'object' then
      raise exception 'a void payload is required' using errcode = '22023';
    end if;

    v_clinic := nullif(btrim(coalesce(p_void->>'clinic_id', '')), '')::uuid;
    if v_clinic is null then
      raise exception 'the clinic is required' using errcode = '22023';
    end if;

    -- Owner only. Not the front desk, not the doctor, not a manager-shaped account that happens to hold a
    -- billing screen open.
    if not public.has_role(v_clinic, array['owner']) then
      raise exception 'only the clinic owner can void an invoice' using errcode = '42501';
    end if;

    select w.result into v_prior from public.write_requests w
     where w.clinic_id = v_clinic and w.request_id = p_request_id;
    if v_prior is not null then
      return v_prior;
    end if;

    if not public.clinic_can_write(v_clinic) then
      raise exception 'this clinic licence is read-only - renew it before voiding an invoice'
        using errcode = '42501';
    end if;

    select string_agg(k, ', ' order by k) into v_unknown
      from jsonb_object_keys(p_void) k
     where not (k = any (v_keys));
    if v_unknown is not null then
      raise exception 'unknown void field(s): % - refusing rather than dropping them',
        v_unknown using errcode = '22023';
    end if;

    v_invoice_id := nullif(btrim(coalesce(p_void->>'invoice_id', '')), '')::uuid;
    v_reason := btrim(coalesce(p_void->>'reason', ''));
    if v_invoice_id is null then
      raise exception 'the invoice is required' using errcode = '22023';
    end if;
    if v_reason = '' then
      raise exception 'a void needs a reason' using errcode = '22023';
    end if;
    if char_length(v_reason) > 500 then
      raise exception 'the reason is longer than 500 characters' using errcode = '22023';
    end if;

    -- The invoice row is the lock: two owners pressing Void at once queue here, and the second one sees a
    -- bill that is already void.
    select * into v_invoice from public.invoices i
     where i.id = v_invoice_id and i.clinic_id = v_clinic
     for update;
    if v_invoice.id is null then
      raise exception 'that invoice is not in this clinic' using errcode = 'P0002';
    end if;
    if v_invoice.status = 'void' then
      raise exception 'this bill is already void' using errcode = '22023';
    end if;

    -- Money first. A standing payment is any payment row without a reversal naming it.
    select count(*)::int, coalesce(sum(p.amount_paise), 0)
      into v_standing, v_standing_paise
      from public.invoice_payments p
     where p.invoice_id = v_invoice.id and p.kind = 'payment'
       and not exists (select 1 from public.invoice_payments r
                        where r.reverses_id = p.id and r.kind = 'reversal');
    if v_standing > 0 then
      raise exception 'this bill still has % standing payment(s) totalling % paise - reverse each one, then void it',
        v_standing, v_standing_paise using errcode = '22023';
    end if;

    v_branch := coalesce(v_invoice.branch_id,
      (select b.id from public.branches b where b.clinic_id = v_clinic order by b.created_at, b.id limit 1));

    -- Same rule as a late payment: the drawer that was already closed is named, not reopened.
    select d.id into v_close from public.day_closes d
     where d.clinic_id = v_clinic and d.branch_id = v_branch
       and d.closed_on = current_date and d.status = 'closed'
     order by d.closed_at desc limit 1;

    select s.id into v_staff from public.staff s
     where s.clinic_id = v_clinic and s.user_id = auth.uid() and s.active;

    update public.invoices i
       set status = 'void',
           paid_paise = 0,
           voided_at = now(),
           voided_by = v_staff,
           void_reason = left(v_reason, 500),
           post_close = v_close is not null,
           closed_day_id = v_close
     where i.id = v_invoice.id
    returning * into v_voided;

    insert into public.write_requests (clinic_id, request_id, rpc, result)
    values (v_clinic, p_request_id, 'void_invoice', jsonb_build_object('invoice', to_jsonb(v_voided)))
    on conflict (clinic_id, request_id) do nothing;

    return jsonb_build_object('invoice', to_jsonb(v_voided));
  end $fn$;
  $sql35b$;

  revoke all on function public.void_invoice(uuid, jsonb) from public, anon;
  grant execute on function public.void_invoice(uuid, jsonb) to authenticated;

  -- A bill is written by the functions that own it — the visit transaction, the payment ledger, the void.
  -- No browser edits one, and nothing deletes one: a voided bill stays in the table, numbered, forever.
  revoke insert, update, delete on public.invoices from anon, authenticated;

  insert into public.schema_migrations (version, name, app_version, summary)
  values (35, 'server-confirmed-void', '1.53.0',
          'void_invoice() is owner-only, refuses while any payment still stands (each must be reversed with its own reason first), keeps the bill row and its number forever, stamps void_reason/voided_at/voided_by, and marks a void that lands after its day was closed with post_close + closed_day_id instead of changing a signed sheet')
  on conflict (version) do nothing;

  -- Still 6 of 7: a void is not a row in the rollout, it is the second of the two billing shapes that were
  -- never a payment. Row 7 is staff/settings, which still refuses.
  update public.app_meta set schema_version = 35, applied_at = now(),
    notes = 'server-confirmed writes (6/7) - a void is the owner''s act, refused until every payment against the bill has been reversed one by one, and marked as late when it lands after the drawer was closed - a hand-typed bill is the last billing gap'
   where schema_version < 35;
end $migration35$;

-- §36 · SERVER-CONFIRMED BILLS, WRITTEN BY HAND (schema 36)
--
-- The last billing shape, and the only one that was still refused on purpose: a bill with no visit behind
-- it. Everything below is the first half of the owner's plan (`PLAN-HAND-TYPED-BILL.md`), built to the
-- three decisions he made:
--
--   1. **Drafts first.** A bill can be saved before it is handed over. A draft has **no bill number** — the
--      column is `not null` and unique per clinic, so it carries `DRAFT/<id>` instead — and it is **not
--      billed**: `close_day()` stops counting it, and `record_payment()` refuses it. Issuing is the separate
--      act (`issue_invoice()`), and only then is a number allocated, from the same series a visit's bill
--      uses, under the same `clinic_counters` row.
--   2. **Owner and front desk raise bills.** The doctor writes clinical notes, not bills.
--   3. **Editing an issued bill is still refused** in this schema — that is slice 2, and the message says
--      what to do instead. Editing a draft is allowed, and needs the owner.
--
-- What the screen sends and what the database decides:
--
--   the screen sends   patient, doctor, appointment, day, lines, discount, notes, draft-or-issue
--   the database says   the line totals, the tax, the bill total, the number, the branch, the status
--
-- There is no service catalogue table in this database — the price list lives in the app
-- (`src/lib/invoicing.mjs`). So the server does not re-price from a catalogue it does not have; it owns the
-- **arithmetic and the invariants**, computed exactly as `computeInvoice()` computes them, and refuses any
-- payload that tries to state a total itself.

do $migration36$
begin
  if public.app_schema_version() >= 36 then
    return;
  end if;

  execute $sql36a$
  -- One allocator for hand-typed and visit bills alike: `<prefix>/<fy>/<seq>`, FY taken from the bill's own
  -- day, seeded from the highest number already in that series when the counter row does not exist yet.
  -- `next_invoice_number()` (schema 3) is still granted but is documented as racy and is revoked below.
  create or replace function public.allocate_invoice_number(p_clinic uuid, p_day date)
  returns text language plpgsql security definer set search_path = public as $fn$
  declare
    v_prefix text;
    v_fy text;
    v_scope text;
    v_n bigint;
  begin
    select coalesce(nullif(btrim(c.invoice_prefix), ''), 'INV') into v_prefix
      from public.clinics c where c.id = p_clinic;

    v_fy := case when extract(month from p_day) >= 4
                 then to_char(p_day, 'YY') || '-' || to_char(p_day + interval '1 year', 'YY')
                 else to_char(p_day - interval '1 year', 'YY') || '-' || to_char(p_day, 'YY')
            end;

    v_scope := 'invoice:' || v_fy;
    insert into public.clinic_counters (clinic_id, kind, scope, next_value)
    select p_clinic, 'invoice', v_scope,
           coalesce((select max(nullif(regexp_replace(i.number, '^.*/', ''), '')::bigint)
                       from public.invoices i
                      where i.clinic_id = p_clinic and i.number like '%/' || v_fy || '/%'), 0) + 1
    on conflict (clinic_id, kind, scope) do nothing;

    update public.clinic_counters c
       set next_value = c.next_value + 1
     where c.clinic_id = p_clinic and c.kind = 'invoice' and c.scope = v_scope
    returning c.next_value - 1 into v_n;

    return v_prefix || '/' || v_fy || '/' || lpad(v_n::text, 4, '0');
  end $fn$;
  $sql36a$;

  execute $sql36b$
  create or replace function public.save_invoice(p_request_id uuid, p_invoice jsonb)
  returns jsonb language plpgsql security definer set search_path = public as $fn$
  declare
    v_clinic uuid;
    v_clinic_row public.clinics;
    v_id uuid;
    v_new_id uuid;
    v_patient uuid;
    v_doctor uuid;
    v_appt uuid;
    v_issued date;
    v_notes text;
    v_discount bigint;
    v_want_issue boolean;
    v_rows jsonb;
    v_clean jsonb := '[]'::jsonb;
    v_line jsonb;
    v_qty int;
    v_rate bigint;
    v_line_disc bigint;
    v_tax_rate numeric;
    v_gross bigint;
    v_discount_line bigint;
    v_taxable bigint;
    v_line_tax bigint;
    v_subtotal bigint := 0;
    v_line_discounts bigint := 0;
    v_taxable_total bigint := 0;
    v_tax_total bigint := 0;
    v_bill_discount bigint;
    v_total bigint;
    v_branch uuid;
    v_number text;
    v_status text;
    v_prior jsonb;
    v_unknown text;
    v_gst boolean;
    v_existing public.invoices;
    v_row public.invoices;
    v_keys text[] := array['clinic_id', 'invoice_id', 'patient_id', 'doctor_id', 'appointment_id',
                           'issued_on', 'lines', 'discount_paise', 'notes', 'issue'];
  begin
    if p_request_id is null then
      raise exception 'a request id is required' using errcode = '22023';
    end if;
    if p_invoice is null or jsonb_typeof(p_invoice) <> 'object' then
      raise exception 'a bill payload is required' using errcode = '22023';
    end if;

    v_clinic := nullif(btrim(coalesce(p_invoice->>'clinic_id', '')), '')::uuid;
    if v_clinic is null then
      raise exception 'the clinic is required' using errcode = '22023';
    end if;

    if not public.has_role(v_clinic, array['owner', 'frontdesk']) then
      raise exception 'only the clinic owner or the front desk can write a bill' using errcode = '42501';
    end if;

    select w.result into v_prior from public.write_requests w
     where w.clinic_id = v_clinic and w.request_id = p_request_id;
    if v_prior is not null then
      return v_prior;
    end if;

    if not public.clinic_can_write(v_clinic) then
      raise exception 'this clinic licence is read-only - renew it before writing a bill'
        using errcode = '42501';
    end if;

    -- A payload that names a number, a total or a status is refused rather than quietly ignored: the whole
    -- point of this function is that those are the database's to decide.
    select string_agg(k, ', ' order by k) into v_unknown
      from jsonb_object_keys(p_invoice) k
     where not (k = any (v_keys));
    if v_unknown is not null then
      raise exception 'unknown bill field(s): % - the number, the totals and the status are the database''s',
        v_unknown using errcode = '22023';
    end if;

    select * into v_clinic_row from public.clinics c where c.id = v_clinic;
    v_gst := coalesce(v_clinic_row.gst_enabled, true);

    v_id := nullif(btrim(coalesce(p_invoice->>'invoice_id', '')), '')::uuid;
    v_want_issue := coalesce((p_invoice->>'issue')::boolean, false);

    -- ------------------------------------------------------------------ the lines, priced by the server
    v_rows := p_invoice->'lines';
    if v_rows is null or jsonb_typeof(v_rows) <> 'array' or jsonb_array_length(v_rows) = 0 then
      raise exception 'a bill needs at least one line' using errcode = '22023';
    end if;
    if jsonb_array_length(v_rows) > 60 then
      raise exception 'a bill can have at most 60 lines' using errcode = '22023';
    end if;

    for v_line in select value from jsonb_array_elements(v_rows) loop
      if jsonb_typeof(v_line) <> 'object' then
        raise exception 'every line must be an object' using errcode = '22023';
      end if;
      if btrim(coalesce(v_line->>'name', '')) = '' then
        raise exception 'every line needs a description' using errcode = '22023';
      end if;

      -- Typed by a person, so parsed by hand: a malformed number is a refusal, not a 22P02 from the cast.
      if btrim(coalesce(v_line->>'qty', '1')) !~ '^[0-9]{1,3}$' then
        raise exception 'a line quantity must be a whole number between 1 and 999' using errcode = '22023';
      end if;
      if btrim(coalesce(v_line->>'rate_paise', '0')) !~ '^[0-9]{1,8}$' then
        raise exception 'a line rate must be a whole number of paise' using errcode = '22023';
      end if;
      if btrim(coalesce(v_line->>'discount', '0')) !~ '^[0-9]{1,9}$' then
        raise exception 'a line discount must be a whole number of paise' using errcode = '22023';
      end if;
      if btrim(coalesce(v_line->>'tax_rate', '0')) !~ '^[0-9]{1,2}(\.[0-9]{1,3})?$' then
        raise exception 'a tax rate must be a percentage between 0 and 28' using errcode = '22023';
      end if;

      v_qty := btrim(coalesce(v_line->>'qty', '1'))::int;
      v_rate := btrim(coalesce(v_line->>'rate_paise', '0'))::bigint;
      v_line_disc := btrim(coalesce(v_line->>'discount', '0'))::bigint;
      v_tax_rate := case when v_gst then btrim(coalesce(v_line->>'tax_rate', '0'))::numeric else 0 end;

      if v_qty < 1 then
        raise exception 'a line quantity must be at least 1' using errcode = '22023';
      end if;
      if v_tax_rate < 0 or v_tax_rate > 28 then
        raise exception 'a tax rate must be between 0 and 28 percent' using errcode = '22023';
      end if;

      -- Exactly the arithmetic in src/lib/invoicing.mjs `computeLine`, so the preview and the row agree.
      v_gross := v_qty::bigint * v_rate;
      v_discount_line := least(v_gross, v_line_disc);
      v_taxable := v_gross - v_discount_line;
      v_line_tax := round(v_taxable * v_tax_rate / 100);

      v_subtotal := v_subtotal + v_gross;
      v_line_discounts := v_line_discounts + v_discount_line;
      v_taxable_total := v_taxable_total + v_taxable;
      v_tax_total := v_tax_total + v_line_tax;

      v_clean := v_clean || jsonb_build_object(
        'service_id', left(coalesce(v_line->>'service_id', ''), 64),
        'name', left(btrim(v_line->>'name'), 120),
        'category', left(coalesce(nullif(btrim(v_line->>'category'), ''), 'Service'), 40),
        'qty', v_qty,
        'rate_paise', v_rate,
        'discount', v_discount_line,
        'tax_rate', v_tax_rate,
        'total', v_taxable + v_line_tax);
    end loop;

    if btrim(coalesce(p_invoice->>'discount_paise', '0')) !~ '^[0-9]{1,9}$' then
      raise exception 'the bill discount must be a whole number of paise' using errcode = '22023';
    end if;
    v_discount := btrim(coalesce(p_invoice->>'discount_paise', '0'))::bigint;
    v_bill_discount := least(greatest(v_subtotal - v_line_discounts, 0), v_discount);
    v_total := (v_taxable_total - v_bill_discount) + v_tax_total;
    if v_total < 0 then
      raise exception 'a bill cannot come to a negative amount' using errcode = '22023';
    end if;

    v_notes := left(btrim(coalesce(p_invoice->>'notes', '')), 500);
    v_issued := coalesce(nullif(btrim(coalesce(p_invoice->>'issued_on', '')), '')::date, current_date);
    if v_issued > current_date then
      raise exception 'a bill cannot be dated in the future' using errcode = '22023';
    end if;

    -- ------------------------------------------------------------------ edit, or create?
    if v_id is not null then
      select * into v_existing from public.invoices i
       where i.id = v_id and i.clinic_id = v_clinic
       for update;
      if v_existing.id is null then
        raise exception 'that bill is not in this clinic' using errcode = 'P0002';
      end if;
      if not public.has_role(v_clinic, array['owner']) then
        raise exception 'only the clinic owner can change a bill that has been saved' using errcode = '42501';
      end if;
      if v_existing.status = 'void' then
        raise exception 'this bill is void - raise a new one instead' using errcode = '22023';
      end if;
      if v_existing.status <> 'draft' then
        raise exception 'this bill has already been issued - editing an issued bill is not built yet, so void it and raise a new one'
          using errcode = '22023';
      end if;

      update public.invoices i
         set patient_id = v_existing.patient_id,
             doctor_id = v_existing.doctor_id,
             issued_on = v_issued,
             lines = v_clean,
             subtotal_paise = v_subtotal,
             discount_paise = v_bill_discount,
             tax_paise = v_tax_total,
             total_paise = v_total,
             notes = v_notes,
             updated_at = now()
       where i.id = v_existing.id
      returning * into v_row;

      insert into public.write_requests (clinic_id, request_id, rpc, result)
      values (v_clinic, p_request_id, 'save_invoice', jsonb_build_object('invoice', to_jsonb(v_row)))
      on conflict (clinic_id, request_id) do nothing;
      return jsonb_build_object('invoice', to_jsonb(v_row));
    end if;

    -- ------------------------------------------------------------------ create
    v_patient := nullif(btrim(coalesce(p_invoice->>'patient_id', '')), '')::uuid;
    if v_patient is null or not exists (
      select 1 from public.patients p where p.id = v_patient and p.clinic_id = v_clinic) then
      raise exception 'that patient is not in this clinic' using errcode = 'P0002';
    end if;

    v_doctor := nullif(btrim(coalesce(p_invoice->>'doctor_id', '')), '')::uuid;
    if v_doctor is not null and not exists (
      select 1 from public.staff s where s.id = v_doctor and s.clinic_id = v_clinic) then
      raise exception 'that doctor is not on this clinic''s staff' using errcode = 'P0002';
    end if;

    v_appt := nullif(btrim(coalesce(p_invoice->>'appointment_id', '')), '')::uuid;
    if v_appt is not null then
      if not exists (select 1 from public.appointments a
                      where a.id = v_appt and a.clinic_id = v_clinic) then
        raise exception 'that appointment is not in this clinic' using errcode = 'P0002';
      end if;
      if exists (select 1 from public.invoices i
                  where i.clinic_id = v_clinic and i.appointment_id = v_appt) then
        raise exception 'that appointment already has a bill' using errcode = '22023';
      end if;
    end if;

    v_branch := coalesce(public.current_branch_id(v_clinic),
      (select b.id from public.branches b where b.clinic_id = v_clinic order by b.created_at, b.id limit 1));

    v_new_id := gen_random_uuid();
    if v_want_issue then
      v_number := public.allocate_invoice_number(v_clinic, v_issued);
      v_status := 'unpaid';
    else
      -- Not a bill number: a marker, so the column stays usable and nothing can mistake a draft for a bill.
      v_number := 'DRAFT/' || left(replace(v_new_id::text, '-', ''), 8);
      v_status := 'draft';
    end if;

    insert into public.invoices
      (id, clinic_id, number, patient_id, doctor_id, appointment_id, issued_on, lines,
       subtotal_paise, discount_paise, tax_paise, total_paise, paid_paise, method, status, notes, branch_id)
    values (v_new_id, v_clinic, v_number, v_patient, v_doctor, v_appt, v_issued, v_clean,
            v_subtotal, v_bill_discount, v_tax_total, v_total, 0, 'cash', v_status, v_notes, v_branch)
    returning * into v_row;

    insert into public.write_requests (clinic_id, request_id, rpc, result)
    values (v_clinic, p_request_id, 'save_invoice', jsonb_build_object('invoice', to_jsonb(v_row)))
    on conflict (clinic_id, request_id) do nothing;

    return jsonb_build_object('invoice', to_jsonb(v_row));
  end $fn$;
  $sql36b$;

  execute $sql36c$
  -- Draft to bill. The number is allocated here and nowhere else, so a draft that is thrown away never
  -- consumes one and the series stays unbroken for the patient who eventually gets the bill.
  create or replace function public.issue_invoice(p_request_id uuid, p_issue jsonb)
  returns jsonb language plpgsql security definer set search_path = public as $fn$
  declare
    v_clinic uuid;
    v_id uuid;
    v_row public.invoices;
    v_number text;
    v_prior jsonb;
    v_unknown text;
    v_keys text[] := array['clinic_id', 'invoice_id'];
  begin
    if p_request_id is null then
      raise exception 'a request id is required' using errcode = '22023';
    end if;
    if p_issue is null or jsonb_typeof(p_issue) <> 'object' then
      raise exception 'an issue payload is required' using errcode = '22023';
    end if;

    v_clinic := nullif(btrim(coalesce(p_issue->>'clinic_id', '')), '')::uuid;
    if v_clinic is null then
      raise exception 'the clinic is required' using errcode = '22023';
    end if;

    if not public.has_role(v_clinic, array['owner', 'frontdesk']) then
      raise exception 'only the clinic owner or the front desk can issue a bill' using errcode = '42501';
    end if;

    select w.result into v_prior from public.write_requests w
     where w.clinic_id = v_clinic and w.request_id = p_request_id;
    if v_prior is not null then
      return v_prior;
    end if;

    if not public.clinic_can_write(v_clinic) then
      raise exception 'this clinic licence is read-only - renew it before issuing a bill'
        using errcode = '42501';
    end if;

    select string_agg(k, ', ' order by k) into v_unknown
      from jsonb_object_keys(p_issue) k where not (k = any (v_keys));
    if v_unknown is not null then
      raise exception 'unknown issue field(s): % - refusing rather than dropping them',
        v_unknown using errcode = '22023';
    end if;

    v_id := nullif(btrim(coalesce(p_issue->>'invoice_id', '')), '')::uuid;
    if v_id is null then
      raise exception 'the bill is required' using errcode = '22023';
    end if;

    select * into v_row from public.invoices i
     where i.id = v_id and i.clinic_id = v_clinic
     for update;
    if v_row.id is null then
      raise exception 'that bill is not in this clinic' using errcode = 'P0002';
    end if;
    if v_row.status = 'void' then
      raise exception 'this bill is void - it cannot be issued' using errcode = '22023';
    end if;
    if v_row.status <> 'draft' then
      raise exception 'this bill has already been issued' using errcode = '22023';
    end if;
    if v_row.total_paise <= 0 then
      raise exception 'a bill with nothing on it cannot be issued' using errcode = '22023';
    end if;

    v_number := public.allocate_invoice_number(v_clinic, v_row.issued_on);

    update public.invoices i
       set number = v_number, status = 'unpaid', updated_at = now()
     where i.id = v_row.id
    returning * into v_row;

    insert into public.write_requests (clinic_id, request_id, rpc, result)
    values (v_clinic, p_request_id, 'issue_invoice', jsonb_build_object('invoice', to_jsonb(v_row)))
    on conflict (clinic_id, request_id) do nothing;

    return jsonb_build_object('invoice', to_jsonb(v_row));
  end $fn$;
  $sql36c$;

  -- A draft must be invisible to money, so these two functions are re-created with one rule each.
  execute $sql36d$
create or replace function public.record_payment(p_request_id uuid, p_payment jsonb)
  returns jsonb language plpgsql security definer set search_path = public as $fn$
  declare
    v_clinic uuid;
    v_invoice_id uuid;
    v_amount bigint;
    v_method text;
    v_reference text;
    v_paid_on date;
    v_invoice public.invoices;
    v_branch uuid;
    v_close uuid;
    v_paid bigint;
    v_status text;
    v_pay public.invoice_payments;
    v_staff uuid;
    v_prior jsonb;
    v_unknown text;
    v_keys text[] := array['clinic_id', 'invoice_id', 'amount_paise', 'method', 'reference', 'paid_on'];
  begin
    if p_request_id is null then
      raise exception 'a request id is required' using errcode = '22023';
    end if;
    if p_payment is null or jsonb_typeof(p_payment) <> 'object' then
      raise exception 'a payment payload is required' using errcode = '22023';
    end if;

    v_clinic := nullif(btrim(coalesce(p_payment->>'clinic_id', '')), '')::uuid;
    if v_clinic is null then
      raise exception 'the clinic is required' using errcode = '22023';
    end if;

    if not public.has_role(v_clinic, array['owner', 'frontdesk']) then
      raise exception 'only the clinic owner or the front desk can record a payment'
        using errcode = '42501';
    end if;

    select w.result into v_prior from public.write_requests w
     where w.clinic_id = v_clinic and w.request_id = p_request_id;
    if v_prior is not null then
      return v_prior;
    end if;

    if not public.clinic_can_write(v_clinic) then
      raise exception 'this clinic licence is read-only - renew it before taking a payment'
        using errcode = '42501';
    end if;

    select string_agg(k, ', ' order by k) into v_unknown
      from jsonb_object_keys(p_payment) k
     where not (k = any (v_keys));
    if v_unknown is not null then
      raise exception 'unknown payment field(s): % - refusing rather than dropping them',
        v_unknown using errcode = '22023';
    end if;

    v_invoice_id := nullif(btrim(coalesce(p_payment->>'invoice_id', '')), '')::uuid;
    v_amount := coalesce(nullif(btrim(coalesce(p_payment->>'amount_paise', '')), '')::bigint, 0);
    v_method := lower(coalesce(nullif(btrim(coalesce(p_payment->>'method', '')), ''), 'cash'));
    v_reference := btrim(coalesce(p_payment->>'reference', ''));
    v_paid_on := coalesce(nullif(btrim(coalesce(p_payment->>'paid_on', '')), '')::date, current_date);

    if v_invoice_id is null then
      raise exception 'the invoice is required' using errcode = '22023';
    end if;
    if v_amount <= 0 then
      raise exception 'a payment must be more than zero' using errcode = '22023';
    end if;
    if v_method not in ('cash','upi','card','insurance','credit') then
      raise exception '% is not a payment method this clinic accepts', v_method using errcode = '22023';
    end if;
    if v_paid_on > current_date then
      raise exception 'a payment cannot be dated in the future' using errcode = '22023';
    end if;

    select * into v_invoice from public.invoices i
     where i.id = v_invoice_id and i.clinic_id = v_clinic
     for update;
    if v_invoice.id is null then
      raise exception 'that invoice is not in this clinic' using errcode = 'P0002';
    end if;
    if v_invoice.status = 'void' then
      raise exception 'this invoice is void, so no payment can be taken against it' using errcode = '22023';
    end if;

    -- A draft has no number and is not billed. Money against it would be money against a document that
    -- does not yet exist in the day's takings.
    if v_invoice.status = 'draft' then
      raise exception 'this bill is still a draft - issue it before taking money against it'
        using errcode = '22023';
    end if;

    v_paid := greatest(coalesce(v_invoice.paid_paise, 0), public.invoice_paid_total(v_invoice.id));
    if v_paid + v_amount > v_invoice.total_paise then
      raise exception 'the payment is more than the balance (% due)',
        to_char((v_invoice.total_paise - v_paid) / 100.0, 'FM999999990.00')
        using errcode = '22023';
    end if;

    -- Which drawer this money goes into. A bill knows its branch; one that predates branches falls back to
    -- the clinic's first.
    v_branch := coalesce(v_invoice.branch_id,
      (select b.id from public.branches b where b.clinic_id = v_clinic order by b.created_at, b.id limit 1));

    -- Late money is allowed and marked: the counter is never told "the day is closed". The closed row is
    -- recorded so the sheet can show it as its own line rather than change a signed figure.
    select d.id into v_close from public.day_closes d
     where d.clinic_id = v_clinic and d.branch_id = v_branch
       and d.closed_on = v_paid_on and d.status = 'closed'
     order by d.closed_at desc limit 1;

    select s.id into v_staff from public.staff s
     where s.clinic_id = v_clinic and s.user_id = auth.uid() and s.active;

    insert into public.invoice_payments
      (clinic_id, invoice_id, kind, amount_paise, method, reference, paid_on, taken_by,
       branch_id, post_close, closed_day_id)
    values (v_clinic, v_invoice.id, 'payment', v_amount, v_method, left(v_reference, 60), v_paid_on, v_staff,
            v_branch, v_close is not null, v_close)
    returning * into v_pay;

    v_paid := v_paid + v_amount;
    v_status := case
      when v_paid >= v_invoice.total_paise then 'paid'
      when v_paid > 0 then 'partial'
      else 'unpaid'
    end;

    update public.invoices i set
      paid_paise = v_paid,
      status = v_status,
      method = v_method,
      paid_on = v_paid_on,
      payment_ref = left(v_reference, 60)
    where i.id = v_invoice.id;

    select * into v_invoice from public.invoices i where i.id = v_invoice.id;

    insert into public.write_requests (clinic_id, request_id, rpc, result)
    values (v_clinic, p_request_id, 'record_payment',
            jsonb_build_object('invoice', to_jsonb(v_invoice), 'payment', to_jsonb(v_pay)))
    on conflict (clinic_id, request_id) do nothing;

    return jsonb_build_object('invoice', to_jsonb(v_invoice), 'payment', to_jsonb(v_pay));
  end $fn$;
  $sql36d$;

  execute $sql36e$
create or replace function public.close_day(p_request_id uuid, p_close jsonb)
  returns jsonb language plpgsql security definer set search_path = public as $fn$
  declare
    v_clinic uuid;
    v_branch uuid;
    v_day date;
    v_counted bigint;
    v_note text;
    v_staff uuid;
    v_prior jsonb;
    v_unknown text;
    v_billed bigint;
    v_invoices int;
    v_collected bigint;
    v_cash bigint;
    v_post_close bigint;
    v_reversed bigint;
    v_visits int;
    v_appointments int;
    v_no_shows int;
    v_new_patients int;
    v_by_method jsonb;
    v_variance bigint;
    v_row public.day_closes;
    v_totals jsonb;
    v_keys text[] := array['clinic_id', 'branch_id', 'closed_on', 'counted_cash_paise', 'note'];
  begin
    if p_request_id is null then
      raise exception 'a request id is required' using errcode = '22023';
    end if;
    if p_close is null or jsonb_typeof(p_close) <> 'object' then
      raise exception 'a close payload is required' using errcode = '22023';
    end if;

    v_clinic := nullif(btrim(coalesce(p_close->>'clinic_id', '')), '')::uuid;
    if v_clinic is null then
      raise exception 'the clinic is required' using errcode = '22023';
    end if;

    -- The desk that holds the cash closes its drawer. It is the same two seats that take the money.
    if not public.has_role(v_clinic, array['owner', 'frontdesk']) then
      raise exception 'only the clinic owner or the front desk can close a day'
        using errcode = '42501';
    end if;

    select w.result into v_prior from public.write_requests w
     where w.clinic_id = v_clinic and w.request_id = p_request_id;
    if v_prior is not null then
      return v_prior;
    end if;

    if not public.clinic_can_write(v_clinic) then
      raise exception 'this clinic licence is read-only - renew it before closing a day'
        using errcode = '42501';
    end if;

    select string_agg(k, ', ' order by k) into v_unknown
      from jsonb_object_keys(p_close) k
     where not (k = any (v_keys));
    if v_unknown is not null then
      raise exception 'unknown day-close field(s): % - refusing rather than dropping them',
        v_unknown using errcode = '22023';
    end if;

    v_day := coalesce(nullif(btrim(coalesce(p_close->>'closed_on', '')), '')::date, current_date);
    v_branch := nullif(btrim(coalesce(p_close->>'branch_id', '')), '')::uuid;
    if v_branch is null then
      select b.id into v_branch from public.branches b
       where b.clinic_id = v_clinic order by b.created_at, b.id limit 1;
    end if;
    if v_branch is null or not exists (
      select 1 from public.branches b where b.id = v_branch and b.clinic_id = v_clinic) then
      raise exception 'that branch is not in this clinic' using errcode = '42501';
    end if;
    if v_day > current_date then
      raise exception 'a day cannot be closed before it has happened' using errcode = '22023';
    end if;

    v_counted := nullif(btrim(coalesce(p_close->>'counted_cash_paise', '')), '')::bigint;
    if v_counted is not null and v_counted < 0 then
      raise exception 'cash counted cannot be negative' using errcode = '22023';
    end if;
    v_note := btrim(coalesce(p_close->>'note', ''));
    if char_length(v_note) > 500 then
      raise exception 'the note is longer than 500 characters' using errcode = '22023';
    end if;

    -- One drawer, one close at a time: two people pressing Close at the same instant queue here, and the
    -- second one recomputes after the first has committed.
    perform pg_advisory_xact_lock(hashtextextended(
      'day-close|' || v_clinic::text || '|' || v_branch::text || '|' || v_day::text, 0));

    -- The figures, from the tables that own them. Nothing here comes from the screen.
    select count(*)::int, coalesce(sum(i.total_paise), 0)
      into v_invoices, v_billed
      from public.invoices i
     where i.clinic_id = v_clinic
       and coalesce(i.branch_id, v_branch) = v_branch
       and i.issued_on = v_day
       and i.status not in ('void', 'draft');

    select
      coalesce(sum(case p.kind when 'payment' then p.amount_paise else -p.amount_paise end), 0),
      coalesce(sum(case when p.kind = 'payment' and p.method = 'cash' then p.amount_paise
                        when p.kind = 'reversal' and p.method = 'cash' then -p.amount_paise else 0 end), 0),
      coalesce(sum(case when p.kind = 'payment' and p.post_close then p.amount_paise else 0 end), 0),
      coalesce(sum(case when p.kind = 'reversal' then p.amount_paise else 0 end), 0)
      into v_collected, v_cash, v_post_close, v_reversed
      from public.invoice_payments p
     where p.clinic_id = v_clinic and p.branch_id = v_branch and p.paid_on = v_day;

    select coalesce(jsonb_agg(jsonb_build_object('method', m.method, 'count', m.n, 'amount', m.amount)
                              order by m.amount desc), '[]'::jsonb)
      into v_by_method
      from (
        select p.method,
               count(*)::int as n,
               sum(case p.kind when 'payment' then p.amount_paise else -p.amount_paise end) as amount
          from public.invoice_payments p
         where p.clinic_id = v_clinic and p.branch_id = v_branch and p.paid_on = v_day
         group by p.method
        having sum(case p.kind when 'payment' then p.amount_paise else -p.amount_paise end) <> 0
      ) m;

    select count(*)::int into v_visits
      from public.consultations c
     where c.clinic_id = v_clinic and c.visited_on = v_day
       and coalesce(c.branch_id, v_branch) = v_branch;

    select count(*)::int,
           count(*) filter (where a.status = 'no-show')::int
      into v_appointments, v_no_shows
      from public.appointments a
     where a.clinic_id = v_clinic and a.scheduled_on = v_day
       and coalesce(a.branch_id, v_branch) = v_branch
       and a.token_no is null;

    -- Patients are clinic-wide records, not branch ones: the register is shared, so this count is the
    -- clinic's new patients that day. Nothing else on the sheet is shared.
    select count(*)::int into v_new_patients
      from public.patients p
     where p.clinic_id = v_clinic and p.created_at::date = v_day;

    -- Money that arrived after this drawer was already closed is not folded into the figure: it is its own
    -- line, so a sheet somebody signed stays the sheet they signed.
    v_totals := jsonb_build_object(
      'snapshotVersion', 3,
      'source', 'ledger',
      'iso', v_day,
      'branchId', v_branch,
      'invoices', v_invoices,
      'billed', v_billed,
      'collected', v_collected,
      'cash', v_cash,
      'reversed', v_reversed,
      'collectedAfterClose', v_post_close,
      'byMethod', v_by_method,
      'visits', v_visits,
      'appointments', v_appointments,
      'noShows', v_no_shows,
      'newPatients', v_new_patients);

    v_variance := case when v_counted is null then null else v_counted - v_cash end;
    if v_variance is not null and v_variance <> 0 and v_note = '' then
      raise exception 'the drawer is % - a cash difference needs a note',
        case when v_variance < 0 then 'short' else 'over' end
        using errcode = '22023';
    end if;

    select s.id into v_staff from public.staff s
     where s.clinic_id = v_clinic and s.user_id = auth.uid() and s.active;

    insert into public.day_closes
      (clinic_id, branch_id, closed_on, totals, expected_cash_paise, counted_cash_paise, variance_paise,
       note, status, closed_by, closed_at)
    values (v_clinic, v_branch, v_day, v_totals, v_cash, v_counted, v_variance,
            left(v_note, 500), 'closed', v_staff, now())
    on conflict (clinic_id, branch_id, closed_on) do update set
      totals = excluded.totals,
      expected_cash_paise = excluded.expected_cash_paise,
      counted_cash_paise = excluded.counted_cash_paise,
      variance_paise = excluded.variance_paise,
      note = excluded.note,
      status = 'closed',
      closed_by = excluded.closed_by,
      closed_at = excluded.closed_at
    returning * into v_row;

    -- Payments that landed after the earlier close of this same drawer are marked now, so the next sheet
    -- shows them as late rather than as an unexplained difference.
    update public.invoice_payments p
       set post_close = true, closed_day_id = v_row.id
     where p.clinic_id = v_clinic and p.branch_id = v_branch and p.paid_on = v_day
       and p.post_close = false and p.created_at > v_row.closed_at;

    insert into public.write_requests (clinic_id, request_id, rpc, result)
    values (v_clinic, p_request_id, 'close_day', jsonb_build_object('close', to_jsonb(v_row)))
    on conflict (clinic_id, request_id) do nothing;

    return jsonb_build_object('close', to_jsonb(v_row));
  end $fn$;
  $sql36e$;

  revoke all on function public.allocate_invoice_number(uuid, date) from public, anon, authenticated;
  revoke all on function public.save_invoice(uuid, jsonb) from public, anon;
  grant execute on function public.save_invoice(uuid, jsonb) to authenticated;
  revoke all on function public.issue_invoice(uuid, jsonb) from public, anon;
  grant execute on function public.issue_invoice(uuid, jsonb) to authenticated;

  -- The legacy allocator is racy by construction (count, then insert). Everything that needs a number now
  -- asks the counter row inside its own transaction, so the browser no longer needs it.
  revoke execute on function public.next_invoice_number(uuid, text) from authenticated;

  insert into public.schema_migrations (version, name, app_version, summary)
  values (36, 'server-confirmed-bills', '1.54.0',
          'save_invoice() writes a bill by hand with the line totals, tax, bill discount and total computed by the database from the lines exactly as computeInvoice() does, refuses a payload that states a number or a total, saves it as a draft (DRAFT/<id>, status draft) or issues it (number from clinic_counters in the same series as a visit bill), and issue_invoice() turns a draft into a bill under the row lock. close_day() stops counting drafts as billed and record_payment() refuses a draft, so a draft is invisible to money until it is issued. Editing an issued bill is still refused')
  on conflict (version) do nothing;

  update public.app_meta set schema_version = 36, applied_at = now(),
    notes = 'server-confirmed writes (6/7) - a bill can be written by hand: the database prices the lines, saves it as a draft that counts nowhere, and issues it into the same number series a visit bill uses. Editing an issued bill is still refused, and so is staff/settings'
   where schema_version < 36;
end $migration36$;

-- §37 · CORRECTING A BILL THAT HAS BEEN ISSUED (schema 37)
--
-- Slice 2 of `PLAN-HAND-TYPED-BILL.md`, and the last billing act. Schema 36 let a bill be written and issued
-- but refused every change afterwards; the owner's answer was explicit: **allow the edit, and let the ledger
-- re-derive what is paid.**
--
-- So an edit is not a rewrite of the money. The lines are re-priced by the same arithmetic as 36 (the screen
-- still cannot state a total), and then:
--
--   what has been taken   = greatest(invoices.paid_paise, invoice_paid_total(id)) — the ledger's sum
--   the status            = paid / partial / unpaid, recomputed from that number and the new total
--   a total below it      = refused, because a bill cannot owe less than it has been paid. Reverse a payment
--                           first, or raise the total — the message says both.
--   a signed day          = the bill is stamped `post_close` with the drawer it was corrected after. The stored
--                           sheet does not change; the day screen already shows late corrections as their own
--                           line.
--
-- `invoice_guard` still refuses an ordinary seat changing a paid bill, and the audit trigger still records
-- before → after on the money fields. Nothing here deletes or renumbers.
do $migration37$
begin
  if public.app_schema_version() >= 37 then
    return;
  end if;

  execute $sql37a$
create or replace function public.save_invoice(p_request_id uuid, p_invoice jsonb)
  returns jsonb language plpgsql security definer set search_path = public as $fn$
  declare
    v_clinic uuid;
    v_clinic_row public.clinics;
    v_id uuid;
    v_new_id uuid;
    v_patient uuid;
    v_doctor uuid;
    v_appt uuid;
    v_issued date;
    v_notes text;
    v_discount bigint;
    v_want_issue boolean;
    v_rows jsonb;
    v_clean jsonb := '[]'::jsonb;
    v_line jsonb;
    v_qty int;
    v_rate bigint;
    v_line_disc bigint;
    v_tax_rate numeric;
    v_gross bigint;
    v_discount_line bigint;
    v_taxable bigint;
    v_line_tax bigint;
    v_subtotal bigint := 0;
    v_line_discounts bigint := 0;
    v_taxable_total bigint := 0;
    v_tax_total bigint := 0;
    v_bill_discount bigint;
    v_total bigint;
    v_branch uuid;
    v_number text;
    v_status text;
    v_prior jsonb;
    v_unknown text;
    v_gst boolean;
    v_existing public.invoices;
    v_row public.invoices;
    v_paid bigint;
    v_close uuid;
    v_keys text[] := array['clinic_id', 'invoice_id', 'patient_id', 'doctor_id', 'appointment_id',
                           'issued_on', 'lines', 'discount_paise', 'notes', 'issue'];
  begin
    if p_request_id is null then
      raise exception 'a request id is required' using errcode = '22023';
    end if;
    if p_invoice is null or jsonb_typeof(p_invoice) <> 'object' then
      raise exception 'a bill payload is required' using errcode = '22023';
    end if;

    v_clinic := nullif(btrim(coalesce(p_invoice->>'clinic_id', '')), '')::uuid;
    if v_clinic is null then
      raise exception 'the clinic is required' using errcode = '22023';
    end if;

    if not public.has_role(v_clinic, array['owner', 'frontdesk']) then
      raise exception 'only the clinic owner or the front desk can write a bill' using errcode = '42501';
    end if;

    select w.result into v_prior from public.write_requests w
     where w.clinic_id = v_clinic and w.request_id = p_request_id;
    if v_prior is not null then
      return v_prior;
    end if;

    if not public.clinic_can_write(v_clinic) then
      raise exception 'this clinic licence is read-only - renew it before writing a bill'
        using errcode = '42501';
    end if;

    -- A payload that names a number, a total or a status is refused rather than quietly ignored: the whole
    -- point of this function is that those are the database's to decide.
    select string_agg(k, ', ' order by k) into v_unknown
      from jsonb_object_keys(p_invoice) k
     where not (k = any (v_keys));
    if v_unknown is not null then
      raise exception 'unknown bill field(s): % - the number, the totals and the status are the database''s',
        v_unknown using errcode = '22023';
    end if;

    select * into v_clinic_row from public.clinics c where c.id = v_clinic;
    v_gst := coalesce(v_clinic_row.gst_enabled, true);

    v_id := nullif(btrim(coalesce(p_invoice->>'invoice_id', '')), '')::uuid;
    v_want_issue := coalesce((p_invoice->>'issue')::boolean, false);

    -- ------------------------------------------------------------------ the lines, priced by the server
    v_rows := p_invoice->'lines';
    if v_rows is null or jsonb_typeof(v_rows) <> 'array' or jsonb_array_length(v_rows) = 0 then
      raise exception 'a bill needs at least one line' using errcode = '22023';
    end if;
    if jsonb_array_length(v_rows) > 60 then
      raise exception 'a bill can have at most 60 lines' using errcode = '22023';
    end if;

    for v_line in select value from jsonb_array_elements(v_rows) loop
      if jsonb_typeof(v_line) <> 'object' then
        raise exception 'every line must be an object' using errcode = '22023';
      end if;
      if btrim(coalesce(v_line->>'name', '')) = '' then
        raise exception 'every line needs a description' using errcode = '22023';
      end if;

      -- Typed by a person, so parsed by hand: a malformed number is a refusal, not a 22P02 from the cast.
      if btrim(coalesce(v_line->>'qty', '1')) !~ '^[0-9]{1,3}$' then
        raise exception 'a line quantity must be a whole number between 1 and 999' using errcode = '22023';
      end if;
      if btrim(coalesce(v_line->>'rate_paise', '0')) !~ '^[0-9]{1,8}$' then
        raise exception 'a line rate must be a whole number of paise' using errcode = '22023';
      end if;
      if btrim(coalesce(v_line->>'discount', '0')) !~ '^[0-9]{1,9}$' then
        raise exception 'a line discount must be a whole number of paise' using errcode = '22023';
      end if;
      if btrim(coalesce(v_line->>'tax_rate', '0')) !~ '^[0-9]{1,2}(\.[0-9]{1,3})?$' then
        raise exception 'a tax rate must be a percentage between 0 and 28' using errcode = '22023';
      end if;

      v_qty := btrim(coalesce(v_line->>'qty', '1'))::int;
      v_rate := btrim(coalesce(v_line->>'rate_paise', '0'))::bigint;
      v_line_disc := btrim(coalesce(v_line->>'discount', '0'))::bigint;
      v_tax_rate := case when v_gst then btrim(coalesce(v_line->>'tax_rate', '0'))::numeric else 0 end;

      if v_qty < 1 then
        raise exception 'a line quantity must be at least 1' using errcode = '22023';
      end if;
      if v_tax_rate < 0 or v_tax_rate > 28 then
        raise exception 'a tax rate must be between 0 and 28 percent' using errcode = '22023';
      end if;

      -- Exactly the arithmetic in src/lib/invoicing.mjs `computeLine`, so the preview and the row agree.
      v_gross := v_qty::bigint * v_rate;
      v_discount_line := least(v_gross, v_line_disc);
      v_taxable := v_gross - v_discount_line;
      v_line_tax := round(v_taxable * v_tax_rate / 100);

      v_subtotal := v_subtotal + v_gross;
      v_line_discounts := v_line_discounts + v_discount_line;
      v_taxable_total := v_taxable_total + v_taxable;
      v_tax_total := v_tax_total + v_line_tax;

      v_clean := v_clean || jsonb_build_object(
        'service_id', left(coalesce(v_line->>'service_id', ''), 64),
        'name', left(btrim(v_line->>'name'), 120),
        'category', left(coalesce(nullif(btrim(v_line->>'category'), ''), 'Service'), 40),
        'qty', v_qty,
        'rate_paise', v_rate,
        'discount', v_discount_line,
        'tax_rate', v_tax_rate,
        'total', v_taxable + v_line_tax);
    end loop;

    if btrim(coalesce(p_invoice->>'discount_paise', '0')) !~ '^[0-9]{1,9}$' then
      raise exception 'the bill discount must be a whole number of paise' using errcode = '22023';
    end if;
    v_discount := btrim(coalesce(p_invoice->>'discount_paise', '0'))::bigint;
    v_bill_discount := least(greatest(v_subtotal - v_line_discounts, 0), v_discount);
    v_total := (v_taxable_total - v_bill_discount) + v_tax_total;
    if v_total < 0 then
      raise exception 'a bill cannot come to a negative amount' using errcode = '22023';
    end if;

    v_notes := left(btrim(coalesce(p_invoice->>'notes', '')), 500);
    v_issued := coalesce(nullif(btrim(coalesce(p_invoice->>'issued_on', '')), '')::date, current_date);
    if v_issued > current_date then
      raise exception 'a bill cannot be dated in the future' using errcode = '22023';
    end if;

    -- ------------------------------------------------------------------ edit, or create?
    if v_id is not null then
      select * into v_existing from public.invoices i
       where i.id = v_id and i.clinic_id = v_clinic
       for update;
      if v_existing.id is null then
        raise exception 'that bill is not in this clinic' using errcode = 'P0002';
      end if;
      if not public.has_role(v_clinic, array['owner']) then
        raise exception 'only the clinic owner can change a bill that has been saved' using errcode = '42501';
      end if;
      if v_existing.status = 'void' then
        raise exception 'this bill is void - raise a new one instead' using errcode = '22023';
      end if;
      -- A draft can be re-dated while it is still a draft; an issued bill's day is part of its identity.
      if v_existing.status <> 'draft' then
        v_issued := v_existing.issued_on;
      end if;
      if v_existing.status = 'draft' then
        -- A draft is the owner's working copy: no money can be on it, and it stays a draft until issued.
        v_paid := 0;
        v_status := 'draft';
      else
        -- An issued bill can be corrected (schema 37). What has been taken is never re-typed: it is the
        -- ledger's sum, the same `greatest()` rule `record_payment()` uses, and the status follows from it.
        v_paid := greatest(coalesce(v_existing.paid_paise, 0), public.invoice_paid_total(v_existing.id));
        if v_total < v_paid then
          raise exception 'this bill would come to % paise but % paise has already been taken against it - reverse a payment first, or raise the total',
            v_total, v_paid using errcode = '22023';
        end if;

        -- A bill from a drawer that has already been closed is a correction to history: mark it, never re-sign.
        select d.id into v_close from public.day_closes d
         where d.clinic_id = v_clinic and d.branch_id = v_existing.branch_id
           and d.closed_on = v_existing.issued_on and d.status = 'closed'
         order by d.closed_at desc limit 1;

        v_status := case
          when v_paid >= v_total then 'paid'
          when v_paid > 0 then 'partial'
          else 'unpaid'
        end;
      end if;

      update public.invoices i
         set patient_id = v_existing.patient_id,
             doctor_id = v_existing.doctor_id,
             lines = v_clean,
             subtotal_paise = v_subtotal,
             discount_paise = v_bill_discount,
             tax_paise = v_tax_total,
             total_paise = v_total,
             paid_paise = v_paid,
             status = v_status,
             notes = v_notes,
             post_close = (v_existing.post_close or v_close is not null),
             closed_day_id = coalesce(v_existing.closed_day_id, v_close),
             updated_at = now()
       where i.id = v_existing.id
      returning * into v_row;

      insert into public.write_requests (clinic_id, request_id, rpc, result)
      values (v_clinic, p_request_id, 'save_invoice', jsonb_build_object('invoice', to_jsonb(v_row)))
      on conflict (clinic_id, request_id) do nothing;
      return jsonb_build_object('invoice', to_jsonb(v_row));
    end if;

    -- ------------------------------------------------------------------ create
    v_patient := nullif(btrim(coalesce(p_invoice->>'patient_id', '')), '')::uuid;
    if v_patient is null or not exists (
      select 1 from public.patients p where p.id = v_patient and p.clinic_id = v_clinic) then
      raise exception 'that patient is not in this clinic' using errcode = 'P0002';
    end if;

    v_doctor := nullif(btrim(coalesce(p_invoice->>'doctor_id', '')), '')::uuid;
    if v_doctor is not null and not exists (
      select 1 from public.staff s where s.id = v_doctor and s.clinic_id = v_clinic) then
      raise exception 'that doctor is not on this clinic''s staff' using errcode = 'P0002';
    end if;

    v_appt := nullif(btrim(coalesce(p_invoice->>'appointment_id', '')), '')::uuid;
    if v_appt is not null then
      if not exists (select 1 from public.appointments a
                      where a.id = v_appt and a.clinic_id = v_clinic) then
        raise exception 'that appointment is not in this clinic' using errcode = 'P0002';
      end if;
      if exists (select 1 from public.invoices i
                  where i.clinic_id = v_clinic and i.appointment_id = v_appt) then
        raise exception 'that appointment already has a bill' using errcode = '22023';
      end if;
    end if;

    v_branch := coalesce(public.current_branch_id(v_clinic),
      (select b.id from public.branches b where b.clinic_id = v_clinic order by b.created_at, b.id limit 1));

    v_new_id := gen_random_uuid();
    if v_want_issue then
      v_number := public.allocate_invoice_number(v_clinic, v_issued);
      v_status := 'unpaid';
    else
      -- Not a bill number: a marker, so the column stays usable and nothing can mistake a draft for a bill.
      v_number := 'DRAFT/' || left(replace(v_new_id::text, '-', ''), 8);
      v_status := 'draft';
    end if;

    insert into public.invoices
      (id, clinic_id, number, patient_id, doctor_id, appointment_id, issued_on, lines,
       subtotal_paise, discount_paise, tax_paise, total_paise, paid_paise, method, status, notes, branch_id)
    values (v_new_id, v_clinic, v_number, v_patient, v_doctor, v_appt, v_issued, v_clean,
            v_subtotal, v_bill_discount, v_tax_total, v_total, 0, 'cash', v_status, v_notes, v_branch)
    returning * into v_row;

    insert into public.write_requests (clinic_id, request_id, rpc, result)
    values (v_clinic, p_request_id, 'save_invoice', jsonb_build_object('invoice', to_jsonb(v_row)))
    on conflict (clinic_id, request_id) do nothing;

    return jsonb_build_object('invoice', to_jsonb(v_row));
  end $fn$;
  $sql37a$;

  revoke all on function public.save_invoice(uuid, jsonb) from public, anon;
  grant execute on function public.save_invoice(uuid, jsonb) to authenticated;

  insert into public.schema_migrations (version, name, app_version, summary)
  values (37, 'server-confirmed-bill-edit', '1.55.0',
          'save_invoice() now corrects an issued bill for the owner: the lines are re-priced by the same arithmetic as schema 36, paid_paise is re-derived from the ledger (greatest of the cached total and invoice_paid_total), the status is recomputed from it, a total below what has been taken is refused with both numbers in the message, and a bill whose drawer was already closed is stamped post_close with that close instead of changing a signed sheet. A draft still re-dates freely, an issued bill keeps its day')
  on conflict (version) do nothing;

  update public.app_meta set schema_version = 37, applied_at = now(),
    notes = 'server-confirmed writes (6/7) - the owner can correct a bill that has already been issued: the database re-prices the lines, re-derives what has been paid from the ledger, refuses a total below it, and marks a correction to a closed drawer as late. Only staff/settings is still refused'
   where schema_version < 37;
end $migration37$;


-- §38 · CLINIC SETTINGS, SAVED BY THE OWNER (schema 38)
--
-- Row 7 of the rollout in `docs/SERVER-CONFIRMED-WRITES.md`, settings half. Until now the clinic row was the
-- one table the app updated directly: the owner typed a fee, the screen posted the columns, and PostgREST
-- enforced whatever the table's CHECKs happened to say. That is fine for a `not null` and useless for the
-- questions a clinic actually asks — is this GSTIN the right shape, does this booking address already belong
-- to another clinic, does this invoice prefix still match the series already issued under it, is this the row
-- I read before I started typing.
--
-- So settings get the same shape as every clinical write: one function, one transaction, the owner only, and
-- the checks in the database where an old build or a script cannot skip them.
--
--   * only the owner writes — `has_role(clinic, array['owner'])`, not a policy that a second device could race
--   * `expected_updated_at` is honoured: two owners editing at once means the second is told to reload, not
--     silently overwriting the first
--   * every value is checked before it is cast, so a typo comes back as a sentence and not a `22P02`
--   * the booking address keeps its own proven function, `set_clinic_slug()` — same behaviour as the link
--     field always had, called inside this transaction so a save cannot half-apply
--   * the invoice prefix is frozen once a bill has been issued under it: changing it would split one series
--     into two shapes that sort apart in an export
--   * `insert/update/delete` on `public.clinics` is revoked from `authenticated`, so this stops being a
--     property of the build the clinic is running and becomes a property of the database
--
-- The clinic row still saves when the licence is read-only: a lapsed clinic has to be able to fix its
-- address, and settings are not patient data. That is the behaviour `updateNow()` already chose.
do $migration38$
begin
  if public.app_schema_version() >= 38 then
    return;
  end if;

  execute $sql38a$
create or replace function public.save_clinic_settings(p_request_id uuid, p_settings jsonb)
  returns jsonb language plpgsql security definer set search_path = public as $fn$
  declare
    v_clinic uuid;
    v_current public.clinics;
    v_next public.clinics;
    v_row public.clinics;
    v_prior jsonb;
    v_unknown text;
    v_expected timestamptz;
    v_text text;
    v_slug text;
    v_keys text[] := array['clinic_id', 'expected_updated_at', 'name', 'clinic_type', 'phone', 'email',
                           'address', 'gstin', 'brand_color', 'consultation_fee_paise', 'follow_up_fee_paise',
                           'follow_up_days', 'slot_minutes', 'open_time', 'close_time', 'sessions',
                           'closed_weekdays', 'closed_dates', 'gst_enabled', 'gst_rate', 'invoice_prefix',
                           'logo_square_url', 'logo_wide_url', 'logo_on_documents', 'upi_id',
                           'upi_payee_name', 'upi_qr_on_invoices', 'booking_enabled', 'booking_horizon_days',
                           'booking_note', 'slug'];
  begin
    if p_request_id is null then
      raise exception 'a request id is required' using errcode = '22023';
    end if;
    if p_settings is null or jsonb_typeof(p_settings) <> 'object' then
      raise exception 'a settings payload is required' using errcode = '22023';
    end if;

    v_clinic := nullif(btrim(coalesce(p_settings->>'clinic_id', '')), '')::uuid;
    if v_clinic is null then
      raise exception 'the clinic is required' using errcode = '22023';
    end if;

    if not public.has_role(v_clinic, array['owner']) then
      raise exception 'only the clinic owner can change clinic settings' using errcode = '42501';
    end if;

    select w.result into v_prior from public.write_requests w
     where w.clinic_id = v_clinic and w.request_id = p_request_id;
    if v_prior is not null then
      return v_prior;
    end if;

    -- The plan, the ids and the timestamps are not settings. A payload naming one is refused rather than
    -- quietly ignored, so a build cannot start believing it owns the licence row.
    select string_agg(k, ', ' order by k) into v_unknown
      from jsonb_object_keys(p_settings) k
     where not (k = any (v_keys));
    if v_unknown is not null then
      raise exception 'unknown setting(s): % - the plan, the ids and the timestamps are not settings',
        v_unknown using errcode = '22023';
    end if;

    select * into v_current from public.clinics c where c.id = v_clinic for update;
    if not found then
      raise exception 'clinic not found' using errcode = 'P0002';
    end if;

    v_expected := nullif(btrim(coalesce(p_settings->>'expected_updated_at', '')), '')::timestamptz;
    if v_expected is not null and v_expected <> v_current.updated_at then
      raise exception 'these settings changed on another device - reload and review before saving'
        using errcode = '40001';
    end if;

    -- ------------------------------------------------------------------ the name and the plain text
    if p_settings ? 'name' then
      v_text := btrim(coalesce(p_settings->>'name', ''));
      if char_length(v_text) not between 1 and 120 then
        raise exception 'a clinic needs a name of 1 to 120 characters' using errcode = '22023';
      end if;
    end if;
    if p_settings ? 'clinic_type' then
      v_text := btrim(coalesce(p_settings->>'clinic_type', ''));
      if char_length(v_text) not between 1 and 60 then
        raise exception 'a clinic type is 1 to 60 characters, like General Practice' using errcode = '22023';
      end if;
    end if;
    if p_settings ? 'phone' and char_length(coalesce(p_settings->>'phone', '')) > 24 then
      raise exception 'a phone number is at most 24 characters' using errcode = '22023';
    end if;
    if p_settings ? 'email' and char_length(coalesce(p_settings->>'email', '')) > 120 then
      raise exception 'an email address is at most 120 characters' using errcode = '22023';
    end if;
    if p_settings ? 'address' and char_length(coalesce(p_settings->>'address', '')) > 400 then
      raise exception 'an address is at most 400 characters' using errcode = '22023';
    end if;

    -- ------------------------------------------------------------------ money, as whole paise
    if p_settings ? 'consultation_fee_paise' then
      if btrim(coalesce(p_settings->>'consultation_fee_paise', '')) !~ '^[0-9]{1,9}$' then
        raise exception 'the consultation fee must be a whole number of paise, 0 or more' using errcode = '22023';
      end if;
      if (p_settings->>'consultation_fee_paise')::bigint > 99999999 then
        raise exception 'the consultation fee is above the supported limit' using errcode = '22023';
      end if;
    end if;
    if p_settings ? 'follow_up_fee_paise' then
      if btrim(coalesce(p_settings->>'follow_up_fee_paise', '')) !~ '^[0-9]{1,9}$' then
        raise exception 'the follow-up fee must be a whole number of paise, 0 or more' using errcode = '22023';
      end if;
      if (p_settings->>'follow_up_fee_paise')::bigint > 99999999 then
        raise exception 'the follow-up fee is above the supported limit' using errcode = '22023';
      end if;
    end if;
    if p_settings ? 'follow_up_days' then
      if btrim(coalesce(p_settings->>'follow_up_days', '')) !~ '^[0-9]{1,3}$'
         or (p_settings->>'follow_up_days')::int not between 3 and 45 then
        raise exception 'a follow-up window is 3 to 45 days' using errcode = '22023';
      end if;
    end if;

    -- ------------------------------------------------------------------ hours and days off
    if p_settings ? 'open_time'
       and btrim(coalesce(p_settings->>'open_time', '')) !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then
      raise exception 'opening time is a 24-hour time, like 09:00' using errcode = '22023';
    end if;
    if p_settings ? 'close_time'
       and btrim(coalesce(p_settings->>'close_time', '')) !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then
      raise exception 'closing time is a 24-hour time, like 20:00' using errcode = '22023';
    end if;
    if p_settings ? 'sessions' then
      if jsonb_typeof(p_settings->'sessions') <> 'array' then
        raise exception 'clinic hours are a list of sessions' using errcode = '22023';
      end if;
      if not public.sessions_valid(p_settings->'sessions') then
        raise exception 'clinic hours must be one or two sessions, 15 minutes or longer, in order and not overlapping'
          using errcode = '22023';
      end if;
      -- The legacy open/close pair is derived, not trusted: one shape, one source of truth.
      if jsonb_array_length(p_settings->'sessions') > 0 then
        if not (p_settings ? 'open_time') then
          p_settings := p_settings || jsonb_build_object('open_time', p_settings->'sessions'->0->>'start');
        end if;
        if not (p_settings ? 'close_time') then
          p_settings := p_settings || jsonb_build_object('close_time', p_settings->'sessions'->-1->>'end');
        end if;
      end if;
    end if;
    if p_settings ? 'closed_weekdays' then
      if jsonb_typeof(p_settings->'closed_weekdays') <> 'array' then
        raise exception 'days off are a list of weekday numbers' using errcode = '22023';
      end if;
      if exists (select 1 from jsonb_array_elements(p_settings->'closed_weekdays') e
                  where not ((e #>> '{}') ~ '^[0-6]$')) then
        raise exception 'days off are weekday numbers, 0 for Sunday to 6 for Saturday' using errcode = '22023';
      end if;
    end if;
    if p_settings ? 'closed_dates' then
      if jsonb_typeof(p_settings->'closed_dates') <> 'array' then
        raise exception 'closed dates are a list of dates' using errcode = '22023';
      end if;
      if exists (select 1 from jsonb_array_elements(p_settings->'closed_dates') e
                  where not ((e #>> '{}') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$')) then
        raise exception 'a closed date looks like 2026-12-25' using errcode = '22023';
      end if;
      begin
        perform (e #>> '{}')::date from jsonb_array_elements(p_settings->'closed_dates') e;
      exception when others then
        raise exception 'a closed date must be a real date, like 2026-12-25' using errcode = '22023';
      end;
    end if;
    if p_settings ? 'slot_minutes' then
      if btrim(coalesce(p_settings->>'slot_minutes', '')) !~ '^[0-9]{1,2}$'
         or (p_settings->>'slot_minutes')::int not in (5, 10, 15, 20, 30, 45, 60) then
        raise exception 'visits are 5, 10, 15, 20, 30, 45 or 60 minutes' using errcode = '22023';
      end if;
    end if;

    -- ------------------------------------------------------------------ tax
    if p_settings ? 'gst_enabled' and jsonb_typeof(p_settings->'gst_enabled') <> 'boolean' then
      raise exception 'tax is on or off - true or false' using errcode = '22023';
    end if;
    if p_settings ? 'gst_rate' then
      if btrim(coalesce(p_settings->>'gst_rate', '')) !~ '^[0-9]{1,2}(\.[0-9]{1,2})?$'
         or (p_settings->>'gst_rate')::numeric > 28 then
        raise exception 'a tax rate is between 0 and 28 percent, like 12 or 5.5' using errcode = '22023';
      end if;
    end if;
    if p_settings ? 'gstin' then
      v_text := upper(btrim(coalesce(p_settings->>'gstin', '')));
      if v_text <> '' and v_text !~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][0-9A-Z]{3}$' then
        raise exception 'a GSTIN is 15 characters, like 27ABCDE1234F1Z5 - clear it if the clinic is not registered'
          using errcode = '22023';
      end if;
      p_settings := p_settings || jsonb_build_object('gstin', v_text);
    end if;
    if p_settings ? 'invoice_prefix' then
      v_text := upper(btrim(coalesce(p_settings->>'invoice_prefix', '')));
      if v_text !~ '^[A-Z0-9]{1,8}$' then
        raise exception 'an invoice prefix is 1 to 8 letters or digits, like INV' using errcode = '22023';
      end if;
      if v_text <> v_current.invoice_prefix
         and exists (select 1 from public.invoices i where i.clinic_id = v_clinic and i.status <> 'draft') then
        raise exception 'the invoice prefix cannot change once a bill has been issued - it would split the numbering series'
          using errcode = '22023';
      end if;
      p_settings := p_settings || jsonb_build_object('invoice_prefix', v_text);
    end if;

    -- ------------------------------------------------------------------ branding and the QR
    if p_settings ? 'brand_color'
       and coalesce(p_settings->>'brand_color', '') !~ '^#[0-9a-fA-F]{6}$' then
      raise exception 'a brand colour is six hex digits, like #0f766e' using errcode = '22023';
    end if;
    if p_settings ? 'logo_square_url' and jsonb_typeof(p_settings->'logo_square_url') <> 'null' then
      v_text := coalesce(p_settings->>'logo_square_url', '');
      if v_text not like 'data:image/%' or char_length(v_text) > 700000 then
        raise exception 'a square logo must be an image data URL under 700 KB' using errcode = '22023';
      end if;
    end if;
    if p_settings ? 'logo_wide_url' and jsonb_typeof(p_settings->'logo_wide_url') <> 'null' then
      v_text := coalesce(p_settings->>'logo_wide_url', '');
      if v_text not like 'data:image/%' or char_length(v_text) > 900000 then
        raise exception 'a wide logo must be an image data URL under 900 KB' using errcode = '22023';
      end if;
    end if;
    if p_settings ? 'logo_on_documents' and jsonb_typeof(p_settings->'logo_on_documents') <> 'boolean' then
      raise exception 'logos on documents is on or off - true or false' using errcode = '22023';
    end if;
    if p_settings ? 'upi_id' then
      v_text := btrim(coalesce(p_settings->>'upi_id', ''));
      if v_text <> '' and v_text !~ '^[A-Za-z0-9._-]{2,64}@[A-Za-z]{2,64}$' then
        raise exception 'a UPI ID looks like clinic@bank - clear it to take the QR off the bill' using errcode = '22023';
      end if;
      p_settings := p_settings || jsonb_build_object('upi_id', v_text);
    end if;
    if p_settings ? 'upi_payee_name' and char_length(coalesce(p_settings->>'upi_payee_name', '')) > 60 then
      raise exception 'the payee name is at most 60 characters' using errcode = '22023';
    end if;
    if p_settings ? 'upi_qr_on_invoices' and jsonb_typeof(p_settings->'upi_qr_on_invoices') <> 'boolean' then
      raise exception 'the QR on bills is on or off - true or false' using errcode = '22023';
    end if;

    -- ------------------------------------------------------------------ the public booking page
    if p_settings ? 'booking_enabled' and jsonb_typeof(p_settings->'booking_enabled') <> 'boolean' then
      raise exception 'the booking page is on or off - true or false' using errcode = '22023';
    end if;
    if p_settings ? 'booking_horizon_days' then
      if btrim(coalesce(p_settings->>'booking_horizon_days', '')) !~ '^[0-9]{1,3}$'
         or (p_settings->>'booking_horizon_days')::int not between 1 and 90 then
        raise exception 'the booking window is 1 to 90 days ahead' using errcode = '22023';
      end if;
    end if;
    if p_settings ? 'booking_note' and char_length(coalesce(p_settings->>'booking_note', '')) > 120 then
      raise exception 'the booking note is at most 120 characters' using errcode = '22023';
    end if;

    -- ------------------------------------------------------------------ the write
    v_next := jsonb_populate_record(v_current, p_settings - 'clinic_id' - 'expected_updated_at' - 'slug');
    if v_next.open_time >= v_next.close_time then
      raise exception 'the closing time must be after the opening time - nothing was saved' using errcode = '22023';
    end if;

    update public.clinics c set
      name = v_next.name,
      clinic_type = v_next.clinic_type,
      phone = v_next.phone,
      email = v_next.email,
      address = v_next.address,
      gstin = v_next.gstin,
      brand_color = v_next.brand_color,
      consultation_fee_paise = v_next.consultation_fee_paise,
      follow_up_fee_paise = v_next.follow_up_fee_paise,
      follow_up_days = v_next.follow_up_days,
      slot_minutes = v_next.slot_minutes,
      open_time = v_next.open_time,
      close_time = v_next.close_time,
      sessions = v_next.sessions,
      closed_weekdays = v_next.closed_weekdays,
      closed_dates = v_next.closed_dates,
      gst_enabled = v_next.gst_enabled,
      gst_rate = v_next.gst_rate,
      invoice_prefix = v_next.invoice_prefix,
      logo_square_url = v_next.logo_square_url,
      logo_wide_url = v_next.logo_wide_url,
      logo_on_documents = v_next.logo_on_documents,
      upi_id = v_next.upi_id,
      upi_payee_name = v_next.upi_payee_name,
      upi_qr_on_invoices = v_next.upi_qr_on_invoices,
      booking_enabled = v_next.booking_enabled,
      booking_horizon_days = v_next.booking_horizon_days,
      booking_note = v_next.booking_note,
      updated_at = now()
     where c.id = v_clinic
     returning * into v_row;

    -- The booking address keeps its own function: same normalisation, same collision behaviour, inside this
    -- transaction so a save either lands whole or not at all.
    if p_settings ? 'slug' then
      v_slug := public.set_clinic_slug(v_clinic, coalesce(p_settings->>'slug', ''));
      select * into v_row from public.clinics c where c.id = v_clinic;
    end if;

    insert into public.write_requests (clinic_id, request_id, rpc, result)
    values (v_clinic, p_request_id, 'save_clinic_settings', jsonb_build_object('clinic', to_jsonb(v_row)))
    on conflict (clinic_id, request_id) do nothing;

    return jsonb_build_object('clinic', to_jsonb(v_row));
  end $fn$;
  $sql38a$;

  revoke all on function public.save_clinic_settings(uuid, jsonb) from public, anon;
  grant execute on function public.save_clinic_settings(uuid, jsonb) to authenticated;

  -- The direct write on the settings row goes, exactly as it did for patients, bills and the day sheet.
  -- `create_clinic()` and `set_clinic_slug()` are security definer and keep working; a browser holding the
  -- anon key no longer can.
  revoke insert, update, delete on public.clinics from anon, authenticated;
  drop policy if exists clinics_owner_write on public.clinics;

  insert into public.schema_migrations (version, name, app_version, summary)
  values (38, 'server-confirmed-clinic-settings', '1.56.0',
          'save_clinic_settings() is the one path for the clinic row: owner only, expected_updated_at honoured so a second editor is told to reload, every value checked before it is cast (fees, follow-up window, sessions, days off, GSTIN shape, tax rate, UPI ID, logo data URL size), the invoice prefix frozen once a bill has been issued, the booking address still written by set_clinic_slug() inside the same transaction, and insert/update/delete on public.clinics revoked from authenticated')
  on conflict (version) do nothing;

  update public.app_meta set schema_version = 38, applied_at = now(),
    notes = 'server-confirmed writes (7/7 rows, settings half) - the owner saves clinic settings through save_clinic_settings(): the database checks every value before casting, honours the version the screen was editing against, freezes the invoice prefix once a bill exists, and revokes the direct update on public.clinics. Staff and branches are the last refusals'
   where schema_version < 38;
end $migration38$;


-- §39 · THE ROSTER, WRITTEN BY THE OWNER (schema 39)
--
-- Row 7 of the rollout, staff half. The seat rules were already in the database — `staff_guard()` keeps a
-- member from promoting themselves, `seat_guard()` counts the plan's seats, one owner per clinic is a unique
-- index — but the *write* was still a browser POST to `public.staff`, which meant the rules were enforced
-- against whatever the build happened to send. A doctor could be added with hours outside the clinic's, a
-- front-desk seat could be created after the plan was full and only fail if the trigger fired first, and a
-- staff row could be deactivated by an old tab.
--
-- So the roster gets the same shape as everything else since schema 29:
--
--   * the owner writes; a member may still change their own name, phone and colour, and nothing else
--   * `role` may never be `owner`: a clinic has one, `create_clinic()` made it, and transferring it is its
--     own act that nobody has asked for. Ownership is not a dropdown.
--   * the owner's own seat is not edited from the roster — it is the account screen, which is a different
--     row (`profiles`), and editing it here would let the one owner lock themselves out
--   * a doctor's hours must sit inside the clinic's — the same rule `sessions_cover()` already applies to
--     booking, applied where the hours are written instead of where they are used
--   * the seat limit is checked here with a sentence that says what to do, and `seat_guard()` remains as the
--     second lock under it
--   * branches are assigned by `set_staff_branches()` — one function, already owner-checked, already capped
--     to one branch for anyone who is not an owner — inside the same transaction
--   * `insert/update/delete` on `public.staff` is revoked from `authenticated`; `create_clinic()` and
--     `accept_invite()` are security definer and keep working
do $migration39$
begin
  if public.app_schema_version() >= 39 then
    return;
  end if;

  execute $sql39a$
create or replace function public.save_staff(p_request_id uuid, p_staff jsonb)
  returns jsonb language plpgsql security definer set search_path = public as $fn$
  declare
    v_clinic uuid;
    v_clinic_row public.clinics;
    v_id uuid;
    v_new_id uuid;
    v_current public.staff;
    v_next public.staff;
    v_row public.staff;
    v_prior jsonb;
    v_unknown text;
    v_expected timestamptz;
    v_text text;
    v_role text;
    v_active boolean;
    v_branches uuid[];
    v_is_owner boolean;
    v_self boolean;
    v_plan text;
    v_kind text;
    v_limit integer;
    v_used integer;
    v_keys text[] := array['clinic_id', 'staff_id', 'expected_updated_at', 'full_name', 'role', 'specialty',
                           'qualification', 'registration_no', 'phone', 'email', 'color', 'day_start',
                           'day_end', 'sessions', 'closed_weekdays', 'closed_dates', 'slot_minutes',
                           'fee_paise', 'follow_up_fee_paise', 'active', 'branch_ids'];
    v_self_keys text[] := array['full_name', 'phone', 'color', 'specialty', 'qualification', 'registration_no'];
  begin
    if p_request_id is null then
      raise exception 'a request id is required' using errcode = '22023';
    end if;
    if p_staff is null or jsonb_typeof(p_staff) <> 'object' then
      raise exception 'a staff payload is required' using errcode = '22023';
    end if;

    v_clinic := nullif(btrim(coalesce(p_staff->>'clinic_id', '')), '')::uuid;
    if v_clinic is null then
      raise exception 'the clinic is required' using errcode = '22023';
    end if;

    v_id := nullif(btrim(coalesce(p_staff->>'staff_id', '')), '')::uuid;
    v_is_owner := public.has_role(v_clinic, array['owner']);

    select w.result into v_prior from public.write_requests w
     where w.clinic_id = v_clinic and w.request_id = p_request_id;
    if v_prior is not null then
      return v_prior;
    end if;

    select string_agg(k, ', ' order by k) into v_unknown
      from jsonb_object_keys(p_staff) k
     where not (k = any (v_keys));
    if v_unknown is not null then
      raise exception 'unknown staff field(s): % - the clinic, the ids and the timestamps are not staff fields',
        v_unknown using errcode = '22023';
    end if;

    select * into v_clinic_row from public.clinics c where c.id = v_clinic;
    if not found then
      raise exception 'clinic not found' using errcode = 'P0002';
    end if;

    -- A member changing their own row may touch the profile columns and nothing else.
    if v_id is not null then
      select * into v_current from public.staff s where s.id = v_id and s.clinic_id = v_clinic for update;
      if not found then
        raise exception 'that staff member is not in this clinic - reload the roster' using errcode = 'P0002';
      end if;
    end if;

    v_self := v_id is not null and v_current.user_id is not null and v_current.user_id = auth.uid();

    if not v_is_owner then
      if not v_self then
        raise exception 'only the clinic owner can add or change staff' using errcode = '42501';
      end if;
      select string_agg(k, ', ' order by k) into v_unknown
        from jsonb_object_keys(p_staff) k
       where not (k = any (v_self_keys)) and k not in ('clinic_id', 'staff_id', 'expected_updated_at');
      if v_unknown is not null then
        raise exception 'you can change your own name, phone, colour and registration details - not %',
          v_unknown using errcode = '42501';
      end if;
      if v_current.role = 'owner' then
        raise exception 'the owner account is changed from your account screen, not the roster' using errcode = '42501';
      end if;
    elsif v_id is not null and v_current.role = 'owner' then
      raise exception 'the owner account is changed from your account screen, not the roster' using errcode = '42501';
    end if;

    -- A role is a doctor or the front desk. Ownership is never a value a screen may send.
    if p_staff ? 'role' then
      v_role := btrim(coalesce(p_staff->>'role', ''));
      if v_role = 'owner' then
        raise exception 'a clinic has one owner - the roster cannot add a second, and transferring ownership is not built'
          using errcode = '42501';
      end if;
      if v_role not in ('doctor', 'frontdesk') then
        raise exception 'a staff role is doctor or front desk' using errcode = '22023';
      end if;
    elsif v_id is null then
      v_role := 'doctor';
    else
      v_role := v_current.role;
    end if;

    v_expected := nullif(btrim(coalesce(p_staff->>'expected_updated_at', '')), '')::timestamptz;
    if v_expected is not null and v_id is not null and v_expected <> v_current.updated_at then
      raise exception 'this staff record changed on another device - reload the roster before saving'
        using errcode = '40001';
    end if;

    -- ------------------------------------------------------------------ the values
    if p_staff ? 'full_name' then
      v_text := btrim(coalesce(p_staff->>'full_name', ''));
      if char_length(v_text) not between 1 and 80 then
        raise exception 'a staff member needs a name of 1 to 80 characters' using errcode = '22023';
      end if;
    elsif v_id is null then
      raise exception 'a staff member needs a name' using errcode = '22023';
    end if;
    if p_staff ? 'specialty' and char_length(coalesce(p_staff->>'specialty', '')) > 80 then
      raise exception 'a specialty is at most 80 characters' using errcode = '22023';
    end if;
    if p_staff ? 'qualification' and char_length(coalesce(p_staff->>'qualification', '')) > 120 then
      raise exception 'a qualification is at most 120 characters' using errcode = '22023';
    end if;
    if p_staff ? 'registration_no' and char_length(coalesce(p_staff->>'registration_no', '')) > 40 then
      raise exception 'a registration number is at most 40 characters' using errcode = '22023';
    end if;
    if p_staff ? 'phone' and char_length(coalesce(p_staff->>'phone', '')) > 24 then
      raise exception 'a phone number is at most 24 characters' using errcode = '22023';
    end if;
    if p_staff ? 'email' then
      v_text := btrim(coalesce(p_staff->>'email', ''));
      if v_text <> '' and (char_length(v_text) > 120 or v_text !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$') then
        raise exception 'that email address is not one - clear it or correct it' using errcode = '22023';
      end if;
      p_staff := p_staff || jsonb_build_object('email', v_text);
    end if;
    if p_staff ? 'color' and coalesce(p_staff->>'color', '') !~ '^#[0-9a-fA-F]{6}$' then
      raise exception 'a roster colour is six hex digits, like #0f766e' using errcode = '22023';
    end if;

    if p_staff ? 'fee_paise' then
      if btrim(coalesce(p_staff->>'fee_paise', '')) !~ '^[0-9]{1,9}$'
         or (p_staff->>'fee_paise')::bigint > 99999999 then
        raise exception 'a consultation fee must be a whole number of paise, 0 or more' using errcode = '22023';
      end if;
    end if;
    if p_staff ? 'follow_up_fee_paise' then
      if btrim(coalesce(p_staff->>'follow_up_fee_paise', '')) !~ '^[0-9]{1,9}$'
         or (p_staff->>'follow_up_fee_paise')::bigint > 99999999 then
        raise exception 'a follow-up fee must be a whole number of paise, 0 or more' using errcode = '22023';
      end if;
    end if;
    if p_staff ? 'slot_minutes' then
      if btrim(coalesce(p_staff->>'slot_minutes', '')) !~ '^[0-9]{1,2}$'
         or (p_staff->>'slot_minutes')::int not in (5, 10, 15, 20, 30, 45, 60) then
        raise exception 'visits are 5, 10, 15, 20, 30, 45 or 60 minutes' using errcode = '22023';
      end if;
    end if;
    if p_staff ? 'day_start'
       and btrim(coalesce(p_staff->>'day_start', '')) !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then
      raise exception 'a day starts at a 24-hour time, like 09:00' using errcode = '22023';
    end if;
    if p_staff ? 'day_end'
       and btrim(coalesce(p_staff->>'day_end', '')) !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then
      raise exception 'a day ends at a 24-hour time, like 13:00' using errcode = '22023';
    end if;
    if p_staff ? 'sessions' then
      if jsonb_typeof(p_staff->'sessions') <> 'array' then
        raise exception 'working hours are a list of sessions' using errcode = '22023';
      end if;
      if not public.sessions_valid(p_staff->'sessions') then
        raise exception 'working hours must be one or two sessions, 15 minutes or longer, in order and not overlapping'
          using errcode = '22023';
      end if;
      -- The clinic's own hours close the door: a doctor cannot be booked when the shutters are down.
      if jsonb_array_length(p_staff->'sessions') > 0
         and not public.sessions_cover(
               public.sessions_or(v_clinic_row.sessions, v_clinic_row.open_time, v_clinic_row.close_time),
               p_staff->'sessions') then
        raise exception 'this person''s hours must sit inside the clinic''s hours - shorten them, or widen the clinic hours first'
          using errcode = '22023';
      end if;
      if jsonb_array_length(p_staff->'sessions') > 0 then
        if not (p_staff ? 'day_start') then
          p_staff := p_staff || jsonb_build_object('day_start', p_staff->'sessions'->0->>'start');
        end if;
        if not (p_staff ? 'day_end') then
          p_staff := p_staff || jsonb_build_object('day_end', p_staff->'sessions'->-1->>'end');
        end if;
      end if;
    end if;
    if p_staff ? 'closed_weekdays' then
      if jsonb_typeof(p_staff->'closed_weekdays') <> 'array'
         or exists (select 1 from jsonb_array_elements(p_staff->'closed_weekdays') e
                     where not ((e #>> '{}') ~ '^[0-6]$')) then
        raise exception 'days off are weekday numbers, 0 for Sunday to 6 for Saturday' using errcode = '22023';
      end if;
    end if;
    if p_staff ? 'closed_dates' then
      if jsonb_typeof(p_staff->'closed_dates') <> 'array'
         or exists (select 1 from jsonb_array_elements(p_staff->'closed_dates') e
                     where not ((e #>> '{}') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$')) then
        raise exception 'a day off looks like 2026-12-25' using errcode = '22023';
      end if;
      begin
        perform (e #>> '{}')::date from jsonb_array_elements(p_staff->'closed_dates') e;
      exception when others then
        raise exception 'a day off must be a real date, like 2026-12-25' using errcode = '22023';
      end;
    end if;
    if p_staff ? 'active' and jsonb_typeof(p_staff->'active') <> 'boolean' then
      raise exception 'active is true or false' using errcode = '22023';
    end if;

    -- ------------------------------------------------------------------ branches
    v_branches := null;
    if p_staff ? 'branch_ids' then
      if jsonb_typeof(p_staff->'branch_ids') <> 'array' then
        raise exception 'branches are a list of branch ids' using errcode = '22023';
      end if;
      select coalesce(array_agg(nullif(btrim(e #>> '{}'), '')::uuid), '{}'::uuid[]) into v_branches
        from jsonb_array_elements(p_staff->'branch_ids') e;
      if coalesce(array_length(v_branches, 1), 0) = 0 then
        raise exception 'choose at least one branch - every seat works somewhere' using errcode = '22023';
      end if;
      if exists (select 1 from unnest(v_branches) u(id)
                  where not exists (select 1 from public.branches b
                                     where b.id = u.id and b.clinic_id = v_clinic and b.active)) then
        raise exception 'that branch is not an active branch of this clinic - reload the branch list'
          using errcode = '22023';
      end if;
      if v_role <> 'owner' and array_length(v_branches, 1) > 1 then
        raise exception 'only an owner works across more than one branch' using errcode = '22023';
      end if;
    end if;

    -- ------------------------------------------------------------------ the seat limit, said in words
    v_active := coalesce((p_staff->>'active')::boolean, case when v_id is null then true else v_current.active end);
    v_plan := coalesce((select s.plan from public.clinic_subscriptions s where s.clinic_id = v_clinic), 'growth');
    v_kind := case when v_role = 'frontdesk' then 'frontdesk' else 'doctors' end;
    v_limit := public.plan_seat_limit(v_plan, v_kind);
    -- Only a seat the owner is adding or reactivating counts. A member fixing their own phone number is not
    -- a seat being taken, and a clinic that has outgrown its plan must still be able to correct its people.
    if v_is_owner and v_limit is not null and v_active then
      select count(*) into v_used
        from public.staff st
       where st.clinic_id = v_clinic and st.active and st.id is distinct from v_id
         and (case when v_kind = 'frontdesk' then st.role = 'frontdesk' else st.role in ('owner', 'doctor') end);
      if v_used + 1 > v_limit then
        raise exception 'the % plan includes % % seat(s) and they are all in use - deactivate someone, or move to a bigger plan',
          v_plan, v_limit, v_kind using errcode = '53400';
      end if;
    end if;

    -- ------------------------------------------------------------------ the write
    if v_id is null then
      v_new_id := gen_random_uuid();
      v_next := jsonb_populate_record(null::public.staff, p_staff
        - 'clinic_id' - 'staff_id' - 'expected_updated_at' - 'branch_ids' - 'active');
      insert into public.staff
        (id, clinic_id, full_name, role, specialty, qualification, registration_no, phone, email, color,
         day_start, day_end, sessions, closed_weekdays, closed_dates, slot_minutes,
         fee_paise, follow_up_fee_paise, active)
      values (v_new_id, v_clinic, btrim(v_next.full_name), v_role, coalesce(v_next.specialty, ''),
              coalesce(v_next.qualification, ''), coalesce(v_next.registration_no, ''),
              coalesce(v_next.phone, ''), coalesce(v_next.email, ''),
              coalesce(v_next.color, '#0f766e'), coalesce(v_next.day_start, '09:00'),
              coalesce(v_next.day_end, '13:00'), coalesce(v_next.sessions, '[]'::jsonb),
              coalesce(v_next.closed_weekdays, '{}'), coalesce(v_next.closed_dates, '{}'),
              coalesce(v_next.slot_minutes, 15),
              coalesce(v_next.fee_paise, v_clinic_row.consultation_fee_paise),
              coalesce(v_next.follow_up_fee_paise, v_clinic_row.follow_up_fee_paise), v_active)
      returning * into v_row;
    else
      v_next := jsonb_populate_record(v_current, p_staff
        - 'clinic_id' - 'staff_id' - 'expected_updated_at' - 'branch_ids');
      if v_next.day_start >= v_next.day_end then
        raise exception 'the day must end after it starts - nothing was saved' using errcode = '22023';
      end if;
      update public.staff st set
        full_name = btrim(v_next.full_name),
        role = v_role,
        specialty = coalesce(v_next.specialty, ''),
        qualification = coalesce(v_next.qualification, ''),
        registration_no = coalesce(v_next.registration_no, ''),
        phone = coalesce(v_next.phone, ''),
        email = coalesce(v_next.email, ''),
        color = coalesce(v_next.color, st.color),
        day_start = coalesce(v_next.day_start, st.day_start),
        day_end = coalesce(v_next.day_end, st.day_end),
        sessions = coalesce(v_next.sessions, st.sessions),
        closed_weekdays = coalesce(v_next.closed_weekdays, st.closed_weekdays),
        closed_dates = coalesce(v_next.closed_dates, st.closed_dates),
        slot_minutes = coalesce(v_next.slot_minutes, st.slot_minutes),
        fee_paise = coalesce(v_next.fee_paise, st.fee_paise),
        follow_up_fee_paise = coalesce(v_next.follow_up_fee_paise, st.follow_up_fee_paise),
        active = v_active,
        updated_at = now()
       where st.id = v_id
       returning * into v_row;
    end if;

    if v_branches is not null then
      perform public.set_staff_branches(v_row.id, v_branches);
    end if;

    insert into public.write_requests (clinic_id, request_id, rpc, result)
    values (v_clinic, p_request_id, 'save_staff', jsonb_build_object(
             'staff', to_jsonb(v_row),
             'branch_ids', (select coalesce(jsonb_agg(sb.branch_id), '[]'::jsonb)
                              from public.staff_branches sb
                             where sb.staff_id = v_row.id and sb.active)))
    on conflict (clinic_id, request_id) do nothing;

    return jsonb_build_object(
      'staff', to_jsonb(v_row),
      'branch_ids', (select coalesce(jsonb_agg(sb.branch_id), '[]'::jsonb)
                       from public.staff_branches sb
                      where sb.staff_id = v_row.id and sb.active));
  end $fn$;
  $sql39a$;

  revoke all on function public.save_staff(uuid, jsonb) from public, anon;
  grant execute on function public.save_staff(uuid, jsonb) to authenticated;

  -- The roster is no longer a table a browser may POST to. `create_clinic()` and `accept_invite()` build staff
  -- rows as security definer and keep working; an old build holding a session cannot.
  revoke insert, update, delete on public.staff from anon, authenticated;
  drop policy if exists staff_insert on public.staff;
  drop policy if exists staff_update on public.staff;
  drop policy if exists staff_self_update on public.staff;
  drop policy if exists staff_delete on public.staff;

  insert into public.schema_migrations (version, name, app_version, summary)
  values (39, 'server-confirmed-staff', '1.57.0',
          'save_staff() is the one path to the roster: the owner adds, edits, deactivates and assigns branches; a member may change only their own name, phone, colour and registration details; role owner is refused because a clinic has one and create_clinic() made it; the owner''s own seat is edited from the account screen; a doctor''s hours must sit inside the clinic''s sessions_cover(); the seat limit is refused in words and seat_guard() stays underneath; branches go through set_staff_branches() in the same transaction; insert/update/delete on public.staff revoked from authenticated')
  on conflict (version) do nothing;

  update public.app_meta set schema_version = 39, applied_at = now(),
    notes = 'server-confirmed writes (7/7 rows, roster half) - the owner adds, edits and deactivates staff through save_staff(): ownership is not a dropdown, a doctor hours must sit inside the clinic hours, the plan seat limit is refused in words, and branches come from set_staff_branches() in the same transaction. Invitations are the last refusal'
   where schema_version < 39;
end $migration39$;


-- §40 · AN INVITATION, SENT BY THE OWNER (schema 40)
--
-- The last refusal. Row 7 of the rollout finished the roster and branches; what stayed refused was the
-- invitation — and the sentence on two screens claimed a seat added with an email "is claimed when they sign
-- in". It was not true: `accept_invite()` needs a row in `public.invites`, and nothing was writing one. A
-- doctor added that way signed in to an empty workspace and was quietly offered a clinic of their own, which
-- is the worst possible outcome for a single-tenant app: two clinics, one of them empty.
--
-- So the invitation becomes a real, server-confirmed act:
--
--   * the owner invites, with a role, an optional branch and the person's details
--   * a pending invitation **holds a seat**: the plan's limit counts invitations as well as active staff, so
--     an owner cannot invite three doctors onto a plan that includes one and discover it at the door
--   * one pending invitation per address per clinic — the unique index was already there, and now the
--     refusal says what to do about it
--   * withdrawing **marks** the invitation (`revoked_at`), it does not delete the row: an invitation that was
--     sent and withdrawn is a fact worth keeping, and the token must stop working
--   * `accept_invite()` ignores a revoked invitation, and keeps every rule it had — a confirmed address, the
--     seat limit under it, the branch assignment, the default clinic
--   * insert/update/delete on `public.invites` is revoked from `authenticated`; the owner reads the list, the
--     invitee reads their own row, and only these functions write
do $migration40$
begin
  if public.app_schema_version() >= 40 then
    return;
  end if;

  execute $sql40a$
-- Additive: a withdrawn invitation is a row with a timestamp, not a hole in the audit.
alter table public.invites add column if not exists revoked_at timestamptz;

-- Both legacy signatures — the original four-argument one and the branch-aware five-argument one — had no seat
-- limit and no replay. Dropped, not left beside the new one: an overload that skips the plan's limit is a door,
-- and PostgREST would let an old build call it.
drop function if exists public.invite_staff(uuid, text, text, text);
drop function if exists public.invite_staff(uuid, text, text, text, uuid);

create or replace function public.invite_staff(p_request_id uuid, p_invite jsonb)
  returns jsonb language plpgsql security definer set search_path = public as $fn$
  declare
    v_clinic uuid;
    v_email text;
    v_role text;
    v_branch uuid;
    v_branch_row public.branches;
    v_row public.invites;
    v_prior jsonb;
    v_unknown text;
    v_plan text;
    v_kind text;
    v_limit integer;
    v_used integer;
    v_keys text[] := array['clinic_id', 'email', 'role', 'full_name', 'specialty', 'qualification',
                           'phone', 'branch_id'];
  begin
    if p_request_id is null then
      raise exception 'a request id is required' using errcode = '22023';
    end if;
    if p_invite is null or jsonb_typeof(p_invite) <> 'object' then
      raise exception 'an invitation payload is required' using errcode = '22023';
    end if;

    v_clinic := nullif(btrim(coalesce(p_invite->>'clinic_id', '')), '')::uuid;
    if v_clinic is null then
      raise exception 'the clinic is required' using errcode = '22023';
    end if;

    if not public.has_role(v_clinic, array['owner']) then
      raise exception 'only the clinic owner can invite staff' using errcode = '42501';
    end if;

    select w.result into v_prior from public.write_requests w
     where w.clinic_id = v_clinic and w.request_id = p_request_id;
    if v_prior is not null then
      return v_prior;
    end if;

    select string_agg(k, ', ' order by k) into v_unknown
      from jsonb_object_keys(p_invite) k
     where not (k = any (v_keys));
    if v_unknown is not null then
      raise exception 'unknown invitation field(s): % - the token, the dates and the ids are the database''s',
        v_unknown using errcode = '22023';
    end if;

    v_email := lower(btrim(coalesce(p_invite->>'email', '')));
    if v_email = '' then
      raise exception 'an invitation needs an email address' using errcode = '22023';
    end if;
    if char_length(v_email) > 120 or v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' then
      raise exception 'that email address is not one - invitations are addressed, not shared' using errcode = '22023';
    end if;

    v_role := btrim(coalesce(p_invite->>'role', 'frontdesk'));
    if v_role = 'owner' then
      raise exception 'a clinic has one owner - an invitation can offer a doctor or a front-desk seat'
        using errcode = '42501';
    end if;
    if v_role not in ('doctor', 'frontdesk') then
      raise exception 'an invited role is doctor or front desk' using errcode = '22023';
    end if;

    -- Somebody who already holds a seat does not need a second one; the roster is where they are changed.
    if exists (select 1 from public.staff s
                where s.clinic_id = v_clinic and lower(s.email) = v_email) then
      raise exception 'that email already holds a seat in this clinic - change the seat instead of inviting it'
        using errcode = '22023';
    end if;

    if exists (select 1 from public.invites i
                where i.clinic_id = v_clinic and lower(i.email) = v_email
                  and i.accepted_at is null and i.revoked_at is null and i.expires_at > now()) then
      raise exception 'an invitation to % is already waiting - withdraw it first, or send them the one you have',
        v_email using errcode = '22023';
    end if;

    -- A pending invitation holds a seat: the plan's limit counts the people who are coming, not only those
    -- who have arrived. Otherwise the clinic learns at the door, with the person standing in it.
    v_plan := coalesce((select s.plan from public.clinic_subscriptions s where s.clinic_id = v_clinic), 'growth');
    v_kind := case when v_role = 'frontdesk' then 'frontdesk' else 'doctors' end;
    v_limit := public.plan_seat_limit(v_plan, v_kind);
    if v_limit is not null then
      select count(*) into v_used from public.staff st
       where st.clinic_id = v_clinic and st.active
         and (case when v_kind = 'frontdesk' then st.role = 'frontdesk' else st.role in ('owner', 'doctor') end);
      select v_used + count(*)::int into v_used from public.invites i
       where i.clinic_id = v_clinic and i.accepted_at is null and i.revoked_at is null
         and i.expires_at > now() and i.role = v_role;
      if v_used + 1 > v_limit then
        raise exception 'the % plan includes % % seat(s), and % are already taken by staff or invitations - withdraw an invitation, or move to a bigger plan',
          v_plan, v_limit, v_kind, v_used using errcode = '53400';
      end if;
    end if;

    -- Somewhere to work: the branch they were offered, or the clinic's first active one.
    v_branch := nullif(btrim(coalesce(p_invite->>'branch_id', '')), '')::uuid;
    if v_branch is not null then
      select * into v_branch_row from public.branches b
       where b.id = v_branch and b.clinic_id = v_clinic and b.active;
      if not found then
        raise exception 'that branch is not an active branch of this clinic - reload the branch list'
          using errcode = '22023';
      end if;
    else
      v_branch := public.ensure_default_branch(v_clinic);
    end if;

    insert into public.invites
      (clinic_id, email, role, full_name, specialty, qualification, phone, invited_by, token,
       expires_at, revoked_at, accepted_at)
    values (v_clinic, v_email, v_role, btrim(coalesce(p_invite->>'full_name', '')),
            btrim(coalesce(p_invite->>'specialty', '')), btrim(coalesce(p_invite->>'qualification', '')),
            btrim(coalesce(p_invite->>'phone', '')), auth.uid(), gen_random_uuid(),
            now() + interval '14 days', null, null)
    on conflict do nothing
    returning * into v_row;

    if v_row.id is null then
      -- The unique pending-per-address index fired between the check and the insert, or three pastes raced.
      select * into v_row from public.invites i
       where i.clinic_id = v_clinic and lower(i.email) = v_email
         and i.accepted_at is null and i.revoked_at is null
       order by i.created_at desc limit 1;
      if v_row.id is null then
        raise exception 'that invitation could not be created - reload and try again' using errcode = '40001';
      end if;
    end if;

    insert into public.write_requests (clinic_id, request_id, rpc, result)
    values (v_clinic, p_request_id, 'invite_staff',
            jsonb_build_object('invite', to_jsonb(v_row), 'branch_id', v_branch))
    on conflict (clinic_id, request_id) do nothing;

    return jsonb_build_object('invite', to_jsonb(v_row), 'branch_id', v_branch);
  end $fn$;

create or replace function public.revoke_invite(p_request_id uuid, p_clinic uuid, p_invite uuid)
  returns jsonb language plpgsql security definer set search_path = public as $fn$
  declare
    v_row public.invites;
    v_prior jsonb;
  begin
    if p_request_id is null then
      raise exception 'a request id is required' using errcode = '22023';
    end if;
    if p_clinic is null or p_invite is null then
      raise exception 'the clinic and the invitation are required' using errcode = '22023';
    end if;
    if not public.has_role(p_clinic, array['owner']) then
      raise exception 'only the clinic owner can withdraw an invitation' using errcode = '42501';
    end if;

    select w.result into v_prior from public.write_requests w
     where w.clinic_id = p_clinic and w.request_id = p_request_id;
    if v_prior is not null then
      return v_prior;
    end if;

    select * into v_row from public.invites i
     where i.id = p_invite and i.clinic_id = p_clinic for update;
    if not found then
      raise exception 'that invitation is not in this clinic - reload the list' using errcode = 'P0002';
    end if;
    if v_row.accepted_at is not null then
      raise exception 'that invitation has already been accepted - deactivate the seat instead of withdrawing it'
        using errcode = '22023';
    end if;
    if v_row.revoked_at is not null then
      return jsonb_build_object('invite', to_jsonb(v_row));
    end if;

    -- Marked, not deleted: the token must stop working, and the fact that it was sent and withdrawn stays.
    update public.invites set revoked_at = now() where id = p_invite returning * into v_row;

    insert into public.write_requests (clinic_id, request_id, rpc, result)
    values (p_clinic, p_request_id, 'revoke_invite', jsonb_build_object('invite', to_jsonb(v_row)))
    on conflict (clinic_id, request_id) do nothing;

    return jsonb_build_object('invite', to_jsonb(v_row));
  end $fn$;

-- Claiming stays one function, and now it refuses a withdrawn invitation. The rest is unchanged: a confirmed
-- address, the seat limit underneath (seat_guard fires on the insert), the branch, the default clinic.
create or replace function public.accept_invite(p_token uuid default null)
  returns uuid language plpgsql security definer set search_path = public as $fn$
  declare
    inv public.invites;
    email_now text;
    v_staff uuid;
    v_confirmed timestamptz;
    v_account_exists boolean;
  begin
    email_now := lower(coalesce(auth.jwt() ->> 'email', ''));
    if email_now = '' then raise exception 'not authenticated' using errcode = '42501'; end if;

    select true, email_confirmed_at into v_account_exists, v_confirmed
      from auth.users where id = auth.uid();
    if not coalesce(v_account_exists, false) then
      raise exception 'this account has no confirmed address' using errcode = '42501';
    end if;
    if v_confirmed is null
       and nullif(auth.jwt() ->> 'email_confirmed_at', '') is null then
      raise exception 'confirm your email address before joining a clinic' using errcode = '42501';
    end if;

    select * into inv from public.invites
      where lower(email) = email_now
        and accepted_at is null
        and revoked_at is null
        and expires_at > now()
        and (p_token is null or token = p_token)
      order by created_at desc
      limit 1;
    if inv.id is null then
      raise exception 'no pending invitation for this email - ask the clinic owner to send a new one'
        using errcode = '42501';
    end if;

    insert into public.staff (clinic_id, user_id, full_name, role, specialty, qualification, phone, email)
    values (inv.clinic_id, auth.uid(),
            coalesce(nullif(inv.full_name, ''), split_part(email_now, '@', 1)),
            inv.role, inv.specialty, inv.qualification, inv.phone, email_now)
    on conflict do nothing
    returning id into v_staff;
    if v_staff is null then
      select id into v_staff from public.staff
       where clinic_id = inv.clinic_id and user_id = auth.uid()
       limit 1;
    end if;

    if inv.branch_id is not null and v_staff is not null then
      update public.staff_branches
         set active = false, updated_at = now()
       where staff_id = v_staff and branch_id <> inv.branch_id and active;
      insert into public.staff_branches (staff_id, branch_id, active)
      values (v_staff, inv.branch_id, true)
      on conflict (staff_id, branch_id) do update set active = true, updated_at = now();
      update public.profiles
         set active_branch_id = inv.branch_id, branch_scope = 'branch'
       where id = auth.uid();
    end if;

    update public.invites set accepted_at = now() where id = inv.id;
    update public.profiles set default_clinic_id = inv.clinic_id
     where id = auth.uid() and default_clinic_id is null;
    return inv.clinic_id;
  end $fn$;
  $sql40a$;

  revoke all on function public.invite_staff(uuid, jsonb) from public, anon;
  revoke all on function public.revoke_invite(uuid, uuid, uuid) from public, anon;
  revoke all on function public.accept_invite(uuid) from public, anon;
  grant execute on function public.invite_staff(uuid, jsonb) to authenticated;
  grant execute on function public.revoke_invite(uuid, uuid, uuid) to authenticated;
  grant execute on function public.accept_invite(uuid) to authenticated;

  -- The invitation table is written only by the two functions above. The owner still reads the list, and an
  -- invitee still reads the row addressed to their own verified address.
  revoke insert, update, delete on public.invites from anon, authenticated;
  drop policy if exists invites_owner_write on public.invites;
  drop policy if exists invites_owner_delete on public.invites;

  insert into public.schema_migrations (version, name, app_version, summary)
  values (40, 'server-confirmed-invitations', '1.58.0',
          'invite_staff() and revoke_invite() are the only writers of public.invites: owner only, the invitation holds a plan seat while it is pending, one pending per address, a branch is assigned or defaulted, the token is the database''s, withdrawing marks revoked_at instead of deleting, and accept_invite() refuses a revoked invitation. insert/update/delete on invites revoked from authenticated. Replaces the legacy invite_staff(uuid,text,text,text) which had no seat limit')
  on conflict (version) do nothing;

  update public.app_meta set schema_version = 40, applied_at = now(),
    notes = 'server-confirmed writes (7/7) - every write in the app now goes through a function that authorises, validates and answers: the last was invitations, which hold a plan seat while pending, are withdrawn by marking them, and are claimed by accept_invite() only with a confirmed address. Nothing in the app is refused any more'
   where schema_version < 40;
end $migration40$;




-- §41 · ONE LICENCE AUTHORITY, AND IT IS NOT THE BROWSER (schema 41)
--
-- The database already had the right shape in §18: `apply_keyless_authority()` is `service_role` only, a bound
-- clinic cannot renew, change plan or restart a trial locally, and `license_state()` publishes the binding. What
-- §18 never had was a floor under that door. Three things were still true:
--
--   1. `authenticated` could still write `clinic_subscriptions` directly — the `clinic_subscriptions_owner_write`
--      policy was live and nothing had revoked the grant. The owner-facing RPCs were the polite path, not the
--      only one.
--   2. A verdict arriving through the authority door could raise a licence as freely as it lowered one, and a
--      replayed one could lower a clinic that had since paid.
--   3. There was no way for a clinic to ask "check my licence now" without the browser talking to Central
--      itself — which is how the pepper, the seal and the second authority got into the bundle.
--
-- §41 closes all three, additively, without changing a single function signature the client calls:
--
--   * **no write from `anon` or `authenticated` at all.** The read policy stays (the banner renders from it);
--     insert/update/delete are revoked and the owner write policy is dropped.
--   * **a `BEFORE UPDATE` trigger with three writers**, named by a transaction-local marker:
--       - `authority` — the sync function's verdict. **Downward only**, plus its own bookkeeping columns and a
--         monotonic check on the capability token, so a captured answer cannot be replayed to outrank a live one;
--       - `clinic`   — a signed-in person acting through an owner RPC (`change_plan`, `renew_subscription`,
--         `start_trial`). Refused outright once an authority is bound, which is the same rule §18 states;
--       - `admin`    — the SQL editor, a migration, a service-role script. Allowed, and recorded in
--         `license_events` as an operator change.
--   * **an upward move needs a receipt.** `apply_keyless_grant()` is the only way up: `service_role` only, it
--     writes a single-use receipt (`authority_grants`) and consumes it in the same transaction. A browser cannot
--     mint a receipt, so a browser cannot award a plan; a captured one cannot be spent twice.
--   * **"check now" is a row, not a fetch.** `request_license_refresh()` queues the check, rate-limited to one a
--     minute; `license_sync_due()` tells the Edge Function who to call Central about. The browser never sees
--     Central's payload, its secret or its signature.
--   * `license_state()` gains `sync_requested_at` and keeps every key it already published, including the
--     `authority` block, so `resolveLicense()` and the banner need no rewrite.
--
-- Fail-open is preserved on purpose: a Central outage leaves the row exactly as it was, and the screen says when
-- it was last confirmed. The row, not the network, decides whether the clinic writes.
do $migration41$
begin
  if public.app_schema_version() >= 41 then
    return;
  end if;

  execute $sql41a$
-- ---------------------------------------------------------------- 1. the receipt
-- An upward change has to be paid for somewhere. The sync function writes the receipt after it has verified a
-- signed payment from Central; the trigger below consumes it in the same transaction as the update. A browser
-- has no insert grant here, so a browser cannot invent one, and the unique key means one receipt is spent once.
create table if not exists public.authority_grants (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references public.clinics(id) on delete cascade,
  receipt_nonce uuid not null unique,
  kind text not null default 'renewal' check (kind in ('renewal', 'plan', 'reactivation')),
  tier text not null default '',
  plan text check (plan is null or plan in ('solo', 'growth', 'chain')),
  months integer check (months is null or (months between 1 and 36)),
  amount_paise bigint not null default 0 check (amount_paise >= 0),
  reference text not null default '' check (char_length(reference) <= 120),
  granted_by text not null default 'authority' check (char_length(granted_by) <= 120),
  created_at timestamptz not null default now(),
  consumed_at timestamptz
);

create index if not exists authority_grants_open
  on public.authority_grants (clinic_id, created_at desc) where consumed_at is null;

alter table public.authority_grants enable row level security;
drop policy if exists authority_grants_read on public.authority_grants;
create policy authority_grants_read on public.authority_grants for select to authenticated
  using (public.is_clinic_staff(clinic_id));

-- ---------------------------------------------------------------- 2. the nonce
-- One row per answered capability. The sync function inserts here *before* it applies a verdict, so the second
-- paste of a captured payload is a primary-key conflict rather than a second opinion. Downgrades are idempotent,
-- but a replayed downgrade applied after a renewal is a denial of service — which is what this stops.
create table if not exists public.authority_reports (
  clinic_id uuid not null references public.clinics(id) on delete cascade,
  nonce uuid not null,
  signed_at timestamptz not null,
  received_at timestamptz not null default now(),
  verdict jsonb not null default '{}'::jsonb,
  applied_status text,
  applied_at timestamptz,
  primary key (clinic_id, nonce)
);

create index if not exists authority_reports_recent
  on public.authority_reports (clinic_id, received_at desc);

alter table public.authority_reports enable row level security;
drop policy if exists authority_reports_read on public.authority_reports;
create policy authority_reports_read on public.authority_reports for select to authenticated
  using (public.is_clinic_staff(clinic_id));

-- ---------------------------------------------------------------- 3. the queue
-- "Check my licence now" is a row. The Edge Function does the talking, so the browser never holds a key, a
-- signature or an unverified answer — which is the whole point of the exercise.
create table if not exists public.license_refresh_requests (
  id bigserial primary key,
  clinic_id uuid not null references public.clinics(id) on delete cascade,
  requested_by uuid,
  requested_at timestamptz not null default now(),
  served_at timestamptz,
  outcome text not null default '' check (char_length(outcome) <= 200)
);

create index if not exists license_refresh_open
  on public.license_refresh_requests (clinic_id, requested_at desc) where served_at is null;

alter table public.license_refresh_requests enable row level security;
drop policy if exists license_refresh_read on public.license_refresh_requests;
create policy license_refresh_read on public.license_refresh_requests for select to authenticated
  using (public.is_clinic_staff(clinic_id));

-- ---------------------------------------------------------------- 4. how far down a state sits
create or replace function public.license_rank(p_status text)
  returns integer language sql immutable as $fn$
    select case p_status
      when 'expired'   then 0
      when 'read_only' then 1
      when 'grace'     then 2
      when 'trial'     then 3
      when 'active'    then 4
      else -1
    end;
  $fn$;

-- A plan as one number, so "bigger" is arithmetic and not an opinion. `chain` is unlimited, so it is largest.
create or replace function public.plan_weight(p_plan text)
  returns bigint language sql immutable as $fn$
    select case
      when public.plan_seat_limit(p_plan, 'doctors') is null then 9223372036854775807
      else coalesce(public.plan_seat_limit(p_plan, 'doctors'), 0) * 1000
         + coalesce(public.plan_seat_limit(p_plan, 'frontdesk'), 0)
    end;
  $fn$;

-- ---------------------------------------------------------------- 5. the guard
--
-- The writer marker is transaction-local and is set by the functions that are allowed to write, never by a
-- browser: a browser cannot run SQL, and a browser has no grant on this table. With no marker, the actor decides
-- — a signed-in person is a `clinic` act (the owner RPCs already refuse when bound, and this refuses again), and
-- an actorless call is the platform operator.
create or replace function public.license_transition_guard()
  returns trigger language plpgsql security definer set search_path = public as $fn$
declare
  writer text := lower(coalesce(nullif(current_setting('myclinic.license_writer', true), ''), ''));
  grant_id uuid := nullif(current_setting('myclinic.license_grant', true), '')::uuid;
  v_grant public.authority_grants;
  v_up boolean;
  v_bound_before boolean := old.authority_subscription_id is not null;
begin
  if writer = '' then
    writer := case when auth.uid() is null then 'admin' else 'clinic' end;
  end if;

  -- Reactivation, a bigger plan, a later end date: all three are grants, whichever door they came through.
  v_up := public.license_rank(new.status) > public.license_rank(old.status)
    or public.plan_weight(new.plan) > public.plan_weight(old.plan)
    or (new.current_period_end is not null
        and (old.current_period_end is null or new.current_period_end > old.current_period_end));

  if writer = 'authority' then
    -- The first verdict binds the clinic, and a binding is not an upgrade: it is the platform saying what the
    -- clinic has bought. Everything after it may only go down, because after it the clinic has a licence this
    -- database already believes and a later date is money.
    if v_up and v_bound_before then
      raise exception 'a licence can only be lowered here - raise it with a payment receipt (apply_keyless_grant), so nothing was changed'
        using errcode = '42501';
    end if;
    if old.authority_subscription_id is not null
       and new.authority_subscription_id is distinct from old.authority_subscription_id then
      raise exception 'a bound clinic cannot be rebound to another subscription - unbind it first, so nothing was changed'
        using errcode = '42501';
    end if;
  elsif writer = 'grant' then
    if v_up then
      if grant_id is null then
        raise exception 'an upward licence change needs a receipt - none was supplied, so nothing was changed'
          using errcode = '42501';
      end if;
      select * into v_grant from public.authority_grants g
       where g.id = grant_id and g.clinic_id = new.clinic_id for update;
      if not found then
        raise exception 'that receipt is not for this clinic - nothing was changed' using errcode = '42501';
      end if;
      if v_grant.consumed_at is not null then
        raise exception 'that receipt has already been spent - a grant cannot be replayed' using errcode = '42501';
      end if;
      if v_grant.created_at < now() - interval '30 minutes' then
        raise exception 'that receipt has expired - ask the authority for a fresh one' using errcode = '42501';
      end if;
      update public.authority_grants set consumed_at = now()
       where id = v_grant.id and consumed_at is null;
      if not found then
        raise exception 'that receipt was spent by another change at the same moment - reload and try again'
          using errcode = '40001';
      end if;
    end if;
  elsif writer = 'clinic' then
    if v_bound_before then
      raise exception 'license:managed' using errcode = '42501';
    end if;
  end if;

  -- The log: the two writers that skip an RPC say why here; a `clinic` change is logged by the RPC itself.
  if writer in ('authority', 'grant', 'admin')
     and (old.status is distinct from new.status
          or old.plan is distinct from new.plan
          or old.current_period_end is distinct from new.current_period_end) then
    insert into public.license_events (clinic_id, actor, kind, plan, reference, note)
    values (
      new.clinic_id,
      auth.uid(),
      case when writer = 'grant' then 'renew' when writer = 'authority' then 'sync' else 'status' end,
      new.plan,
      left(coalesce(new.authority_subscription_id, new.collection_ref, ''), 120),
      left(format('%s · %s/%s → %s/%s', writer,
                  coalesce(old.status, 'none'), coalesce(old.plan, 'none'),
                  coalesce(new.status, 'none'), coalesce(new.plan, 'none')), 400)
    );
  end if;

  new.updated_at := now();
  return new;
end $fn$;

drop trigger if exists clinic_subscriptions_guard on public.clinic_subscriptions;
create trigger clinic_subscriptions_guard before update on public.clinic_subscriptions
  for each row execute function public.license_transition_guard();

-- ---------------------------------------------------------------- 6. no browser writes the licence
-- §18 revoked the RPCs from the tenant. §41 revokes the *table*: the polite path was never the only path.
revoke insert, update, delete on public.clinic_subscriptions from anon, authenticated;
drop policy if exists clinic_subscriptions_owner_write on public.clinic_subscriptions;
revoke insert, update, delete on public.authority_grants from anon, authenticated;
revoke insert, update, delete on public.authority_reports from anon, authenticated;
revoke insert, update, delete on public.license_refresh_requests from anon, authenticated;

-- ---------------------------------------------------------------- 6b. the door says who is writing
-- §18's door is redefined here with one line added: it names itself as the `authority` writer, because the
-- trigger must not have to guess from `auth.uid()`, which survives a service-role call carrying a user's JWT.
create or replace function public.apply_authority_license(
  p_clinic uuid,
  p_subscription_id text,
  p_tier text,
  p_fingerprint text,
  p_expires_at timestamptz,
  p_token_exp timestamptz,
  p_origin text default null
) returns jsonb language plpgsql security definer set search_path = public as $fn$
declare
  v_plan text;
  v_status text;
  v_status_before text;
  v_plan_before text;
begin
  if p_clinic is null then
    raise exception 'a clinic is required' using errcode = '22023';
  end if;
  if char_length(btrim(coalesce(p_subscription_id, ''))) not between 1 and 120 then
    raise exception 'the authority subscription id is required' using errcode = '22023';
  end if;
  if char_length(btrim(coalesce(p_fingerprint, ''))) not between 1 and 512 then
    raise exception 'the authority machine fingerprint is required' using errcode = '22023';
  end if;
  if p_expires_at is null then
    raise exception 'the authority expiry date is required' using errcode = '22023';
  end if;

  v_plan := case lower(btrim(coalesce(p_tier, '')))
              when 'solo' then 'solo'
              when 'standard' then 'growth'
              when 'growth' then 'growth'
              when 'chain' then 'chain'
              when 'enterprise' then 'chain'
              else null
            end;
  if v_plan is null then
    raise exception 'unknown authority tier %', p_tier using errcode = '22023';
  end if;

  -- The authority is the judge of paid/unpaid; we only translate it. An
  -- expired contract is read-only rather than expired, because the clinic can
  -- still read and export its own records — same courtesy the local states get.
  v_status := case when p_expires_at > now() then 'active' else 'read_only' end;

  -- The marker, and the reason it is needed here rather than inferred: a service-role request still carries the
  -- caller's JWT, so `auth.uid()` is not a reliable way to tell the platform from the tenant. The function knows
  -- what it is; it says so, transaction-locally, and the trigger believes it.
  perform set_config('myclinic.license_writer', 'authority', true);

  insert into public.clinic_subscriptions (clinic_id) values (p_clinic)
  on conflict (clinic_id) do nothing;

  select plan, status into v_plan_before, v_status_before
    from public.clinic_subscriptions where clinic_id = p_clinic;

  update public.clinic_subscriptions
     set plan = v_plan,
         status = v_status,
         current_period_start = coalesce(current_period_start, now()),
         current_period_end = p_expires_at,
         collection_ref = left('RS256 · ' || coalesce(nullif(btrim(coalesce(p_origin, '')), ''), 'authority'), 120),
         authority_subscription_id = btrim(p_subscription_id),
         authority_tier = lower(btrim(p_tier)),
         authority_fingerprint = btrim(p_fingerprint),
         authority_origin = nullif(btrim(coalesce(p_origin, '')), ''),
         authority_token_exp = p_token_exp,
         authority_synced_at = now()
   where clinic_id = p_clinic;

  -- Every sync is logged, but a heartbeat that changes nothing says so in one
  -- line instead of pretending to be a new event each six hours.
  insert into public.license_events (clinic_id, actor, kind, plan, reference, note)
  values (
    p_clinic,
    null,
    'sync',
    v_plan,
    left(btrim(p_subscription_id), 120),
    left(
      case
        when v_plan = v_plan_before and v_status = v_status_before
          then format('heartbeat · %s', lower(btrim(p_tier)))
        else format('%s → %s/%s · %s', coalesce(v_status_before,'none'), v_plan, v_status, lower(btrim(p_tier)))
      end,
      400)
  );

  return jsonb_build_object(
    'clinic_id', p_clinic,
    'plan', v_plan,
    'status', v_status,
    'tier', lower(btrim(p_tier)),
    'subscription_id', btrim(p_subscription_id),
    'fingerprint', btrim(p_fingerprint),
    'current_period_end', p_expires_at,
    'token_exp', p_token_exp,
    'synced_at', now(),
    'can_write', v_status = 'active'
  );
end $fn$;

-- ---------------------------------------------------------------- 6c. the answer is recorded once, in order
-- The door sees a verdict, not the moment it was signed, so ordering is enforced here: one row per answer, and an
-- answer signed before the last one applied is refused. The Edge Function calls this first and the door second,
-- which is why a captured payload replayed after a renewal dies here instead of putting a paying clinic into
-- read-only for a fortnight.
create or replace function public.record_authority_answer(
  p_clinic uuid,
  p_nonce uuid,
  p_signed_at timestamptz,
  p_verdict jsonb default '{}'::jsonb
) returns jsonb language plpgsql security definer set search_path = public as $fn$
declare
  v_last timestamptz;
begin
  if p_clinic is null or p_nonce is null or p_signed_at is null then
    raise exception 'a clinic, a nonce and a signing time are required' using errcode = '22023';
  end if;
  if p_signed_at < now() - interval '10 minutes' then
    raise exception 'that answer is too old to apply - ask the authority for a fresh one' using errcode = '22023';
  end if;
  if p_signed_at > now() + interval '5 minutes' then
    raise exception 'that answer is dated in the future - check this server clock' using errcode = '22023';
  end if;

  select max(r.signed_at) into v_last
    from public.authority_reports r where r.clinic_id = p_clinic;
  if v_last is not null and p_signed_at < v_last then
    raise exception 'that answer is older than the one already applied - ask the authority for a fresh one'
      using errcode = '42501';
  end if;

  insert into public.authority_reports (clinic_id, nonce, signed_at, verdict)
  values (p_clinic, p_nonce, p_signed_at, coalesce(p_verdict, '{}'::jsonb))
  on conflict (clinic_id, nonce) do nothing;
  if not found then
    raise exception 'that answer has already been applied - a verdict cannot be replayed' using errcode = '42501';
  end if;

  return jsonb_build_object('recorded', true, 'nonce', p_nonce, 'signed_at', p_signed_at);
end $fn$;

-- ---------------------------------------------------------------- 7. the way up
-- The only upward door. `service_role` only, one receipt, one use, spent in the same transaction that raises the
-- licence. It refuses a clinic that licenses itself: a self-hosted clinic renews from its own account screen.
create or replace function public.apply_keyless_grant(
  p_clinic uuid,
  p_receipt uuid,
  p_tier text,
  p_expires_at timestamptz,
  p_reference text default '',
  p_amount_paise bigint default 0,
  p_months integer default null
) returns jsonb language plpgsql security definer set search_path = public as $fn$
declare
  s public.clinic_subscriptions;
  v_plan text;
  v_grant uuid;
  v_from timestamptz;
  v_add interval;
  v_status_before text;
  v_plan_before text;
begin
  if p_clinic is null or p_receipt is null then
    raise exception 'a clinic and a receipt are required' using errcode = '22023';
  end if;
  if p_expires_at is null then
    raise exception 'the paid-through date is required - a grant with no end date is not a licence'
      using errcode = '22023';
  end if;

  v_plan := case lower(btrim(coalesce(p_tier, '')))
              when 'solo' then 'solo'
              when 'standard' then 'growth'
              when 'growth' then 'growth'
              when 'chain' then 'chain'
              when 'enterprise' then 'chain'
              else null end;
  if v_plan is null then
    raise exception 'unknown authority tier %', p_tier using errcode = '22023';
  end if;

  select * into s from public.clinic_subscriptions where clinic_id = p_clinic for update;
  if not found then
    raise exception 'no subscription for this clinic - nothing to raise' using errcode = '02000';
  end if;
  if s.authority_subscription_id is null then
    raise exception 'this clinic licenses itself - renew it from the clinic account, not from the platform'
      using errcode = '42501';
  end if;

  -- The receipt exists only because this call is making it, immediately before it is spent.
  insert into public.authority_grants (clinic_id, receipt_nonce, kind, tier, plan, months, amount_paise, reference)
  values (p_clinic, p_receipt, 'renewal', lower(btrim(p_tier)), v_plan, p_months,
          greatest(coalesce(p_amount_paise, 0), 0), left(coalesce(p_reference, ''), 120))
  on conflict (receipt_nonce) do nothing
  returning id into v_grant;
  if v_grant is null then
    raise exception 'that receipt has already been spent - a grant cannot be replayed' using errcode = '42501';
  end if;

  v_from := greatest(coalesce(s.current_period_end, now()), now());
  v_add := coalesce(make_interval(months => p_months),
                    case when s.interval = 'yearly' then interval '365 days' else interval '30 days' end);

  select status, plan into v_status_before, v_plan_before
    from public.clinic_subscriptions where clinic_id = p_clinic;

  perform set_config('myclinic.license_writer', 'grant', true);
  perform set_config('myclinic.license_grant', v_grant::text, true);

  update public.clinic_subscriptions
     set plan = v_plan,
         status = case when p_expires_at > now() then 'active' else 'read_only' end,
         current_period_start = coalesce(current_period_start, now()),
         current_period_end = case
           when p_expires_at is not null then p_expires_at
           else v_from + v_add
         end,
         authority_tier = lower(btrim(p_tier)),
         authority_synced_at = now(),
         collection_ref = left('receipt · ' || coalesce(nullif(btrim(coalesce(p_reference, '')), ''), 'authority'), 120)
   where clinic_id = p_clinic
  returning * into s;

  return jsonb_build_object(
    'clinic_id', p_clinic, 'plan', s.plan, 'status', s.status,
    'current_period_end', s.current_period_end, 'receipt', v_grant,
    'before', jsonb_build_object('status', v_status_before, 'plan', v_plan_before)
  );
end $fn$;

-- ---------------------------------------------------------------- 8. the client's door
-- Queues a check. Reveals nothing, changes nothing, and cannot be used to hammer Central: one a minute.
create or replace function public.request_license_refresh(p_clinic uuid)
  returns jsonb language plpgsql security definer set search_path = public as $fn$
declare
  v_recent timestamptz;
  v_pending bigint;
  v_bound boolean;
begin
  if p_clinic is null then
    raise exception 'open a clinic first' using errcode = '22023';
  end if;
  if not public.is_clinic_owner(p_clinic) then
    raise exception 'only the clinic owner can ask for a licence check' using errcode = '42501';
  end if;

  select authority_subscription_id is not null into v_bound
    from public.clinic_subscriptions where clinic_id = p_clinic;
  if not coalesce(v_bound, false) then
    raise exception 'this clinic licenses itself - there is nothing to check with the platform'
      using errcode = '42501';
  end if;

  select max(r.requested_at) into v_recent
    from public.license_refresh_requests r where r.clinic_id = p_clinic;
  if v_recent is not null and v_recent > now() - interval '1 minute' then
    raise exception 'a licence check was requested less than a minute ago - the answer will appear on this screen'
      using errcode = '53400';
  end if;

  insert into public.license_refresh_requests (clinic_id, requested_by) values (p_clinic, auth.uid());

  select count(*) into v_pending
    from public.license_refresh_requests r
   where r.clinic_id = p_clinic and r.served_at is null;

  return jsonb_build_object('queued', true, 'pending', v_pending, 'requested_at', now());
end $fn$;

-- What the Edge Function asks for: bound clinics that are due, or that a person is waiting on.
create or replace function public.license_sync_due(p_limit integer default 25)
  returns table (clinic_id uuid, owner_email text, reason text)
  language sql stable security definer set search_path = public as $fn$
    with asked as (
      select r.clinic_id, min(r.requested_at) as asked_at
        from public.license_refresh_requests r
       where r.served_at is null
       group by r.clinic_id
    )
    select s.clinic_id,
           coalesce(o.email, '') as owner_email,
           case when a.asked_at is not null then 'requested' else 'scheduled' end as reason
      from public.clinic_subscriptions s
      left join asked a on a.clinic_id = s.clinic_id
      left join lateral (
        select st.email from public.staff st
         where st.clinic_id = s.clinic_id and st.role = 'owner'
         order by st.created_at limit 1
      ) o on true
     where s.authority_subscription_id is not null
       and (a.asked_at is not null
            or s.authority_synced_at is null
            or s.authority_synced_at < now() - interval '6 hours')
     order by coalesce(a.asked_at, s.authority_synced_at, 'epoch'::timestamptz) asc
     limit greatest(coalesce(p_limit, 25), 0);
  $fn$;

create or replace function public.mark_license_refresh_served(p_clinic uuid, p_outcome text default '')
  returns void language sql security definer set search_path = public as $fn$
    update public.license_refresh_requests
       set served_at = now(), outcome = left(coalesce(p_outcome, ''), 200)
     where clinic_id = p_clinic and served_at is null;
  $fn$;

-- ---------------------------------------------------------------- 9. what the screen reads
-- Same signature, same keys, one more: `sync_requested_at`. The `authority` block is unchanged, so nothing that
-- reads a binding today has to be rewritten.
create or replace function public.license_state(p_clinic uuid)
  returns jsonb language plpgsql volatile security definer set search_path = public as $$
  declare
    s public.clinic_subscriptions;
    v_status text;
    v_ends timestamptz;
    v_days integer;
    v_doctors integer;
    v_frontdesk integer;
    v_asked timestamptz;
  begin
    if not public.is_clinic_staff(p_clinic) then
      raise exception 'not a member of this clinic' using errcode = '42501';
    end if;

    select * into s from public.clinic_subscriptions where clinic_id = p_clinic;
    if not found then
      insert into public.clinic_subscriptions (clinic_id) values (p_clinic) returning * into s;
    end if;

    v_status := s.status;
    v_ends := case when s.status = 'trial' then s.trial_ends_at else s.current_period_end end;
    v_days := case when v_ends is null then null else ceil(extract(epoch from (v_ends - now())) / 86400)::int end;

    if v_status = 'active' and v_ends is not null and v_ends < now() then
      v_status := case when now() - v_ends <= interval '7 days' then 'grace' else 'read_only' end;
    elsif v_status = 'trial' and v_ends is not null and v_ends < now() then
      v_status := 'read_only';
    end if;

    select count(*) filter (where role in ('owner','doctor')),
           count(*) filter (where role = 'frontdesk')
      into v_doctors, v_frontdesk
      from public.staff where clinic_id = p_clinic and active;

    select max(r.requested_at) into v_asked
      from public.license_refresh_requests r
     where r.clinic_id = p_clinic and r.served_at is null;

    return jsonb_build_object(
      'clinic_id', p_clinic,
      'plan', s.plan,
      'status', v_status,
      'interval', s.interval,
      'days_left', v_days,
      'ends_at', v_ends,
      'trial_ends_at', s.trial_ends_at,
      'current_period_end', s.current_period_end,
      'billing_email', s.billing_email,
      'collection_ref', s.collection_ref,
      'authority', jsonb_build_object(
        'bound', s.authority_subscription_id is not null,
        'tier', s.authority_tier,
        'subscription_id', s.authority_subscription_id,
        'fingerprint', s.authority_fingerprint,
        'origin', s.authority_origin,
        'token_exp', s.authority_token_exp,
        'synced_at', s.authority_synced_at
      ),
      'sync_requested_at', v_asked,
      'limits', jsonb_build_object(
        'doctors', public.plan_seat_limit(s.plan, 'doctors'),
        'frontdesk', public.plan_seat_limit(s.plan, 'frontdesk'),
        'branches', public.plan_seat_limit(s.plan, 'branches')
      ),
      'usage', jsonb_build_object(
        'doctors', coalesce(v_doctors, 0),
        'frontdesk', coalesce(v_frontdesk, 0),
        'branches', 1
      ),
      'can_write', v_status in ('trial','active','grace')
    );
  end $$;

  -- ---------------------------------------------------------------- 10. grants
  revoke all on function public.license_rank(text) from public, anon;
  revoke all on function public.plan_weight(text) from public, anon;
  revoke all on function public.record_authority_answer(uuid, uuid, timestamptz, jsonb) from public, anon, authenticated;
  grant execute on function public.record_authority_answer(uuid, uuid, timestamptz, jsonb) to service_role;
  revoke all on function public.apply_keyless_grant(uuid, uuid, text, timestamptz, text, bigint, integer) from public, anon, authenticated;
  revoke all on function public.license_sync_due(integer) from public, anon, authenticated;
  revoke all on function public.mark_license_refresh_served(uuid, text) from public, anon, authenticated;
  revoke all on function public.request_license_refresh(uuid) from public, anon;
  grant execute on function public.request_license_refresh(uuid) to authenticated;
  grant execute on function public.apply_keyless_grant(uuid, uuid, text, timestamptz, text, bigint, integer) to service_role;
  grant execute on function public.license_sync_due(integer) to service_role;
  grant execute on function public.mark_license_refresh_served(uuid, text) to service_role;
  $sql41a$;

  insert into public.schema_migrations (version, name, app_version, summary)
  values (41, 'one-license-authority', '1.59.0',
          'no browser write on clinic_subscriptions: insert/update/delete revoked from anon and authenticated, the owner write policy dropped, the staff read policy kept. A BEFORE UPDATE trigger names three writers - authority (downward only, plus its own bookkeeping, with a monotonic token check so a captured answer cannot outrank a live one), clinic (a signed-in owner acting through an RPC, refused when bound) and admin (the SQL editor or a service-role script, recorded in license_events). apply_keyless_grant() is the only upward door: service_role only, one single-use receipt in authority_grants, spent in the same transaction. request_license_refresh() queues a check at most once a minute so the browser never talks to Central itself. license_state() gains sync_requested_at and keeps its authority block. apply_keyless_authority(), clinic_can_write() and plan_seat_limit() are unchanged')
  on conflict (version) do nothing;

  update public.app_meta set schema_version = 41, applied_at = now(),
    notes = 'one licence authority, and it is not the browser: the clinic row is what the screens and the functions read, no browser seat can write it, and an external verdict can only lower it. An upward change needs a single-use receipt the browser cannot mint. Check now is a queued row, not a fetch, so no key or signature ever reaches the bundle. Fail-open stays: an outage leaves the row as it was and the screen says when it was last confirmed'
   where schema_version < 41;
end $migration41$;

commit;

-- =====================================================================================================
-- §42 · THE DESK CAN MARK ATTENDANCE (schema 42)
-- =====================================================================================================
-- The queue has been the last refused write since 1.49.0. Everything else a clinic does — register a patient,
-- issue a token, book, save a visit, take a payment, close the day, invite staff — reached a server path, and the
-- four buttons a front desk presses fifty times a day did not: called in, arrived, completed, no-show. They went
-- through the queue-backed `update('appointments', …)` that the client refuses in live mode, so a live clinic
-- could issue a token and could not mark the patient standing in front of it.
--
-- That refusal was never a licensing decision or an oversight of convenience: the write had to be *server
-- confirmed, transaction-safe, and safe against two desks pressing at once*. This is that function.
--
-- What it enforces, and why each clause exists:
--
--   * **Only today's queue, only this clinic's staff.** `scheduled_on = current_date` and `is_clinic_staff()`. A
--     historical or future row is a record, not a queue; changing it would rewrite what happened.
--   * **A state machine, not a patch.** The caller says which state it wants, and the database decides whether
--     that move is legal from where the row actually is. `completed` is final. A no-show can be reinstated (that
--     is the "arrived late" button), a cancelled token cannot. The client's menu is a *rendering* of this table,
--     never the authority over it.
--   * **Two desks, one truth.** The row is locked `for update` and the doctor's day takes the same advisory lock
--     `book_appointment()` uses, so a call-in and a booking for the same doctor cannot interleave. `p_expected`
--     lets the desk say "I was looking at 'checked-in'": if it has moved since, the write is refused with a
--     conflict rather than silently undoing somebody's call-in.
--   * **The room limit is the database's.** `queue_room_limit()` (2) is read here, not trusted from the browser,
--     so two desks cannot call three patients in because each saw one free seat.
--   * **Idempotent by design.** Asking for the state the row is already in is a success that changes nothing —
--     a double-tap on a slow phone must not be an error message.
--   * **The licence still applies.** A read-only clinic cannot write attendances either, through this door or any
--     other.
--
-- Lateness is recorded, not recomputed on the server: the desk's `p_late` and the `no-show → checked-in`
-- reinstatement both write the `[Arrived late HH:MM]` marker the app already renders (`token-policy.mjs` owns that
-- text). A server clock in another time zone must not be allowed to relabel a patient as late.
do $migration42$
begin
  if public.app_schema_version() >= 42 then
    return;
  end if;

  execute $sql42a$
  -- ------------------------------------------------ the room limit, in one place
  -- Mirrored by `ROOM_LIMIT` in src/lib/queue.mjs, and a test reads both. Two patients per doctor in the room at
  -- once is the assumption the board, the "room full" message and this function all encode.
  create or replace function public.queue_room_limit()
    returns integer language sql immutable as $fn$ select 2 $fn$;

  -- ------------------------------------------------ the attendance door
  create or replace function public.set_appointment_status(
    p_appointment uuid,
    p_status text,
    p_late boolean default false,
    p_expected text default null
  )
  returns jsonb language plpgsql security definer set search_path = public as $fn$
  declare
    v_row public.appointments;
    v_from text;
    v_to text;
    v_clinic uuid;
    v_room integer;
    v_in_room integer;
    v_notes text;
    v_at text;
    v_allowed text[];
  begin
    if p_appointment is null then
      raise exception 'a token or appointment is required' using errcode = '22023';
    end if;

    select * into v_row from public.appointments a where a.id = p_appointment for update;
    if v_row.id is null then
      raise exception 'that token is not in this clinic' using errcode = 'P0002';
    end if;

    v_clinic := v_row.clinic_id;
    if not public.is_clinic_staff(v_clinic) then
      raise exception 'not a member of this clinic' using errcode = '42501';
    end if;
    if not public.clinic_can_write(v_clinic) then
      raise exception 'this clinic licence is read-only — renew it before changing the queue'
        using errcode = '42501';
    end if;

    if v_row.scheduled_on <> current_date then
      raise exception 'only today''s queue can be changed — this token is for %', to_char(v_row.scheduled_on, 'DD Mon YYYY')
        using errcode = '22023';
    end if;

    v_from := lower(btrim(coalesce(v_row.status, 'booked')));
    v_to := lower(btrim(coalesce(p_status, '')));
    if v_to = '' then
      raise exception 'say which state the token is in' using errcode = '22023';
    end if;
    if v_to not in ('booked', 'checked-in', 'in-consult', 'completed', 'no-show', 'cancelled') then
      raise exception 'unknown queue state %', v_to using errcode = '22023';
    end if;

    -- The desk was looking at a different row than the one it is about to change.
    if p_expected is not null and lower(btrim(p_expected)) <> v_from then
      raise exception 'this token is now % — refresh the queue before changing it', v_from
        using errcode = '40001';
    end if;

    -- Asking for the state it is already in is not a mistake, and must not be an error message on a slow phone.
    if v_to = v_from then
      return jsonb_build_object('appointment', to_jsonb(v_row), 'changed', false, 'from', v_from, 'to', v_to);
    end if;

    -- The matrix. Read left to right: a booked appointment may be checked in, marked absent or cancelled (a
    -- mistake); a waiting patient may be called in, marked absent or cancelled; a patient in the room may be
    -- completed (the visit is over) or, if the doctor sent them back out for a test, put back in the queue; a
    -- no-show may be reinstated to waiting — the one move the desk needs most, and the reason "No show" used to
    -- make the token vanish; and completed/cancelled are final, because they are what the day's numbers are made of.
    v_allowed := case v_from
      when 'booked'     then array['checked-in', 'no-show', 'cancelled']
      when 'checked-in' then array['in-consult', 'no-show', 'cancelled']
      when 'in-consult' then array['completed', 'checked-in']
      when 'no-show'    then array['checked-in']
      when 'completed'  then array[]::text[]
      when 'cancelled'  then array[]::text[]
      else array[]::text[]
    end;

    if not (v_to = any(v_allowed)) then
      if array_length(v_allowed, 1) is null then
        raise exception 'this token is %, and that is the end of it — nothing more can be recorded for it', v_from
          using errcode = '22023';
      end if;
      raise exception 'a token that is % can only become % — not %',
        v_from, array_to_string(v_allowed, ' or '), v_to
        using errcode = '22023';
    end if;

    -- The room limit, decided here so two desks cannot each see one free seat. The advisory lock is the same key
    -- `book_appointment()` takes, so a booking and a call-in for one doctor serialize instead of racing.
    if v_to = 'in-consult' then
      perform pg_advisory_xact_lock(hashtext(v_row.doctor_id::text || v_row.scheduled_on::text));
      v_room := public.queue_room_limit();
      select count(*) into v_in_room from public.appointments a
       where a.doctor_id = v_row.doctor_id
         and a.scheduled_on = v_row.scheduled_on
         and a.status = 'in-consult'
         and a.id <> v_row.id;
      if v_in_room >= v_room then
        raise exception 'this doctor already has % patient(s) in the room — finish or send one back first', v_in_room
          using errcode = '22023';
      end if;
    end if;

    -- Arrival, and only arrival, carries the late marker: `p_late` from the desk, or a reinstatement (somebody who
    -- was marked absent is late by definition). Same text `token-policy.mjs` writes, replaced rather than appended
    -- so a second tap cannot stack two markers.
    v_notes := coalesce(v_row.notes, '');
    if v_to = 'checked-in' and (p_late or v_from = 'no-show') then
      v_at := to_char(localtime, 'HH24:MI');
      v_notes := btrim(regexp_replace(v_notes, '\[Arrived late( \d{2}:\d{2})?\]', '', 'g'));
      v_notes := concat_ws(' ', nullif(v_notes, ''), '[Arrived late ' || v_at || ']');
      if char_length(v_notes) > 1000 then
        raise exception 'the attendance note is full — shorten it before recording a late arrival; nothing was saved'
          using errcode = '22023';
      end if;
    end if;

    update public.appointments
       set status = v_to,
           notes = v_notes
     where id = v_row.id
     returning * into v_row;

    -- `audit_row()` already writes the before/after into `audit_events` with the caller as actor, so this function
    -- adds no second log. It returns the row the database now holds, which is what the screen renders.
    return jsonb_build_object('appointment', to_jsonb(v_row), 'changed', true, 'from', v_from, 'to', v_to);
  end $fn$;

  revoke all on function public.set_appointment_status(uuid, text, boolean, text) from public, anon;
  grant execute on function public.set_appointment_status(uuid, text, boolean, text) to authenticated;
  revoke all on function public.queue_room_limit() from public, anon;
  grant execute on function public.queue_room_limit() to authenticated;
  $sql42a$;

  insert into public.schema_migrations (version, name, app_version, summary)
  values (42, 'queue-attendance', '1.61.0',
          'set_appointment_status(): the four buttons a front desk presses (arrived, called in, completed, no-show) become server-confirmed. One row locked for update, the same per-doctor/day advisory lock book_appointment() takes, a state machine that decides what may follow what (completed and cancelled final, a no-show reinstatable), p_expected for a desk that was looking at an older row, idempotent when the state is unchanged, the room limit read from queue_room_limit() rather than trusted from the browser, and the clinic licence still enforced. Lateness is recorded from the desk and on reinstatement, in the marker token-policy.mjs renders')
  on conflict (version) do nothing;

  update public.app_meta set schema_version = 42, applied_at = now(),
    notes = 'the queue is server-confirmed: called in, arrived, completed and no-show go through set_appointment_status(), which locks the row, serializes per doctor and day, refuses an illegal move or a stale one, reads the two-patient room limit from the database, and records lateness without letting a server clock relabel a patient. Nothing in the app is refused for want of a server path now'
   where schema_version < 42;
end $migration42$;

commit;

-- =====================================================================================================
-- §43 · AN INVITATION THAT ARRIVES (schema 43)
-- =====================================================================================================
-- Schema 40 made an invitation a row the database owns. The row said who was invited and what they would be
-- allowed to do; the *sending* was still the owner's own job — copy the link, paste it into WhatsApp or mail,
-- hope. That is not a product: an invitation the recipient never receives is a seat the clinic thinks it has
-- filled, and the screen could not tell the two apart because nothing recorded a delivery.
--
-- Sending mail needs a secret, and a secret cannot live in a browser. So the delivery is an Edge Function
-- (`supabase/functions/send-invite`) holding the platform's service key, and the only thing this schema adds is
-- the *record*: when an invitation was last sent, how many times, and why the last attempt failed. Written by a
-- function the browser cannot call, so "sent" means a server tried, not that a button was pressed.
do $migration43$
begin
  if public.app_schema_version() >= 43 then
    return;
  end if;

  execute $sql43a$
  ------------------------------------------------------------------ the record
  -- Additive, and readable by whoever may read the invitation: the owner sees "sent 12 Dec", and the invitee
  -- sees why their link was refused, if it ever was.
  alter table public.invites add column if not exists sent_at timestamptz;
  alter table public.invites add column if not exists send_count integer not null default 0;
  alter table public.invites add column if not exists last_send_error text not null default '';

  ------------------------------------------------------------------ the door
  -- Called by the Edge Function only. `security definer` because it writes a row the browser may not write, and
  -- service_role only because the caller is the one that knows what the mail server answered — the browser does
  -- not, and a browser that could stamp `sent_at` would make the record a claim rather than a fact.
  --
  -- Three refusals, each a limit rather than a nicety:
  --   * an accepted or expired invitation is not sent again — the link would be dead on arrival;
  --   * five attempts per invitation is the ceiling, because a broken mail configuration must end in a message
  --     the owner reads, not in a loop that hammers the clinic's sender;
  --   * a minute between attempts, so a double press on a slow screen cannot cost two of them.
  create or replace function public.record_invite_delivery(
    p_invite uuid,
    p_ok boolean,
    p_error text default ''
  ) returns jsonb language plpgsql security definer set search_path = public as $fn$
  declare
    v_row public.invites;
    v_note text := left(btrim(coalesce(p_error, '')), 300);
  begin
    if p_invite is null then
      raise exception 'an invitation is required' using errcode = '22023';
    end if;

    select * into v_row from public.invites i where i.id = p_invite for update;
    if v_row.id is null then
      raise exception 'no such invitation' using errcode = 'P0002';
    end if;
    if v_row.accepted_at is not null then
      raise exception 'this invitation was already accepted — there is nothing left to send'
        using errcode = '22023';
    end if;
    if v_row.expires_at <= now() then
      raise exception 'this invitation has expired — withdraw it and invite the address again'
        using errcode = '22023';
    end if;
    if v_row.send_count >= 5 then
      raise exception 'this invitation has been sent % times already — withdraw it and invite the address again',
        v_row.send_count using errcode = '22023';
    end if;
    if v_row.sent_at is not null and now() - v_row.sent_at < interval '60 seconds' then
      raise exception 'this invitation was sent less than a minute ago — wait a minute before sending it again'
        using errcode = '22023';
    end if;

    update public.invites
       set sent_at = case when p_ok then now() else v_row.sent_at end,
           send_count = v_row.send_count + 1,
           last_send_error = case when p_ok then '' else v_note end
     where id = v_row.id
     returning * into v_row;

    return jsonb_build_object('invite', to_jsonb(v_row), 'sent', p_ok, 'error', v_row.last_send_error);
  end $fn$;

  revoke all on function public.record_invite_delivery(uuid, boolean, text) from public, anon, authenticated;
  grant execute on function public.record_invite_delivery(uuid, boolean, text) to service_role;
  $sql43a$;

  insert into public.schema_migrations (version, name, app_version, summary)
  values (43, 'invitation-delivery', '1.62.0',
          'invites gains sent_at, send_count and last_send_error, written only by record_invite_delivery() — service_role only, refused for an accepted or expired invitation, capped at five attempts and one a minute. The mail itself is sent by the send-invite Edge Function, which holds the service key and calls Supabase Auth''s invite with the clinic''s own SMTP; the browser never sees a mail credential. "Sent" is now a fact the screen can show instead of a hope')
  on conflict (version) do nothing;

  update public.app_meta set schema_version = 43, applied_at = now(),
    notes = 'an invitation arrives: the owner presses Send, the send-invite function posts the mail through Supabase Auth, and the invitation records when it went, how many times and why the last attempt failed. The record is written by a service-role function, so the screen shows a delivery, not a button press. Copy-the-link stays as the fallback that always works'
   where schema_version < 43;
end $migration43$;

commit;

-- =====================================================================================================
-- §44 · AN ATTEMPT IS NOT A SEND (schema 44)
-- =====================================================================================================
-- Schema 43 counted *attempts* in `send_count` — the same column the five-send ceiling reads — so five
-- refusals from a mail server that was not configured yet used up an invitation that had never been delivered
-- to anybody. The sixth press said "this invitation has been sent 5 times already", which was false twice
-- over: nothing was sent, and the invitation was now permanently unsendable behind a message that lied.
--
-- The two facts were always different. A send is something that arrived; an attempt is something the clinic
-- tried. So they get their own columns, and the ceiling keeps meaning what it says:
--
--   send_count        confirmed deliveries        the five-send ceiling reads this
--   attempt_count     attempts, of any kind       what the screen shows when a clinic is stuck on a
--                                                 mail server, and what the one-a-minute spacing reads
--   last_attempt_at   when we last tried, either way
--
-- One backfill decision, stated because it is a judgement and not arithmetic: on schema 43 a row with a
-- `sent_at` had a count that mixed deliveries and failures, and there is no way to take the failures back out.
-- A row that was ever delivered is set to 1 ("at least one"), and a row that was never delivered is set to 0 —
-- which releases every invitation that a broken mailer had locked, correctly, because no address ever heard
-- from us on them. Neither number can overstate a delivery, which is the direction that matters.
do $migration44$
begin
  if public.app_schema_version() >= 44 then
    return;
  end if;

  execute $sql44a$
  alter table public.invites add column if not exists last_attempt_at timestamptz;
  alter table public.invites add column if not exists attempt_count integer not null default 0;

  comment on column public.invites.send_count is
    'confirmed deliveries — the five-send ceiling reads this and nothing else';
  comment on column public.invites.attempt_count is
    'attempts of any kind, delivered or refused — a broken mail server must not burn an invitation nobody received';
  comment on column public.invites.last_attempt_at is
    'the last attempt, delivered or refused; the one-a-minute spacing reads this';

  -- unconditional-update: this backfill is about every invitation that exists, once, at the moment schema 44
  -- lands — there is no predicate that would make it safer, and a row left out would keep a count that mixes
  -- deliveries with refusals, which is the thing this level exists to stop.
  update public.invites
     set attempt_count = greatest(attempt_count, coalesce(send_count, 0)),
         last_attempt_at = coalesce(last_attempt_at, sent_at),
         send_count = case when sent_at is null then 0 else 1 end;

  create or replace function public.record_invite_delivery(
    p_invite uuid,
    p_ok boolean,
    p_error text default ''
  ) returns jsonb language plpgsql security definer set search_path = public as $fn$
  declare
    v_row public.invites;
    v_note text := left(btrim(coalesce(p_error, '')), 300);
    v_last timestamptz;
  begin
    if p_invite is null then
      raise exception 'an invitation is required' using errcode = '22023';
    end if;

    select * into v_row from public.invites i where i.id = p_invite for update;
    if v_row.id is null then
      raise exception 'no such invitation' using errcode = 'P0002';
    end if;
    if v_row.accepted_at is not null then
      raise exception 'this invitation was already accepted — there is nothing left to send'
        using errcode = '22023';
    end if;
    if v_row.expires_at <= now() then
      raise exception 'this invitation has expired — withdraw it and invite the address again'
        using errcode = '22023';
    end if;
    if v_row.send_count >= 5 then
      raise exception 'this invitation has been delivered % times already — withdraw it and invite the address again',
        v_row.send_count using errcode = '22023';
    end if;

    -- Spacing is about attempts, not deliveries: hammering a mail server that keeps refusing is exactly the
    -- loop the limit exists to stop, and a refused attempt is the one that needs the pause most.
    v_last := coalesce(v_row.last_attempt_at, v_row.sent_at);
    if v_last is not null and now() - v_last < interval '60 seconds' then
      raise exception 'this invitation was attempted less than a minute ago — wait a minute and try again'
        using errcode = '22023';
    end if;

    update public.invites
       set sent_at = case when p_ok then now() else v_row.sent_at end,
           last_attempt_at = now(),
           send_count = case when p_ok then v_row.send_count + 1 else v_row.send_count end,
           attempt_count = v_row.attempt_count + 1,
           last_send_error = case when p_ok then '' else v_note end
     where id = v_row.id
     returning * into v_row;

    return jsonb_build_object('invite', to_jsonb(v_row), 'sent', p_ok, 'error', v_row.last_send_error);
  end $fn$;

  revoke all on function public.record_invite_delivery(uuid, boolean, text) from public, anon, authenticated;
  grant execute on function public.record_invite_delivery(uuid, boolean, text) to service_role;
  $sql44a$;

  insert into public.schema_migrations (version, name, app_version, summary)
  values (44, 'attempt-is-not-a-send', '1.64.0',
          'invites gains attempt_count and last_attempt_at. send_count now counts confirmed deliveries only, so the five-send ceiling can no longer be spent by a mail server that was never configured — a refused attempt increments attempt_count, records last_send_error, and leaves the invitation sendable. Spacing moved to last_attempt_at, so a refusing server is rate-limited too. Rows from schema 43 are backfilled to the only values that cannot overstate a delivery: 1 where a send was recorded, 0 where none ever was')
  on conflict (version) do nothing;

  update public.app_meta set schema_version = 44, applied_at = now(),
    notes = 'an attempt is not a send: a refused mail attempt is recorded, rate-limited and leaves the invitation usable, while the five-send ceiling counts deliveries the clinic actually made'
   where schema_version < 44;
end $migration44$;

commit;

-- =====================================================================================================
-- §45 · A TOKEN THE PATIENT CAN ASK FOR (schema 45)
-- =====================================================================================================
-- The queue number has been a desk action since schema 30: `issue_token_confirmed()` allocates from a
-- per-doctor, per-day counter under a lock, and one patient holds one number a day. A patient who books
-- online therefore knows their reference and their time, and nothing about their place in the queue until
-- they walk in and a person at the desk prints them a slip.
--
-- This adds the one narrow door the public page needs, and nothing wider:
--
--   public_booking_token(ref, last4, client) -> jsonb
--
-- * **It is the same series.** The number is `max(token_no) + 1` for that doctor and day, under the same
--   `pg_advisory_xact_lock(hashtext(doctor || day))` that the desk path takes, so a patient and a front desk
--   asking at the same moment cannot both be told T-07.
-- * **Today only.** A booking for next Tuesday has no place in today's queue and gets none: `not_today`.
--   This is the whole reason it is not folded into `public_book()` — a token handed out days early is a
--   number the clinic has to keep in order for days, and the queue is a today-shaped thing.
-- * **Idempotent.** Pressing the button twice returns the number the first press took (`already: true`).
--   A number is never re-issued, because a re-issued number is two people called for one consultation.
-- * **Gated the same way lookup is.** Reference plus the last four digits of the phone on the booking, or
--   `found: false` — the same answer a wrong guess gets, with the same hourly attempt budgets.
-- * **The licence still governs it.** A clinic that cannot write (lapsed, read-only) issues no numbers, so
--   the answer is `read_only` rather than a token the queue would then have to honour.
--
-- The refusals are values, not exceptions, because this is a public screen: `{found, token, status}` is
-- read by a page that has to say something useful in a language it controls.
do $migration45$
begin
  if public.app_schema_version() >= 45 then
    return;
  end if;

  execute $sql45a$
  create or replace function public.public_booking_token(
    p_ref text,
    p_last4 text,
    p_client text default null
  ) returns jsonb language plpgsql security definer set search_path = public as $fn$
  declare
    a public.appointments;
    c public.clinics;
    d public.staff;
    v_ref text := upper(btrim(coalesce(p_ref, '')));
    v_digits text := regexp_replace(coalesce(p_last4, ''), '[^0-9]', '', 'g');
    v_caller text := coalesce(nullif(btrim(coalesce(p_client, '')), ''), public.anon_caller_ip());
    v_no integer;
  begin
    -- Spent before the work, like lookup and cancel: a flood of malformed attempts costs its sender the same
    -- as real ones. Tighter than lookup, because this one writes.
    if public.anon_rate_hit('token:ref', v_ref, 10, 3600)
       or (v_caller <> '' and public.anon_rate_hit('token:caller', v_caller, 20, 3600))
       or (v_caller <> '' and public.anon_rate_hit('token:pair', v_ref || '|' || v_caller, 5, 3600)) then
      raise exception 'booking:slow' using errcode = 'P0001';
    end if;

    if char_length(v_digits) <> 4 or v_ref = '' then
      return jsonb_build_object('found', false);
    end if;

    select a2.* into a
      from public.appointments a2
      join public.patients p2 on p2.id = a2.patient_id
     where a2.booking_ref = v_ref
       and right(regexp_replace(coalesce(p2.phone, ''), '[^0-9]', '', 'g'), 4) = v_digits
     limit 1
       for update of a2;
    if not found then
      return jsonb_build_object('found', false);
    end if;

    select * into c from public.clinics where id = a.clinic_id;
    select * into d from public.staff where id = a.doctor_id;

    -- Everything the page needs to say who this number belongs to, whether or not one is issued.
    declare
      v_base jsonb := jsonb_build_object(
        'found', true,
        'ref', a.booking_ref,
        'iso', a.scheduled_on,
        'at', to_char(a.scheduled_at, 'HH24:MI'),
        'doctor', coalesce(d.full_name, 'the doctor'),
        'clinic', coalesce(c.name, 'the clinic'));
    begin
      if a.status = 'cancelled' then
        return v_base || jsonb_build_object('token', false, 'status', 'cancelled');
      end if;
      if a.scheduled_on <> current_date then
        return v_base || jsonb_build_object('token', false, 'status', 'not_today');
      end if;
      if not public.clinic_can_write(a.clinic_id) then
        return v_base || jsonb_build_object('token', false, 'status', 'read_only');
      end if;

      if a.token_no is not null then
        return v_base || jsonb_build_object('token', true, 'token_no', a.token_no, 'already', true);
      end if;

      -- The same lock the desk path takes, on the same key: two callers at one instant cannot both read
      -- max()+1 and both be told T-07. The arithmetic is `next_token_no()`'s own — that function is not called
      -- here because it authorises its caller as clinic staff, and the caller is a patient by design. The lock,
      -- not the function, is what makes the number safe.
      perform pg_advisory_xact_lock(hashtext(a.doctor_id::text || '|' || a.scheduled_on::text));
      select coalesce(max(token_no), 0) + 1 into v_no
        from public.appointments
       where doctor_id = a.doctor_id and scheduled_on = a.scheduled_on;

      update public.appointments
         set token_no = v_no, updated_at = now()
       where id = a.id;

      return v_base || jsonb_build_object('token', true, 'token_no', v_no, 'already', false);
    end;
  end $fn$;

  revoke all on function public.public_booking_token(text, text, text) from public;
  grant execute on function public.public_booking_token(text, text, text) to anon, authenticated;
  $sql45a$;

  insert into public.schema_migrations (version, name, app_version, summary)
  values (45, 'public-token', '1.65.0',
          'public_booking_token(ref, last4) hands the patient their place in today''s queue from the public booking page: the same per-doctor, per-day series the desk uses, taken under the same advisory lock, idempotent (a second press returns the number the first press took), today only, gated by reference plus the last four digits of the phone, rate-limited per reference, caller and pair, and refused for a clinic that cannot write. Nothing else is disclosed: no names of other patients, no queue contents')
  on conflict (version) do nothing;

  update public.app_meta set schema_version = 45, applied_at = now(),
    notes = 'a token the patient can ask for: today''s queue number, from the same series the desk hands out, claimed by the patient on the public page with their reference and the last four digits of their phone'
   where schema_version < 45;
end $migration45$;

commit;

-- =====================================================================================================
-- §46 · THE WAITING ROOM, WITHOUT THE NAMES (schema 46)
-- =====================================================================================================
-- The queue has had a waiting-room display since v1.29, and it lived on one screen: a modal on the
-- desk's Queue page, rendered from the workspace the desk already has in memory. Two things were
-- missing, and both are the same sentence — the room is not the desk's private view:
--
--   1. **A TV at reception had nothing to show.** The modal printed tokens as a 2rem list inside the
--      app's chrome, and said "refresh clinic data at the desk" because nothing kept it current.
--   2. **A patient at home had nothing to show either.** The public booking page could take a
--      booking and hand out a number, but not answer "how far behind is the doctor?" without a
--      phone call — which is the call the front desk spends its morning on.
--
-- This adds the one read they both need, and it is deliberately narrower than the desk's board:
--
--   public_waiting_board(p_slug text) -> jsonb
--
-- * **Numbers, and only numbers.** No patient id, no name, no phone, no reference, no reason, no
--   diagnosis, no consultation. A board is a public surface even when it is on the clinic's own TV:
--   a visitor reading it must not learn who else is in the building. The desk's board may show a
--   name; this one cannot, and the shape of the payload makes that a property of the database
--   rather than a promise from a component.
-- * **No way to book, join or change anything.** One `stable` function, `select` only, no writes,
--   granted to `anon`. There is nothing here to POST a token to.
-- * **Read-only clinics still answer.** A lapsed clinic cannot write, but its waiting room is a
--   fact its patients are already sitting in. The licence governs writes, not truth.
-- * **Rate-limited per slug and per caller**, because a public endpoint that counts patients is a
--   cheap thing to poll. A TV polling every twenty seconds is 180 an hour; the budget is 1200.
--
-- The same migration adds the rule the clinic asked for in the same breath: **one live appointment
-- per patient per day**.
--
--   appointments_one_per_day  (BEFORE INSERT OR UPDATE OF patient_id, scheduled_on)
--
-- * Token issuance has refused a second number for the same patient on the same day since §30
--   (`issue_token_confirmed` returns the existing row as `existing: true`). Appointments did not:
--   the desk could book a patient twice, and online booking only stopped a second booking *with the
--   same doctor*. One patient with two tokens is two places in a queue they occupy once — the exact
--   double-count a waiting room cannot survive.
-- * **Applied to new writes only.** A trigger cannot break historical rows: duplicates already in a
--   database keep working, and an update that does not move the patient or the day (marking a visit
--   completed, marking a no-show) never fires it. Cancelling is an update of `status`, so the
--   intended flow — cancel the wrong booking, then book the right one — still works in that order.
-- * **The operator keeps a way through.** The SQL editor and service-role scripts may set
--   `myclinic.repeat_visit` for a genuine same-day second visit (a physician and a physiotherapist,
--   say). A browser cannot: the setting is only honoured when `auth.uid()` is null, which no
--   signed-in caller is. A clinic that needs the exception asks; it cannot grant it to itself.
do $migration46$
begin
  if public.app_schema_version() >= 46 then
    return;
  end if;

  -- ------------------------------------------------------- 1. the waiting room, publicly
  create or replace function public.public_waiting_board(p_slug text)
  returns jsonb language plpgsql stable security definer set search_path = public as $fn$
  declare
    c public.clinics;
    doctors jsonb;
    totals_issued integer;
    totals_waiting integer;
    totals_serving integer;
    totals_done integer;
  begin
    select * into c from public.clinics where slug = lower(btrim(coalesce(p_slug, '')));
    if not found then
      return jsonb_build_object('found', false);
    end if;

    -- A clinic that has switched online booking off still has a waiting room; what it does not
    -- have is a public page. The board follows the page, so a poster with an old link keeps
    -- answering `found: false` rather than publishing a queue the clinic has taken down.
    if not c.booking_enabled then
      return jsonb_build_object('found', false, 'enabled', false);
    end if;

    if public.anon_rate_hit('board:slug', c.id::text, 1200, 3600)
       or public.anon_rate_hit('board:caller', public.anon_caller_ip(), 600, 3600) then
      raise exception 'board:slow' using errcode = '53400';
    end if;

    select coalesce(jsonb_agg(row ORDER BY row->>'name'), '[]'::jsonb) into doctors
      from (
        select jsonb_build_object(
          'id', s.id,
          'name', s.full_name,
          'specialty', coalesce(s.specialty, ''),
          'color', coalesce(s.color, ''),
          -- `in-consult` is the token in the room; `checked-in` is arrived and waiting;
          -- `booked` is not here yet and is counted, never listed.
          'serving', (select a.token_no from public.appointments a
                       where a.clinic_id = c.id and a.doctor_id = s.id
                         and a.scheduled_on = current_date and a.status = 'in-consult'
                         and a.token_no is not null order by a.token_no limit 1),
          'called', coalesce((select jsonb_agg(a.token_no order by a.token_no)
                                from public.appointments a
                               where a.clinic_id = c.id and a.doctor_id = s.id
                                 and a.scheduled_on = current_date and a.status = 'checked-in'
                                 and a.token_no is not null), '[]'::jsonb),
          'waiting', coalesce((select jsonb_agg(a.token_no order by a.token_no)
                                 from public.appointments a
                                where a.clinic_id = c.id and a.doctor_id = s.id
                                  and a.scheduled_on = current_date and a.status = 'booked'
                                  and a.token_no is not null), '[]'::jsonb),
          'done', (select count(*)::int from public.appointments a
                    where a.clinic_id = c.id and a.doctor_id = s.id
                      and a.scheduled_on = current_date and a.status = 'completed'
                      and a.token_no is not null),
          'issued', (select count(*)::int from public.appointments a
                      where a.clinic_id = c.id and a.doctor_id = s.id
                        and a.scheduled_on = current_date and a.token_no is not null
                        and coalesce(a.status, '') <> 'cancelled'),
          'not_arrived', (select count(*)::int from public.appointments a
                           where a.clinic_id = c.id and a.doctor_id = s.id
                             and a.scheduled_on = current_date and a.status = 'booked'
                             and a.token_no is not null)
        ) as row
          from public.staff s
         where s.clinic_id = c.id and s.active and s.role <> 'frontdesk'
      ) d;

    select coalesce(sum((r->>'issued')::int), 0),
           coalesce(sum(jsonb_array_length(r->'waiting')), 0),
           coalesce(sum(case when r->>'serving' is null then 0 else 1 end), 0),
           coalesce(sum((r->>'done')::int), 0)
      into totals_issued, totals_waiting, totals_serving, totals_done
      from jsonb_array_elements(doctors) r;

    return jsonb_build_object(
      'found', true,
      'clinic', jsonb_build_object('name', c.name, 'slug', c.slug),
      'board_date', current_date,
      'updated_at', now(),
      'totals', jsonb_build_object(
        'issued', totals_issued, 'waiting', totals_waiting,
        'serving', totals_serving, 'done', totals_done),
      'doctors', doctors);
  end $fn$;

  revoke all on function public.public_waiting_board(text) from public;
  grant execute on function public.public_waiting_board(text) to anon, authenticated;

  -- ------------------------------------------------------- 2. one live appointment per patient per day
  create or replace function public.appointment_one_per_day()
  returns trigger language plpgsql security definer set search_path = public as $fn$
  declare
    v_other public.appointments;
  begin
    -- A cancelled row is not a place in the queue, so it never blocks a booking.
    if coalesce(new.status, '') = 'cancelled' then
      return new;
    end if;
    if new.patient_id is null or new.scheduled_on is null then
      return new;
    end if;

    -- The operator's way through, for a genuine same-day second visit. Honoured only with no
    -- signed-in caller, so no browser — and no app screen — can set it.
    if lower(coalesce(current_setting('myclinic.repeat_visit', true), '')) = 'on' and auth.uid() is null then
      return new;
    end if;

    select * into v_other from public.appointments a
     where a.clinic_id = new.clinic_id
       and a.patient_id = new.patient_id
       and a.scheduled_on = new.scheduled_on
       and coalesce(a.status, '') <> 'cancelled'
       and (new.id is null or a.id is distinct from new.id)
     order by a.token_no nulls last, a.scheduled_at
     limit 1;

    if v_other.id is not null then
      raise exception 'one-visit-per-day: this patient already has % on % — cancel that booking before making another',
        case when v_other.token_no is null
             then 'an appointment at ' || to_char(v_other.scheduled_at, 'HH24:MI')
             else 'token ' || lpad(v_other.token_no::text, 2, '0') || ' at ' || to_char(v_other.scheduled_at, 'HH24:MI')
        end,
        to_char(new.scheduled_on, 'DD Mon')
        using errcode = '53400';
    end if;

    return new;
  end $fn$;

  drop trigger if exists appointments_one_per_day on public.appointments;
  -- Fires on a new row, and on an edit that moves the patient or the day. A status change — completed,
  -- no-show, cancelled, checked in — never fires it, which is what keeps a clinic's older duplicate
  -- rows editable and what makes "cancel, then book again" work in that order.
  create trigger appointments_one_per_day
    before insert or update of patient_id, scheduled_on on public.appointments
    for each row execute function public.appointment_one_per_day();

  -- ------------------------------------------------------- 3. the ledger
  insert into public.schema_migrations (version, name, app_version, summary)
  values (46, 'waiting-room', '1.67.0',
          'public_waiting_board(slug) publishes today''s queue as numbers and nothing else - now serving, waiting and done per doctor, no patient identity of any kind, read-only clinics included, rate-limited per slug and per caller - and appointments_one_per_day refuses a second live appointment for the same patient on the same day at the door, on new writes only, with an operator-only escape for a genuine second visit')
  on conflict (version) do nothing;

  update public.app_meta set schema_version = 46, applied_at = now(),
    notes = 'the waiting room, without the names: a public board of today''s tokens from a link, and one live appointment per patient per day'
   where schema_version < 46;
end $migration46$;

-- =====================================================================================================
-- §47 · THE BOUNDARY ASKS FOR THE FACTOR (schema 47)
-- =====================================================================================================
-- The app has required a second factor for clinic-wide money and identity since 1.72.0: presenting a code
-- moves the session from `aal1` to `aal2`, and `MfaGate` will not open the workspace for a seat that holds a
-- factor and has not presented it. All of that is React. The database asked for a password and a role, and
-- nothing else, so a password lifted from a phone — the one attack a second factor exists to stop — was
-- enough to POST to the four functions that take money or rewrite the clinic's identity:
--
--   record_payment · issue_invoice · void_invoice · save_clinic_settings
--
-- A token minted from a password is `aal1`. That is the whole of the check: the JWT carries the level the
-- session actually reached, so the boundary can ask the same question the screen asks, with the same answer.
--
-- Two decisions worth more than the code:
--
--   1. **The floor applies to accounts that have something to present.** A clinic that never enrolled must
--      not be locked out of its own till by an upgrade — `MFA_REQUIRED_ROLES` makes enrolment a nag for an
--      owner, not a wall. So `aal_ok()` answers true when the caller has no verified factor, and false only
--      when a factor exists and this session has not presented it. That is exactly the state the step-up
--      prompt is for, and the state a stolen password produces.
--   2. **A guard that cannot see is not a guard that refuses.** Reading `auth.mfa_factors` needs the auth
--      schema, which is not readable from every context this file runs in (the PGlite gate has a stub for
--      it; a locked-down project may not grant it). If that read fails, `aal_ok()` returns true and this
--      comment is the record of it: a clinic locked out of its own billing at 9 a.m. is a worse outcome than
--      a defence that does not fire, and it would fire on everybody rather than on an attacker.
--
-- **How the guard is added without copying four functions.** Each body moves behind a door: the existing
-- function is renamed `*_impl`, execute on it is revoked from every browser role, and a three-line wrapper
-- takes its place and its grants. The rename and the wrapper land in one transaction, so there is never a
-- moment where both names exist. The rule for whoever redefines one of these in a later block: **redefine
-- the impl, or keep calling `public.aal_ok()` in the wrapper** — a fresh body created under the public name
-- would quietly replace the door.
--
-- -----------------------------------------------------------------------------------------------------
-- The second half is a correction, and it is recorded as one. The calls in §24 keyed every per-caller budget
-- on `coalesce(p_client, caller_ip)` — and `p_client` is a value the caller types. One header the caller
-- chooses, rotated per request, reset the booking budget, the lookup budget and the cancel budget, so the
-- limits were advisory rather than enforced. `public_waiting_board` (§46) got it right by keying on the
-- platform header alone.
--
-- So each public door now spends a second budget keyed on `anon_caller_ip()`, which the caller does not
-- choose, and the device budget inside keeps counting as before. The IP budgets are deliberately generous —
-- a family on one connection, a clinic kiosk, a hospital's NAT egress — because they are the backstop, not
-- the primary limitership:
--
--   public_book            30 an hour per address   (device budget stays 6)
--   public_booking_lookup  60                          (30)
--   public_cancel_booking  40                          (20)
--   public_booking_token   60                          (20)
--
-- Honest about what this block did not fix: `anon_caller_ip()` at the time took the first hop of
-- `x-forwarded-for`, and whether the platform replaces that header or appends to it was a fact about the
-- proxy that could not be read from this repository. `docs/SECURITY-TESTS.md` §1 is the two-burst test that
-- settled it: the header passed through, so the address dimension was spoofable and the device budget plus
-- the per-clinic 40-an-hour cap were what remained. **§48 replaces that function** — this paragraph is kept
-- as the record of what 47 shipped, and the address budgets below needed no change to inherit the fix.
--
-- **Not in this block, on purpose.** `data:export` has no server RPC to guard: an export is row-level reads
-- the policies already scope. `save_staff` is `team:write`, which the client's step-up policy does not name,
-- so guarding it here would put the boundary ahead of the product decision rather than behind it.
do $migration47$
begin
  if public.app_schema_version() >= 47 then
    return;
  end if;

  -- ------------------------------------------------------- 1. does this session have the second factor?
  create or replace function public.aal_ok()
  returns boolean language plpgsql stable security definer set search_path = public as $fn$
  declare
    v_claims jsonb;
    v_uid uuid := auth.uid();
    v_aal text;
  begin
    -- No signed-in caller: the SQL editor, a scheduled job, a service-role script, a trigger. There is no
    -- browser to step up, and the operator already holds the database credentials.
    if v_uid is null then
      return true;
    end if;

    begin
      v_claims := nullif(current_setting('request.jwt.claims', true), '')::jsonb;
    exception when others then
      v_claims := null;
    end;
    v_aal := lower(coalesce(v_claims ->> 'aal', 'aal1'));
    if v_aal = 'aal2' then
      return true;
    end if;

    -- aal1 from here. The question is whether this account has a factor it failed to present.
    begin
      return not exists (
        select 1 from auth.mfa_factors f
         where f.user_id = v_uid and f.status = 'verified'
      );
    exception when insufficient_privilege or undefined_table then
      -- Unreadable rather than absent. Fail open, loudly, in this comment — see decision 2 above.
      return true;
    end;
  end $fn$;

  -- Internal. Only the wrappers below call it, as the owner.
  revoke all on function public.aal_ok() from public, anon, authenticated;

  -- --------------------------------------------------------- 2. the four doors, each behind a guard
  -- record_payment · the ledger
  alter function public.record_payment(uuid, jsonb) rename to record_payment_impl;
  create or replace function public.record_payment(p_request_id uuid, p_payment jsonb)
  returns jsonb language plpgsql security definer set search_path = public as $fn$
  begin
    if not public.aal_ok() then
      raise exception 'mfa:stepup' using errcode = '42501';
    end if;
    return public.record_payment_impl(p_request_id, p_payment);
  end $fn$;
  revoke all on function public.record_payment(uuid, jsonb) from public, anon;
  grant execute on function public.record_payment(uuid, jsonb) to authenticated;
  revoke all on function public.record_payment_impl(uuid, jsonb) from public, anon, authenticated;

  -- issue_invoice · the bill that leaves the building
  alter function public.issue_invoice(uuid, jsonb) rename to issue_invoice_impl;
  create or replace function public.issue_invoice(p_request_id uuid, p_issue jsonb)
  returns jsonb language plpgsql security definer set search_path = public as $fn$
  begin
    if not public.aal_ok() then
      raise exception 'mfa:stepup' using errcode = '42501';
    end if;
    return public.issue_invoice_impl(p_request_id, p_issue);
  end $fn$;
  revoke all on function public.issue_invoice(uuid, jsonb) from public, anon;
  grant execute on function public.issue_invoice(uuid, jsonb) to authenticated;
  revoke all on function public.issue_invoice_impl(uuid, jsonb) from public, anon, authenticated;

  -- void_invoice · the one write that can never be undone by writing again
  alter function public.void_invoice(uuid, jsonb) rename to void_invoice_impl;
  create or replace function public.void_invoice(p_request_id uuid, p_void jsonb)
  returns jsonb language plpgsql security definer set search_path = public as $fn$
  begin
    if not public.aal_ok() then
      raise exception 'mfa:stepup' using errcode = '42501';
    end if;
    return public.void_invoice_impl(p_request_id, p_void);
  end $fn$;
  revoke all on function public.void_invoice(uuid, jsonb) from public, anon;
  grant execute on function public.void_invoice(uuid, jsonb) to authenticated;
  revoke all on function public.void_invoice_impl(uuid, jsonb) from public, anon, authenticated;

  -- save_clinic_settings · the clinic's identity, its fees and its booking page
  alter function public.save_clinic_settings(uuid, jsonb) rename to save_clinic_settings_impl;
  create or replace function public.save_clinic_settings(p_request_id uuid, p_settings jsonb)
  returns jsonb language plpgsql security definer set search_path = public as $fn$
  begin
    if not public.aal_ok() then
      raise exception 'mfa:stepup' using errcode = '42501';
    end if;
    return public.save_clinic_settings_impl(p_request_id, p_settings);
  end $fn$;
  revoke all on function public.save_clinic_settings(uuid, jsonb) from public, anon;
  grant execute on function public.save_clinic_settings(uuid, jsonb) to authenticated;
  revoke all on function public.save_clinic_settings_impl(uuid, jsonb) from public, anon, authenticated;

  -- ------------------------------------------------- 3. the public doors, keyed on the address as well
  -- public_book · a booking is a row in somebody's day
  alter function public.public_book(text, uuid, date, time, text, text, text, uuid) rename to public_book_impl;
  create or replace function public.public_book(
    p_slug text,
    p_doctor uuid,
    p_date date,
    p_time time,
    p_name text,
    p_phone text,
    p_reason text default '',
    p_client uuid default null)
  returns jsonb language plpgsql security definer set search_path = public as $fn$
  declare
    v_ip text := public.anon_caller_ip();
  begin
    -- No header, no address dimension: an empty key would put every caller in one budget.
    if v_ip <> '' and public.anon_rate_hit('book:ip', v_ip, 30, 3600) then
      raise exception 'booking:slow' using errcode = 'P0001';
    end if;
    return public.public_book_impl(p_slug, p_doctor, p_date, p_time, p_name, p_phone, p_reason, p_client);
  end $fn$;
  revoke all on function public.public_book(text, uuid, date, time, text, text, text, uuid) from public, anon;
  grant execute on function public.public_book(text, uuid, date, time, text, text, text, uuid) to anon, authenticated;
  revoke all on function public.public_book_impl(text, uuid, date, time, text, text, text, uuid) from public, anon, authenticated;
  -- (the body keeps its own `book:caller` budget keyed on the device; that one is unchanged)

  -- public_booking_lookup · the read that answers "where is my appointment?"
  alter function public.public_booking_lookup(text, text, text) rename to public_booking_lookup_impl;
  create or replace function public.public_booking_lookup(p_ref text, p_last4 text, p_client text default null)
  returns jsonb language plpgsql security definer set search_path = public as $fn$
  declare
    v_ip text := public.anon_caller_ip();
  begin
    -- No header, no address dimension: an empty key would put every caller in one budget.
    if v_ip <> '' and public.anon_rate_hit('lookup:ip', v_ip, 60, 3600) then
      raise exception 'booking:slow' using errcode = 'P0001';
    end if;
    return public.public_booking_lookup_impl(p_ref, p_last4, p_client);
  end $fn$;
  revoke all on function public.public_booking_lookup(text, text, text) from public;
  grant execute on function public.public_booking_lookup(text, text, text) to anon, authenticated;
  revoke all on function public.public_booking_lookup_impl(text, text, text) from public, anon, authenticated;

  -- public_cancel_booking · destructive, once per patient
  alter function public.public_cancel_booking(text, text, text) rename to public_cancel_booking_impl;
  create or replace function public.public_cancel_booking(p_ref text, p_last4 text, p_client text default null)
  returns jsonb language plpgsql security definer set search_path = public as $fn$
  declare
    v_ip text := public.anon_caller_ip();
  begin
    -- No header, no address dimension: an empty key would put every caller in one budget.
    if v_ip <> '' and public.anon_rate_hit('cancel:ip', v_ip, 40, 3600) then
      raise exception 'booking:slow' using errcode = 'P0001';
    end if;
    return public.public_cancel_booking_impl(p_ref, p_last4, p_client);
  end $fn$;
  revoke all on function public.public_cancel_booking(text, text, text) from public;
  grant execute on function public.public_cancel_booking(text, text, text) to anon, authenticated;
  revoke all on function public.public_cancel_booking_impl(text, text, text) from public, anon, authenticated;

  -- public_booking_token · the number a patient asks for
  alter function public.public_booking_token(text, text, text) rename to public_booking_token_impl;
  create or replace function public.public_booking_token(p_ref text, p_last4 text, p_client text default null)
  returns jsonb language plpgsql security definer set search_path = public as $fn$
  declare
    v_ip text := public.anon_caller_ip();
  begin
    -- No header, no address dimension: an empty key would put every caller in one budget.
    if v_ip <> '' and public.anon_rate_hit('token:ip', v_ip, 60, 3600) then
      raise exception 'booking:slow' using errcode = 'P0001';
    end if;
    return public.public_booking_token_impl(p_ref, p_last4, p_client);
  end $fn$;
  revoke all on function public.public_booking_token(text, text, text) from public;
  grant execute on function public.public_booking_token(text, text, text) to anon, authenticated;
  revoke all on function public.public_booking_token_impl(text, text, text) from public, anon, authenticated;

  -- ------------------------------------------------- 5. pgcrypto lives in `extensions`, not `public`
  -- Found on the deployed project, not in a review: `select public_booking_lookup(...)` answered
  --   {"code":"42883", "message":"function digest(text, unknown) does not exist"}
  -- and that is not a missing extension. Supabase installs pgcrypto into the `extensions` schema, so
  -- `create extension if not exists pgcrypto` is a no-op there and an unqualified `digest()` inside a
  -- function whose `search_path` is only `public` cannot resolve. The same author already knew: the
  -- central migration `owner_email_hash()` sets `search_path = public, extensions` and its guard raises
  -- exactly this sentence. schema.sql never got the same treatment, so on a real project every public
  -- booking door that counts an attempt — book, lookup, token, cancel — and every new booking reference
  -- raised 42883 instead of answering. The local gate could not see it: it installs pgcrypto into
  -- `public`, which is the one layout where the bug is invisible.
  --
  -- Two functions, and `alter function` changes only the attribute, so a project already at 46 is fixed
  -- by this block without a body being copied. `extensions` is ignored where the schema does not exist,
  -- so the same file still applies to plain PostgreSQL.
  alter function public.anon_rate_hit(text, text, integer, integer, integer) set search_path = public, extensions;
  alter function public.new_booking_ref(text, integer) set search_path = public, extensions;
  -- The two the first pass missed, found by scanning the file for extension functions instead of fixing
  -- the one that was reported. `public_book` draws its reference inline, so it failed separately from
  -- `new_booking_ref`; `search_medicine_brands` calls `similarity()`, which is pg_trgm's, and a project
  -- where pg_trgm is already installed in `extensions` gets the typo-tolerant variant (the create is a
  -- silent no-op) and then cannot resolve it at call time. A doctor's drug search is not a place to
  -- discover that.
  alter function public.public_book(text, uuid, date, time, text, text, text, uuid) set search_path = public, extensions;
  alter function public.search_medicine_brands(text, integer) set search_path = public, extensions;

  do $layout$
  declare
    v_ref text;
  begin
    -- Say it here, at paste time, rather than at 9 a.m. in a waiting room. Both calls are cheap and
    -- neither writes anything a clinic can see: one counter row in the probe bucket, one unused ref.
    begin
      perform public.anon_rate_hit('layout:probe', 'pgcrypto', 1000000, 3600);
    exception when undefined_function then
      raise exception '§47: pgcrypto is not reachable from public/extensions — anon_rate_hit() cannot hash, and the public booking doors will fail. Install pgcrypto (Dashboard → Database → Extensions) and re-run this file.';
    end;
    select public.new_booking_ref('PROBE', 4) into v_ref;
    if v_ref is null or v_ref = '' then
      raise exception '§47: new_booking_ref() returned nothing — gen_random_bytes() is unreachable; booking references cannot be drawn.';
    end if;
    -- Drug search: only `undefined_function` means the typo-tolerant variant was installed and cannot see
    -- pg_trgm. A project without pg_trgm has the prefix-matching variant and never reaches this line.
    begin
      perform count(*) from public.search_medicine_brands('para', 1);
    exception when undefined_function then
      raise exception '§47: search_medicine_brands() cannot resolve similarity() — pg_trgm is installed somewhere the function cannot see. Install it (Dashboard → Database → Extensions) or drop it so the prefix variant is used, then re-run this file.';
    end;
  end
  $layout$;

  -- ------------------------------------------------------------ 4. the ledger and the version
  insert into public.schema_migrations (version, name, app_version, summary)
  values (47, 'mfa-at-the-boundary', '1.80.0',
          'aal_ok() reads the aal claim and refuses only when a verified factor exists and the session has not presented it; record_payment, issue_invoice, void_invoice and save_clinic_settings move behind *_impl doors that call it and answer mfa:stepup with 42501; the four public booking doors gain a second, address-keyed hourly budget in front of the device budget they already had, because p_client was a key the caller chose')
  on conflict (version) do nothing;

  update public.app_meta set schema_version = 47, applied_at = now(),
    notes = 'the boundary asks for the factor: the four money doors enforce the step-up the screens have asked for since 1.72.0, and the public booking doors count per address as well as per device'
   where schema_version < 47;
end $migration47$;

-- =============================================================================
-- §48 · THE CALLER DIMENSION IS A HOP, NOT A CLAIM
--
-- S-6, and the last open item of the tier-5 audit. §24 keyed every per-caller budget on the first
-- element of `x-forwarded-for`, which is a string the caller sends. The two-burst test in
-- docs/SECURITY-TESTS.md §1 measured what that was worth on the live project: twenty-five calls with
-- the header held still were refused at the limit, and twenty-five calls with the header rotated one
-- digit at a time were all allowed. The proxy passes the header through rather than replacing it, so
-- the first element was the caller's own choice and every per-caller budget in §24 — and the address
-- half of §47's, which calls this same function — was per-request in practice.
--
-- The replacement asks a smaller question: which value in this request did *the edge* write? Two
-- answers, in order of trust:
--
--   1. `cf-connecting-ip` — set by Cloudflare as the request enters, and replaced rather than
--      appended, so a caller who sends it has wasted their keystrokes.
--   2. The **last** element of `x-forwarded-for`. With a proxy in front, the tail is the hop that
--      proxy appended: a caller can prepend as many addresses as they like and cannot remove that
--      one. It is also correct when the proxy replaces the header outright, because then the tail is
--      the only element there is.
--
-- Both live in `request.headers`, which PostgREST fills from the request, so no deployment changes:
-- the same function name, the same signature, the same callers, and a project at 47 is fixed by this
-- block without the wrappers being redefined.
--
-- What it does not fix, and does not pretend to: a clinic whose patients share one network share one
-- address, so a busy front desk can reach the per-address ceiling on the public booking page. That
-- trade is deliberate — a shared bucket costs somebody a wait, a key the caller chooses costs nothing
-- at all — and the numbers stay generous because the clinic-wide 40-an-hour cap is the real ceiling on
-- a diary. A genuine IP-level limit still belongs at the edge.
--
-- It also does not make `p_client` trustworthy, and does not try: the device budgets inside the
-- booking doors are still keyed on a value the browser chooses. They are the *per-device* dimension
-- and they are paired with the address dimension precisely so that rotating either one alone no
-- longer resets anything.
-- =============================================================================
do $migration48$
begin
  if public.app_schema_version() >= 48 then
    raise notice 'schema 48 (caller dimension) already applied - skipping';
    return;
  end if;

  execute $sql48$
  create or replace function public.anon_caller_ip()
  returns text language plpgsql stable set search_path = public as $fn$
  declare
    v_headers jsonb;
    v_value text;
  begin
    begin
      v_headers := current_setting('request.headers', true)::jsonb;
    exception when others then
      -- A malformed or absent header blob is not worth raising on the public booking page; it just
      -- means the caller dimension is unavailable for this request.
      return '';
    end;
    if v_headers is null then
      return '';
    end if;

    -- 1. The edge's own header. Replaced on the way in, so a value here is the address the edge saw.
    v_value := nullif(btrim(coalesce(v_headers ->> 'cf-connecting-ip', '')), '');

    -- 2. Otherwise the hop the proxy appended: the last non-empty element, never the first.
    if v_value is null then
      select nullif(btrim(t.part), '') into v_value
        from unnest(string_to_array(coalesce(v_headers ->> 'x-forwarded-for', ''), ','))
             with ordinality as t(part, ord)
       where nullif(btrim(t.part), '') is not null
       order by t.ord desc
       limit 1;
    end if;

    if v_value is null then
      return '';
    end if;

    -- Keep only what an address can contain. Anything else in the header — a port, a bracketed IPv6,
    -- a quote, a word — is dropped rather than becoming part of a key nobody can reproduce.
    v_value := regexp_replace(v_value, '[^0-9a-fA-F:.]', '', 'g');
    if v_value = '' then
      return '';
    end if;
    return left(v_value, 64);
  end $fn$;

  -- Still internal: nothing outside these SECURITY DEFINER bodies may read it, and create-or-replace
  -- keeps the existing grants, so this line restates a fact rather than changing one.
  revoke all on function public.anon_caller_ip() from public, anon, authenticated;
  $sql48$;

  -- ------------------------------------------------------------ the ledger and the version
  insert into public.schema_migrations (version, name, app_version, summary)
  values (48, 'caller-dimension-is-a-hop', '1.83.0',
          'anon_caller_ip() reads cf-connecting-ip, or the last element of x-forwarded-for, instead of the first; the per-address budgets added in 47 and the per-caller budgets from 24 stop being keyed on a string the caller types, without any wrapper being redefined')
  on conflict (version) do nothing;

  update public.app_meta set schema_version = 48, applied_at = now(),
    notes = 'the caller dimension is a hop, not a claim: the address budgets read the header the edge writes, so rotating a spoofed x-forwarded-for no longer resets a public booking, lookup, token or cancel budget'
   where schema_version < 48;
end $migration48$;

commit;

-- =====================================================================================================
-- §49 · THE WAITING ROOM, FOR THE PATIENT IN IT (schema 49)
-- =====================================================================================================
-- §46 published the room to the wall: today's tokens, per doctor, as numbers. §45 gave a patient their own
-- number from the same series the desk uses. Neither answers the question the patient actually has, which is
-- "where is mine in all that?" — and the answer is not a new surface. It is four small things on top of the
-- two that exist.
--
--   1. TWO TIMESTAMPS. `called_at` and `completed_at`, on `appointments`.
--   2. ONE ARITHMETIC. `queue_position()`, the only place "how many are ahead of me" is decided.
--   3. TWO DOORS. `public_queue_claim(slug, phone, name)` — the one the clinic asked for — and
--      `public_queue_by_code(code)` for the link the front desk shares.
--   4. ONE EXTENSION. `public_booking_token` gains the same three numbers, so the patient who already
--      holds a reference and the last four digits gets the same card as everybody else.
--
-- -----------------------------------------------------------------------------------------------------
-- The arithmetic, decided once and written down, because it is the whole feature:
--
--   serving  the token in the room now — status `in-consult`, the lowest if a doctor has two
--   ahead    how many tokens are checked in (`checked-in`) and numbered below mine
--   next     the two lowest of those — the numbers that will be called next
--
-- **A token that is `booked` is not ahead of you.** It is a booking whose patient has not arrived; the board
-- already counts those separately as `not_arrived`, and if they were added to this number the count would be
-- inflated all morning by people who never come, and would fall as the desk marked them absent. Today's
-- `ahead` therefore means *people in the queue*, which is the number a patient can act on. The cost is that
-- `ahead` can be smaller than the difference between two token numbers, and the card shows the next two
-- numbers precisely so that a reader can see why.
--
-- **`next` is the next two to be called, not the two immediately before you.** With three ahead and a token
-- of 07, the card says `3 · 05 · 06`, which is true and useful; `03 · 05` would be a lie about what happens
-- next.
--
-- -----------------------------------------------------------------------------------------------------
-- **The timestamps are recorded now, although nothing reads them.** A wait estimate is the obvious reader and
-- the clinic has asked for it later, not now (`clinics.show_wait_estimate`, default off). The reason to add
-- the columns today anyway is that a pace cannot be back-filled: a clinic that switches the estimate on in
-- March would have no February to base it on. Two nullable columns cost nothing and are the only irreversible
-- part of this plan, so they land first and alone.
--
-- **Stamped by a trigger, not by the RPC.** The plan said `set_appointment_status` (§42). It is the only door
-- a desk uses, and adding two assignments to it means a migration that carries a copy of a hundred and fifty
-- lines to change two of them — which is how the two copies start to drift. `appointments_stamp_times` is one
-- copy of the rule, it catches every writer including a service-role script, and it can be executed in a test
-- without inventing a signed-in clinic. Recorded here as a deliberate deviation, not an oversight.
--
-- `called_at = coalesce(called_at, now())`: a token sent back out for a test and called again keeps the hour
-- it was first called, because that is when its wait ended. `completed_at` likewise records the first
-- completion. A no-show sets neither, and a cancelled token is not in a queue at all.
--
-- -----------------------------------------------------------------------------------------------------
-- **The weak door, and what it is allowed to say.** A mobile number and a name are both guessable; a phone
-- number is not a secret. The clinic asked for this way in, and four rules are what make it safe:
--
--   * today only, this clinic only, and only for a place that exists (`token_no is not null`);
--   * `{found: false}` is the answer for a wrong name, a phone with no booking, a cancelled booking and a
--     booking for another day alike — byte for byte the same object, so the door is not a directory of who is
--     in the clinic today;
--   * it returns the token, the position and nothing else: no doctor, no time, no name, no reference. A
--     successful guess therefore buys a number that is already on the TV in the waiting room;
--   * five attempts an hour per phone, twenty per address. `anon_rate_hit()` hashes the key into a slot, so a
--     phone number is never stored in the table, in the clear or otherwise.
--
-- The doctor is withheld on purpose, and it costs the tab nothing: the tab finds its own token in the public
-- board's numbers (`called[]`, `waiting[]`, `serving`), which is also *why* it can poll the board instead of
-- this door — see the paragraph after the code door.
--
-- **Neither new door takes the device key.** §47 and §48 established that `p_client` is a value the caller
-- chooses, so a budget keyed on it is a budget per request. The two keys that mean something are the phone and
-- the address, and those are the two budgets each new door spends.
--
-- -----------------------------------------------------------------------------------------------------
-- **The code door is the booking reference, not a new secret.** `booking_ref` is eight characters drawn from a
-- 28-character alphabet by `new_booking_ref()` (§23), it is already printed on the slip, and it is already in
-- the manage link. It is also globally unique, so it identifies one booking in one clinic without a slug —
-- which is what lets a patient open a link the front desk sent by WhatsApp or email and land in the right
-- queue. A patient who types the eight characters without the clinic prefix is understood too: the prefix is
-- derived from the clinic's name and is not the secret.
--
-- The code door says more than the weak one, and it may: doctor, time, clinic and the booking's own reference
-- are the patient's own booking, opened with a credential that is 28^8 wide.
--
-- -----------------------------------------------------------------------------------------------------
-- **Polling is the board, not the claim.** A claimed card has to stay current, and the obvious implementation —
-- call the claim every twenty seconds — would spend a five-an-hour budget in ninety seconds. So it does not:
-- the claim is opened once, and the tab then re-reads `public_waiting_board`, whose budget was set at 1200 an
-- hour per clinic for a television that polls every twenty seconds. The patient's own token number is the key
-- into that payload: the board already publishes `serving`, `called[]` and `waiting[]` per doctor, so the card
-- can recompute `ahead` and `next` from numbers it is allowed to have. `src/lib/waiting-board.mjs` is the one
-- function that does it, for the desk, the wall and now the tab.
--
-- **Read-only clinics still answer the claim.** The plan said a lapsed clinic refuses it, by analogy with §45's
-- token issuance. §45 issues a number, which is a write; this only reads one that already exists, and the
-- clinic's patients are sitting in its waiting room while the licence is lapsed (§46's own sentence: the
-- licence governs writes, not truth). One line moves it back if the clinic would rather refuse.
--
-- **Not in this block.** No estimate columns, no `show_wait_estimate`, no push, no subscription table. The first
-- is deferred and the rest belong to schema 50.
do $migration49$
begin
  if public.app_schema_version() >= 49 then
    return;
  end if;

  execute $sql49a$

  -- ------------------------------------------------ 1. when it was called, when it ended
  alter table public.appointments add column if not exists called_at timestamptz;
  alter table public.appointments add column if not exists completed_at timestamptz;

  comment on column public.appointments.called_at is
    'The first moment this token was called into the room (status in-consult). Stamped by appointments_stamp_times(), schema 49. Nothing reads it yet: it is recorded because a pace cannot be back-filled.';
  comment on column public.appointments.completed_at is
    'The first moment this token left the queue (status completed). Stamped by appointments_stamp_times(), schema 49, for the wait estimate the clinic has deferred.';

  create or replace function public.appointment_stamp_times()
  returns trigger language plpgsql security definer set search_path = public as $fn$
  begin
    if new.status is distinct from old.status then
      if new.status = 'in-consult' then
        -- A token sent back out for a test and called again keeps the hour it was first called.
        new.called_at := coalesce(old.called_at, now());
      elsif new.status = 'completed' then
        new.completed_at := coalesce(old.completed_at, now());
      end if;
    end if;
    return new;
  end $fn$;

  -- Trigger functions need no grant; none is given, and none is needed.
  revoke all on function public.appointment_stamp_times() from public, anon, authenticated;

  drop trigger if exists appointments_stamp_times on public.appointments;
  create trigger appointments_stamp_times
    before update of status on public.appointments
    for each row execute function public.appointment_stamp_times();

  -- ------------------------------------------------ 2. the arithmetic, in one place
  -- Called by the three doors below. Internal: revoked from every browser role, so the only way to reach it is
  -- through a door that has already spent its budget.
  create or replace function public.queue_position(
    p_clinic uuid,
    p_doctor uuid,
    p_day date,
    p_token integer)
  returns jsonb language sql stable security definer set search_path = public as $fn$
    select jsonb_build_object(
      'serving', (select a.token_no from public.appointments a
                   where a.clinic_id = p_clinic and a.doctor_id = p_doctor
                     and a.scheduled_on = p_day and a.status = 'in-consult'
                     and a.token_no is not null
                   order by a.token_no limit 1),
      'ahead', (select count(*)::int from public.appointments a
                 where a.clinic_id = p_clinic and a.doctor_id = p_doctor
                   and a.scheduled_on = p_day and a.status = 'checked-in'
                   and a.token_no is not null and p_token is not null
                   and a.token_no < p_token),
      'next', coalesce((select jsonb_agg(x.token_no order by x.token_no)
                          from (select a.token_no from public.appointments a
                                 where a.clinic_id = p_clinic and a.doctor_id = p_doctor
                                   and a.scheduled_on = p_day and a.status = 'checked-in'
                                   and a.token_no is not null and p_token is not null
                                   and a.token_no < p_token
                                 order by a.token_no limit 2) x), '[]'::jsonb));
  $fn$;

  revoke all on function public.queue_position(uuid, uuid, date, integer) from public, anon, authenticated;

  -- ------------------------------------------------ 2b. the board, publishing the whole room
  -- §46 printed **one** token in the room: `order by token_no limit 1`. The room holds two
  -- (`queue_room_limit`, §42), so a doctor with two patients in it had a board that silently dropped
  -- one of them — and the patient's own tab, which finds itself in these numbers, was told "you have
  -- not checked in yet" while sitting in the room being called. Found by rendering the card, not by
  -- reading the function.
  --
  -- `serving` keeps its meaning (the first in the room) because the wall's biggest number is one
  -- number. `in_room` is the whole room, numbers only, in order. Nothing else changes: same budgets,
  -- same refusals, same `found: false` for an unknown link or a clinic that has switched its page
  -- off, and still no name, phone, reference or reason anywhere in the payload.
  create or replace function public.public_waiting_board(p_slug text)
  returns jsonb language plpgsql stable security definer set search_path = public as $fn$
  declare
    c public.clinics;
    doctors jsonb;
    totals_issued integer;
    totals_waiting integer;
    totals_serving integer;
    totals_done integer;
  begin
    select * into c from public.clinics where slug = lower(btrim(coalesce(p_slug, '')));
    if not found then
      return jsonb_build_object('found', false);
    end if;

    if not c.booking_enabled then
      return jsonb_build_object('found', false, 'enabled', false);
    end if;

    if public.anon_rate_hit('board:slug', c.id::text, 1200, 3600)
       or public.anon_rate_hit('board:caller', public.anon_caller_ip(), 600, 3600) then
      raise exception 'board:slow' using errcode = '53400';
    end if;

    select coalesce(jsonb_agg(row ORDER BY row->>'name'), '[]'::jsonb) into doctors
      from (
        select jsonb_build_object(
          'id', s.id,
          'name', s.full_name,
          'specialty', coalesce(s.specialty, ''),
          'color', coalesce(s.color, ''),
          'serving', (select a.token_no from public.appointments a
                       where a.clinic_id = c.id and a.doctor_id = s.id
                         and a.scheduled_on = current_date and a.status = 'in-consult'
                         and a.token_no is not null order by a.token_no limit 1),
          -- The room holds two, so the board publishes up to two. One number for the wall's largest
          -- type, and the whole room for anything that has to find itself in it.
          'in_room', coalesce((select jsonb_agg(a.token_no order by a.token_no)
                                from public.appointments a
                               where a.clinic_id = c.id and a.doctor_id = s.id
                                 and a.scheduled_on = current_date and a.status = 'in-consult'
                                 and a.token_no is not null), '[]'::jsonb),
          'called', coalesce((select jsonb_agg(a.token_no order by a.token_no)
                                from public.appointments a
                               where a.clinic_id = c.id and a.doctor_id = s.id
                                 and a.scheduled_on = current_date and a.status = 'checked-in'
                                 and a.token_no is not null), '[]'::jsonb),
          'waiting', coalesce((select jsonb_agg(a.token_no order by a.token_no)
                                 from public.appointments a
                                where a.clinic_id = c.id and a.doctor_id = s.id
                                  and a.scheduled_on = current_date and a.status = 'booked'
                                  and a.token_no is not null), '[]'::jsonb),
          'done', (select count(*)::int from public.appointments a
                    where a.clinic_id = c.id and a.doctor_id = s.id
                      and a.scheduled_on = current_date and a.status = 'completed'
                      and a.token_no is not null),
          'issued', (select count(*)::int from public.appointments a
                      where a.clinic_id = c.id and a.doctor_id = s.id
                        and a.scheduled_on = current_date and a.token_no is not null
                        and coalesce(a.status, '') <> 'cancelled'),
          'not_arrived', (select count(*)::int from public.appointments a
                           where a.clinic_id = c.id and a.doctor_id = s.id
                             and a.scheduled_on = current_date and a.status = 'booked'
                             and a.token_no is not null)
        ) as row
          from public.staff s
         where s.clinic_id = c.id and s.active and s.role <> 'frontdesk'
      ) d;

    select coalesce(sum((r->>'issued')::int), 0),
           coalesce(sum(jsonb_array_length(r->'waiting')), 0),
           coalesce(sum(jsonb_array_length(r->'in_room')), 0),
           coalesce(sum((r->>'done')::int), 0)
      into totals_issued, totals_waiting, totals_serving, totals_done
      from jsonb_array_elements(doctors) r;

    return jsonb_build_object(
      'found', true,
      'clinic', jsonb_build_object('name', c.name, 'slug', c.slug),
      'board_date', current_date,
      'updated_at', now(),
      'totals', jsonb_build_object(
        'issued', totals_issued, 'waiting', totals_waiting,
        'serving', totals_serving, 'done', totals_done),
      'doctors', doctors);
  end $fn$;

  -- create-or-replace keeps the grants, and they are restated anyway so a fresh paste is explicit.
  revoke all on function public.public_waiting_board(text) from public;
  grant execute on function public.public_waiting_board(text) to anon, authenticated;

  -- ------------------------------------------------ 3. the wide door: the code the desk shares
  create or replace function public.public_queue_by_code(p_code text)
  returns jsonb language plpgsql security definer set search_path = public as $fn$
  declare
    a public.appointments;
    c public.clinics;
    d public.staff;
    v_code text := upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9-]', '', 'g'));
    v_caller text := public.anon_caller_ip();
    v_base jsonb;
    v_empty jsonb := jsonb_build_object('token_no', null, 'serving', null, 'ahead', 0, 'next', '[]'::jsonb);
  begin
    -- Spent before the work, like every other public door: a flood of malformed attempts costs its sender what
    -- real ones cost. Wide enough for a patient who mistypes a character twice.
    if public.anon_rate_hit('code:ref', v_code, 10, 3600)
       or (v_caller <> '' and public.anon_rate_hit('code:caller', v_caller, 20, 3600)) then
      raise exception 'booking:slow' using errcode = 'P0001';
    end if;

    -- Shorter than the eight characters a reference carries: nothing to look up, and nothing to learn.
    if char_length(v_code) < 8 then
      return jsonb_build_object('found', false);
    end if;

    -- With the clinic prefix, or just the eight characters the desk wrote down. `booking_ref` is globally
    -- unique (§23), so this identifies one booking without a slug.
    select a2.* into a
      from public.appointments a2
     where a2.booking_ref = v_code
        or (position('-' in v_code) = 0 and split_part(a2.booking_ref, '-', 2) = v_code)
     limit 1;
    if a.id is null then
      return jsonb_build_object('found', false);
    end if;

    select * into c from public.clinics where id = a.clinic_id;
    -- The board follows the page (§46): a clinic that has taken its public page down answers nothing here.
    if c.id is null or not c.booking_enabled then
      return jsonb_build_object('found', false);
    end if;
    select * into d from public.staff where id = a.doctor_id;

    -- The patient's own booking, opened with a credential 28^8 wide: name, time and clinic are theirs to see.
    v_base := jsonb_build_object(
      'found', true,
      'ref', a.booking_ref,
      'slug', c.slug,
      'clinic', coalesce(c.name, 'the clinic'),
      'doctor', coalesce(d.full_name, 'the doctor'),
      'iso', a.scheduled_on,
      'at', to_char(a.scheduled_at, 'HH24:MI'));

    if a.status = 'cancelled' then
      return v_base || v_empty || jsonb_build_object('status', 'cancelled');
    end if;
    if a.scheduled_on <> current_date then
      return v_base || v_empty || jsonb_build_object('status', 'not_today');
    end if;
    if a.token_no is null then
      -- Booked, and the desk has not handed out a number: nothing to be positioned against yet.
      return v_base || v_empty || jsonb_build_object('status', coalesce(a.status, 'booked'));
    end if;

    return v_base || jsonb_build_object('status', a.status, 'token_no', a.token_no)
           || public.queue_position(a.clinic_id, a.doctor_id, a.scheduled_on, a.token_no);
  end $fn$;

  revoke all on function public.public_queue_by_code(text) from public;
  grant execute on function public.public_queue_by_code(text) to anon, authenticated;

  -- ------------------------------------------------ 4. the narrow door: a phone number and a name
  create or replace function public.public_queue_claim(p_slug text, p_phone text, p_name text)
  returns jsonb language plpgsql security definer set search_path = public as $fn$
  declare
    a public.appointments;
    c public.clinics;
    v_digits text := right(regexp_replace(coalesce(p_phone, ''), '[^0-9]', '', 'g'), 10);
    v_name text := lower(regexp_replace(btrim(coalesce(p_name, '')), '\s+', ' ', 'g'));
    v_caller text := public.anon_caller_ip();
  begin
    -- The phone is the key the clinic asked to be keyed on, and it is hashed into a counter slot rather than
    -- stored. Five an hour is enough for a claim, a second look, and three typos.
    if public.anon_rate_hit('claim:phone', v_digits, 5, 3600)
       or (v_caller <> '' and public.anon_rate_hit('claim:caller', v_caller, 20, 3600)) then
      raise exception 'booking:slow' using errcode = 'P0001';
    end if;

    if char_length(v_digits) <> 10 or v_name = '' then
      return jsonb_build_object('found', false);
    end if;

    select * into c from public.clinics where slug = lower(btrim(coalesce(p_slug, '')));
    if c.id is null or not c.booking_enabled then
      return jsonb_build_object('found', false);
    end if;

    -- One live place for this patient today, and the name has to match as booked — trimmed and case folded,
    -- not phonetically, not by prefix. A patient whose booking has no number yet is not in the queue, so there
    -- is nothing to answer and the door says so in the same words it uses for everything else.
    select a2.* into a
      from public.appointments a2
      join public.patients p2 on p2.id = a2.patient_id
     where a2.clinic_id = c.id
       and a2.scheduled_on = current_date
       and coalesce(a2.status, '') <> 'cancelled'
       and a2.token_no is not null
       and right(regexp_replace(coalesce(p2.phone, ''), '[^0-9]', '', 'g'), 10) = v_digits
       and lower(regexp_replace(btrim(coalesce(p2.full_name, '')), '\s+', ' ', 'g')) = v_name
     order by a2.token_no
     limit 1;

    if a.id is null then
      return jsonb_build_object('found', false);
    end if;

    -- The token and the position. Not the doctor, not the time, not the name, not the reason.
    return jsonb_build_object('found', true, 'token_no', a.token_no, 'status', a.status)
           || public.queue_position(a.clinic_id, a.doctor_id, a.scheduled_on, a.token_no);
  end $fn$;

  revoke all on function public.public_queue_claim(text, text, text) from public;
  grant execute on function public.public_queue_claim(text, text, text) to anon, authenticated;

  -- ------------------------------------------------ 5. the existing door, with the same three numbers
  -- §45's own body, carried forward with one addition: the position for a token that exists. Everything above
  -- it — the budgets, the lock, the series, the refusals — is unchanged, and the §47 wrapper still calls this
  -- body, so the address budget in front of it is still the address budget in front of it.
  create or replace function public.public_booking_token_impl(
    p_ref text,
    p_last4 text,
    p_client text default null
  ) returns jsonb language plpgsql security definer set search_path = public as $fn$
  declare
    a public.appointments;
    c public.clinics;
    d public.staff;
    v_ref text := upper(btrim(coalesce(p_ref, '')));
    v_digits text := regexp_replace(coalesce(p_last4, ''), '[^0-9]', '', 'g');
    v_caller text := coalesce(nullif(btrim(coalesce(p_client, '')), ''), public.anon_caller_ip());
    v_no integer;
  begin
    if public.anon_rate_hit('token:ref', v_ref, 10, 3600)
       or (v_caller <> '' and public.anon_rate_hit('token:caller', v_caller, 20, 3600))
       or (v_caller <> '' and public.anon_rate_hit('token:pair', v_ref || '|' || v_caller, 5, 3600)) then
      raise exception 'booking:slow' using errcode = 'P0001';
    end if;

    if char_length(v_digits) <> 4 or v_ref = '' then
      return jsonb_build_object('found', false);
    end if;

    select a2.* into a
      from public.appointments a2
      join public.patients p2 on p2.id = a2.patient_id
     where a2.booking_ref = v_ref
       and right(regexp_replace(coalesce(p2.phone, ''), '[^0-9]', '', 'g'), 4) = v_digits
     limit 1
       for update of a2;
    if not found then
      return jsonb_build_object('found', false);
    end if;

    select * into c from public.clinics where id = a.clinic_id;
    select * into d from public.staff where id = a.doctor_id;

    declare
      v_base jsonb := jsonb_build_object(
        'found', true,
        'ref', a.booking_ref,
        'iso', a.scheduled_on,
        'at', to_char(a.scheduled_at, 'HH24:MI'),
        'doctor', coalesce(d.full_name, 'the doctor'),
        'clinic', coalesce(c.name, 'the clinic'));
    begin
      if a.status = 'cancelled' then
        return v_base || jsonb_build_object('token', false, 'status', 'cancelled');
      end if;
      if a.scheduled_on <> current_date then
        return v_base || jsonb_build_object('token', false, 'status', 'not_today');
      end if;
      if not public.clinic_can_write(a.clinic_id) then
        return v_base || jsonb_build_object('token', false, 'status', 'read_only');
      end if;

      if a.token_no is not null then
        return v_base || jsonb_build_object('token', true, 'token_no', a.token_no, 'already', true)
               || public.queue_position(a.clinic_id, a.doctor_id, a.scheduled_on, a.token_no);
      end if;

      perform pg_advisory_xact_lock(hashtext(a.doctor_id::text || '|' || a.scheduled_on::text));
      select coalesce(max(token_no), 0) + 1 into v_no
        from public.appointments
       where doctor_id = a.doctor_id and scheduled_on = a.scheduled_on;

      update public.appointments
         set token_no = v_no, updated_at = now()
       where id = a.id;

      return v_base || jsonb_build_object('token', true, 'token_no', v_no, 'already', false)
             || public.queue_position(a.clinic_id, a.doctor_id, a.scheduled_on, v_no);
    end;
  end $fn$;

  revoke all on function public.public_booking_token_impl(text, text, text) from public, anon, authenticated;
  $sql49a$;

  -- ------------------------------------------------------------ the ledger and the version
  insert into public.schema_migrations (version, name, app_version, summary)
  values (49, 'waiting-room-claim', '1.85.0',
          'the waiting room, for the patient in it: called_at and completed_at are stamped by a trigger on every status change so a wait estimate can be measured later; queue_position() decides serving, ahead and next in one place; public_queue_claim(slug, phone, name) opens the narrow door that returns the token and the position and nothing else - no doctor, no time, no name - with five attempts an hour per phone and twenty per address and one identical refusal for every failure; public_queue_by_code(code) opens the wide door with the booking reference the front desk already shares; public_booking_token returns the same three numbers; read-only clinics still answer, because a claim reads a number that already exists')
  on conflict (version) do nothing;

  update public.app_meta set schema_version = 49, applied_at = now(),
    notes = 'the waiting room, for the patient in it: two timestamps recorded now for an estimate that comes later, one arithmetic for serving, ahead and next, a narrow door on a phone number and a name, a wide door on the code the desk shares — and numbers only, as before'
   where schema_version < 49;
end $migration49$;

-- =====================================================================================================
-- §50 · THE PING, FIRED BY THE CALL (schema 50)
-- =====================================================================================================
-- True Web Push, fired by the call. No `pg_cron`, no scheduled job, no per-minute scan: a scheduler
-- would have to *discover* that a token was called 1,440 times a day, and the app already knows,
-- because the call is a button. So the intent is written in the same transaction that writes the
-- call, and the desk's own request sends it. Pending work only exists while staff are in the app,
-- which is exactly when it can be drained.
--
-- Two tables and four functions. Nothing here is reachable from a browser: RLS on with no
-- policies at all, and no execute grant to `anon` or `authenticated`. The only caller is the
-- `waiting-push` Edge Function, which holds the service key and the VAPID private key.
-- =====================================================================================================
do $migration50$
begin
  if public.app_schema_version() >= 50 then
    return;
  end if;

  -- ------------------------------------------------------------ 1. one subscription per device
  -- The endpoint is a device identifier, so this table is not a patient record and must not become
  -- one: it holds no name, no phone and no reason, and it dies with the booking (`on delete cascade`)
  -- and with the booking's day (retired lazily by the drain — that is the whole of the "cleanup job").
  create table if not exists public.push_subscriptions (
    endpoint text primary key,
    appointment_id uuid not null references public.appointments(id) on delete cascade,
    clinic_id uuid not null references public.clinics(id) on delete cascade,
    p256dh text not null,
    auth text not null,
    user_agent text not null default '',
    expires_on date not null,
    active boolean not null default true,
    created_at timestamptz not null default now(),
    last_seen_at timestamptz not null default now(),
    constraint push_subscriptions_endpoint_shape check (char_length(endpoint) between 16 and 2048),
    constraint push_subscriptions_keys_present check (char_length(p256dh) between 16 and 512 and char_length(auth) between 8 and 256)
  );
  create index if not exists push_subscriptions_appointment_idx on public.push_subscriptions (appointment_id);
  create index if not exists push_subscriptions_expiry_idx on public.push_subscriptions (expires_on);
  create index if not exists push_subscriptions_live_idx on public.push_subscriptions (appointment_id) where active;

  -- ------------------------------------------------------------ 2. the intent, written by the call
  -- `unique (appointment_id, kind, day)` is the whole "fire once" rule: a token that sits in the room
  -- is called once, and the desk pressing the button twice writes the same row twice-over. A token
  -- sent back out for a test and called again does not ping a second time either — that patient is
  -- already in the building and already knows their number.
  create table if not exists public.push_outbox (
    id uuid primary key default gen_random_uuid(),
    appointment_id uuid not null references public.appointments(id) on delete cascade,
    clinic_id uuid not null references public.clinics(id) on delete cascade,
    kind text not null default 'called',
    day date not null,
    token_no integer,
    created_at timestamptz not null default now(),
    sent_at timestamptz,
    attempts integer not null default 0,
    last_error text,
    constraint push_outbox_kind_known check (kind in ('called')),
    constraint push_outbox_once_per_call unique (appointment_id, kind, day)
  );
  create index if not exists push_outbox_pending_idx on public.push_outbox (clinic_id, day) where sent_at is null;

  alter table public.push_subscriptions enable row level security;
  alter table public.push_outbox enable row level security;
  -- No policies, deliberately. A policy is a grant to somebody; these two tables are reachable by
  -- the owner and the service role only, and by nothing that holds a browser key.
  revoke all on public.push_subscriptions from public, anon, authenticated;
  revoke all on public.push_outbox from public, anon, authenticated;
  grant select, insert, update, delete on public.push_subscriptions to service_role;
  grant select, insert, update, delete on public.push_outbox to service_role;

  -- ------------------------------------------------------------ 3. the call is the trigger
  -- A trigger rather than a line inside `set_appointment_status`: one copy of the rule, it catches
  -- every writer (the desk, a service-role script, a future door), and it is testable without
  -- inventing a signed-in clinic — the same reasoning §49 used for the two timestamps.
  create or replace function public.appointment_queue_ping()
  returns trigger language plpgsql security definer set search_path = public as $fn$
  begin
    if new.status = 'in-consult' and new.status is distinct from old.status then
      insert into public.push_outbox (appointment_id, clinic_id, kind, day, token_no)
      values (new.id, new.clinic_id, 'called', new.scheduled_on, new.token_no)
      on conflict (appointment_id, kind, day) do nothing;
    end if;
    return new;
  end $fn$;

  revoke all on function public.appointment_queue_ping() from public, anon, authenticated;

  drop trigger if exists appointments_queue_ping on public.appointments;
  create trigger appointments_queue_ping
    after update of status on public.appointments
    for each row execute function public.appointment_queue_ping();

  -- ------------------------------------------------------------ 4. the subscription, proved by the code
  -- A subscription is attached to a *token*, and the only proof of a token the patient has is the
  -- booking reference the desk shares (or its last eight characters, §23), exactly as the waiting
  -- room's wide door. So a subscription cannot be attached to somebody else's number by guessing a
  -- device endpoint.
  create or replace function public.push_subscribe(
    p_code text,
    p_endpoint text,
    p_p256dh text,
    p_auth text,
    p_ua text default '')
  returns jsonb language plpgsql security definer set search_path = public as $fn$
  declare
    a public.appointments;
    c public.clinics;
    v_code text := upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9-]', '', 'g'));
    v_endpoint text := btrim(coalesce(p_endpoint, ''));
  begin
    if char_length(v_code) < 8 or char_length(v_endpoint) < 16 then
      return jsonb_build_object('found', false);
    end if;

    select a2.* into a
      from public.appointments a2
     where a2.booking_ref = v_code
        or (position('-' in v_code) = 0 and split_part(a2.booking_ref, '-', 2) = v_code)
     limit 1;
    if a.id is null then
      return jsonb_build_object('found', false);
    end if;

    select * into c from public.clinics where id = a.clinic_id;
    if c.id is null or not c.booking_enabled then
      return jsonb_build_object('found', false);
    end if;

    -- Today's number, and only today's: a subscription that outlives its booking day would be a
    -- device on a list, which is the thing this table is built not to be.
    if a.scheduled_on <> current_date or a.token_no is null or a.status = 'cancelled' then
      return jsonb_build_object('found', false);
    end if;

    insert into public.push_subscriptions as s
      (endpoint, appointment_id, clinic_id, p256dh, auth, user_agent, expires_on)
    values (v_endpoint, a.id, a.clinic_id, p_p256dh, p_auth, left(coalesce(p_ua, ''), 200), a.scheduled_on)
    on conflict (endpoint) do update
      set appointment_id = excluded.appointment_id,
          clinic_id = excluded.clinic_id,
          p256dh = excluded.p256dh,
          auth = excluded.auth,
          user_agent = excluded.user_agent,
          expires_on = excluded.expires_on,
          active = true,
          last_seen_at = now();

    return jsonb_build_object('found', true, 'token_no', a.token_no);
  end $fn$;

  create or replace function public.push_unsubscribe(p_code text, p_endpoint text)
  returns jsonb language plpgsql security definer set search_path = public as $fn$
  declare
    a public.appointments;
    v_code text := upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9-]', '', 'g'));
    v_endpoint text := btrim(coalesce(p_endpoint, ''));
    v_retired integer;
  begin
    if char_length(v_code) < 8 or v_endpoint = '' then
      return jsonb_build_object('found', false);
    end if;
    select a2.* into a
      from public.appointments a2
     where a2.booking_ref = v_code
        or (position('-' in v_code) = 0 and split_part(a2.booking_ref, '-', 2) = v_code)
     limit 1;
    if a.id is null then
      return jsonb_build_object('found', false);
    end if;
    update public.push_subscriptions s
       set active = false, last_seen_at = now()
     where s.endpoint = v_endpoint and s.appointment_id = a.id and s.active;
    get diagnostics v_retired = row_count;
    return jsonb_build_object('found', true, 'removed', v_retired);
  end $fn$;

  -- ------------------------------------------------------------ 5. the drain — everything the sender asks for, and nothing else
  -- Claimed with `for update skip locked`, so two desks calling at the same second cannot both send
  -- one patient's ping. The payload carries a token number and a slug, which is all a lock screen
  -- may show: if a notification is seen by the wrong person it says a number, not a name.
  --
  -- Retired inline, in the same call: an expired subscription goes inactive, and so does one the push
  -- service has told us is dead. That is the entire cleanup story, and it costs a line rather than a job.
  create or replace function public.push_drain(p_clinic uuid, p_limit integer default 20)
  returns jsonb language plpgsql security definer set search_path = public as $fn$
  declare
    v_limit integer := greatest(1, least(coalesce(p_limit, 20), 50));
    jobs jsonb;
  begin
    if p_clinic is null then
      return jsonb_build_object('jobs', '[]'::jsonb);
    end if;

    -- The cleanup, as an UPDATE: this repository's schema never issues a DELETE, so a dead
    -- subscription is retired (`active = false`) rather than removed. The row is then a record of a
    -- device that asked once — no name, no phone, nothing about a person — and the index above keeps
    -- the live set small.
    update public.push_subscriptions s
       set active = false, last_seen_at = now()
     where s.active and s.expires_on < current_date;

    with claimed as (
      select o.id
        from public.push_outbox o
       where o.clinic_id = p_clinic
         and o.sent_at is null
         and o.attempts < 5
       order by o.created_at
       limit v_limit
       for update skip locked
    ), touched as (
      update public.push_outbox o
         set attempts = o.attempts + 1
        from claimed c
       where o.id = c.id
      returning o.*
    )
    select coalesce(jsonb_agg(jsonb_build_object(
             'outbox', t.id,
             'appointment', t.appointment_id,
             'token_no', t.token_no,
             'payload', jsonb_build_object(
               'kind', t.kind,
               'token', lpad(coalesce(t.token_no, 0)::text, 2, '0'),
               'slug', cl.slug),
             'subscriptions', coalesce((
               select jsonb_agg(jsonb_build_object('endpoint', s.endpoint, 'p256dh', s.p256dh, 'auth', s.auth))
                 from public.push_subscriptions s
                where s.appointment_id = t.appointment_id and s.active), '[]'::jsonb)
           ) order by t.created_at), '[]'::jsonb)
      into jobs
      from touched t join public.clinics cl on cl.id = t.clinic_id;

    return jsonb_build_object('jobs', jobs);
  end $fn$;

  create or replace function public.push_mark_sent(
    p_outbox uuid,
    p_dead text[] default '{}',
    p_error text default null)
  returns void language plpgsql security definer set search_path = public as $fn$
  begin
    update public.push_outbox o
       set sent_at = now(), last_error = left(coalesce(p_error, ''), 400)
     where o.id = p_outbox;

    -- 404 and 410 are the push service saying this device is gone; the sender passes those back and
    -- they leave the table here, so a dead endpoint is never tried twice.
    if coalesce(array_length(p_dead, 1), 0) > 0 then
      update public.push_subscriptions s
         set active = false, last_seen_at = now()
       where s.endpoint = any(p_dead) and s.active;
    end if;
  end $fn$;

  -- ------------------------------------------------------------ 6. grants
  -- Nothing here is a door: five functions and two tables that only the Edge Function can reach. The
  -- anonymous surface is unchanged at ten, and `tests/database-surface.test.mjs` still names all ten.
  revoke all on function public.push_subscribe(text, text, text, text, text) from public, anon, authenticated;
  revoke all on function public.push_unsubscribe(text, text) from public, anon, authenticated;
  revoke all on function public.push_drain(uuid, integer) from public, anon, authenticated;
  revoke all on function public.push_mark_sent(uuid, text[], text) from public, anon, authenticated;
  grant execute on function public.push_subscribe(text, text, text, text, text) to service_role;
  grant execute on function public.push_unsubscribe(text, text) to service_role;
  grant execute on function public.push_drain(uuid, integer) to service_role;
  grant execute on function public.push_mark_sent(uuid, text[], text) to service_role;

  -- ------------------------------------------------------------ 7. the ledger and the version
  insert into public.schema_migrations (version, name, app_version, summary)
  values (50, 'queue-ping', '1.86.0',
          'the ping: push_subscriptions holds one device endpoint against one appointment, p256dh and auth and the booking day and nothing about a person, with RLS on and no policy at all so only the Edge Function can touch it; push_outbox is the intent, written by an after-update-of-status trigger on appointments when a token goes in-consult, unique per appointment and kind and day so one call pings once however many times the button is pressed; push_subscribe binds an endpoint to a token only with the booking reference the patient already holds; push_drain claims pending rows for a clinic with for-update-skip-locked, retires expired subscriptions inline and returns a payload of a token number and a slug and nothing else; no cron anywhere, because the call is the event')
  on conflict (version) do nothing;

  update public.app_meta set schema_version = 50, applied_at = now(),
    notes = 'the ping: a device endpoint bound to one token and expiring with its booking day, an outbox row written in the same transaction as the call, a drain that retires dead and expired endpoints as it goes, and a notification that carries a token number and a slug — no name, no phone, no reason. No scheduler.'
   where schema_version < 50;
end $migration50$;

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

-- ---------------------------------------------------------------------------------------------
-- A whole-file paste must land on the same shape as the file it is pasting — so this runs on
-- every paste, deliberately outside every migration block.
--
-- This file opens with the *current shape* of a blank project: tables, policies and functions as
-- each section was first written. Every migration block below it skips itself on a project that
-- has already applied it. So on an established project the header runs, while the migrations that
-- later removed what the header creates do not — and a paste quietly puts those objects back.
-- Found by diffing a project at 48 against the same project after 1.85.0's paste: ten policies and
-- one function had been dropped on purpose and came back. Every paste since §31 has done this.
--
-- It is not an access hole today, and the point of this statement is that it never becomes one.
-- §31, §35, §38 and §39 dropped those policies *and* revoked insert, update and delete on those
-- tables from `authenticated`; the header grants no table privilege, so a restored policy decides
-- nothing. What it would decide is the old predicate, the day some release re-grants a write on
-- patients, staff, clinics or invites — and that release would have no reason to look here. A
-- guarded drop could not close this: it only runs on the one paste that crosses its own level,
-- while the header runs on all of them. Hence here, unconditional.
drop policy if exists patients_write on public.patients;
drop policy if exists patients_update on public.patients;
drop policy if exists patients_delete on public.patients;
drop policy if exists staff_insert on public.staff;
drop policy if exists staff_update on public.staff;
drop policy if exists staff_self_update on public.staff;
drop policy if exists staff_delete on public.staff;
drop policy if exists clinics_owner_write on public.clinics;
drop policy if exists invites_owner_write on public.invites;
drop policy if exists invites_owner_delete on public.invites;

-- §40 dropped both legacy invite_staff overloads, in those words: "an overload that skips the
-- plan's limit is a door, and PostgREST would let an old build call it". The header restates the
-- four-argument one, so a paste reopens it — with EXECUTE to PUBLIC, because a function created
-- without a grant is executable by everybody, anon included. It refuses a non-owner, so nobody
-- could walk through it; a door held shut only by its own guard is still not the same as no door.
drop function if exists public.invite_staff(uuid, text, text, text);
drop function if exists public.invite_staff(uuid, text, text, text, uuid);

commit;
