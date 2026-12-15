-- =============================================================================
-- PDF export allowance tests: the monthly pool that every browser-built PDF draws
-- on (schema.sql §35). These prove, in the database, that:
--   1. a free account gets no PDFs by default (refused, nothing written), and once
--      an admin grants it an allowance it is refused past that with no partial
--      spend; a status read spends nothing;
--   2. each plan's allowance is the one the plan carries (Plus and School), and a
--      school licence holder gets the School allowance however they hold it;
--   3. staff (admin and teacher) are never metered;
--   4. an admin can change an allowance with set_plan_setting() and that change is
--      what the next PDF is metered against; a zero allowance refuses the first;
--   5. the count is per calendar month: last month's count does not spend this one;
--   6. a signed-in user cannot write their own count, and an anonymous caller can
--      neither spend nor read a PDF allowance.
--
-- Where this runs: CI against a plain Postgres container after the compat shim,
-- schema and grants, registered in .github/workflows/build.yml. Run with
-- `psql -v ON_ERROR_STOP=1`. The whole file is one transaction that rolls back.
-- =============================================================================

begin;

-- ---- Setup -------------------------------------------------------------------
-- Fixture ids live in their own `0d..` range, clear of the other suites.
insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000000d0001', 'pdf_free@example.test',
   '{"username":"pdf_free","display_name":"PDF Free"}'),
  ('00000000-0000-0000-0000-0000000d0002', 'pdf_plus@example.test',
   '{"username":"pdf_plus","display_name":"PDF Plus"}'),
  ('00000000-0000-0000-0000-0000000d0003', 'pdf_member@example.test',
   '{"username":"pdf_member","display_name":"PDF School Member"}'),
  ('00000000-0000-0000-0000-0000000d0004', 'pdf_teacher@example.test',
   '{"username":"pdf_teacher","display_name":"PDF Teacher"}'),
  ('00000000-0000-0000-0000-0000000d0005', 'pdf_admin@example.test',
   '{"username":"pdf_admin","display_name":"PDF Admin"}'),
  ('00000000-0000-0000-0000-0000000d0006', 'pdf_lapsed@example.test',
   '{"username":"pdf_lapsed","display_name":"PDF Lapsed"}')
on conflict (id) do nothing;

update public.profiles set role = 'student', stripe_plan = 'free'
 where id in ('00000000-0000-0000-0000-0000000d0001',
              '00000000-0000-0000-0000-0000000d0006');
update public.profiles set role = 'student', stripe_plan = 'plus'
 where id = '00000000-0000-0000-0000-0000000d0002';
update public.profiles set role = 'teacher' where id = '00000000-0000-0000-0000-0000000d0004';
update public.profiles set role = 'admin'   where id = '00000000-0000-0000-0000-0000000d0005';

-- A school with a live licence, and a student who belongs to it on a free personal plan.
insert into public.schools (id, name, plan_status)
  values ('00000000-0000-0000-0000-0000000d0f01', 'PDF Test High', 'active')
  on conflict (id) do nothing;
update public.profiles set school_id = '00000000-0000-0000-0000-0000000d0f01',
                           role = 'student', stripe_plan = 'free'
 where id = '00000000-0000-0000-0000-0000000d0003';

-- The defaults the client's copy is written against (schema.sql §35).
do $$
declare
  v jsonb := public.pdf_export_limits();
begin
  if (v->>'free')::integer <> 0 or (v->>'plus')::integer <> 30 or (v->>'school')::integer <> 100 then
    raise exception 'TEST FAILED: default monthly PDF allowances are not free 0, plus 30, school 100: %', v;
  end if;
  raise notice 'PASS: the shipped monthly PDF allowances are free 0, plus 30, school 100';
end $$;

-- ---- 0. A free account has no PDFs by default ---------------------------------
-- Free is 0, so the first PDF is refused and no usage row is written.
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000d0001","role":"authenticated"}';
set local role authenticated;
do $$
declare
  v jsonb;
  v_rows integer;
begin
  v := public.consume_pdf_export();
  if (v->>'allowed')::boolean or (v->>'limit')::integer <> 0 or v->>'plan' <> 'free' then
    raise exception 'TEST FAILED: a free account with the default 0 allowance was allowed a PDF: %', v;
  end if;
  select count(*) into v_rows from public.pdf_export_usage
   where user_id = '00000000-0000-0000-0000-0000000d0001';
  if v_rows <> 0 then
    raise exception 'TEST FAILED: a refused free PDF wrote a usage row';
  end if;
  raise notice 'PASS: a free account gets no PDFs by default, and nothing is written';
end $$;
reset role;

-- An admin grants the free plan 3 a month, so the counting rules below can be checked.
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000d0005","role":"authenticated"}';
do $$ begin perform public.set_plan_setting('pdf_exports_free', 3); end $$;

