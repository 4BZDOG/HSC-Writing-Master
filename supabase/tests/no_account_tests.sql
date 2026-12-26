-- =============================================================================
-- A caller with no account must be refused, not waved through.
--
-- Two callers have no profile row: someone who is not signed in (the anon key, which
-- ships in the site's code), and someone whose account was deleted while their token
-- was still valid. For both, current_role() is null. A guard written
-- `if not public.is_admin() then raise` does nothing when is_admin() is null, so the
-- helpers must answer false, and the staff functions must not be anon's to call.
--
-- Run after schema.sql, like the other files here. Everything is rolled back.
-- =============================================================================

-- ---- 1. The role helpers never answer null ----------------------------------
begin;
do $$
declare
  c record;
begin
  for c in select * from (values
      ('no session',         ''),
      ('anon key',           '{"role":"anon"}'),
      ('deleted account',    '{"sub":"00000000-0000-0000-0000-0000000000ff","role":"authenticated"}')
    ) as t(who, claims)
  loop
    perform set_config('request.jwt.claims', c.claims, true);
    if public.is_admin() is distinct from false
       or public.is_reviewer() is distinct from false
       or public.can_view_class('00000000-0000-0000-0000-000000000001') is distinct from false then
      raise exception 'TEST FAILED: a role helper did not answer false for: %', c.who;
    end if;
  end loop;
  raise notice 'PASS: role helpers answer false, never null, for a caller with no profile';
end $$;
rollback;

-- ---- 2. Every function with a staff guard refuses a deleted account ---------
-- Found from the catalogue, so a function added later is covered without being listed.
-- Each is called with null arguments: the role guard has to be the first thing to
-- answer, so a complaint about the arguments counts as a failure too.
begin;
do $$
declare
  f          record;
  v_call     text;
  v_message  text;
  v_checked  int := 0;
begin
  perform set_config('request.jwt.claims',
    '{"sub":"00000000-0000-0000-0000-0000000000ff","role":"authenticated"}', true);
  set local role authenticated;
  for f in
    select p.oid::regprocedure as sig, n.nspname, p.proname,
           (select string_agg('null::' || format_type(a, null), ', ' order by i)
              from unnest(p.proargtypes::oid[]) with ordinality as t(a, i)) as args
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public'
       and p.prosecdef
       and p.prosrc ~* 'if\s+(not\s+public\.(is_admin|is_reviewer|can_view_class)\(|public\.is_admin\(\) is not true)'
       and has_function_privilege('authenticated', p.oid, 'execute')
  loop
    v_call := format('select public.%I(%s)', f.proname, coalesce(f.args, ''));
    v_message := null;
    begin
      execute v_call;
    exception when others then
      v_message := sqlerrm;
    end;
    if v_message is null then
      raise exception 'TEST FAILED: a caller with no account ran %', f.sig;
    end if;
    if v_message !~* '(only|admin|teacher|teach|reviewer|administrator)' then
      raise exception 'TEST FAILED: % did not refuse on the role first, it said: %', f.sig, v_message;
    end if;
    v_checked := v_checked + 1;
  end loop;
  reset role;
  if v_checked < 25 then
    raise exception 'TEST FAILED: only % guarded functions were found, so the search is wrong', v_checked;
  end if;
  raise notice 'PASS: % staff functions refuse a caller with no account', v_checked;
end $$;
rollback;

-- ---- 3. What the anon key may run is a short, known list --------------------
begin;
do $$
declare
  v_extra text;
begin
  select string_agg(p.oid::regprocedure::text, ', ' order by p.proname) into v_extra
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public'
     and has_function_privilege('anon', p.oid, 'execute')
     and p.prorettype <> 'trigger'::regtype          -- a trigger function cannot be called
     and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
     and p.proname not in (
       -- called by row-level policies while a signed-out page reads the library
       'current_role', 'is_admin', 'is_reviewer', 'can_view_class', 'can_view_student',
       'sample_answer_withheld', 'free_sample_band_cap', 'caller_plan', 'past_hsc_visible',
       -- read by the library and the plan comparison; none of them names a person
       'withheld_sample_answers', 'curriculum_revision', 'free_evaluation_limit',
       -- pure helpers with no table access
       'analytics_window_start', 'normalise_course_name'
     );
  if v_extra is not null then
    raise exception 'TEST FAILED: anyone with the public key can call: %. Revoke it from anon in schema.sql, or add it to the list here if a signed-out page needs it.', v_extra;
  end if;
  raise notice 'PASS: the anon key can only call the functions a signed-out page needs';
end $$;
rollback;

-- ---- 4. A signed-in user cannot look up another account's plan --------------
begin;
set local role authenticated;
do $$
declare
  fn text;
begin
  foreach fn in array array[
    'select public.resolve_ai_quota(''00000000-0000-0000-0000-000000000001''::uuid)',
    'select public.resolve_stripe_plan(''00000000-0000-0000-0000-000000000001''::uuid)',
    'select public.has_unlimited_evaluations(''00000000-0000-0000-0000-000000000001''::uuid)'
  ] loop
    begin
      execute fn;
      raise exception 'TEST FAILED: a signed-in user could execute: %', fn;
    exception when insufficient_privilege then null;
    end;
  end loop;
  raise notice 'PASS: plan and quota lookups by user id are server-only';
end $$;
rollback;
