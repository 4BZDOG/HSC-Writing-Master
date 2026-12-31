-- =============================================================================
-- Student sharing (schema §40) — negative and positive checks.
--
-- Run after schema.sql and the CI grants, like rls_negative_tests.sql. Every
-- check raises on failure, so `psql -v ON_ERROR_STOP=1` aborts the job. The
-- whole file is one transaction that rolls back, so it is safe on a project
-- with data.
--
-- Covers:
--   * sharing is off by default;
--   * a student sees only their own share links and cannot write them;
--   * a student cannot change a library copy, nor run the deletion function;
--   * anonymous visitors cannot read a student's copy; signed-in users can read
--     approved copies, while pending copies are readable by admins only;
--   * the student's own copies, through my_student_copies();
--   * switching sharing off DELETES that student's copies and links, and only
--     theirs; switching back on re-shares nothing;
--   * answering under 15 switches sharing off and deletes the copies;
--   * deleting the account deletes the copies too.
-- =============================================================================

begin;

insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000000000b1', 'share_test_a@example.test',
   '{"username":"share_test_a","display_name":"Share Test A"}'),
  ('00000000-0000-0000-0000-0000000000b2', 'share_test_b@example.test',
   '{"username":"share_test_b","display_name":"Share Test B"}'),
  ('00000000-0000-0000-0000-0000000000b3', 'share_test_c@example.test',
   '{"username":"share_test_c","display_name":"Share Test C"}'),
  ('00000000-0000-0000-0000-0000000000a1', 'share_test_admin@example.test',
   '{"username":"share_test_admin","display_name":"Share Test Admin"}'),
  ('00000000-0000-0000-0000-0000000000c1', 'share_test_teacher@example.test',
   '{"username":"share_test_teacher","display_name":"Share Test Teacher"}')
on conflict (id) do nothing;

update public.profiles set role = 'student'
 where id in ('00000000-0000-0000-0000-0000000000b1',
              '00000000-0000-0000-0000-0000000000b2',
              '00000000-0000-0000-0000-0000000000b3');
update public.profiles set role = 'admin'
 where id = '00000000-0000-0000-0000-0000000000a1';
update public.profiles set role = 'teacher'
 where id = '00000000-0000-0000-0000-0000000000c1';
-- The three students have switched sharing on; the rest of the checks start there.
update public.profiles set sharing_on = true
 where id in ('00000000-0000-0000-0000-0000000000b1',
              '00000000-0000-0000-0000-0000000000b2',
              '00000000-0000-0000-0000-0000000000b3');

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

-- Three library copies with no author on the row, as the server writes them.
-- Bands are at or under the free band cap (3), so a free student can read them.
insert into public.sample_answers (id, prompt_id, band, mark, answer, source, status, created_by, student_copy)
  values
    ('00000000-0000-0000-0000-0000000000e6', '00000000-0000-0000-0000-0000000000e5',
     3, 20, 'Student A marked response', 'USER', 'approved', null, true),
    ('00000000-0000-0000-0000-0000000000e7', '00000000-0000-0000-0000-0000000000e5',
     3, 21, 'Student B improved response', 'AI', 'approved', null, true),
    ('00000000-0000-0000-0000-0000000000e8', '00000000-0000-0000-0000-0000000000e5',
     2, 15, 'Student C marked response', 'USER', 'approved', null, true)
  on conflict (id) do nothing;

insert into public.student_shares (user_id, prompt_id, kind, sample_answer_id) values
  ('00000000-0000-0000-0000-0000000000b1', '00000000-0000-0000-0000-0000000000e5',
   'response', '00000000-0000-0000-0000-0000000000e6'),
  ('00000000-0000-0000-0000-0000000000b2', '00000000-0000-0000-0000-0000000000e5',
   'improved', '00000000-0000-0000-0000-0000000000e7'),
  ('00000000-0000-0000-0000-0000000000b3', '00000000-0000-0000-0000-0000000000e5',
   'response', '00000000-0000-0000-0000-0000000000e8')
  on conflict do nothing;

