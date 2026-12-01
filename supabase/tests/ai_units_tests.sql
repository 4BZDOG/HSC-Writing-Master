-- =============================================================================
-- AI unit tests: weighted spend for a handwritten-answer transcription.
--
-- A transcription costs several units of the daily AI allowance, charged before
-- the provider call (schema.sql, consume_ai_quota_units() and
-- refund_ai_quota_units(); projectDocs/cost-model.md). These tests prove, in the
-- database, that:
--   1. the units are spent and the count is right afterwards;
--   2. a call that would pass the limit is refused WITHOUT any partial spend, on
--      the personal allowance and on the school pool alike;
--   3. a refund gives units back and never takes a count below zero, and it runs
--      with the service role only: a signed-in user cannot refund their own units;
--   4. the unit count is validated (1 to 50), and a signed-in user can spend units
--      but not call the refund.
--
-- Where this runs: CI against a plain Postgres container after the compat shim,
-- schema and grants, registered in .github/workflows/build.yml. Run with
-- `psql -v ON_ERROR_STOP=1`. The whole file is one transaction that rolls back,
-- so its fixtures never persist.
-- =============================================================================

begin;

-- ---- Setup -------------------------------------------------------------------
-- Fixture ids live in their own `aa..` / `ab..` range, clear of the other suites.
insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000000aa001', 'ai_units_solo@example.test',
   '{"username":"ai_units_solo","display_name":"AI Units Solo"}'),
  ('00000000-0000-0000-0000-0000000aa002', 'ai_units_member@example.test',
   '{"username":"ai_units_member","display_name":"AI Units Member"}')
on conflict (id) do nothing;

-- A personal allowance of 10 calls a day for both students.
update public.profiles set role = 'student', stripe_plan = 'free', daily_ai_quota = 10
 where id in ('00000000-0000-0000-0000-0000000aa001',
              '00000000-0000-0000-0000-0000000aa002');

-- A school whose shared pool is 5 calls a day. The member's personal allowance
-- (10) is larger than the pool, so the pool is the limit that bites for them.
insert into public.schools (id, name, plan_status, daily_ai_limit)
  values ('00000000-0000-0000-0000-0000000ab001', 'AI Units Test School', 'active', 5)
  on conflict (id) do nothing;
update public.profiles set school_id = '00000000-0000-0000-0000-0000000ab001'
 where id = '00000000-0000-0000-0000-0000000aa002';

-- ---- 1. Units are spent, and the count is right afterwards -------------------
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000aa001","role":"authenticated"}';
set local role authenticated;

do $$
declare
  v jsonb;
begin
  v := public.consume_ai_quota_units(3);
  if not (v->>'allowed')::boolean or (v->>'used')::integer <> 3 or (v->>'units')::integer <> 3 then
    raise exception 'TEST FAILED: 3 units not spent cleanly: %', v;
  end if;

  v := public.consume_ai_quota_units(4);
  if not (v->>'allowed')::boolean or (v->>'used')::integer <> 7 then
    raise exception 'TEST FAILED: 4 more units should reach 7 used: %', v;
  end if;

  raise notice 'PASS: consume_ai_quota_units() spends the units it is asked for';
end $$;

-- ---- 2. Over the limit: refused, and nothing is spent ------------------------
do $$
declare
  v jsonb;
begin
  -- 7 used of 10: 4 more would reach 11.
  v := public.consume_ai_quota_units(4);
  if (v->>'allowed')::boolean or (v->>'used')::integer <> 7 or v->>'scope' <> 'user' then
    raise exception 'TEST FAILED: a call past the limit was not refused cleanly: %', v;
  end if;

  -- Exactly the remaining 3 still fits: the limit is inclusive.
  v := public.consume_ai_quota_units(3);
  if not (v->>'allowed')::boolean or (v->>'used')::integer <> 10 then
    raise exception 'TEST FAILED: the last 3 units should fit exactly: %', v;
  end if;

  -- Now at the limit: one more unit is refused.
  v := public.consume_ai_quota_units(1);
  if (v->>'allowed')::boolean or (v->>'used')::integer <> 10 then
    raise exception 'TEST FAILED: a unit past the limit was spent: %', v;
  end if;

  -- A transcription bigger than the whole allowance is refused outright.
  v := public.consume_ai_quota_units(11);
  if (v->>'allowed')::boolean or (v->>'used')::integer <> 10 then
    raise exception 'TEST FAILED: 11 units against a limit of 10 was not refused: %', v;
  end if;

  raise notice 'PASS: over-limit calls are refused without spending any units';
