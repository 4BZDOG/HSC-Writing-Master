-- The workflow uses an operator connection, so this test intentionally runs
-- without RLS filtering out private rows on the query's behalf.
\set ON_ERROR_STOP on
begin;
insert into public.courses (legacy_id,name,status)
values ('backup-course','omit: course name','approved'), ('backup-draft','omit: private','private');

insert into public.topics (course_id,legacy_id,name,admin_published,status,band_descriptors)
select id, legacy_id || '-t', case when status = 'approved' then 'Topic' else 'omit: hidden parent' end,
       true, 'approved', '[{"band":4,"label":"Band","shortLabel":"B","description":"Descriptor","other":"omit: extra key"}]'
from public.courses where legacy_id in ('backup-course','backup-draft');

insert into public.sub_topics (topic_id,legacy_id,name,status)
select id, 'backup-st', 'omit: ancestor', 'approved' from public.topics where legacy_id = 'backup-course-t';

insert into public.dot_points (sub_topic_id,legacy_id,description,status,admin_published,focus_areas)
select id, 'backup-d', 'Point', 'approved', true, array['Focus'] from public.sub_topics where legacy_id = 'backup-st';

insert into public.prompts (dot_point_id,legacy_id,question,verb,total_marks,marking_criteria,keywords,
  status,admin_published,is_past_hsc,scenario_image_src,scenario_image_path,scenario_image_alt)
select d.id, p.key, p.stem, 'EXPLAIN', 4, 'Guide', array['term'], p.status::content_status,
       p.published, p.past, p.src, p.path, p.alt
from public.dot_points d cross join (values
  ('backup-p1','Explain it.','approved',true,false,'courseData/images/map.png',null,'Map'),
  ('backup-p2','Describe it.','approved',true,false,'https://example.org/?token=omit:signature','omit: object','omit: alt'),
  ('backup-p3','omit: unchanged question','approved',false,false,null,null,null),
  ('backup-p4','omit: private','private',true,false,null,null,null),
  ('backup-p5','omit: archived','archived',true,false,null,null,null),
  ('backup-p6','omit: paper','approved',true,true,null,null,null)
) p(key,stem,status,published,past,src,path,alt) where d.legacy_id = 'backup-d';

insert into public.sample_answers (prompt_id,legacy_id,answer,source,status,band,mark,
                                  admin_published,student_copy,derived_from_student)
select p.id, a.key, a.prose, a.source::answer_source, a.status::content_status, 3, 2, a.published, a.copy, a.derived
from public.prompts p join (values
  ('backup-p1','a1','Model','AI','approved',true,false,false),
  ('backup-p1','a2','omit: copy','AI','approved',true,true,false),
  ('backup-p1','a3','omit: rewrite','AI','approved',true,false,true),
  ('backup-p1','a4','omit: personal','USER','approved',true,false,false),
  ('backup-p1','a5','omit: exemplar','HSC_EXEMPLAR','approved',true,false,false),
  ('backup-p1','a6','omit: not published','AI','approved',false,false,false),
  ('backup-p1','a7','omit: pending','AI','pending',true,false,false),
  ('backup-p3','a8','Only the sample changed','AI','approved',true,false,false),
  ('backup-p4','a9','omit: private question','AI','approved',true,false,false),
  ('backup-p6','a10','omit: paper sample','AI','approved',true,false,false)
) a(parent,key,prose,source,status,published,copy,derived) on p.legacy_id = a.parent;

insert into public.audit_publications (course_id,changes,undo,reverted_at)
select id,'[{"kind":"prompt","id":"backup-p5","action":"insert","label":"omit: history"},
            {"kind":"prompt","id":"backup-p1","action":"update"}]', '["omit: old content"]',now()
from public.courses where legacy_id = 'backup-course';
insert into public.audit_publications (course_id,changes,undo)
select id,'[{"kind":"prompt","id":"backup-p1","action":"insert"}]','[]'
from public.courses where legacy_id = 'backup-course';

\set publication_backup_test true
\ir ../backupPublications.sql
select set_config('test.backup_snapshot', :'publication_snapshot', true) is not null as captured \gset
do $$
declare
  snapshot jsonb := current_setting('test.backup_snapshot')::jsonb;
  topic jsonb := snapshot#>'{courses,0,topics,0}';
  point jsonb := topic#>'{subTopics,0,dotPoints,0}';
  questions jsonb := point->'prompts';
begin
  if snapshot::text like '%omit:%' or jsonb_array_length(snapshot->'courses') is distinct from 1
     or snapshot->>'excludedExemplars' is distinct from '1' then
    raise exception 'Unsafe publication backup or incorrect exemplar count';
  end if;
  if topic->>'year' is distinct from 'year12'
     or topic#>>'{performanceBandDescriptors,0,description}' is distinct from 'Descriptor'
     or topic#>>'{subTopics,0,adminPublished}' is distinct from 'false'
     or point->'focusAreas' is distinct from '["Focus"]'::jsonb
     or jsonb_array_length(questions) is distinct from 3
     or questions#>>'{0,markingCriteria}' is distinct from 'Guide'
     or questions#>>'{0,scenarioImage,src}' is distinct from 'courseData/images/map.png'
     or questions#>>'{0,sampleAnswers,0,answer}' is distinct from 'Model'
     or questions#>>'{1,unexportableImage}' is distinct from 'true'
     or questions#>>'{2,adminPublished}' is distinct from 'false'
     or questions#>>'{2,sampleAnswers,0,answer}' is distinct from 'Only the sample changed' then
    raise exception 'Missing changes or incorrect parent paths in publication backup';
  end if;
  if snapshot->'rollbacks' is distinct from
     '[{"courseId":"backup-course","kind":"prompt","id":"backup-p5","action":"insert"}]'::jsonb then
    raise exception 'Incorrect rollback report';
  end if;
  raise notice 'PASS Studio backup includes only approved curriculum edits and safe rollback identifiers';
end $$;
rollback;
