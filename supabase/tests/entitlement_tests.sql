-- =============================================================================
-- Entitlement tests — prove the paid boundaries hold in the DATABASE, where
-- they can't be cleared with devtools.
--
-- The free tier's daily evaluation limit is the paywall's headline number, and
-- it used to be counted only in localStorage. schema.sql §14 makes it real:
-- api/gemini.ts spends consume_evaluation() on every marking call. These tests
-- cover who is metered, what the counter does at the boundary, and the
-- webhook's idempotency ledger (§13).
--
-- Where this runs: same harness as rls_negative_tests.sql — CI against a plain
-- Postgres container after the compat shim + schema + grants, or pasted into a
-- real project's SQL editor. Run with `psql -v ON_ERROR_STOP=1` so a
-- regression aborts the job non-zero.
--
-- Each block sets `request.jwt.claims` so auth.uid() resolves to a chosen
-- profile, exactly as PostgREST does for a real session, and rolls back.
-- =============================================================================

-- ---- Setup -------------------------------------------------------------------
-- Fixture ids live in their own `ea..` range. They used to reuse the `d..` and
-- `e5` ids from rls_negative_tests.sql, which share this database: `e5` is a
-- TEACHER there and this file committed `role = 'admin'` onto it. CI survived
-- on file order alone, and a second run against the same database collided on
-- `topics_pkey` outright.
begin;
insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000000000e1', 'ent_test_free@example.test',
   '{"username":"ent_test_free","display_name":"Ent Free"}'),
  ('00000000-0000-0000-0000-0000000000e2', 'ent_test_paid@example.test',
   '{"username":"ent_test_paid","display_name":"Ent Paid"}'),
  ('00000000-0000-0000-0000-0000000000e3', 'ent_test_teacher@example.test',
   '{"username":"ent_test_teacher","display_name":"Ent Teacher"}'),
  ('00000000-0000-0000-0000-0000000000e4', 'ent_test_member@example.test',
   '{"username":"ent_test_member","display_name":"Ent School Member"}'),
  ('00000000-0000-0000-0000-00000000ea05', 'ent_test_admin@example.test',
   '{"username":"ent_test_admin","display_name":"Ent Admin"}')
on conflict (id) do nothing;

update public.profiles set role = 'student', stripe_plan = 'free'
 where id in ('00000000-0000-0000-0000-0000000000e1',
              '00000000-0000-0000-0000-0000000000e2',
              '00000000-0000-0000-0000-0000000000e4');
update public.profiles set role = 'teacher' where id = '00000000-0000-0000-0000-0000000000e3';
update public.profiles set role = 'admin' where id = '00000000-0000-0000-0000-00000000ea05';
-- A paid personal plan, as the Stripe webhook would leave it.
update public.profiles set stripe_plan = 'plus' where id = '00000000-0000-0000-0000-0000000000e2';

-- A school with a live seat licence, and a student who belongs to it.
insert into public.schools (id, name, plan_status)
  values ('00000000-0000-0000-0000-0000000000f1', 'Ent Test High', 'active')
  on conflict (id) do nothing;
update public.schools set plan_status = 'active'
 where id = '00000000-0000-0000-0000-0000000000f1';
update public.profiles set school_id = '00000000-0000-0000-0000-0000000000f1'
 where id = '00000000-0000-0000-0000-0000000000e4';

-- A prompt with one exemplar at the band cap and two above it — one canonical,
-- one written by the free student themselves. Committed, so the blocks below
-- can roll back their own writes without taking the fixture with them.
insert into public.courses (id, name, status)
  values ('00000000-0000-0000-0000-00000000ea01', 'Ent Test Course', 'approved')
  on conflict (id) do nothing;
insert into public.topics (id, course_id, name, status)
  values ('00000000-0000-0000-0000-00000000ea02',
          '00000000-0000-0000-0000-00000000ea01', 'Ent Test Topic', 'approved')
  on conflict (id) do nothing;
insert into public.sub_topics (id, topic_id, name, status)
  values ('00000000-0000-0000-0000-00000000ea03',
          '00000000-0000-0000-0000-00000000ea02', 'Ent Test SubTopic', 'approved')
  on conflict (id) do nothing;
insert into public.dot_points (id, sub_topic_id, description, status)
  values ('00000000-0000-0000-0000-00000000ea04',
          '00000000-0000-0000-0000-00000000ea03', 'Ent Test DotPoint', 'approved')
  on conflict (id) do nothing;
insert into public.prompts (id, dot_point_id, question, status)
  values ('00000000-0000-0000-0000-00000000ea06',
          '00000000-0000-0000-0000-00000000ea04', 'Ent Test Prompt', 'approved')
  on conflict (id) do nothing;
insert into public.sample_answers (id, prompt_id, band, mark, answer, status, created_by) values
  ('00000000-0000-0000-0000-00000000ea07', '00000000-0000-0000-0000-00000000ea06',
   3, 6, 'AT-CAP PROSE', 'approved', null),
  ('00000000-0000-0000-0000-00000000ea08', '00000000-0000-0000-0000-00000000ea06',
   6, 12, 'ABOVE-CAP PROSE', 'approved', null),
  ('00000000-0000-0000-0000-00000000ea09', '00000000-0000-0000-0000-00000000ea06',
   6, 12, 'MY OWN PROSE', 'approved', '00000000-0000-0000-0000-0000000000e1')
  on conflict (id) do nothing;