end $$;

-- The row itself, read as the owner: 10, not 10 plus a partial charge.
reset role;
do $$
declare
  v_calls integer;
begin
  select calls into v_calls from public.ai_usage
   where user_id = '00000000-0000-0000-0000-0000000aa001'
     and day = (now() at time zone 'utc')::date;
  if v_calls <> 10 then
    raise exception 'TEST FAILED: refused calls left the count at % (expected 10)', v_calls;
  end if;
  raise notice 'PASS: the personal count is exactly the limit after refusals';
end $$;

-- ---- 3. Refunds give units back and never go below zero ----------------------
-- The refund is server-only, so it is called here as the test's own (superuser)
-- session with the user id, the way the API calls it with the service role. The
-- user-side grant is checked in section 4.
reset role;
do $$
declare
  v jsonb;
begin
  v := public.refund_ai_quota_units('00000000-0000-0000-0000-0000000aa001'::uuid, 3);
  if (v->>'refunded')::boolean is not true or (v->>'used')::integer <> 7 then
    raise exception 'TEST FAILED: refunding 3 of 10 should leave 7: %', v;
  end if;

  v := public.refund_ai_quota_units('00000000-0000-0000-0000-0000000aa001'::uuid, 50);
  if (v->>'used')::integer <> 0 then
    raise exception 'TEST FAILED: refund of 50 should floor the count at 0: %', v;
  end if;

  v := public.refund_ai_quota_units('00000000-0000-0000-0000-0000000aa001'::uuid, 1);
  if (v->>'used')::integer <> 0 then
    raise exception 'TEST FAILED: a refund below zero went negative: %', v;
  end if;

  raise notice 'PASS: refund_ai_quota_units() gives units back and floors at zero';
end $$;

-- The allowance is back in full after the floor, spent as the user.
set local role authenticated;
do $$
declare
  v jsonb;
begin
  v := public.consume_ai_quota_units(10);
  if not (v->>'allowed')::boolean then
    raise exception 'TEST FAILED: a full allowance was not available after refunds: %', v;
  end if;
  raise notice 'PASS: the allowance is whole again after refunds';
end $$;
reset role;

-- ---- 4. Validation and grants -------------------------------------------------
-- The spend is for signed-in users; the refund is for the server alone.
reset role;
do $$
declare
  v_bad integer;
  v_refused boolean;
begin
  foreach v_bad in array array[0, 51] loop
    v_refused := false;
    begin
      perform public.refund_ai_quota_units('00000000-0000-0000-0000-0000000aa001'::uuid, v_bad);
    exception when others then
      v_refused := sqlerrm like 'refund_ai_quota_units:%';
    end;
    if not v_refused then
      raise exception 'TEST FAILED: refund_ai_quota_units(%) was not refused', v_bad;
    end if;
  end loop;

  v_refused := false;
  begin
    perform public.refund_ai_quota_units(null::uuid, 1);
  exception when others then
    v_refused := sqlerrm like 'refund_ai_quota_units:%';
  end;
  if not v_refused then
    raise exception 'TEST FAILED: refund with a null user was not refused';
  end if;
  raise notice 'PASS: refund unit counts outside 1 to 50, and a null user, are refused';
end $$;

set local role authenticated;
do $$
declare
  v_refused boolean := false;
begin
  begin
    perform public.consume_ai_quota_units(0);
  exception when others then
    v_refused := sqlerrm like 'consume_ai_quota_units:%';
  end;
  if not v_refused then
    raise exception 'TEST FAILED: consume_ai_quota_units(0) was not refused';
  end if;
  raise notice 'PASS: consume_ai_quota_units() refuses a unit count outside 1 to 50';
