-- One charge per marking submission (schema §36). A lost answer is recovered from
-- the claim, a concurrent duplicate waits, a failure is released, and a takeover
-- after a dead request does not charge twice.
begin;

insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-000000003601', 'marking_one@example.test',
   '{"username":"marking_one","display_name":"Marking One"}'),
  ('00000000-0000-0000-0000-000000003602', 'marking_two@example.test',
   '{"username":"marking_two","display_name":"Marking Two"}');

-- Privileges: end users can neither run the claim functions nor read the table.
do $$
begin
  if has_function_privilege('authenticated', 'public.claim_marking_submission(uuid,uuid,integer)', 'execute')
     or has_function_privilege('anon', 'public.claim_marking_submission(uuid,uuid,integer)', 'execute')
     or has_function_privilege('authenticated', 'public.complete_marking_submission(uuid,uuid,jsonb)', 'execute')
     or has_function_privilege('authenticated', 'public.release_marking_submission(uuid,uuid)', 'execute')
  then
    raise exception 'TEST FAILED: an end user can run a marking-submission function';
  end if;
  if not has_function_privilege('service_role', 'public.claim_marking_submission(uuid,uuid,integer)', 'execute') then
    raise exception 'TEST FAILED: service_role cannot claim a marking submission';
  end if;
  if has_table_privilege('authenticated', 'public.marking_submissions', 'select') then
    raise exception 'TEST FAILED: an end user can read marking_submissions';
  end if;
  raise notice 'PASS: marking-submission functions are server-only';
end $$;

-- 1. A first claim is granted and charges nothing yet.
do $$
declare v jsonb;
begin
  v := public.claim_marking_submission('00000000-0000-0000-0000-000000003601',
    '00000000-0000-0000-0000-00000000a001');
  if v->>'state' <> 'claimed' or (v->>'evaluation_spent')::boolean
     or (v->>'ai_units')::integer <> 0 then
    raise exception 'TEST FAILED: first claim should be granted with nothing spent: %', v;
  end if;
  raise notice 'PASS: first claim is granted with nothing spent';
end $$;

-- 2. A concurrent duplicate while the claim is live is told to wait: no takeover.
do $$
declare v jsonb;
begin
  v := public.claim_marking_submission('00000000-0000-0000-0000-000000003601',
    '00000000-0000-0000-0000-00000000a001');
  if v->>'state' <> 'in_progress' then
    raise exception 'TEST FAILED: a live duplicate should wait, got %', v;
  end if;
  raise notice 'PASS: a concurrent duplicate waits on the live claim';
end $$;

-- 3. The charges are recorded, and a later duplicate sees them.
do $$
declare v jsonb; ok boolean;
begin
  ok := public.note_marking_spend('00000000-0000-0000-0000-000000003601',
    '00000000-0000-0000-0000-00000000a001', true, 2);
  if not ok then raise exception 'TEST FAILED: spend not recorded on a live claim'; end if;
  -- Lease expires: the request is treated as dead. The takeover keeps the charges.
  update public.marking_submissions set lease_until = now() - interval '1 second'
   where submission_id = '00000000-0000-0000-0000-00000000a001';
  v := public.claim_marking_submission('00000000-0000-0000-0000-000000003601',
    '00000000-0000-0000-0000-00000000a001');
  if v->>'state' <> 'claimed' or not (v->>'evaluation_spent')::boolean
     or (v->>'ai_units')::integer <> 2 then
    raise exception 'TEST FAILED: takeover must keep what was charged: %', v;
  end if;
  raise notice 'PASS: an expired claim is taken over without charging again';
end $$;

-- 4. Completion keeps the answer. A replay hands it back and charges nothing.
do $$
declare v jsonb; ok boolean;
begin
  ok := public.complete_marking_submission('00000000-0000-0000-0000-000000003601',
    '00000000-0000-0000-0000-00000000a001', '{"candidates":[{"text":"marked"}]}');
  if not ok then raise exception 'TEST FAILED: completion did not find the live claim'; end if;
  v := public.claim_marking_submission('00000000-0000-0000-0000-000000003601',
    '00000000-0000-0000-0000-00000000a001');
  if v->>'state' <> 'replay' or v->'result'->'candidates'->0->>'text' <> 'marked' then
    raise exception 'TEST FAILED: a replay should return the stored answer: %', v;
  end if;
  raise notice 'PASS: a replay after success returns the stored answer without a charge';
