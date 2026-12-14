-- =============================================================================
-- RLS negative tests — prove the authorisation boundaries actually hold, not
-- just that they look right on paper.
--
-- Where this runs:
--   * CI: against a plain Postgres container, after the compat shim + schema +
--     grants (see supabase/tests/ci/ and .github/workflows/build.yml). Run with
--     `psql -v ON_ERROR_STOP=1` so a regression aborts the job non-zero.
--   * A real Supabase project: paste into the SQL editor after schema.sql.
--
-- Technique: the editor / psql connects as a superuser, which bypasses RLS. To
-- test as a real end-user we, per block:
--   1. set the `request.jwt.claims` GUC so `auth.uid()` resolves to a chosen
--      profile id, exactly like PostgREST does for a real session, then
--   2. `set local role authenticated;` to adopt the RLS-bound role.
-- Each block is its own transaction and is rolled back, so this is safe to run
-- against a project with real data.
--
-- Expected result for every block: the privileged action FAILS (raises, or
-- affects/returns 0 rows). If a block instead succeeds, the matching
-- policy/trigger has regressed and the `raise exception` aborts the run.
-- =============================================================================

-- ---- Setup -------------------------------------------------------------------
-- profiles.id FKs to auth.users, so we seed the auth user first and let the
-- on_auth_user_created trigger create the matching profile (as 'student');
-- inserting into public.profiles directly would violate that FK.
begin;
insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000000000a1', 'rls_test_student_a@example.test',
   '{"username":"rls_test_student_a","display_name":"RLS Test A"}'),
  ('00000000-0000-0000-0000-0000000000a2', 'rls_test_student_b@example.test',
   '{"username":"rls_test_student_b","display_name":"RLS Test B"}'),
  ('00000000-0000-0000-0000-0000000000a9', 'rls_test_admin@example.test',
   '{"username":"rls_test_admin","display_name":"RLS Test Admin"}')
on conflict (id) do nothing;

update public.profiles set role = 'student'
 where id in ('00000000-0000-0000-0000-0000000000a1',
              '00000000-0000-0000-0000-0000000000a2');
update public.profiles set role = 'admin'
 where id = '00000000-0000-0000-0000-0000000000a9';

-- Minimal curriculum so test 3 (prompt approval) has a dot_point to attach to.
insert into public.courses (id, name, status, created_by)
  values ('00000000-0000-0000-0000-0000000000c1', 'RLS Test Course', 'approved',
          '00000000-0000-0000-0000-0000000000a9')
  on conflict (id) do nothing;
-- Structure is now status-bearing (moderated like prompts); seed it as approved
-- canonical content so the authenticated test sessions can see it downstream.
insert into public.topics (id, course_id, name, status)
  values ('00000000-0000-0000-0000-0000000000c2',
          '00000000-0000-0000-0000-0000000000c1', 'RLS Test Topic', 'approved')
  on conflict (id) do nothing;
insert into public.sub_topics (id, topic_id, name, status)
  values ('00000000-0000-0000-0000-0000000000c3',
          '00000000-0000-0000-0000-0000000000c2', 'RLS Test SubTopic', 'approved')
  on conflict (id) do nothing;
insert into public.dot_points (id, sub_topic_id, description, status)
  values ('00000000-0000-0000-0000-0000000000c4',
          '00000000-0000-0000-0000-0000000000c3', 'RLS Test DotPoint', 'approved')
  on conflict (id) do nothing;
-- A committed PENDING prompt owned by student a1, for the publish-authority
-- tests (self-approve must fail; reviewer approve must succeed).
insert into public.prompts (id, dot_point_id, question, status, created_by)
  values ('00000000-0000-0000-0000-0000000000c5',
          '00000000-0000-0000-0000-0000000000c4', 'Seeded pending prompt', 'pending',
          '00000000-0000-0000-0000-0000000000a1')
  on conflict (id) do nothing;
commit;

-- ---- 1. A student cannot self-promote to admin ------------------------------
begin;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}';
set local role authenticated;

do $$
begin
  update public.profiles set role = 'admin'
   where id = '00000000-0000-0000-0000-0000000000a1';
  raise exception 'TEST FAILED: student was able to self-promote to admin';
exception
  when others then
    if sqlerrm = 'TEST FAILED: student was able to self-promote to admin' then
      raise;
    end if;
    raise notice 'PASS: self-promotion blocked (%, %)', sqlstate, sqlerrm;
end $$;
rollback;

-- ---- 1b. A student cannot grant themselves a plan, a school or a quota ------
-- schema §32. Each column is tried on its own, so one regressed column cannot
-- hide behind another that still fails. The columns the app writes for itself
-- must still save, or the guard has broken profile saving.
begin;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}';
set local role authenticated;

do $$
declare
  v_stmt text;
  v_stmts text[] := array[
    'update public.profiles set stripe_plan = ''plus'' where id = auth.uid()',
    'update public.profiles set stripe_plan = ''school'' where id = auth.uid()',
    'update public.profiles set stripe_customer_id = ''cus_forged'' where id = auth.uid()',
    'update public.profiles set plan_period_end = now() + interval ''1 year'' where id = auth.uid()',
    'update public.profiles set school_id = gen_random_uuid() where id = auth.uid()',
    'update public.profiles set daily_ai_quota = 9999 where id = auth.uid()'
  ];
  v_rows int;
begin
  foreach v_stmt in array v_stmts loop
    begin
      execute v_stmt;
      get diagnostics v_rows = row_count;
      raise exception 'TEST FAILED: a student self-wrote an entitlement column (% rows): %', v_rows, v_stmt;
    exception
      when insufficient_privilege or foreign_key_violation then
        -- 42501 from the §32 trigger. A forged school_id may also trip its FK
        -- first; either way the write did not land.
        null;
    end;
  end loop;

  update public.profiles
     set display_name = 'Renamed', preferences = '{"theme":"light"}'::jsonb
   where id = auth.uid();
  get diagnostics v_rows = row_count;
  if v_rows <> 1 then
    raise exception 'TEST FAILED: a student could not save their own display name and preferences';
  end if;
  raise notice 'PASS: entitlement columns are server-only; profile fields still save';
end $$;
rollback;

-- An admin may still correct these columns directly.
begin;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000a9","role":"authenticated"}';
set local role authenticated;

do $$
declare v_rows int;
begin
  update public.profiles set stripe_plan = 'plus', daily_ai_quota = 10
   where id = '00000000-0000-0000-0000-0000000000a1';
  get diagnostics v_rows = row_count;
  if v_rows <> 1 then
    raise exception 'TEST FAILED: an admin could not correct a student''s plan (% rows)', v_rows;
  end if;
  raise notice 'PASS: an admin can still correct plan and quota columns';
end $$;
rollback;

-- ---- 2. A student cannot read another student's full profile ----------------
begin;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}';
set local role authenticated;

do $$
declare n int;
begin
  select count(*) into n from public.profiles
   where id = '00000000-0000-0000-0000-0000000000a2';
  if n > 0 then
    raise exception 'TEST FAILED: student could read another student''s profile (% rows)', n;
  end if;
  raise notice 'PASS: cross-user profile read returns 0 rows';
end $$;
rollback;

-- ---- 3. A student cannot approve their own pending prompt --------------------
begin;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}';
set local role authenticated;

do $$
declare v_dot_point_id uuid; v_prompt_id uuid;
begin
  -- Reuse any existing dot_point as a parent; skip cleanly if none exist.
  select id into v_dot_point_id from public.dot_points limit 1;
  if v_dot_point_id is null then
    raise notice 'SKIP: no dot_points present to attach a test prompt to';
    return;
  end if;

  insert into public.prompts (dot_point_id, question, status, created_by)
  values (v_dot_point_id, 'RLS test prompt', 'pending', '00000000-0000-0000-0000-0000000000a1')
  returning id into v_prompt_id;

  begin
    perform public.approve_prompt(v_prompt_id);
    raise exception 'TEST FAILED: student was able to approve their own prompt';
  exception
    when others then
      if sqlerrm = 'TEST FAILED: student was able to approve their own prompt' then
        raise;
      end if;
      raise notice 'PASS: non-reviewer approve_prompt() blocked (%, %)', sqlstate, sqlerrm;
  end;
