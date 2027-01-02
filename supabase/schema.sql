-- =============================================================================
-- HSC AI Evaluator — Supabase / Postgres schema
-- =============================================================================
-- Purpose: move the app from per-browser IndexedDB to a shared, multi-user
--          database where curriculum content grows over time from both the
--          admin (you) and user contributions, with a moderation gate.
--
-- This file is idempotent-ish and intended to be run once in the Supabase SQL
-- editor (or via `supabase db push`). It does NOT touch the running app.
--
-- Data model mirrors types.ts:
--   Course -> outcomes[], topics[]
--   Topic  -> subTopics[], performanceBandDescriptors[]
--   SubTopic -> dotPoints[]
--   DotPoint -> prompts[]
--   Prompt -> sampleAnswers[]
--
-- Moderation model (the core of "everyone contributes, everyone benefits"):
--   private  -> author's own draft, visible only to them
--   pending  -> submitted to the shared library, in the admin review queue
--   approved -> published, visible to all users
--   rejected -> reviewed and declined (kept for audit, hidden from library)
--   archived -> retired content, hidden but preserved
-- =============================================================================

-- ----------------------------------------------------------------------------
-- 0. Extensions
-- ----------------------------------------------------------------------------
create extension if not exists "pgcrypto";        -- gen_random_uuid()

-- ----------------------------------------------------------------------------
-- 1. Enums
-- ----------------------------------------------------------------------------
do $$ begin
  create type app_role as enum ('admin', 'teacher', 'student');
exception when duplicate_object then null; end $$;

do $$ begin
  create type content_status as enum ('private', 'pending', 'approved', 'rejected', 'archived');
exception when duplicate_object then null; end $$;

do $$ begin
  create type answer_source as enum ('AI', 'USER', 'HSC_EXEMPLAR');
exception when duplicate_object then null; end $$;

-- Parent/guardian accounts (§31). Its own top-level statement: a value added in a
-- transaction cannot be used there until that transaction commits, so nothing later
-- in this file relies on the literal as an enum. Later code compares it as text.
alter type public.app_role add value if not exists 'parent';