-- ---- 0. Sharing is off by default --------------------------------------------
do $$
declare
  dflt text;
begin
  select column_default into dflt from information_schema.columns
   where table_schema = 'public' and table_name = 'profiles' and column_name = 'sharing_on';
  if dflt is null or dflt not like '%false%' then
    raise exception 'TEST FAILED: profiles.sharing_on defaults to % (expected false)', dflt;
  end if;
end $$;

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

-- ---- 3. A student cannot change a library copy through RLS ----------------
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

-- ---- 4. A student cannot run the deletion function ------------------------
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

-- ---- 5. Anonymous visitors cannot read a student's copy -------------------
do $$
declare
  seen integer := 0;
begin
  perform set_config('request.jwt.claims', '{}', true);
  set local role anon;
  begin
    select count(*) into seen from public.sample_answers
     where id in ('00000000-0000-0000-0000-0000000000e6', '00000000-0000-0000-0000-0000000000e7');
  exception when insufficient_privilege then
    seen := 0;
  end;
  reset role;
  if seen <> 0 then
    raise exception 'TEST FAILED: an anonymous visitor read % student copies', seen;
  end if;
end $$;

-- ---- 6. A signed-in user reads approved copies; teachers cannot read pending ones
do $$
declare
  approved_seen integer;
  pending_teacher integer;
  pending_admin integer;
begin
  -- Signed-in student reads both approved copies.
  perform set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000b2"}', true);
  set local role authenticated;
  select count(*) into approved_seen from public.sample_answers
   where id in ('00000000-0000-0000-0000-0000000000e6', '00000000-0000-0000-0000-0000000000e7');
  reset role;
  if approved_seen <> 2 then
    raise exception 'TEST FAILED: a signed-in student saw % of 2 approved copies', approved_seen;
  end if;

  -- Park copy A as pending (service role), then compare the teacher and the admin.
  perform set_config('request.jwt.claims', '{}', true);
  update public.sample_answers set status = 'pending'
   where id = '00000000-0000-0000-0000-0000000000e6';

  perform set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000c1"}', true);
  set local role authenticated;
  select count(*) into pending_teacher from public.sample_answers
   where id = '00000000-0000-0000-0000-0000000000e6';
  reset role;

  perform set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a1"}', true);
  set local role authenticated;
  select count(*) into pending_admin from public.sample_answers
   where id = '00000000-0000-0000-0000-0000000000e6';
  reset role;

  perform set_config('request.jwt.claims', '{}', true);
  update public.sample_answers set status = 'approved'
   where id = '00000000-0000-0000-0000-0000000000e6';

  if pending_teacher <> 0 then
    raise exception 'TEST FAILED: a teacher read a pending student copy';
  end if;
  if pending_admin <> 1 then
    raise exception 'TEST FAILED: an admin could not read a pending student copy (saw %)', pending_admin;
  end if;
end $$;

-- ---- 7. The student's own copies, through my_student_copies() -------------
do $$
declare
  a_answer text;
  b_answer text;
  a_rows integer;
begin
  perform set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000b1"}', true);
  set local role authenticated;
  select count(*) into a_rows from public.my_student_copies();
  select answer into a_answer from public.my_student_copies();
  reset role;

  perform set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000b2"}', true);
  set local role authenticated;
  select answer into b_answer from public.my_student_copies();
  reset role;

  if a_rows <> 1 or a_answer <> 'Student A marked response' then
    raise exception 'TEST FAILED: student A''s copies were % row(s), %', a_rows, a_answer;
  end if;
  if b_answer <> 'Student B improved response' then
    raise exception 'TEST FAILED: student B''s copies were %', b_answer;
  end if;
end $$;

-- ---- 8. Switching sharing off deletes that student's copies and links -----
do $$
declare
  a_copies integer;
  a_links integer;
  b_status text;