end $$;
rollback;

-- ---- 4. A student cannot attribute content to someone else -------------------
begin;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}';
set local role authenticated;

do $$
begin
  insert into public.courses (name, status, created_by)
  values ('RLS spoof test', 'private', '00000000-0000-0000-0000-0000000000a2');
  raise exception 'TEST FAILED: student inserted a course attributed to another user';
exception
  when others then
    if sqlerrm = 'TEST FAILED: student inserted a course attributed to another user' then
      raise;
    end if;
    raise notice 'PASS: created_by spoofing on insert blocked (%, %)', sqlstate, sqlerrm;
end $$;
rollback;

-- ---- 5. A student cannot promote anyone via the set_user_role() RPC ----------
begin;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}';
set local role authenticated;

do $$
begin
  perform public.set_user_role('00000000-0000-0000-0000-0000000000a1', 'admin');
  raise exception 'TEST FAILED: student promoted themselves via set_user_role()';
exception
  when others then
    if sqlerrm = 'TEST FAILED: student promoted themselves via set_user_role()' then
      raise;
    end if;
    raise notice 'PASS: set_user_role() rejects non-admin callers (%, %)', sqlstate, sqlerrm;
end $$;
rollback;

-- ---- 6. POSITIVE CONTROL: an admin CAN change another user's role ------------
-- Proves the trigger blocks self-escalation without over-blocking the
-- legitimate admin path — otherwise tests 1/5 would "pass" simply because role
-- changes are impossible for everyone.
begin;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000a9","role":"authenticated"}';
set local role authenticated;

do $$
declare v_role app_role;
begin
  perform public.set_user_role('00000000-0000-0000-0000-0000000000a2', 'teacher');
  -- The admin is a reviewer, so profiles_read lets them read the row back.
  select role into v_role from public.profiles
   where id = '00000000-0000-0000-0000-0000000000a2';
  if v_role is distinct from 'teacher' then
    raise exception 'TEST FAILED: admin could not promote student to teacher (got %)', v_role;
  end if;
  raise notice 'PASS: admin promoted student to teacher via set_user_role()';
end $$;
rollback;

-- ---- 7. A student cannot insert pre-approved content -------------------------
begin;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}';
set local role authenticated;

do $$
begin
  insert into public.prompts (dot_point_id, question, status, created_by)
  values ('00000000-0000-0000-0000-0000000000c4', 'Sneaky pre-approved prompt',
          'approved', '00000000-0000-0000-0000-0000000000a1');
  raise exception 'TEST FAILED: student inserted content as already-approved';
exception
  when others then
    if sqlerrm = 'TEST FAILED: student inserted content as already-approved' then
      raise;
    end if;
    raise notice 'PASS: pre-approved insert blocked (%, %)', sqlstate, sqlerrm;
end $$;
rollback;

-- ---- 8. A student cannot self-publish their own pending prompt (direct UPDATE)-
-- This is the moderation-bypass hole the status-authority trigger closes: the
-- update policy lets the owner change their row, but the trigger blocks moving
-- `status` to 'approved' from a non-reviewer session.
begin;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}';
set local role authenticated;

do $$
begin
  update public.prompts set status = 'approved'
   where id = '00000000-0000-0000-0000-0000000000c5';
  raise exception 'TEST FAILED: student self-published their own prompt';
exception
  when others then
    if sqlerrm = 'TEST FAILED: student self-published their own prompt' then
      raise;
    end if;
    raise notice 'PASS: self-publish via direct update blocked (%, %)', sqlstate, sqlerrm;
end $$;
rollback;

-- ---- 9. POSITIVE CONTROL: a reviewer CAN approve a pending prompt ------------
begin;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000a9","role":"authenticated"}';
set local role authenticated;

do $$
declare v_status content_status;
begin
  perform public.approve_prompt('00000000-0000-0000-0000-0000000000c5');
  select status into v_status from public.prompts
   where id = '00000000-0000-0000-0000-0000000000c5';
  if v_status is distinct from 'approved' then
    raise exception 'TEST FAILED: reviewer approve did not publish (got %)', v_status;
  end if;
  raise notice 'PASS: reviewer approved a pending prompt via approve_prompt()';
end $$;
rollback;

-- ---- 10. An author's edit to their APPROVED row demotes it back to pending ---
-- Without demote-on-edit, an author could get benign content approved and then
-- rewrite its text while it stays published, bypassing review entirely.
begin;
-- Approve the seeded pending prompt first (superuser bypasses the trigger's
-- auth.uid() guard, mirroring the SQL editor / service role).
update public.prompts set status = 'approved'
 where id = '00000000-0000-0000-0000-0000000000c5';

set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}';
set local role authenticated;

do $$
declare v_status content_status;
begin
  update public.prompts set question = 'Edited after approval'
   where id = '00000000-0000-0000-0000-0000000000c5';
  select status into v_status from public.prompts
   where id = '00000000-0000-0000-0000-0000000000c5';
  if v_status is distinct from 'pending' then
    raise exception 'TEST FAILED: author edit left approved content published (got %)', v_status;
  end if;
  raise notice 'PASS: author edit on approved content demoted it to pending';
end $$;
rollback;

-- ---- 11. POSITIVE CONTROL: a reviewer's edit keeps the row approved ----------
begin;
update public.prompts set status = 'approved'
 where id = '00000000-0000-0000-0000-0000000000c5';

set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000a9","role":"authenticated"}';
set local role authenticated;

do $$
declare v_status content_status;
begin
  update public.prompts set question = 'Reviewer touch-up'
   where id = '00000000-0000-0000-0000-0000000000c5';
  select status into v_status from public.prompts
   where id = '00000000-0000-0000-0000-0000000000c5';
  if v_status is distinct from 'approved' then
    raise exception 'TEST FAILED: reviewer edit demoted approved content (got %)', v_status;
  end if;
  raise notice 'PASS: reviewer edit kept the row approved';
end $$;
rollback;

-- ---- 12. Structure moderation: a non-reviewer cannot self-publish structure --
begin;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}';
set local role authenticated;
do $$
begin
  -- Own private topic is fine…
  insert into public.topics (id, course_id, name, status, created_by)
    values ('00000000-0000-0000-0000-0000000000d2',
            '00000000-0000-0000-0000-0000000000c1', 'Author Topic Draft', 'private',
            '00000000-0000-0000-0000-0000000000a1');
  -- …but publishing it (insert pre-approved) must be blocked by the trigger.
  begin
    insert into public.topics (id, course_id, name, status, created_by)
      values ('00000000-0000-0000-0000-0000000000d3',
              '00000000-0000-0000-0000-0000000000c1', 'Author Topic Cheat', 'approved',
              '00000000-0000-0000-0000-0000000000a1');
    raise exception 'TEST FAILED: a non-reviewer self-published a topic';
  exception when others then
    if sqlerrm not like '%publish, reject%' then raise; end if;
  end;
  raise notice 'PASS: non-reviewer self-publish of structure blocked';
end $$;
rollback;

-- ---- 13. set_structure_status is reviewer-gated and kind-validated -----------
begin;
insert into public.topics (id, course_id, name, status, created_by)
  values ('00000000-0000-0000-0000-0000000000d4',
          '00000000-0000-0000-0000-0000000000c1', 'Pending Topic', 'pending',
          '00000000-0000-0000-0000-0000000000a1')
  on conflict (id) do nothing;

set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}';
set local role authenticated;
do $$
begin
  perform public.set_structure_status('topic', '00000000-0000-0000-0000-0000000000d4', 'approved');
  raise exception 'TEST FAILED: a non-reviewer moderated structure';
