-- Run with the CI Supabase shim. Exercise the real RPC and ordinary reader RLS
-- inside a transaction so neither the fixtures nor publication history persist.
\set ON_ERROR_STOP on
begin;
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-00000000ac01', 'publish-admin@example.com'),
  ('00000000-0000-0000-0000-00000000ac02', 'publish-teacher@example.com'),
  ('00000000-0000-0000-0000-00000000ac03', 'publish-student@example.com');
update public.profiles set role = 'admin' where id = '00000000-0000-0000-0000-00000000ac01';
update public.profiles set role = 'teacher' where id = '00000000-0000-0000-0000-00000000ac02';

insert into public.courses (id, legacy_id, name, status) values
  ('00000000-0000-0000-0000-00000000ac10', 'pub-course', 'Publishing', 'approved');
insert into public.topics (id, course_id, legacy_id, name, status) values
  ('00000000-0000-0000-0000-00000000ac11', '00000000-0000-0000-0000-00000000ac10', 'pub-t', 'Topic', 'approved');
insert into public.sub_topics (id, topic_id, legacy_id, name, status) values
  ('00000000-0000-0000-0000-00000000ac12', '00000000-0000-0000-0000-00000000ac11', 'pub-s', 'Subtopic', 'approved');
insert into public.dot_points (id, sub_topic_id, legacy_id, description, status) values
  ('00000000-0000-0000-0000-00000000ac13', '00000000-0000-0000-0000-00000000ac12', 'pub-d', 'Point', 'approved'),
  ('00000000-0000-0000-0000-00000000ac14', '00000000-0000-0000-0000-00000000ac12', 'pub-other', 'Other', 'approved');
insert into public.prompts (id, dot_point_id, legacy_id, question, total_marks, verb, status, is_past_hsc, created_by, updated_at) values
  ('00000000-0000-0000-0000-00000000ac15', '00000000-0000-0000-0000-00000000ac13',
   'pub-q', 'Original text', 4, 'EXPLAIN', 'approved', false, null, '2025-01-01 00:00:00Z'),
  ('00000000-0000-0000-0000-00000000ac16', '00000000-0000-0000-0000-00000000ac13',
   'pub-paper', 'Past paper', 4, 'EXPLAIN', 'approved', true, null, now()),
  ('00000000-0000-0000-0000-00000000ac17', '00000000-0000-0000-0000-00000000ac13',
   'pub-private', 'Student draft', 4, 'EXPLAIN', 'private', false, '00000000-0000-0000-0000-00000000ac03', now());
insert into public.sample_answers (id, prompt_id, legacy_id, answer, mark, band, status, updated_at) values
  ('00000000-0000-0000-0000-00000000ac18', '00000000-0000-0000-0000-00000000ac15',
   'pub-a', 'Original example', 1, 1, 'approved', '2025-01-02 00:00:00Z');
insert into public.responses (prompt_id, user_id, draft) values
  ('00000000-0000-0000-0000-00000000ac15', '00000000-0000-0000-0000-00000000ac03', 'My answer');

create function pg_temp.sign_in(suffix text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('role','authenticated','sub','00000000-0000-0000-0000-00000000ac' || suffix)::text, true);
end $$;

create function pg_temp.reject_preview(payload jsonb, expected text) returns void language plpgsql as $$
begin
  begin
    perform public.admin_publish_course('preview','pub-course',payload);
  exception when raise_exception then
    if sqlerrm not ilike expected || '%' then raise; end if;
    return;
  end;
  raise exception 'Expected rejection beginning with %', expected;
end $$;

set local role authenticated;
do $$
declare
  payload jsonb := '[
    {"id":"pub-t","name":"Topic","subTopics":[
      {"id":"pub-s","name":"Subtopic","dotPoints":[
        {"id":"pub-d","description":"Point","prompts":[
          {"id":"pub-q","studioBaseline":"2025-01-01T10:00:00+10:00","question":"Explain it.","totalMarks":4,"verb":"EXPLAIN",
           "markingCriteria":"New guide","keywords":["one","two"],"sampleAnswers":[
            {"id":"pub-a","studioBaseline":"2025-01-02T00:00:00.000000Z","answer":"New example","mark":1,"band":1,"source":"AI"}
          ]}
        ]}
      ]}
    ]},
    {"id":"pub-t2","name":"New topic","subTopics":[
      {"id":"pub-s2","name":"New subtopic","dotPoints":[
        {"id":"pub-d2","description":"New point","focusAreas":["Growth"],"prompts":[
          {"id":"pub-q2","studioBaseline":null,"question":"Explain growth.","totalMarks":4,"verb":"EXPLAIN",
           "markingCriteria":"Explain the link.","sampleAnswers":[
            {"id":"pub-a2","answer":"A link.","mark":1,"band":1,"source":"AI"}
          ]}
        ]}
      ]}
    ]}
  ]';
  qpath text[] := '{0,subTopics,0,dotPoints,0,prompts,0}';
  result jsonb;
  token text;
  batch uuid;
  added uuid;
  rev bigint;
  actor text;
  action text;