end $$;
reset role;

-- A signed-in user cannot refund: the caller's own refund must fail on privilege,
-- or a student could give back every unit they spend.
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000aa001","role":"authenticated"}';
set local role authenticated;
do $$
begin
  begin
    perform public.refund_ai_quota_units('00000000-0000-0000-0000-0000000aa001'::uuid, 3);
    raise exception 'TEST FAILED: an authenticated user could call refund_ai_quota_units()';
  exception when insufficient_privilege then
    raise notice 'PASS: refund_ai_quota_units() is refused to a signed-in user';
  end;
end $$;
reset role;

do $$
begin
  if not has_function_privilege('authenticated', 'public.consume_ai_quota_units(integer)', 'execute') then
    raise exception 'TEST FAILED: authenticated cannot call consume_ai_quota_units()';
  end if;
  if has_function_privilege('authenticated', 'public.refund_ai_quota_units(uuid, integer)', 'execute')
     or has_function_privilege('anon', 'public.refund_ai_quota_units(uuid, integer)', 'execute')
     or has_function_privilege('anon', 'public.consume_ai_quota_units(integer)', 'execute') then
    raise exception 'TEST FAILED: a signed-in or anonymous role can call a unit function it should not';
  end if;
  if not has_function_privilege('service_role', 'public.refund_ai_quota_units(uuid, integer)', 'execute') then
    raise exception 'TEST FAILED: service_role cannot execute refund_ai_quota_units()';
  end if;
  raise notice 'PASS: refund is granted to service_role only; spend is granted to signed-in users only';
end $$;

-- ---- 5. The school pool is spent, refused and refunded with the personal row --
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000aa002","role":"authenticated"}';
set local role authenticated;
do $$
declare
  v jsonb;
begin
  v := public.consume_ai_quota_units(3);
  if not (v->>'allowed')::boolean or (v->>'used')::integer <> 3 then
    raise exception 'TEST FAILED: member 3 units within a pool of 5 refused: %', v;
  end if;

  -- The pool would reach 6 of 5: refused by the school, and the personal units
  -- spent first are handed back in the same transaction.
  v := public.consume_ai_quota_units(3);
  if (v->>'allowed')::boolean or v->>'scope' <> 'school' or (v->>'used')::integer <> 3 then
    raise exception 'TEST FAILED: a pool overrun was not refused by the school: %', v;
  end if;

  v := public.consume_ai_quota_units(2);
  if not (v->>'allowed')::boolean or (v->>'used')::integer <> 5 then
    raise exception 'TEST FAILED: the last 2 units of the pool should fit: %', v;
  end if;

  v := public.consume_ai_quota_units(1);
  if (v->>'allowed')::boolean or v->>'scope' <> 'school' then
    raise exception 'TEST FAILED: a unit past the pool was spent: %', v;
  end if;

  raise notice 'PASS: the school pool is spent and refused with the personal row';
end $$;
reset role;

-- The refund of the pooled units runs on the server, for the member.
do $$
declare
  v jsonb;
begin
  v := public.refund_ai_quota_units('00000000-0000-0000-0000-0000000aa002'::uuid, 2);
  if (v->>'used')::integer <> 3 then
    raise exception 'TEST FAILED: refund of 2 pooled units should leave 3: %', v;
  end if;
  raise notice 'PASS: the school pool is refunded with the personal row';
end $$;

do $$
declare
  v_personal integer;
  v_pool      integer;
begin
  select calls into v_personal from public.ai_usage
   where user_id = '00000000-0000-0000-0000-0000000aa002'
     and day = (now() at time zone 'utc')::date;
  select calls into v_pool from public.school_ai_usage
   where school_id = '00000000-0000-0000-0000-0000000ab001'
     and day = (now() at time zone 'utc')::date;
  if v_personal <> 3 or v_pool <> 3 then
    raise exception 'TEST FAILED: after refusals and a refund the member has % and the pool % (expected 3 and 3)',
      v_personal, v_pool;
  end if;
  raise notice 'PASS: pool refusals leave the personal and pool counts exactly right';
end $$;

rollback;