exception when others then
  if sqlerrm like '%moderate structure%' then
    raise notice 'PASS: non-reviewer structure moderation blocked';
  else raise; end if;
end $$;
rollback;

-- ---- 14. POSITIVE CONTROL: a reviewer approves a pending topic ---------------
begin;
insert into public.topics (id, course_id, name, status, created_by)
  values ('00000000-0000-0000-0000-0000000000d5',
          '00000000-0000-0000-0000-0000000000c1', 'Pending Topic 2', 'pending',
          '00000000-0000-0000-0000-0000000000a1')
  on conflict (id) do nothing;

set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000a9","role":"authenticated"}';
set local role authenticated;
do $$
declare v_status content_status;
begin
  perform public.set_structure_status('topic', '00000000-0000-0000-0000-0000000000d5', 'approved');
  select status into v_status from public.topics
   where id = '00000000-0000-0000-0000-0000000000d5';
  if v_status is distinct from 'approved' then
    raise exception 'TEST FAILED: reviewer approval did not stick (got %)', v_status;
  end if;
  raise notice 'PASS: reviewer approved a pending topic via set_structure_status()';
end $$;
rollback;

-- =============================================================================
-- The AI pre-screen score (schema: enforce_quality_score_authority)
--
-- The score decides where a submission sits in the reviewer's queue, and it
-- used to be written by the browser that submitted it — so the party being
-- triaged chose its own triage. These blocks prove the column is the server's
-- now: an author cannot set it, cannot overwrite the one the server set, and
-- cannot keep a score attached to text they have since rewritten.
-- =============================================================================

-- ---- 15. An author cannot score their own contribution (INSERT) --------------
begin;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}';
set local role authenticated;

do $$
declare v_score int; v_notes text; v_screened timestamptz;
begin
  insert into public.prompts (dot_point_id, question, status, created_by,
                              quality_score, quality_notes, quality_screened_at)
  values ('00000000-0000-0000-0000-0000000000c4', 'Self-scored RLS test prompt', 'pending',
          '00000000-0000-0000-0000-0000000000a1',
          100, 'Marked perfect by its own author.', now())
  returning quality_score, quality_notes, quality_screened_at
       into v_score, v_notes, v_screened;

  if v_score is not null or v_notes is not null or v_screened is not null then
    raise exception
      'TEST FAILED: author-supplied pre-screen survived the insert (score %, notes %)',
      v_score, v_notes;
  end if;
  raise notice 'PASS: an author cannot score their own contribution on insert';
end $$;
rollback;

-- ---- 16. An author cannot overwrite the score the server gave them -----------
begin;
-- Seeded the way the screening endpoint writes it: service role / SQL editor,
-- for which auth.uid() is null and the trigger stands aside.
insert into public.prompts (id, dot_point_id, question, status, created_by,
                            quality_score, quality_notes, quality_screened_at)
  values ('00000000-0000-0000-0000-0000000000d6',
          '00000000-0000-0000-0000-0000000000c4', 'Server-screened RLS test prompt', 'pending',
          '00000000-0000-0000-0000-0000000000a1', 31, 'Vague wording.', now())
  on conflict (id) do nothing;

set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}';
set local role authenticated;

do $$
declare v_score int; v_notes text;
begin
  update public.prompts
     set quality_score = 100, quality_notes = 'On reflection it is excellent.'
   where id = '00000000-0000-0000-0000-0000000000d6';

  select quality_score, quality_notes into v_score, v_notes
    from public.prompts where id = '00000000-0000-0000-0000-0000000000d6';
  if v_score is distinct from 31 or v_notes is distinct from 'Vague wording.' then
    raise exception
      'TEST FAILED: author rewrote their own triage score (now %, %)', v_score, v_notes;
  end if;
  raise notice 'PASS: the server''s pre-screen survives an author''s update';
end $$;
rollback;

-- ---- 17. Rewriting the screened text drops the verdict on the old text -------
begin;
insert into public.sample_answers (id, prompt_id, band, mark, answer, status, created_by,
                                   quality_score, quality_notes, quality_screened_at)
  values ('00000000-0000-0000-0000-0000000000d7',
          '00000000-0000-0000-0000-0000000000c5', 5, 4, 'The screened answer.', 'pending',
          '00000000-0000-0000-0000-0000000000a1', 72, 'Solid.', now())
  on conflict (id) do nothing;

set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}';
set local role authenticated;

do $$
declare v_score int; v_screened timestamptz;
begin
  -- An edit that leaves the screened column alone keeps the score.
  update public.sample_answers set quick_tip = 'Lead with the trade-off.'
   where id = '00000000-0000-0000-0000-0000000000d7';
  select quality_score into v_score from public.sample_answers
   where id = '00000000-0000-0000-0000-0000000000d7';
  if v_score is distinct from 72 then
    raise exception 'TEST FAILED: an unrelated edit dropped the score (now %)', v_score;
  end if;

  -- Rewriting the answer itself does not: the verdict described words that are
  -- no longer there, and carrying it forward would let an author get a good
  -- score on one text and then submit another under it.
  update public.sample_answers set answer = 'A completely different answer.'
   where id = '00000000-0000-0000-0000-0000000000d7';
  select quality_score, quality_screened_at into v_score, v_screened
    from public.sample_answers where id = '00000000-0000-0000-0000-0000000000d7';
  if v_score is not null or v_screened is not null then
    raise exception
      'TEST FAILED: the score outlived the text it judged (score %)', v_score;
  end if;
  raise notice 'PASS: a score follows the text it was given for';
end $$;
rollback;

-- ---- 18. POSITIVE CONTROL: the server CAN write the score --------------------
begin;
-- No `set local role` and no JWT claims: auth.uid() is null, which is exactly
-- what the service-role key looks like to the trigger. If this fails, the
-- screening endpoint cannot do its job and every contribution stays unscored.
insert into public.prompts (id, dot_point_id, question, status, created_by)
  values ('00000000-0000-0000-0000-0000000000d8',
          '00000000-0000-0000-0000-0000000000c4', 'Endpoint-scored RLS test prompt', 'pending',
          '00000000-0000-0000-0000-0000000000a1')
  on conflict (id) do nothing;

do $$
declare v_score int; v_screened timestamptz;
begin
  update public.prompts
     set quality_score = 44, quality_notes = 'Thin on evidence.', quality_screened_at = now()
   where id = '00000000-0000-0000-0000-0000000000d8';
  select quality_score, quality_screened_at into v_score, v_screened
    from public.prompts where id = '00000000-0000-0000-0000-0000000000d8';
  if v_score is distinct from 44 or v_screened is null then
    raise exception 'TEST FAILED: the server could not store a score (got %)', v_score;
  end if;
  raise notice 'PASS: the service-role path writes the pre-screen';
end $$;
rollback;

-- =============================================================================
-- Class-scoped analytics (schema §19)
--
-- Before §19, get_class_analytics / get_student_progress / get_response_students
-- were gated on is_reviewer() and then aggregated EVERY row in public.responses,
-- so any teacher could read cohort aggregates and a roster for students they
-- have no relationship with. These blocks prove the scope now holds: teacher A
-- sees only their own class, and cannot reach teacher B's students at all.
-- =============================================================================

begin;
-- Two schools, two teachers, two students, one class each. Teacher A teaches
-- student A; teacher B teaches student B. Neither should see the other's cohort.
insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000000000e1', 'cls_teacher_a@example.test',
   '{"username":"cls_teacher_a","display_name":"Class Teacher A"}'),
  ('00000000-0000-0000-0000-0000000000e2', 'cls_teacher_b@example.test',
   '{"username":"cls_teacher_b","display_name":"Class Teacher B"}'),
  ('00000000-0000-0000-0000-0000000000e3', 'cls_student_a@example.test',
   '{"username":"cls_student_a","display_name":"Class Student A"}'),
  ('00000000-0000-0000-0000-0000000000e4', 'cls_student_b@example.test',
   '{"username":"cls_student_b","display_name":"Class Student B"}'),
  ('00000000-0000-0000-0000-0000000000e9', 'cls_admin@example.test',
   '{"username":"cls_admin","display_name":"Class Admin"}')