delete from public.evaluation_usage
 where user_id in ('00000000-0000-0000-0000-0000000000e1',
                   '00000000-0000-0000-0000-0000000000e2',
                   '00000000-0000-0000-0000-0000000000e3',
                   '00000000-0000-0000-0000-0000000000e4');
commit;

-- ---- 1. The free tier is cut off at exactly the advertised limit ------------
begin;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000e1","role":"authenticated"}';
set local role authenticated;

do $$
declare
  v_limit  integer := public.free_evaluation_limit();
  v_result jsonb;
  i        integer;
begin
  -- Every evaluation up to the limit is allowed…
  for i in 1..v_limit loop
    v_result := public.consume_evaluation();
    if not (v_result->>'allowed')::boolean then
      raise exception 'TEST FAILED: free evaluation % of % was refused', i, v_limit;
    end if;
    if (v_result->>'used')::integer <> i then
      raise exception 'TEST FAILED: expected used=% got %', i, v_result->>'used';
    end if;
  end loop;

  -- …and the next one is not.
  v_result := public.consume_evaluation();
  if (v_result->>'allowed')::boolean then
    raise exception 'TEST FAILED: free tier got evaluation % past a limit of %', v_limit + 1, v_limit;
  end if;

  -- A refused attempt must not inflate the count either.
  if (v_result->>'used')::integer <> v_limit then
    raise exception 'TEST FAILED: refused attempt changed the count to %', v_result->>'used';
  end if;

  raise notice 'PASS: free tier allowed exactly % evaluations, then refused', v_limit;
end $$;
rollback;

-- ---- 2. get_evaluation_status() reports without consuming -------------------
begin;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000e1","role":"authenticated"}';
set local role authenticated;

do $$
declare
  v_before jsonb;
  v_after  jsonb;
begin
  perform public.consume_evaluation();
  v_before := public.get_evaluation_status();
  v_after  := public.get_evaluation_status();
  if (v_before->>'used')::integer <> 1 or (v_after->>'used')::integer <> 1 then
    raise exception 'TEST FAILED: status call changed the count (% then %)',
      v_before->>'used', v_after->>'used';
  end if;
  raise notice 'PASS: get_evaluation_status() is read-only (used=%)', v_after->>'used';
end $$;
rollback;

-- ---- 2b. refund_evaluation() gives one back, never below zero ----------------
begin;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000e1","role":"authenticated"}';
set local role authenticated;

do $$
begin
  perform public.consume_evaluation();
  perform public.consume_evaluation();
end $$;

-- An end user must not be able to refund their own evaluations: that would be
-- unlimited free marking.
do $$
begin
  begin
    perform public.refund_evaluation('00000000-0000-0000-0000-0000000000e1'::uuid);
    raise exception 'TEST FAILED: an authenticated user could call refund_evaluation()';
  exception when insufficient_privilege then
    raise notice 'PASS: refund_evaluation() is not callable by an authenticated user';
  end;
end $$;

-- The server can: service_role holds the execute grant, and the call itself runs
-- here as the test's superuser (the CI shim gives service_role no schema usage).
reset role;
do $$
declare
  v_used integer;
begin
  if not has_function_privilege('service_role', 'public.refund_evaluation(uuid)', 'execute') then
    raise exception 'TEST FAILED: service_role cannot execute refund_evaluation()';
  end if;
  if has_function_privilege('anon', 'public.refund_evaluation(uuid)', 'execute') then
    raise exception 'TEST FAILED: anon can execute refund_evaluation()';
  end if;

  v_used := (public.refund_evaluation('00000000-0000-0000-0000-0000000000e1'::uuid)->>'used')::integer;
  if v_used <> 1 then
    raise exception 'TEST FAILED: refund left the count at % (expected 1)', v_used;
  end if;

  perform public.refund_evaluation('00000000-0000-0000-0000-0000000000e1'::uuid);
  v_used := (public.refund_evaluation('00000000-0000-0000-0000-0000000000e1'::uuid)->>'used')::integer;
  if v_used <> 0 then
    raise exception 'TEST FAILED: refund took the count to % (expected 0, never below)', v_used;
  end if;
  raise notice 'PASS: refund_evaluation() gives back one and never goes below zero';
end $$;
rollback;

-- ---- 3. Paid plans, staff and school members are never metered -------------
begin;
do $$
declare
  v_result jsonb;
  v_case   record;
begin
  for v_case in
    select * from (values
      ('00000000-0000-0000-0000-0000000000e2', 'a personal Plus plan'),
      ('00000000-0000-0000-0000-0000000000e3', 'a teacher account'),
      ('00000000-0000-0000-0000-0000000000e4', 'a member of a licensed school')
    ) as t(uid, label)
  loop
    execute format('set local request.jwt.claims = %L',
      json_build_object('sub', v_case.uid, 'role', 'authenticated')::text);
    set local role authenticated;

    -- Well past the free limit: an unmetered caller must never be refused.
    for i in 1..(public.free_evaluation_limit() + 3) loop
      v_result := public.consume_evaluation();
      if not (v_result->>'allowed')::boolean then
        raise exception 'TEST FAILED: % was refused an evaluation', v_case.label;
      end if;
    end loop;
    if not (v_result->>'unlimited')::boolean then
      raise exception 'TEST FAILED: % was metered', v_case.label;
    end if;

    reset role;
    raise notice 'PASS: % is not metered', v_case.label;
  end loop;
