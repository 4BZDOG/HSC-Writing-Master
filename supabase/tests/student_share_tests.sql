-- =============================================================================
-- Student sharing (schema §40) — negative and positive checks.
--
-- Run after schema.sql and the CI grants, like rls_negative_tests.sql. Every
-- check raises on failure, so `psql -v ON_ERROR_STOP=1` aborts the job. The
-- whole file is one transaction that rolls back, so it is safe on a project
-- with data.
--
-- Covers:
--   * a student sees only their own share links and cannot write them;
--   * a student cannot archive a library copy through RLS, nor run the
--     withdrawal function directly;
--   * switching sharing off archives that student's copies, and only theirs;
--   * deleting the account archives the copies too.
-- =============================================================================

begin;

insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000000000b1', 'share_test_a@example.test',
   '{"username":"share_test_a","display_name":"Share Test A"}'),
  ('00000000-0000-0000-0000-0000000000b2', 'share_test_b@example.test',
   '{"username":"share_test_b","display_name":"Share Test B"}')
on conflict (id) do nothing;

update public.profiles set role = 'student'
 where id in ('00000000-0000-0000-0000-0000000000b1',
              '00000000-0000-0000-0000-0000000000b2');

insert into public.courses (id, name, status)
  values ('00000000-0000-0000-0000-0000000000e1', 'Share Test Course', 'approved')
  on conflict (id) do nothing;
insert into public.topics (id, course_id, name, status)
  values ('00000000-0000-0000-0000-0000000000e2',
          '00000000-0000-0000-0000-0000000000e1', 'Share Test Topic', 'approved')
  on conflict (id) do nothing;
insert into public.sub_topics (id, topic_id, name, status)
  values ('00000000-0000-0000-0000-0000000000e3',
          '00000000-0000-0000-0000-0000000000e2', 'Share Test SubTopic', 'approved')
  on conflict (id) do nothing;
insert into public.dot_points (id, sub_topic_id, description, status)
  values ('00000000-0000-0000-0000-0000000000e4',
          '00000000-0000-0000-0000-0000000000e3', 'Share Test DotPoint', 'approved')
  on conflict (id) do nothing;
insert into public.prompts (id, dot_point_id, question, status)
  values ('00000000-0000-0000-0000-0000000000e5',
          '00000000-0000-0000-0000-0000000000e4', 'Share test question', 'approved')
  on conflict (id) do nothing;

-- Two library copies with no author on the row, as the server writes them.
insert into public.sample_answers (id, prompt_id, band, mark, answer, source, status, created_by)
  values
    ('00000000-0000-0000-0000-0000000000e6', '00000000-0000-0000-0000-0000000000e5',
     5, 20, 'Student A marked response', 'USER', 'approved', null),
    ('00000000-0000-0000-0000-0000000000e7', '00000000-0000-0000-0000-0000000000e5',
     5, 21, 'Student B improved response', 'AI', 'approved', null)
  on conflict (id) do nothing;

-- Their links. One question, one link per kind per student.
insert into public.student_shares (user_id, prompt_id, kind, sample_answer_id) values
  ('00000000-0000-0000-0000-0000000000b1', '00000000-0000-0000-0000-0000000000e5',
   'response', '00000000-0000-0000-0000-0000000000e6'),
  ('00000000-0000-0000-0000-0000000000b2', '00000000-0000-0000-0000-0000000000e5',
   'improved', '00000000-0000-0000-0000-0000000000e7')
  on conflict do nothing;

-- ---- 1. A student sees only their own links -------------------------------
do $$
declare
  seen integer;
begin
  perform set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000b1"}', true);
  set local role authenticated;
  select count(*) into seen from public.student_shares;
  reset role;
  if seen <> 1 then
    raise exception 'TEST FAILED: student A saw % share links, expected only their own (1)', seen;
  end if;
end $$;

-- ---- 2. A student cannot write their own link -----------------------------
do $$
begin
  perform set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000b1"}', true);
  set local role authenticated;
  begin
    insert into public.student_shares (user_id, prompt_id, kind)
      values ('00000000-0000-0000-0000-0000000000b1', '00000000-0000-0000-0000-0000000000e5', 'improved');
    reset role;
    raise exception 'TEST FAILED: a student inserted a share link';
  exception when insufficient_privilege then
    reset role;
  end;
end $$;

-- ---- 3. A student cannot archive a library copy through RLS ---------------
do $$
declare
  changed integer;
  status_now text;
begin
  perform set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000b1"}', true);
  set local role authenticated;
  update public.sample_answers set status = 'archived'
   where id = '00000000-0000-0000-0000-0000000000e6';
  get diagnostics changed = row_count;
  reset role;
  select status into status_now from public.sample_answers
   where id = '00000000-0000-0000-0000-0000000000e6';
  if changed <> 0 or status_now <> 'approved' then
    raise exception 'TEST FAILED: a student changed a library copy directly (rows %, status %)',
      changed, status_now;
  end if;
end $$;

-- ---- 4. A student cannot run the withdrawal function ----------------------
do $$
begin
  perform set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000b1"}', true);
  set local role authenticated;
  begin
    perform public.withdraw_student_shares('00000000-0000-0000-0000-0000000000b1');
    reset role;
    raise exception 'TEST FAILED: a student ran withdraw_student_shares directly';
  exception when insufficient_privilege then
    reset role;
  end;
end $$;

-- ---- 5. Switching sharing off archives that student's copies only ---------
do $$
declare
  a_status text;
  b_status text;
  a_revoked boolean;
begin
  perform set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000b1"}', true);
  set local role authenticated;
  update public.profiles set sharing_on = false
   where id = '00000000-0000-0000-0000-0000000000b1';
  reset role;

  select status into a_status from public.sample_answers
   where id = '00000000-0000-0000-0000-0000000000e6';
  select status into b_status from public.sample_answers
   where id = '00000000-0000-0000-0000-0000000000e7';
  select revoked_at is not null into a_revoked from public.student_shares
   where user_id = '00000000-0000-0000-0000-0000000000b1';

  if a_status <> 'archived' then
    raise exception 'TEST FAILED: switching off left student A''s copy % (expected archived)', a_status;
  end if;
  if not a_revoked then
    raise exception 'TEST FAILED: switching off did not close student A''s link';
  end if;
  if b_status <> 'approved' then
    raise exception 'TEST FAILED: switching off A changed B''s copy to % (expected approved)', b_status;
  end if;
end $$;

-- Switching back on does not re-share anything by itself.
do $$
declare
  a_status text;
begin
  perform set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000b1"}', true);
  set local role authenticated;
  update public.profiles set sharing_on = true
   where id = '00000000-0000-0000-0000-0000000000b1';
  reset role;
  select status into a_status from public.sample_answers
   where id = '00000000-0000-0000-0000-0000000000e6';
  if a_status <> 'archived' then
    raise exception 'TEST FAILED: switching sharing back on re-published a copy (%)', a_status;
  end if;
end $$;

-- ---- 6. Deleting the account archives the copies too ----------------------
do $$
declare
  b_status text;
begin
  -- Account deletion runs with no end-user session (the service role), so no
  -- JWT subject is set. The claim set by the earlier blocks is cleared first.
  perform set_config('request.jwt.claims', '{}', true);
  delete from public.profiles where id = '00000000-0000-0000-0000-0000000000b2';
  select status into b_status from public.sample_answers
   where id = '00000000-0000-0000-0000-0000000000e7';
  if b_status <> 'archived' then
    raise exception 'TEST FAILED: deleting student B left their copy % (expected archived)', b_status;
  end if;
end $$;

rollback;