begin
  if has_function_privilege('anon', 'public.admin_publish_course(text,text,jsonb,text,uuid)', 'EXECUTE')
     or has_table_privilege('authenticated','public.audit_publications','SELECT,INSERT,UPDATE,DELETE') then
    raise exception 'Publication RPC or raw history is exposed';
  end if;
  foreach actor in array array['02','03'] loop
    perform pg_temp.sign_in(actor);
    foreach action in array array['preview','publish','history','rollback'] loop
      begin
        perform public.admin_publish_course(action,'pub-course',payload);
        raise exception '% allowed for %',action,actor;
      exception when insufficient_privilege then null;
      end;
    end loop;
  end loop;

  perform pg_temp.sign_in('01');
  -- This unrelated edit advances the library revision without making the
  -- exported question or sample stale.
  update public.dot_points set description = 'Unrelated point edit' where legacy_id = 'pub-other';
  rev := public.curriculum_revision();
  result := public.admin_publish_course('preview','pub-course',payload);
  token := result->>'token';
  if result->'baselineConflicts' <> '[]'::jsonb or nullif(token,'') is null or jsonb_array_length(result->'changes') is distinct from 7
     or (result->>'revision')::bigint is distinct from rev
     or not (result->'changes' @> '[{"id":"pub-q","fields":[
       {"field":"question","before":"Original text","after":"Explain it."},
       {"field":"marking_criteria","before":null,"after":"New guide"}
     ]}]'::jsonb)
     or public.curriculum_revision() <> rev
     or exists (select from public.topics where legacy_id = 'pub-t2') then
    raise exception 'Expected two edits and five insertions without writing anything: %', result;
  end if;

  result := public.admin_publish_course('preview','pub-course',
    jsonb_set(payload,qpath || '{sampleAnswers,0,studioBaseline}','null'));
  if result->'baselineConflicts' <> '[{"id":"pub-a","label":"New example","kind":"sampleAnswer","reason":"unverified"}]'::jsonb then
    raise exception 'Existing sample with no baseline must require review';
  end if;

  perform pg_temp.reject_preview(payload || payload, 'Missing or duplicate item ID');
  perform pg_temp.reject_preview(jsonb_set(payload,'{0,subTopics,0,dotPoints,0,id}','"pub-other"'), 'Wrong parent');
  perform pg_temp.reject_preview(jsonb_set(payload,qpath || '{id}','"pub-paper"'), 'Past papers');
  perform pg_temp.reject_preview(jsonb_set(payload,qpath || '{id}','"pub-private"'), 'Wrong parent');
  perform pg_temp.reject_preview(jsonb_set(payload,qpath || '{sampleAnswers,0,source}','"USER"'), 'Student answers');
  perform pg_temp.reject_preview(jsonb_set(payload,qpath || '{userDraft}','"Private draft"'), 'Past papers');

  perform pg_temp.reject_preview(jsonb_set(payload,qpath || '{sampleAnswers,0,mark}','5'), 'Sample mark exceeds');
  -- A different writer has changed the question since preview. No partial
  -- writes, history or new syllabus structures may survive a stale publish.
  update public.prompts set question = 'Concurrent edit' where legacy_id = 'pub-q';
  begin
    perform public.admin_publish_course('publish','pub-course',payload,token);
    raise sqlstate 'P0004' using message = 'Stale publish was accepted';
  exception when raise_exception then
    if sqlerrm not ilike 'Stale preview%' then raise; end if;
  end;
  if exists (select from public.topics where legacy_id = 'pub-t2')
     or not exists (select from public.prompts where legacy_id = 'pub-q' and question = 'Concurrent edit')
     or public.admin_publish_course('history','pub-course')->'batches' is distinct from '[]'::jsonb then
    raise exception 'Failed publish changed the library or history';
  end if;

  result := public.admin_publish_course('preview','pub-course',payload);
  if result->'baselineConflicts' <> '[{"id":"pub-q","label":"Explain it.","kind":"prompt","reason":"changed"}]'::jsonb
     or (result->>'revision')::bigint <= rev
     or not (result->'changes' @> '[{"id":"pub-q","fields":[{"field":"question","before":"Concurrent edit","after":"Explain it."}]}]'::jsonb) then
    raise exception 'Preview after a library change did not report the current revision and wording';
  end if;
  token := result->>'token';
  rev := public.curriculum_revision();
  result := public.admin_publish_course('publish','pub-course',payload,token);
  batch := (result->>'batchId')::uuid;
  if batch is null or result->>'verified' is distinct from 'true' or public.curriculum_revision() <= rev
     or not (result->'rowVersions' ?& array['pub-q','pub-a','pub-q2','pub-a2'])
     or public.admin_publish_course('history','pub-course')#>>'{batches,0,batchId}' is distinct from batch::text then
    raise exception 'Publication did not verify and record its batch: %',result;
  end if;
  if (select count(*) from public.prompts where legacy_id = 'pub-q') <> 1
     or not exists (select from public.prompts where id = '00000000-0000-0000-0000-00000000ac15'
       and question = 'Explain it.' and marking_criteria = 'New guide' and keywords = array['one','two']
       and admin_published and status = 'approved')
     or not exists (select from public.sample_answers where id = '00000000-0000-0000-0000-00000000ac18'
       and answer = 'New example' and admin_published and status = 'approved') then
    raise exception 'Question, guide or sample did not update in place';
  end if;

  perform pg_temp.sign_in('03');
  select p.id into strict added from public.prompts p
    join public.dot_points d on d.id = p.dot_point_id
    join public.sub_topics s on s.id = d.sub_topic_id
    join public.topics t on t.id = s.topic_id
    join public.sample_answers a on a.prompt_id = p.id
    where p.legacy_id = 'pub-q2' and a.answer = 'A link.' and d.focus_areas = array['Growth']
      and t.course_id = '00000000-0000-0000-0000-00000000ac10';
  if exists (select from public.prompts where legacy_id = 'pub-paper')
     or (select count(*) from public.prompts where legacy_id = 'pub-q' and question = 'Explain it.') <> 1 then
    raise exception 'Student cannot see shared edits or can see a hidden paper';
  end if;

  perform pg_temp.sign_in('01');
  -- Rollback cannot silently overwrite later edits. Use a subtransaction so
  -- the conflicting edit is discarded before testing a successful rollback.
  begin
    update public.sample_answers set answer = 'Later revision' where legacy_id = 'pub-a';
    perform public.admin_publish_course('rollback','pub-course',p_batch_id => batch);
    raise sqlstate 'P0004' using message = 'Rollback ignored a later edit';
  exception when raise_exception then
    if sqlerrm not ilike 'Content has changed%' then raise; end if;
  end;
  result := public.admin_publish_course('rollback','pub-course',p_batch_id => batch);
  if result->>'verified' is distinct from 'true'
     or not exists (select from public.prompts where legacy_id = 'pub-q' and question = 'Concurrent edit'
       and marking_criteria is null and not admin_published)
     or not exists (select from public.sample_answers where legacy_id = 'pub-a' and answer = 'Original example')
     or not exists (select from public.prompts where id = added and status = 'archived' and admin_published)
     or not exists (select from public.prompts where legacy_id = 'pub-private' and question = 'Student draft')
     or public.admin_publish_course('history','pub-course')->'batches' is distinct from '[]'::jsonb then
    raise exception 'Rollback failed to restore prior content or archive new rows: %',result;
  end if;
  perform pg_temp.sign_in('03');
  if exists (select from public.prompts where id = added)
     or not exists (select from public.responses where prompt_id = '00000000-0000-0000-0000-00000000ac15'
       and draft = 'My answer') then
    raise exception 'Rollback left an insertion visible or lost student work';
  end if;

  perform pg_temp.sign_in('01');
  token := public.admin_publish_course('preview','pub-course',payload)->>'token';
  perform public.admin_publish_course('publish','pub-course',payload,token);
  if (select count(*) from public.prompts where legacy_id = 'pub-q2') <> 1
     or not exists (select from public.prompts where id = added and status = 'approved') then
    raise exception 'Republishing after rollback must preserve existing UUIDs';
  end if;
end $$;
rollback;