end $$;
rollback;

-- ---- 4. A cancelled school licence stops covering its members --------------
begin;
update public.schools set plan_status = 'canceled'
 where id = '00000000-0000-0000-0000-0000000000f1';

set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000e4","role":"authenticated"}';
set local role authenticated;

do $$
begin
  if public.has_unlimited_evaluations('00000000-0000-0000-0000-0000000000e4') then
    raise exception 'TEST FAILED: member of a cancelled school still has unlimited evaluations';
  end if;
  raise notice 'PASS: cancelled school licence no longer covers its members';
end $$;
rollback;

-- ---- 5. past_due keeps the licence (Stripe is still retrying) --------------
begin;
update public.schools set plan_status = 'past_due'
 where id = '00000000-0000-0000-0000-0000000000f1';

do $$
begin
  if not public.has_unlimited_evaluations('00000000-0000-0000-0000-0000000000e4') then
    raise exception 'TEST FAILED: past_due school licence cut off a paying school';
  end if;
  raise notice 'PASS: past_due keeps the school licence (grace period)';
end $$;
rollback;

-- ---- 6. A user cannot write their own evaluation usage ---------------------
begin;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000e1","role":"authenticated"}';
set local role authenticated;

do $$
begin
  -- No insert/update policy exists: the only write path is the security-definer
  -- RPC. If this succeeds, the limit can be reset from the browser.
  insert into public.evaluation_usage (user_id, day, evaluations)
  values ('00000000-0000-0000-0000-0000000000e1', (now() at time zone 'utc')::date, 0);
  raise exception 'TEST FAILED: user wrote their own evaluation_usage row';
exception
  when others then
    if sqlerrm = 'TEST FAILED: user wrote their own evaluation_usage row' then
      raise;
    end if;
    raise notice 'PASS: direct evaluation_usage write blocked (%, %)', sqlstate, sqlerrm;
end $$;
rollback;

-- ---- 7. caller_plan() resolves the same order the client does --------------
-- The AI proxy asks this before serving a plan-gated feature, so if it drifts
-- from getUserPlan() a paying customer is refused or a free one is served.
begin;
update public.schools set plan_status = 'active'
 where id = '00000000-0000-0000-0000-0000000000f1';

set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000e1","role":"authenticated"}';
set local role authenticated;
do $$
begin
  if public.caller_plan() <> 'free' then
    raise exception 'TEST FAILED: a free student resolved to %', public.caller_plan();
  end if;
  raise notice 'PASS: free student resolves to the free plan';
end $$;
rollback;

begin;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000e2","role":"authenticated"}';
set local role authenticated;
do $$
begin
  if public.caller_plan() <> 'plus' then
    raise exception 'TEST FAILED: a Plus subscriber resolved to %', public.caller_plan();
  end if;
  raise notice 'PASS: a personal paid plan resolves to plus';
end $$;
rollback;

begin;
update public.schools set plan_status = 'active'
 where id = '00000000-0000-0000-0000-0000000000f1';
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000e4","role":"authenticated"}';
set local role authenticated;
do $$
begin
  if public.caller_plan() <> 'school' then
    raise exception 'TEST FAILED: a licensed school member resolved to %', public.caller_plan();
  end if;
  raise notice 'PASS: a live school licence resolves to the school plan';
end $$;
rollback;

begin;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000e3","role":"authenticated"}';
set local role authenticated;
do $$
begin
  if public.caller_plan() <> 'plus' then
    raise exception 'TEST FAILED: the teacher staff perk resolved to %', public.caller_plan();
  end if;
  raise notice 'PASS: teachers hold the staff perk plan';
end $$;
rollback;

-- A personal Plus does not hide a live licence. The licence is the higher plan,
-- and the cohort reports are priced at School, so the order matters here.
begin;
update public.schools set plan_status = 'active'
 where id = '00000000-0000-0000-0000-0000000000f1';
update public.profiles set school_id = '00000000-0000-0000-0000-0000000000f1'
 where id = '00000000-0000-0000-0000-0000000000e2';
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000e2","role":"authenticated"}';
set local role authenticated;
do $$
begin
  if public.caller_plan() <> 'school' then
    raise exception 'TEST FAILED: a Plus subscriber in a licensed school resolved to % (want school)', public.caller_plan();
  end if;
  raise notice 'PASS: a personal Plus inside a licensed school resolves to school';
end $$;
rollback;

-- ---- 8. Only an admin can retune the free allowance ------------------------
-- The allowance is a live setting so it can be tuned without a deploy; that is
-- only safe while the setter is closed to everyone else.
begin;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000e3","role":"authenticated"}';
set local role authenticated;
do $$
begin
  perform public.set_plan_setting('free_evaluation_limit', 500);
  raise exception 'TEST FAILED: a teacher changed the free evaluation limit';
