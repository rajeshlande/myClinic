-- Minimal Supabase-shaped authentication stubs for a disposable LOCAL PostgreSQL
-- database only. These are NOT Supabase Auth and must never be used in deployment.
do $$ begin
  if current_database() <> 'myclinic_lockdown_scratch' or inet_server_addr() is not null then raise exception 'wrong database'; end if;
  if not exists(select 1 from pg_roles where rolname='anon') then create role anon nologin; end if;
  if not exists(select 1 from pg_roles where rolname='authenticated') then create role authenticated nologin; end if;
  if not exists(select 1 from pg_roles where rolname='service_role') then create role service_role nologin bypassrls; end if;
end $$;
create schema auth;
create table auth.users (
 id uuid primary key, email text, encrypted_password text, email_confirmed_at timestamptz,
 created_at timestamptz, updated_at timestamptz, raw_app_meta_data jsonb default '{}', raw_user_meta_data jsonb default '{}', aud text, role text
);
-- Schema 47 asked the boundary a question the bootstrap could not answer: does this account hold a
-- verified second factor? Supabase keeps that in auth.mfa_factors, so the stub keeps the columns
-- schema.sql actually reads and nothing else. A project's real table has more (secret, phone,
-- web_authn_credential, last_challenged_at); none of them is a fact this schema asks for.
create table auth.mfa_factors (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  status text not null default 'unverified',
  factor_type text not null default 'totp',
  friendly_name text,
  created_at timestamptz not null default now()
);

create function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb, '{}'::jsonb) $$;
create function auth.uid() returns uuid language sql stable as $$ select nullif(auth.jwt()->>'sub', '')::uuid $$;
grant usage on schema auth to anon,authenticated,service_role;
grant execute on function auth.jwt(), auth.uid() to anon,authenticated,service_role;
grant usage on schema public to anon,authenticated,service_role;
alter default privileges in schema public grant select, insert, update, delete on tables to anon,authenticated,service_role;
alter default privileges in schema public grant usage, select on sequences to anon,authenticated,service_role;