on conflict (id) do nothing;

update public.profiles set role = 'teacher'
 where id in ('00000000-0000-0000-0000-0000000000e1',
              '00000000-0000-0000-0000-0000000000e2');
update public.profiles set role = 'admin'
 where id = '00000000-0000-0000-0000-0000000000e9';

insert into public.schools (id, name) values
  ('00000000-0000-0000-0000-0000000000f1', 'Class Test School A'),
  ('00000000-0000-0000-0000-0000000000f2', 'Class Test School B')
on conflict (id) do nothing;

insert into public.classes (id, school_id, name, owner_id, year) values
  ('00000000-0000-0000-0000-0000000000f3', '00000000-0000-0000-0000-0000000000f1',
   'Year 12 A', '00000000-0000-0000-0000-0000000000e1', 12),
  ('00000000-0000-0000-0000-0000000000f4', '00000000-0000-0000-0000-0000000000f2',
   'Year 12 B', '00000000-0000-0000-0000-0000000000e2', 12)
on conflict (id) do nothing;

insert into public.class_members (class_id, user_id, role) values
  ('00000000-0000-0000-0000-0000000000f3', '00000000-0000-0000-0000-0000000000e3', 'student'),
  ('00000000-0000-0000-0000-0000000000f4', '00000000-0000-0000-0000-0000000000e4', 'student')
on conflict (class_id, user_id) do nothing;

-- A scored response for each student, on the shared test prompt.
with seeded as (
insert into public.responses (prompt_id, user_id, draft, word_count, overall_mark, overall_band)
values
  ('00000000-0000-0000-0000-0000000000c5', '00000000-0000-0000-0000-0000000000e3',
   'student a draft', 3, 4, 3),
  ('00000000-0000-0000-0000-0000000000c5', '00000000-0000-0000-0000-0000000000e4',
   'student b draft', 3, 1, 1)
on conflict (user_id, prompt_id) do nothing
returning *
)
insert into public.response_events(prompt_id,user_id,mark,band,word_count,created_at)
 select prompt_id,user_id,overall_mark,overall_band,word_count,created_at from seeded;

-- Teacher A: sees exactly their own student, never teacher B's.
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000e1","role":"authenticated"}';
set local role authenticated;
do $$
declare
  v_roster jsonb;
  v_totals jsonb;
begin
  v_roster := public.get_response_students(365);
  if v_roster::text like '%cls_student_b%' then
    raise exception 'TEST FAILED: teacher A can see another class''s student in the roster: %', v_roster;
  end if;
  if v_roster::text not like '%cls_student_a%' then
    raise exception 'TEST FAILED: teacher A cannot see their own student: %', v_roster;
  end if;
  raise notice 'PASS: roster is scoped to the caller''s own class';

  v_totals := public.get_class_analytics(365) -> 'totals';
  if (v_totals->>'active_students')::int <> 1 then
    raise exception 'TEST FAILED: teacher A aggregated % students, expected 1 (%)',
      v_totals->>'active_students', v_totals;
  end if;
  raise notice 'PASS: class analytics aggregate only the caller''s own cohort';
end $$;
reset role;
rollback;

begin;
-- Same fixture, re-created for an independent transaction (each block rolls back).
insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000000000e1', 'cls_teacher_a@example.test',
   '{"username":"cls_teacher_a","display_name":"Class Teacher A"}'),
  ('00000000-0000-0000-0000-0000000000e2', 'cls_teacher_b@example.test',
   '{"username":"cls_teacher_b","display_name":"Class Teacher B"}'),
  ('00000000-0000-0000-0000-0000000000e4', 'cls_student_b@example.test',
   '{"username":"cls_student_b","display_name":"Class Student B"}')
on conflict (id) do nothing;
update public.profiles set role = 'teacher'
 where id in ('00000000-0000-0000-0000-0000000000e1',
              '00000000-0000-0000-0000-0000000000e2');
insert into public.schools (id, name) values
  ('00000000-0000-0000-0000-0000000000f2', 'Class Test School B')
on conflict (id) do nothing;
insert into public.classes (id, school_id, name, owner_id, year) values
  ('00000000-0000-0000-0000-0000000000f4', '00000000-0000-0000-0000-0000000000f2',
   'Year 12 B', '00000000-0000-0000-0000-0000000000e2', 12)
on conflict (id) do nothing;
insert into public.class_members (class_id, user_id, role) values
  ('00000000-0000-0000-0000-0000000000f4', '00000000-0000-0000-0000-0000000000e4', 'student')
on conflict (class_id, user_id) do nothing;

set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000e1","role":"authenticated"}';
set local role authenticated;
do $$
begin
  -- Naming another teacher's student by username must raise, not return data.
  begin
    perform public.get_student_progress('cls_student_b', 365);
    raise exception 'TEST FAILED: teacher A read progress for a student they do not teach';
  exception
    when sqlstate '42501' or sqlstate 'P0001' then
      raise notice 'PASS: per-student progress refused for a student outside the caller''s classes';
  end;

  -- Naming another teacher's CLASS id must also raise.
  begin
    perform public.get_class_analytics(365, '00000000-0000-0000-0000-0000000000f4');
    raise exception 'TEST FAILED: teacher A read analytics for a class they do not teach';
  exception
    when sqlstate '42501' or sqlstate 'P0001' then
      raise notice 'PASS: class analytics refused for a class the caller does not teach';
  end;

  -- And enrolling into it must be refused.
  begin
    perform public.enrol_in_class('00000000-0000-0000-0000-0000000000f4', 'cls_teacher_a', 'co_teacher');
    raise exception 'TEST FAILED: teacher A enrolled themselves into another teacher''s class';
  exception
    when sqlstate '42501' or sqlstate 'P0001' then
      raise notice 'PASS: self-enrolment into an unowned class refused';
  end;

  -- §24. Reading another teacher's roll is the same boundary as reading their
  -- analytics: it names their students, who are exactly who this caller must
  -- not see.
  begin
    perform public.list_class_members('00000000-0000-0000-0000-0000000000f4');
    raise exception 'TEST FAILED: teacher A read the roll of a class they do not teach';
  exception
    when sqlstate '42501' or sqlstate 'P0001' then
      raise notice 'PASS: class roll refused for a class the caller does not teach';
  end;

  -- And removing from it. An unguarded remove is worse than an unguarded read:
  -- it would let one teacher empty another's class.
  begin
    perform public.remove_from_class('00000000-0000-0000-0000-0000000000f4', 'cls_student_b');
    raise exception 'TEST FAILED: teacher A removed a student from another teacher''s class';
  exception
    when sqlstate '42501' or sqlstate 'P0001' then
      raise notice 'PASS: removal from an unowned class refused';
  end;
end $$;
reset role;
rollback;

begin;
-- A teacher with NO classes must see nothing, not everything. This is the
-- fail-closed default the whole section exists for.
insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000000000e5', 'cls_teacher_none@example.test',
   '{"username":"cls_teacher_none","display_name":"Class Teacher None"}'),
  ('00000000-0000-0000-0000-0000000000e6', 'cls_student_orphan@example.test',
   '{"username":"cls_student_orphan","display_name":"Class Student Orphan"}')
on conflict (id) do nothing;
update public.profiles set role = 'teacher'
 where id = '00000000-0000-0000-0000-0000000000e5';