exception
  when others then
    if sqlerrm = 'TEST FAILED: a teacher changed the free evaluation limit' then
      raise;
    end if;
    raise notice 'PASS: set_plan_setting is admin-only (%, %)', sqlstate, sqlerrm;
end $$;
rollback;

-- The setting itself must actually move the limit the meter enforces.
begin;
insert into public.plan_settings (key, value) values ('free_evaluation_limit', 2)
  on conflict (key) do update set value = 2;
do $$
begin
  if public.free_evaluation_limit() <> 2 then
    raise exception 'TEST FAILED: plan_settings row ignored (limit is %)',
      public.free_evaluation_limit();
  end if;
  raise notice 'PASS: the free allowance is adjustable from the database';
end $$;
rollback;

-- …and with no row, the shipped default stands.
begin;
do $$
begin
  if public.free_evaluation_limit() <> 3 then
    raise exception 'TEST FAILED: default free allowance is % (expected 3)',
      public.free_evaluation_limit();
  end if;
  raise notice 'PASS: the shipped default applies when nothing is configured';
end $$;
rollback;

-- ---- 9. A zero allowance refuses the FIRST marking, not the second ---------
-- set_plan_setting accepts 0, and consume_evaluation's conditional ON CONFLICT
-- guards the increment rather than the initial insert — so the day's first
-- request used to be allowed regardless. One free marking a day out of a
-- paywall that had been deliberately shut.
begin;
insert into public.plan_settings (key, value) values ('free_evaluation_limit', 0)
  on conflict (key) do update set value = 0;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000e1","role":"authenticated"}';
do $$
declare v jsonb;
begin
  v := public.consume_evaluation();
  if (v->>'allowed')::boolean then
    raise exception 'TEST FAILED: a 0 allowance still granted an evaluation (%)', v;
  end if;
  raise notice 'PASS: a zero allowance refuses the first marking too';
end $$;
rollback;

-- ---- 10. A school licence grants the paid AI allowance ---------------------
-- The Stripe webhook writes profiles.stripe_plan only for the person who PAID.
-- Every other member of a licensed school holds the plan through membership,
-- which caller_plan() and has_unlimited_evaluations() both already understood.
-- resolve_ai_quota did not, so a school bought a licence and its students were
-- metered at the free tier's AI budget.
begin;
update public.schools set plan_status = 'active'
 where id = '00000000-0000-0000-0000-0000000000f1';
do $$
declare q integer;
begin
  -- The member's own profile still says 'free'; the licence is what counts.
  q := public.resolve_ai_quota('00000000-0000-0000-0000-0000000000e4');
  if q < 150 then
    raise exception 'TEST FAILED: licensed school member metered at % (expected the 150 floor)', q;
  end if;
  raise notice 'PASS: a licensed school member gets the paid AI allowance (%)', q;

  -- And someone with no licence and no paid plan is left where they were.
  q := public.resolve_ai_quota('00000000-0000-0000-0000-0000000000e1');
  if q >= 150 then
    raise exception 'TEST FAILED: an unaffiliated free student got the paid floor (%)', q;
  end if;
  raise notice 'PASS: an unaffiliated free student is unchanged (%)', q;
end $$;
rollback;

-- ---- 11. Course demand counts PEOPLE, and folds spelling variants ----------
-- The list only earns its place in the roadmap if the ordering is genuine
-- demand: one row per course however it was typed, and one voice per person so
-- persistence cannot be mistaken for popularity.
begin;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000e1","role":"authenticated"}';
do $$
declare v jsonb;
begin
  v := public.log_course_request('  Marine   Studies ', 'Year 11');
  if (v->>'requesters')::int <> 1 or (v->>'alreadyAsked')::boolean then
    raise exception 'TEST FAILED: first request recorded as % ', v;
  end if;
  -- Asking twice updates the note; it does not inflate the count.
  v := public.log_course_request('Marine Studies');
  if (v->>'requesters')::int <> 1 or not (v->>'alreadyAsked')::boolean then
    raise exception 'TEST FAILED: a repeat ask inflated the count (%)', v;
  end if;
  raise notice 'PASS: one person asking twice still counts once';
end $$;

-- A different person, ty-- ---- 13. Above-cap exemplars never leave the server ------------------------
-- The free tier's band ceiling used to be a CSS class over text the server had
-- already sent. schema.sql §25 makes the policy drop the row. The interesting
-- failures are the ones where it withholds too MUCH, so four readers: a paying
-- reader, an admin moderating the library and an author reading their own
-- writing must all still get the text.
begin;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000e1","role":"authenticated"}';
set local role authenticated;
do $$
declare v_at text; v_above text; v_mine text;
begin
  -- THE ROW ITSELF, straight from the table. This is the request the old
  -- redaction-view design could not survive: Supabase grants `authenticated`
  -- SELECT on every table, so anything the gate does not do HERE is decoration.
  select answer into v_above from public.sample_answers
   where id = '00000000-0000-0000-0000-00000000ea08';
  if v_above is not null then
    raise exception 'TEST FAILED: above-cap prose reached a free reader (%)', v_above;
  end if;

  select answer into v_at from public.sample_answers
   where id = '00000000-0000-0000-0000-00000000ea07';
  if v_at is distinct from 'AT-CAP PROSE' then
    raise exception 'TEST FAILED: an at-cap exemplar was withheld from the free tier (%)',
      coalesce(v_at, '<null>');
  end if;

  -- Their own writing. A student whose marked answer was saved back as an
  -- exemplar must not be sold it.
  select answer into v_mine from public.sample_answers
   where id = '00000000-0000-0000-0000-00000000ea09';
  if v_mine is distinct from 'MY OWN PROSE' then
    raise exception 'TEST FAILED: an author was refused their own exemplar (%)',
      coalesce(v_mine, '<null>');
  end if;
  raise notice 'PASS: above-cap prose is refused at the table, not hidden in the client';