end $$;

-- 5. A late release never removes a completed answer.
do $$
declare v jsonb;
begin
  if public.release_marking_submission('00000000-0000-0000-0000-000000003601',
       '00000000-0000-0000-0000-00000000a001') then
    raise exception 'TEST FAILED: release removed a completed answer';
  end if;
  v := public.claim_marking_submission('00000000-0000-0000-0000-000000003601',
    '00000000-0000-0000-0000-00000000a001');
  if v->>'state' <> 'replay' then
    raise exception 'TEST FAILED: the completed answer was lost: %', v;
  end if;
  raise notice 'PASS: release leaves a completed answer in place';
end $$;

-- 6. A failed submit is released, so a retry starts clean and is charged afresh.
do $$
declare v jsonb;
begin
  v := public.claim_marking_submission('00000000-0000-0000-0000-000000003601',
    '00000000-0000-0000-0000-00000000a002');
  perform public.note_marking_spend('00000000-0000-0000-0000-000000003601',
    '00000000-0000-0000-0000-00000000a002', true, 1);
  if not public.release_marking_submission('00000000-0000-0000-0000-000000003601',
       '00000000-0000-0000-0000-00000000a002') then
    raise exception 'TEST FAILED: release did not remove a failed submit';
  end if;
  v := public.claim_marking_submission('00000000-0000-0000-0000-000000003601',
    '00000000-0000-0000-0000-00000000a002');
  if v->>'state' <> 'claimed' or (v->>'evaluation_spent')::boolean then
    raise exception 'TEST FAILED: a retry after a failure should start clean: %', v;
  end if;
  raise notice 'PASS: a failed submit is released and its retry starts clean';
end $$;

-- 7. Claims are scoped to the account: the same id from another user is a new claim.
do $$
declare v jsonb;
begin
  v := public.claim_marking_submission('00000000-0000-0000-0000-000000003602',
    '00000000-0000-0000-0000-00000000a001');
  if v->>'state' <> 'claimed' then
    raise exception 'TEST FAILED: another account saw this account''s claim: %', v;
  end if;
  raise notice 'PASS: a submission id only means something to its own account';
end $$;

-- 8. Completion needs an answer to keep.
do $$
begin
  begin
    perform public.complete_marking_submission('00000000-0000-0000-0000-000000003602',
      '00000000-0000-0000-0000-00000000a001', null);
    raise exception 'TEST FAILED: completion accepted a null answer';
  exception when raise_exception then
    if sqlerrm like 'TEST FAILED%' then raise; end if;
    raise notice 'PASS: completion refuses a null answer';
  end;
end $$;

-- 9. Expired rows are removed by the next claim.
do $$
declare v jsonb; left_over integer;
begin
  update public.marking_submissions set expires_at = now() - interval '1 second'
   where user_id = '00000000-0000-0000-0000-000000003601'
     and submission_id = '00000000-0000-0000-0000-00000000a001';
  v := public.claim_marking_submission('00000000-0000-0000-0000-000000003602',
    '00000000-0000-0000-0000-00000000a003');
  select count(*) into left_over from public.marking_submissions
   where user_id = '00000000-0000-0000-0000-000000003601'
     and submission_id = '00000000-0000-0000-0000-00000000a001';
  if left_over <> 0 then raise exception 'TEST FAILED: an expired answer was kept'; end if;
  raise notice 'PASS: expired answers are removed';
end $$;

-- 10. Deleting the account removes its claims and stored answers.
do $$
declare left_over integer;
begin
  delete from auth.users where id = '00000000-0000-0000-0000-000000003601';
  select count(*) into left_over from public.marking_submissions
   where user_id = '00000000-0000-0000-0000-000000003601';
  if left_over <> 0 then raise exception 'TEST FAILED: deleting an account kept its claims'; end if;
  raise notice 'PASS: deleting an account removes its marking claims';
end $$;

rollback;