-- ---- 1. A free account: spent up to the allowance, then refused --------------
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000d0001","role":"authenticated"}';
set local role authenticated;

do $$
declare
  v jsonb;
  i integer;
begin
  for i in 1..3 loop
    v := public.consume_pdf_export();
    if not (v->>'allowed')::boolean or (v->>'used')::integer <> i or (v->>'limit')::integer <> 3
       or v->>'plan' <> 'free' or (v->>'unlimited')::boolean then
      raise exception 'TEST FAILED: PDF % of 3 for a free account was not spent cleanly: %', i, v;
    end if;
  end loop;

  v := public.consume_pdf_export();
  if (v->>'allowed')::boolean or (v->>'used')::integer <> 3 then
    raise exception 'TEST FAILED: the fourth free PDF was not refused, or spent a unit: %', v;
  end if;

  raise notice 'PASS: a free account is refused the fourth PDF of the month, with no partial spend';
end $$;

-- The status read reports the spent count and does not move it.
do $$
declare
  v jsonb;
  v_before integer;
begin
  select exports into v_before from public.pdf_export_usage
   where user_id = '00000000-0000-0000-0000-0000000d0001'
     and month = (date_trunc('month', now() at time zone 'utc'))::date;
  v := public.get_pdf_export_status();
  v := public.get_pdf_export_status();
  if (v->>'used')::integer <> 3 or (v->>'limit')::integer <> 3 or (v->>'unlimited')::boolean then
    raise exception 'TEST FAILED: status for a spent free allowance is wrong: %', v;
  end if;
  if v_before <> 3 then
    raise exception 'TEST FAILED: reading the status moved the count to %', v_before;
  end if;
  raise notice 'PASS: get_pdf_export_status() reports the count and spends nothing';
end $$;

-- ---- 2. Each plan carries its own allowance -----------------------------------
do $$
declare
  v jsonb;
  i integer;
begin
  -- A personal Plus subscriber: 30 a month.
  set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000d0002","role":"authenticated"}';
  v := public.get_pdf_export_status();
  if (v->>'limit')::integer <> 30 or v->>'plan' <> 'plus' then
    raise exception 'TEST FAILED: a Plus account is not on the Plus allowance of 30: %', v;
  end if;
  for i in 1..30 loop
    v := public.consume_pdf_export();
    if not (v->>'allowed')::boolean then
      raise exception 'TEST FAILED: Plus PDF % of 30 was refused: %', i, v;
    end if;
  end loop;
  v := public.consume_pdf_export();
  if (v->>'allowed')::boolean or (v->>'used')::integer <> 30 then
    raise exception 'TEST FAILED: the 31st Plus PDF was not refused: %', v;
  end if;
  raise notice 'PASS: a Plus account is allowed 30 PDFs a month and refused the 31st';
end $$;

do $$
declare
  v jsonb;
begin
  -- A student on a free personal plan whose school holds a live licence: School's 100.
  set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000d0003","role":"authenticated"}';
  v := public.get_pdf_export_status();
  if (v->>'limit')::integer <> 100 or v->>'plan' <> 'school' then
    raise exception 'TEST FAILED: a licensed school member is not on the School allowance of 100: %', v;
  end if;
  raise notice 'PASS: a licensed school member is on the School allowance of 100';
end $$;

-- ---- 3. Staff are never metered ----------------------------------------------
do $$
declare
  v jsonb;
  i integer;
begin
  set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000d0004","role":"authenticated"}';
  for i in 1..40 loop
    v := public.consume_pdf_export();
    if not (v->>'allowed')::boolean or not (v->>'unlimited')::boolean then
      raise exception 'TEST FAILED: a teacher was metered on PDF %: %', i, v;
    end if;
  end loop;

  set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000d0005","role":"authenticated"}';
  v := public.consume_pdf_export();
  if not (v->>'allowed')::boolean or not (v->>'unlimited')::boolean then
    raise exception 'TEST FAILED: an admin was metered: %', v;
  end if;
  raise notice 'PASS: teachers and admins are never metered';
end $$;

-- ---- 4. An admin changes an allowance, and the next PDF is metered against it ---
-- Set the free allowance to 1 as the admin (the setter is admin-only), then check
-- the free student is on 1 and refused the second PDF. Rolled back with the file.
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000d0005","role":"authenticated"}';
do $$
declare
  v integer;
begin
  v := public.set_plan_setting('pdf_exports_free', 1);
  if v <> 1 then
    raise exception 'TEST FAILED: set_plan_setting did not return the value it set: %', v;
  end if;
  raise notice 'PASS: an admin can change the free PDF allowance';
end $$;

set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000d0001","role":"authenticated"}';
do $$
declare
  v jsonb;
begin
  v := public.consume_pdf_export();
  if (v->>'allowed')::boolean or (v->>'limit')::integer <> 1 or (v->>'used')::integer <> 3 then
    raise exception 'TEST FAILED: the free account, already at 3, was not refused under a new allowance of 1: %', v;
  end if;
  raise notice 'PASS: the next PDF is metered against the admin''s allowance';
