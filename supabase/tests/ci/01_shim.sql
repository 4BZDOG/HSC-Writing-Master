-- =============================================================================
-- Supabase compatibility shim — FOR CI / LOCAL POSTGRES TESTING ONLY.
-- =============================================================================
-- A real Supabase project ships the `auth` schema, the `auth.uid()` /
-- `auth.role()` helpers, and the `anon` / `authenticated` / `service_role`
-- roles. A plain `postgres:15` container in CI does not, so schema.sql (which
-- references `auth.users` and `auth.uid()`) and rls_negative_tests.sql (which
-- impersonates the `authenticated` role) cannot run against it as-is.
--
-- This file stands up the minimal slice of that platform so the SAME schema.sql
-- and tests run unmodified in CI. Run order:
--   1. this shim          2. supabase/schema.sql
--   3. supabase/tests/ci/02_grants.sql   4. supabase/tests/rls_negative_tests.sql
--
-- Never apply this to a real Supabase project — it would collide with the
-- platform's own auth objects.
-- =============================================================================

create extension if not exists pgcrypto;

-- Platform roles. `authenticated`/`anon` are RLS-bound (no bypass); only
-- `service_role` bypasses RLS, mirroring Supabase.
do $$ begin create role anon          nologin noinherit;            exception when duplicate_object then null; end $$;
do $$ begin create role authenticated nologin noinherit;            exception when duplicate_object then null; end $$;
do $$ begin create role service_role  nologin noinherit bypassrls;  exception when duplicate_object then null; end $$;
-- The role Supabase's auth service runs "Before User Created" hooks as (schema.sql §33).
-- It is deliberately NOT bypassrls, so the hook's read of signup_settings goes through
-- the policy the schema grants it, as it has to on a real project.
do $$ begin create role supabase_auth_admin nologin noinherit;      exception when duplicate_object then null; end $$;

create schema if not exists auth;

-- Minimal auth.users: only the columns schema.sql touches (the FK target id,
-- the email used by handle_new_user, raw_user_meta_data it reads, and created_at
-- which the sign-up cap counts).
create table if not exists auth.users (
  id                 uuid primary key default gen_random_uuid(),
  email              text,
  email_confirmed_at timestamptz,
  raw_user_meta_data jsonb not null default '{}'::jsonb,
  -- The sign-up cap counts today's rows (schema.sql §33).
  created_at         timestamptz not null default now()
);

-- auth.uid(): resolve the 'sub' claim from the request.jwt.claims GUC, exactly
-- as Supabase's PostgREST sets it per request. Returns null when unset (the SQL
-- editor / a service-role connection), which the role-escalation trigger and
-- the RLS policies rely on. The inner nullif matters: once a custom GUC has
-- been `set local` in an earlier transaction, it resets to the EMPTY STRING
-- (not null) for the rest of the session, and ''::jsonb is an error.
create or replace function auth.uid() returns uuid
  language sql stable as $$
  select nullif(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub', '')::uuid;
$$;

create or replace function auth.role() returns text
  language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', 'anon');
$$;

grant usage on schema auth to anon, authenticated, service_role;
grant select, insert, update, delete on auth.users to service_role;

-- Minimal storage.buckets: only the columns schema.sql's bucket-creation
-- insert touches. A real Supabase project ships the full `storage` schema
-- (buckets, objects, RLS policies) via its storage extension; this stub
-- exists only so schema.sql's `insert into storage.buckets` runs unmodified
-- in CI, the same reasoning as the auth stub above.
create schema if not exists storage;

create table if not exists storage.buckets (
  id     text primary key,
  name   text not null,
  public boolean not null default false
);

grant usage on schema storage to anon, authenticated, service_role;
grant select, insert, update, delete on storage.buckets to service_role;

-- Supabase grants EXECUTE on newly created functions to anon and authenticated
-- via ALTER DEFAULT PRIVILEGES, which applies AT CREATION TIME. Replicating it
-- here — before schema.sql runs — rather than blanket-granting afterwards is the
-- difference between a test that can see a `revoke` and one that cannot: a
-- grant applied after the fact silently undoes every lockdown in the schema, so
-- the suite would pass while production was locked down and CI was not (or, as
-- it happened, while neither was).
alter default privileges in schema public grant execute on functions to anon, authenticated;