-- ----------------------------------------------------------------------------
-- 2. Profiles (extends Supabase auth.users)
--    Replaces the mock authService. Stats/preferences carried over from
--    types.ts (stored as jsonb so the app's existing shapes drop straight in).
-- ----------------------------------------------------------------------------
create table if not exists public.profiles (
  id           uuid primary key references auth.users (id) on delete cascade,
  username     text unique not null,
  display_name text not null default '',
  role         app_role not null default 'student',
  preferences  jsonb not null default '{}'::jsonb,
  stats        jsonb not null default '{}'::jsonb,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

-- ----------------------------------------------------------------------------
-- 3. Curriculum hierarchy
--    `legacy_id` preserves the original string ids from the JSON
--    (e.g. "course-ec-01") so existing client code / deep links can map over.
-- ----------------------------------------------------------------------------
create table if not exists public.courses (
  id          uuid primary key default gen_random_uuid(),
  legacy_id   text,
  name        text not null,
  subject     text,
  -- New content starts private; only a reviewer can publish it (see the
  -- status-authority trigger in section 9). The seed script sets 'approved'
  -- explicitly via the service role, which bypasses that trigger.
  status      content_status not null default 'private',
  created_by  uuid references public.profiles (id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists idx_courses_created_by on public.courses (created_by);

create table if not exists public.course_outcomes (
  id          uuid primary key default gen_random_uuid(),
  course_id   uuid not null references public.courses (id) on delete cascade,
  code        text not null,
  description text not null,
  position    int  not null default 0
);

create table if not exists public.topics (
  id            uuid primary key default gen_random_uuid(),
  course_id     uuid not null references public.courses (id) on delete cascade,
  legacy_id     text,
  name          text not null,
  position      int  not null default 0,
  -- performanceBandDescriptors[] is small + read-as-a-unit: store as jsonb
  band_descriptors jsonb not null default '[]'::jsonb
);

create table if not exists public.sub_topics (
  id        uuid primary key default gen_random_uuid(),
  topic_id  uuid not null references public.topics (id) on delete cascade,
  legacy_id text,
  name      text not null,
  position  int  not null default 0
);

create table if not exists public.dot_points (
  id           uuid primary key default gen_random_uuid(),
  sub_topic_id uuid not null references public.sub_topics (id) on delete cascade,
  legacy_id    text,
  description  text not null,
  position     int  not null default 0
);

-- Prompts = the HSC-style questions + their marking criteria.
-- This is the table that grows the most from user + AI contributions.
create table if not exists public.prompts (
  id                       uuid primary key default gen_random_uuid(),
  dot_point_id             uuid not null references public.dot_points (id) on delete cascade,
  legacy_id                text,
  question                 text not null,
  highlighted_question     text,
  total_marks              int  not null default 0,
  verb                     text,
  scenario                 text,
  marking_criteria         text,
  linked_outcomes          text[] not null default '{}',
  related_topics           text[] not null default '{}',
  prerequisite_knowledge   text[] not null default '{}',
  marker_notes             text[] not null default '{}',
  common_student_errors    text[] not null default '{}',
  keywords                 text[] not null default '{}',
  target_performance_bands int[]  not null default '{}',
  estimated_time           text,
  is_past_hsc              boolean not null default false,
  hsc_year                 int,
  hsc_question_number      text,
  hsc_section              text,
  hsc_text                 text,
  -- moderation + provenance (new content starts private — see section 9)
  status                   content_status not null default 'private',
  -- AI pre-screen score (0-100) + summary, attached at submission time so
  -- reviewers can triage the queue by quality.
  quality_score            int,
  quality_notes            text,
  created_by               uuid references public.profiles (id) on delete set null,
  reviewed_by              uuid references public.profiles (id) on delete set null,
  reviewed_at              timestamptz,
  created_at               timestamptz not null default now(),
  updated_at               timestamptz not null default now()
);

-- Sample answers / exemplars attached to a prompt.
create table if not exists public.sample_answers (
  id          uuid primary key default gen_random_uuid(),
  prompt_id   uuid not null references public.prompts (id) on delete cascade,
  legacy_id   text,
  band        int  not null,
  mark        int  not null default 0,
  answer      text not null,
  source      answer_source not null default 'AI',
  feedback    text,
  quick_tip   text,
  prescribed_text text,
  status      content_status not null default 'private',
  quality_score int,
  quality_notes text,
  created_by  uuid references public.profiles (id) on delete set null,
  created_at  timestamptz not null default now()
);

-- ----------------------------------------------------------------------------
-- 4. Responses — accumulating student work + AI feedback over time.
--    These are NOT part of the public library; they are per-user data that
--    teachers/admins can read for analytics. `evaluation` holds the full
--    EvaluationResult shape from types.ts.
-- ----------------------------------------------------------------------------
create table if not exists public.responses (
  id            uuid primary key default gen_random_uuid(),
  prompt_id     uuid not null references public.prompts (id) on delete cascade,
  user_id       uuid not null references public.profiles (id) on delete cascade,
  draft         text not null default '',
  word_count    int  not null default 0,
  overall_mark  int,
  overall_band  int,
  evaluation    jsonb,          -- full EvaluationResult
  user_feedback jsonb,          -- thumbs up/down on the AI feedback
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

-- ----------------------------------------------------------------------------
-- 5. Helpful indexes
-- ----------------------------------------------------------------------------
create index if not exists idx_outcomes_course   on public.course_outcomes (course_id);
create index if not exists idx_topics_course      on public.topics (course_id);
create index if not exists idx_subtopics_topic     on public.sub_topics (topic_id);
create index if not exists idx_dotpoints_subtopic  on public.dot_points (sub_topic_id);
create index if not exists idx_prompts_dotpoint    on public.prompts (dot_point_id);
create index if not exists idx_prompts_status      on public.prompts (status);
create index if not exists idx_prompts_created_by  on public.prompts (created_by);
create index if not exists idx_prompts_reviewed_by on public.prompts (reviewed_by);
create index if not exists idx_answers_prompt      on public.sample_answers (prompt_id);
create index if not exists idx_answers_created_by  on public.sample_answers (created_by);
create index if not exists idx_responses_user      on public.responses (user_id);
create index if not exists idx_responses_prompt    on public.responses (prompt_id);
-- One row per (student, prompt): the latest attempt + AI feedback. Lets the
-- client upsert on each evaluation (see services/responseService.ts) and is the
-- substrate for longitudinal analytics. Per-attempt history is a future step.
create unique index if not exists uq_responses_user_prompt
  on public.responses (user_id, prompt_id);

-- ----------------------------------------------------------------------------
-- 6. updated_at maintenance
-- ----------------------------------------------------------------------------
create or replace function public.set_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end; $$;

do $$
declare t text;
begin
  foreach t in array array['profiles','courses','topics','sub_topics','dot_points','prompts','responses']
  loop
    execute format(
      'drop trigger if exists trg_%1$s_updated on public.%1$s;
       create trigger trg_%1$s_updated before update on public.%1$s
       for each row execute function public.set_updated_at();', t);
  end loop;
end $$;

-- ----------------------------------------------------------------------------
-- 7. Auto-create a profile row when a new auth user signs up
-- ----------------------------------------------------------------------------
-- Usernames must be unique but OAuth/SSO sign-ups derive them from the email
-- local-part, which collides (john.smith@gmail.com vs john.smith@det.nsw.edu.au).
-- A collision here used to abort the INSERT — rolling back the auth.users row
-- and failing the person's entire sign-up with an opaque "database error".
-- Now: try the base name, and on conflict append a short fragment of the
-- user's id. The unique_violation handler covers the race two concurrent
-- sign-ups can still hit.
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_base text := coalesce(
    nullif(trim(new.raw_user_meta_data ->> 'username'), ''),
    nullif(split_part(coalesce(new.email, ''), '@', 1), ''),
    'user'
  );
  v_name text := v_base;
  v_display text := coalesce(
    nullif(trim(new.raw_user_meta_data ->> 'display_name'), ''),
    nullif(trim(new.raw_user_meta_data ->> 'full_name'), ''),
    v_base
  );
  -- Parent/guardian sign-up (§31) passes account_type = 'parent'. Only that value is
  -- honoured; anything else is a student, as it always was.
  v_role text := case
    when coalesce(new.raw_user_meta_data ->> 'account_type', '') = 'parent' then 'parent'
    else 'student'
  end;
begin
  if exists (select 1 from public.profiles where username = v_name) then
    v_name := v_base || '-' || left(replace(new.id::text, '-', ''), 6);
  end if;

  begin
    insert into public.profiles (id, username, display_name, role)
    values (new.id, v_name, v_display, v_role::app_role)
    on conflict (id) do nothing;
  exception when unique_violation then
    insert into public.profiles (id, username, display_name, role)
    values (new.id, v_base || '-' || left(replace(new.id::text, '-', ''), 6), v_display, v_role::app_role)
    on conflict (id) do nothing;
  end;
  return new;
end; $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ----------------------------------------------------------------------------
-- 8. Role helpers (used by RLS policies)
-- ----------------------------------------------------------------------------
create or replace function public.current_role()
returns app_role language sql stable security definer set search_path = public as $$
  select role from public.profiles where id = auth.uid();
$$;

-- Both answer FALSE, never null, for a caller with no profile: someone who is not signed
-- in, or whose account was deleted while their token was still valid. current_role() is
-- null for them, and `null = 'admin'` is null. An RLS policy reads null as "no", but
-- `if not public.is_admin() then raise` does not raise on it, so a null here would let
-- that caller through every guard written that way.
create or replace function public.is_admin()
returns boolean language sql stable as $$
  select coalesce(public.current_role() = 'admin', false);
$$;

create or replace function public.is_reviewer()
returns boolean language sql stable as $$
  select coalesce(public.current_role() in ('admin', 'teacher'), false);
$$;

-- ----------------------------------------------------------------------------
-- 9. Row-Level Security
--    Principle: anyone signed in can READ approved library content and their
--    own private drafts; only owners/reviewers can change things; only
--    reviewers can publish (see approve_* RPCs below).
-- ----------------------------------------------------------------------------
alter table public.profiles       enable row level security;
alter table public.courses        enable row level security;
alter table public.course_outcomes enable row level security;
alter table public.topics         enable row level security;
alter table public.sub_topics     enable row level security;
alter table public.dot_points     enable row level security;
alter table public.prompts        enable row level security;
alter table public.sample_answers enable row level security;
alter table public.responses      enable row level security;

-- Profiles ---------------------------------------------------------------
-- Full profile rows (incl. stats/preferences) are personal data — only the
-- owner and reviewers (who need authorship context for moderation) can read
-- them. Nothing in the app needs to browse other users' profiles wholesale.
--
-- NOTE: this is the BASELINE only, exactly as for `responses` in §9. §19
-- replaces this policy with the class-scoped `can_view_student()`, because the
-- correct rule depends on the `classes` tables that §19 creates. On its own the
-- clause below lets any teacher enumerate every profile in the database, which
-- is not the shipped behaviour.
drop policy if exists profiles_read on public.profiles;
create policy profiles_read on public.profiles
  for select using (id = auth.uid() or public.is_reviewer());

drop policy if exists profiles_update_self on public.profiles;
create policy profiles_update_self on public.profiles
  for update using (id = auth.uid() or public.is_admin())
  with check (id = auth.uid() or public.is_admin());

-- The policy above is row-level only — Postgres RLS cannot stop a user from
-- updating their OWN row's `role` column. Without this trigger, any signed-in
-- user could run `update profiles set role = 'admin' where id = auth.uid()`
-- via the client SDK and self-promote. The trigger closes that column-level
-- gap: a real end-user session (auth.uid() is not null) may only change
-- `role` if they are already an admin. `auth.uid()` is null for the SQL
-- editor and the service-role key, so bootstrapping/admin scripts still work.
--
-- The check keys on current_user as well (as §32 does). A sanctioned definer RPC
-- runs as its owner, yet auth.uid() still reads the caller, so without this the
-- RPCs that change a role (claim_parent_account, §31) would be refused too. A direct
-- client write runs as `authenticated` and is still refused.
create or replace function public.prevent_role_self_escalation()
returns trigger language plpgsql as $$
begin
  if new.role is distinct from old.role
     and auth.uid() is not null
     and current_user in ('authenticated', 'anon')
     and not public.is_admin() then
    raise exception 'Only admins can change a profile''s role';
  end if;
  return new;
end; $$;

drop trigger if exists trg_profiles_block_role_escalation on public.profiles;
create trigger trg_profiles_block_role_escalation
  before update on public.profiles
  for each row execute function public.prevent_role_self_escalation();

-- Sanctioned path for an admin to change someone else's role from the app
-- (re-checks the caller server-side rather than trusting a UI gate).
create or replace function public.set_user_role(p_user_id uuid, p_role app_role)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then
    raise exception 'Only admins can change roles';
  end if;
  update public.profiles set role = p_role where id = p_user_id;
end; $$;

-- The library-content update policies (below) let an owner update their own
-- row, which is row-level only — it cannot stop them setting the `status`
-- *column* to 'approved'. Without this trigger a normal user could publish
-- their own content (or insert it pre-approved, since that used to be the
-- default), bypassing the reviewer gate entirely. This closes that column-level
-- gap on every status-bearing table: a real end-user session (auth.uid() not
-- null) may only move content to/within the un-published states
-- (private/pending). Reaching approved/rejected/archived requires a reviewer.
-- auth.uid() is null for the SQL editor and the service-role seed, so those
-- still publish freely.
create or replace function public.enforce_content_status_authority()
returns trigger language plpgsql as $$
begin
  -- Demote-on-edit: when a non-reviewer end-user session touches an APPROVED
  -- row (the owner fixing their published content — RLS already limits
  -- non-reviewers to their own rows), pull it back into the review queue.
  -- Without this, an author could get benign content approved and then edit
  -- its text while it stays published, bypassing review entirely.
  if tg_op = 'UPDATE'
     and old.status = 'approved'
     and auth.uid() is not null
     and not public.is_reviewer() then
    new.status := 'pending';
  end if;

  if new.status in ('approved', 'rejected', 'archived')
     and (tg_op = 'INSERT' or new.status is distinct from old.status)
     and auth.uid() is not null
     and not public.is_reviewer() then
    raise exception 'Only admins/teachers can publish, reject, or archive content';
  end if;
  return new;
end; $$;

do $$
declare t text;
begin
  foreach t in array array['courses','topics','sub_topics','dot_points','prompts','sample_answers']
  loop
    execute format('drop trigger if exists trg_%1$s_status_authority on public.%1$s;', t);
    execute format(
      'create trigger trg_%1$s_status_authority
         before insert or update on public.%1$s
         for each row execute function public.enforce_content_status_authority();', t);
  end loop;
end $$;

-- Make the safer default idempotent for databases created before this change.
alter table public.courses        alter column status set default 'private';
alter table public.prompts        alter column status set default 'private';
alter table public.sample_answers alter column status set default 'private';

-- AI pre-screen columns (idempotent for databases created before this change).
alter table public.prompts        add column if not exists quality_score int;
alter table public.prompts        add column if not exists quality_notes text;
alter table public.sample_answers add column if not exists quality_score int;
alter table public.sample_answers add column if not exists quality_notes text;

-- When the screen last ran. Not decoration: it is the only way to tell "nobody
-- has screened this" from "screened, and it scored badly", which the review
-- queue sorts on, and it is what makes the one-time cleanup below idempotent.
alter table public.prompts        add column if not exists quality_screened_at timestamptz;
alter table public.sample_answers add column if not exists quality_screened_at timestamptz;

-- The pre-screen score is TRIAGE data, and it used to be written by the party
-- being triaged. The browser ran the screen and posted the number it got into
-- the row it was inserting; RLS lets an author write their own row, so nothing
-- stopped an author sending `quality_score: 99` — or skipping the screen and
-- sending nothing — and placing their own submission wherever they liked in a
-- reviewer's queue. A moderation signal the moderated party controls is not a
-- signal at all.
--
-- So these three columns are now server-owned. An end-user session (auth.uid()
-- not null, exactly as enforce_content_status_authority() means it) cannot
-- write them; /api/screen-contribution runs the screen with the service-role
-- key — for which auth.uid() is null — and patches the real score in.
--
-- It DROPS the author's value rather than raising. The same row mappers serve
-- the contribution flow and the studio's "Sync to Library", and rows there
-- legitimately carry a score read back out of the database moments earlier;
-- raising would turn an ordinary save into an error the author can neither
-- understand nor act on. Dropping the field leaves the save working and the
-- column untrusted, which is the entire requirement.
--
-- tg_argv[0] names the column the score describes — `question` on prompts,
-- `answer` on sample_answers — so that an author editing the screened text
-- CLEARS the score instead of carrying forward a verdict on words that are no
-- longer there. Edits to anything else keep it.
create or replace function public.enforce_quality_score_authority()
returns trigger language plpgsql as $$
declare v_content_col text := tg_argv[0];
begin
  -- Service role, SQL editor, seeds: the screening endpoint and the operator.
  if auth.uid() is null then
    return new;
  end if;

  -- Nested rather than one AND chain: OLD must not be read at all on INSERT.
  if tg_op = 'UPDATE' then
    if to_jsonb(new) ->> v_content_col is not distinct from to_jsonb(old) ->> v_content_col then
      new.quality_score       := old.quality_score;
      new.quality_notes       := old.quality_notes;
      new.quality_screened_at := old.quality_screened_at;
      return new;
    end if;
  end if;

  new.quality_score       := null;
  new.quality_notes       := null;
  new.quality_screened_at := null;
  return new;
end; $$;

drop trigger if exists trg_prompts_quality_authority on public.prompts;
create trigger trg_prompts_quality_authority
  before insert or update on public.prompts
  for each row execute function public.enforce_quality_score_authority('question');

drop trigger if exists trg_sample_answers_quality_authority on public.sample_answers;
create trigger trg_sample_answers_quality_authority
  before insert or update on public.sample_answers
  for each row execute function public.enforce_quality_score_authority('answer');

-- One-time cleanup of the scores written under the old rule. Every existing
-- value came from a client and none of them can be told apart from a forged
-- one, so they all go. Idempotent, and safe to re-run on every deploy: a score
-- the endpoint wrote carries a `quality_screened_at`, so it is never matched.
update public.prompts
   set quality_score = null, quality_notes = null
 where quality_screened_at is null
   and (quality_score is not null or quality_notes is not null);
update public.sample_answers
   set quality_score = null, quality_notes = null
 where quality_screened_at is null
   and (quality_score is not null or quality_notes is not null);

-- Past-paper front matter (2026-10): the paper and section a past question sits
-- in, the prescribed text a per-text part is set on, and the text a sample
-- answer writes on. Shown beside the question instead of inside its scenario.
alter table public.prompts        add column if not exists hsc_section text;
alter table public.prompts        add column if not exists hsc_text text;
alter table public.sample_answers add column if not exists prescribed_text text;

-- Scenario image (carousel) support — Storage object reference, not inline
-- bytes. Additive/optional; existing rows are unaffected. The IndexedDB path
-- (utils/scenarioImageStorage.ts) is the local cache these columns and the
-- bucket below sync against.
alter table public.prompts add column if not exists scenario_image_path text;
alter table public.prompts add column if not exists scenario_image_alt text;
alter table public.prompts add column if not exists scenario_image_updated_at timestamptz;
-- A stimulus image shipped with the app under public/ (2026-10): a past paper's
-- table, dashboard or slideshow. A path relative to the app's base URL, so it
-- needs no Storage object.
alter table public.prompts add column if not exists scenario_image_src text;

insert into storage.buckets (id, name, public)
values ('scenario-images', 'scenario-images', false)
on conflict (id) do nothing;

-- TODO(security-review): Storage RLS policies for the `scenario-images`
-- bucket on `storage.objects` — mirror the read/write shape of the
-- `prompts_read`/`prompts_insert` policies (status-gated: visible if
-- `approved`, writable by `created_by`/reviewers), but translated into
-- `storage.objects` predicates keyed off the object path
-- (`${promptId}/${imageId}`) rather than a joined `content_status` column.
--
-- This is not preventative groundwork: `services/scenarioImageSyncService.ts`
-- has uploaded, downloaded, and deleted real objects in this bucket on the
-- live prompt-submission path since #162, and #163 fixed a real orphaned-
-- object leak on removal — both against a bucket with no object-level RLS
-- of its own. It reads and writes today on whatever the anon/authenticated
-- key's default storage.objects grant allows, which is exactly the gap a
-- security reviewer needs to see, not a future contingency. Not authored
-- here deliberately — it still needs that human review — but do not read
-- the absence of policies below as the absence of traffic.

-- Structural moderation (topics/sub_topics/dot_points): bring the syllabus
-- STRUCTURE into the same contribute→moderate model as prompts, so users can
-- push locally-authored structure to the shared library for review. Added
-- idempotently. Existing seeded structure is canonical content that predates
-- these columns, so backfill it to 'approved'; new user-created rows default to
-- 'private' (and the enforce trigger + RLS below gate the rest).
do $struct$
declare
  t text;
  v_is_new_column boolean;
begin
  foreach t in array array['topics', 'sub_topics', 'dot_points']
  loop
    -- Checked BEFORE the column is added, because the backfill below must run
    -- exactly once — on the migration that introduces `status` — and never again.
    select not exists (
      select 1 from information_schema.columns
       where table_schema = 'public' and table_name = t and column_name = 'status'
    ) into v_is_new_column;

    execute format(
      'alter table public.%1$s add column if not exists status content_status not null default ''private'';', t);
    execute format(
      'alter table public.%1$s add column if not exists created_by uuid references public.profiles(id) on delete set null;', t);
    -- updated_at so the maintenance trigger (below) has a column to write.
    -- topics has long been in that trigger's list without the column — a latent
    -- bug that only surfaced once structure became updatable; add it everywhere.
    execute format(
      'alter table public.%1$s add column if not exists updated_at timestamptz not null default now();', t);

    -- Rows that predate the column have no creator and are canonical seeded
    -- content, so they start approved. New user-created rows default to
    -- 'private' and go through moderation.
    --
    -- Guarded, because this is a DATA MUTATION in a file that is re-applied. It
    -- used to run on every apply, and `created_by is null and status = private`
    -- also describes a perfectly ordinary unmoderated row — anything written by
    -- `seed.mjs` without SEED_ADMIN_ID set, for instance. Verified against
    -- Postgres: a private topic was silently published by a routine re-apply.
    -- Re-running the schema must never approve content on someone's behalf.
    if v_is_new_column then
      execute format(
        'update public.%1$s set status = ''approved'' where created_by is null and status = ''private'';', t);
    end if;
  end loop;
end $struct$;

-- Race-proof the client's (legacy_id, created_by) upsert, as for prompts.
create unique index if not exists uniq_topics_legacy_owner
  on public.topics (legacy_id, created_by)
  where legacy_id is not null and created_by is not null;
create unique index if not exists uniq_subtopics_legacy_owner
  on public.sub_topics (legacy_id, created_by)
  where legacy_id is not null and created_by is not null;
create unique index if not exists uniq_dotpoints_legacy_owner
  on public.dot_points (legacy_id, created_by)
  where legacy_id is not null and created_by is not null;

-- The client write path upserts contributions keyed on (legacy_id, created_by)
-- with a select-then-insert, which can race into duplicates. Back it with a
-- partial unique index so the database guarantees what the client assumes.
-- (Seeded rows with a null created_by are exempt: NULLs are distinct.)
create unique index if not exists uniq_prompts_legacy_owner
  on public.prompts (legacy_id, created_by)
  where legacy_id is not null and created_by is not null;
create unique index if not exists uniq_answers_legacy_owner
  on public.sample_answers (legacy_id, created_by)
  where legacy_id is not null and created_by is not null;

-- Generic "library content" policy applied to the curriculum tables.
-- Visible if approved, OR you created it, OR you're a reviewer.
do $$
declare t text;
begin
  foreach t in array array['courses','topics','sub_topics','dot_points','prompts','sample_answers']
  loop
    -- topics/sub_topics/dot_points have no status column of their own; they
    -- inherit visibility from their parent course in the app query layer.
    -- For the status-bearing tables we gate on status; for the rest we allow
    -- read to any authenticated user (structure is not sensitive).
    null;
  end loop;
end $$;

-- Courses (status-bearing)
drop policy if exists courses_read on public.courses;
create policy courses_read on public.courses for select
  using (status = 'approved' or created_by = auth.uid() or public.is_reviewer());
drop policy if exists courses_insert on public.courses;
create policy courses_insert on public.courses for insert
  with check (auth.uid() is not null and created_by = auth.uid());
drop policy if exists courses_modify on public.courses;
create policy courses_modify on public.courses for update
  using (created_by = auth.uid() or public.is_reviewer());
drop policy if exists courses_delete on public.courses;
create policy courses_delete on public.courses for delete
  using (created_by = auth.uid() or public.is_admin());

-- Course outcomes: not part of the contribute model (no status), so keep the
-- simple rule — readable by any authenticated user, writable by reviewers.
drop policy if exists course_outcomes_read on public.course_outcomes;
create policy course_outcomes_read on public.course_outcomes for select
  using (auth.uid() is not null);
drop policy if exists course_outcomes_write on public.course_outcomes;
create policy course_outcomes_write on public.course_outcomes for all
  using (public.is_reviewer()) with check (public.is_reviewer());

-- Structural tables (topics/sub_topics/dot_points) are now status-bearing, so
-- they take the same library-content policy as prompts: visible if approved, or
-- yours, or you're a reviewer; you may create/edit your own; the enforce trigger
-- keeps non-reviewers out of the published states.
do $struct_rls$
declare t text;
begin
  foreach t in array array['topics', 'sub_topics', 'dot_points']
  loop
    execute format('drop policy if exists %1$s_read on public.%1$s;', t);
    execute format(
      'create policy %1$s_read on public.%1$s for select
         using (status = ''approved'' or created_by = auth.uid() or public.is_reviewer());', t);
    execute format('drop policy if exists %1$s_insert on public.%1$s;', t);
    execute format(
      'create policy %1$s_insert on public.%1$s for insert
         with check (auth.uid() is not null and created_by = auth.uid());', t);
    execute format('drop policy if exists %1$s_modify on public.%1$s;', t);
    execute format(
      'create policy %1$s_modify on public.%1$s for update
         using (created_by = auth.uid() or public.is_reviewer());', t);
    execute format('drop policy if exists %1$s_delete on public.%1$s;', t);
    execute format(
      'create policy %1$s_delete on public.%1$s for delete
         using (created_by = auth.uid() or public.is_admin());', t);
    -- Drop the old permissive policies from before structure was moderated.
    execute format('drop policy if exists %1$s_write on public.%1$s;', t);
  end loop;
end $struct_rls$;

-- Prompts (status-bearing)
drop policy if exists prompts_read on public.prompts;
create policy prompts_read on public.prompts for select
  using (status = 'approved' or created_by = auth.uid() or public.is_reviewer());
drop policy if exists prompts_insert on public.prompts;
create policy prompts_insert on public.prompts for insert
  with check (auth.uid() is not null and created_by = auth.uid());
drop policy if exists prompts_update on public.prompts;
create policy prompts_update on public.prompts for update
  using (created_by = auth.uid() or public.is_reviewer());
drop policy if exists prompts_delete on public.prompts;
create policy prompts_delete on public.prompts for delete
  using (created_by = auth.uid() or public.is_admin());

-- Sample answers (status-bearing)
--
-- NOTE: this is the BASELINE only, as for `profiles` in §8. §25 REPLACES this
-- policy with one that also withholds exemplars above the free tier's band
-- ceiling, because that rule depends on `sample_answer_withheld()`, which
-- cannot exist before the plan settings §20 creates. On its own the clause
-- below serves every approved exemplar to every reader, which is not the
-- shipped behaviour.
drop policy if exists answers_read on public.sample_answers;
create policy answers_read on public.sample_answers for select
  using (status = 'approved' or created_by = auth.uid() or public.is_reviewer());
drop policy if exists answers_insert on public.sample_answers;
create policy answers_insert on public.sample_answers for insert
  with check (auth.uid() is not null and created_by = auth.uid());
drop policy if exists answers_modify on public.sample_answers;
create policy answers_modify on public.sample_answers for update
  using (created_by = auth.uid() or public.is_reviewer());
drop policy if exists answers_delete on public.sample_answers;
create policy answers_delete on public.sample_answers for delete
  using (created_by = auth.uid() or public.is_admin());

-- Responses (per-user private data).
--
-- NOTE: this is the BASELINE only. §19 replaces this policy with a class-scoped
-- one (`can_view_student()`), because the correct rule depends on the `classes`
-- tables that §19 creates. Read the two together — on its own this clause lets
-- any teacher read any student's draft, which is not the shipped behaviour.
drop policy if exists responses_read on public.responses;
create policy responses_read on public.responses for select
  using (user_id = auth.uid() or public.is_reviewer());
drop policy if exists responses_write on public.responses;
create policy responses_write on public.responses for all
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- ----------------------------------------------------------------------------
-- 10. Moderation RPCs — the sanctioned way for reviewers to publish/reject.
--     These set reviewer metadata and re-check the caller; the
--     enforce_content_status_authority trigger (section 9) is the backstop that
--     blocks any *other* path to a published status for non-reviewers.
-- ----------------------------------------------------------------------------
create or replace function public.approve_prompt(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_reviewer() then
    raise exception 'Only admins/teachers can approve content';
  end if;
  update public.prompts
     set status = 'approved', reviewed_by = auth.uid(), reviewed_at = now()
   where id = p_id;
end; $$;

create or replace function public.reject_prompt(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_reviewer() then
    raise exception 'Only admins/teachers can reject content';
  end if;
  update public.prompts
     set status = 'rejected', reviewed_by = auth.uid(), reviewed_at = now()
   where id = p_id;
end; $$;

-- Sample answers (no reviewed_by/reviewed_at columns, so status only).
create or replace function public.approve_sample_answer(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_reviewer() then
    raise exception 'Only admins/teachers can approve content';
  end if;
  update public.sample_answers set status = 'approved' where id = p_id;
end; $$;

create or replace function public.reject_sample_answer(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_reviewer() then
    raise exception 'Only admins/teachers can reject content';
  end if;
  update public.sample_answers set status = 'rejected' where id = p_id;
end; $$;

-- Structure moderation: one reviewer-gated entry point for the three structural
-- tables (topic / sub_topic / dot_point). `p_kind` is validated against a fixed
-- allowlist before it reaches the dynamic UPDATE, so it can't be used to touch
-- an arbitrary table; `p_status` must be a publishable/rejected state.
create or replace function public.set_structure_status(
  p_kind text, p_id uuid, p_status content_status
)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_table text;
begin
  if not public.is_reviewer() then
    raise exception 'Only admins/teachers can moderate structure';
  end if;
  v_table := case p_kind
    when 'topic'     then 'topics'
    when 'sub_topic' then 'sub_topics'
    when 'dot_point' then 'dot_points'
    else null
  end;
  if v_table is null then
    raise exception 'Unknown structure kind: %', p_kind;
  end if;
  if p_status not in ('approved', 'rejected', 'archived') then
    raise exception 'set_structure_status only sets a moderation state, not %', p_status;
  end if;
  execute format('update public.%I set status = $1 where id = $2', v_table)
    using p_status, p_id;
end; $$;

-- ----------------------------------------------------------------------------
-- 11. AI usage quotas — per role (group) with per-user overrides.
--     The AI proxy (api/gemini.ts) consumes one unit per call via
--     consume_ai_quota(); when a user's daily budget is spent the proxy
--     returns 429 instead of forwarding to the paid provider. Enforcement is
--     server-side and atomic; the client only displays state.
--     Precedence: profiles.daily_ai_quota (per-user override) beats
--     ai_quota_limits.daily_limit (role default) beats the built-in 50.
-- ----------------------------------------------------------------------------

create table if not exists public.ai_quota_limits (
  role        app_role primary key,
  daily_limit integer not null check (daily_limit >= 0)
);

-- Sensible defaults; adjust with set_role_ai_quota() (admin-only). The parent row (30,
-- the same as a free student) is seeded in §31, once app_role has the value.
-- Student 30 and teacher 200 since October 2026 (were 60 and 400): a call costs up
-- to about A$0.07 on the marking model, and neither role pays for its allowance.
-- Thirty covers the free tier's three markings with room for everything around
-- them. projectDocs/cost-model.md has the arithmetic. An existing database keeps
-- its rows; the one-off step after plan_settings below moves them if they are
-- still at the old defaults.
insert into public.ai_quota_limits (role, daily_limit) values
  ('admin', 1000),
  ('teacher', 200),
  ('student', 30)
on conflict (role) do nothing;

-- Per-user override: null = use the role default.
alter table public.profiles add column if not exists daily_ai_quota integer
  check (daily_ai_quota is null or daily_ai_quota >= 0);

-- One counter row per user per UTC day. No retention job needed at this
-- scale; rows are tiny and old days are simply never read.
create table if not exists public.ai_usage (
  user_id uuid not null references public.profiles(id) on delete cascade,
  day     date not null default (now() at time zone 'utc')::date,
  calls   integer not null default 0,
  primary key (user_id, day)
);

alter table public.ai_quota_limits enable row level security;
alter table public.ai_usage        enable row level security;

-- Limits are visible to any signed-in user (the UI shows your allowance);
-- there is deliberately NO write policy — changes go through the admin RPC.
drop policy if exists quota_limits_read on public.ai_quota_limits;
create policy quota_limits_read on public.ai_quota_limits
  for select using (auth.uid() is not null);

-- Usage: your own row, or any row for reviewers (usage oversight).
drop policy if exists ai_usage_read on public.ai_usage;
create policy ai_usage_read on public.ai_usage
  for select using (user_id = auth.uid() or public.is_reviewer());
-- No insert/update policies: the only write path is consume_ai_quota().

-- Effective daily limit for a user (override → plan-aware default → 50).
-- Paid plans (stripe_plan = plus/school, kept in sync by the Stripe webhook)
-- are guaranteed a 150-call floor (300 until October 2026; projectDocs/
-- cost-model.md): "unlimited marking" must be enforced
-- server-side, not just promised by the paywall copy. An explicit per-user
-- override still beats everything, so admins can always dial an individual
-- up or down.
--
-- SUPERSEDED by the licence-aware copy in §13, which also grants the floor to
-- members of a school whose seat licence is live. This version stands only
-- until that section runs; on an existing deployment, run §13 alone.

-- Forward guard: resolve_ai_quota below reads profiles.stripe_plan, but the
-- full Stripe billing section (§13) runs later in this file. SQL-language
-- function bodies are validated at CREATE time, so on a FRESH database the
-- column must exist before this point. Idempotent with §13's own alter.
alter table public.profiles
  add column if not exists stripe_plan text not null default 'free';

create or replace function public.resolve_ai_quota(p_user uuid)
returns integer language sql stable security definer set search_path = public as $$
  select coalesce(
    p.daily_ai_quota,
    case
      when coalesce(p.stripe_plan, 'free') in ('plus', 'school')
        then greatest(coalesce(l.daily_limit, 50), 150)
      else l.daily_limit
    end,
    50)
  from public.profiles p
  left join public.ai_quota_limits l on l.role = p.role
  where p.id = p_user;
$$;

-- Locked down to signed-in callers. These take an ARBITRARY user id, so left open
-- anyone holding the anon key — which ships in the client bundle — could
-- enumerate any user's plan or quota by uuid.
--
-- `from public, anon` deliberately, not `from public`: Supabase grants EXECUTE to
-- anon and authenticated explicitly, via ALTER DEFAULT PRIVILEGES at creation
-- time. Revoking the PUBLIC grant leaves that explicit anon grant untouched and
-- changes nothing on a real project.
revoke all on function public.resolve_ai_quota(uuid) from public, anon;
grant execute on function public.resolve_ai_quota(uuid) to authenticated;

-- Atomically consume one call from the caller's daily budget. The
-- conditional ON CONFLICT update makes check-and-increment a single
-- statement, so concurrent calls cannot double-spend the last unit.
create or replace function public.consume_ai_quota()
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_user  uuid := auth.uid();
  v_limit integer;
  v_used  integer;
begin
  if v_user is null then
    raise exception 'Not authenticated';
  end if;

  v_limit := coalesce(public.resolve_ai_quota(v_user), 50);

  if v_limit <= 0 then
    return jsonb_build_object('allowed', false, 'used', 0, 'limit', 0);
  end if;

  insert into public.ai_usage (user_id, day, calls)
  values (v_user, (now() at time zone 'utc')::date, 1)
  on conflict (user_id, day) do update
    set calls = ai_usage.calls + 1
    where ai_usage.calls < v_limit
  returning calls into v_used;

  if v_used is null then
    -- Conditional update matched nothing: the budget is already spent.
    select calls into v_used
      from public.ai_usage
     where user_id = v_user and day = (now() at time zone 'utc')::date;
    return jsonb_build_object('allowed', false, 'used', coalesce(v_used, v_limit), 'limit', v_limit);
  end if;

  return jsonb_build_object('allowed', true, 'used', v_used, 'limit', v_limit);
end; $$;

-- Read-only status for UI display (does not consume).
create or replace function public.get_ai_quota_status()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_user  uuid := auth.uid();
  v_limit integer;
  v_used  integer;
begin
  if v_user is null then
    raise exception 'Not authenticated';
  end if;
  v_limit := coalesce(public.resolve_ai_quota(v_user), 50);
  select calls into v_used
    from public.ai_usage
   where user_id = v_user and day = (now() at time zone 'utc')::date;
  return jsonb_build_object(
    'used', coalesce(v_used, 0),
    'limit', v_limit,
    'remaining', greatest(v_limit - coalesce(v_used, 0), 0)
  );
end; $$;

-- Admin management ---------------------------------------------------------

create or replace function public.set_role_ai_quota(p_role app_role, p_limit integer)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then
    raise exception 'Only admins can change quota limits';
  end if;
  if p_limit is null or p_limit < 0 then
    raise exception 'Limit must be a non-negative integer';
  end if;
  insert into public.ai_quota_limits (role, daily_limit)
  values (p_role, p_limit)
  on conflict (role) do update set daily_limit = excluded.daily_limit;
end; $$;

-- Per-user override, addressed by username for admin-console usability.
-- Pass null to clear the override (fall back to the role default).
create or replace function public.set_user_ai_quota(p_username text, p_limit integer)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then
    raise exception 'Only admins can change quota limits';
  end if;
  if p_limit is not null and p_limit < 0 then
    raise exception 'Limit must be null (clear) or a non-negative integer';
  end if;
  update public.profiles set daily_ai_quota = p_limit where username = p_username;
  if not found then
    raise exception 'No user with username "%"', p_username;
  end if;
end; $$;

-- Usage report for the admin dashboard: per-user, per-day rows over the last
-- p_days days with each user's EFFECTIVE limit (override → role default →
-- built-in 50). Reviewer-gated: teachers/admins can see who is using what.
create or replace function public.get_ai_usage_report(p_days integer default 7)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_days   integer := least(greatest(coalesce(p_days, 7), 1), 31);
  v_result jsonb;
begin
  if not public.is_reviewer() then
    raise exception 'Only admins/teachers can view the usage report';
  end if;

  select coalesce(jsonb_agg(row_obj order by row_obj->>'day' desc, (row_obj->>'calls')::int desc), '[]'::jsonb)
    into v_result
  from (
    select jsonb_build_object(
      'username', p.username,
      'role', p.role,
      'day', u.day,
      'calls', u.calls,
      'limit', coalesce(p.daily_ai_quota, l.daily_limit, 50),
      'override', p.daily_ai_quota
    ) as row_obj
    from public.ai_usage u
    join public.profiles p on p.id = u.user_id
    left join public.ai_quota_limits l on l.role = p.role
    where u.day > (now() at time zone 'utc')::date - v_days
  ) sub;

  return v_result;
end; $$;

-- Per-model usage tally, for the dashboard's cost breakdown ------------------
-- REPORTING ONLY. Which model served a call does not change the allowance it
-- spends, so this lives entirely apart from consume_ai_quota()'s enforcement:
-- the proxy records here best-effort AFTER a unit is spent, and a failure here
-- can never block a request or corrupt a budget. One row per user/day/model.
create table if not exists public.ai_model_usage (
  user_id uuid not null references public.profiles(id) on delete cascade,
  day     date not null default (now() at time zone 'utc')::date,
  model   text not null,
  calls   integer not null default 0,
  primary key (user_id, day, model)
);

alter table public.ai_model_usage enable row level security;

-- Same visibility as ai_usage: your own rows, or any row for reviewers.
drop policy if exists ai_model_usage_read on public.ai_model_usage;
create policy ai_model_usage_read on public.ai_model_usage
  for select using (user_id = auth.uid() or public.is_reviewer());
-- No insert/update policy: the only write path is record_ai_model_usage().

-- Best-effort per-model increment, called by the proxy after a call is
-- authorised and a quota unit is spent. Deliberately forgiving — a blank or
-- oversized model tag is ignored rather than raised, so a bad/spoofed tag
-- never fails the user's request. Scopes to auth.uid() so a caller can only
-- ever record against their own tally.
create or replace function public.record_ai_model_usage(p_model text)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_user  uuid := auth.uid();
  v_model text := nullif(btrim(p_model), '');
begin
  if v_user is null or v_model is null then
    return;
  end if;
  v_model := left(v_model, 100); -- bound an untrusted request-body value
  insert into public.ai_model_usage (user_id, day, model, calls)
  values (v_user, (now() at time zone 'utc')::date, v_model, 1)
  on conflict (user_id, day, model) do update
    set calls = ai_model_usage.calls + 1;
end; $$;

-- Reviewer-gated per-model, per-day usage over the last p_days days (1–31),
-- mirroring get_ai_usage_report so the dashboard can filter "today" vs the
-- whole window client-side and price each model from the engine registry.
create or replace function public.get_ai_model_usage_report(p_days integer default 7)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_days   integer := least(greatest(coalesce(p_days, 7), 1), 31);
  v_result jsonb;
begin
  if not public.is_reviewer() then
    raise exception 'Only admins/teachers can view the usage report';
  end if;

  select coalesce(jsonb_agg(row_obj order by row_obj->>'day' desc, (row_obj->>'calls')::int desc), '[]'::jsonb)
    into v_result
  from (
    select jsonb_build_object(
      'model', m.model,
      'day', m.day,
      'calls', m.calls
    ) as row_obj
    from public.ai_model_usage m
    where m.day > (now() at time zone 'utc')::date - v_days
  ) sub;

  return v_result;
end; $$;

-- Per-attempt response history ----------------------------------------------
-- `responses` (§4) keeps only the LATEST attempt per (student, prompt) so the
-- current-standing views stay simple. This append-only log records every
-- evaluation as it happens — the substrate for progress-over-time (a student's
-- band trend). Deliberately separate, mirroring ai_model_usage beside ai_usage:
-- One row per marked attempt. Older rows have no denominator snapshot.
create table if not exists public.response_events (
  id         uuid primary key default gen_random_uuid(),
  prompt_id  uuid not null references public.prompts (id) on delete cascade,
  user_id    uuid not null references public.profiles (id) on delete cascade,
  mark       int,
  band       int,
  word_count int not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists idx_response_events_user   on public.response_events (user_id, created_at);
create index if not exists idx_response_events_prompt on public.response_events (prompt_id);

alter table public.response_events enable row level security;

-- Same visibility as responses — including the same BASELINE caveat: §19 replaces
-- this policy with the class-scoped `can_view_student()`.
drop policy if exists response_events_read on public.response_events;
create policy response_events_read on public.response_events for select
  using (user_id = auth.uid() or public.is_reviewer());
-- Append-only: you may insert your own events; there is deliberately NO update
-- or delete policy, so history cannot be rewritten.
drop policy if exists response_events_insert on public.response_events;
create policy response_events_insert on public.response_events for insert
  with check (user_id = auth.uid());

alter table public.response_events add column if not exists total_marks int;

-- One transaction per evaluation. Its UUID and timestamp survive offline replay.
-- A duplicate is a successful no-op. A delayed result belongs in history but
-- cannot replace a newer mark in the picker. Both writes use the caller's RLS.
create or replace function public.save_marked_attempt(
  p_attempt uuid, p_owner uuid, p_prompt uuid, p_at timestamptz,
  p_total int, p_draft text, p_words int, p_result jsonb
) returns void language plpgsql security invoker set search_path = public as $$
declare
  v_mark int := (p_result->>'overallMark')::int;
  v_band int := (p_result->>'overallBand')::int;
begin
  if auth.uid() is null or p_owner is distinct from auth.uid() then
    raise exception 'Account changed';
  end if;
  if p_total is null or p_total <= 0 or v_mark is null or v_band is null then
    raise exception 'Incomplete attempt';
  end if;
  insert into public.response_events(id,user_id,prompt_id,created_at,mark,band,total_marks,word_count)
    values(p_attempt,p_owner,p_prompt,p_at,v_mark,v_band,p_total,p_words)
    on conflict (id) do nothing;
  if not found then return; end if;

  insert into public.responses as current_row
    (user_id,prompt_id,created_at,updated_at,draft,word_count,overall_mark,overall_band,evaluation)
    values(p_owner,p_prompt,p_at,p_at,p_draft,p_words,v_mark,v_band,p_result)
    on conflict (user_id,prompt_id) do update set
      updated_at=excluded.updated_at, draft=excluded.draft, word_count=excluded.word_count,
      overall_mark=excluded.overall_mark, overall_band=excluded.overall_band,
      evaluation=excluded.evaluation, user_feedback=null
    where current_row.updated_at <= excluded.updated_at;
end; $$;
revoke all on function public.save_marked_attempt(uuid,uuid,uuid,timestamptz,int,text,int,jsonb) from public;
grant execute on function public.save_marked_attempt(uuid,uuid,uuid,timestamptz,int,text,int,jsonb) to authenticated;

-- The start of an analytics window of p_days days, as an absolute instant.
-- Hours, not calendar days: `now() - make_interval(days => n)` moves by an hour
-- when a DST change falls inside the window, because a day is a calendar day in
-- the session TimeZone. Every analytics function takes its window from here so
-- the arithmetic is written once, and the RLS suite tests this function itself.
create or replace function public.analytics_window_start(p_days integer)
returns timestamptz language sql stable as $$
  select now() - make_interval(hours => p_days * 24);
$$;

-- Class analytics for teachers/admins ---------------------------------------
-- Aggregates persisted responses (§4) over the last p_days days along two
-- dimensions — the prompt's command verb and its owning topic (module) — so a
-- teacher can see where a cohort is struggling: which verbs/topics draw the
-- lowest bands, how many students attempted them, and the overall average.
-- Both dimensions share a `label` field so the client ranks them with one code
-- path. Reviewer-gated (is_reviewer = admin+teacher); reads only what the
-- responses_read policy already exposes to reviewers, but aggregates
-- server-side so no raw student work leaves the database. "Low band" = band ≤ 3
-- (below the HSC "sound" tier), the struggling signal.
create or replace function public.get_class_analytics(p_days integer default 30)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_days    integer := least(greatest(coalesce(p_days, 30), 1), 365);
  -- `now()` directly, NOT `(now() at time zone 'utc')`: that expression returns a
  -- timestamp WITHOUT time zone, and assigning it to a timestamptz re-interprets
  -- the UTC wall clock in the SESSION's TimeZone. On a UTC database (Supabase's
  -- default) it happens to be a no-op; set TimeZone to Australia/Sydney -- a
  -- plausible thing to do for an NSW product -- and every window silently
  -- widens by the offset. now() is already an absolute instant.
  v_since   timestamptz := public.analytics_window_start(v_days);
  v_byverb  jsonb;
  v_bytopic jsonb;
  v_totals  jsonb;
begin
  if not public.is_reviewer() then
    raise exception 'Only admins/teachers can view class analytics';
  end if;

  select coalesce(jsonb_agg(row_obj order by (row_obj->>'attempts')::int desc), '[]'::jsonb)
    into v_byverb
  from (
    select jsonb_build_object(
      'label', coalesce(nullif(btrim(p.verb), ''), 'Unspecified'),
      'attempts', count(*),
      'students', count(distinct r.user_id),
      'avg_mark', round(avg(r.overall_mark)::numeric, 1),
      'avg_band', round(avg(r.overall_band)::numeric, 2),
      'low_band_rate', round(avg((r.overall_band <= 3)::int)::numeric, 3)
    ) as row_obj
    from public.responses r
    join public.prompts p on p.id = r.prompt_id
    where r.created_at >= v_since
      and r.overall_band is not null
    group by coalesce(nullif(btrim(p.verb), ''), 'Unspecified')
  ) sub;

  select coalesce(jsonb_agg(row_obj order by (row_obj->>'attempts')::int desc), '[]'::jsonb)
    into v_bytopic
  from (
    select jsonb_build_object(
      'label', coalesce(nullif(btrim(t.name), ''), 'Uncategorised'),
      'attempts', count(*),
      'students', count(distinct r.user_id),
      'avg_mark', round(avg(r.overall_mark)::numeric, 1),
      'avg_band', round(avg(r.overall_band)::numeric, 2),
      'low_band_rate', round(avg((r.overall_band <= 3)::int)::numeric, 3)
    ) as row_obj
    from public.responses r
    join public.prompts p    on p.id = r.prompt_id
    join public.dot_points d on d.id = p.dot_point_id
    join public.sub_topics s on s.id = d.sub_topic_id
    join public.topics t     on t.id = s.topic_id
    where r.created_at >= v_since
      and r.overall_band is not null
    group by coalesce(nullif(btrim(t.name), ''), 'Uncategorised')
  ) sub;

  select jsonb_build_object(
    'total_attempts', count(*),
    'active_students', count(distinct r.user_id),
    'avg_band', round(avg(r.overall_band)::numeric, 2)
  ) into v_totals
  from public.responses r
  where r.created_at >= v_since
    and r.overall_band is not null;

  return jsonb_build_object('byVerb', v_byverb, 'byTopic', v_bytopic, 'totals', v_totals);
end; $$;

-- Per-student progress for teachers/admins ----------------------------------
-- One student's persisted responses, aggregated by command verb over the last
-- p_days days, so a teacher can see where an individual sits across the
-- cognitive ladder (the client folds these verbs into the six tiers). Same
-- reviewer gate and server-side aggregation as get_class_analytics — only
-- counts/averages leave the database, never the student's writing. Addressed
-- by username so teachers don't need UUIDs.
create or replace function public.get_student_progress(p_username text, p_days integer default 30)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_days   integer := least(greatest(coalesce(p_days, 30), 1), 365);
  v_since  timestamptz := public.analytics_window_start(v_days);
  v_user   uuid;
  v_byverb jsonb;
  v_totals jsonb;
  v_trend  jsonb;
begin
  if not public.is_reviewer() then
    raise exception 'Only admins/teachers can view student progress';
  end if;

  select id into v_user from public.profiles where username = p_username;
  if v_user is null then
    raise exception 'No user with username "%"', p_username;
  end if;

  select coalesce(jsonb_agg(row_obj order by (row_obj->>'attempts')::int desc), '[]'::jsonb)
    into v_byverb
  from (
    select jsonb_build_object(
      'label', coalesce(nullif(btrim(p.verb), ''), 'Unspecified'),
      'attempts', count(*),
      'students', 1,
      'avg_mark', round(avg(r.overall_mark)::numeric, 1),
      'avg_band', round(avg(r.overall_band)::numeric, 2),
      'low_band_rate', round(avg((r.overall_band <= 3)::int)::numeric, 3)
    ) as row_obj
    from public.responses r
    join public.prompts p on p.id = r.prompt_id
    where r.user_id = v_user and r.created_at >= v_since and r.overall_band is not null
    group by coalesce(nullif(btrim(p.verb), ''), 'Unspecified')
  ) sub;

  select jsonb_build_object(
    'total_attempts', count(*),
    'active_students', case when count(*) > 0 then 1 else 0 end,
    'avg_band', round(avg(r.overall_band)::numeric, 2)
  ) into v_totals
  from public.responses r
  where r.user_id = v_user and r.created_at >= v_since and r.overall_band is not null;

  -- Band trend from the append-only history (oldest→newest), capped to the most
  -- recent 100 scored events in the window so the sparkline stays bounded.
  select coalesce(
           jsonb_agg(jsonb_build_object('at', e.created_at, 'band', e.band, 'mark', e.mark)
                     order by e.created_at asc),
           '[]'::jsonb
         )
    into v_trend
  from (
    select created_at, band, mark
    from public.response_events
    where user_id = v_user and created_at >= v_since and band is not null
    order by created_at desc
    limit 100
  ) e;

  return jsonb_build_object(
    'username', p_username, 'byVerb', v_byverb, 'totals', v_totals, 'trend', v_trend
  );
end; $$;

-- Student roster for the Student Progress picker -----------------------------
-- The students who have at least one scored response in the last p_days days,
-- with attempt count, average band and when they were last active — so a
-- teacher can pick from a list instead of typing a username. Reviewer-gated;
-- exposes only usernames + aggregates, never the responses themselves (the same
-- usernames reviewers already see in the Review Queue / Usage Dashboard).
create or replace function public.get_response_students(p_days integer default 30)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_days   integer := least(greatest(coalesce(p_days, 30), 1), 365);
  v_since  timestamptz := public.analytics_window_start(v_days);
  v_result jsonb;
begin
  if not public.is_reviewer() then
    raise exception 'Only admins/teachers can view the student roster';
  end if;

  select coalesce(
           jsonb_agg(row_obj order by (row_obj->>'attempts')::int desc, row_obj->>'username'),
           '[]'::jsonb
         )
    into v_result
  from (
    select jsonb_build_object(
      'username', pr.username,
      'attempts', count(*),
      'avg_band', round(avg(r.overall_band)::numeric, 2),
      'last_active', max(r.created_at)
    ) as row_obj
    from public.responses r
    join public.profiles pr on pr.id = r.user_id
    where r.created_at >= v_since and r.overall_band is not null
    group by pr.username
  ) sub;

  return v_result;
end; $$;

-- ----------------------------------------------------------------------------
-- 12. Schools — shared (pooled) AI quota groups.
--     An admin creates a school, places students AND teachers in it, and can
--     set a pooled daily AI budget for the whole school. Members still have
--     their personal limit (§11); a call must fit under BOTH. A school with
--     daily_ai_limit null has no pooled cap (members are only individually
--     limited), so a school can be used purely as a grouping while budgets
--     are refined over time.
--
--     This section supersedes §11's consume_ai_quota()/get_ai_quota_status()
--     with school-aware versions — on an existing deployment, run this
--     section alone as the migration.
-- ----------------------------------------------------------------------------

create table if not exists public.schools (
  id             uuid primary key default gen_random_uuid(),
  name           text not null unique check (length(trim(name)) > 0),
  -- Pooled daily AI budget shared by every member; null = no pooled cap.
  daily_ai_limit integer check (daily_ai_limit is null or daily_ai_limit >= 0),
  created_at     timestamptz not null default now()
);

alter table public.profiles add column if not exists school_id uuid
  references public.schools(id) on delete set null;
create index if not exists profiles_school_idx on public.profiles(school_id);

-- One counter row per school per UTC day (mirrors ai_usage).
create table if not exists public.school_ai_usage (
  school_id uuid not null references public.schools(id) on delete cascade,
  day       date not null default (now() at time zone 'utc')::date,
  calls     integer not null default 0,
  primary key (school_id, day)
);

alter table public.schools         enable row level security;
alter table public.school_ai_usage enable row level security;

-- A signed-in user reads their OWN school's row, and admins read every row.
-- There is deliberately NO write policy — changes go through the admin RPCs.
--
-- The policy is only half of it. The table grant is withdrawn and only the
-- columns a member needs are granted back, by column:
--   * id, name: what the UI names ("your school") and what joins key on.
--   * plan_status, plan_period_end, plan_cancel_at_period_end: a member's own
--     school licence state, granted in §13 once those columns exist. They are
--     granted there, not here, because this section runs first on a fresh
--     database. applySchoolPlan() (services/authService.ts) reads them through
--     an embedded `school:school_id (...)` select on sign-in, and a member holds
--     the School plan on exactly these fields. The policy above still bounds
--     them to the caller's own school.
--   * WITHHELD from the REST API for everyone, admins included: stripe_subscription_id
--     (the licence's Stripe handle), plan_seats (what the school was billed for),
--     daily_ai_limit (the pool budget), and any column added to schools later
--     unless it is granted on purpose. Admins get those from list_schools()
--     (§28); the seat picture for staff comes from my_school_seats() (§13).
-- Service-role code bypasses RLS and grants alike, so the webhook and the API
-- are unaffected. A select that names a withheld column, or `select *`, is
-- refused outright rather than returning a partial row.
drop policy if exists schools_read on public.schools;
create policy schools_read on public.schools
  for select using (
    public.is_admin()
    or id = (select p.school_id from public.profiles p where p.id = auth.uid())
  );

revoke all on public.schools from anon, authenticated;
grant select (id, name) on public.schools to authenticated;

-- Pool usage: your own school's rows, or any row for admins. A teacher was
-- able to read another school's pooled usage, day by day, through this policy.
drop policy if exists school_ai_usage_read on public.school_ai_usage;
create policy school_ai_usage_read on public.school_ai_usage
  for select using (
    public.is_admin()
    or school_id = (select school_id from public.profiles where id = auth.uid())
  );
-- No insert/update policies: the only write path is consume_ai_quota().

-- Atomically consume one call from the caller's personal budget AND (when the
-- caller's school sets a pooled limit) the school's shared pool. The verdict
-- carries `scope` so the proxy can say WHICH budget ran out. Supersedes §11.
create or replace function public.consume_ai_quota()
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_user         uuid := auth.uid();
  v_day          date := (now() at time zone 'utc')::date;
  v_limit        integer;
  v_used         integer;
  v_school       uuid;
  v_school_limit integer;
  v_school_used  integer;
begin
  if v_user is null then
    raise exception 'Not authenticated';
  end if;

  v_limit := coalesce(public.resolve_ai_quota(v_user), 50);

  if v_limit <= 0 then
    return jsonb_build_object('allowed', false, 'used', 0, 'limit', 0, 'scope', 'user');
  end if;

  select p.school_id, s.daily_ai_limit into v_school, v_school_limit
    from public.profiles p
    left join public.schools s on s.id = p.school_id
   where p.id = v_user;

  -- A zero pooled budget blocks every member before any unit is spent.
  if v_school is not null and v_school_limit is not null and v_school_limit <= 0 then
    return jsonb_build_object('allowed', false, 'used', 0, 'limit', 0, 'scope', 'school');
  end if;

  -- Personal spend: the conditional ON CONFLICT update makes
  -- check-and-increment a single statement, so concurrent calls cannot
  -- double-spend the last unit.
  insert into public.ai_usage (user_id, day, calls)
  values (v_user, v_day, 1)
  on conflict (user_id, day) do update
    set calls = ai_usage.calls + 1
    where ai_usage.calls < v_limit
  returning calls into v_used;

  if v_used is null then
    select calls into v_used from public.ai_usage
     where user_id = v_user and day = v_day;
    return jsonb_build_object('allowed', false, 'used', coalesce(v_used, v_limit),
                              'limit', v_limit, 'scope', 'user');
  end if;

  -- Pooled school spend (same atomic pattern). Runs only when a pooled limit
  -- is set; a school with daily_ai_limit null is grouping-only.
  if v_school is not null and v_school_limit is not null then
    insert into public.school_ai_usage (school_id, day, calls)
    values (v_school, v_day, 1)
    on conflict (school_id, day) do update
      set calls = school_ai_usage.calls + 1
      where school_ai_usage.calls < v_school_limit
    returning calls into v_school_used;

    if v_school_used is null then
      -- Pool exhausted: hand back the personal unit spent above (same
      -- transaction, so this can never under-count).
      update public.ai_usage set calls = greatest(calls - 1, 0)
       where user_id = v_user and day = v_day;
      select calls into v_school_used from public.school_ai_usage
       where school_id = v_school and day = v_day;
      return jsonb_build_object('allowed', false,
                                'used', coalesce(v_school_used, v_school_limit),
                                'limit', v_school_limit, 'scope', 'school');
    end if;
  end if;

  return jsonb_build_object('allowed', true, 'used', v_used, 'limit', v_limit, 'scope', 'user');
end; $$;

-- Weighted AI spend (round 2, handwritten answers). A transcription costs
-- several units of the daily allowance, charged BEFORE the provider call
-- because the token count is unknown until after it (projectDocs/cost-model.md).
-- The units are worked out on the server from the request's page count
-- (api/_lib/handwriting.ts), never taken from the client.
--
-- consume_ai_quota_units(p_units) is consume_ai_quota() with a unit count. It is a
-- NEW function, not a default-argument overload: an overload with a default would
-- make the no-argument call ambiguous. Same two budgets, same order, same hand-back
-- when the school pool is spent. A call that would take the caller past the limit
-- is refused WITHOUT spending anything, so a refused transcription never leaves
-- a partial charge behind.
create or replace function public.consume_ai_quota_units(p_units integer)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_user         uuid := auth.uid();
  v_day          date := (now() at time zone 'utc')::date;
  v_limit        integer;
  v_used         integer;
  v_school       uuid;
  v_school_limit integer;
  v_school_used  integer;
begin
  if v_user is null then
    raise exception 'Not authenticated';
  end if;
  if p_units is null or p_units < 1 or p_units > 50 then
    raise exception 'consume_ai_quota_units: p_units must be between 1 and 50';
  end if;

  v_limit := coalesce(public.resolve_ai_quota(v_user), 50);

  if v_limit <= 0 then
    return jsonb_build_object('allowed', false, 'used', 0, 'limit', 0, 'scope', 'user',
                              'units', p_units);
  end if;

  select p.school_id, s.daily_ai_limit into v_school, v_school_limit
    from public.profiles p
    left join public.schools s on s.id = p.school_id
   where p.id = v_user;

  if v_school is not null and v_school_limit is not null and v_school_limit <= 0 then
    return jsonb_build_object('allowed', false, 'used', 0, 'limit', 0, 'scope', 'school',
                              'units', p_units);
  end if;

  -- A call larger than the whole personal allowance can never fit, so it is
  -- refused before anything is written (the insert below would otherwise add
  -- a row with more calls than the limit).
  if p_units > v_limit then
    select calls into v_used from public.ai_usage
     where user_id = v_user and day = v_day;
    return jsonb_build_object('allowed', false, 'used', coalesce(v_used, 0),
                              'limit', v_limit, 'scope', 'user', 'units', p_units);
  end if;

  insert into public.ai_usage (user_id, day, calls)
  values (v_user, v_day, p_units)
  on conflict (user_id, day) do update
    set calls = ai_usage.calls + p_units
    where ai_usage.calls + p_units <= v_limit
  returning calls into v_used;

  if v_used is null then
    select calls into v_used from public.ai_usage
     where user_id = v_user and day = v_day;
    return jsonb_build_object('allowed', false, 'used', coalesce(v_used, v_limit),
                              'limit', v_limit, 'scope', 'user', 'units', p_units);
  end if;

  if v_school is not null and v_school_limit is not null then
    insert into public.school_ai_usage (school_id, day, calls)
    values (v_school, v_day, p_units)
    on conflict (school_id, day) do update
      set calls = school_ai_usage.calls + p_units
      where school_ai_usage.calls + p_units <= v_school_limit
    returning calls into v_school_used;

    if v_school_used is null then
      -- Pool exhausted: hand back the personal units spent above (same
      -- transaction, so this can never under-count).
      update public.ai_usage set calls = greatest(calls - p_units, 0)
       where user_id = v_user and day = v_day;
      select calls into v_school_used from public.school_ai_usage
       where school_id = v_school and day = v_day;
      return jsonb_build_object('allowed', false,
                                'used', coalesce(v_school_used, v_school_limit),
                                'limit', v_school_limit, 'scope', 'school',
                                'units', p_units);
    end if;
  end if;

  return jsonb_build_object('allowed', true, 'used', v_used, 'limit', v_limit,
                            'scope', 'user', 'units', p_units);
end; $$;

revoke all on function public.consume_ai_quota_units(integer) from public, anon;
grant execute on function public.consume_ai_quota_units(integer) to authenticated;

-- Give back units spent by consume_ai_quota_units() when the provider call then
-- fails before an answer exists. Takes them off p_user's own row for today, and
-- off the school pool row when the school is pooled; never below zero.
--
-- SERVER ONLY. Callable by service_role and nobody else, the same as
-- refund_evaluation(). A refund an end user could call would be an unlimited-quota
-- hole: a signed-in student could give back every unit they spend, and the daily
-- allowance would never run out. The API decides when a refund is owed and calls
-- this with the service-role key (api/_lib/quota.ts refundAiQuotaUnits), passing
-- the verified user id, never a token the user supplies.
drop function if exists public.refund_ai_quota_units(integer);
create or replace function public.refund_ai_quota_units(p_user uuid, p_units integer)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_day         date := (now() at time zone 'utc')::date;
  v_school      uuid;
  v_used        integer;
begin
  if p_user is null then
    raise exception 'refund_ai_quota_units: p_user is required';
  end if;
  if p_units is null or p_units < 1 or p_units > 50 then
    raise exception 'refund_ai_quota_units: p_units must be between 1 and 50';
  end if;

  update public.ai_usage
     set calls = greatest(calls - p_units, 0)
   where user_id = p_user and day = v_day
  returning calls into v_used;

  select p.school_id into v_school
    from public.profiles p
    join public.schools s on s.id = p.school_id
   where p.id = p_user and s.daily_ai_limit is not null;
  if v_school is not null then
    update public.school_ai_usage
       set calls = greatest(calls - p_units, 0)
     where school_id = v_school and day = v_day;
  end if;

  return jsonb_build_object('refunded', v_used is not null, 'used', coalesce(v_used, 0),
                            'units', p_units);
end; $$;

revoke all on function public.refund_ai_quota_units(uuid, integer) from public, anon, authenticated;
grant execute on function public.refund_ai_quota_units(uuid, integer) to service_role;

-- Read-only status for UI display (does not consume). Supersedes §11: adds a
-- `school` block (null for users not in a school) so the client can show the
-- shared pool alongside the personal allowance.
create or replace function public.get_ai_quota_status()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_user         uuid := auth.uid();
  v_day          date := (now() at time zone 'utc')::date;
  v_limit        integer;
  v_used         integer;
  v_school       uuid;
  v_school_name  text;
  v_school_limit integer;
  v_school_used  integer;
begin
  if v_user is null then
    raise exception 'Not authenticated';
  end if;
  v_limit := coalesce(public.resolve_ai_quota(v_user), 50);
  select calls into v_used from public.ai_usage
   where user_id = v_user and day = v_day;

  select s.id, s.name, s.daily_ai_limit into v_school, v_school_name, v_school_limit
    from public.profiles p
    join public.schools s on s.id = p.school_id
   where p.id = v_user;
  if v_school is not null then
    select calls into v_school_used from public.school_ai_usage
     where school_id = v_school and day = v_day;
  end if;

  return jsonb_build_object(
    'used', coalesce(v_used, 0),
    'limit', v_limit,
    'remaining', greatest(v_limit - coalesce(v_used, 0), 0),
    'school', case when v_school is null then null else jsonb_build_object(
      'name', v_school_name,
      'used', coalesce(v_school_used, 0),
      'limit', v_school_limit
    ) end
  );
end; $$;

-- Admin management ------------------------------------------------------------

-- Create a school (optionally with a pooled daily limit). Returns its id.
create or replace function public.create_school(p_name text, p_limit integer default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_id uuid;
begin
  if not public.is_admin() then
    raise exception 'Only admins can create schools';
  end if;
  if p_name is null or length(trim(p_name)) = 0 then
    raise exception 'School name is required';
  end if;
  if p_limit is not null and p_limit < 0 then
    raise exception 'Limit must be null (no pooled cap) or a non-negative integer';
  end if;
  insert into public.schools (name, daily_ai_limit)
  values (trim(p_name), p_limit)
  returning id into v_id;
  return v_id;
end; $$;

-- Set (or clear, with null) a school's pooled daily limit, by name.
create or replace function public.set_school_ai_quota(p_name text, p_limit integer)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then
    raise exception 'Only admins can change school quotas';
  end if;
  if p_limit is not null and p_limit < 0 then
    raise exception 'Limit must be null (no pooled cap) or a non-negative integer';
  end if;
  update public.schools set daily_ai_limit = p_limit where name = trim(p_name);
  if not found then
    raise exception 'No school named "%"', p_name;
  end if;
end; $$;

-- Place a user in a school (or remove them, with a null school name).
-- Addressed by username + school name for admin-console usability.
create or replace function public.assign_user_school(p_username text, p_school_name text)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_school uuid;
begin
  if not public.is_admin() then
    raise exception 'Only admins can assign users to schools';
  end if;
  if p_school_name is not null then
    select id into v_school from public.schools where name = trim(p_school_name);
    if v_school is null then
      raise exception 'No school named "%"', p_school_name;
    end if;
  end if;
  update public.profiles set school_id = v_school where username = p_username;
  if not found then
    raise exception 'No user with username "%"', p_username;
  end if;
end; $$;

-- Reviewer-gated overview for the admin dashboard: every school with its
-- member count and today's pooled usage.
create or replace function public.list_schools()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_result jsonb;
begin
  if not public.is_reviewer() then
    raise exception 'Only admins/teachers can list schools';
  end if;
  select coalesce(jsonb_agg(row_obj order by row_obj->>'name'), '[]'::jsonb)
    into v_result
  from (
    select jsonb_build_object(
      'id', s.id,
      'name', s.name,
      'daily_ai_limit', s.daily_ai_limit,
      'members', (select count(*) from public.profiles p where p.school_id = s.id),
      'used_today', coalesce((
        select u.calls from public.school_ai_usage u
         where u.school_id = s.id and u.day = (now() at time zone 'utc')::date), 0)
    ) as row_obj
    from public.schools s
  ) sub;
  return v_result;
end; $$;

-- =============================================================================
-- §13 · Stripe billing integration
--
-- Adds Stripe-related columns to profiles and a subscriptions table that the
-- Stripe webhook handler (api/stripe-webhook.ts) writes to.  The client
-- reads `stripe_plan` from the profile to resolve entitlements; the rest is
-- bookkeeping so the admin dashboard can display billing state.
-- =============================================================================

-- Extend profiles with Stripe identity and plan cache.
alter table public.profiles
  add column if not exists stripe_customer_id  text,
  add column if not exists stripe_plan         text not null default 'free',
  add column if not exists plan_period_end     timestamptz;

create unique index if not exists profiles_stripe_customer_idx
  on public.profiles (stripe_customer_id) where stripe_customer_id is not null;

-- School seat licences: a teacher/admin buys N seats for their school; every
-- member of that school (profiles.school_id, §12) holds the 'school' plan
-- while the subscription is active. Seats are the billed quantity — member
-- counts are visible to reviewers for true-up, not hard-enforced per login.
alter table public.schools
  add column if not exists stripe_subscription_id text,
  add column if not exists plan_seats             integer not null default 0,
  add column if not exists plan_status            text not null default 'none',
  add column if not exists plan_period_end        timestamptz;

-- Whether the licence is set to lapse at the end of the paid period.  Stripe
-- keeps a cancelling subscription at status 'active' right up to the boundary,
-- so `plan_status` alone cannot tell "renews on this date" from "ends on this
-- date" — and the admin dashboard was saying "renews" for a licence that was
-- about to drop a whole school back to the free tier.  Mirrors
-- `subscriptions.cancel_at_period_end` for the school row.
alter table public.schools
  add column if not exists plan_cancel_at_period_end boolean not null default false;

-- A member's own school licence state, granted back to the client (§12 withdrew
-- the table grant). Only these three of the licence columns: stripe_subscription_id
-- and plan_seats stay withheld, and daily_ai_limit (§12) too. applySchoolPlan()
-- in services/authService.ts reads exactly these three on sign-in, through an
-- embedded select, and a member's School plan depends on them; the schools_read
-- policy keeps the read to the caller's own school. Repeatable on re-apply.
grant select (plan_status, plan_period_end, plan_cancel_at_period_end)
  on public.schools to authenticated;

-- Supersedes §11's resolve_ai_quota with a LICENCE-aware version.
--
-- §11 grants the paid floor on `profiles.stripe_plan` alone, which the
-- Stripe webhook only ever writes for the person who paid. Every OTHER member
-- of a licensed school holds the school plan through their membership — that is
-- how caller_plan() (§17) and has_unlimited_evaluations() (§14) both resolve it
-- — so their profile still says 'free' and they were metered at the student
-- default while the plan comparison promised them the paid allowance. A school
-- bought a licence and its students were held to the free tier's AI budget.
--
-- Defined HERE rather than in §11 because it reads schools.plan_status, which
-- the alter above has only just added; §11's copy is valid on a fresh database
-- and this replaces it moments later, the same layering §12 uses for
-- consume_ai_quota. The grace period matches every other licence check:
-- past_due keeps the floor while Stripe retries.
create or replace function public.resolve_ai_quota(p_user uuid)
returns integer language sql stable security definer set search_path = public as $$
  select coalesce(
    p.daily_ai_quota,
    case
      when coalesce(p.stripe_plan, 'free') in ('plus', 'school')
        or coalesce(s.plan_status, 'none') in ('active', 'trialing', 'past_due')
        then greatest(coalesce(l.daily_limit, 50), 150)
      else l.daily_limit
    end,
    50)
  from public.profiles p
  left join public.ai_quota_limits l on l.role = p.role
  left join public.schools s on s.id = p.school_id
  where p.id = p_user;
$$;

revoke all on function public.resolve_ai_quota(uuid) from public, anon;
grant execute on function public.resolve_ai_quota(uuid) to authenticated;

-- Supersedes §12's list_schools with the LICENCE columns attached.
--
-- §12 returns a school's AI pool and nothing about what it bought, so the app
-- had no way to answer the two questions a licence actually raises: is it still
-- live, and are there more members than paid seats? The schema comment above
-- promises "member counts are visible to reviewers for true-up" — this is what
-- makes that true rather than aspirational. Whoever manages the licence would
-- otherwise be reading it out of the Stripe dashboard and counting members by
-- hand.
create or replace function public.list_schools()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_result jsonb;
begin
  if not public.is_reviewer() then
    raise exception 'Only admins/teachers can list schools';
  end if;
  select coalesce(jsonb_agg(row_obj order by row_obj->>'name'), '[]'::jsonb)
    into v_result
  from (
    select jsonb_build_object(
      'id', s.id,
      'name', s.name,
      'daily_ai_limit', s.daily_ai_limit,
      'members', (select count(*) from public.profiles p where p.school_id = s.id),
      'used_today', coalesce((
        select u.calls from public.school_ai_usage u
         where u.school_id = s.id and u.day = (now() at time zone 'utc')::date), 0),
      'plan_status', s.plan_status,
      'plan_seats', s.plan_seats,
      'plan_period_end', s.plan_period_end,
      'plan_cancel_at_period_end', s.plan_cancel_at_period_end
    ) as row_obj
    from public.schools s
  ) sub;
  return v_result;
end; $$;

-- Detailed subscription record — one active row per user. Kept in sync by
-- the webhook handler on customer.subscription.created/updated/deleted.
create table if not exists public.subscriptions (
  id                    text primary key,        -- Stripe subscription ID (sub_…)
  user_id               uuid not null references public.profiles (id) on delete cascade,
  stripe_customer_id    text not null,
  status                text not null,           -- active | past_due | canceled | …
  price_id              text not null,
  plan                  text not null default 'plus',
  current_period_start  timestamptz not null,
  current_period_end    timestamptz not null,
  cancel_at_period_end  boolean not null default false,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now()
);

-- Seat count for school licences (quantity on the Stripe subscription item);
-- 1 for individual Plus subscriptions.
alter table public.subscriptions add column if not exists seats integer not null default 1;

create index if not exists subscriptions_user_idx on public.subscriptions (user_id);

-- RLS: users can read their own subscription, admins can read all.
alter table public.subscriptions enable row level security;

drop policy if exists "Users read own subscriptions" on public.subscriptions;
create policy "Users read own subscriptions"
  on public.subscriptions for select
  using (auth.uid() = user_id);

drop policy if exists "Admins read all subscriptions" on public.subscriptions;
create policy "Admins read all subscriptions"
  on public.subscriptions for select
  using (public.is_admin());

-- Webhook handler writes via service-role key, so no insert/update policy
-- is needed for authenticated users.

-- Helper: resolve a user's active plan from their subscription state.
-- Returns 'plus' | 'school' | 'free'.  Called from getUserPlan on the
-- client via the profile's stripe_plan column (cached by the webhook).
-- `past_due` keeps the plan: Stripe is still retrying the charge (grace
-- period) — mirrors the webhook's handleSubscriptionUpsert rule.
-- `set search_path` is not optional on a SECURITY DEFINER function: without it the
-- caller controls name resolution inside a body running with the owner's rights.
-- This was the only definer function in the file missing it (Supabase's own
-- database linter flags it as `function_search_path_mutable`).
create or replace function public.resolve_stripe_plan(p_user_id uuid)
returns text language sql stable security definer set search_path = public as $$
  select coalesce(
    (select s.plan from public.subscriptions s
      where s.user_id = p_user_id
        and s.status in ('active', 'trialing', 'past_due')
      order by s.current_period_end desc
      limit 1),
    'free'
  );
$$;

-- Locked down to signed-in callers. These take an ARBITRARY user id, so left open
-- anyone holding the anon key — which ships in the client bundle — could
-- enumerate any user's plan or quota by uuid.
--
-- `from public, anon` deliberately, not `from public`: Supabase grants EXECUTE to
-- anon and authenticated explicitly, via ALTER DEFAULT PRIVILEGES at creation
-- time. Revoking the PUBLIC grant leaves that explicit anon grant untouched and
-- changes nothing on a real project.
revoke all on function public.resolve_stripe_plan(uuid) from public, anon;
grant execute on function public.resolve_stripe_plan(uuid) to authenticated;

-- Webhook event ledger — makes delivery idempotent.  Stripe guarantees
-- AT-LEAST-once delivery and no ordering, so the same event can arrive twice
-- (a retry after a slow response) and an older event can arrive after a newer
-- one.  api/stripe-webhook.ts claims each event id here before handling it and
-- releases the claim if handling throws, so a genuine failure is still retried.
create table if not exists public.stripe_events (
  id             text primary key,          -- Stripe event ID (evt_…)
  type           text not null,
  event_created  timestamptz,               -- event.created, for ordering
  received_at    timestamptz not null default now()
);

-- processed_at is stamped once the handler has returned. A claim that is never
-- stamped belongs to a handler that died midway (a Vercel timeout, an OOM, a
-- deploy swap), and a redelivery takes it over once it is older than the lease
-- (api/_lib/stripeLedger.ts). The DEFAULT exists only so that rows written
-- before this column are stamped with the migration time and read as finished:
-- without it, every historical event would look abandoned and be replayed. The
-- default is then dropped, so the webhook's insert (which names no processed_at)
-- leaves a new claim unfinished. Re-running this block changes nothing: the add
-- skips the default on an existing column, and dropping an absent default is a no-op.
alter table public.stripe_events
  add column if not exists processed_at timestamptz default now();
alter table public.stripe_events
  alter column processed_at drop default;

alter table public.stripe_events enable row level security;
-- Service-role writes only; readable by reviewers for delivery debugging.
drop policy if exists "Reviewers read stripe events" on public.stripe_events;
create policy "Reviewers read stripe events"
  on public.stripe_events for select
  using (public.is_reviewer());

-- Ordering guard: the timestamp of the newest event applied to this
-- subscription row.  handleSubscriptionUpsert refuses to apply an event older
-- than this, so a delayed `customer.subscription.updated` cannot resurrect a
-- plan that a later `deleted` already ended.
alter table public.subscriptions
  add column if not exists last_event_at timestamptz;

-- The seat picture a STAFF member needs for their own school, and nothing about
-- the people in it. list_schools() above answers for every school at once, so it
-- is no fit for this: it would hand a teacher every other school's licence. And
-- a teacher cannot count their own school's members through RLS (profiles_read
-- shows them only their own row and the students in their classes).
--
-- It takes NO school argument on purpose: the school is the caller's own
-- profiles.school_id, so there is no id to guess and nothing to enumerate.
-- Returns null for staff with no school (nothing to warn about) and refuses
-- everyone else. `purchaser` tells the client whether the caller bought the
-- licence, because only the purchaser can open the billing portal (the portal
-- looks up profiles.stripe_customer_id).
--
-- Whether a member beyond the paid seats keeps the School plan is decided by
-- caller_plan() (§17), has_unlimited_evaluations() (§14) and resolve_ai_quota()
-- (above), none of which counts seats. The over-seat notice says so.
create or replace function public.my_school_seats()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_user   uuid := auth.uid();
  v_role   app_role;
  v_school uuid;
  v_result jsonb;
begin
  if v_user is null then
    raise exception 'Not authenticated';
  end if;

  select p.role, p.school_id into v_role, v_school
    from public.profiles p
   where p.id = v_user;

  if v_role is null or v_role not in ('admin', 'teacher') then
    raise exception 'Only staff can see their school''s seat count';
  end if;
  if v_school is null then
    return null;
  end if;

  select jsonb_build_object(
      'plan_status', s.plan_status,
      'plan_seats',  s.plan_seats,
      'members', (select count(*) from public.profiles m where m.school_id = s.id),
      'purchaser', exists (
        select 1 from public.subscriptions sub
         where sub.user_id = v_user
           and sub.id = s.stripe_subscription_id)
    )
    into v_result
    from public.schools s
   where s.id = v_school;

  return v_result;
end; $$;

revoke all on function public.my_school_seats() from public, anon;
grant execute on function public.my_school_seats() to authenticated;

-- One open Checkout Session per user (monetisation review §21).
--
-- Each user's most recent Checkout Session that may still be paid. api/create-checkout
-- swaps its new session into this row and expires the one it displaces, so a second
-- Upgrade press, or a second tab, cannot leave two payable sessions for one person.
-- One row per user is the point: the swap is a compare-and-set on session_id, so two
-- concurrent checkouts cannot both believe they displaced the same session. The
-- logic lives in api/_lib/openCheckout.ts.
--
-- Written and read by the API with the service role ONLY. RLS is on with no policy,
-- so a browser session reads nothing and writes nothing even if a grant is added by
-- mistake; the grant is withdrawn as well. Nothing here is shown to a user.
create table if not exists public.checkout_sessions (
  user_id      uuid primary key references public.profiles (id) on delete cascade,
  session_id   text not null,               -- Stripe Checkout Session id (cs_…)
  recorded_at  timestamptz not null default now()
);

alter table public.checkout_sessions enable row level security;
revoke all on public.checkout_sessions from anon, authenticated;

-- Billing incidents: things the webhook saw that the customer and the operator both
-- need to know about, and that no code should decide alone. An incident never cancels
-- a subscription and never refunds anything; it sits here until an operator resolves it
-- in the Stripe Dashboard and sets resolved_at (docs/stripesetup.md, "When a billing
-- incident is open").
--
--   duplicate_subscription    one user holds more than one live subscription (§21, §22)
--   duplicate_school_licence  a school's licence was replaced while another was still live
--   customer_mismatch        a profile already linked to one Stripe customer was offered
--                            another; the plan was still applied (§24)
--
-- Written by the webhook with the service role. Admins read them (the Billing overview);
-- nothing else does. One OPEN incident per user and kind, and one per school and kind,
-- so a redelivered webhook cannot pile up copies of the same finding.
create table if not exists public.billing_incidents (
  id                uuid primary key default gen_random_uuid(),
  kind              text not null
                      check (kind in ('duplicate_subscription', 'duplicate_school_licence', 'customer_mismatch')),
  user_id           uuid references public.profiles (id) on delete set null,
  school_id         uuid references public.schools (id) on delete set null,
  subscription_ids  text[] not null default '{}',
  detail            text not null check (char_length(detail) between 1 and 1000),
  detected_at       timestamptz not null default now(),
  resolved_at       timestamptz,
  resolution_note   text check (resolution_note is null or char_length(resolution_note) <= 1000)
);

create unique index if not exists billing_incidents_open_user_idx
  on public.billing_incidents (user_id, kind)
  where resolved_at is null and user_id is not null;
create unique index if not exists billing_incidents_open_school_idx
  on public.billing_incidents (school_id, kind)
  where resolved_at is null and school_id is not null;

alter table public.billing_incidents enable row level security;

drop policy if exists "Admins read billing incidents" on public.billing_incidents;
create policy "Admins read billing incidents"
  on public.billing_incidents for select
  using (public.is_admin());

-- No insert/update/delete policy on purpose: the webhook writes with the service role.
revoke all on public.billing_incidents from anon, authenticated;
grant select on public.billing_incidents to authenticated;

-- =============================================================================
-- §14 · Free-tier evaluation limit (server-side)
--
-- The paywall's headline limit — 5 marked answers a day on the free plan — was
-- only ever counted in localStorage, so clearing site data reset it.  This is
-- the authoritative counter: api/gemini.ts spends one unit per evaluation
-- request before the provider call is made.  The client keeps its own optimistic
-- count purely so the UI can say "3 of 5 left" without a round trip.
--
-- Distinct from the AI quota (§11–12), which meters TOTAL provider calls to
-- protect the budget.  This meters one product feature to protect the paywall,
-- and only bites on the free tier.
-- =============================================================================

create table if not exists public.evaluation_usage (
  user_id      uuid not null references public.profiles (id) on delete cascade,
  day          date not null,
  evaluations  integer not null default 0,
  primary key (user_id, day)
);

alter table public.evaluation_usage enable row level security;

-- Your own usage, or any row for reviewers. No write policy: the only write
-- path is consume_evaluation() below.
drop policy if exists "Users read own evaluation usage" on public.evaluation_usage;
create policy "Users read own evaluation usage"
  on public.evaluation_usage for select
  using (user_id = auth.uid() or public.is_reviewer());

-- Adjustable commercial settings.  The paywall's numbers used to be constants
-- compiled into two places (this file and the client bundle), so changing the
-- free allowance meant a migration AND a release.  This table makes the ones
-- worth tuning live: an admin changes a row, and the next evaluation is metered
-- against the new value.  The shipped default stays in the function below, so a
-- database with no row behaves exactly as before.
create table if not exists public.plan_settings (
  key         text primary key,
  value       integer not null,
  updated_at  timestamptz not null default now(),
  updated_by  uuid references public.profiles (id) on delete set null
);

alter table public.plan_settings enable row level security;

-- Readable by anyone signed in (the client shows the number it is held to);
-- writable only through set_plan_setting() below, which checks for admin.
drop policy if exists "Signed-in users read plan settings" on public.plan_settings;
create policy "Signed-in users read plan settings"
  on public.plan_settings for select
  using (auth.role() = 'authenticated');

-- One-off, October 2026: move the student and teacher AI allowances to the new
-- defaults (§11) on a database that still holds the old ones. Run once, marked by
-- a plan_settings row, so re-applying this file never undoes a value an admin
-- sets afterwards. A role an admin had already moved off the old default is left
-- as it is.
do $$
begin
  if not exists (select 1 from public.plan_settings where key = 'migrated_ai_quota_2026_10') then
    update public.ai_quota_limits set daily_limit = 30 where role = 'student' and daily_limit = 60;
    update public.ai_quota_limits set daily_limit = 200 where role = 'teacher' and daily_limit = 400;
    insert into public.plan_settings (key, value) values ('migrated_ai_quota_2026_10', 1)
    on conflict (key) do nothing;
  end if;
end $$;

-- Daily free-tier evaluation allowance.  The DEFAULT below must match
-- FREE_TIER_EVAL_LIMIT in services/planLimits.ts (pinned by
-- tests/unit/entitlementConstants.test.ts); a plan_settings row overrides it
-- for this deployment without a code change.
create or replace function public.free_evaluation_limit()
returns integer language sql stable security definer set search_path = public as $$
  select coalesce(
    (select value from public.plan_settings where key = 'free_evaluation_limit'),
    3
  );
$$;

-- Admin-only setter, so the allowance can be tuned from the app rather than
-- the SQL editor.  Bounded: a negative allowance is meaningless and an absurd
-- one is almost certainly a typo that would quietly give the product away.
create or replace function public.set_plan_setting(p_key text, p_value integer)
returns integer language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then
    raise exception 'Only admins can change plan settings';
  end if;
  if p_key not in ('free_evaluation_limit') then
    raise exception 'Unknown plan setting %', p_key;
  end if;
  if p_value is null or p_value < 0 or p_value > 1000 then
    raise exception 'Plan setting % out of range (0-1000)', p_key;
  end if;

  insert into public.plan_settings (key, value, updated_by)
  values (p_key, p_value, auth.uid())
  on conflict (key) do update
    set value = excluded.value, updated_at = now(), updated_by = excluded.updated_by;

  return p_value;
end; $$;

revoke all on function public.set_plan_setting(text, integer) from public;
grant execute on function public.set_plan_setting(text, integer) to authenticated;

-- True when the user should never be metered: staff (content authors need the
-- tool to work), a personal paid plan, or membership of a school whose licence
-- is live.  Mirrors getUserPlan() in services/entitlements.ts, including the
-- past_due grace period.
create or replace function public.has_unlimited_evaluations(p_user uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1
      from public.profiles p
      left join public.schools s on s.id = p.school_id
     where p.id = p_user
       and (
         p.role in ('admin', 'teacher')
         or coalesce(p.stripe_plan, 'free') in ('plus', 'school')
         or coalesce(s.plan_status, 'none') in ('active', 'trialing', 'past_due')
       )
  );
$$;

-- Locked down to signed-in callers. These take an ARBITRARY user id, so left open
-- anyone holding the anon key — which ships in the client bundle — could
-- enumerate any user's plan or quota by uuid.
--
-- `from public, anon` deliberately, not `from public`: Supabase grants EXECUTE to
-- anon and authenticated explicitly, via ALTER DEFAULT PRIVILEGES at creation
-- time. Revoking the PUBLIC grant leaves that explicit anon grant untouched and
-- changes nothing on a real project.
revoke all on function public.has_unlimited_evaluations(uuid) from public, anon;
grant execute on function public.has_unlimited_evaluations(uuid) to authenticated;

-- Atomically spend one evaluation from the caller's daily free allowance.
-- Returns { allowed, used, limit, unlimited }.  The conditional ON CONFLICT
-- update makes check-and-increment a single statement, so two tabs racing the
-- last free evaluation cannot both win (same pattern as consume_ai_quota).
create or replace function public.consume_evaluation()
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_user  uuid := auth.uid();
  v_limit integer := public.free_evaluation_limit();
  v_used  integer;
begin
  if v_user is null then
    raise exception 'Not authenticated';
  end if;

  if public.has_unlimited_evaluations(v_user) then
    return jsonb_build_object('allowed', true, 'used', 0, 'limit', -1, 'unlimited', true);
  end if;

  -- A zero allowance has to refuse the FIRST evaluation too. The conditional
  -- ON CONFLICT below guards the update branch only, so on a deployment that
  -- set free_evaluation_limit to 0 the day's first request still inserted a row
  -- with 1 and was allowed — one free marking a day out of a paywall that was
  -- meant to be closed.
  if v_limit <= 0 then
    return jsonb_build_object('allowed', false, 'used', 0, 'limit', v_limit, 'unlimited', false);
  end if;

  insert into public.evaluation_usage (user_id, day, evaluations)
  values (v_user, (now() at time zone 'utc')::date, 1)
  on conflict (user_id, day) do update
    set evaluations = evaluation_usage.evaluations + 1
    where evaluation_usage.evaluations < v_limit
  returning evaluations into v_used;

  if v_used is null then
    -- Conditional update matched nothing: today's allowance is spent.
    select evaluations into v_used
      from public.evaluation_usage
     where user_id = v_user and day = (now() at time zone 'utc')::date;
    return jsonb_build_object(
      'allowed', false, 'used', coalesce(v_used, v_limit), 'limit', v_limit, 'unlimited', false);
  end if;

  return jsonb_build_object(
    'allowed', true, 'used', v_used, 'limit', v_limit, 'unlimited', false);
end; $$;

-- Give back one evaluation spent by consume_evaluation() when the marking call
-- then fails before an answer exists (AI quota refused, provider error). Takes
-- one off today's counter for p_user, never below zero. A no-op when the user
-- has no row today or is unlimited (never metered, so nothing to refund).
--
-- SERVER ONLY. Callable by service_role and nobody else: a refund an end user
-- could call would let a free account mark an answer, refund it, and repeat
-- for unlimited free evaluations. The API decides when a refund is owed and
-- calls this with the service-role key (api/_lib/quota.ts refundEvaluation).
drop function if exists public.refund_evaluation();
create or replace function public.refund_evaluation(p_user uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_used  integer;
begin
  if p_user is null then
    raise exception 'refund_evaluation: p_user is required';
  end if;

  if public.has_unlimited_evaluations(p_user) then
    return jsonb_build_object('refunded', false, 'used', 0, 'unlimited', true);
  end if;

  update public.evaluation_usage
     set evaluations = greatest(evaluations - 1, 0)
   where user_id = p_user and day = (now() at time zone 'utc')::date
  returning evaluations into v_used;

  return jsonb_build_object(
    'refunded', v_used is not null, 'used', coalesce(v_used, 0), 'unlimited', false);
end; $$;

revoke all on function public.refund_evaluation(uuid) from public, anon, authenticated;
grant execute on function public.refund_evaluation(uuid) to service_role;

-- Read-only view of today's evaluation allowance (does not consume), so the
-- client can show an accurate count instead of trusting localStorage.
create or replace function public.get_evaluation_status()
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_user  uuid := auth.uid();
  v_limit integer := public.free_evaluation_limit();
  v_used  integer;
begin
  if v_user is null then
    raise exception 'Not authenticated';
  end if;

  if public.has_unlimited_evaluations(v_user) then
    return jsonb_build_object('used', 0, 'limit', -1, 'unlimited', true);
  end if;

  select evaluations into v_used
    from public.evaluation_usage
   where user_id = v_user and day = (now() at time zone 'utc')::date;

  return jsonb_build_object(
    'used', coalesce(v_used, 0), 'limit', v_limit, 'unlimited', false);
end; $$;

-- =============================================================================
-- §15 · User agreement acceptance and onboarding
--
-- The durable record of which agreement version a user accepted, and when.
-- Written by services/agreementService.ts as a SOFT update, separate from the
-- main profile write: a deployment that has not run this section yet keeps
-- working (users are simply re-prompted each session) rather than failing
-- every profile save.
--
-- Re-prompting everyone after an agreement change is done in the CLIENT by
-- bumping AGREEMENT_VERSION in data/legalContent.ts — no SQL required. These
-- columns only store what was accepted, so an audit can answer "who agreed to
-- what, and when".
--
-- Idempotent: safe to re-run against an existing database.
-- =============================================================================

alter table public.profiles
  add column if not exists agreement_version      text,
  add column if not exists agreement_accepted_at  timestamptz,
  add column if not exists agreement_audience     text,
  add column if not exists quick_start_seen_version text;

-- The charter the user read (services/agreementService.ts writes it). Without this
-- column the soft patch names a column that does not exist and the WHOLE update is
-- refused, so the durable acceptance was never written at all. Parents (§31) read
-- their own charter, so 'parent' is a value here.
alter table public.profiles drop constraint if exists profiles_agreement_audience_check;
alter table public.profiles add constraint profiles_agreement_audience_check
  check (agreement_audience is null or agreement_audience in ('student', 'teacher', 'parent'));

comment on column public.profiles.agreement_version is
  'AGREEMENT_VERSION (data/legalContent.ts) the user last accepted. Null = never accepted.';
comment on column public.profiles.agreement_accepted_at is
  'When the user accepted agreement_version.';
comment on column public.profiles.agreement_audience is
  'The charter the user read: student, teacher or parent (CharterAudience, data/legalContent.ts). Null = recorded before this was tracked.';
comment on column public.profiles.quick_start_seen_version is
  'QUICK_START_VERSION the user has been shown, so the guide stops auto-opening.';

-- Reporting helper: who is yet to accept the current agreement. Admin-only —
-- ordinary users have no business enumerating other accounts.
create or replace function public.agreement_acceptance_report(p_version text)
returns table (
  user_id      uuid,
  username     text,
  role         app_role,
  accepted     boolean,
  accepted_at  timestamptz
) language sql security definer set search_path = public as $$
  select p.id,
         p.username,
         p.role,
         (p.agreement_version is not distinct from p_version),
         p.agreement_accepted_at
    from public.profiles p
   where public.is_admin()
   order by p.username;
$$;

-- =============================================================================
-- §16 · Data rights — self-service account deletion
--
-- The Privacy Notice tells users they can have their data deleted. This makes
-- that true without an administrator in the loop.
--
-- The target is derived from auth.uid() and there is deliberately NO user-id
-- parameter: the function cannot be aimed at somebody else's account, whatever
-- the caller's role. Deleting the auth user cascades to profiles, and from
-- there to responses, response_events, ai_usage, ai_model_usage and
-- evaluation_usage.
--
-- What SURVIVES, by design: content the user contributed to the shared library
-- (prompts, sample answers, courses). Those rows reference profiles with
-- `on delete set null`, so the content stays and the authorship link is
-- severed. Other schools depend on that content, and once created_by is null
-- it holds no personal data. The Privacy Notice says exactly this.
--
-- NOTE: this runs as SECURITY DEFINER so it can delete from auth.users, which
-- ordinary roles cannot touch. Create it as the `postgres` owner (running this
-- file in the Supabase SQL editor does that). If your deployment forbids that,
-- leave the function out — the client degrades to telling the user to contact
-- an administrator rather than silently reporting success.
-- =============================================================================

create or replace function public.delete_my_account()
returns void language plpgsql security definer set search_path = public as $$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null then
    raise exception 'Not authenticated';
  end if;

  -- Deleting the account does not reach Stripe, so a subscription that would renew
  -- keeps charging a card nobody can see any more (or, for a plan a parent pays for,
  -- keeps charging the parent for a deleted child). The client first calls
  -- api/prepare-account-deletion.ts, which cancels those subscriptions in Stripe and
  -- marks these rows cancelled; this check is the backstop for when that did not run.
  -- Refuse until it is set to end.
  -- A plan already cancelled at period end is fine: Stripe ends it on its own. The
  -- payer_id column is §31's; plpgsql resolves it when the function runs.
  if exists (
    select 1 from public.subscriptions s
     where s.status in ('active', 'trialing', 'past_due')
       and not s.cancel_at_period_end
       and s.user_id = v_user
       and (s.payer_id is null or s.payer_id = v_user)
  ) or exists (
    select 1 from public.subscriptions s
     where s.status in ('active', 'trialing', 'past_due')
       and not s.cancel_at_period_end
       and s.payer_id = v_user
  ) then
    raise exception 'Cancel your subscription before deleting your account: open Manage billing, cancel the plan, then try again.';
  end if;
  if exists (
    select 1 from public.subscriptions s
     where s.status in ('active', 'trialing', 'past_due')
       and not s.cancel_at_period_end
       and s.user_id = v_user
       and s.payer_id is not null and s.payer_id <> v_user
  ) then
    raise exception 'Your parent or guardian pays for your plan. Ask them to cancel it before you delete your account.';
  end if;

  delete from auth.users where id = v_user;
end; $$;

revoke all on function public.delete_my_account() from public;
grant execute on function public.delete_my_account() to authenticated;

-- =============================================================================
-- §17 · Caller plan resolution (server-side entitlements)
--
-- Which plan the CALLER holds, decided by the database rather than by the
-- browser.  The AI proxy (api/gemini.ts) asks this before serving a call
-- tagged as a paid feature — answer upgrades, the AI content studio — so those
-- gates are enforced somewhere the user cannot edit.  Before this, they were
-- enforced in the UI alone: the button was locked, the endpoint was not.
--
-- The order mirrors getUserPlan() in services/entitlements.ts exactly:
--   1. admins hold the most permissive plan, so nothing is locked for them;
--   2. membership of a school whose licence is live (past_due included — the
--      same grace period the webhook and has_unlimited_evaluations honour);
--   3. an explicit paid plan on the profile (written by the Stripe webhook);
--   4. the teacher staff perk;
--   5. free.
--
-- Steps 2 and 3 are a MAXIMUM, not a priority list: a live licence outranks a
-- personal Plus. Before the Class & School reports (cohortReports, School-priced)
-- the order did not matter, because both were Plus. A teacher who bought their
-- own Plus and then joined a licensed school must hold School, or the cohort
-- report is refused for them by the one check the browser cannot edit.
--
-- Idempotent: safe to re-run against an existing database.
-- =============================================================================

create or replace function public.caller_plan()
returns text language sql stable security definer set search_path = public as $$
  select coalesce(
    (select case
        when p.role = 'admin' then 'school'
        when coalesce(s.plan_status, 'none') in ('active', 'trialing', 'past_due') then 'school'
        when coalesce(p.stripe_plan, 'free') in ('plus', 'school') then p.stripe_plan
        when p.role = 'teacher' then 'plus'
        else 'free'
      end
       from public.profiles p
       left join public.schools s on s.id = p.school_id
      where p.id = auth.uid()),
    'free'
  );
$$;

revoke all on function public.caller_plan() from public;
grant execute on function public.caller_plan() to authenticated;

-- ----------------------------------------------------------------------------
-- §18 · Marks-based weakness ranking
--
--     WHY THIS SECTION EXISTS. get_class_analytics() and get_student_progress()
--     ranked a cohort's weaknesses by `low_band_rate` — the share of attempts
--     scoring band 3 or below. That measure is not comparable across questions,
--     because the Verb Gate caps a question's band at its verb's cognitive tier
--     (see getBandForMark in data/commandTerms.ts): full marks on an IDENTIFY
--     question is band 1, and on an EXPLAIN question band 3. Every tier 1–3
--     verb therefore reported a 100% "struggling" rate for every student,
--     however well they answered, while tier 6 verbs looked healthy on far worse
--     work. The ranking measured verb tier, not weakness — and inverted it.
--
--     Worse, a band-relative-to-ceiling measure does not fix it either: on a
--     tier-1 question every non-zero mark maps to band 1, so the band scale has
--     exactly one value there and half marks are indistinguishable from full.
--
--     The measure that is well defined at every tier is the MARK: the share of
--     the available marks the student actually earned. Bands remain the right
--     thing to REPORT against the NESA descriptors (and are still returned);
--     they are the wrong thing to RANK on. `low_band_rate` is kept in the
--     payload for display and backwards compatibility.
--
--     On an existing deployment, run this section alone as the migration — it
--     only replaces two functions.
-- ----------------------------------------------------------------------------

-- Class analytics, ranked on marks -------------------------------------------
-- Adds `avg_mark_frac` (mean share of available marks earned, 0–1) to every
-- dimension row and to the totals. Attempts on a question with no marks
-- recorded (total_marks 0 or null) contribute nothing to that average — avg()
-- skips nulls — but are still counted in `attempts`, so a bank with unmarked
-- questions shows a smaller evidence base rather than a skewed average.
create or replace function public.get_class_analytics(p_days integer default 30)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_days    integer := least(greatest(coalesce(p_days, 30), 1), 365);
  v_since   timestamptz := public.analytics_window_start(v_days);
  v_byverb  jsonb;
  v_bytopic jsonb;
  v_totals  jsonb;
begin
  if not public.is_reviewer() then
    raise exception 'Only admins/teachers can view class analytics';
  end if;

  select coalesce(jsonb_agg(row_obj order by (row_obj->>'attempts')::int desc), '[]'::jsonb)
    into v_byverb
  from (
    select jsonb_build_object(
      'label', coalesce(nullif(btrim(p.verb), ''), 'Unspecified'),
      'attempts', count(*),
      'students', count(distinct r.user_id),
      'avg_mark', round(avg(r.overall_mark)::numeric, 1),
      'avg_band', round(avg(r.overall_band)::numeric, 2),
      'low_band_rate', round(avg((r.overall_band <= 3)::int)::numeric, 3),
      'avg_mark_frac',
        round(avg(r.overall_mark::numeric / nullif(p.total_marks, 0))::numeric, 3)
    ) as row_obj
    from public.responses r
    join public.prompts p on p.id = r.prompt_id
    where r.created_at >= v_since
      and r.overall_band is not null
    group by coalesce(nullif(btrim(p.verb), ''), 'Unspecified')
  ) sub;

  select coalesce(jsonb_agg(row_obj order by (row_obj->>'attempts')::int desc), '[]'::jsonb)
    into v_bytopic
  from (
    select jsonb_build_object(
      'label', coalesce(nullif(btrim(t.name), ''), 'Uncategorised'),
      'attempts', count(*),
      'students', count(distinct r.user_id),
      'avg_mark', round(avg(r.overall_mark)::numeric, 1),
      'avg_band', round(avg(r.overall_band)::numeric, 2),
      'low_band_rate', round(avg((r.overall_band <= 3)::int)::numeric, 3),
      'avg_mark_frac',
        round(avg(r.overall_mark::numeric / nullif(p.total_marks, 0))::numeric, 3)
    ) as row_obj
    from public.responses r
    join public.prompts p    on p.id = r.prompt_id
    join public.dot_points d on d.id = p.dot_point_id
    join public.sub_topics s on s.id = d.sub_topic_id
    join public.topics t     on t.id = s.topic_id
    where r.created_at >= v_since
      and r.overall_band is not null
    group by coalesce(nullif(btrim(t.name), ''), 'Uncategorised')
  ) sub;

  select jsonb_build_object(
    'total_attempts', count(*),
    'active_students', count(distinct r.user_id),
    'avg_band', round(avg(r.overall_band)::numeric, 2),
    'avg_mark_frac', round(avg(r.overall_mark::numeric / nullif(p.total_marks, 0))::numeric, 3)
  ) into v_totals
  from public.responses r
  join public.prompts p on p.id = r.prompt_id
  where r.created_at >= v_since
    and r.overall_band is not null;

  return jsonb_build_object('byVerb', v_byverb, 'byTopic', v_bytopic, 'totals', v_totals);
end; $$;

-- Per-student progress, ranked on marks --------------------------------------
-- Same addition as above, so a single student's per-verb rows can be ranked by
-- the same measure as the cohort's.
create or replace function public.get_student_progress(p_username text, p_days integer default 30)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_days   integer := least(greatest(coalesce(p_days, 30), 1), 365);
  v_since  timestamptz := public.analytics_window_start(v_days);
  v_user   uuid;
  v_byverb jsonb;
  v_totals jsonb;
  v_trend  jsonb;
begin
  if not public.is_reviewer() then
    raise exception 'Only admins/teachers can view student progress';
  end if;

  select id into v_user from public.profiles where username = p_username;
  if v_user is null then
    raise exception 'No user with username "%"', p_username;
  end if;

  select coalesce(jsonb_agg(row_obj order by (row_obj->>'attempts')::int desc), '[]'::jsonb)
    into v_byverb
  from (
    select jsonb_build_object(
      'label', coalesce(nullif(btrim(p.verb), ''), 'Unspecified'),
      'attempts', count(*),
      'students', 1,
      'avg_mark', round(avg(r.overall_mark)::numeric, 1),
      'avg_band', round(avg(r.overall_band)::numeric, 2),
      'low_band_rate', round(avg((r.overall_band <= 3)::int)::numeric, 3),
      'avg_mark_frac',
        round(avg(r.overall_mark::numeric / nullif(p.total_marks, 0))::numeric, 3)
    ) as row_obj
    from public.responses r
    join public.prompts p on p.id = r.prompt_id
    where r.user_id = v_user and r.created_at >= v_since and r.overall_band is not null
    group by coalesce(nullif(btrim(p.verb), ''), 'Unspecified')
  ) sub;

  select jsonb_build_object(
    'total_attempts', count(*),
    'active_students', case when count(*) > 0 then 1 else 0 end,
    'avg_band', round(avg(r.overall_band)::numeric, 2),
    'avg_mark_frac', round(avg(r.overall_mark::numeric / nullif(p.total_marks, 0))::numeric, 3)
  ) into v_totals
  from public.responses r
  join public.prompts p on p.id = r.prompt_id
  where r.user_id = v_user and r.created_at >= v_since and r.overall_band is not null;

  -- Band trend from the append-only history (oldest→newest), capped to the most
  -- recent 100 scored events in the window so the sparkline stays bounded.
  select coalesce(
           jsonb_agg(jsonb_build_object('at', e.created_at, 'band', e.band, 'mark', e.mark)
                     order by e.created_at asc),
           '[]'::jsonb
         )
    into v_trend
  from (
    select created_at, band, mark
    from public.response_events
    where user_id = v_user and created_at >= v_since and band is not null
    order by created_at desc
    limit 100
  ) e;

  return jsonb_build_object(
    'username', p_username, 'byVerb', v_byverb, 'totals', v_totals, 'trend', v_trend
  );
end; $$;

-- ----------------------------------------------------------------------------
-- §19 · Classes, and scoping the analytics to them
--
--     WHY THIS SECTION EXISTS. get_class_analytics(), get_student_progress()
--     and get_response_students() were gated on is_reviewer() — admin OR
--     teacher — and then aggregated EVERY row in public.responses. There was no
--     school or class filter, so any teacher account could read cohort
--     aggregates, a roster of usernames, and per-student progress for every
--     student in the database, including students at other schools they have no
--     relationship with. On a deployment holding NSW student work that is a
--     privacy failure, not a missing feature.
--
--     `schools` (§12) was too coarse to fix it with: a school is a billing and
--     quota group, and one school holds many classes taught by different
--     teachers. So this section adds the missing entity — a class, with an
--     owner, optional co-teachers, and enrolled students — and scopes the three
--     reviewer RPCs to the classes the caller actually teaches.
--
--     ⚠️ BEHAVIOUR CHANGE. A teacher who owns no classes now sees NOTHING from
--     these RPCs rather than everything. That is the point: visibility has to be
--     granted by enrolment, and failing closed is the only safe default for
--     student data. Admins keep the system-wide view.
--
--     On an existing deployment, run this section alone as the migration.
-- ----------------------------------------------------------------------------

create table if not exists public.classes (
  id         uuid primary key default gen_random_uuid(),
  school_id  uuid not null references public.schools (id) on delete cascade,
  name       text not null check (length(trim(name)) > 0),
  -- The course the class studies, for display; analytics do not depend on it.
  course_id  uuid references public.courses (id) on delete set null,
  year       int check (year is null or year between 7 and 12),
  owner_id   uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (school_id, name)
);
create index if not exists classes_owner_idx  on public.classes (owner_id);
create index if not exists classes_school_idx on public.classes (school_id);
create index if not exists classes_course_idx on public.classes (course_id);

create table if not exists public.class_members (
  class_id  uuid not null references public.classes (id) on delete cascade,
  user_id   uuid not null references public.profiles (id) on delete cascade,
  -- 'student' rows are the cohort the analytics aggregate; 'co_teacher' rows
  -- grant a second staff member the same visibility as the owner.
  role      text not null default 'student' check (role in ('student', 'co_teacher')),
  joined_at timestamptz not null default now(),
  primary key (class_id, user_id)
);
create index if not exists class_members_user_idx on public.class_members (user_id);

alter table public.classes       enable row level security;
alter table public.class_members enable row level security;

-- True when the caller may see a class's cohort: an admin, the class's owner, or
-- one of its co-teachers. SECURITY DEFINER so it can read the membership table
-- without recursing through that table's own policy.
create or replace function public.can_view_class(p_class_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select public.is_admin() or exists (
    select 1
      from public.classes c
     where c.id = p_class_id
       and (
         c.owner_id = auth.uid()
         or exists (
           select 1 from public.class_members m
            where m.class_id = c.id and m.user_id = auth.uid() and m.role = 'co_teacher'
         )
       )
  );
$$;

-- Read your own class (as a member), or any class you teach; admins read all.
drop policy if exists classes_read on public.classes;
create policy classes_read on public.classes for select using (
  public.can_view_class(id)
  or exists (
    select 1 from public.class_members m where m.class_id = id and m.user_id = auth.uid()
  )
);
-- No write policies: classes are created and enrolled through the RPCs below.

drop policy if exists class_members_read on public.class_members;
create policy class_members_read on public.class_members for select using (
  user_id = auth.uid() or public.can_view_class(class_id)
);

-- The students the caller is allowed to aggregate over.
--
-- With p_class_id: that class, after an authorisation check. Without it: every
-- student in every class the caller teaches. Deliberately returns nothing for a
-- teacher with no classes — see the behaviour-change note above. An admin's
-- system-wide view is handled by the callers, which skip the filter entirely
-- rather than enumerating every profile.
create or replace function public.visible_student_ids(p_class_id uuid default null)
returns setof uuid language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_reviewer() then
    raise exception 'Only admins/teachers can enumerate a cohort';
  end if;

  if p_class_id is not null then
    if not public.can_view_class(p_class_id) then
      raise exception 'You do not teach that class';
    end if;
    return query
      select m.user_id from public.class_members m
       where m.class_id = p_class_id and m.role = 'student';
    return;
  end if;

  return query
    select distinct m.user_id
      from public.class_members m
      join public.classes c on c.id = m.class_id
     where m.role = 'student'
       and public.can_view_class(c.id);
end; $$;

-- The caller's classes, for the UI's class picker (id + name + counts).
create or replace function public.list_my_classes()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_result jsonb;
begin
  if not public.is_reviewer() then
    raise exception 'Only admins/teachers can list classes';
  end if;

  select coalesce(jsonb_agg(row_obj order by row_obj->>'name'), '[]'::jsonb)
    into v_result
  from (
    select jsonb_build_object(
      'id', c.id,
      'name', c.name,
      'year', c.year,
      'school', s.name,
      'students', (
        select count(*) from public.class_members m
         where m.class_id = c.id and m.role = 'student'
      )
    ) as row_obj
    from public.classes c
    join public.schools s on s.id = c.school_id
   where public.can_view_class(c.id)
  ) sub;

  return v_result;
end; $$;

-- Admin-gated class creation. Teachers do not self-serve a class: the owner
-- assignment is what grants visibility over student work, so it goes through an
-- admin, the same reasoning as set_user_role().
create or replace function public.create_class(
  p_school_name text,
  p_name        text,
  p_owner       text,
  p_year        int default 12
) returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_school uuid;
  v_owner  uuid;
  v_id     uuid;
begin
  if not public.is_admin() then
    raise exception 'Only admins can create a class';
  end if;

  select id into v_school from public.schools where name = p_school_name;
  if v_school is null then raise exception 'No school named "%"', p_school_name; end if;

  select id into v_owner from public.profiles where username = p_owner;
  if v_owner is null then raise exception 'No user with username "%"', p_owner; end if;

  insert into public.classes (school_id, name, owner_id, year)
  values (v_school, p_name, v_owner, p_year)
  on conflict (school_id, name) do update
    set owner_id = excluded.owner_id, year = excluded.year
  returning id into v_id;

  return v_id;
end; $$;

-- Enrol a student (or add a co-teacher). Open to the class's own staff: once an
-- admin has made you the owner, managing your roll is your job.
create or replace function public.enrol_in_class(
  p_class_id uuid,
  p_username text,
  p_role     text default 'student'
) returns void language plpgsql security definer set search_path = public as $$
declare v_user uuid;
begin
  if not public.can_view_class(p_class_id) then
    raise exception 'You do not teach that class';
  end if;
  if p_role not in ('student', 'co_teacher') then
    raise exception 'Unknown class role %', p_role;
  end if;

  select id into v_user from public.profiles where username = p_username;
  if v_user is null then raise exception 'No user with username "%"', p_username; end if;

  insert into public.class_members (class_id, user_id, role)
  values (p_class_id, v_user, p_role)
  on conflict (class_id, user_id) do update set role = excluded.role;
end; $$;

-- May the caller read this student's work? The RLS counterpart of
-- visible_student_ids(), and the fix for a hole this section previously left open.
--
-- §19 scoped the three analytics RPCs, but the TABLE policies on `responses` and
-- `response_events` (§9) still read `user_id = auth.uid() or is_reviewer()`. So
-- every scoping guarantee in this section applied only to the RPCs: a teacher who
-- taught no class at all still got the whole `responses` table — draft column
-- included — from one `supabase.from('responses').select('draft')` in a browser
-- console, using the anon key that ships in the bundle. On a database holding NSW
-- student work that is a privacy failure, not a missing feature.
--
-- Deliberately NOT `visible_student_ids()`: that function RAISES for a
-- non-reviewer, and a policy must return false for them, not error. This returns
-- a plain boolean and never raises, so it is safe to evaluate for every caller
-- including anon.
--
-- SECURITY DEFINER because it reads `class_members`, which is itself RLS-protected
-- — an invoker-rights version would recurse through that table's own policy.
create or replace function public.can_view_student(p_user uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select
    p_user = auth.uid()
    or public.is_admin()
    or (
      public.is_reviewer()
      and exists (
        select 1
          from public.class_members sm
          join public.classes c on c.id = sm.class_id
         where sm.user_id = p_user
           and sm.role = 'student'
           and (
             c.owner_id = auth.uid()
             or exists (
               select 1
                 from public.class_members t
                where t.class_id = c.id
                  and t.user_id = auth.uid()
                  and t.role = 'co_teacher'
             )
           )
      )
    );
$$;

-- Re-scope the three policies §2/§9 created. They are replaced here, rather than
-- written correctly there, because they depend on `classes` and `class_members`
-- — tables this section creates. Those sections state the baseline; this narrows
-- it.
drop policy if exists responses_read on public.responses;
create policy responses_read on public.responses for select
  using (public.can_view_student(user_id));

drop policy if exists response_events_read on public.response_events;
create policy response_events_read on public.response_events for select
  using (public.can_view_student(user_id));

-- `profiles` is the same bug as `responses` was, one table over. §2 left the
-- read policy at `id = auth.uid() or is_reviewer()`, so a teacher who taught no
-- class could `supabase.from('profiles').select('username, display_name')` and
-- get every account in the database. That is not a roster of ids: `username`
-- defaults to the email local part (see handle_new_user), so on a NSW DoE
-- deployment it is `firstname.lastname` for every student in the school —
-- reconstructible back to an @education.nsw.gov.au address, alongside the
-- display name, preferences and stats.
--
-- Narrowing this is safe because nothing reads another user's profile through
-- RLS: every client query in services/authService.ts is `.eq('id', <caller>)`,
-- and the paths that DO need a wider view — enrol_in_class()'s username lookup,
-- the analytics roster joins, agreement_acceptance_report() — are all SECURITY
-- DEFINER and bypass this policy entirely.
drop policy if exists profiles_read on public.profiles;
create policy profiles_read on public.profiles for select
  using (public.can_view_student(id));

revoke all on function public.can_view_class(uuid) from public;
revoke all on function public.can_view_student(uuid) from public;
revoke all on function public.visible_student_ids(uuid) from public;
revoke all on function public.list_my_classes() from public;
revoke all on function public.create_class(text, text, text, int) from public;
revoke all on function public.enrol_in_class(uuid, text, text) from public;
-- anon too: this is called from the `classes` and `class_members` RLS policies,
-- and a policy helper the querying role cannot execute raises instead of
-- returning false.
grant execute on function public.can_view_class(uuid) to authenticated, anon;
-- anon as well: RLS evaluates the policy for every caller, and an anonymous
-- session must get `false` rather than a permission error.
grant execute on function public.can_view_student(uuid) to authenticated, anon;
grant execute on function public.visible_student_ids(uuid) to authenticated;
grant execute on function public.list_my_classes() to authenticated;
grant execute on function public.create_class(text, text, text, int) to authenticated;
grant execute on function public.enrol_in_class(uuid, text, text) to authenticated;

-- Scoped analytics -----------------------------------------------------------
-- These take a new trailing parameter, which changes their signature — Postgres
-- would treat `create or replace` with an extra argument as a NEW overload,
-- leaving the old unscoped version callable (and PostgREST free to pick it). So
-- the previous signatures are dropped first. Supersedes §18.
drop function if exists public.get_class_analytics(integer);
drop function if exists public.get_student_progress(text, integer);
drop function if exists public.get_response_students(integer);

create or replace function public.get_class_analytics(
  p_days integer default 30,
  p_class_id uuid default null
)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_days    integer := least(greatest(coalesce(p_days, 30), 1), 365);
  v_since   timestamptz := public.analytics_window_start(v_days);
  v_all     boolean;
  v_ids     uuid[];
  v_byverb  jsonb;
  v_bytopic jsonb;
  v_totals  jsonb;
begin
  if not public.is_reviewer() then
    raise exception 'Only admins/teachers can view class analytics';
  end if;

  -- An admin asking for no particular class keeps the system-wide view.
  v_all := public.is_admin() and p_class_id is null;
  if not v_all then
    select coalesce(array_agg(t.id), '{}') into v_ids
      from public.visible_student_ids(p_class_id) as t(id);
  end if;

  select coalesce(jsonb_agg(row_obj order by (row_obj->>'attempts')::int desc), '[]'::jsonb)
    into v_byverb
  from (
    select jsonb_build_object(
      'label', coalesce(nullif(btrim(p.verb), ''), 'Unspecified'),
      'attempts', count(*),
      'students', count(distinct r.user_id),
      'avg_mark', round(avg(r.mark)::numeric, 1),
      'avg_band', round(avg(r.band)::numeric, 2),
      'low_band_rate', round(avg((r.band <= 3)::int)::numeric, 3),
      'avg_mark_frac',
        round(avg(r.mark::numeric / nullif(coalesce(r.total_marks, p.total_marks), 0))::numeric, 3)
    ) as row_obj
    from public.response_events r
    join public.prompts p on p.id = r.prompt_id
    where r.created_at >= v_since
      and r.band is not null
      and (v_all or r.user_id = any(v_ids))
    group by coalesce(nullif(btrim(p.verb), ''), 'Unspecified')
  ) sub;

  select coalesce(jsonb_agg(row_obj order by (row_obj->>'attempts')::int desc), '[]'::jsonb)
    into v_bytopic
  from (
    select jsonb_build_object(
      'label', coalesce(nullif(btrim(t.name), ''), 'Uncategorised'),
      'attempts', count(*),
      'students', count(distinct r.user_id),
      'avg_mark', round(avg(r.mark)::numeric, 1),
      'avg_band', round(avg(r.band)::numeric, 2),
      'low_band_rate', round(avg((r.band <= 3)::int)::numeric, 3),
      'avg_mark_frac',
        round(avg(r.mark::numeric / nullif(coalesce(r.total_marks, p.total_marks), 0))::numeric, 3)
    ) as row_obj
    from public.response_events r
    join public.prompts p    on p.id = r.prompt_id
    join public.dot_points d on d.id = p.dot_point_id
    join public.sub_topics s on s.id = d.sub_topic_id
    join public.topics t     on t.id = s.topic_id
    where r.created_at >= v_since
      and r.band is not null
      and (v_all or r.user_id = any(v_ids))
    group by coalesce(nullif(btrim(t.name), ''), 'Uncategorised')
  ) sub;

  select jsonb_build_object(
    'total_attempts', count(*),
    'unique_questions', count(distinct r.prompt_id),
    'repeat_attempts', count(*) - count(distinct (r.user_id, r.prompt_id)),
    'active_students', count(distinct r.user_id),
    'avg_band', round(avg(r.band)::numeric, 2),
    'avg_mark_frac', round(avg(r.mark::numeric / nullif(coalesce(r.total_marks, p.total_marks), 0))::numeric, 3)
  ) into v_totals
  from public.response_events r
  join public.prompts p on p.id = r.prompt_id
  where r.created_at >= v_since
    and r.band is not null
    and (v_all or r.user_id = any(v_ids));

  return jsonb_build_object('byVerb', v_byverb, 'byTopic', v_bytopic, 'totals', v_totals);
end; $$;

create or replace function public.get_student_progress(
  p_username text,
  p_days integer default 30,
  p_class_id uuid default null
)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_days   integer := least(greatest(coalesce(p_days, 30), 1), 365);
  v_since  timestamptz := public.analytics_window_start(v_days);
  v_user   uuid;
  v_byverb jsonb;
  v_totals jsonb;
  v_trend  jsonb;
begin
  if not public.is_reviewer() then
    raise exception 'Only admins/teachers can view student progress';
  end if;

  select id into v_user from public.profiles where username = p_username;
  if v_user is null then
    raise exception 'No user with username "%"', p_username;
  end if;

  -- The authorisation step this function previously lacked: a teacher may only
  -- read a student they actually teach. Phrased as "not in your cohort" rather
  -- than "no such student" would leak the roll, so it mirrors the not-found
  -- message above only after the student is known to exist to a reviewer.
  if not (public.is_admin() and p_class_id is null) then
    if not exists (
      select 1 from public.visible_student_ids(p_class_id) as t(id) where t.id = v_user
    ) then
      raise exception 'Student "%" is not in a class you teach', p_username;
    end if;
  end if;

  select coalesce(jsonb_agg(row_obj order by (row_obj->>'attempts')::int desc), '[]'::jsonb)
    into v_byverb
  from (
    select jsonb_build_object(
      'label', coalesce(nullif(btrim(p.verb), ''), 'Unspecified'),
      'attempts', count(*),
      'students', 1,
      'avg_mark', round(avg(r.mark)::numeric, 1),
      'avg_band', round(avg(r.band)::numeric, 2),
      'low_band_rate', round(avg((r.band <= 3)::int)::numeric, 3),
      'avg_mark_frac',
        round(avg(r.mark::numeric / nullif(coalesce(r.total_marks, p.total_marks), 0))::numeric, 3)
    ) as row_obj
    from public.response_events r
    join public.prompts p on p.id = r.prompt_id
    where r.user_id = v_user and r.created_at >= v_since and r.band is not null
    group by coalesce(nullif(btrim(p.verb), ''), 'Unspecified')
  ) sub;

  select jsonb_build_object(
    'total_attempts', count(*),
    'unique_questions', count(distinct r.prompt_id),
    'repeat_attempts', count(*) - count(distinct (r.user_id, r.prompt_id)),
    'active_students', case when count(*) > 0 then 1 else 0 end,
    'avg_band', round(avg(r.band)::numeric, 2),
    'avg_mark_frac', round(avg(r.mark::numeric / nullif(coalesce(r.total_marks, p.total_marks), 0))::numeric, 3)
  ) into v_totals
  from public.response_events r
  join public.prompts p on p.id = r.prompt_id
  where r.user_id = v_user and r.created_at >= v_since and r.band is not null;

  select coalesce(
           jsonb_agg(jsonb_build_object('at', e.created_at, 'band', e.band, 'mark', e.mark)
                     order by e.created_at asc),
           '[]'::jsonb
         )
    into v_trend
  from (
    select created_at, band, mark
    from public.response_events
    where user_id = v_user and created_at >= v_since and band is not null
    order by created_at desc
    limit 100
  ) e;

  return jsonb_build_object(
    'username', p_username, 'byVerb', v_byverb, 'totals', v_totals, 'trend', v_trend
  );
end; $$;

create or replace function public.get_response_students(
  p_days integer default 30,
  p_class_id uuid default null
)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_days   integer := least(greatest(coalesce(p_days, 30), 1), 365);
  v_since  timestamptz := public.analytics_window_start(v_days);
  v_all    boolean;
  v_ids    uuid[];
  v_result jsonb;
begin
  if not public.is_reviewer() then
    raise exception 'Only admins/teachers can view the student roster';
  end if;

  v_all := public.is_admin() and p_class_id is null;
  if not v_all then
    select coalesce(array_agg(t.id), '{}') into v_ids
      from public.visible_student_ids(p_class_id) as t(id);
  end if;

  select coalesce(jsonb_agg(row_obj order by (row_obj->>'attempts')::int desc,
                                     row_obj->>'username'), '[]'::jsonb)
    into v_result
  from (
    select jsonb_build_object(
      'username', pr.username,
      'attempts', count(*),
      'avg_band', round(avg(r.band)::numeric, 2),
      'last_active', max(r.created_at)
    ) as row_obj
    from public.response_events r
    join public.profiles pr on pr.id = r.user_id
    where r.created_at >= v_since
      and r.band is not null
      and (v_all or r.user_id = any(v_ids))
    group by pr.username
  ) sub;

  return v_result;
end; $$;

revoke all on function public.get_class_analytics(integer, uuid) from public;
revoke all on function public.get_student_progress(text, integer, uuid) from public;
revoke all on function public.get_response_students(integer, uuid) from public;
grant execute on function public.get_class_analytics(integer, uuid) to authenticated;
grant execute on function public.get_student_progress(text, integer, uuid) to authenticated;
grant execute on function public.get_response_students(integer, uuid) to authenticated;

-- ----------------------------------------------------------------------------
-- §20 · Per-student cohort breakdown
--
--     §18/§19 answer "where is the cohort weak" and "whose work may I see".
--     Neither answers "which STUDENT is weak where" — get_class_analytics()
--     aggregates across students, and get_student_progress() covers one student
--     at a time behind a username lookup. So a teacher cannot see that one
--     student reaches the ceiling on recall and collapses on judgement while
--     another is thin everywhere: the two look identical in a cohort average,
--     and identical again in an overall band.
--
--     This returns the cohort broken down BY STUDENT, in three shapes the client
--     needs and cannot derive from the existing payloads:
--       byStudent — one row per (student, verb): the matrix behind a heatmap
--       weekly    — one row per (student, week): the per-student trajectories
--       daily     — attempts per day: cohort engagement over the window
--
--     Verbs are returned raw rather than folded into cognitive tiers. The
--     verb → tier map lives in data/commandTerms.ts and is the single source of
--     truth for the Verb Gate; duplicating it in SQL would let the two drift,
--     and the client already folds verbs into tiers (foldVerbsIntoTiers).
--
--     Same reviewer gate and class scoping as §19 — it reuses
--     visible_student_ids(), so it cannot expose a student the caller does not
--     teach. Aggregated server-side: counts and averages only, never draft text.
-- ----------------------------------------------------------------------------

create or replace function public.get_class_cohort(
  p_days integer default 30,
  p_class_id uuid default null
)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_days      integer := least(greatest(coalesce(p_days, 30), 1), 365);
  v_since     timestamptz := public.analytics_window_start(v_days);
  v_all       boolean;
  v_ids       uuid[];
  v_bystudent jsonb;
  v_weekly    jsonb;
  v_daily     jsonb;
begin
  if not public.is_reviewer() then
    raise exception 'Only admins/teachers can view the cohort breakdown';
  end if;

  v_all := public.is_admin() and p_class_id is null;
  if not v_all then
    select coalesce(array_agg(t.id), '{}') into v_ids
      from public.visible_student_ids(p_class_id) as t(id);
  end if;

  -- One row per (student, verb).
  select coalesce(jsonb_agg(row_obj order by row_obj->>'username', row_obj->>'verb'), '[]'::jsonb)
    into v_bystudent
  from (
    select jsonb_build_object(
      'username', pr.username,
      'verb', coalesce(nullif(btrim(p.verb), ''), 'Unspecified'),
      'attempts', count(*),
      'avg_band', round(avg(r.band)::numeric, 2),
      'avg_mark_frac',
        round(avg(r.mark::numeric / nullif(coalesce(r.total_marks, p.total_marks), 0))::numeric, 3)
    ) as row_obj
    from public.response_events r
    join public.prompts p   on p.id = r.prompt_id
    join public.profiles pr on pr.id = r.user_id
    where r.created_at >= v_since
      and r.band is not null
      and (v_all or r.user_id = any(v_ids))
    group by pr.username, coalesce(nullif(btrim(p.verb), ''), 'Unspecified')
  ) sub;

  -- One row per (student, week). Week 0 is the OLDEST bucket in the window, so
  -- the client can plot left-to-right without knowing the window length.
  select coalesce(jsonb_agg(row_obj order by row_obj->>'username',
                                     (row_obj->>'week')::int), '[]'::jsonb)
    into v_weekly
  from (
    select jsonb_build_object(
      'username', pr.username,
      'week', floor(extract(epoch from (r.created_at - v_since)) / 604800)::int,
      'attempts', count(*),
      'avg_band', round(avg(r.band)::numeric, 2),
      'avg_mark_frac',
        round(avg(r.mark::numeric / nullif(coalesce(r.total_marks, p.total_marks), 0))::numeric, 3)
    ) as row_obj
    from public.response_events r
    join public.prompts p   on p.id = r.prompt_id
    join public.profiles pr on pr.id = r.user_id
    where r.created_at >= v_since
      and r.band is not null
      and (v_all or r.user_id = any(v_ids))
    group by pr.username,
             floor(extract(epoch from (r.created_at - v_since)) / 604800)::int
  ) sub;

  -- Attempts per UTC day across the window. Read from the append-only history so
  -- this counts every attempt, not just the latest per question — engagement is
  -- the question, and `responses` collapses repeats.
  select coalesce(jsonb_agg(row_obj order by row_obj->>'day'), '[]'::jsonb)
    into v_daily
  from (
    select jsonb_build_object(
      'day', (e.created_at at time zone 'utc')::date,
      'attempts', count(*)
    ) as row_obj
    from public.response_events e
    where e.created_at >= v_since
      and e.band is not null
      and (v_all or e.user_id = any(v_ids))
    group by (e.created_at at time zone 'utc')::date
  ) sub;

  return jsonb_build_object(
    'byStudent', v_bystudent,
    'weekly', v_weekly,
    'daily', v_daily,
    'weeks', ceil(v_days::numeric / 7)::int
  );
end; $$;

revoke all on function public.get_class_cohort(integer, uuid) from public;
grant execute on function public.get_class_cohort(integer, uuid) to authenticated;

-- =============================================================================
-- §21 · Course demand — what people came looking for and did not find
--
--     Creating a course is admin-only (canCreateCurriculum in
--     utils/permissions.ts), which keeps the shared syllabus tree coherent but
--     leaves a teacher or student who wants a course we don't carry with
--     nowhere to go. Their disappointment used to be invisible: they searched,
--     found nothing, and left, and the only signal was a user who stopped
--     coming back.
--
--     This turns that dead end into the roadmap. A request is logged against a
--     NORMALISED name so "Software Engineering", "software engineering " and
--     "Software  Engineering" are one row with three requesters rather than
--     three rows with one — a demand list only helps if the same course is the
--     same course. Each requester counts once, so one determined person cannot
--     manufacture a queue, and the count is the number of PEOPLE waiting.
--
--     Deliberately not a moderation queue: nobody's text is published anywhere.
--     The name and the optional note are read only by reviewers, which is why
--     the listing RPC is reviewer-gated and the table has no public read policy.
-- =============================================================================

create table if not exists public.course_requests (
  id             uuid primary key default gen_random_uuid(),
  -- Lower-cased, whitespace-collapsed. The dedup key, and unique because two
  -- rows for one course would split the very count this table exists to give.
  normalised_name text not null unique check (length(trim(normalised_name)) > 0),
  -- The first spelling anyone used, for display. Kept verbatim so the list
  -- reads the way a teacher wrote it, not the way the index stores it.
  display_name   text not null,
  -- new → planned → available, or declined. Purely for the admin's own triage;
  -- nothing in the app behaves differently based on it.
  status         text not null default 'new'
                 check (status in ('new', 'planned', 'available', 'declined')),
  -- The admin's reply, shown back to nobody yet — a note to the next admin.
  admin_notes    text,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);

-- One row per person per course, so `count(*)` is a headcount rather than a
-- click count. The note is what THIS requester said (a year level, a faculty,
-- "we start it in Term 3"), which is usually the useful part.
create table if not exists public.course_request_voices (
  request_id  uuid not null references public.course_requests (id) on delete cascade,
  user_id     uuid not null references public.profiles (id) on delete cascade,
  note        text,
  created_at  timestamptz not null default now(),
  primary key (request_id, user_id)
);

create index if not exists course_request_voices_request_idx
  on public.course_request_voices (request_id);
-- The primary key leads with request_id, so a lookup by voter needs its own index.
create index if not exists course_request_voices_user_idx
  on public.course_request_voices (user_id);

alter table public.course_requests       enable row level security;
alter table public.course_request_voices enable row level security;

-- Reviewers read the demand list; everyone else writes only through
-- log_course_request() below, which is why there is no insert/update policy.
-- A requester cannot read the table at all: knowing who else asked for a course
-- is not theirs to see, and the RPC tells them what they need (their request
-- landed, and how many people are behind it).
drop policy if exists course_requests_read on public.course_requests;
create policy course_requests_read on public.course_requests
  for select using (public.is_reviewer());

drop policy if exists course_request_voices_read on public.course_request_voices;
create policy course_request_voices_read on public.course_request_voices
  for select using (user_id = auth.uid() or public.is_reviewer());

-- The dedup key. `regexp_replace(..., '\s+', ' ', 'g')` collapses runs of
-- whitespace so a double space or a stray tab does not fork a course.
create or replace function public.normalise_course_name(p_name text)
returns text language sql immutable as $$
  select lower(trim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g')));
$$;

-- Register interest in a course we don't carry. Idempotent per user: asking
-- twice updates their note rather than inflating the count.
--
-- Returns { name, status, requesters, alreadyAsked } so the client can say
-- "you and 11 others are waiting" instead of a bare "thanks", which is the
-- difference between a suggestion box and a queue someone is standing in.
create or replace function public.log_course_request(p_name text, p_note text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_user    uuid := auth.uid();
  v_key     text := public.normalise_course_name(p_name);
  v_display text := trim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g'));
  v_id      uuid;
  v_status  text;
  v_existed boolean;
  v_count   integer;
begin
  if v_user is null then
    raise exception 'Not authenticated';
  end if;
  if v_key = '' then
    raise exception 'A course name is required';
  end if;
  -- Bounded so a request cannot be used as free storage. Generous enough for
  -- "Investigating Science (Year 11 accelerated)" and a sentence of context.
  if length(v_display) > 120 then
    raise exception 'That course name is too long (120 characters maximum)';
  end if;
  if length(coalesce(p_note, '')) > 500 then
    raise exception 'That note is too long (500 characters maximum)';
  end if;

  insert into public.course_requests (normalised_name, display_name)
  values (v_key, v_display)
  on conflict (normalised_name) do update set updated_at = now()
  returning id, status into v_id, v_status;

  select true into v_existed
    from public.course_request_voices
   where request_id = v_id and user_id = v_user;

  insert into public.course_request_voices (request_id, user_id, note)
  values (v_id, v_user, nullif(trim(coalesce(p_note, '')), ''))
  on conflict (request_id, user_id) do update
    set note = coalesce(excluded.note, course_request_voices.note);

  -- A NEW person asking for a request an admin had closed reopens it.
  -- Without this the request is accepted, the modal tells them people are
  -- waiting, and no admin ever sees them: list_course_requests hides closed
  -- rows by default, so a declined course silently absorbs everyone who asks
  -- for it afterwards. Someone asking again after a decline is exactly the
  -- signal worth resurfacing — with a larger number behind it than last time.
  -- An existing voice merely editing their note leaves the status alone.
  if not coalesce(v_existed, false) and v_status = 'declined' then
    update public.course_requests
       set status = 'new', updated_at = now()
     where id = v_id;
    v_status := 'new';
  end if;

  select count(*) into v_count
    from public.course_request_voices where request_id = v_id;

  return jsonb_build_object(
    'name', v_display,
    'status', v_status,
    'requesters', v_count,
    'alreadyAsked', coalesce(v_existed, false)
  );
end; $$;

revoke all on function public.log_course_request(text, text) from public, anon;
grant execute on function public.log_course_request(text, text) to authenticated;

-- The demand list, busiest first. Reviewer-gated: this is the roadmap input,
-- and it names the people asking.
create or replace function public.list_course_requests(p_include_closed boolean default false)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_result jsonb;
begin
  if not public.is_reviewer() then
    raise exception 'Only admins/teachers can view course demand';
  end if;

  select coalesce(
    jsonb_agg(row_obj order by (row_obj->>'requesters')::int desc, row_obj->>'lastRequested' desc),
    '[]'::jsonb)
    into v_result
  from (
    select jsonb_build_object(
      'id', r.id,
      'name', r.display_name,
      'status', r.status,
      'adminNotes', r.admin_notes,
      'firstRequested', r.created_at,
      'lastRequested', (select max(v.created_at) from public.course_request_voices v
                         where v.request_id = r.id),
      'requesters', (select count(*) from public.course_request_voices v
                      where v.request_id = r.id),
      -- Who is asking matters as much as how many: five teachers is a
      -- different signal from five students, and one school asking as a group
      -- is different again.
      'teachers', (select count(*) from public.course_request_voices v
                     join public.profiles p on p.id = v.user_id
                    where v.request_id = r.id and p.role in ('teacher', 'admin')),
      -- Newest first, and the `order by` belongs INSIDE the subquery: the
      -- outer sort cannot rescue rows the `limit` already discarded, so an
      -- unordered limit would drop the newest note on a popular request while
      -- the dashboard labels notes[0] "the most recent".
      'notes', (select coalesce(jsonb_agg(n order by n->>'at' desc), '[]'::jsonb)
                  from (
                    select jsonb_build_object(
                      'note', v.note, 'role', p.role, 'at', v.created_at) as n
                      from public.course_request_voices v
                      join public.profiles p on p.id = v.user_id
                     where v.request_id = r.id and v.note is not null
                     order by v.created_at desc
                     limit 20
                  ) sub_notes)
    ) as row_obj
    from public.course_requests r
    where p_include_closed or r.status in ('new', 'planned')
  ) sub;

  return v_result;
end; $$;

revoke all on function public.list_course_requests(boolean) from public, anon;
grant execute on function public.list_course_requests(boolean) to authenticated;

-- Admin triage: move a request along, and leave a note for whoever picks it up.
create or replace function public.set_course_request_status(
  p_id uuid,
  p_status text,
  p_notes text default null
)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then
    raise exception 'Only admins can change a course request';
  end if;
  if p_status not in ('new', 'planned', 'available', 'declined') then
    raise exception 'Unknown course request status %', p_status;
  end if;

  update public.course_requests
     set status = p_status,
         admin_notes = coalesce(nullif(trim(coalesce(p_notes, '')), ''), admin_notes),
         updated_at = now()
   where id = p_id;

  if not found then
    raise exception 'No course request with that id';
  end if;
end; $$;

revoke all on function public.set_course_request_status(uuid, text, text) from public, anon;
grant execute on function public.set_course_request_status(uuid, text, text) to authenticated;

-- =============================================================================
-- §22 · Year 11 and Year 12 as two syllabuses under one course
-- -----------------------------------------------------------------------------
-- A NSW senior course runs across Year 11 (Preliminary) and Year 12 (HSC) with
-- entirely separate topics, sub-topics and syllabus points. The app models that
-- as two populations of topics inside ONE course, chosen by a control beside
-- the course name, rather than as two courses that would split a teacher's
-- content in two places.
--
-- NULL means Year 12, and deliberately so: every topic that existed before this
-- column is HSC content, so nothing needs backfilling and the client reads a
-- missing value exactly as it reads a missing field in a local JSON export.
-- Only 'year11' is ever written.
--
-- The client tolerates a database without this column — it asks for `year`, and
-- asks again without it if the request is refused (services/curriculumService.ts)
-- — so applying this section is what turns remote sync of the year ON, not what
-- keeps the app working.
alter table if exists public.topics
  add column if not exists year text
  check (year is null or year in ('year11', 'year12'));

comment on column public.topics.year is
  'Year 11 content when ''year11''. NULL means Year 12 (HSC), which is what every topic predating the split is.';

-- Every read of a course''s topics filters on this, so it earns an index once a
-- library carries both years.
create index if not exists idx_topics_year on public.topics (course_id, year);

-- =============================================================================
-- §23 · Outcomes belong to a year too
-- -----------------------------------------------------------------------------
-- BI-11-01 is not BI-12-01. NESA writes a separate set of outcomes for each
-- year, and a Year 11 question linked to an HSC outcome is simply wrong — so
-- the outcomes a question can be linked to, and the ones an AI is given to
-- choose from, have to narrow with the year the same way topics do.
--
-- Same convention as §22, for the same reasons: NULL means Year 12, nothing
-- needs backfilling, and only 'year11' is ever written. The client also filters
-- outcomes ONLY when at least one of them declares a year (utils/syllabusYear.ts,
-- `outcomesForYear`) — an unlabelled list is a list from before this column, and
-- showing all of it in both years is better than showing none of it in either.
--
-- Tolerated by the client when absent, exactly like §22.
alter table if exists public.course_outcomes
  add column if not exists year text
  check (year is null or year in ('year11', 'year12'));

comment on column public.course_outcomes.year is
  'Year 11 outcome when ''year11''. NULL means Year 12 (HSC), which is what every outcome predating the split is.';

create index if not exists idx_outcomes_year on public.course_outcomes (course_id, year);


-- =============================================================================
-- §24 · A roll you can read, and take someone off
--
-- §19 could put a student INTO a class and nothing else. Two things followed
-- from that once the client finally called `enrol_in_class`:
--
--   1. A mistyped username became a permanent member of the class. `enrol_in_class`
--      upserts, so there was no undo — the wrong student stayed in the cohort,
--      counted in its averages, for the life of the class.
--   2. Nobody could see the roll. `list_my_classes` returns a member COUNT, so a
--      teacher could be told they had 28 students and never learn which 28.
--      Record-keeping you cannot read back is not record-keeping.
--
-- Both are class-staff operations, on the same rule as `enrol_in_class`: once an
-- admin has made you the owner, managing your roll is your job. Admins pass
-- `can_view_class` too, so the admin dashboard gets both for free.
--
-- On an existing deployment, run this section; nothing here alters a table.
-- =============================================================================

-- The roll itself. SECURITY DEFINER because §19 narrowed `profiles_read` to
-- `can_view_student`, and a class's own staff must be able to read a member who
-- has not yet submitted any work — a student who has done nothing is exactly the
-- one a teacher is looking for.
create or replace function public.list_class_members(p_class_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_result jsonb;
begin
  if not public.can_view_class(p_class_id) then
    raise exception 'You do not teach that class';
  end if;

  select coalesce(jsonb_agg(row_to_json(r)::jsonb order by r.role desc, r.username), '[]'::jsonb)
    into v_result
    from (
      select p.username,
             coalesce(p.display_name, p.username) as display_name,
             m.role
        from public.class_members m
        join public.profiles p on p.id = m.user_id
       where m.class_id = p_class_id
    ) r;

  return v_result;
end; $$;

-- Take someone off the roll. Deliberately NOT an error when they are not on it:
-- the caller's intent is "this person is not in my class", and a second click
-- after a slow first one should not read as a failure.
create or replace function public.remove_from_class(
  p_class_id uuid,
  p_username text
) returns void language plpgsql security definer set search_path = public as $$
declare
  v_user  uuid;
  v_owner uuid;
begin
  if not public.can_view_class(p_class_id) then
    raise exception 'You do not teach that class';
  end if;

  select id into v_user from public.profiles where username = p_username;
  if v_user is null then raise exception 'No user with username "%"', p_username; end if;

  -- The owner is on `classes.owner_id`, not in `class_members`, so removing them
  -- here would silently do nothing while looking like it worked. Say so instead:
  -- changing who owns a class is `create_class`, which is admin-gated for the
  -- reason §19 gives — the owner assignment is what grants sight of student work.
  select owner_id into v_owner from public.classes where id = p_class_id;
  if v_owner = v_user then
    raise exception 'That teacher owns this class; an admin reassigns it with create_class';
  end if;

  delete from public.class_members
   where class_id = p_class_id and user_id = v_user;
end; $$;

revoke all on function public.list_class_members(uuid) from public;
revoke all on function public.remove_from_class(uuid, text) from public;
grant execute on function public.list_class_members(uuid) to authenticated;
grant execute on function public.remove_from_class(uuid, text) to authenticated;

-- -----------------------------------------------------------------------------
-- §25 · Withheld exemplars — the paywall's one content gate that was a CSS class
-- -----------------------------------------------------------------------------
-- The free tier may read exemplars up to a band (3, by default) and no further.
-- That rule was enforced by `blur-sm select-none pointer-events-none` on a div
-- whose text was already in the document: the server sent every band-6 exemplar
-- to every free account and the client drew frosted glass over it. Removing one
-- class in the inspector, or reading the response in the network tab, bought the
-- whole library. `projectDocs/monetisation-review-2026-09.md` filed it as the one
-- UI-only gate with a real fix available; this is that fix.
--
-- WITHHOLDING THE ROW, NOT REDACTING IT. The first cut of this was a view that
-- kept the row and nulled its three prose columns, which reads better — the
-- client is told exactly what is behind the plan. It was also bypassable in one
-- request: Supabase grants `authenticated` SELECT on every table and lets RLS do
-- the gating, so `/rest/v1/sample_answers` returned the prose the view had just
-- hidden. A redaction you can route around is the same CSS class one layer down.
-- Revoking the table's SELECT was not the way out either: the review queue and
-- every author's own read go through it.
--
-- So the policy itself drops the row, and `withheld_sample_answers()` below
-- hands back everything ABOUT the ones it dropped — band, mark, how many — with
-- no column that could carry the writing. The lock survives, the upsell survives,
-- and there is no second door.

-- The band ceiling, as a tunable setting like the evaluation allowance above.
-- The DEFAULT must match FREE_TIER_MAX_SAMPLE_BAND in services/planLimits.ts,
-- which tests/unit/entitlementConstants.test.ts pins.
create or replace function public.free_sample_band_cap()
returns integer language sql stable security definer set search_path = public as $$
  select coalesce(
    (select value from public.plan_settings where key = 'free_sample_band_cap'),
    3
  );
$$;

-- True when this exemplar must not be served to the caller.
--
-- The exemptions are not politeness, they are correctness. An ADMIN runs the
-- content tools and has to read what they are moderating. The AUTHOR wrote it —
-- a teacher who contributes a band-6 exemplar, or a student whose own marked
-- answer was saved back as one, must never be sold their own writing. And a
-- school running this for itself never asked to be metered: `caller_plan()`
-- still answers 'free' for its students, so the `free_sample_band_cap` setting
-- doubles as the opt-out — set it to 6 and nothing is ever withheld.
create or replace function public.sample_answer_withheld(p_band integer, p_created_by uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select p_band > public.free_sample_band_cap()
     and public.caller_plan() = 'free'
     and not public.is_admin()
     and (p_created_by is null or auth.uid() is null or p_created_by <> auth.uid());
$$;

-- The gate itself. Everything `answers_read` allowed before, minus the prose the
-- reader has not paid for — enforced where a browser cannot reach it.
drop policy if exists answers_read on public.sample_answers;
create policy answers_read on public.sample_answers
  for select using (
    (status = 'approved' or created_by = auth.uid() or public.is_reviewer())
    and not public.sample_answer_withheld(band, created_by)
  );

-- October 2026: an extended response (15 marks or more) reaches Band 6 whatever
-- its verb (getQuestionBandCeiling in data/commandTerms.ts), where it used to be
-- capped by the verb's tier. A stored band is a cache of the mark read through
-- that rule, and the gate above reads the stored band, so the rows written under
-- the old rule are re-derived ONCE: ceil(mark × 6 / total), as getBandForMark
-- computes it with a ceiling of 6. Marked by a plan_settings row, so a re-apply
-- never rewrites a band again.
do $$
begin
  if not exists (select 1 from public.plan_settings where key = 'migrated_extended_bands_2026_10') then
    update public.sample_answers s
       set band = case
             when s.mark <= 0 then 1
             else least(6, greatest(1, ceil(least(s.mark, p.total_marks)::numeric * 6 / p.total_marks)::int))
           end
      from public.prompts p
     where p.id = s.prompt_id
       and p.total_marks >= 15;
    insert into public.plan_settings (key, value) values ('migrated_extended_bands_2026_10', 1)
    on conflict (key) do nothing;
  end if;
end $$;

-- October 2026, the next day: that rule is withdrawn. A question's ceiling is its
-- verb's tier again (getQuestionBandCeiling), the same cap the Writing Prompt is
-- drawn in, and a NESA guide of five ranges (17-20 … 1-4) falls one row to a band.
-- The rows the step above rewrote are re-derived ONCE through the tier, as
-- getBandForMark computes it: least(tier, ceil(mark × tier / total)). An unknown
-- verb reads as Tier 4, as getCommandTermInfo falls back. The browser re-derives a
-- band from the guide's own rows on load (utils/guideBands.ts); this keeps the
-- stored value, which the withheld gate reads, on the same ceiling.
do $$
begin
  if not exists (select 1 from public.plan_settings where key = 'migrated_tier_bands_2026_10') then
    update public.sample_answers s
       set band = case
             when s.mark <= 0 then 1
             else least(t.tier, greatest(1, ceil(least(s.mark, p.total_marks)::numeric * t.tier / p.total_marks)::int))
           end
      from public.prompts p
      cross join lateral (
        select case
                when upper(trim(p.verb)) in ('IDENTIFY', 'RECALL', 'RECOUNT', 'CALCULATE', 'EXTRACT', 'STATE') then 1
                when upper(trim(p.verb)) in ('DEFINE', 'OUTLINE', 'DESCRIBE', 'SUMMARISE', 'CLARIFY', 'CLASSIFY') then 2
                when upper(trim(p.verb)) in ('EXPLAIN', 'COMPARE', 'CONTRAST', 'DEMONSTRATE', 'PREDICT', 'ACCOUNT') then 3
                when upper(trim(p.verb)) in ('ANALYSE', 'APPLY', 'EXAMINE', 'DISTINGUISH', 'INTERPRET', 'EXTRAPOLATE', 'CONSTRUCT', 'DIFFERENTIATE') then 4
                when upper(trim(p.verb)) in ('DISCUSS', 'ASSESS', 'JUSTIFY', 'DEDUCE', 'RECOMMEND', 'APPRECIATE') then 5
                when upper(trim(p.verb)) in ('EVALUATE', 'CRITICALLY ANALYSE', 'CRITICALLY EVALUATE', 'SYNTHESISE', 'PROPOSE', 'INVESTIGATE') then 6
                else 4
              end as tier
      ) t
     where p.id = s.prompt_id
       and p.total_marks >= 15;
    insert into public.plan_settings (key, value) values ('migrated_tier_bands_2026_10', 1)
    on conflict (key) do nothing;
  end if;
end $$;

-- What the reader is missing, without any of it.
--
-- Returns no `answer`, `feedback` or `quick_tip` — not nulled, ABSENT — so this
-- cannot become the leak it exists to prevent. It is what lets the workspace say
-- "two Band 6 exemplars, part of Plus" over an empty card instead of silently
-- dropping the feature and the reason to upgrade with it.
--
-- `security definer` because the policy above has, correctly, already hidden
-- these rows from the caller; approved content only, so it can never disclose
-- the existence of somebody's unpublished draft.
create or replace function public.withheld_sample_answers(p_prompt_id uuid)
returns table (id uuid, prompt_id uuid, legacy_id text, band integer, mark integer,
               source answer_source, created_at timestamptz)
language sql stable security definer set search_path = public as $$
  -- The plan, admin exemption and cap are properties of this request. Resolving
  -- them per exemplar can time out before PostgREST returns the first page.
  -- A guest has no profile, so is_admin() returns null and above-cap prose is
  -- already withheld by the table policy. Guests can still see the labels.
  with viewer as materialized (
    select auth.uid() as uid, public.free_sample_band_cap() as cap
    where public.caller_plan() = 'free' and public.is_admin() is not true
  )
  select s.id, s.prompt_id, s.legacy_id, s.band, s.mark, s.source, s.created_at
    from public.sample_answers s
    cross join viewer v
   where s.status = 'approved'
     and (p_prompt_id is null or s.prompt_id = p_prompt_id)
     and s.band > v.cap
     and (s.created_by is null or s.created_by is distinct from v.uid);
$$;

revoke all on function public.withheld_sample_answers(uuid) from public;
grant execute on function public.withheld_sample_answers(uuid) to anon, authenticated;

create or replace function public.withheld_sample_answers()
returns table (id uuid, prompt_id uuid, legacy_id text, band integer, mark integer,
               source answer_source, created_at timestamptz)
language sql stable security definer set search_path = public as $$
  select * from public.withheld_sample_answers(null::uuid);
$$;

revoke all on function public.withheld_sample_answers() from public;
grant execute on function public.withheld_sample_answers() to anon, authenticated;

-- =============================================================================
-- §26 · Progress report — one payload for a class, a school, or a roster
-- -----------------------------------------------------------------------------
--     The progress report (projectDocs/Plan-ProgressReportPdf.md) needs, for a
--     teacher or an administrator, the numbers the Class Insights and cohort
--     screens already show — totals, by verb, by course, by topic, by student,
--     by student and verb, a weekly trend and, for a school, by class — in one
--     round trip, narrowed by the same class and course the user picked.
--
--     WHO IS COUNTED. Reviewers only. Scope is per ANSWER, not per student. An
--     answer counts for the caller when the answering student is enrolled as a
--     'student' in a class the caller can see (can_view_class: the owner, a
--     co-teacher, or an admin), and that class's course_id is NULL or is the
--     answer's own course. So a teacher sees a student's answers in the courses
--     of the classes the teacher teaches them in; a class with no course set shows
--     all of that student's answers. A named class (p_class_id) narrows this to
--     that class alone. An admin with no class named sees every answer. A teacher
--     with no classes sees nothing, and naming a class the caller does not teach
--     is refused, as visible_student_ids() refuses it.
--
--     Counts and averages only. No draft text and no evaluation JSON are read.
--     The rows are all marked attempts from `response_events`, as
--     on the Class Insights screen, so the report and the screen agree. The course
--     filter runs through prompts -> dot_points -> sub_topics -> topics -> courses
--     and is applied to EVERY collection, not only the totals.
--
--     Shape notes for the client:
--       * `students` in byClass counts students with a marked answer in scope
--         (active), not everyone enrolled.
--       * byClass is present only when no class is named. A student in several
--         classes is counted in each of them, so those rows can sum to more than
--         the totals.
--       * byStudentWeek (per student, per week) is added to the brief's list: the
--         per-student sparkline and band change need it, and `weekly` is cohort-wide.
--       * Week 0 is the OLDEST week in the window, as in §20.
--
--     The window is analytics_window_start(), clamped to 1–365 days like every
--     other analytics RPC. `days` and `weeks` are echoed back so the client can
--     label the report without repeating the clamp.
--
--     A CLASS STUDIES ONE COURSE. This RPC reads `classes.course_id` (§19, the
--     course a class studies; its own column comment is unchanged). A student can
--     take two courses, so the per-answer rule above is what keeps a Software class
--     from counting that student's Enterprise answers:
--       * a named class whose course_id is set makes that course the effective
--         course filter. If p_course_id is also given and differs, the result is
--         EMPTY (the totals and every collection), not the unfiltered report.
--       * byClass counts each class only within its own course_id, so a student
--         in two classes of two courses is counted once per course. A class with
--         a null course_id keeps the old rule: every answer of its students.
--       * `classCourse` says which course a named class is bound to (null when it
--         is not, or when no class is named), so the client can explain the scope.
--     With no class named, p_course_id alone applies on top of the per-answer rule.
-- =============================================================================

create or replace function public.get_progress_report(
  p_days      integer default 90,
  p_class_id  uuid default null,
  p_course_id uuid default null
)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_days   integer := least(greatest(coalesce(p_days, 90), 1), 365);
  v_weeks  integer := ceil(v_days::numeric / 7)::int;
  v_since  timestamptz := public.analytics_window_start(v_days);
  v_all    boolean;
  v_result jsonb;
  v_class_course      uuid;
  v_class_course_name text;
  v_course            uuid;
  v_mismatch          boolean := false;
begin
  if not public.is_reviewer() then
    raise exception 'Only admins/teachers can view the progress report';
  end if;

  -- An admin with no class named keeps the whole-school view. Otherwise the scope
  -- is per answer, below. A named class is still checked here: visible_student_ids()
  -- refuses a class the caller does not teach, and that refusal is what callers see.
  v_all := public.is_admin() and p_class_id is null;
  if p_class_id is not null then
    perform public.visible_student_ids(p_class_id);
  end if;

  -- The course a named class studies (classes.course_id), or nothing when no class
  -- is named or the class has no course. Read after visible_student_ids(), so a
  -- class the caller does not teach is refused before anything is read from it.
  if p_class_id is not null then
    select c.course_id, co.name into v_class_course, v_class_course_name
      from public.classes c
      left join public.courses co on co.id = c.course_id
     where c.id = p_class_id;
  end if;
  -- A bound class fixes the course. A different p_course_id asks for something the
  -- class does not study, so it matches nothing rather than widening the report.
  v_course   := coalesce(v_class_course, p_course_id);
  v_mismatch := v_class_course is not null and p_course_id is not null
                and p_course_id <> v_class_course;

  -- One scan of the scoped answers, shared by every collection below. The
  -- materialised CTE is read once however many times the select list refers to it.
  with scoped as materialized (
    select r.user_id,
           r.created_at,
           r.band                                       as band,
           r.mark::numeric / nullif(coalesce(r.total_marks, p.total_marks), 0)   as mark_frac,
           coalesce(nullif(btrim(p.verb), ''), 'Unspecified')   as verb,
           c.id                                                 as course_id,
           coalesce(nullif(btrim(c.name), ''), 'Uncategorised') as course_name,
           t.id                                                 as topic_id,
           coalesce(nullif(btrim(t.name), ''), 'Uncategorised') as topic_name,
           least(v_weeks - 1,
                 floor(extract(epoch from (r.created_at - v_since)) / 604800)::int) as week
      from public.response_events r
      join public.prompts p    on p.id = r.prompt_id
      join public.dot_points d on d.id = p.dot_point_id
      join public.sub_topics s on s.id = d.sub_topic_id
      join public.topics t     on t.id = s.topic_id
      join public.courses c    on c.id = t.course_id
     where r.created_at >= v_since
       and r.band is not null
       and not v_mismatch
       and (v_course is null or c.id = v_course)
       -- Per answer: a class the caller can see, in which this student is enrolled,
       -- whose course is none or this answer's course. A named class narrows it.
       and (v_all or exists (
             select 1
               from public.class_members m
               join public.classes k on k.id = m.class_id
              where m.user_id = r.user_id
                and m.role = 'student'
                and (p_class_id is null or k.id = p_class_id)
                and (k.course_id is null or k.course_id = c.id)
                and public.can_view_class(k.id)
           ))
  )
  select jsonb_build_object(
      'days', v_days,
      'weeks', v_weeks,
      'totals', (
        select jsonb_build_object(
          'attempts', count(*),
          'active_students', count(distinct s.user_id),
          'avg_band', round(avg(s.band)::numeric, 2),
          'avg_mark_frac', round(avg(s.mark_frac)::numeric, 3),
          'first_attempt_at', min(s.created_at),
          'last_attempt_at', max(s.created_at)
        )
          from scoped s
      ),

      -- One row per command verb ('Unspecified' when the question has none).
      'byVerb', (
        select coalesce(jsonb_agg(row_obj order by row_obj->>'label'), '[]'::jsonb)
          from (
            select jsonb_build_object(
              'label', s.verb,
              'attempts', count(*),
              'students', count(distinct s.user_id),
              'avg_band', round(avg(s.band)::numeric, 2),
              'avg_mark_frac', round(avg(s.mark_frac)::numeric, 3)
            ) as row_obj
              from scoped s
             group by s.verb
          ) sub
      ),

      'byCourse', (
        select coalesce(jsonb_agg(row_obj order by row_obj->>'label'), '[]'::jsonb)
          from (
            select jsonb_build_object(
              'course_id', s.course_id,
              'label', s.course_name,
              'attempts', count(*),
              'students', count(distinct s.user_id),
              'avg_band', round(avg(s.band)::numeric, 2),
              'avg_mark_frac', round(avg(s.mark_frac)::numeric, 3)
            ) as row_obj
              from scoped s
             group by s.course_id, s.course_name
          ) sub
      ),

      -- One row per topic. `course` is the course it belongs to, so two topics
      -- that share a name in different courses stay apart.
      'byTopic', (
        select coalesce(jsonb_agg(row_obj order by row_obj->>'label', row_obj->>'course'), '[]'::jsonb)
          from (
            select jsonb_build_object(
              'topic_id', s.topic_id,
              'course_id', s.course_id,
              'course', s.course_name,
              'label', s.topic_name,
              'attempts', count(*),
              'students', count(distinct s.user_id),
              'avg_band', round(avg(s.band)::numeric, 2),
              'avg_mark_frac', round(avg(s.mark_frac)::numeric, 3)
            ) as row_obj
              from scoped s
             group by s.topic_id, s.topic_name, s.course_id, s.course_name
          ) sub
      ),

      -- One row per student with at least one marked answer in scope — the same
      -- roster the Class Insights screen shows. Names are returned to the caller
      -- as the screen does; the client decides whether to print them.
      'byStudent', (
        select coalesce(jsonb_agg(row_obj order by row_obj->>'username'), '[]'::jsonb)
          from (
            select jsonb_build_object(
              'username', pr.username,
              'display_name', pr.display_name,
              'attempts', count(*),
              'avg_band', round(avg(s.band)::numeric, 2),
              'avg_mark_frac', round(avg(s.mark_frac)::numeric, 3),
              'last_active', max(s.created_at)
            ) as row_obj
              from scoped s
              join public.profiles pr on pr.id = s.user_id
             group by pr.id, pr.username, pr.display_name
          ) sub
      ),

      'byStudentVerb', (
        select coalesce(jsonb_agg(row_obj order by row_obj->>'username', row_obj->>'verb'), '[]'::jsonb)
          from (
            select jsonb_build_object(
              'username', pr.username,
              'verb', s.verb,
              'attempts', count(*),
              'avg_band', round(avg(s.band)::numeric, 2),
              'avg_mark_frac', round(avg(s.mark_frac)::numeric, 3)
            ) as row_obj
              from scoped s
              join public.profiles pr on pr.id = s.user_id
             group by pr.id, pr.username, s.verb
          ) sub
      ),

      'byStudentWeek', (
        select coalesce(jsonb_agg(row_obj order by row_obj->>'username', (row_obj->>'week')::int), '[]'::jsonb)
          from (
            select jsonb_build_object(
              'username', pr.username,
              'week', s.week,
              'attempts', count(*),
              'avg_band', round(avg(s.band)::numeric, 2),
              'avg_mark_frac', round(avg(s.mark_frac)::numeric, 3)
            ) as row_obj
              from scoped s
              join public.profiles pr on pr.id = s.user_id
             group by pr.id, pr.username, s.week
          ) sub
      ),

      -- The cohort's own weekly trend. Only weeks with answers appear; the client
      -- fills the gaps.
      'weekly', (
        select coalesce(jsonb_agg(row_obj order by (row_obj->>'week')::int), '[]'::jsonb)
          from (
            select jsonb_build_object(
              'week', s.week,
              'attempts', count(*),
              'avg_band', round(avg(s.band)::numeric, 2),
              'avg_mark_frac', round(avg(s.mark_frac)::numeric, 3)
            ) as row_obj
              from scoped s
             group by s.week
          ) sub
      )
    )
    -- byClass is only meaningful across classes, so it is absent when one is named.
    || (
      case when p_class_id is null then jsonb_build_object('byClass', (
        select coalesce(jsonb_agg(row_obj order by row_obj->>'name', row_obj->>'class_id'), '[]'::jsonb)
          from (
            select jsonb_build_object(
              'class_id', c.id,
              'name', c.name,
              'year', c.year,
              'course', co.name,
              'students', count(distinct x.user_id),
              'attempts', count(x.user_id),
              'avg_band', round(avg(x.band)::numeric, 2),
              'avg_mark_frac', round(avg(x.mark_frac)::numeric, 3)
            ) as row_obj
              from public.classes c
              left join (
                select m.class_id, s.user_id, s.band, s.mark_frac, s.course_id
                  from scoped s
                  join public.class_members m
                    on m.user_id = s.user_id and m.role = 'student'
              ) x on x.class_id = c.id
                 and (c.course_id is null or x.course_id = c.course_id)
              left join public.courses co on co.id = c.course_id
             where public.can_view_class(c.id)
             group by c.id, c.name, c.year, c.course_id, co.name
          ) sub
      )) else '{}'::jsonb end
    )
    || jsonb_build_object(
      'classCourse', case when v_class_course is null then null
                          else jsonb_build_object('course_id', v_class_course,
                                                  'name', v_class_course_name) end
    )
  into v_result;

  return v_result;
end; $$;

revoke all on function public.get_progress_report(integer, uuid, uuid) from public, anon;
grant execute on function public.get_progress_report(integer, uuid, uuid) to authenticated;

-- =============================================================================
-- §27 · Invoiced school licences (purchase orders)
-- -----------------------------------------------------------------------------
--     A school that pays by purchase order cannot use a Checkout page: the
--     accounts office raises an invoice and pays it later. This table holds the
--     REQUEST for one. Nothing in it grants access. A teacher or admin asks
--     (api/request-invoice.ts); a platform admin approves (api/issue-invoice.ts),
--     which creates a send_invoice subscription in Stripe. The existing webhook
--     then applies the licence to the school exactly as it does for a card
--     purchase, because the subscription carries the same metadata.
--
--     Written by the API with the service role ONLY. Authenticated users read
--     their own requests (admins read all of them) and have no write policy, so
--     a direct insert or update from a browser is refused by RLS. The grants
--     below also withhold write privileges from the client roles, so a later
--     policy added by mistake still cannot open the table to writes.
--
--     One pending request per school: the partial unique index is what stops a
--     double-click, or two teachers at one school, from raising two invoices.
--     Approved and declined rows do not count against it.
-- =============================================================================

create table if not exists public.licence_requests (
  id                     uuid primary key default gen_random_uuid(),
  requested_by           uuid references public.profiles (id) on delete set null,
  school_id              uuid not null references public.schools (id) on delete cascade,
  seats                  integer not null check (seats between 5 and 1000),
  billing_name           text not null check (char_length(billing_name) between 1 and 150),
  billing_email          text not null check (char_length(billing_email) between 3 and 254),
  -- Shape (line1, city, state, postcode, country) is checked by the API, not here.
  billing_address        jsonb not null check (jsonb_typeof(billing_address) = 'object'),
  abn                    text check (abn is null or abn ~ '^[0-9]{11}$'),
  po_number              text check (po_number is null or char_length(po_number) <= 60),
  note                   text check (note is null or char_length(note) <= 1000),
  status                 text not null default 'pending'
                           check (status in ('pending', 'approved', 'declined', 'cancelled')),
  decided_by             uuid references public.profiles (id) on delete set null,
  decided_at             timestamptz,
  decision_note          text check (decision_note is null or char_length(decision_note) <= 1000),
  -- Stripe identifiers, written by api/issue-invoice.ts. The customer and the
  -- subscription are recorded as soon as they exist, so a half-finished approval
  -- can be seen and retried without raising a second invoice.
  stripe_customer_id     text,
  stripe_subscription_id text,
  stripe_invoice_id      text,
  hosted_invoice_url     text,
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now()
);

create unique index if not exists licence_requests_one_pending_idx
  on public.licence_requests (school_id) where status = 'pending';

-- The per-user cap (more than 3 requests in 24 hours) counts by requester.
create index if not exists licence_requests_requester_idx
  on public.licence_requests (requested_by, created_at);
create index if not exists licence_requests_decided_by_idx
  on public.licence_requests (decided_by);

drop trigger if exists trg_licence_requests_updated on public.licence_requests;
create trigger trg_licence_requests_updated before update on public.licence_requests
  for each row execute function public.set_updated_at();

alter table public.licence_requests enable row level security;

drop policy if exists "Requesters read own licence requests" on public.licence_requests;
create policy "Requesters read own licence requests"
  on public.licence_requests for select
  using (auth.uid() = requested_by);

drop policy if exists "Admins read all licence requests" on public.licence_requests;
create policy "Admins read all licence requests"
  on public.licence_requests for select
  using (public.is_admin());

-- No insert/update/delete policy on purpose: the API writes with the service
-- role, which bypasses RLS. The grants are narrowed to match.
revoke all on public.licence_requests from anon, authenticated;
grant select on public.licence_requests to authenticated;

-- =============================================================================
-- §28 · list_schools() is for admins only
--
-- §12 gated list_schools() on is_reviewer() (admin OR teacher), and §13 kept that
-- gate while adding the licence columns. So any teacher could call it and read
-- every school's name, member count, pooled usage and licence state (plan_status,
-- plan_seats, plan_period_end, plan_cancel_at_period_end). Both client callers
-- are admin-only screens (the AI Usage Dashboard and the Billing overview, each
-- mounted only for role admin), so no teacher surface needs it and no narrower
-- teacher RPC is added. The definition below is the one that wins on every apply;
-- the older ones in §12 and §13 are left as they were.
--
-- Since §12 and §13 withheld stripe_subscription_id, plan_seats and daily_ai_limit
-- from the REST API, this is the admin's only client route to them. The three
-- plan_* columns a member's own plan needs are readable through REST as well.
--
-- Idempotent: create or replace, and the grants are repeatable.
-- =============================================================================

create or replace function public.list_schools()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_result jsonb;
begin
  if not public.is_admin() then
    raise exception 'Only admins can list schools';
  end if;
  select coalesce(jsonb_agg(row_obj order by row_obj->>'name'), '[]'::jsonb)
    into v_result
  from (
    select jsonb_build_object(
      'id', s.id,
      'name', s.name,
      'daily_ai_limit', s.daily_ai_limit,
      'members', (select count(*) from public.profiles p where p.school_id = s.id),
      'used_today', coalesce((
        select u.calls from public.school_ai_usage u
         where u.school_id = s.id and u.day = (now() at time zone 'utc')::date), 0),
      'plan_status', s.plan_status,
      'plan_seats', s.plan_seats,
      'plan_period_end', s.plan_period_end,
      'plan_cancel_at_period_end', s.plan_cancel_at_period_end
    ) as row_obj
    from public.schools s
  ) sub;
  return v_result;
end; $$;

revoke all on function public.list_schools() from public, anon;
grant execute on function public.list_schools() to authenticated;

-- =============================================================================
-- §29 · Disputes and refunds (billing incidents, the last two kinds)
-- -----------------------------------------------------------------------------
--     The webhook records two more findings for the operator. The table is §13's;
--     this section widens it:
--
--       dispute  a card holder's bank opened a chargeback (charge.dispute.created).
--                Stripe sets a deadline for the evidence, so the alert carries it.
--                A 'won' close resolves the incident; a 'lost' close keeps it open,
--                because the funds have gone and a person must decide what follows.
--       refund   a charge was refunded in full (charge.refunded). Access is not
--                changed. If the refund ends the licence, the operator cancels the
--                subscription in Stripe.
--
--     Nothing here cancels, refunds or changes a plan. The webhook never does.
--
--     resolve_billing_incident() is the one write an admin makes to the table: the
--     Billing overview's "Mark resolved" button. It is a security definer function
--     that checks is_admin() itself, so the table keeps its read-only client grants.
-- =============================================================================

-- Widen the kind check. §13 creates the table with three kinds, and Postgres names
-- its inline check billing_incidents_kind_check. Drop and re-add, so a re-run
-- leaves exactly one constraint, with all five kinds.
alter table public.billing_incidents
  drop constraint if exists billing_incidents_kind_check;
alter table public.billing_incidents
  add constraint billing_incidents_kind_check
  check (kind in (
    'duplicate_subscription', 'duplicate_school_licence', 'customer_mismatch',
    'dispute', 'refund'
  ));

-- Closes one open incident. Trims the note and keeps 1000 characters, so the
-- table's own check is never the thing that refuses it. Returns the row's id.
create or replace function public.resolve_billing_incident(
  p_id   uuid,
  p_note text default null
)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_id uuid;
begin
  if not public.is_admin() then
    raise exception 'Only admins can resolve billing incidents';
  end if;

  update public.billing_incidents
     set resolved_at     = now(),
         resolution_note = left(nullif(btrim(coalesce(p_note, '')), ''), 1000)
   where id = p_id
     and resolved_at is null
  returning id into v_id;

  if v_id is null then
    raise exception 'Incident not found or already resolved';
  end if;
  return v_id;
end;
$$;

revoke all on function public.resolve_billing_incident(uuid, text) from public, anon;
grant execute on function public.resolve_billing_incident(uuid, text) to authenticated;

-- =============================================================================
-- §30 · School seat economics (admin-only usage report)
-- -----------------------------------------------------------------------------
--     Turns the per-user daily counters (§11, ai_usage) into the evidence the
--     owner needs before choosing a pooled or lower school allowance: how many
--     AI calls a paid seat really uses, and how heavy the heaviest members are.
--
--     It reports CALLS, not money. The database holds no price per call, so the
--     client multiplies by a figure it is given (VITE_AI_COST_PER_CALL_AUD; see
--     projectDocs/seat-economics.md). Calls are not split by model here.
--
--     MEMBERSHIP IS TODAY'S. A call is attributed to the school its caller
--     belongs to NOW (profiles.school_id), for the whole window. A member who
--     joined last week has earlier calls counted for the school; one who has
--     since left is not counted at all. Membership history is not kept, so this
--     is the best the schema can say.
--
--     Only live licences are reported (active, trialing, past_due: the same
--     grace as resolve_ai_quota in §13). Read-only; nothing is written.
-- =============================================================================

create or replace function public.school_seat_usage(p_days integer default 30)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_days   integer := least(greatest(coalesce(p_days, 30), 1), 90);
  v_result jsonb;
begin
  if not public.is_admin() then
    raise exception 'Only admins can read seat usage';
  end if;

  with licensed as (
    select s.id, s.name, s.plan_seats as seats
      from public.schools s
     where s.plan_status in ('active', 'trialing', 'past_due')
  ),
  -- One row per member per UTC day, calls > 0 only. The day filter is the one
  -- get_ai_usage_report (§11) uses: today and the v_days - 1 days before it.
  member_days as (
    select p.school_id, u.user_id, u.calls
      from public.ai_usage u
      join public.profiles p on p.id = u.user_id
     where u.calls > 0
       and u.day > (now() at time zone 'utc')::date - v_days
       and p.school_id in (select l.id from licensed l)
  ),
  day_stats as (
    select m.school_id,
           count(distinct m.user_id)                             as active_users,
           sum(m.calls)                                          as total_calls,
           count(*)                                              as user_days,
           percentile_cont(0.95) within group (order by m.calls) as p95,
           max(m.calls)                                          as max_calls,
           count(*) filter (where m.calls >= 100)                as over_100
      from member_days m
     group by m.school_id
  ),
  per_school as (
    select l.id, l.name, l.seats,
           (select count(*) from public.profiles p where p.school_id = l.id) as members,
           coalesce(d.active_users, 0) as active_users,
           coalesce(d.total_calls, 0)  as total_calls,
           coalesce(d.user_days, 0)    as user_days,
           coalesce(d.p95, 0)          as p95,
           coalesce(d.max_calls, 0)    as max_calls,
           coalesce(d.over_100, 0)     as over_100
      from licensed l
      left join day_stats d on d.school_id = l.id
  ),
  -- Totals come from the combined user-day rows, not an average of per-school
  -- figures. A user belongs to one school, so summed distinct counts are exact.
  combined as (
    select coalesce(sum(seats), 0)                        as seats,
           coalesce(sum(members), 0)                      as members,
           coalesce(sum(active_users), 0)                 as active_users,
           coalesce(sum(total_calls), 0)                  as total_calls,
           coalesce(sum(user_days), 0)                    as user_days,
           coalesce(sum(over_100), 0)                     as over_100,
           coalesce(sum(greatest(seats - members, 0)), 0) as seats_unused
      from per_school
  )
  select jsonb_build_object(
    'days', v_days,
    'schools', (
      select coalesce(jsonb_agg(row_obj order by row_obj->>'name'), '[]'::jsonb)
        from (
          select jsonb_build_object(
                   'id', ps.id,
                   'name', ps.name,
                   'seats', ps.seats,
                   'members', ps.members,
                   'active_users', ps.active_users,
                   'total_calls', ps.total_calls,
                   'calls_per_seat_per_day',
                     round(ps.total_calls::numeric / greatest(ps.seats, 1) / v_days, 2),
                   'avg_calls_per_active_user_day',
                     case when ps.user_days > 0
                          then round(ps.total_calls::numeric / ps.user_days, 2) else 0 end,
                   'p95_calls_per_user_day', round(ps.p95::numeric, 1),
                   'max_calls_per_user_day', ps.max_calls,
                   'user_days_over_100', ps.over_100,
                   'seats_unused', greatest(ps.seats - ps.members, 0)
                 ) as row_obj
            from per_school ps
        ) sub
    ),
    'totals', (
      select jsonb_build_object(
               'seats', c.seats,
               'members', c.members,
               'active_users', c.active_users,
               'total_calls', c.total_calls,
               'calls_per_seat_per_day',
                 round(c.total_calls::numeric / greatest(c.seats, 1) / v_days, 2),
               'avg_calls_per_active_user_day',
                 case when c.user_days > 0
                      then round(c.total_calls::numeric / c.user_days, 2) else 0 end,
               'p95_calls_per_user_day', (
                 select round(coalesce(percentile_cont(0.95) within group (order by md.calls), 0)::numeric, 1)
                   from member_days md),
               'max_calls_per_user_day', (
                 select coalesce(max(md.calls), 0) from member_days md),
               'user_days_over_100', c.over_100,
               'seats_unused', c.seats_unused
             )
        from combined c
    )
  ) into v_result;

  return v_result;
end; $$;

-- Admin-only, so the anonymous role is shut out and the client roles get
-- EXECUTE only through the authenticated grant, which the is_admin() check then
-- narrows to admins.
revoke all on function public.school_seat_usage(integer) from public, anon;
grant execute on function public.school_seat_usage(integer) to authenticated;

-- =============================================================================
-- §31 · Parent and guardian accounts
-- -----------------------------------------------------------------------------
--     A parent or guardian has an account of their own, links it to a child's
--     student account, sees that child's progress read-only, and pays for the
--     child's Band 6 Plus.
--
--     CONSENT IS THE CHILD'S. The link is made only with a one-time code the
--     CHILD generates (create_guardian_invite, valid for 7 days, one live code at a
--     time). The parent types it in (redeem_guardian_invite). Nothing is linked
--     without that code, and either side can remove the link (remove_guardian_link).
--
--     THE PARENT PAYS; THE PLAN LANDS ON THE CHILD. The Stripe customer is the
--     parent, so the parent's card is charged. The subscription row carries two
--     owners:
--       subscriptions.user_id    the BENEFICIARY, the student who holds the plan
--       subscriptions.payer_id   the PARENT who pays (null = the holder paid)
--     The plan is written to profiles.stripe_plan on the beneficiary. So
--     resolve_stripe_plan (§13), caller_plan (§17), has_unlimited_evaluations (§14)
--     and every other entitlement check read the child exactly as they read anyone
--     who bought their own Plus. Removing a link does NOT cancel the subscription:
--     the parent keeps billing access through the Stripe portal.
--
--     WHAT A PARENT SEES. The linked child's username, display name, plan, whether
--     this parent pays for it, and the same progress payload a teacher gets for a
--     student (get_guardian_student_progress). Nothing about other students, school
--     data or moderation. A parent is not a reviewer, so the reviewer policies above
--     already refuse them. They cannot curate, moderate, generate content or buy a
--     School licence.
--
--     AFTER A LINK IS REMOVED the parent sees nothing of the child's profile or
--     progress: list_my_students, is_guardian_of and the progress RPC all need the
--     link. What remains is the subscription row they pay for ("Payers read
--     subscriptions they pay for"): its status, price, period and the holder's user
--     id, which is opaque. That is deliberate. The parent is the paying customer and
--     needs it to see the charge and cancel it; the app names the child only as "a
--     student you are no longer linked to".
--
--     WRITES GO THROUGH THE RPCs ONLY. guardian_links has a SELECT grant and a
--     SELECT policy for the two people it joins (and admins), and no write grant or
--     policy. guardian_invites has no client grant or policy at all: a code is a
--     bearer secret, so it is never read back by anyone. Every RPC is security
--     definer with `set search_path = public`, revoked from public and anon.
--
--     A CODE CAN BE GUESSED ONLY SO OFTEN. Every failed redeem writes one row to
--     guardian_redeem_attempts, and a guardian with ten in the last hour is refused
--     until the window clears. A bad, unknown, used, expired or own code all get the
--     same answer, { ok: false, reason: 'invalid_code' }, so a guesser learns nothing
--     about which codes exist. The RPC RETURNS for those failures rather than raising:
--     a raise would roll back the attempt row it has just written. The attempt table
--     has no client grant or policy, so only the RPC reads or writes it.
--
--     The role is 'parent' on app_role (§1). It is compared as text here
--     (current_role()::text), so this section applies in one pass on a database where
--     the value is new, and applies again unchanged.
-- =============================================================================

-- ---- Tables -----------------------------------------------------------------

create table if not exists public.guardian_links (
  guardian_id uuid not null references public.profiles (id) on delete cascade,
  student_id  uuid not null references public.profiles (id) on delete cascade,
  created_at  timestamptz not null default now(),
  primary key (guardian_id, student_id)
);
create index if not exists guardian_links_student_idx on public.guardian_links (student_id);

-- A code is stored normalised: 8 characters, upper case, no hyphen. The alphabet
-- drops I, O, 0 and 1 so a code read aloud is not misheard.
create table if not exists public.guardian_invites (
  code        text primary key,
  student_id  uuid not null references public.profiles (id) on delete cascade,
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null,
  redeemed_by uuid references public.profiles (id) on delete set null,
  redeemed_at timestamptz,
  constraint guardian_invites_code_shape check (code ~ '^[A-HJ-NP-Z2-9]{8}$')
);
create index if not exists guardian_invites_student_idx on public.guardian_invites (student_id);
create index if not exists guardian_invites_redeemed_by_idx on public.guardian_invites (redeemed_by);

-- One row per failed redeem, so the attempt limit can count them. Written for a bad,
-- unknown, used, expired or own code alike. Rows older than a day are deleted by the
-- RPC itself, so the table never grows without bound. Nothing reads it but the RPC.
create table if not exists public.guardian_redeem_attempts (
  guardian_id  uuid not null references public.profiles (id) on delete cascade,
  attempted_at timestamptz not null default now()
);
create index if not exists guardian_redeem_attempts_idx
  on public.guardian_redeem_attempts (guardian_id, attempted_at);

-- Who paid. Null means the holder paid for their own subscription.
alter table public.subscriptions
  add column if not exists payer_id uuid references public.profiles (id) on delete set null;
create index if not exists subscriptions_payer_idx on public.subscriptions (payer_id);

-- ---- Row-level security and grants --------------------------------------------

alter table public.guardian_links           enable row level security;
alter table public.guardian_invites         enable row level security;
alter table public.guardian_redeem_attempts enable row level security;

drop policy if exists "Guardian links are seen by the two people they join" on public.guardian_links;
create policy "Guardian links are seen by the two people they join"
  on public.guardian_links for select
  using (auth.uid() in (guardian_id, student_id) or public.is_admin());

-- No insert/update/delete policy: every write is an RPC below. The revoke makes that
-- true even if a later grant (CI's blanket grant, say) widens the table privileges.
revoke all on public.guardian_links   from anon, authenticated;
grant select on public.guardian_links to authenticated;
revoke all on public.guardian_invites from anon, authenticated;
-- No policy at all: with RLS on and no grant, a client read or write is refused. The
-- definer RPC is the only path in, and it runs as the table's owner.
revoke all on public.guardian_redeem_attempts from anon, authenticated;

-- A payer reads the subscription they pay for. The holder's own policy
-- ("Users read own subscriptions", §13) still applies to the same row.
drop policy if exists "Payers read subscriptions they pay for" on public.subscriptions;
create policy "Payers read subscriptions they pay for"
  on public.subscriptions for select
  using (auth.uid() = payer_id);

-- ---- Helper ------------------------------------------------------------------

-- True when the caller is a linked guardian of this student. Used by the progress
-- RPC below; stable, so the planner can reuse it within one statement.
create or replace function public.is_guardian_of(p_student uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.guardian_links l
     where l.guardian_id = auth.uid() and l.student_id = p_student
  );
$$;

-- ---- RPCs: the child creates a code ------------------------------------------

-- Returns { code: 'XXXX-XXXX', expiresAt }. Withdraws the caller's earlier UNREDEEMED
-- codes first, so the newest code is the only one that can still link anyone.
-- The code comes from gen_random_uuid() (built in since PostgreSQL 13, so it does not
-- depend on pgcrypto's schema, which differs between Supabase and plain Postgres). The
-- 32-symbol alphabet divides 256 exactly, so taking a byte modulo 32 has no bias.
create or replace function public.create_guardian_invite()
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_me      uuid := auth.uid();
  v_alpha   constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_bytes   bytea;
  v_code    text;
  v_expires timestamptz := now() + interval '7 days';
  v_rows    integer := 0;
  v_tries   integer := 0;
  v_i       integer;
begin
  if v_me is null then
    raise exception 'Sign in to create a guardian code';
  end if;
  if public.current_role()::text is distinct from 'student' then
    raise exception 'Only student accounts can create a guardian code';
  end if;

  -- Serialise this student's calls: two concurrent ones would each delete the
  -- other's not-yet-visible code and leave two live codes behind.
  perform 1 from public.profiles where id = v_me for update;

  delete from public.guardian_invites
   where student_id = v_me and redeemed_at is null;

  -- A collision on the primary key is astronomically unlikely, but a retry is cheap.
  loop
    v_tries := v_tries + 1;
    v_bytes := decode(replace(gen_random_uuid()::text, '-', ''), 'hex');
    v_code := '';
    for v_i in 0..7 loop
      v_code := v_code || substr(v_alpha, (get_byte(v_bytes, v_i) % 32) + 1, 1);
    end loop;

    insert into public.guardian_invites (code, student_id, expires_at)
      values (v_code, v_me, v_expires)
      on conflict (code) do nothing;
    get diagnostics v_rows = row_count;

    exit when v_rows = 1 or v_tries >= 5;
  end loop;

  if v_rows <> 1 then
    raise exception 'Could not create a guardian code, please try again';
  end if;

  return jsonb_build_object(
    'code', substr(v_code, 1, 4) || '-' || substr(v_code, 5, 4),
    'expiresAt', v_expires
  );
end; $$;

-- ---- RPCs: the parent redeems a code -----------------------------------------

-- Links the caller (a parent or guardian) to the student who made the code.
--   - The code is matched case-insensitively, ignoring spaces and hyphens.
--   - A code that is malformed, unknown, already redeemed, expired, or the caller's
--     own returns { ok: false, reason: 'invalid_code' }. It is the SAME answer for all
--     of them, and it is a return, not a raise, so the attempt row is kept (see the
--     section header). A second redeem of the same code always fails.
--   - A guardian with ten failed attempts in the last hour is refused with a raise,
--     whatever code they send. Attempts older than a day are deleted here.
--   - It raises once the guardian already has six linked students, before the code is
--     looked at, so the answer at the cap says nothing about the code. Below the cap,
--     redeeming a code for a student the guardian is ALREADY linked to is not a new
--     link: it succeeds, and the code is marked redeemed.
--   - On success it returns { ok: true, studentId, displayName }. Attempt rows are not
--     cleared by a success, so a guesser cannot reset the count by linking once.
create or replace function public.redeem_guardian_invite(p_code text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_me           uuid := auth.uid();
  v_limit        constant integer  := 6;
  v_max_attempts constant integer  := 10;
  v_window       constant interval := interval '1 hour';
  v_keep         constant interval := interval '1 day';
  v_code         text := upper(regexp_replace(coalesce(p_code, ''), '[\s-]', '', 'g'));
  v_invite       public.guardian_invites%rowtype;
  v_student      public.profiles%rowtype;
  v_valid        boolean := false;
  v_recent       integer;
  v_linked       integer;
begin
  if v_me is null then
    raise exception 'Sign in to link a student';
  end if;
  if public.current_role()::text is distinct from 'parent' then
    raise exception 'Only parent or guardian accounts can link to a student';
  end if;

  -- Serialise this guardian's redemptions, so two codes redeemed at once cannot
  -- both pass the attempt count below, or the six-student count further down.
  perform 1 from public.profiles where id = v_me for update;

  delete from public.guardian_redeem_attempts
   where guardian_id = v_me and attempted_at < now() - v_keep;

  -- Counted before the code is looked at, so the limit holds whether or not the code
  -- is real. The raise rolls back, so the eleventh attempt is not recorded either.
  select count(*) into v_recent from public.guardian_redeem_attempts
   where guardian_id = v_me and attempted_at > now() - v_window;
  if v_recent >= v_max_attempts then
    raise exception 'Too many codes tried. Wait an hour, then try again';
  end if;

  -- The six-student cap is checked before the code too. Checked after it, a live code
  -- would raise the cap message while a dead one returned invalid_code, which tells a
  -- guardian at the cap which codes are real. So a guardian at the cap cannot redeem
  -- any code, including one for a child already linked (that link stands anyway).
  select count(*) into v_linked from public.guardian_links where guardian_id = v_me;
  if v_linked >= v_limit then
    raise exception 'You can be linked to up to % students', v_limit;
  end if;

  if v_code ~ '^[A-HJ-NP-Z2-9]{8}$' then
    select * into v_invite from public.guardian_invites where code = v_code for update;
    if found then
      v_valid := v_invite.redeemed_at is null
             and v_invite.expires_at > now()
             and v_invite.student_id <> v_me;
    end if;
  end if;

  if not v_valid then
    insert into public.guardian_redeem_attempts (guardian_id) values (v_me);
    return jsonb_build_object('ok', false, 'reason', 'invalid_code');
  end if;

  if not exists (
    select 1 from public.guardian_links
     where guardian_id = v_me and student_id = v_invite.student_id
  ) then
    insert into public.guardian_links (guardian_id, student_id)
      values (v_me, v_invite.student_id)
      on conflict do nothing;
  end if;

  update public.guardian_invites
     set redeemed_by = v_me, redeemed_at = now()
   where code = v_code;

  select * into v_student from public.profiles where id = v_invite.student_id;
  return jsonb_build_object(
    'ok', true,
    'studentId', v_student.id,
    'displayName', coalesce(nullif(v_student.display_name, ''), v_student.username)
  );
end; $$;

-- ---- RPCs: the two sides read their links ------------------------------------

-- A student's guardians: [{ guardianId, displayName, linkedAt }].
create or replace function public.list_my_guardians()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_me     uuid := auth.uid();
  v_result jsonb;
begin
  if v_me is null then
    raise exception 'Sign in to see your guardians';
  end if;
  if public.current_role()::text is distinct from 'student' then
    raise exception 'Only student accounts have a guardian list';
  end if;

  select coalesce(jsonb_agg(
           jsonb_build_object(
             'guardianId', p.id,
             'displayName', coalesce(nullif(p.display_name, ''), p.username),
             'linkedAt', l.created_at
           ) order by l.created_at, p.username),
         '[]'::jsonb)
    into v_result
    from public.guardian_links l
    join public.profiles p on p.id = l.guardian_id
   where l.student_id = v_me;

  return v_result;
end; $$;

-- A parent's linked students. `paidByMe` is true when a live subscription (active,
-- trialing or past_due) names this student as its holder and this parent as payer.
-- `cancelAtPeriodEnd` is the flag on that same subscription, and false when there is
-- none. `plan` is the plan the student actually holds, by caller_plan()'s rule: a live
-- school licence is 'school', then the cached plan, else 'free'. So a student whose
-- school already provides Plus shows 'school' here, and is not offered Plus.
create or replace function public.list_my_students()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_me     uuid := auth.uid();
  v_result jsonb;
begin
  if v_me is null then
    raise exception 'Sign in to see your students';
  end if;
  if public.current_role()::text is distinct from 'parent' then
    raise exception 'Only parent or guardian accounts have linked students';
  end if;

  select coalesce(jsonb_agg(
           jsonb_build_object(
             'studentId', s.id,
             'displayName', coalesce(nullif(s.display_name, ''), s.username),
             'username', s.username,
             -- The same precedence as caller_plan() (§17), for a student: a live school
             -- licence first, then the cached plan, else free.
             'plan', case
               when coalesce(sc.plan_status, 'none') in ('active', 'trialing', 'past_due') then 'school'
               when coalesce(s.stripe_plan, 'free') in ('plus', 'school') then s.stripe_plan
               else 'free'
             end,
             'planPeriodEnd', s.plan_period_end,
             'paidByMe', paid.id is not null,
             'cancelAtPeriodEnd', coalesce(paid.cancel_at_period_end, false),
             'linkedAt', l.created_at
           ) order by l.created_at, s.username),
         '[]'::jsonb)
    into v_result
    from public.guardian_links l
    join public.profiles s on s.id = l.student_id
    left join public.schools sc on sc.id = s.school_id
    left join lateral (
      select sub.id, sub.cancel_at_period_end
        from public.subscriptions sub
       where sub.user_id = s.id
         and sub.payer_id = v_me
         and sub.status in ('active', 'trialing', 'past_due')
       order by sub.current_period_end desc
       limit 1
    ) paid on true
   where l.guardian_id = v_me;

  return v_result;
end; $$;

-- Removes the link from either side. `removed` is false when there was no link to
-- remove. A subscription this parent pays for is left alone: removing the link does
-- not cancel it, and the parent keeps billing access through the portal.
create or replace function public.remove_guardian_link(p_other uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_me   uuid := auth.uid();
  v_rows integer := 0;
begin
  if v_me is null then
    raise exception 'Sign in to remove a link';
  end if;

  delete from public.guardian_links
   where (guardian_id = v_me and student_id = p_other)
      or (student_id = v_me and guardian_id = p_other);
  get diagnostics v_rows = row_count;

  return jsonb_build_object('removed', v_rows > 0);
end; $$;

-- ---- RPC: a parent reads a linked student's progress -------------------------

-- The same payload as get_student_progress (§18/§19, latest definition): { username,
-- byVerb, totals, trend }, plus displayName. The aggregation is copied from that
-- function rather than shared, so a change to one is a deliberate change to the other.
-- Raises unless the caller is a linked guardian of this student.
create or replace function public.get_guardian_student_progress(
  p_student_id uuid,
  p_days integer default 30
)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_days    integer := least(greatest(coalesce(p_days, 30), 1), 365);
  v_since   timestamptz := public.analytics_window_start(v_days);
  v_user    uuid := p_student_id;
  v_name    text;
  v_display text;
  v_byverb  jsonb;
  v_totals  jsonb;
  v_trend   jsonb;
begin
  if not public.is_guardian_of(p_student_id) then
    raise exception 'You can only view the progress of a student you are linked to';
  end if;

  select p.username, coalesce(nullif(p.display_name, ''), p.username)
    into v_name, v_display
    from public.profiles p
   where p.id = v_user;
  if v_name is null then
    raise exception 'That student no longer has an account';
  end if;

  select coalesce(jsonb_agg(row_obj order by (row_obj->>'attempts')::int desc), '[]'::jsonb)
    into v_byverb
  from (
    select jsonb_build_object(
      'label', coalesce(nullif(btrim(p.verb), ''), 'Unspecified'),
      'attempts', count(*),
      'students', 1,
      'avg_mark', round(avg(r.mark)::numeric, 1),
      'avg_band', round(avg(r.band)::numeric, 2),
      'low_band_rate', round(avg((r.band <= 3)::int)::numeric, 3),
      'avg_mark_frac',
        round(avg(r.mark::numeric / nullif(coalesce(r.total_marks, p.total_marks), 0))::numeric, 3)
    ) as row_obj
    from public.response_events r
    join public.prompts p on p.id = r.prompt_id
    where r.user_id = v_user and r.created_at >= v_since and r.band is not null
    group by coalesce(nullif(btrim(p.verb), ''), 'Unspecified')
  ) sub;

  select jsonb_build_object(
    'total_attempts', count(*),
    'unique_questions', count(distinct r.prompt_id),
    'repeat_attempts', count(*) - count(distinct (r.user_id, r.prompt_id)),
    'active_students', case when count(*) > 0 then 1 else 0 end,
    'avg_band', round(avg(r.band)::numeric, 2),
    'avg_mark_frac', round(avg(r.mark::numeric / nullif(coalesce(r.total_marks, p.total_marks), 0))::numeric, 3)
  ) into v_totals
  from public.response_events r
  join public.prompts p on p.id = r.prompt_id
  where r.user_id = v_user and r.created_at >= v_since and r.band is not null;

  select coalesce(
           jsonb_agg(jsonb_build_object('at', e.created_at, 'band', e.band, 'mark', e.mark)
                     order by e.created_at asc),
           '[]'::jsonb
         )
    into v_trend
  from (
    select created_at, band, mark
    from public.response_events
    where user_id = v_user and created_at >= v_since and band is not null
    order by created_at desc
    limit 100
  ) e;

  return jsonb_build_object(
    'username', v_name,
    'displayName', v_display,
    'byVerb', v_byverb,
    'totals', v_totals,
    'trend', v_trend
  );
end; $$;

-- ---- RPCs: a new sign-up becomes a parent account ----------------------------

-- Turns the CALLER's brand-new student account into a parent account.
--
-- Why it exists: email sign-up sends `account_type = 'parent'` in its metadata, which
-- handle_new_user (§7) reads. signInWithOAuth cannot carry user metadata, so a Google,
-- Microsoft or GitHub sign-up always lands as a student. The app keeps the choice in
-- the browser across the redirect and calls this once the session is back.
--
-- Why the guards: the change is offered to a brand-new account only, so it cannot be
-- used to re-label an account that has been in use. Refused unless ALL of these hold:
--   - the caller is signed in;
--   - the account is a student (already a parent is a no-op that returns the role);
--   - the profile was created within the last 30 minutes;
--   - the account holds no work: no responses, no response events, no AI usage, no
--     school, no paid plan, no class, no subscription, no guardian link or code.
-- An established student cannot discard their record by becoming a parent, and a used
-- account cannot change role at all. Teachers and admins are never changed here.
--
-- Why it can write `role`: it runs as its owner, which prevent_role_self_escalation (§9)
-- lets through. The caller gains no UPDATE privilege: a direct client write to `role` is
-- still refused.
create or replace function public.claim_parent_account()
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_me      uuid := auth.uid();
  v_role    text;
  v_created timestamptz;
  v_plan    text;
  v_school  uuid;
begin
  if v_me is null then
    raise exception 'Sign in to set up a parent account';
  end if;

  -- Serialise this account's calls, so two at once cannot both pass the checks below.
  select p.role::text, p.created_at, p.stripe_plan, p.school_id
    into v_role, v_created, v_plan, v_school
    from public.profiles p
   where p.id = v_me
     for update;
  if not found then
    raise exception 'No profile was found for this account';
  end if;

  if v_role = 'parent' then
    return jsonb_build_object('role', 'parent');
  end if;
  if v_role is distinct from 'student' then
    raise exception 'Only a student account can be set up as a parent account';
  end if;
  if v_created < now() - interval '30 minutes' then
    raise exception 'This account is more than 30 minutes old, so it cannot become a parent account. Sign up with a different email address to make one';
  end if;
  if v_school is not null or coalesce(v_plan, 'free') <> 'free' then
    raise exception 'This account has a school or paid plan, so it cannot become a parent account';
  end if;
  if exists (select 1 from public.responses where user_id = v_me)
     or exists (select 1 from public.response_events where user_id = v_me)
     or exists (select 1 from public.ai_usage where user_id = v_me)
     or exists (select 1 from public.class_members where user_id = v_me)
     or exists (select 1 from public.subscriptions where user_id = v_me)
     or exists (select 1 from public.guardian_links
                 where student_id = v_me or guardian_id = v_me)
     or exists (select 1 from public.guardian_invites where student_id = v_me) then
    raise exception 'This account already has work in it, so it cannot become a parent account';
  end if;

  update public.profiles set role = 'parent' where id = v_me;
  return jsonb_build_object('role', 'parent');
end; $$;

-- ---- Grants --------------------------------------------------------------------

revoke all on function public.is_guardian_of(uuid) from public, anon;
grant execute on function public.is_guardian_of(uuid) to authenticated;

revoke all on function public.create_guardian_invite() from public, anon;
grant execute on function public.create_guardian_invite() to authenticated;

revoke all on function public.redeem_guardian_invite(text) from public, anon;
grant execute on function public.redeem_guardian_invite(text) to authenticated;

revoke all on function public.list_my_guardians() from public, anon;
grant execute on function public.list_my_guardians() to authenticated;

revoke all on function public.list_my_students() from public, anon;
grant execute on function public.list_my_students() to authenticated;

revoke all on function public.remove_guardian_link(uuid) from public, anon;
grant execute on function public.remove_guardian_link(uuid) to authenticated;

revoke all on function public.get_guardian_student_progress(uuid, integer) from public, anon;
grant execute on function public.get_guardian_student_progress(uuid, integer) to authenticated;

revoke all on function public.claim_parent_account() from public, anon;
grant execute on function public.claim_parent_account() to authenticated;

-- ---- The parent AI allowance (§11 seeds the other groups) ---------------------
-- A parent is metered at the group default of 30 a day, the same as a free student.
-- Without this row resolve_ai_quota falls back to the built-in 50, which gave a parent
-- more than a student. Seeded here, not in §11's insert, because 'parent' is added to
-- app_role by the `alter type` at the top of this file. PostgreSQL will not let a value
-- added in the same transaction be used until that transaction commits, so a literal
-- 'parent' in §11 fails when the file runs as one transaction (psql -1, or a migration
-- runner that wraps it), with SQLSTATE 55P04 "unsafe use of new value". The insert is
-- therefore dynamic SQL. Where the value is not usable yet, the step is skipped with a
-- notice, and the next apply seeds it once the enum change has committed.
--
-- `on conflict do nothing` keeps whatever an admin has set since, so re-applying this
-- file never resets a parent's allowance to 30. Change it with set_role_ai_quota('parent', n).
do $$
begin
  execute 'insert into public.ai_quota_limits (role, daily_limit) '
       || 'values (''parent''::public.app_role, 30) on conflict (role) do nothing';
exception when sqlstate '55P04' then
  raise notice 'parent AI quota not seeded: app_role.parent is not committed yet; re-apply schema.sql to seed it (30 a day)';
end $$;

-- =============================================================================
-- §32 · Entitlement columns on profiles are written by the server only
-- -----------------------------------------------------------------------------
--     `profiles_update_self` (§9) lets a user update their OWN row, and Supabase
--     grants `authenticated` UPDATE on every public table, so without this guard
--     any signed-in user could run, through the client SDK:
--
--         update profiles set stripe_plan = 'plus' where id = auth.uid();
--
--     and hold Plus for free (caller_plan, has_unlimited_evaluations and the AI
--     quota all read that column), set `school_id` to a licensed school to draw on
--     its plan and AI pool, or lift their own `daily_ai_quota`. RLS is row-level,
--     so it cannot say which COLUMNS a user may change; this trigger does, in the
--     same way prevent_role_self_escalation (§9) guards `role`.
--
--     The rule keys on the role EXECUTING the statement, not on auth.uid(): a direct
--     client write runs as `authenticated` (or `anon`), while every sanctioned
--     writer runs as someone else — the Stripe webhook and the API routes use the
--     service role, and the definer RPCs (set_user_school, set_user_ai_quota, …) run
--     as their owner. Admins keep direct writes, as the row policy already allows.
--     The columns the app writes for itself (display_name, preferences, stats, the
--     agreement and quick-start stamps) are untouched.
-- =============================================================================

create or replace function public.prevent_entitlement_self_write()
returns trigger language plpgsql set search_path = public as $$
begin
  if current_user in ('authenticated', 'anon')
     and not public.is_admin()
     and (
       new.stripe_plan        is distinct from old.stripe_plan
       or new.stripe_customer_id is distinct from old.stripe_customer_id
       or new.plan_period_end    is distinct from old.plan_period_end
       or new.school_id          is distinct from old.school_id
       or new.daily_ai_quota     is distinct from old.daily_ai_quota
     ) then
    raise exception 'Plan, billing, school and quota fields can only be changed by the server'
      using errcode = '42501';
  end if;
  return new;
end; $$;

drop trigger if exists trg_profiles_block_entitlement_self_write on public.profiles;
create trigger trg_profiles_block_entitlement_self_write
  before update on public.profiles
  for each row execute function public.prevent_entitlement_self_write();

-- =============================================================================
-- §33 · Sign-up limits, enforced by the database
--
--     services/signupPolicy.ts checks VITE_ENABLE_SIGNUP and the allowed domains in the
--     browser, but the anon key ships in the bundle, so anyone can POST straight to
--     /auth/v1/signup and skip the form. Every account is a student with a daily AI
--     allowance that the operator pays for, so the limits have to hold on the server.
--
--     Supabase's "Before User Created" auth hook runs before each new account is
--     written, for email, phone, OAuth and SSO sign-ups alike, and can refuse it.
--     hook_before_user_created below is that hook. It reads one settings row, which
--     an admin changes with set_signup_settings() (from the admin panel), so the limits
--     are adjustable without a redeploy. None of this applies until the hook is switched
--     on in the dashboard: Authentication → Hooks → Before User Created.
--
--     The domain rule therefore covers SSO as well as self-registration, because the
--     hook fires for OAuth-created users too. VITE_ALLOWED_EMAIL_DOMAINS stays as the
--     client-side hint and should list the same domains.
--
--     Defaults change nothing: enabled, any domain, no daily cap.
-- =============================================================================

create table if not exists public.signup_settings (
  id                    boolean primary key default true check (id),
  signups_enabled       boolean not null default true,
  -- Bare domains, lowercase. Empty = any domain. Sub-domains of a listed domain pass.
  allowed_email_domains text[] not null default '{}',
  -- New accounts allowed per UTC day. Null = no cap.
  daily_signup_cap      integer check (daily_signup_cap is null or daily_signup_cap >= 0),
  updated_at            timestamptz,
  updated_by            uuid references public.profiles (id) on delete set null
);

insert into public.signup_settings (id) values (true) on conflict do nothing;

alter table public.signup_settings enable row level security;

-- Admins read the row. There is no insert, update or delete policy: every write goes
-- through set_signup_settings(), so the table cannot be edited around its checks.
drop policy if exists "Admins read signup settings" on public.signup_settings;
create policy "Admins read signup settings"
  on public.signup_settings for select
  using (public.is_admin());

-- The settings row, read by the admin panel's RPC and by the auth hook.
create or replace function public.get_signup_settings()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then
    raise exception 'Only admins can read sign-up settings';
  end if;
  return (
    select jsonb_build_object(
      'signups_enabled',       s.signups_enabled,
      'allowed_email_domains', to_jsonb(s.allowed_email_domains),
      'daily_signup_cap',      s.daily_signup_cap,
      'updated_at',            s.updated_at
    )
    from public.signup_settings s
    where s.id
  );
end; $$;

-- Admin-only setter. Normalises the domains (lowercase, trimmed, a leading '@' dropped,
-- empties and duplicates removed) so the hook compares like with like.
create or replace function public.set_signup_settings(
  p_enabled   boolean,
  p_domains   text[],
  p_daily_cap integer
)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_domains text[];
begin
  if not public.is_admin() then
    raise exception 'Only admins can change sign-up settings';
  end if;
  if p_enabled is null then
    raise exception 'Say whether sign-ups are enabled';
  end if;
  if p_daily_cap is not null and p_daily_cap < 0 then
    raise exception 'The daily sign-up cap must be zero or more, or blank for no cap';
  end if;

  select coalesce(array_agg(distinct s.d order by s.d), '{}'::text[])
    into v_domains
    from (
      select btrim(ltrim(btrim(lower(x)), '@')) as d
        from unnest(coalesce(p_domains, '{}'::text[])) as x
    ) s
   where s.d <> '';

  if exists (select 1 from unnest(v_domains) as d where d ~ '[[:space:]@/]') then
    raise exception 'Allowed domains must be bare domain names, such as education.nsw.gov.au';
  end if;

  insert into public.signup_settings
    (id, signups_enabled, allowed_email_domains, daily_signup_cap, updated_at, updated_by)
  values (true, p_enabled, v_domains, p_daily_cap, now(), auth.uid())
  on conflict (id) do update
    set signups_enabled       = excluded.signups_enabled,
        allowed_email_domains = excluded.allowed_email_domains,
        daily_signup_cap      = excluded.daily_signup_cap,
        updated_at            = excluded.updated_at,
        updated_by            = excluded.updated_by;

  return public.get_signup_settings();
end; $$;

-- The "Before User Created" hook. Supabase calls it with the event
--     {"metadata": {...}, "user": {"email": "...", ...}}
-- and reads the result: '{}' lets the account be created, and
--     {"error": {"http_code": 403, "message": "..."}}
-- refuses it with that message, which the sign-up form shows to the person.
--
-- It runs as supabase_auth_admin, which is why it is SECURITY INVOKER (the default)
-- and reads the settings through the policy granted to that role below, rather than
-- being a definer function. It is never callable by a signed-in user or anon: see the
-- revoke after it.
create or replace function public.hook_before_user_created(event jsonb)
returns jsonb language plpgsql stable set search_path = public as $$
declare
  v_enabled boolean;
  v_domains text[];
  v_cap     integer;
  v_email   text;
  v_domain  text;
  v_count   integer;
  v_refuse  text;
begin
  -- No row (a database that never ran this section) reads as the defaults.
  select s.signups_enabled, s.allowed_email_domains, s.daily_signup_cap
    into v_enabled, v_domains, v_cap
    from public.signup_settings s
   where s.id;
  v_enabled := coalesce(v_enabled, true);
  v_domains := coalesce(v_domains, '{}'::text[]);

  if not v_enabled then
    v_refuse := 'Sign-ups are closed for this site.';
  end if;

  -- Domain rule. Case-insensitive; a sub-domain of an allowed domain passes, but a
  -- domain that merely ends in the same letters does not (x@noteducation.nsw.gov.au).
  -- An account with no email (a phone sign-up) cannot satisfy a domain list.
  if v_refuse is null and cardinality(v_domains) > 0 then
    v_email  := lower(btrim(event #>> '{user,email}'));
    v_domain := substring(v_email from '@([^@]+)$');
    if v_domain is null or not exists (
         select 1 from unnest(v_domains) as d
          where v_domain = d or right(v_domain, length(d) + 1) = '.' || d
       ) then
      v_refuse := 'That email address can''t be used to sign up here. Use your school email address.';
    end if;
  end if;

  -- Daily cap. auth.users has no row for the account being created yet, so the count
  -- is the accounts already made today; the cap is reached when that is >= the cap.
  if v_refuse is null and v_cap is not null then
    select count(*) into v_count
      from auth.users
     where created_at >= (date_trunc('day', now() at time zone 'UTC')) at time zone 'UTC';
    if v_count >= v_cap then
      v_refuse := 'Sign-ups are paused for today. Try again tomorrow.';
    end if;
  end if;

  if v_refuse is null then
    return '{}'::jsonb;
  end if;
  return jsonb_build_object('error', jsonb_build_object('http_code', 403, 'message', v_refuse));
end; $$;

-- ---- Grants ---------------------------------------------------------------------

revoke all on public.signup_settings from anon, authenticated;
grant select on public.signup_settings to authenticated;

revoke all on function public.get_signup_settings() from public, anon;
grant execute on function public.get_signup_settings() to authenticated;

revoke all on function public.set_signup_settings(boolean, text[], integer) from public, anon;
grant execute on function public.set_signup_settings(boolean, text[], integer) to authenticated;

-- Nobody but the auth service may run the hook. Supabase's default privileges grant
-- EXECUTE to anon and authenticated on new functions, so revoke both explicitly.
revoke all on function public.hook_before_user_created(jsonb) from public, anon, authenticated;

-- The hook's own access, granted only where the role exists. A real Supabase project
-- always has supabase_auth_admin (and owns auth.users, so the grants below are no-ops
-- there). A plain Postgres has no such role and skips them with a notice.
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'supabase_auth_admin') then
    grant usage on schema public to supabase_auth_admin;
    grant usage on schema auth to supabase_auth_admin;
    grant select on auth.users to supabase_auth_admin;
    grant select on public.signup_settings to supabase_auth_admin;
    grant execute on function public.hook_before_user_created(jsonb) to supabase_auth_admin;

    drop policy if exists "Auth admin reads signup settings" on public.signup_settings;
    create policy "Auth admin reads signup settings"
      on public.signup_settings for select
      to supabase_auth_admin
      using (true);
  else
    raise notice 'supabase_auth_admin not found: sign-up hook grants skipped (not a Supabase project)';
  end if;
end $$;

-- =============================================================================
-- §34 · Course unlocks: a one-off fee per course, on top of a plan
--
--     A plan (free, plus, school) governs how much a student can do. A course unlock
--     governs which courses they can be MARKED in (projectDocs/course-unlocks.md). Two
--     tables hold that: the catalogue says which courses need an unlock and at what price,
--     and the unlocks say who has paid for one, or been granted one.
--
--     Only the server writes unlocks: the Stripe webhook on a paid checkout, and the admin
--     RPCs below. Nothing a signed-in user sends can add a row or move one, so a tampered
--     client cannot buy its way into a course it has not paid for. The catalogue is the
--     one table an admin writes directly, under RLS.
--
--     Nothing here changes behaviour on its own. The gates live in api/_lib/courseAccess.ts
--     and stay off until COURSE_UNLOCKS_ENABLED is set.
-- =============================================================================

create table if not exists public.course_catalogue (
  course_id       text primary key check (length(btrim(course_id)) > 0),
  -- false makes the course free to mark for everyone. A course with no row requires an unlock.
  unlock_required boolean not null default true,
  -- The per-course Stripe price. Null uses the default price from the server environment.
  stripe_price_id text,
  active          boolean not null default true,
  updated_at      timestamptz
);

create table if not exists public.course_unlocks (
  id                         uuid primary key default gen_random_uuid(),
  user_id                    uuid not null references public.profiles (id) on delete cascade,
  course_id                  text not null check (length(btrim(course_id)) > 0),
  source                     text not null check (source in ('purchase', 'grant')),
  -- One row per paid checkout, so a replayed webhook cannot add a second unlock.
  stripe_checkout_session_id text unique,
  stripe_payment_intent_id   text,
  granted_at                 timestamptz not null default now(),
  -- Null means the unlock never expires.
  expires_at                 timestamptz,
  -- Set by a refund or an admin revoke. A revoked row is kept, so the history stays.
  revoked_at                 timestamptz
);

create index if not exists course_unlocks_user_course_idx
  on public.course_unlocks (user_id, course_id);

-- The refund path finds an unlock by its payment intent.
create index if not exists course_unlocks_payment_intent_idx
  on public.course_unlocks (stripe_payment_intent_id);

alter table public.course_catalogue enable row level security;
alter table public.course_unlocks   enable row level security;

-- Any signed-in user reads the catalogue (the course picker shows prices). Only admins
-- write it.
drop policy if exists "Signed-in users read the course catalogue" on public.course_catalogue;
create policy "Signed-in users read the course catalogue"
  on public.course_catalogue for select
  to authenticated
  using (auth.uid() is not null);

drop policy if exists "Admins write the course catalogue" on public.course_catalogue;
create policy "Admins write the course catalogue"
  on public.course_catalogue for all
  to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- A user reads their own unlocks, and an admin reads all of them. There is no insert,
-- update or delete policy, and no write grant: rows come only from the service role
-- (the webhook) or the admin RPCs below.
drop policy if exists "Users read their own course unlocks" on public.course_unlocks;
create policy "Users read their own course unlocks"
  on public.course_unlocks for select
  to authenticated
  using (user_id = auth.uid() or public.is_admin());

-- The caller's active course ids: not revoked, and not past expires_at. Scoped to
-- auth.uid(), so a caller sees only its own. Security definer because the caller's
-- row-level read is not what decides it.
create or replace function public.my_course_unlocks()
returns setof text language sql stable security definer set search_path = public as $$
  select distinct u.course_id
    from public.course_unlocks u
   where u.user_id = auth.uid()
     and u.revoked_at is null
     and (u.expires_at is null or u.expires_at > now());
$$;

-- Admin-only. Hands an unlock out without payment (a scholarship, a mistaken purchase
-- put right). Each grant is its own row, so the history stays. A null p_expires_at
-- means it never expires.
create or replace function public.grant_course_unlock(
  p_user       uuid,
  p_course     text,
  p_expires_at timestamptz default null
)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_id uuid;
begin
  if not public.is_admin() then
    raise exception 'Only admins can grant a course unlock';
  end if;
  if p_user is null or p_course is null or btrim(p_course) = '' then
    raise exception 'A course unlock needs a user and a course';
  end if;

  insert into public.course_unlocks (user_id, course_id, source, expires_at)
  values (p_user, btrim(p_course), 'grant', p_expires_at)
  returning id into v_id;

  return v_id;
end; $$;

-- Admin-only. Takes back every active unlock the user holds for the course, and returns
-- how many were revoked (0 when there was nothing to revoke).
create or replace function public.revoke_course_unlock(p_user uuid, p_course text)
returns integer language plpgsql security definer set search_path = public as $$
declare
  v_count integer;
begin
  if not public.is_admin() then
    raise exception 'Only admins can revoke a course unlock';
  end if;

  update public.course_unlocks
     set revoked_at = now()
   where user_id = p_user
     and course_id = p_course
     and revoked_at is null;
  get diagnostics v_count = row_count;
  return v_count;
end; $$;

-- ---- Grants ---------------------------------------------------------------------

-- Supabase's default privileges grant anon and authenticated full access to new tables,
-- so revoke it, then grant back only what the policies above allow.
revoke all on public.course_catalogue from anon, authenticated;
grant select, insert, update, delete on public.course_catalogue to authenticated;

revoke all on public.course_unlocks from anon, authenticated;
grant select on public.course_unlocks to authenticated;

revoke all on function public.my_course_unlocks() from public, anon;
grant execute on function public.my_course_unlocks() to authenticated;

revoke all on function public.grant_course_unlock(uuid, text, timestamptz) from public, anon;
grant execute on function public.grant_course_unlock(uuid, text, timestamptz) to authenticated;

revoke all on function public.revoke_course_unlock(uuid, text) from public, anon;
grant execute on function public.revoke_course_unlock(uuid, text) to authenticated;

-- =============================================================================
-- §35 · Monthly PDF export allowance, by plan
--
--     Every PDF the app builds in the browser draws on one monthly pool per plan:
--     the marking feedback report, a student's progress report and the printable
--     writing prompt. The browser builds the file; this section decides whether it
--     may. The count lives here, not in localStorage, for the reason §14 gives for
--     marking: a count the browser keeps resets when the site data is cleared.
--
--     Allowances are PDFs per calendar month (UTC). An admin changes any of them
--     with set_plan_setting() and no deploy. Staff (admins and teachers) are never
--     metered, the rule has_unlimited_evaluations (§14) applies to marking, because
--     printing worksheets is part of their job.
--
--     The client asks consume_pdf_export() before it builds a PDF, and does not
--     build one when the answer is no. A browser can skip that call, as it can skip
--     every client gate. What this section makes real is a count a user cannot
--     clear, and the refusal a well-behaved client must act on.
--
--     Nothing here refunds a PDF. Refunding is server-only and no PDF is built on
--     the server, so a failed export is charged, the same trade-off the free
--     marking allowance makes on a failure after the count is spent.
--
--     The DEFAULTS in pdf_export_limits() must match PDF_EXPORT_MONTHLY_LIMITS in
--     services/planLimits.ts; tests/unit/entitlementConstants.test.ts pins them.
--     Idempotent: safe to re-run against an existing database.
-- =============================================================================

create table if not exists public.pdf_export_usage (
  user_id  uuid    not null references public.profiles (id) on delete cascade,
  month    date    not null,           -- first day of the UTC month being counted
  exports  integer not null default 0 check (exports >= 0),
  primary key (user_id, month)
);

alter table public.pdf_export_usage enable row level security;

-- Your own count only. There is no write policy: consume_pdf_export() is the only
-- writer, so a signed-in user cannot set their own count back down.
drop policy if exists "Users read own PDF export usage" on public.pdf_export_usage;
create policy "Users read own PDF export usage"
  on public.pdf_export_usage for select
  using (user_id = auth.uid());

-- The monthly allowance for each plan, as one JSON object. A plan_settings row
-- overrides a default for this deployment without a code change.
create or replace function public.pdf_export_limits()
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'free',   coalesce((select value from public.plan_settings where key = 'pdf_exports_free'),   0),
    'plus',   coalesce((select value from public.plan_settings where key = 'pdf_exports_plus'),   30),
    'school', coalesce((select value from public.plan_settings where key = 'pdf_exports_school'), 100)
  );
$$;

revoke all on function public.pdf_export_limits() from public, anon;
grant execute on function public.pdf_export_limits() to authenticated;

-- Admin-only setter for the three allowances, in the same bounded form as
-- set_plan_setting() in §14. Redefined here to accept the new keys.
create or replace function public.set_plan_setting(p_key text, p_value integer)
returns integer language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then
    raise exception 'Only admins can change plan settings';
  end if;
  if p_key not in (
    'free_evaluation_limit',
    'pdf_exports_free', 'pdf_exports_plus', 'pdf_exports_school'
  ) then
    raise exception 'Unknown plan setting %', p_key;
  end if;
  if p_value is null or p_value < 0 or p_value > 1000 then
    raise exception 'Plan setting % out of range (0-1000)', p_key;
  end if;

  insert into public.plan_settings (key, value, updated_by)
  values (p_key, p_value, auth.uid())
  on conflict (key) do update
    set value = excluded.value, updated_at = now(), updated_by = excluded.updated_by;

  return p_value;
end; $$;

revoke all on function public.set_plan_setting(text, integer) from public;
grant execute on function public.set_plan_setting(text, integer) to authenticated;

-- Spend one PDF from the caller's monthly allowance. Returns
-- { allowed, used, limit, unlimited, plan, limits }. The conditional ON CONFLICT
-- update makes check-and-increment one statement, so two tabs racing the last
-- PDF cannot both win (the same pattern as consume_evaluation, §14).
create or replace function public.consume_pdf_export()
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_user   uuid := auth.uid();
  v_month  date := (date_trunc('month', now() at time zone 'utc'))::date;
  v_plan   text := public.caller_plan();
  v_limits jsonb := public.pdf_export_limits();
  v_limit  integer := coalesce((v_limits ->> v_plan)::integer, 0);
  v_used   integer;
begin
  if v_user is null then
    raise exception 'Not authenticated';
  end if;

  if exists (select 1 from public.profiles p where p.id = v_user and p.role in ('admin', 'teacher')) then
    return jsonb_build_object('allowed', true, 'used', 0, 'limit', -1, 'unlimited', true,
      'plan', v_plan, 'limits', v_limits);
  end if;

  -- A zero allowance refuses the FIRST PDF too (the same guard as consume_evaluation).
  if v_limit <= 0 then
    return jsonb_build_object('allowed', false, 'used', 0, 'limit', v_limit, 'unlimited', false,
      'plan', v_plan, 'limits', v_limits);
  end if;

  insert into public.pdf_export_usage (user_id, month, exports)
  values (v_user, v_month, 1)
  on conflict (user_id, month) do update
    set exports = pdf_export_usage.exports + 1
    where pdf_export_usage.exports < v_limit
  returning exports into v_used;

  if v_used is null then
    -- The conditional update matched nothing: this month's allowance is spent.
    select exports into v_used
      from public.pdf_export_usage
     where user_id = v_user and month = v_month;
    return jsonb_build_object('allowed', false, 'used', coalesce(v_used, v_limit), 'limit', v_limit,
      'unlimited', false, 'plan', v_plan, 'limits', v_limits);
  end if;

  return jsonb_build_object('allowed', true, 'used', v_used, 'limit', v_limit, 'unlimited', false,
    'plan', v_plan, 'limits', v_limits);
end; $$;

revoke all on function public.consume_pdf_export() from public, anon;
grant execute on function public.consume_pdf_export() to authenticated;

-- Read-only view of this month's count, so the UI can show what is left without
-- spending anything. Same shape as consume_pdf_export().
create or replace function public.get_pdf_export_status()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_user   uuid := auth.uid();
  v_month  date := (date_trunc('month', now() at time zone 'utc'))::date;
  v_plan   text := public.caller_plan();
  v_limits jsonb := public.pdf_export_limits();
  v_limit  integer := coalesce((v_limits ->> v_plan)::integer, 0);
  v_used   integer;
begin
  if v_user is null then
    raise exception 'Not authenticated';
  end if;

  if exists (select 1 from public.profiles p where p.id = v_user and p.role in ('admin', 'teacher')) then
    return jsonb_build_object('used', 0, 'limit', -1, 'unlimited', true,
      'plan', v_plan, 'limits', v_limits);
  end if;

  select exports into v_used
    from public.pdf_export_usage
   where user_id = v_user and month = v_month;

  return jsonb_build_object('used', coalesce(v_used, 0), 'limit', v_limit, 'unlimited', false,
    'plan', v_plan, 'limits', v_limits);
end; $$;

revoke all on function public.get_pdf_export_status() from public, anon;
grant execute on function public.get_pdf_export_status() to authenticated;

-- Supabase's default privileges grant anon and authenticated full access to new
-- tables, so revoke that and grant back the read the policy above allows.
revoke all on public.pdf_export_usage from anon, authenticated;
grant select on public.pdf_export_usage to authenticated;

-- =============================================================================
-- End of schema.
-- Next: run supabase/seed.mjs to import courseData/*.json as approved content.
-- =============================================================================

-- Classroom subject selection is independent of checkout and course access.
create table if not exists public.student_subject_preferences (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  course_ids text[] not null default '{}',
  primary_course_id text,
  constraint primary_subject_selected
    check (primary_course_id is null or primary_course_id = any(course_ids))
);

alter table public.student_subject_preferences enable row level security;

drop policy if exists "Students manage their subject preferences"
  on public.student_subject_preferences;
create policy "Students manage their subject preferences"
  on public.student_subject_preferences
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

revoke all on table public.student_subject_preferences from public, anon, authenticated;
grant select, insert, update on table public.student_subject_preferences to authenticated;

-- =============================================================================
-- Staff registration. A confirmed account can request access, and only a
-- platform admin can approve it or attach an account to a verified school.
-- =============================================================================
create table if not exists public.staff_registration_requests (
  user_id uuid not null references public.profiles(id) on delete cascade,
  kind text not null check (kind in ('teacher', 'school')),
  status text not null default 'pending' check (status in ('pending', 'approved', 'declined')),
  contact_name text not null check (length(contact_name) between 1 and 120),
  contact_email text not null,
  school_name text,
  locality text,
  representative_role text,
  school_intent text check (school_intent in ('new', 'join')),
  requested_at timestamptz not null default now(),
  decided_at timestamptz,
  decided_by uuid references public.profiles(id) on delete set null,
  primary key (user_id, kind),
  check (
    kind = 'teacher' or (
      school_name is not null and length(school_name) between 1 and 160
      and locality is not null and length(locality) between 1 and 100
      and representative_role is not null and length(representative_role) between 1 and 100
      and school_intent is not null
    )
  )
);

alter table public.staff_registration_requests enable row level security;
revoke all on public.staff_registration_requests from public, anon, authenticated;
grant select (
  user_id, kind, status, contact_name, contact_email, school_name, locality,
  representative_role, school_intent, requested_at, decided_at
) on public.staff_registration_requests to authenticated;

drop policy if exists staff_registration_read on public.staff_registration_requests;
create policy staff_registration_read on public.staff_registration_requests
  for select to authenticated using (user_id = auth.uid() or public.is_admin());

create index if not exists staff_registration_pending_idx
  on public.staff_registration_requests (requested_at) where status = 'pending';

create or replace function public.request_staff_registration(
  p_kind text, p_contact_name text, p_school_name text default null,
  p_locality text default null, p_representative_role text default null,
  p_school_intent text default null
)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp as $$
declare
  v_request public.staff_registration_requests;
  v_email text;
  v_role public.app_role;
begin
  select u.email, p.role into v_email, v_role
    from auth.users u join public.profiles p on p.id = u.id
    where u.id = auth.uid() and u.email_confirmed_at is not null;
  if v_email is null then
    raise exception 'Sign in with a confirmed email address to request access.' using errcode = '42501';
  end if;
  if v_role = 'parent' then
    raise exception 'Contact support to add staff access to a parent or guardian account.' using errcode = '42501';
  end if;
  if p_kind is null or p_kind not in ('teacher', 'school') then
    raise exception 'Choose teacher or school registration.' using errcode = '22023';
  end if;

  insert into public.staff_registration_requests (
    user_id, kind, contact_name, contact_email, school_name, locality,
    representative_role, school_intent
  )
  values (
    auth.uid(), p_kind, nullif(btrim(p_contact_name), ''), v_email,
    case when p_kind = 'school' then nullif(btrim(p_school_name), '') end,
    case when p_kind = 'school' then nullif(btrim(p_locality), '') end,
    case when p_kind = 'school' then nullif(btrim(p_representative_role), '') end,
    case when p_kind = 'school' then p_school_intent end
  )
  on conflict (user_id, kind) do update
    set status = 'pending', contact_name = excluded.contact_name, contact_email = excluded.contact_email,
      school_name = excluded.school_name, locality = excluded.locality,
      representative_role = excluded.representative_role, school_intent = excluded.school_intent,
      requested_at = now(), decided_at = null, decided_by = null
    where staff_registration_requests.status = 'declined'
  returning * into v_request;

  if not found then
    select * into v_request from public.staff_registration_requests
      where user_id = auth.uid() and kind = p_kind;
  end if;
  return to_jsonb(v_request) - 'decided_by';
end; $$;

create or replace function public.review_staff_registration(
  p_user_id uuid, p_kind text, p_approve boolean, p_requested_at timestamptz,
  p_school_id uuid default null, p_new_school_name text default null
)
returns void language plpgsql security definer
set search_path = public, pg_temp as $$
declare
  v_request public.staff_registration_requests;
  v_role public.app_role;
  v_current_school uuid;
  v_school uuid := p_school_id;
  v_new_school text := nullif(btrim(p_new_school_name), '');
  v_email text;
  v_allowed text[];
  v_domain text;
begin
  if public.is_admin() is not true then
    raise exception 'Only platform administrators can review staff requests.' using errcode = '42501';
  end if;
  select * into v_request from public.staff_registration_requests
    where user_id = p_user_id and kind = p_kind for update;
  if not found or v_request.status <> 'pending' or v_request.requested_at is distinct from p_requested_at then
    raise exception 'The request changed. Reload the queue before reviewing it.' using errcode = '22023';
  end if;
  if p_approve is null then
    raise exception 'Choose whether to approve the request.' using errcode = '22023';
  end if;

  if p_approve then
    select u.email, p.role, p.school_id into v_email, v_role, v_current_school
      from public.profiles p join auth.users u on u.id = p.id
      where p.id = p_user_id and u.email_confirmed_at is not null for update of p;
    if v_email is distinct from v_request.contact_email or v_role = 'parent' then
      raise exception 'The account changed. Ask the applicant to confirm their details before approving.' using errcode = '22023';
    end if;

    -- An approval needs an address on the sign-up allowlist, when one is set. The
    -- sign-up hook applies the same list, but only once it is switched on, so this
    -- check holds either way. The domain is named so the admin knows what to add.
    select coalesce(s.allowed_email_domains, '{}'::text[]) into v_allowed
      from public.signup_settings s where s.id;
    v_domain := substring(lower(btrim(v_email)) from '@([^@]+)$');
    if cardinality(coalesce(v_allowed, '{}'::text[])) > 0 and not exists (
         select 1 from unnest(v_allowed) as d
          where v_domain = d or right(v_domain, length(d) + 1) = '.' || d
       ) then
      raise exception '%', format(
        '%s is not on the sign-up allowlist, so this request cannot be approved yet. To approve it, add %s under Admin → AI Usage Dashboard → Sign-up limits, then approve the request again. Adding a domain also lets people at that domain create accounts.',
        coalesce(v_domain, 'This email'), coalesce(v_domain, 'the domain')
      ) using errcode = '22023';
    end if;
    if p_kind = 'school' then
      if (v_school is null) = (v_new_school is null) then
        raise exception 'Select an existing school or confirm a new school name.' using errcode = '22023';
      end if;
      if v_new_school is not null then
        if length(v_new_school) > 160 then
          raise exception 'Keep the verified school name under 161 characters.' using errcode = '22023';
        end if;
        if v_request.school_intent <> 'new' or v_current_school is not null then
          raise exception 'Use an existing school for this request.' using errcode = '22023';
        end if;
        -- Serialise against school creation while checking for a near-identical name.
        lock table public.schools in share row exclusive mode;
        if exists (
          select 1 from public.schools
          where lower(regexp_replace(btrim(name), '[[:space:]]+', ' ', 'g'))
            = lower(regexp_replace(v_new_school, '[[:space:]]+', ' ', 'g'))
        ) then
          raise exception 'A school with that name already exists. Select it from the school list.' using errcode = '22023';
        end if;
        v_school := public.create_school(v_new_school);
      end if;
      if v_current_school is not null and v_current_school <> v_school then
        raise exception 'This account already belongs to another school. Review its membership first.' using errcode = '22023';
      end if;
      if not exists (select 1 from public.schools where id = v_school) then
        raise exception 'The selected school no longer exists.' using errcode = '22023';
      end if;
      update public.profiles set school_id = v_school where id = p_user_id;
    elsif v_school is not null or v_new_school is not null then
      raise exception 'School membership needs a school registration request.' using errcode = '22023';
    end if;

    if v_role = 'student' then
      perform public.set_user_role(p_user_id, 'teacher');
    end if;
  end if;

  update public.staff_registration_requests
    set status = case when p_approve then 'approved' else 'declined' end,
      decided_at = now(), decided_by = auth.uid()
    where user_id = p_user_id and kind = p_kind;
end; $$;

revoke all on function public.request_staff_registration(text, text, text, text, text, text)
  from public, anon;
revoke all on function public.review_staff_registration(uuid, text, boolean, timestamptz, uuid, text)
  from public, anon;
grant execute on function public.request_staff_registration(text, text, text, text, text, text)
  to authenticated;
grant execute on function public.review_staff_registration(uuid, text, boolean, timestamptz, uuid, text)
  to authenticated;

-- =============================================================================
-- §36 · One charge per marking submission (recovering a lost answer)
--
-- A marking takes one free evaluation (§14) and one AI unit (§11) before the
-- provider is called. Until now the server could not tell a retry from a new
-- submit: a dropped connection that the browser retried, or a timeout retry,
-- charged a second evaluation for one answer the student meant to submit once.
--
-- api/gemini.ts now reads an opaque id the browser stamps on each deliberate
-- submit (`__submissionId`, reused for automatic retries of that submit) and
-- claims it here BEFORE anything is charged. The row is a claim, not a log:
--
--   running    claimed. evaluation_spent and ai_units record what this submit
--              has already been charged, so a claim that is taken over after its
--              lease ran out (the earlier request died) is not charged again.
--   succeeded  the provider's answer, kept only so a replay can hand it over
--              again. Replays re-apply the caller's CURRENT plan redaction; they
--              charge nothing and call no provider.
--
-- A refused or failed submit deletes its row (after the server has given back
-- what it spent), so a later attempt with the same id starts clean.
--
-- Retention: a completed answer is kept for one hour, then removed by the next
-- claim. Rows also go with the account (on delete cascade). The stored answer is
-- the provider's raw response, which quotes the student's writing; the server
-- never writes it to a log.
--
-- SERVER ONLY. Only service_role may call these functions, the same rule as
-- refund_evaluation (§14). A caller who could complete or release a claim could
-- read another submit's answer or erase a charge.
-- =============================================================================

create table if not exists public.marking_submissions (
  user_id          uuid        not null references public.profiles (id) on delete cascade,
  submission_id    uuid        not null,
  status           text        not null default 'running'
                               check (status in ('running', 'succeeded')),
  lease_until      timestamptz,
  evaluation_spent boolean     not null default false,
  ai_units         integer     not null default 0 check (ai_units >= 0),
  result           jsonb,
  created_at       timestamptz not null default now(),
  expires_at       timestamptz not null default (now() + interval '1 hour'),
  primary key (user_id, submission_id),
  check (status <> 'succeeded' or result is not null)
);

create index if not exists marking_submissions_expires_idx
  on public.marking_submissions (expires_at);

-- No policies: nobody reads or writes this table except the functions below.
alter table public.marking_submissions enable row level security;
revoke all on public.marking_submissions from public, anon, authenticated;

-- Claim one submit. Returns one of:
--   { state: 'claimed', evaluation_spent, ai_units }  go ahead; charge only what is not yet spent
--   { state: 'replay', result }                       already answered: hand the answer over, charge nothing
--   { state: 'in_progress' }                          another request holds a live claim: wait, charge nothing
-- The insert is the race decider: of two concurrent claims, one inserts and the
-- other sees the committed row.
create or replace function public.claim_marking_submission(
  p_user uuid, p_submission uuid, p_lease_seconds integer default 90)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_row public.marking_submissions%rowtype;
begin
  if p_user is null or p_submission is null then
    raise exception 'claim_marking_submission: p_user and p_submission are required';
  end if;
  if p_lease_seconds is null or p_lease_seconds < 1 then
    raise exception 'claim_marking_submission: p_lease_seconds must be positive';
  end if;

  delete from public.marking_submissions where expires_at < now();

  insert into public.marking_submissions (user_id, submission_id, status, lease_until)
  values (p_user, p_submission, 'running', now() + make_interval(secs => p_lease_seconds))
  on conflict (user_id, submission_id) do nothing;
  if found then
    return jsonb_build_object('state', 'claimed', 'evaluation_spent', false, 'ai_units', 0);
  end if;

  select * into v_row from public.marking_submissions
   where user_id = p_user and submission_id = p_submission;
  if not found then
    -- Released between our insert and our read: the caller polls and claims again.
    return jsonb_build_object('state', 'in_progress');
  end if;

  if v_row.status = 'succeeded' then
    return jsonb_build_object('state', 'replay', 'result', v_row.result);
  end if;

  if v_row.lease_until > now() then
    return jsonb_build_object('state', 'in_progress');
  end if;

  -- The lease ran out: the earlier request died before it answered. Take the claim
  -- over, keeping what it already spent. The conditional update lets only one of
  -- two racing takeovers win.
  update public.marking_submissions
     set lease_until = now() + make_interval(secs => p_lease_seconds)
   where user_id = p_user and submission_id = p_submission
     and status = 'running' and lease_until <= now()
  returning * into v_row;
  if not found then
    return jsonb_build_object('state', 'in_progress');
  end if;

  return jsonb_build_object(
    'state', 'claimed', 'evaluation_spent', v_row.evaluation_spent, 'ai_units', v_row.ai_units);
end; $$;

-- Record what a claimed submit has been charged, straight after the charge. A
-- later takeover reads these back and does not charge them twice.
create or replace function public.note_marking_spend(
  p_user uuid, p_submission uuid, p_evaluation boolean default false, p_ai_units integer default 0)
returns boolean language plpgsql security definer set search_path = public as $$
begin
  update public.marking_submissions
     set evaluation_spent = evaluation_spent or coalesce(p_evaluation, false),
         ai_units = greatest(ai_units, coalesce(p_ai_units, 0))
   where user_id = p_user and submission_id = p_submission and status = 'running';
  return found;
end; $$;

-- The provider answered: keep the answer for replays, for an hour.
create or replace function public.complete_marking_submission(
  p_user uuid, p_submission uuid, p_result jsonb)
returns boolean language plpgsql security definer set search_path = public as $$
begin
  if p_result is null then
    raise exception 'complete_marking_submission: p_result is required';
  end if;
  update public.marking_submissions
     set status = 'succeeded', result = p_result, lease_until = null,
         expires_at = now() + interval '1 hour'
   where user_id = p_user and submission_id = p_submission and status = 'running';
  return found;
end; $$;

-- No answer came of this submit (refused, or the provider failed and the charge
-- was given back): remove the claim so a later attempt starts clean. Never removes
-- a completed answer.
create or replace function public.release_marking_submission(p_user uuid, p_submission uuid)
returns boolean language plpgsql security definer set search_path = public as $$
begin
  delete from public.marking_submissions
   where user_id = p_user and submission_id = p_submission and status = 'running';
  return found;
end; $$;

revoke all on function public.claim_marking_submission(uuid, uuid, integer)
  from public, anon, authenticated;
revoke all on function public.note_marking_spend(uuid, uuid, boolean, integer)
  from public, anon, authenticated;
revoke all on function public.complete_marking_submission(uuid, uuid, jsonb)
  from public, anon, authenticated;
revoke all on function public.release_marking_submission(uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.claim_marking_submission(uuid, uuid, integer) to service_role;
grant execute on function public.note_marking_spend(uuid, uuid, boolean, integer) to service_role;
grant execute on function public.complete_marking_submission(uuid, uuid, jsonb) to service_role;
grant execute on function public.release_marking_submission(uuid, uuid) to service_role;

-- §37 · Unsubmitted drafts on the account (#619)
--
-- A signed-in student's unsubmitted response is kept in the browser that wrote
-- it (IndexedDB). It is also copied here, so a second device can pick it up.
-- There is one current draft per student and question. Every save names the
-- revision it was based on: when the account has moved on since, nothing is
-- overwritten and the caller gets the account's copy back, so the two versions
-- can both be kept.
--
-- A version that is set aside is kept as a copy, never dropped, so a conflict
-- cannot lose writing. Copies are capped per question. Both tables are
-- owner-only. Writes go through the functions below, which run as the caller
-- (security invoker) under the owner policies.
-- =============================================================================
create table if not exists public.response_drafts (
  user_id         uuid not null references public.profiles (id) on delete cascade,
  prompt_id       uuid not null references public.prompts (id) on delete cascade,
  prompt_app_id   text not null,
  draft           text not null default '' check (length(draft) <= 200000),
  elapsed_seconds int  not null default 0 check (elapsed_seconds >= 0),
  rev             int  not null default 1 check (rev >= 1),
  updated_at      timestamptz not null default now(),
  primary key (user_id, prompt_id)
);

create table if not exists public.response_draft_copies (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null references public.profiles (id) on delete cascade,
  prompt_id       uuid not null references public.prompts (id) on delete cascade,
  prompt_app_id   text not null,
  draft           text not null check (length(draft) <= 200000),
  elapsed_seconds int  not null default 0 check (elapsed_seconds >= 0),
  kept_at         timestamptz not null default now()
);

create index if not exists idx_response_draft_copies_owner
  on public.response_draft_copies (user_id, prompt_id, kept_at);

alter table public.response_drafts enable row level security;
alter table public.response_draft_copies enable row level security;

drop policy if exists "Students read their own drafts" on public.response_drafts;
create policy "Students read their own drafts"
  on public.response_drafts for select to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists "Students write their own drafts" on public.response_drafts;
create policy "Students write their own drafts"
  on public.response_drafts for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

drop policy if exists "Students read their own draft copies" on public.response_draft_copies;
create policy "Students read their own draft copies"
  on public.response_draft_copies for select to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists "Students keep their own draft copies" on public.response_draft_copies;
create policy "Students keep their own draft copies"
  on public.response_draft_copies for insert to authenticated
  with check (user_id = (select auth.uid()));

drop policy if exists "Students remove their own draft copies" on public.response_draft_copies;
create policy "Students remove their own draft copies"
  on public.response_draft_copies for delete to authenticated
  using (user_id = (select auth.uid()));

revoke all on table public.response_drafts, public.response_draft_copies
  from public, anon, authenticated;
grant select, insert, update, delete on table public.response_drafts to authenticated;
grant select, insert, delete on table public.response_draft_copies to authenticated;

-- The question a draft belongs to. The app's own id (legacy id or row uuid),
-- seeded content first, the same order the marking save uses.
create or replace function public.response_draft_prompt(p_prompt text)
returns uuid language sql stable security invoker set search_path = public as $$
  select p.id from public.prompts p
  where p.legacy_id = p_prompt or p.id::text = p_prompt
  order by (p.created_by is not null), p.id
  limit 1;
$$;

-- Keeps a set-aside version as a copy. Empty text keeps nothing.
create or replace function public.response_draft_keep_copy(
  p_prompt uuid, p_app text, p_text text, p_elapsed int
) returns uuid language plpgsql security invoker set search_path = public as $$
declare
  v_id uuid;
begin
  if p_text is null or length(p_text) = 0 then return null; end if;
  if (select count(*) from public.response_draft_copies
        where user_id = auth.uid() and prompt_id = p_prompt) >= 20 then
    raise exception 'This response already has 20 kept copies. Delete one before keeping another.'
      using errcode = '22023';
  end if;
  insert into public.response_draft_copies (user_id, prompt_id, prompt_app_id, draft, elapsed_seconds)
    values (auth.uid(), p_prompt, p_app, p_text, greatest(0, least(coalesce(p_elapsed, 0), 10000000)))
    returning id into v_id;
  return v_id;
end; $$;

-- One save of the current draft. Returns {status: 'saved', rev, elapsedSeconds}
-- or {status: 'conflict', rev, draft, elapsedSeconds, updatedAt}. A conflict
-- writes nothing. With p_keep_copy, the account's version is kept as a copy and
-- replaced by p_text, whatever revision it is at now.
create or replace function public.save_response_draft(
  p_prompt text, p_text text, p_elapsed int, p_base_rev int, p_keep_copy boolean default false
) returns jsonb language plpgsql security invoker set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_prompt uuid;
  v_row public.response_drafts%rowtype;
  v_elapsed int := greatest(0, least(coalesce(p_elapsed, 0), 10000000));
  v_rev int;
  v_saved int;
begin
  if v_uid is null then raise exception 'Sign in to save your draft.' using errcode = '42501'; end if;
  if p_text is null or length(p_text) > 200000 then
    raise exception 'This draft is too long to save.' using errcode = '22023';
  end if;
  if p_base_rev is null or p_base_rev < 0 then
    raise exception 'Incomplete draft save.' using errcode = '22023';
  end if;
  v_prompt := public.response_draft_prompt(p_prompt);
  if v_prompt is null then
    raise exception 'That question is not in the library.' using errcode = '22023';
  end if;

  select * into v_row from public.response_drafts
    where user_id = v_uid and prompt_id = v_prompt for update;

  if not found then
    insert into public.response_drafts (user_id, prompt_id, prompt_app_id, draft, elapsed_seconds, rev)
      values (v_uid, v_prompt, p_prompt, p_text, v_elapsed, 1);
    return jsonb_build_object('status', 'saved', 'rev', 1, 'elapsedSeconds', v_elapsed);
  end if;

  if v_row.rev <> p_base_rev and not p_keep_copy then
    return jsonb_build_object('status', 'conflict', 'rev', v_row.rev, 'draft', v_row.draft,
      'elapsedSeconds', v_row.elapsed_seconds, 'updatedAt', v_row.updated_at);
  end if;

  -- Nothing to change: same text, and no more time than the account holds.
  if v_row.draft = p_text and v_elapsed <= v_row.elapsed_seconds then
    return jsonb_build_object('status', 'saved', 'rev', v_row.rev,
      'elapsedSeconds', v_row.elapsed_seconds);
  end if;

  if p_keep_copy and v_row.draft <> p_text then
    perform public.response_draft_keep_copy(v_prompt, v_row.prompt_app_id,
      v_row.draft, v_row.elapsed_seconds);
  end if;

  update public.response_drafts set
      draft = p_text,
      prompt_app_id = p_prompt,
      elapsed_seconds = greatest(elapsed_seconds, v_elapsed),
      rev = v_row.rev + 1,
      updated_at = now()
    where user_id = v_uid and prompt_id = v_prompt
    returning rev, elapsed_seconds into v_rev, v_saved;

  return jsonb_build_object('status', 'saved', 'rev', v_rev, 'elapsedSeconds', v_saved);
end; $$;

-- Sets a version aside as a copy, without touching the current draft.
create or replace function public.keep_response_draft_copy(
  p_prompt text, p_text text, p_elapsed int
) returns uuid language plpgsql security invoker set search_path = public as $$
declare
  v_prompt uuid;
begin
  if auth.uid() is null then raise exception 'Sign in to keep a copy.' using errcode = '42501'; end if;
  if p_text is null or length(p_text) > 200000 then
    raise exception 'This draft is too long to keep.' using errcode = '22023';
  end if;
  v_prompt := public.response_draft_prompt(p_prompt);
  if v_prompt is null then
    raise exception 'That question is not in the library.' using errcode = '22023';
  end if;
  return public.response_draft_keep_copy(v_prompt, p_prompt, p_text, p_elapsed);
end; $$;

revoke all on function public.response_draft_prompt(text) from public, anon;
revoke all on function public.response_draft_keep_copy(uuid, text, text, int) from public, anon;
revoke all on function public.save_response_draft(text, text, int, int, boolean) from public, anon;
revoke all on function public.keep_response_draft_copy(text, text, int) from public, anon;
grant execute on function public.response_draft_prompt(text) to authenticated;
grant execute on function public.response_draft_keep_copy(uuid, text, text, int) to authenticated;
grant execute on function public.save_response_draft(text, text, int, int, boolean) to authenticated;
grant execute on function public.keep_response_draft_copy(text, text, int) to authenticated;

-- =============================================================================
-- §38 · Curriculum revision (repeat course loads)
--
-- A signed-in student's browser used to download the whole curriculum, and
-- rewrite its saved copy, on every load. This section keeps one revision number
-- that moves whenever a curriculum table changes. The app reads it first and,
-- when its saved copy was built at the same revision, uses that copy and skips
-- the download.
--
-- Until this section is applied, the revision call fails and the app loads the
-- curriculum exactly as it did before. Nothing else depends on it.
-- =============================================================================
create table if not exists public.curriculum_state (
  id  int primary key default 1 check (id = 1),
  rev bigint not null default 1
);

insert into public.curriculum_state (id, rev) values (1, 1) on conflict (id) do nothing;

-- No policies: the table is read and moved only through the security definer
-- functions below, so no browser can write to it directly.
alter table public.curriculum_state enable row level security;

create or replace function public.bump_curriculum_revision()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  update public.curriculum_state set rev = rev + 1 where id = 1;
  return null;
end; $$;

-- One statement-level trigger per curriculum table. A bulk seed or import moves
-- the revision once per statement, not once per row.
do $$
declare
  t text;
begin
  foreach t in array array['courses', 'course_outcomes', 'topics', 'sub_topics', 'dot_points', 'prompts'] loop
    execute format('drop trigger if exists trg_%1$s_revision on public.%1$s;', t);
    execute format(
      'create trigger trg_%1$s_revision after insert or update or delete on public.%1$s
         for each statement execute function public.bump_curriculum_revision();', t);
  end loop;
end $$;

create or replace function public.curriculum_revision()
returns bigint language sql stable security definer set search_path = public as $$
  select rev from public.curriculum_state where id = 1;
$$;

revoke all on function public.bump_curriculum_revision() from public, anon, authenticated;
revoke all on function public.curriculum_revision() from public;
grant execute on function public.curriculum_revision() to anon, authenticated;

-- =============================================================================
-- §39 · What a caller with no account may run
--
-- The anon key ships in the site's own code, and Supabase grants anon EXECUTE on
-- every new function, so a function that is not revoked here or beside its
-- definition can be called by anyone at all. Its own guard is then the only thing
-- in the way. This section takes that grant back from every staff and admin
-- function, and from the functions that act on the caller's own account, so a
-- mistake in a guard is not enough on its own.
--
-- What anon keeps is what a row-level policy calls while a signed-out page reads
-- the library, and what the library itself reads. supabase/tests/no_account_tests.sql
-- holds the list, so a function added later has to be revoked or added there.
-- =============================================================================
do $$
declare
  f regprocedure;
begin
  foreach f in array array[
    'public.set_user_role(uuid, public.app_role)',
    'public.approve_prompt(uuid)',
    'public.reject_prompt(uuid)',
    'public.approve_sample_answer(uuid)',
    'public.reject_sample_answer(uuid)',
    'public.set_structure_status(text, uuid, public.content_status)',
    'public.set_role_ai_quota(public.app_role, integer)',
    'public.set_user_ai_quota(text, integer)',
    'public.set_school_ai_quota(text, integer)',
    'public.set_plan_setting(text, integer)',
    'public.create_school(text, integer)',
    'public.assign_user_school(text, text)',
    'public.agreement_acceptance_report(text)',
    'public.get_ai_usage_report(integer)',
    'public.get_ai_model_usage_report(integer)',
    'public.create_class(text, text, text, integer)',
    'public.enrol_in_class(uuid, text, text)',
    'public.remove_from_class(uuid, text)',
    'public.list_my_classes()',
    'public.list_class_members(uuid)',
    'public.visible_student_ids(uuid)',
    'public.get_class_analytics(integer, uuid)',
    'public.get_class_cohort(integer, uuid)',
    'public.get_response_students(integer, uuid)',
    'public.get_student_progress(text, integer, uuid)',
    'public.consume_ai_quota()',
    'public.get_ai_quota_status()',
    'public.record_ai_model_usage(text)',
    'public.consume_evaluation()',
    'public.get_evaluation_status()',
    'public.delete_my_account()',
    'public.save_marked_attempt(uuid, uuid, uuid, timestamptz, integer, text, integer, jsonb)'
  ]::regprocedure[] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;

  -- These take any user's id and answer for that user, so no browser may call them.
  -- The functions above that need them run as their owner, and the webhook uses the
  -- service role.
  foreach f in array array[
    'public.resolve_ai_quota(uuid)',
    'public.resolve_stripe_plan(uuid)',
    'public.has_unlimited_evaluations(uuid)'
  ]::regprocedure[] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;

-- =============================================================================
-- Past HSC switch
-- =============================================================================
-- Past HSC questions are NESA's. Until NESA permits their use, only an admin may
-- read them. To show them to everyone again:
--   update public.content_settings set show_past_hsc = true;
-- (or run "Supabase setup" with past_hsc = show).
create table if not exists public.content_settings (
  id            boolean primary key default true check (id),
  show_past_hsc boolean not null default false
);
-- Turning the switch changes what a reader may see, so browsers must reload the library.
drop trigger if exists trg_content_settings_revision on public.content_settings;
create trigger trg_content_settings_revision after insert or update on public.content_settings
  for each statement execute function public.bump_curriculum_revision();
insert into public.content_settings (id) values (true) on conflict do nothing;
-- No policies and no grants: only the function below and the SQL editor reach it.
alter table public.content_settings enable row level security;
revoke all on public.content_settings from anon, authenticated;

create or replace function public.past_hsc_visible()
returns boolean language sql stable security definer set search_path = public as $$
  select public.is_admin()
      or coalesce((select show_past_hsc from public.content_settings), false);
$$;

-- RESTRICTIVE: these narrow the read policies above, whatever they allow.
drop policy if exists prompts_past_hsc on public.prompts;
create policy prompts_past_hsc on public.prompts as restrictive for select
  using (not is_past_hsc or created_by = auth.uid() or (select public.past_hsc_visible()));

-- A sample answer is read only with its question (the subquery is itself under RLS).
drop policy if exists answers_past_hsc on public.sample_answers;
create policy answers_past_hsc on public.sample_answers as restrictive for select
  using (
    created_by = auth.uid()
    or (select public.past_hsc_visible())
    or exists (select 1 from public.prompts p where p.id = sample_answers.prompt_id)
  );

-- =============================================================================
-- §40 · Anonymised student work in the shared library (opt-in, 31 Dec 2026)
--
-- Sharing is OFF until the student says yes. Their switch is `profiles.sharing_on`
-- (default false). The app asks once, after a marked answer, with "Yes" and
-- "Not now" as equal choices, and records when it asked in `sharing_asked_at`.
-- The same question asks the student's age: 15 or over, or under 15
-- (`sharing_under_15`). The student states their own age. Sharing is not offered
-- to students under 15: answering under 15 turns the switch off, and the server
-- refuses ('under-15'). There is no parent or carer step. Accepting the terms is
-- not a yes.
--
-- Each marked human response, and its AI-improved version, can become one library
-- sample per question. The sample carries no author (created_by is null), and
-- student_shares is the only link back. The server (api/_lib/shareStudentWork.ts)
-- writes copies with the service role: pending first, then approved only after it
-- has re-read the switch and the under-15 answer.
--
-- Who can read a copy (restrictive policy on sample_answers, below):
--   pending or rejected copies: admins only, not teachers;
--   approved copies: signed-in users only, not anonymous visitors.
--
-- Switching sharing off, answering under 15, or deleting the account DELETES
-- every copy and its link (withdraw_student_shares). Nothing is only archived.
-- The student's own copies are listed by my_student_copies(), which the data
-- download uses.
--
-- The app works without this section: the endpoint answers 'unavailable'.
-- Safe to re-run: every statement is idempotent.
-- =============================================================================

alter table public.profiles
  add column if not exists sharing_on boolean not null default false;
alter table public.profiles
  add column if not exists sharing_under_15 boolean not null default false;
alter table public.profiles
  add column if not exists sharing_asked_at timestamptz;

-- True on a library sample that is a rewrite of a student's own response
-- (source 'AI'); the library badges it as AI-improved student work.
alter table public.sample_answers
  add column if not exists derived_from_student boolean not null default false;

-- True on a library sample that is a copy of a student's work (written by the
-- endpoint, with created_by null). The reading rule below keys off this column.
alter table public.sample_answers
  add column if not exists student_copy boolean not null default false;

create table if not exists public.student_shares (
  user_id          uuid not null references public.profiles (id) on delete cascade,
  prompt_id        uuid not null references public.prompts (id) on delete cascade,
  kind             text not null check (kind in ('response', 'improved')),
  sample_answer_id uuid references public.sample_answers (id) on delete set null,
  shared_at        timestamptz not null default now(),
  revoked_at       timestamptz,
  primary key (user_id, prompt_id, kind)
);
create index if not exists idx_student_shares_sample on public.student_shares (sample_answer_id);

alter table public.student_shares enable row level security;
revoke all on public.student_shares from anon, authenticated;
grant select on public.student_shares to authenticated;
drop policy if exists student_shares_read on public.student_shares;
create policy student_shares_read on public.student_shares for select
  using (user_id = auth.uid());
-- No insert, update or delete policy: only the service role writes these rows.

-- Deleting every copy a student shared, and their links. Returns how many copies
-- were deleted. Only the triggers below and the service role may run it.
create or replace function public.withdraw_student_shares(p_user uuid)
returns integer language plpgsql security definer set search_path = public as $$
declare
  n integer;
begin
  delete from public.sample_answers sa
   where sa.id in (
     select s.sample_answer_id
       from public.student_shares s
      where s.user_id = p_user
        and s.sample_answer_id is not null);
  get diagnostics n = row_count;

  delete from public.student_shares where user_id = p_user;
  return n;
end; $$;
revoke execute on function public.withdraw_student_shares(uuid) from public, anon, authenticated;

-- Runs when sharing is switched off, or when the student answers under 15.
create or replace function public.withdraw_shares_on_switch_off()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if (old.sharing_on and not new.sharing_on)
     or (not old.sharing_under_15 and new.sharing_under_15) then
    perform public.withdraw_student_shares(new.id);
  end if;
  return new;
end; $$;
revoke execute on function public.withdraw_shares_on_switch_off() from public, anon, authenticated;

drop trigger if exists trg_profiles_withdraw_on_switch_off on public.profiles;
create trigger trg_profiles_withdraw_on_switch_off
  after update of sharing_on, sharing_under_15 on public.profiles
  for each row execute function public.withdraw_shares_on_switch_off();

create or replace function public.withdraw_shares_on_delete()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform public.withdraw_student_shares(old.id);
  return old;
end; $$;
revoke execute on function public.withdraw_shares_on_delete() from public, anon, authenticated;

drop trigger if exists trg_profiles_withdraw_on_delete on public.profiles;
create trigger trg_profiles_withdraw_on_delete
  before delete on public.profiles
  for each row execute function public.withdraw_shares_on_delete();

-- Answering under 15 turns the switch off before the row is written, so the
-- switch can never read "on" for a student under 15. The after-update trigger
-- above then deletes their copies. Answering 15 or over does not turn sharing on:
-- only the student's own yes does that.
create or replace function public.under_15_stops_sharing()
returns trigger language plpgsql set search_path = public as $$
begin
  if new.sharing_under_15 then
    new.sharing_on := false;
  end if;
  return new;
end; $$;
revoke execute on function public.under_15_stops_sharing() from public, anon, authenticated;

drop trigger if exists trg_profiles_under_15_stops_sharing on public.profiles;
create trigger trg_profiles_under_15_stops_sharing
  before update of sharing_under_15 on public.profiles
  for each row execute function public.under_15_stops_sharing();

-- Who can read a student's copy. A restrictive policy is combined with the
-- existing read policy, so it can only remove access: pending and rejected copies
-- go to admins, and approved copies need a signed-in session. It reads the
-- student_copy column, not a function, so the anonymous role needs no execute
-- rights for it.
drop policy if exists student_copies_visibility on public.sample_answers;
create policy student_copies_visibility on public.sample_answers
  as restrictive for select
  using (
    not student_copy
    or public.is_admin()
    or (auth.uid() is not null and status = 'approved')
  );

-- The student's own copies, for the data download. Returns nothing for anyone else.
create or replace function public.my_student_copies()
returns table (prompt_id uuid, kind text, status text, shared_at timestamptz, answer text)
language sql stable security definer set search_path = public as $$
  select s.prompt_id, s.kind, sa.status::text, s.shared_at, sa.answer
    from public.student_shares s
    join public.sample_answers sa on sa.id = s.sample_answer_id
   where s.user_id = auth.uid()
     and s.revoked_at is null
   order by s.shared_at;
$$;
revoke execute on function public.my_student_copies() from public, anon;
grant execute on function public.my_student_copies() to authenticated;

-- =============================================================================
-- Content Audit Studio · atomic publication into an existing approved course
--
-- The existing contribution path creates an author's copy. Here an operator
-- updates the approved row itself, preserving its UUID and all student links.
-- History contains curriculum changes only. The RPC is the sole browser entry.
-- =============================================================================
alter table public.dot_points add column if not exists focus_areas text[];

create table if not exists public.audit_publications (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references public.courses(id) on delete cascade,
  published_by uuid references public.profiles(id) on delete set null,
  published_at timestamptz not null default clock_timestamp(),
  changes jsonb not null,
  undo jsonb not null,
  reverted_at timestamptz,
  reverted_by uuid references public.profiles(id) on delete set null
);
create index if not exists audit_publications_course
  on public.audit_publications(course_id, published_at desc) where reverted_at is null;
alter table public.audit_publications enable row level security;
revoke all on public.audit_publications from public, anon, authenticated;

-- A normal contribution cannot opt itself out of future seed updates or clear
-- the marker on a row that the Studio published.
create or replace function public.guard_admin_published()
returns trigger language plpgsql set search_path = pg_catalog as $$
declare protected boolean;
begin
  -- Seed checks the marker before each upsert. Recheck inside the write as
  -- well, in case a Studio publication committed between lookup and upsert.
  if current_user = 'service_role' and new.legacy_id is not null then
    execute format('select exists(select from public.%I where coalesce(legacy_id,id::text)=$1 and admin_published)',
                   tg_table_name) into protected using new.legacy_id;
    if protected then raise exception 'Studio content changed during seed. Retry the seed.'; end if;
  end if;
  if current_user in ('anon','authenticated') and not public.is_admin() then
    if (tg_op = 'INSERT' and new.admin_published)
       or (tg_op = 'UPDATE' and new.admin_published is distinct from old.admin_published) then
      raise exception 'Only admins can change publication protection';
    end if;
  end if;
  return new;
end $$;
revoke all on function public.guard_admin_published() from public, anon, authenticated;

do $$
declare t text;
begin
  foreach t in array array['topics','sub_topics','dot_points','prompts','sample_answers'] loop
    execute format('alter table public.%I add column if not exists admin_published boolean not null default false', t);
    execute format('create index if not exists %I on public.%I ((coalesce(legacy_id, id::text)))',
                   t || '_audit_app_id', t);
    execute format('drop trigger if exists guard_admin_published on public.%I', t);
    execute format('create trigger guard_admin_published before insert or update of admin_published,legacy_id
                    on public.%I for each row execute function public.guard_admin_published()', t);
  end loop;
end $$;

-- Translate *only* editable fields. Absent fields are omitted from the patch.
-- In particular the client cannot provide ownership, score, visibility, UUID,
-- storage object references or arbitrary SQL column names.
create or replace function public.audit_course_patch(k text, item jsonb, prior jsonb)
returns jsonb language plpgsql set search_path = pg_catalog as $$
declare
  fields jsonb;
  patch jsonb;
  image jsonb;
  field text;
begin
  case k
    when 'topic' then
      fields := '{"name":"name","year":"year","performanceBandDescriptors":"band_descriptors"}';
      if item ? 'performanceBandDescriptors' and jsonb_typeof(item->'performanceBandDescriptors') <> 'array' then
        raise exception 'Invalid performance band descriptors';
      end if;
      if item ? 'year' and (item->>'year') not in ('year11','year12') then
        raise exception 'Invalid syllabus year';
      end if;
    when 'subTopic' then
      fields := '{"name":"name"}';
    when 'dotPoint' then
      fields := '{"description":"description","focusAreas":"focus_areas"}';
    when 'prompt' then
      if coalesce((item->>'isPastHSC')::boolean, false) or (prior->>'is_past_hsc')::boolean
         or item ?| array['userDraft','draftElapsedSeconds'] then
        raise exception 'Past papers and private drafts cannot be published';
      end if;
      fields := '{"question":"question","verb":"verb","totalMarks":"total_marks",
        "scenario":"scenario","markingCriteria":"marking_criteria","linkedOutcomes":"linked_outcomes",
        "relatedTopics":"related_topics","prerequisiteKnowledge":"prerequisite_knowledge",
        "markerNotes":"marker_notes","commonStudentErrors":"common_student_errors","keywords":"keywords"}';
      if coalesce((item->>'totalMarks')::int, 0) <= 0 then
        raise exception 'A question needs positive total marks';
      end if;
    when 'sampleAnswer' then
      if item->>'source' = 'USER' or prior->>'source' = 'USER'
         or (prior->>'student_copy')::boolean or (prior->>'derived_from_student')::boolean
         or item ? 'savedAt' or (item->>'derivedFromStudent')::boolean or (item->>'withheld')::boolean then
        raise exception 'Student answers cannot be published';
      end if;
      if coalesce((item->>'band')::int,0) not between 1 and 6
         or coalesce((item->>'mark')::int,-1) < 0
         or coalesce(item->>'source','AI') not in ('AI','HSC_EXEMPLAR') then
        raise exception 'Invalid sample mark, band or source';
      end if;
      fields := '{"answer":"answer","source":"source","band":"band","mark":"mark",
        "prescribedText":"prescribed_text","feedback":"feedback","quickTip":"quick_tip"}';
    else raise exception 'Unknown syllabus level';
  end case;

  select jsonb_object_agg(f.value, item->f.key) into patch
    from jsonb_each_text(fields) f where item ? f.key;

  foreach field in array array['focus_areas','linked_outcomes','related_topics','prerequisite_knowledge',
                                'marker_notes','common_student_errors','keywords'] loop
    if patch ? field and (jsonb_typeof(patch->field) <> 'array' or exists (
      select from jsonb_array_elements(patch->field) e where jsonb_typeof(e) <> 'string'
    )) then raise exception 'Invalid list for %', field; end if;
  end loop;
  -- The importer fills missing optional text with an empty string. Preserve
  -- the stored NULL in that case, including on otherwise unchanged prompts.
  foreach field in array array['scenario','marking_criteria','feedback','quick_tip','prescribed_text'] loop
    if patch->>field = '' and prior->>field is null then patch := patch - field; end if;
  end loop;
  if k='topic' and patch->>'year'='year12' and prior->>'year' is null then
    patch := patch - 'year';
  end if;
  if k = 'prompt' and item ? 'scenarioImage' then
    image := item->'scenarioImage';
    if image ? 'storagePath' and image->>'storagePath' is distinct from prior->>'scenario_image_path' then
      raise exception 'Upload a new scenario image separately before publishing';
    end if;
    if image ? 'src' then
      if image->>'src' !~ '^(https://|/[^/]|courseData/images/)' then raise exception 'Invalid scenario image URL'; end if;
      patch := patch || jsonb_build_object('scenario_image_src',image->'src');
    end if;
    if image ? 'alt' then patch := patch || jsonb_build_object('scenario_image_alt',image->'alt'); end if;
    -- Legacy images receive a synthetic Date.now() when read by the browser.
    if image ? 'updatedAt' and (
      (image ? 'src' and image->>'src' is distinct from prior->>'scenario_image_src')
      or (image ? 'alt' and image->>'alt' is distinct from prior->>'scenario_image_alt')
    ) then
      patch := patch || jsonb_build_object('scenario_image_updated_at',to_timestamp((image->>'updatedAt')::numeric / 1000));
    end if;
  end if;
  return patch;
end $$;
revoke all on function public.audit_course_patch(text,jsonb,jsonb) from public, anon, authenticated;

-- Column names and tables come exclusively from the server's mapping above and
-- the private undo log. Omitted columns retain their defaults or current value.
create or replace function public.audit_course_write(t text, row_id uuid, patch jsonb, inserting boolean)
returns jsonb language plpgsql set search_path = pg_catalog as $$
declare
  cols text;
  saved jsonb;
begin
  select string_agg(quote_ident(key),',') into cols from jsonb_object_keys(patch) as f(key);
  if inserting then
    execute format('insert into public.%1$I (%2$s) select %2$s from jsonb_populate_record(null::public.%1$I,$1)',
                   t,cols) using patch;
  else
    execute format('update public.%1$I set (%2$s) = (select %2$s from jsonb_populate_record(null::public.%1$I,$1))
                    where id=$2',t,cols) using patch,row_id;
  end if;
  -- Read back the actual persisted fields after triggers; array order matters.
  execute format('select to_jsonb(r) from public.%I r where id=$1',t) into saved using row_id;
  if saved is null or exists (
    select from jsonb_each(patch) f where saved->f.key is distinct from f.value
  ) then raise exception 'Could not verify % after writing. Nothing was committed.', t; end if;
  return saved;
end $$;
revoke all on function public.audit_course_write(text, uuid, jsonb, boolean) from public, anon, authenticated;

-- Question edits already carry a version. Record the equivalent version for exemplars.
alter table public.sample_answers add column if not exists updated_at timestamptz not null default now();
drop trigger if exists trg_sample_answers_updated on public.sample_answers;
create trigger trg_sample_answers_updated before update on public.sample_answers
for each row execute function public.set_updated_at();

create or replace function public.admin_publish_course(
  p_action text, p_course_id text, p_topics jsonb default null, p_token text default null,
  p_batch_id uuid default null
) returns jsonb language plpgsql security definer set search_path = pg_catalog
set timezone = 'UTC' set lock_timeout = '3s' as $$
declare
  course uuid;
  batch public.audit_publications%rowtype;
  levels constant text[] := array['topic','subTopic','dotPoint','prompt','sampleAnswer'];
  tables constant text[] := array['topics','sub_topics','dot_points','prompts','sample_answers'];
  parents constant text[] := array['course_id','topic_id','sub_topic_id','dot_point_id','prompt_id'];
  labels constant text[] := array['name','name','description','question','answer'];
  n record;
  depth int;
  app_id text;
  db_id uuid;
  parent uuid;
  seen jsonb := '{}'::jsonb;
  wording text;
  wordings jsonb := '{}'::jsonb;
  matches jsonb;
  prior jsonb;
  patch jsonb;
  saved jsonb;
  restore jsonb;
  inserting boolean;
  reviving boolean;
  conflict boolean;
  pos int;
  fingerprints text[] := '{}';
  changes jsonb[] := '{}';
  field_changes jsonb;
  baseline_conflicts jsonb[] := '{}';
  baseline_version text;
  saved_versions jsonb := '{}'::jsonb;
  baseline_reason text;
  snapshots jsonb[] := '{}';
  entry jsonb;
  token text;
begin
  if not public.is_admin() then raise exception 'Admin required' using errcode='42501'; end if;
  if p_action is null or p_action not in ('preview','publish','history','rollback') then
    raise exception 'Unknown publication action';
  end if;
  -- The library permits multiple authors to have the same legacy ID. Serialize
  -- writers across lookup and insert, so a concurrent contribution/seed cannot
  -- slip a duplicate into the gap. Readers continue to see the last commit.
  if p_action in ('publish','rollback') then
    lock table public.courses, public.topics, public.sub_topics, public.dot_points,
               public.prompts, public.sample_answers in share row exclusive mode;
  end if;

  select id into course from public.courses where coalesce(legacy_id,id::text) = p_course_id
    and status='approved';
  if course is null or (select count(*) from public.courses where coalesce(legacy_id,id::text)=p_course_id) <> 1 then
    raise exception 'An unambiguous approved course is required';
  end if;
  if p_action = 'history' then
    return jsonb_build_object('batches',coalesce((
      select jsonb_agg(jsonb_build_object('batchId',b.id,'createdAt',b.published_at,
             'count',jsonb_array_length(b.changes),'changes',b.changes) order by b.published_at desc)
      from (select id,published_at,pub.changes from public.audit_publications pub
            where course_id=course and reverted_at is null order by published_at desc limit 20) b
    ), '[]'::jsonb));
  end if;

  if p_action = 'rollback' then
    select * into batch from public.audit_publications
      where id=p_batch_id and course_id=course and reverted_at is null for update;
    if not found then raise exception 'Publication is missing or already rolled back'; end if;
    -- Children first. Never delete a row: prompts may already carry student
    -- responses, drafts, or attempt history linked to their original UUID.
    for entry in select value from jsonb_array_elements(batch.undo) with ordinality order by ordinality desc loop
      depth := (entry->>'depth')::int;
      db_id := (entry->>'uuid')::uuid;
      execute format('select to_jsonb(r) from public.%I r where id=$1', tables[depth])
        into prior using db_id;
      if prior is null or (prior - 'updated_at') is distinct from entry->'after' then
        raise exception 'Content has changed since publication. Rollback cancelled.';
      end if;
      restore := entry->'restore';
      if restore->>'status' = 'archived' and depth < 5 then
        execute format('select exists (select from public.%I where %I=$1 and status <> ''archived'')',
                       tables[depth+1], parents[depth+1]) into conflict using db_id;
        if conflict then raise exception 'A later child prevents rollback of this publication'; end if;
      end if;
      perform public.audit_course_write(tables[depth],db_id,restore,false);
    end loop;
    -- Also invalidate the cache for a sample-only rollback.
    update public.curriculum_state set rev=rev+1 where id=1;
    update public.audit_publications set reverted_at=clock_timestamp(),reverted_by=auth.uid() where id=p_batch_id;
    return jsonb_build_object('batchId',p_batch_id,'verified',true);
  end if;

  if jsonb_typeof(p_topics) is distinct from 'array' or jsonb_array_length(p_topics)=0 then
    raise exception 'Supply at least one topic';
  end if;
  if p_action = 'publish' and p_token is null then raise exception 'Preview before publishing'; end if;
  seen := jsonb_build_object(p_course_id,course);
  -- Traverse in syllabus order. A new parent's UUID exists only in this map
  -- during preview; the preview token covers stable app IDs and existing rows.
  for n in
    with recursive tree(lvl,item,parent_key,total_marks,path) as (
      select 1,j.value,p_course_id,null::int,array[j.ordinality]
      from jsonb_array_elements(p_topics) with ordinality j
      union all
      select t.lvl+1,j.value,t.item->>'id',
        case when t.lvl=4 then (t.item->>'totalMarks')::int end, t.path || j.ordinality
      from tree t cross join lateral jsonb_array_elements(
        t.item->(array['subTopics','dotPoints','prompts','sampleAnswers'])[t.lvl]
      ) with ordinality j where t.lvl < 5
    ) select * from tree order by path
  loop
    depth := n.lvl;
    app_id := n.item->>'id';
    wording := n.item->>labels[depth];
    if jsonb_typeof(n.item->'id') is distinct from 'string' or btrim(app_id)='' or seen ? app_id then
      raise exception 'Missing or duplicate item ID: %', app_id;
    end if;
    if jsonb_typeof(n.item->labels[depth]) is distinct from 'string' or btrim(wording)='' then
      raise exception 'Missing % text for %',levels[depth],app_id;
    end if;
    parent := (seen->>n.parent_key)::uuid;
    execute format('select jsonb_agg(to_jsonb(r)) from public.%I r where coalesce(legacy_id,id::text)=$1',
                   tables[depth]) into matches using app_id;
    if jsonb_array_length(matches)>1 then raise exception 'Ambiguous existing ID: %',app_id; end if;
    prior := matches->0;
    inserting := prior is null;
    -- App IDs index a single shared tree, so an insertion cannot reuse a key
    -- from another level, even if that key belongs to a different course.
    if inserting and (
      exists (select from public.courses where coalesce(legacy_id,id::text)=app_id)
      or exists (select from public.topics where coalesce(legacy_id,id::text)=app_id)
      or exists (select from public.sub_topics where coalesce(legacy_id,id::text)=app_id)
      or exists (select from public.dot_points where coalesce(legacy_id,id::text)=app_id)
      or exists (select from public.prompts where coalesce(legacy_id,id::text)=app_id)
      or exists (select from public.sample_answers where coalesce(legacy_id,id::text)=app_id)
    ) then raise exception 'Item ID already used elsewhere: %',app_id; end if;
    reviving := coalesce(prior->>'status'='archived' and (prior->>'admin_published')::boolean
                         and prior->>'created_by' is null, false);
    if not inserting and (
      (prior->>parents[depth])::uuid is distinct from parent
      or (prior->>'status'<>'approved' and not reviving)
      or (prior->>'created_by' is not null and not exists (
        select from public.profiles where id=(prior->>'created_by')::uuid and role='admin'
      ))
    ) then raise exception 'Wrong parent, private or non-admin content: %', app_id; end if;

    db_id := coalesce((prior->>'id')::uuid,gen_random_uuid());
    seen := seen || jsonb_build_object(app_id,db_id);
    fingerprints := array_append(fingerprints, encode(sha256(convert_to(coalesce(prior::text,''),'UTF8')),'hex'));
    patch := public.audit_course_patch(levels[depth],n.item,prior);
    -- Check versions only for exported questions and samples in this payload.
    -- A null baseline on an existing row means its original version is unknown.
    if p_action = 'preview' and depth >= 4 and n.item ? 'studioBaseline' then
      baseline_version := n.item->>'studioBaseline';
      baseline_reason := case
        when baseline_version is null and prior is not null then 'unverified'
        when baseline_version is not null and
          (baseline_version::timestamptz is distinct from (prior->>'updated_at')::timestamptz)
          then 'changed'
        else null
      end;
      if baseline_reason is not null then
        baseline_conflicts := array_append(baseline_conflicts, jsonb_build_object(
          'id',app_id,'label',left(wording,160),'kind',levels[depth],'reason',baseline_reason
        ));
      end if;
    end if;
    if depth=5 and (n.item->>'mark')::int > n.total_marks then
      raise exception 'Sample mark exceeds total marks';
    end if;
    if not inserting and not reviving and not exists (
      select from jsonb_each(patch) f where prior->f.key is distinct from f.value
    ) then continue; end if;
    if depth >= 4 and (inserting or reviving or prior->>labels[depth] is distinct from wording) then
      wording := lower(btrim(wording));
      execute format('select exists(select from public.%I where %I=$1 and id<>$2
                       and status<>''archived'' and lower(btrim(%I))=$3)',
                     tables[depth],parents[depth],labels[depth])
        into conflict using parent,db_id,wording;
      wording := parent::text || ':' || wording;
      if conflict or wordings ? wording then raise exception 'Duplicate % wording: %', levels[depth],app_id; end if;
      wordings := wordings || jsonb_build_object(wording,true);
    end if;
    if p_action = 'preview' then
      select coalesce(jsonb_agg(jsonb_build_object(
        'field', f.key, 'before', prior->f.key, 'after', f.value
      ) order by f.key), '[]'::jsonb) into field_changes
      from jsonb_each(patch) f
      where inserting or reviving or prior->f.key is distinct from f.value;
    end if;
    changes := array_append(changes,jsonb_build_object('id',app_id,'kind',levels[depth],
      'label',left(n.item->>labels[depth],160),'action',case when inserting or reviving then 'insert' else 'update' end) ||
      case when p_action = 'preview' then jsonb_build_object('fields',field_changes) else '{}'::jsonb end);

    if p_action='publish' then
      patch := patch || '{"status":"approved","admin_published":true}'::jsonb;
      if inserting then
        patch := patch || jsonb_build_object('id',db_id,'legacy_id',app_id,parents[depth],parent);
        if depth<=3 then
          execute format('select coalesce(max(position),-1)+1 from public.%I where %I=$1',
                         tables[depth],parents[depth]) into pos using parent;
          patch := patch || jsonb_build_object('position',pos);
        end if;
        restore := '{"status":"archived"}';
      else
        select jsonb_object_agg(key,prior->key) into restore from jsonb_object_keys(patch) f(key);
      end if;
      saved := public.audit_course_write(tables[depth],db_id,patch,inserting);
      if depth >= 4 then
        saved_versions := saved_versions || jsonb_build_object(app_id, saved->'updated_at');
      end if;
      snapshots := array_append(snapshots,jsonb_build_object('depth',depth,'uuid',db_id,
                                'restore',restore,'after',saved - 'updated_at'));
    end if;
  end loop;
  token := encode(sha256(convert_to(jsonb_build_array(course,p_topics,fingerprints)::text,'UTF8')),'hex');
  if p_action='preview' then
    return jsonb_build_object('token',token,'changes',changes,'revision',public.curriculum_revision(),
      'baselineConflicts',baseline_conflicts,'verified',false);
  end if;
  -- Any failure, including a stale preview, aborts this entire transaction.
  if token is distinct from p_token then raise exception 'Stale preview. Preview these changes again.'; end if;
  if cardinality(changes)=0 then raise exception 'No changes to publish'; end if;
  -- Samples alone do not fire the ordinary curriculum revision trigger.
  update public.curriculum_state set rev=rev+1 where id=1;
  insert into public.audit_publications(course_id,published_by,changes,undo)
    values(course,auth.uid(),to_jsonb(changes),to_jsonb(snapshots)) returning id into batch.id;
  return jsonb_build_object('token',token,'changes',changes,'batchId',batch.id,'verified',true,'rowVersions',saved_versions);
end $$;

revoke all on function public.admin_publish_course(text,text,jsonb,text,uuid) from public, anon;
grant execute on function public.admin_publish_course(text,text,jsonb,text,uuid) to authenticated;