end $$;

-- A setting that is not one of the PDF keys, or is out of range, is refused.
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000d0005","role":"authenticated"}';
do $$
declare
  v_refused boolean;
begin
  v_refused := false;
  begin
    perform public.set_plan_setting('pdf_exports_bogus', 5);
  exception when others then
    v_refused := sqlerrm like 'Unknown plan setting%';
  end;
  if not v_refused then
    raise exception 'TEST FAILED: an unknown plan setting key was accepted';
  end if;

  v_refused := false;
  begin
    perform public.set_plan_setting('pdf_exports_plus', 5000);
  exception when others then
    v_refused := sqlerrm like 'Plan setting % out of range%';
  end;
  if not v_refused then
    raise exception 'TEST FAILED: a PDF allowance of 5000 was accepted';
  end if;
  raise notice 'PASS: set_plan_setting() refuses unknown keys and out-of-range allowances';
end $$;

-- A non-admin cannot change an allowance.
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000d0001","role":"authenticated"}';
do $$
declare
  v_refused boolean := false;
begin
  begin
    perform public.set_plan_setting('pdf_exports_plus', 999);
  exception when others then
    v_refused := sqlerrm like 'Only admins can change plan settings%';
  end;
  if not v_refused then
    raise exception 'TEST FAILED: a student changed a PDF allowance';
  end if;
  raise notice 'PASS: a student cannot change a PDF allowance';
end $$;

-- ---- 5. A zero allowance refuses the first PDF, and the count is per month ----
-- Zero for the lapsed account: refused, and no row is written.
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000d0005","role":"authenticated"}';
do $$ begin perform public.set_plan_setting('pdf_exports_free', 0); end $$;

set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000d0006","role":"authenticated"}';
do $$
declare
  v jsonb;
  v_rows integer;
begin
  v := public.consume_pdf_export();
  if (v->>'allowed')::boolean or (v->>'limit')::integer <> 0 then
    raise exception 'TEST FAILED: a zero free allowance let the first PDF through: %', v;
  end if;
  select count(*) into v_rows from public.pdf_export_usage
   where user_id = '00000000-0000-0000-0000-0000000d0006';
  if v_rows <> 0 then
    raise exception 'TEST FAILED: a refused zero-allowance PDF wrote a usage row';
  end if;
  raise notice 'PASS: a zero allowance refuses the first PDF and writes nothing';
end $$;

-- Last month's full count does not spend this month's allowance. The usage row is
-- written as the test's own session (the table has no write grant for users), then
-- the free allowance is raised back to 2 by the admin for this check.
reset role;
insert into public.pdf_export_usage (user_id, month, exports) values
  ('00000000-0000-0000-0000-0000000d0006',
   ((date_trunc('month', now() at time zone 'utc')) - interval '1 month')::date, 3);

set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000d0005","role":"authenticated"}';
do $$ begin perform public.set_plan_setting('pdf_exports_free', 2); end $$;

set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000d0006","role":"authenticated"}';
set local role authenticated;
do $$
declare
  v jsonb;
begin
  v := public.consume_pdf_export();
  if not (v->>'allowed')::boolean or (v->>'used')::integer <> 1 or (v->>'limit')::integer <> 2 then
    raise exception 'TEST FAILED: last month''s count spent this month''s allowance: %', v;
  end if;
  raise notice 'PASS: the PDF allowance is counted per calendar month';
end $$;
reset role;

-- ---- 6. Grants: nobody writes their own count; anonymous callers get nothing --
-- A signed-in user cannot write the usage table directly.
set local role authenticated;
do $$
declare
  v_refused boolean := false;
begin
  begin
    update public.pdf_export_usage set exports = 0
     where user_id = '00000000-0000-0000-0000-0000000d0001';
  exception when insufficient_privilege then
    v_refused := true;
  end;
  if not v_refused then
    raise exception 'TEST FAILED: a signed-in user could write their own PDF count';
  end if;
  raise notice 'PASS: a signed-in user cannot write their own PDF count';
end $$;

-- Anonymous callers can neither spend nor read the allowance.
reset role;
set local role anon;
do $$
declare
  v_refused boolean;
begin
  v_refused := false;
  begin
    perform public.consume_pdf_export();
  exception when insufficient_privilege then
    v_refused := true;
  end;
  if not v_refused then
    raise exception 'TEST FAILED: an anonymous caller could spend a PDF';
  end if;

  v_refused := false;
  begin
    perform public.get_pdf_export_status();
  exception when insufficient_privilege then
    v_refused := true;
  end;
  if not v_refused then
    raise exception 'TEST FAILED: an anonymous caller could read the PDF allowance';
  end if;
  raise notice 'PASS: anonymous callers cannot spend or read a PDF allowance';
end $$;

reset role;

rollback;
