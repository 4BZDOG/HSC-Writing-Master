-- Signed-in students keep one account copy of each unsubmitted response. A save
-- based on an older copy never overwrites a newer one, and nothing is lost when
-- two devices disagree.
begin;

insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-000000007d01', 'drafts_one@example.test',
   '{"username":"drafts_one","display_name":"Drafts One"}'),
  ('00000000-0000-0000-0000-000000007d02', 'drafts_two@example.test',
   '{"username":"drafts_two","display_name":"Drafts Two"}');

insert into public.courses (id, name, status) values
  ('00000000-0000-0000-0000-000000007d10', 'Draft Test Course', 'approved');
insert into public.topics (id, course_id, name, status) values
  ('00000000-0000-0000-0000-000000007d11', '00000000-0000-0000-0000-000000007d10',
   'Draft Test Topic', 'approved');
insert into public.sub_topics (id, topic_id, name, status) values
  ('00000000-0000-0000-0000-000000007d12', '00000000-0000-0000-0000-000000007d11',
   'Draft Test SubTopic', 'approved');
insert into public.dot_points (id, sub_topic_id, description, status) values
  ('00000000-0000-0000-0000-000000007d13', '00000000-0000-0000-0000-000000007d12',
   'Draft Test DotPoint', 'approved');
insert into public.prompts (id, dot_point_id, legacy_id, question, status) values
  ('00000000-0000-0000-0000-000000007d14', '00000000-0000-0000-0000-000000007d13',
   'draft-test-question', 'Draft test question', 'approved');

-- Student one: first save, a save from a device that has seen it, and a stale one.
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-000000007d01","role":"authenticated"}', true);
set local role authenticated;

do $$
declare
  r jsonb;
begin
  r := public.save_response_draft('draft-test-question', 'First words', 30, 0, false);
  if r->>'status' <> 'saved' or (r->>'rev')::int <> 1 then
    raise exception 'First save should create revision 1: %', r;
  end if;

  r := public.save_response_draft('draft-test-question', 'First words and more', 60, 1, false);
  if (r->>'rev')::int <> 2 then
    raise exception 'A save based on the current revision should move to 2: %', r;
  end if;

  -- A device still on revision 1 must get the account copy back, not overwrite it.
  r := public.save_response_draft('draft-test-question', 'Stale words', 10, 1, false);
  if r->>'status' <> 'conflict' or r->>'draft' <> 'First words and more'
     or (r->>'rev')::int <> 2 then
    raise exception 'A stale save must return the account copy: %', r;
  end if;
  if (select draft from public.response_drafts
        where user_id = '00000000-0000-0000-0000-000000007d01') <> 'First words and more' then
    raise exception 'A conflicting save changed the stored draft';
  end if;

  -- Time is never handed back, and an unchanged save writes nothing.
  r := public.save_response_draft('draft-test-question', 'First words and more', 5, 2, false);
  if r->>'status' <> 'saved' or (r->>'rev')::int <> 2 or (r->>'elapsedSeconds')::int <> 60 then
    raise exception 'An unchanged save must keep the revision and the larger total: %', r;
  end if;

  -- Keeping both: the account's version becomes a copy and the save goes through.
  r := public.save_response_draft('draft-test-question', 'Laptop words', 70, 1, true);
  if r->>'status' <> 'saved' or (r->>'rev')::int <> 3 then
    raise exception 'Keeping a copy should save over the conflict: %', r;
  end if;
  if (select count(*) from public.response_draft_copies
        where user_id = '00000000-0000-0000-0000-000000007d01'
          and draft = 'First words and more') <> 1 then
    raise exception 'The set-aside version was not kept as a copy';
  end if;

  if public.keep_response_draft_copy('draft-test-question', 'Phone words', 5) is null then
    raise exception 'A non-empty copy should be kept';
  end if;
  if public.keep_response_draft_copy('draft-test-question', '', 5) is not null then
    raise exception 'An empty copy should keep nothing';
  end if;

  -- The copy limit is 20 per question. The 21st is refused, not dropped.
  for i in 1..18 loop
    perform public.keep_response_draft_copy('draft-test-question', 'Copy ' || i, 0);
  end loop;
  begin
    perform public.keep_response_draft_copy('draft-test-question', 'One too many', 0);
    raise exception 'A 21st copy should be refused';
  exception when sqlstate '22023' then null;
  end;

  -- A question the library does not hold cannot take a draft.
  begin
    perform public.save_response_draft('no-such-question', 'x', 0, 0, false);
    raise exception 'A draft for an unknown question should be refused';
  exception when sqlstate '22023' then null;
  end;

  -- Over the size limit is refused before anything is written.
  begin
    perform public.save_response_draft('draft-test-question', repeat('a', 200001), 0, 3, false);
    raise exception 'An over-long draft should be refused';
  exception when sqlstate '22023' then null;
  end;
end $$;

-- Student two sees none of student one's drafts or copies, and cannot touch them.
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-000000007d02","role":"authenticated"}', true);

do $$
declare
  edited integer;
  r jsonb;
begin
  if (select count(*) from public.response_drafts) <> 0 then
    raise exception 'Student two can read another student''s drafts';
  end if;
  if (select count(*) from public.response_draft_copies) <> 0 then
    raise exception 'Student two can read another student''s kept copies';
  end if;

  update public.response_drafts set draft = 'overwritten'
    where user_id = '00000000-0000-0000-0000-000000007d01';
  get diagnostics edited = row_count;
  if edited <> 0 then raise exception 'Student two can edit another student''s draft'; end if;

  delete from public.response_draft_copies
    where user_id = '00000000-0000-0000-0000-000000007d01';
  get diagnostics edited = row_count;
  if edited <> 0 then raise exception 'Student two can delete another student''s copy'; end if;

  begin
    insert into public.response_drafts (user_id, prompt_id, prompt_app_id, draft)
      values ('00000000-0000-0000-0000-000000007d01',
              '00000000-0000-0000-0000-000000007d14', 'draft-test-question', 'planted');
    raise exception 'Student two can insert a draft under another account';
  exception when insufficient_privilege then null;
  end;

  -- Their own first save starts at revision 1, unaffected by student one.
  r := public.save_response_draft('draft-test-question', 'Second student words', 0, 0, false);
  if r->>'status' <> 'saved' or (r->>'rev')::int <> 1 then
    raise exception 'Student two''s first save should start at revision 1: %', r;
  end if;
  if (select draft from public.response_drafts
        where user_id = '00000000-0000-0000-0000-000000007d01') <> 'Laptop words' then
    raise exception 'Student two''s save changed student one''s draft';
  end if;
end $$;

-- Without a session there is no account to save to.
select set_config('request.jwt.claims', '{}', true);
do $$
begin
  begin
    perform public.save_response_draft('draft-test-question', 'anonymous', 0, 0, false);
    raise exception 'A save with no session should be refused';
  exception when sqlstate '42501' then null;
  end;
end $$;

rollback;