with seeded as (
insert into public.responses (prompt_id, user_id, draft, word_count, overall_mark, overall_band)
values ('00000000-0000-0000-0000-0000000000c5', '00000000-0000-0000-0000-0000000000e6',
        'orphan draft', 2, 4, 3)
on conflict (user_id, prompt_id) do nothing
returning *
)
insert into public.response_events(prompt_id,user_id,mark,band,word_count,created_at)
 select prompt_id,user_id,overall_mark,overall_band,word_count,created_at from seeded;

set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000e5","role":"authenticated"}';
set local role authenticated;
do $$
declare v_totals jsonb;
begin
  v_totals := public.get_class_analytics(365) -> 'totals';
  if coalesce((v_totals->>'total_attempts')::int, 0) <> 0 then
    raise exception 'TEST FAILED: class-less teacher saw % attempts, expected 0 (%)',
      v_totals->>'total_attempts', v_totals;
  end if;
  if public.get_response_students(365)::text <> '[]' then
    raise exception 'TEST FAILED: class-less teacher saw a non-empty roster: %',
      public.get_response_students(365);
  end if;
  raise notice 'PASS: a teacher with no classes sees nothing (fails closed)';
end $$;

-- The RPCs are not the only way in. Everything above proves the FUNCTIONS are
-- scoped; none of it proves the TABLES are. That gap is exactly how the original
-- §19 shipped with `responses_read` still reading
-- `user_id = auth.uid() or is_reviewer()`: every RPC assertion passed while one
-- `supabase.from('responses').select('draft')` from a browser console — with the
-- anon key that ships in the bundle — returned every student's work in the
-- database. So assert the direct read too.
do $$
declare
  v_rows int;
  v_draft text;
  v_events int;
begin
  select count(*), max(draft) into v_rows, v_draft from public.responses;
  if v_rows <> 0 then
    raise exception
      'TEST FAILED: class-less teacher read % response row(s) directly from the table; leaked draft: %',
      v_rows, v_draft;
  end if;
  raise notice 'PASS: a class-less teacher reads no responses directly from the table';

  select count(*) into v_events from public.response_events;
  if v_events <> 0 then
    raise exception 'TEST FAILED: class-less teacher read % response_events row(s) directly', v_events;
  end if;
  raise notice 'PASS: a class-less teacher reads no response_events directly from the table';
end $$;

-- `profiles` was the same hole, one table over, and it outlived the first fix
-- for exactly the same reason: the assertions above name `responses` and
-- `response_events` specifically, so nothing failed when `profiles_read` stayed
-- at `id = auth.uid() or is_reviewer()`. A class-less teacher could still run
-- `supabase.from('profiles').select('username, display_name')` and get every
-- account in the database — and `username` defaults to the email local part, so
-- on a NSW DoE deployment that is `firstname.lastname` for the whole school.
do $$
declare
  v_rows int;
  v_names text;
  v_self int;
begin
  select count(*), string_agg(username, ', ')
    into v_rows, v_names
    from public.profiles where id <> auth.uid();
  if v_rows <> 0 then
    raise exception
      'TEST FAILED: class-less teacher read % other profile(s) directly; leaked usernames: %',
      v_rows, v_names;
  end if;
  raise notice 'PASS: a class-less teacher reads no other profiles directly from the table';

  -- Fail-closed must not mean fail-blind: the caller still needs their own row,
  -- or sign-in cannot resolve a role and every session degrades to a student.
  select count(*) into v_self from public.profiles where id = auth.uid();
  if v_self <> 1 then
    raise exception
      'TEST FAILED: a teacher cannot read their OWN profile (% rows) — sign-in would break', v_self;
  end if;
  raise notice 'PASS: the caller can still read their own profile';
end $$;
reset role;
rollback;

begin;
-- A student must not reach the reviewer analytics at all, class or no class.
insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000000000e3', 'cls_student_a@example.test',
   '{"username":"cls_student_a","display_name":"Class Student A"}')
on conflict (id) do nothing;

set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000e3","role":"authenticated"}';
set local role authenticated;
do $$
begin
  begin
    perform public.visible_student_ids(null);
    raise exception 'TEST FAILED: a student enumerated a cohort';
  exception
    when sqlstate '42501' or sqlstate 'P0001' then
      raise notice 'PASS: visible_student_ids() refused a non-reviewer';
  end;
  begin
    perform public.list_my_classes();
    raise exception 'TEST FAILED: a student listed classes';
  exception
    when sqlstate '42501' or sqlstate 'P0001' then
      raise notice 'PASS: list_my_classes() refused a non-reviewer';
  end;
  begin
    perform public.create_class('Class Test School A', 'Sneaky', 'cls_student_a', 12);
    raise exception 'TEST FAILED: a student created a class';
  exception
    when sqlstate '42501' or sqlstate 'P0001' then
      raise notice 'PASS: create_class() refused a non-admin';
  end;
end $$;
reset role;
rollback;

begin;
-- A teacher must not create a class either — ownership is what grants sight of
-- student work, so it goes through an admin.
insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000000000e1', 'cls_teacher_a@example.test',
   '{"username":"cls_teacher_a","display_name":"Class Teacher A"}')
on conflict (id) do nothing;
update public.profiles set role = 'teacher'
 where id = '00000000-0000-0000-0000-0000000000e1';
insert into public.schools (id, name) values
  ('00000000-0000-0000-0000-0000000000f1', 'Class Test School A')
on conflict (id) do nothing;

set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000e1","role":"authenticated"}';
set local role authenticated;
do $$
begin
  begin
    perform public.create_class('Class Test School A', 'Self Made', 'cls_teacher_a', 12);
    raise exception 'TEST FAILED: a teacher created their own class';
  exception
    when sqlstate '42501' or sqlstate 'P0001' then
      raise notice 'PASS: create_class() is admin-only';
  end;
end $$;
reset role;
rollback;

begin;
-- Positive control: an admin keeps the system-wide view, so the scoping change
-- has not simply blinded everyone.
insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000000000e9', 'cls_admin@example.test',
   '{"username":"cls_admin","display_name":"Class Admin"}'),
  ('00000000-0000-0000-0000-0000000000e6', 'cls_student_orphan@example.test',
   '{"username":"cls_student_orphan","display_name":"Class Student Orphan"}')
on conflict (id) do nothing;
update public.profiles set role = 'admin'
 where id = '00000000-0000-0000-0000-0000000000e9';
with seeded as (
insert into public.responses (prompt_id, user_id, draft, word_count, overall_mark, overall_band)
values ('00000000-0000-0000-0000-0000000000c5', '00000000-0000-0000-0000-0000000000e6',
        'orphan draft', 2, 4, 3)
on conflict (user_id, prompt_id) do nothing
returning *
)
insert into public.response_events(prompt_id,user_id,mark,band,word_count,created_at)
 select prompt_id,user_id,overall_mark,overall_band,word_count,created_at from seeded;

set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000e9","role":"authenticated"}';
set local role authenticated;
do $$
declare v_totals jsonb;
begin
  v_totals := public.get_class_analytics(365) -> 'totals';
  if coalesce((v_totals->>'total_attempts')::int, 0) < 1 then
    raise exception 'TEST FAILED: admin lost the system-wide view (%)', v_totals;
  end if;
  raise notice 'PASS: an admin still sees every cohort';
end $$;
reset role;
rollback;

begin;
-- §20 get_class_cohort() must obey the same class scope as §19, and bucket weeks
-- oldest-first. Teacher A teaches student A only.
insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000000000e1', 'cls_teacher_a@example.test',
   '{"username":"cls_teacher_a","display_name":"Class Teacher A"}'),
  ('00000000-0000-0000-0000-0000000000e2', 'cls_teacher_b@example.test',
   '{"username":"cls_teacher_b","display_name":"Class Teacher B"}'),
  ('00000000-0000-0000-0000-0000000000e3', 'cls_student_a@example.test',
   '{"username":"cls_student_a","display_name":"Class Student A"}'),
  ('00000000-0000-0000-0000-0000000000e4', 'cls_student_b@example.test',
   '{"username":"cls_student_b","display_name":"Class Student B"}')