begin
  perform set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000b1"}', true);
  set local role authenticated;
  update public.profiles set sharing_on = false
   where id = '00000000-0000-0000-0000-0000000000b1';
  reset role;

  perform set_config('request.jwt.claims', '{}', true);
  select count(*) into a_copies from public.sample_answers
   where id = '00000000-0000-0000-0000-0000000000e6';
  select count(*) into a_links from public.student_shares
   where user_id = '00000000-0000-0000-0000-0000000000b1';
  select status into b_status from public.sample_answers
   where id = '00000000-0000-0000-0000-0000000000e7';

  if a_copies <> 0 then
    raise exception 'TEST FAILED: switching off left % copy of student A (expected deleted)', a_copies;
  end if;
  if a_links <> 0 then
    raise exception 'TEST FAILED: switching off left % link(s) for student A', a_links;
  end if;
  if b_status is distinct from 'approved' then
    raise exception 'TEST FAILED: switching off A changed B''s copy to % (expected approved)', b_status;
  end if;
end $$;

-- Switching back on does not re-share anything by itself.
do $$
declare
  a_copies integer;
begin
  perform set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000b1"}', true);
  set local role authenticated;
  update public.profiles set sharing_on = true
   where id = '00000000-0000-0000-0000-0000000000b1';
  reset role;
  perform set_config('request.jwt.claims', '{}', true);
  select count(*) into a_copies from public.sample_answers
   where id = '00000000-0000-0000-0000-0000000000e6';
  if a_copies <> 0 then
    raise exception 'TEST FAILED: switching sharing back on re-published a copy';
  end if;
end $$;

-- ---- 9. Answering under 15 turns sharing off and deletes the copy -------
do $$
declare
  b_copies integer;
  b_links integer;
  b_on boolean;
begin
  perform set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000b2"}', true);
  set local role authenticated;
  update public.profiles set sharing_under_15 = true
   where id = '00000000-0000-0000-0000-0000000000b2';
  reset role;

  perform set_config('request.jwt.claims', '{}', true);
  select count(*) into b_copies from public.sample_answers
   where id = '00000000-0000-0000-0000-0000000000e7';
  select count(*) into b_links from public.student_shares
   where user_id = '00000000-0000-0000-0000-0000000000b2';
  select sharing_on into b_on from public.profiles
   where id = '00000000-0000-0000-0000-0000000000b2';

  if b_copies <> 0 or b_links <> 0 then
    raise exception 'TEST FAILED: an under-15 answer left % copy and % link(s)', b_copies, b_links;
  end if;
  if b_on then
    raise exception 'TEST FAILED: an under-15 answer left sharing switched on';
  end if;
end $$;

-- Changing the age answer back does not switch sharing on again by itself.
do $$
declare
  b_on boolean;
begin
  perform set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000b2"}', true);
  set local role authenticated;
  update public.profiles set sharing_under_15 = false
   where id = '00000000-0000-0000-0000-0000000000b2';
  reset role;
  perform set_config('request.jwt.claims', '{}', true);
  select sharing_on into b_on from public.profiles
   where id = '00000000-0000-0000-0000-0000000000b2';
  if b_on then
    raise exception 'TEST FAILED: changing the age answer switched sharing on without a yes';
  end if;
end $$;

-- ---- 10. Deleting the account deletes the copies too ----------------------
do $$
declare
  c_copies integer;
  c_links integer;
begin
  -- Account deletion runs with no end-user session (the service role), so no
  -- JWT subject is set.
  perform set_config('request.jwt.claims', '{}', true);
  delete from public.profiles where id = '00000000-0000-0000-0000-0000000000b3';
  select count(*) into c_copies from public.sample_answers
   where id = '00000000-0000-0000-0000-0000000000e8';
  select count(*) into c_links from public.student_shares
   where user_id = '00000000-0000-0000-0000-0000000000b3';
  if c_copies <> 0 or c_links <> 0 then
    raise exception 'TEST FAILED: deleting student C left % copy and % link(s)', c_copies, c_links;
  end if;
end $$;

rollback;