end $$;

-- What the reader is told INSTEAD, and what it must never carry.
do $$
declare v_n int; v_band int;
begin
  select count(*) into v_n from public.withheld_sample_answers();
  if v_n <> 1 then
    raise exception 'TEST FAILED: expected 1 withheld exemplar to be reported, got %', v_n;
  end if;
  select band into v_band from public.withheld_sample_answers();
  if v_band <> 6 then
    raise exception 'TEST FAILED: the withheld report named band %, expected 6', v_band;
  end if;
  -- The author's own band-6 exemplar is NOT withheld, so it must not be
  -- reported as something to buy.
  if exists (select 1 from public.withheld_sample_answers()
              where id = '00000000-0000-0000-0000-00000000ea09') then
    raise exception 'TEST FAILED: an author was told their own exemplar is behind the plan';
  end if;
  raise notice 'PASS: the lock is reported with the band and the mark, and no prose';
end $$;
reset role;

set local request.jwt.claims = '{"role":"anon"}';
set local role anon;
do $$
declare v_n int;
begin
  select count(*) into v_n
    from public.withheld_sample_answers()
   where id in ('00000000-0000-0000-0000-00000000ea08', '00000000-0000-0000-0000-00000000ea09');
  if v_n <> 2 then
    raise exception 'TEST FAILED: a guest was not shown both withheld exemplar labels (%)', v_n;
  end if;
  select count(*) into v_n
    from public.withheld_sample_answers('00000000-0000-0000-0000-00000000ea06'::uuid);
  if v_n <> 2 or exists (
    select 1 from public.withheld_sample_answers('00000000-0000-0000-0000-00000000ffff'::uuid)
  ) then
    raise exception 'TEST FAILED: scoped exemplar labels did not stay on the selected question';
  end if;
  if exists (select 1 from public.sample_answers
              where id in ('00000000-0000-0000-0000-00000000ea08', '00000000-0000-0000-0000-00000000ea09')) then
    raise exception 'TEST FAILED: a guest could read an above-cap exemplar';
  end if;
  raise notice 'PASS: guests can see both locked exemplar labels';
end $$;
reset role;

-- A paying reader.
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000e2","role":"authenticated"}';
set local role authenticated;
do $$
declare v text; v_n int;
begin
  select answer into v from public.sample_answers
   where id = '00000000-0000-0000-0000-00000000ea08';
  if v is distinct from 'ABOVE-CAP PROSE' then
    raise exception 'TEST FAILED: a paid reader was refused an exemplar they bought (%)',
      coalesce(v, '<null>');
  end if;
  select count(*) into v_n from public.withheld_sample_answers();
  if v_n <> 0 then
    raise exception 'TEST FAILED: a paid reader was shown % locks', v_n;
  end if;
  raise notice 'PASS: Plus reads above the cap and is sold nothing';
end $$;
reset role;

-- An admin, who has to read what they are moderating.
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000ea05","role":"authenticated"}';
set local role authenticated;
do $$
declare v text;
begin
  select answer into v from public.sample_answers
   where id = '00000000-0000-0000-0000-00000000ea08';
  if v is distinct from 'ABOVE-CAP PROSE' then
    raise exception 'TEST FAILED: an admin could not read an exemplar they moderate (%)',
      coalesce(v, '<null>');
  end if;
  raise notice 'PASS: an admin reads the whole library';
end $$;
reset role;
rollback;

-- ---- 14. The band cap is tunable, and the top band turns the gate off -------
-- A school running this for itself never asked to be metered. Setting the cap
-- to the top band is the documented opt-out, so it has to actually work.
begin;
insert into public.plan_settings (key, value) values ('free_sample_band_cap', 6)
  on conflict (key) do update set value = excluded.value;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000e1","role":"authenticated"}';
set local role authenticated;
do $$
declare v text; v_n int;
begin
  select answer into v from public.sample_answers
   where id = '00000000-0000-0000-0000-00000000ea08';
  if v is distinct from 'ABOVE-CAP PROSE' then
    raise exception 'TEST FAILED: a cap of 6 still withheld a band-6 exemplar (%)',
      coalesce(v, '<null>');
  end if;
  select count(*) into v_n from public.withheld_sample_answers();
  if v_n <> 0 then
    raise exception 'TEST FAILED: a cap of 6 still reported % locks', v_n;
  end if;
  raise notice 'PASS: a cap at the top band withholds nothing';
end $$;
reset role;
rollback;