on conflict (id) do nothing;
update public.profiles set role = 'teacher'
 where id in ('00000000-0000-0000-0000-0000000000e1',
              '00000000-0000-0000-0000-0000000000e2');
insert into public.schools (id, name) values
  ('00000000-0000-0000-0000-0000000000f1', 'Class Test School A'),
  ('00000000-0000-0000-0000-0000000000f2', 'Class Test School B')
on conflict (id) do nothing;
insert into public.classes (id, school_id, name, owner_id, year) values
  ('00000000-0000-0000-0000-0000000000f3', '00000000-0000-0000-0000-0000000000f1',
   'Year 12 A', '00000000-0000-0000-0000-0000000000e1', 12),
  ('00000000-0000-0000-0000-0000000000f4', '00000000-0000-0000-0000-0000000000f2',
   'Year 12 B', '00000000-0000-0000-0000-0000000000e2', 12)
on conflict (id) do nothing;
insert into public.class_members (class_id, user_id, role) values
  ('00000000-0000-0000-0000-0000000000f3', '00000000-0000-0000-0000-0000000000e3', 'student'),
  ('00000000-0000-0000-0000-0000000000f4', '00000000-0000-0000-0000-0000000000e4', 'student')
on conflict (class_id, user_id) do nothing;

-- Student A: 2 marks of 4 on the shared prompt, plus two history events one week
-- apart so the weekly buckets can be checked. Student B: work teacher A must not see.
-- A prompt WORTH MARKS. The shared fixture prompt (…c5) has total_marks 0, which
-- is itself worth covering: a mark share over a question with no marks recorded
-- must come back null, not 0.
insert into public.prompts (id, dot_point_id, question, status, verb, total_marks, created_by)
  values ('00000000-0000-0000-0000-0000000000c6',
          '00000000-0000-0000-0000-0000000000c4', 'Marked cohort prompt', 'approved',
          'EXPLAIN', 4, '00000000-0000-0000-0000-0000000000e1')
  on conflict (id) do nothing;

-- Replay the newer attempt, then deliver the older one out of order.
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000e3","role":"authenticated"}';
set local role authenticated;
do $$
declare
  q uuid := '00000000-0000-0000-0000-0000000000c6';
  latest uuid := gen_random_uuid();
begin
  for i in 1..2 loop
    perform public.save_marked_attempt(latest, auth.uid(), q, now() - interval '2 days',
      4, 'new', 1, '{"overallMark":3,"overallBand":4}');
  end loop;
  perform public.save_marked_attempt(gen_random_uuid(), auth.uid(), q, now() - interval '20 days',
    8, 'old', 1, '{"overallMark":2,"overallBand":2}');
  if (select draft from public.responses where user_id=auth.uid() and prompt_id=q) is distinct from 'new'
    then raise exception 'Late retry replaced current response'; end if;
end $$;
reset role;
insert into public.response_events (prompt_id, user_id, mark, band, word_count, created_at)
values
  ('00000000-0000-0000-0000-0000000000c5', '00000000-0000-0000-0000-0000000000e3',
   1, 1, 2, now() - interval '2 days'),
  ('00000000-0000-0000-0000-0000000000c6', '00000000-0000-0000-0000-0000000000e4',
   4, 4, 1, now() - interval '2 days');

set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000e1","role":"authenticated"}';
set local role authenticated;
do $$
declare
  v jsonb;
  v_marks numeric;
begin
  v := public.get_class_cohort(30);

  if v::text like '%cls_student_b%' then
    raise exception 'TEST FAILED: get_class_cohort leaked another class''s student: %', v;
  end if;
  if v::text not like '%cls_student_a%' then
    raise exception 'TEST FAILED: get_class_cohort omitted the caller''s own student: %', v;
  end if;
  raise notice 'PASS: get_class_cohort is scoped to the caller''s own class';

  -- The daily series is built from response_events, so it must count all three of
  -- student A's attempts and neither of student B's.
  if (select coalesce(sum((d->>'attempts')::int), 0)
        from jsonb_array_elements(v->'daily') d) <> 3 then
    raise exception 'TEST FAILED: daily attempts wrong, expected 3 — %', v->'daily';
  end if;
  raise notice 'PASS: the daily series counts every attempt of the caller''s cohort only';

  if not (public.get_class_analytics(30)->'totals' @>
    '{"total_attempts":3,"unique_questions":2,"repeat_attempts":1}'::jsonb)
    then raise exception 'Incorrect attempt totals'; end if;

  -- Mean of 2/8 and 3/4 on the EXPLAIN question.
  select (s->>'avg_mark_frac')::numeric into v_marks
    from jsonb_array_elements(v->'byStudent') s
   where s->>'username' = 'cls_student_a' and s->>'verb' = 'EXPLAIN';
  if v_marks is distinct from 0.500 then
    raise exception 'TEST FAILED: avg_mark_frac wrong, expected 0.500 — got %', v_marks;
  end if;
  raise notice 'PASS: per-student mark share is the share of available marks';

  -- The same student's attempt on a question carrying NO marks must report null,
  -- not 0 — "nothing recorded" is not "scored nothing", and the client renders
  -- the two differently.
  select (s->>'avg_mark_frac')::numeric into v_marks
    from jsonb_array_elements(v->'byStudent') s
   where s->>'username' = 'cls_student_a' and s->>'verb' = 'Unspecified';
  if v_marks is not null then
    raise exception 'TEST FAILED: a question with no marks reported a share of %', v_marks;
  end if;
  raise notice 'PASS: a question with no marks recorded reports null, not zero';

  -- Weeks are bucketed oldest-first from the window start, so a 20-day-old and a
  -- 2-day-old attempt must not share a bucket.
  if (select count(distinct s->>'week') from jsonb_array_elements(v->'weekly') s) <> 2 then
    raise exception 'TEST FAILED: no weekly buckets — %', v->'weekly';
  end if;
  if (v->>'weeks')::int <> 5 then
    raise exception 'TEST FAILED: expected 5 week buckets for a 30-day window, got %', v->>'weeks';
  end if;
  raise notice 'PASS: weekly buckets are oldest-first over the requested window';

  -- Another teacher's class id must be refused, as with §19.
  begin
    perform public.get_class_cohort(30, '00000000-0000-0000-0000-0000000000f4');
    raise exception 'TEST FAILED: read the cohort of a class the caller does not teach';
  exception
    when sqlstate '42501' or sqlstate 'P0001' then
      raise notice 'PASS: get_class_cohort refused an unowned class id';
  end;
end $$;

-- The table policies, as the positive counterpart to the class-less case above:
-- scoping must narrow the teacher's direct reads to their own students, not
-- blind them entirely. Teacher A teaches student A and not student B.
do $$
declare
  v_own int;
  v_other int;
  v_events int;
begin
  select count(*) into v_own from public.responses r
   where r.user_id = '00000000-0000-0000-0000-0000000000e3';
  if v_own < 1 then
    raise exception
      'TEST FAILED: teacher A cannot read their OWN student''s responses directly (scoping over-tightened)';
  end if;

  select count(*) into v_other from public.responses r
   where r.user_id = '00000000-0000-0000-0000-0000000000e4';
  if v_other <> 0 then
    raise exception
      'TEST FAILED: teacher A read % response row(s) belonging to another class''s student', v_other;
  end if;
  raise notice 'PASS: direct table reads are narrowed to the caller''s own students';

  select count(*) into v_events from public.response_events e
   where e.user_id = '00000000-0000-0000-0000-0000000000e4';
  if v_events <> 0 then
    raise exception 'TEST FAILED: teacher A read % response_events row(s) of another class', v_events;
  end if;
  raise notice 'PASS: response_events reads are narrowed the same way';

  -- ...and `profiles` on the same rule: teacher A sees student A, not student B.
  select count(*) into v_own from public.profiles
   where id = '00000000-0000-0000-0000-0000000000e3';
  if v_own < 1 then
    raise exception
      'TEST FAILED: teacher A cannot read their OWN student''s profile (scoping over-tightened)';
  end if;

  select count(*) into v_other from public.profiles
   where id = '00000000-0000-0000-0000-0000000000e4';
  if v_other <> 0 then
    raise exception
      'TEST FAILED: teacher A read the profile of another class''s student';
  end if;
  raise notice 'PASS: profile reads are narrowed to the caller''s own students';