-- ---- 15. A reviewer still sees the queue they moderate ----------------------
-- The gate sits on the same policy the review queue reads through, and a
-- pending exemplar has no band ceiling to be behind — it is not published yet.
begin;
insert into public.sample_answers (id, prompt_id, band, mark, answer, status, created_by)
  values ('00000000-0000-0000-0000-00000000ea0a', '00000000-0000-0000-0000-00000000ea06',
          6, 12, 'PENDING PROSE', 'pending', '00000000-0000-0000-0000-0000000000e1')
  on conflict (id) do nothing;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000e3","role":"authenticated"}';
set local role authenticated;
do $$
declare v text;
begin
  select answer into v from public.sample_answers
   where id = '00000000-0000-0000-0000-00000000ea0a';
  if v is distinct from 'PENDING PROSE' then
    raise exception 'TEST FAILED: a reviewer lost sight of a pending exemplar (%)',
      coalesce(v, '<null>');
  end if;
  raise notice 'PASS: the band gate does not blind the review queue';
end $$;
reset role;
rollback;

-- ---- 17. Staff see their own school's seats, and nobody else's -------------
-- The over-seat notice reads {seats, members} for the caller's OWN school. The
-- function takes no school argument, so the only school a caller can see is the
-- one on their profile. Member counts are read as the owner, because a teacher
-- cannot count a school's members through RLS; each call itself runs as the
-- caller, the way PostgREST would make it.
begin;
insert into public.schools (id, name, plan_status, plan_seats) values
  ('00000000-0000-0000-0000-0000000000f2', 'Ent Other High', 'active', 7)
  on conflict (id) do nothing;
update public.schools set plan_status = 'active', plan_seats = 1
 where id = '00000000-0000-0000-0000-0000000000f1';
update public.profiles set school_id = '00000000-0000-0000-0000-0000000000f1'
 where id in ('00000000-0000-0000-0000-0000000000e3',
              '00000000-0000-0000-0000-00000000ea05');
-- The teacher bought the licence, so only she may open its billing portal.
insert into public.subscriptions
  (id, user_id, stripe_customer_id, status, price_id, plan, current_period_start, current_period_end)
values ('sub_ent_test_school', '00000000-0000-0000-0000-0000000000e3', 'cus_ent_test_teacher',
        'active', 'price_ent_test_school', 'school', now(), now() + interval '1 year');
update public.schools set stripe_subscription_id = 'sub_ent_test_school'
 where id = '00000000-0000-0000-0000-0000000000f1';

do $$
declare
  v_members bigint;
  v         jsonb;
  v_state   text;
begin
  select count(*) into v_members from public.profiles
   where school_id = '00000000-0000-0000-0000-0000000000f1';

  -- The purchasing teacher sees her school's seats and is told she bought them.
  execute 'set local role authenticated';
  perform set_config('request.jwt.claims',
    '{"sub":"00000000-0000-0000-0000-0000000000e3","role":"authenticated"}', true);
  v := public.my_school_seats();
  execute 'reset role';
  if v is null then
    raise exception 'TEST FAILED: a teacher in a school saw no seat count';
  end if;
  if (v->>'plan_seats')::integer <> 1 or (v->>'plan_status') <> 'active' then
    raise exception 'TEST FAILED: teacher saw seats % / status % (expected 1 / active)',
      v->>'plan_seats', v->>'plan_status';
  end if;
  if (v->>'members')::bigint <> v_members then
    raise exception 'TEST FAILED: teacher saw % members, the school has %', v->>'members', v_members;
  end if;
  if not (v->>'purchaser')::boolean then
    raise exception 'TEST FAILED: the teacher who bought the licence was not recognised as its purchaser';
  end if;
  -- Nothing about the people in the school leaves the function.
  if (select array_agg(k order by k) from jsonb_object_keys(v) as k)
       <> array['members', 'plan_seats', 'plan_status', 'purchaser'] then
    raise exception 'TEST FAILED: my_school_seats() returned keys beyond the seat picture: %', v;
  end if;
  raise notice 'PASS: a teacher sees their own school''s seats and members, not who they are';

  -- A staff member who did not buy the licence still sees the count, but is
  -- told so: the client must not offer a portal they cannot open.
  perform set_config('request.jwt.claims',
    '{"sub":"00000000-0000-0000-0000-00000000ea05","role":"authenticated"}', true);
  execute 'set local role authenticated';
  v := public.my_school_seats();
  execute 'reset role';
  if (v->>'purchaser')::boolean then
    raise exception 'TEST FAILED: an admin who did not buy the licence was shown as its purchaser';
  end if;
  raise notice 'PASS: a staff member who did not buy the licence is not offered the portal';

  -- A student in the school is refused outright.
  perform set_config('request.jwt.claims',
    '{"sub":"00000000-0000-0000-0000-0000000000e4","role":"authenticated"}', true);
  execute 'set local role authenticated';
  begin
    perform public.my_school_seats();
    execute 'reset role';
    raise exception 'TEST FAILED: a student read their school''s seat count';
  exception
    when others then
      execute 'reset role';
      if sqlerrm like 'TEST FAILED:%' then raise; end if;
      raise notice 'PASS: a student is refused the seat count (%)', sqlerrm;
  end;

  -- Staff of another school get THAT school's numbers, never this one's.
  update public.profiles set school_id = '00000000-0000-0000-0000-0000000000f2'
   where id = '00000000-0000-0000-0000-0000000000e3';
  perform set_config('request.jwt.claims',
    '{"sub":"00000000-0000-0000-0000-0000000000e3","role":"authenticated"}', true);
  execute 'set local role authenticated';
  v := public.my_school_seats();
  execute 'reset role';
  if (v->>'plan_seats')::integer <> 7 then
    raise exception 'TEST FAILED: a teacher of school two saw school one''s seats (%)', v->>'plan_seats';
  end if;
  raise notice 'PASS: staff of another school see only their own school';

  -- A staff member with no school has nothing to warn about, so nothing is returned.
  update public.profiles set school_id = null
   where id = '00000000-0000-0000-0000-0000000000e3';
  execute 'set local role authenticated';
  v := public.my_school_seats();
  execute 'reset role';
  if v is not null then
    raise exception 'TEST FAILED: a teacher with no school was given a seat count (%)', v;
  end if;
  raise notice 'PASS: a teacher with no school gets no seat count';

  -- And an anonymous caller cannot reach it at all.
  execute 'set local role anon';
  begin
    perform public.my_school_seats();
    execute 'reset role';
    raise exception 'TEST FAILED: an anonymous caller reached my_school_seats()';
  exception
    when others then
      execute 'reset role';
      if sqlerrm like 'TEST FAILED:%' then raise; end if;
      v_state := sqlstate;
      if v_state <> '42501' then
        raise exception 'TEST FAILED: anonymous refusal was % (%), not a permission error', v_state, sqlerrm;
      end if;
      raise notice 'PASS: an anonymous caller cannot call my_school_seats()';
  end;
end $$;
rollback;

-- ---- 16. The webhook ledger: its shape, and who may write it ----------------
-- api/_lib/stripeLedger.ts relies on three things the database must keep:
-- processed_at exists with no default (so a new claim is unfinished, and a
-- deploy does not read the whole history as abandoned), a signed-in user can
-- neither plant nor stamp a claim (a browser must not decide what the webhook
-- has applied), and a reviewer can read the ledger while a student cannot.
-- This block runs after the schema has been applied twice, so the default check
-- also proves the re-apply does not put one back.
do $$
declare v_default text;
begin
  select column_default into v_default
    from information_schema.columns
   where table_schema = 'public' and table_name = 'stripe_events'
     and column_name = 'processed_at';
  if not found then
    raise exception 'TEST FAILED: stripe_events.processed_at does not exist';
  end if;
  if v_default is not null then
    raise exception 'TEST FAILED: stripe_events.processed_at has a default (%) — a new claim would read as finished', v_default;
  end if;
  raise notice 'PASS: processed_at exists with no default after a double schema apply';
end $$;

begin;
insert into public.stripe_events (id, type)
  values ('evt_ledger_guard', 'invoice.payment_failed');
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000e1","role":"authenticated"}';
set local role authenticated;
do $$
begin
  -- A signed-in user cannot add a claim of their own. Only the 42501 family is
  -- the pass; anything else (including our own raise) must propagate.
  begin
    insert into public.stripe_events (id, type)
      values ('evt_ledger_forged', 'checkout.session.completed');
    raise exception 'TEST FAILED: a signed-in user wrote the webhook ledger';
  exception when sqlstate '42501' then
    raise notice 'PASS: a signed-in user cannot write the webhook ledger';
  end;

  -- Nor can they stamp an existing claim as processed. Without an UPDATE policy
  -- the row is simply not matched, so the check is made as the owner below.
  begin
    update public.stripe_events set processed_at = now() where id = 'evt_ledger_guard';
  exception when sqlstate '42501' then
    null;
  end;
end $$;
reset role;
do $$
declare v timestamptz;
begin
  select processed_at into v from public.stripe_events where id = 'evt_ledger_guard';
  if v is not null then
    raise exception 'TEST FAILED: a signed-in user stamped a claim as processed';
  end if;
  raise notice 'PASS: a signed-in user cannot mark a claim processed';
end $$;

-- A student cannot read the ledger; a reviewer can, for delivery debugging.
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000e1","role":"authenticated"}';
set local role authenticated;
do $$
declare v_n int;
begin
  select count(*) into v_n from public.stripe_events where id = 'evt_ledger_guard';
  if v_n <> 0 then
    raise exception 'TEST FAILED: a student could read the webhook ledger (% rows)', v_n;
  end if;
  raise notice 'PASS: a student cannot read the webhook ledger';
end $$;
reset role;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000e3","role":"authenticated"}';
set local role authenticated;
do $$
declare v_n int;
begin
  select count(*) into v_n from public.stripe_events where id = 'evt_ledger_guard';
  if v_n <> 1 then
    raise exception 'TEST FAILED: a reviewer could not read the webhook ledger (% rows)', v_n;
  end if;
  raise notice 'PASS: a reviewer reads the webhook ledger';
end $$;
reset role;
rollback;

-- ---- One open checkout, and billing incidents (monetisation review §21, §22, §24) ----
-- Both tables are written by the API with the service role. A signed-in user must
-- neither read nor write them: a browser that could plant a checkout session id
-- would let it expire someone else's purchase, and one that could clear an incident
-- would hide a double charge from the operator.
begin;
insert into public.checkout_sessions (user_id, session_id)
  values ('00000000-0000-0000-0000-0000000000e1', 'cs_ent_test_open');