end $$;
reset role;
rollback;

begin;
-- A student must not reach it at all.
insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000000000e3', 'cls_student_a@example.test',
   '{"username":"cls_student_a","display_name":"Class Student A"}')
on conflict (id) do nothing;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000e3","role":"authenticated"}';
set local role authenticated;
do $$
begin
  begin
    perform public.get_class_cohort(30);
    raise exception 'TEST FAILED: a student read the cohort breakdown';
  exception
    when sqlstate '42501' or sqlstate 'P0001' then
      raise notice 'PASS: get_class_cohort refused a non-reviewer';
  end;
end $$;
reset role;
rollback;

-- ---- §27 invoiced licence requests -------------------------------------------
-- Two schools. A teacher at each school has a PENDING request for their own
-- school; an admin and a student complete the picture. Ids: schools b1/b2,
-- users d1 (teacher, school b1) d2 (student, school b1) d3 (teacher, school
-- b2) d9 (admin), requests d5 (school b1, by d1) and d6 (school b2, by d3).
begin;
insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000000000d1', 'inv_teacher_x@example.test',
   '{"username":"inv_teacher_x","display_name":"Invoice Teacher X"}'),
  ('00000000-0000-0000-0000-0000000000d2', 'inv_student_x@example.test',
   '{"username":"inv_student_x","display_name":"Invoice Student X"}'),
  ('00000000-0000-0000-0000-0000000000d3', 'inv_teacher_y@example.test',
   '{"username":"inv_teacher_y","display_name":"Invoice Teacher Y"}'),
  ('00000000-0000-0000-0000-0000000000d9', 'inv_admin@example.test',
   '{"username":"inv_admin","display_name":"Invoice Admin"}')
on conflict (id) do nothing;

update public.profiles set role = 'teacher'
 where id in ('00000000-0000-0000-0000-0000000000d1',
              '00000000-0000-0000-0000-0000000000d3');
update public.profiles set role = 'admin'
 where id = '00000000-0000-0000-0000-0000000000d9';

insert into public.schools (id, name) values
  ('00000000-0000-0000-0000-0000000000b1', 'Invoice Test School X'),
  ('00000000-0000-0000-0000-0000000000b2', 'Invoice Test School Y')
on conflict (id) do nothing;

update public.profiles set school_id = '00000000-0000-0000-0000-0000000000b1'
 where id in ('00000000-0000-0000-0000-0000000000d1',
              '00000000-0000-0000-0000-0000000000d2');
update public.profiles set school_id = '00000000-0000-0000-0000-0000000000b2'
 where id = '00000000-0000-0000-0000-0000000000d3';

insert into public.licence_requests
  (id, requested_by, school_id, seats, billing_name, billing_email, billing_address, status)
values
  ('00000000-0000-0000-0000-0000000000d5', '00000000-0000-0000-0000-0000000000d1',
   '00000000-0000-0000-0000-0000000000b1', 30, 'Accounts X', 'accounts@school-x.example.test',
   '{"line1":"1 Test St","city":"Sydney","state":"NSW","postcode":"2000","country":"AU"}',
   'pending'),
  ('00000000-0000-0000-0000-0000000000d6', '00000000-0000-0000-0000-0000000000d3',
   '00000000-0000-0000-0000-0000000000b2', 30, 'Accounts Y', 'accounts@school-y.example.test',
   '{"line1":"2 Test St","city":"Parramatta","state":"NSW","postcode":"2150","country":"AU"}',
   'pending')
on conflict (id) do nothing;
commit;

-- A teacher reads their own request (positive control, so the next checks mean
-- something: a refusal below is not just "the table is empty for everyone").
begin;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000d1","role":"authenticated"}';
set local role authenticated;
do $$
declare n int;
begin
  select count(*) into n from public.licence_requests
   where id = '00000000-0000-0000-0000-0000000000d5';
  if n <> 1 then
    raise exception 'TEST FAILED: requester could not read their own licence request (% rows)', n;
  end if;
  raise notice 'PASS: requester reads their own licence request';
end $$;
rollback;

-- A student at the same school cannot read the teacher's request.
begin;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000d2","role":"authenticated"}';
set local role authenticated;
do $$
declare n int;
begin
  select count(*) into n from public.licence_requests;
  if n > 0 then
    raise exception 'TEST FAILED: a student read a licence request (% rows)', n;
  end if;
  raise notice 'PASS: student reads no licence requests';
end $$;
rollback;

-- A teacher at another school cannot read school X's request.
begin;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000d3","role":"authenticated"}';
set local role authenticated;
do $$
declare n int;
begin
  select count(*) into n from public.licence_requests
   where id = '00000000-0000-0000-0000-0000000000d5';
  if n > 0 then
    raise exception 'TEST FAILED: a teacher at school Y read school X''s licence request (% rows)', n;
  end if;
  raise notice 'PASS: another school''s teacher cannot read the request';
end $$;
rollback;

-- An admin reads every request (positive control for the admin policy).
begin;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000d9","role":"authenticated"}';
set local role authenticated;
do $$
declare n int;
begin
  select count(*) into n from public.licence_requests
   where id in ('00000000-0000-0000-0000-0000000000d5',
                '00000000-0000-0000-0000-0000000000d6');
  if n <> 2 then
    raise exception 'TEST FAILED: admin could not read every licence request (% of 2 rows)', n;
  end if;
  raise notice 'PASS: admin reads all licence requests';
end $$;
rollback;

-- Anonymous callers read nothing. The grant is withheld, so this is refused
-- outright; an RLS-filtered empty result would also be a pass.
begin;
set local role anon;
do $$
declare n int;
begin
  begin
    select count(*) into n from public.licence_requests;
    if n > 0 then
      raise exception 'TEST FAILED: anonymous caller read licence requests (% rows)', n;
    end if;
    raise notice 'PASS: anonymous caller reads no licence requests';
  exception
    when insufficient_privilege then
      raise notice 'PASS: anonymous caller has no privilege on licence requests';
  end;
end $$;
rollback;

-- Direct insert by a teacher is refused by RLS itself. The table grant is
-- granted here, inside the transaction, so the refusal can only come from the
-- missing insert policy; the rollback withdraws the grant again.
begin;
grant insert on public.licence_requests to authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000d1","role":"authenticated"}';
set local role authenticated;
do $$
begin
  -- Inserted as 'approved' so the one-pending-per-school index cannot be the
  -- thing that refuses it: only the RLS check is left to refuse.
  insert into public.licence_requests
    (requested_by, school_id, seats, billing_name, billing_email, billing_address, status)
  values ('00000000-0000-0000-0000-0000000000d1',
          '00000000-0000-0000-0000-0000000000b1', 30, 'Self', 'self@example.test',
          '{"line1":"1 Test St","city":"Sydney","state":"NSW","postcode":"2000","country":"AU"}',
          'approved');
  raise exception 'TEST FAILED: a teacher inserted a licence request directly';
exception
  when insufficient_privilege then
    raise notice 'PASS: direct insert of a licence request refused (%)', sqlerrm;
end $$;
rollback;

-- A teacher cannot approve their own request by updating it. With no update
-- policy the row is not visible to UPDATE, so nothing changes.
begin;
grant update on public.licence_requests to authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000d1","role":"authenticated"}';
set local role authenticated;
do $$
declare n int;
begin
  update public.licence_requests set status = 'approved'
   where id = '00000000-0000-0000-0000-0000000000d5';
  get diagnostics n = row_count;
  if n <> 0 then
    raise exception 'TEST FAILED: a teacher updated their own licence request (% rows)', n;
  end if;
  raise notice 'PASS: teacher cannot update a licence request';