insert into public.billing_incidents (kind, user_id, subscription_ids, detail)
  values ('duplicate_subscription', '00000000-0000-0000-0000-0000000000e2',
          array['sub_ent_a', 'sub_ent_b'], 'entitlement fixture');

do $$
declare v_n int;
begin
  if not (select relrowsecurity from pg_class where oid = 'public.checkout_sessions'::regclass) then
    raise exception 'TEST FAILED: checkout_sessions has row-level security off';
  end if;
  if not (select relrowsecurity from pg_class where oid = 'public.billing_incidents'::regclass) then
    raise exception 'TEST FAILED: billing_incidents has row-level security off';
  end if;
  raise notice 'PASS: both billing tables have row-level security on';

  -- The one-open rule depends on one row per user. The primary key is what makes the
  -- compare-and-set swap in api/_lib/openCheckout.ts safe.
  select count(*) into v_n
    from information_schema.table_constraints tc
    join information_schema.key_column_usage k
      on k.constraint_name = tc.constraint_name and k.table_schema = tc.table_schema
   where tc.table_schema = 'public' and tc.table_name = 'checkout_sessions'
     and tc.constraint_type = 'PRIMARY KEY' and k.column_name = 'user_id';
  if v_n <> 1 then
    raise exception 'TEST FAILED: checkout_sessions is not keyed on user_id';
  end if;
  raise notice 'PASS: checkout_sessions holds one row per user';

  -- An unknown incident kind is refused, so a typo cannot file an incident nobody reads.
  begin
    insert into public.billing_incidents (kind, detail) values ('duplicate_sub', 'typo');
    raise exception 'TEST FAILED: an unknown incident kind was accepted';
  exception when sqlstate '23514' then
    raise notice 'PASS: an unknown incident kind is refused';
  end;

  -- A second OPEN incident for the same user and kind is refused, so a redelivered
  -- webhook does not pile up copies. Resolving the first frees the slot.
  begin
    insert into public.billing_incidents (kind, user_id, detail)
      values ('duplicate_subscription', '00000000-0000-0000-0000-0000000000e2', 'again');
    raise exception 'TEST FAILED: a second open incident for one user and kind was accepted';
  exception when unique_violation then
    raise notice 'PASS: one open incident per user and kind';
  end;
end $$;

update public.billing_incidents set resolved_at = now(), resolution_note = 'fixture'
 where user_id = '00000000-0000-0000-0000-0000000000e2';
insert into public.billing_incidents (kind, user_id, detail)
  values ('duplicate_subscription', '00000000-0000-0000-0000-0000000000e2', 'after resolve');

-- A signed-in student can neither read nor write either table.
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000e1","role":"authenticated"}';
set local role authenticated;
do $$
declare v_n int;
begin
  begin
    select count(*) into v_n from public.checkout_sessions;
    if v_n <> 0 then
      raise exception 'TEST FAILED: a student read the open-checkout table (% rows)', v_n;
    end if;
  exception when insufficient_privilege then
    null;
  end;
  begin
    insert into public.checkout_sessions (user_id, session_id)
      values ('00000000-0000-0000-0000-0000000000e1', 'cs_ent_test_forged');
    raise exception 'TEST FAILED: a student wrote the open-checkout table';
  exception when sqlstate '42501' then
    raise notice 'PASS: a student cannot write the open-checkout table';
  end;
  begin
    update public.checkout_sessions set session_id = 'cs_ent_test_stolen'
     where user_id = '00000000-0000-0000-0000-0000000000e1';
  exception when sqlstate '42501' then
    null;
  end;
  begin
    select count(*) into v_n from public.billing_incidents;
    if v_n <> 0 then
      raise exception 'TEST FAILED: a student read billing incidents (% rows)', v_n;
    end if;
  exception when insufficient_privilege then
    null;
  end;
  begin
    insert into public.billing_incidents (kind, detail) values ('customer_mismatch', 'forged');
    raise exception 'TEST FAILED: a student wrote a billing incident';
  exception when sqlstate '42501' then
    raise notice 'PASS: a student cannot read or write billing incidents';
  end;
end $$;
reset role;

-- The owner still sees the seeded open session unchanged: the forged update matched nothing.
do $$
declare v text;
begin
  select session_id into v from public.checkout_sessions
   where user_id = '00000000-0000-0000-0000-0000000000e1';
  if v is distinct from 'cs_ent_test_open' then
    raise exception 'TEST FAILED: a student changed the open-checkout session (now %)', v;
  end if;
  raise notice 'PASS: the open-checkout session was not changed by a student';
end $$;

-- An admin reads incidents for the Billing overview.
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000ea05","role":"authenticated"}';
set local role authenticated;
do $$
declare v_n int;
begin
  select count(*) into v_n from public.billing_incidents
   where user_id = '00000000-0000-0000-0000-0000000000e2';
  if v_n < 2 then
    raise exception 'TEST FAILED: an admin could not read billing incidents (% rows)', v_n;
  end if;
  raise notice 'PASS: an admin reads billing incidents';
end $$;
reset role;
rollback;

do $$
begin
  raise notice 'All entitlement tests passed.';
end $$;