end $$;
reset role;
do $$
declare v_status text;
begin
  select status into v_status from public.licence_requests
   where id = '00000000-0000-0000-0000-0000000000d5';
  if v_status <> 'pending' then
    raise exception 'TEST FAILED: licence request status changed to % by a teacher', v_status;
  end if;
end $$;
rollback;

-- Constraints (run as the owner, so RLS is out of the picture): one pending
-- request per school, the seat bounds, and the ABN shape.
begin;
do $$
begin
  begin
    insert into public.licence_requests
      (requested_by, school_id, seats, billing_name, billing_email, billing_address)
    values ('00000000-0000-0000-0000-0000000000d1',
            '00000000-0000-0000-0000-0000000000b1', 40, 'Second', 'second@example.test',
            '{"line1":"1 Test St","city":"Sydney","state":"NSW","postcode":"2000","country":"AU"}');
    raise exception 'TEST FAILED: a second pending request was accepted for school X';
  exception
    when unique_violation then
      raise notice 'PASS: second pending request for the same school refused';
  end;

  begin
    insert into public.licence_requests
      (requested_by, school_id, seats, billing_name, billing_email, billing_address, status)
    values ('00000000-0000-0000-0000-0000000000d1',
            '00000000-0000-0000-0000-0000000000b1', 40, 'Approved', 'approved@example.test',
            '{"line1":"1 Test St","city":"Sydney","state":"NSW","postcode":"2000","country":"AU"}',
            'approved');
    raise notice 'PASS: an approved request does not count against the pending limit';
  end;

  begin
    insert into public.licence_requests
      (requested_by, school_id, seats, billing_name, billing_email, billing_address, status)
    values ('00000000-0000-0000-0000-0000000000d1',
            '00000000-0000-0000-0000-0000000000b1', 3, 'Too few', 'few@example.test',
            '{"line1":"1 Test St","city":"Sydney","state":"NSW","postcode":"2000","country":"AU"}',
            'declined');
    raise exception 'TEST FAILED: a request for 3 seats was accepted (bounds are 5 to 1000)';
  exception
    when check_violation then
      raise notice 'PASS: seat bounds enforced by the table';
  end;

  begin
    insert into public.licence_requests
      (requested_by, school_id, seats, billing_name, billing_email, billing_address, abn, status)
    values ('00000000-0000-0000-0000-0000000000d1',
            '00000000-0000-0000-0000-0000000000b1', 30, 'Bad ABN', 'abn@example.test',
            '{"line1":"1 Test St","city":"Sydney","state":"NSW","postcode":"2000","country":"AU"}',
            '51 824 753 55', 'declined');
    raise exception 'TEST FAILED: a spaced ABN was stored in the table';
  exception
    when check_violation then
      raise notice 'PASS: ABN stored as 11 digits only';
  end;
end $$;
rollback;

-- ---- Cleanup ------------------------------------------------------------------
begin;
delete from public.schools where id in (
  '00000000-0000-0000-0000-0000000000b1',
  '00000000-0000-0000-0000-0000000000b2'
);
delete from auth.users where id in (
  '00000000-0000-0000-0000-0000000000d1',
  '00000000-0000-0000-0000-0000000000d2',
  '00000000-0000-0000-0000-0000000000d3',
  '00000000-0000-0000-0000-0000000000d9'
);
commit;

-- ---- Cleanup (earlier fixtures) ----------------------------------------------
begin;
-- SECURITY DEFINER functions that take an ARBITRARY user id must not be reachable
-- with the anon key, which ships in the client bundle. Each returns information
-- about whichever uuid you hand it, so a callable one is an enumeration oracle.
--
-- This assertion was impossible before: the CI harness blanket-granted EXECUTE on
-- every public function to anon AFTER schema.sql ran, silently undoing the
-- schema's own revokes. 01_shim.sql now mirrors Supabase's ALTER DEFAULT
-- PRIVILEGES instead, which fires at creation time, so a revoke is observable.
set local role anon;
do $$
declare
  fn text;
  fns text[] := array[
    'select public.resolve_ai_quota(''00000000-0000-0000-0000-000000000001''::uuid)',
    'select public.resolve_stripe_plan(''00000000-0000-0000-0000-000000000001''::uuid)',
    'select public.has_unlimited_evaluations(''00000000-0000-0000-0000-000000000001''::uuid)'
  ];
begin
  foreach fn in array fns loop
    begin
      execute fn;
      raise exception 'TEST FAILED: anon could execute — %', fn;
    exception
      when insufficient_privilege then null;  -- 42501: what we want
    end;
  end loop;
  raise notice 'PASS: anon cannot enumerate quota/plan/allowance by user id';
end $$;
reset role;
rollback;

begin;
-- The counterpart: the helpers that RLS policies themselves call MUST stay
-- executable by anon, or querying the table raises instead of returning no rows.
set local role anon;
do $$
begin
  perform public.can_view_student('00000000-0000-0000-0000-000000000001'::uuid);
  perform public.can_view_class('00000000-0000-0000-0000-000000000001'::uuid);
  perform public.is_reviewer();
  perform public.is_admin();
  raise notice 'PASS: RLS policy helpers remain callable by anon (they return false, not an error)';
end $$;
reset role;
-- Analytics windows must not move with the database's TimeZone setting.
--
-- The window start used to be `now() - make_interval(days => n)`. A day there is
-- a calendar day in the SESSION's TimeZone, so a window that crosses a DST change
-- is 719 or 721 hours, not 720, and "last 30 days" silently changed by an hour.
-- Every analytics function now takes its window from public.analytics_window_start,
-- which counts hours. This probes that function itself, under UTC and under
-- Australia/Sydney, against the absolute instant 720 hours back.
set local timezone = 'Australia/Sydney';
do $$
declare
  v_absolute timestamptz := now() - interval '720 hours';
  v_utc      timestamptz;
  v_local    timestamptz;
begin
  set local timezone = 'UTC';
  v_utc := public.analytics_window_start(30);
  set local timezone = 'Australia/Sydney';
  v_local := public.analytics_window_start(30);

  if abs(extract(epoch from (v_utc - v_absolute))) > 1
     or abs(extract(epoch from (v_local - v_absolute))) > 1 then
    raise exception
      'TEST FAILED: the 30-day window start is not 720 hours back (UTC %, Sydney %, expected %)',
      v_utc, v_local, v_absolute;
  end if;
  raise notice 'PASS: analytics window starts are absolute instants, not session-local';
end $$;
rollback;

begin;
-- Deleting the course cascades to its topics/sub_topics/dot_points/prompts;
-- deleting the auth users cascades to their profiles.
delete from public.courses where id = '00000000-0000-0000-0000-0000000000c1';
delete from auth.users where id in (
  '00000000-0000-0000-0000-0000000000a1',
  '00000000-0000-0000-0000-0000000000a2',
  '00000000-0000-0000-0000-0000000000a9'
);
-- §19 class-scoping fixtures. Classes cascade from their school; profiles and
-- class memberships cascade from the auth users.
delete from public.schools where id in (
  '00000000-0000-0000-0000-0000000000f1',
  '00000000-0000-0000-0000-0000000000f2'
);
delete from auth.users where id in (
  '00000000-0000-0000-0000-0000000000e1',
  '00000000-0000-0000-0000-0000000000e2',
  '00000000-0000-0000-0000-0000000000e3',
  '00000000-0000-0000-0000-0000000000e4',
  '00000000-0000-0000-0000-0000000000e5',
  '00000000-0000-0000-0000-0000000000e6',
  '00000000-0000-0000-0000-0000000000e9'
);
commit;
