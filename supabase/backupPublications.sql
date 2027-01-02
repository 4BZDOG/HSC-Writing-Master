-- psql -XqAt -v ON_ERROR_STOP=1 -f supabase/backupPublications.sql
-- One snapshot, one JSON document. The test includes this query in its own
-- transaction and captures its result without printing any curriculum.
\if :{?publication_backup_test}
\else
begin read only;
set local statement_timeout = '90s';
\endif

-- This runs as the database operator. Apply the visibility checks explicitly
-- at every level, and project only editable curriculum fields. In particular,
-- a parent needed to place a child is not itself an edit.
with admins as (
  select id from public.profiles where role = 'admin'
), courses as (
  select id, coalesce(legacy_id, id::text) as key
  from public.courses where status = 'approved'
), topics as (
  select t.* from public.topics t join courses c on c.id = t.course_id
  where t.status = 'approved' and (t.created_by is null or t.created_by in (select id from admins))
), subs as (
  select s.* from public.sub_topics s join topics t on t.id = s.topic_id
  where s.status = 'approved' and (s.created_by is null or s.created_by in (select id from admins))
), points as (
  select d.* from public.dot_points d join subs s on s.id = d.sub_topic_id
  where d.status = 'approved' and (d.created_by is null or d.created_by in (select id from admins))
), questions as (
  select p.*, coalesce(p.legacy_id, p.id::text) as key
  from public.prompts p join points d on d.id = p.dot_point_id
  where p.status = 'approved' and not p.is_past_hsc
    and (p.created_by is null or p.created_by in (select id from admins))
), samples as (
  select a.* from public.sample_answers a join questions p on p.id = a.prompt_id
  where a.admin_published and a.status = 'approved'
    and not a.student_copy and not a.derived_from_student and a.source <> 'USER'
    and (a.created_by is null or a.created_by in (select id from admins))
), answers_by_prompt as (
  select prompt_id, jsonb_agg(jsonb_build_object(
    'id', coalesce(legacy_id, id::text), 'adminPublished', true, 'band', band,
    'mark', mark, 'answer', answer, 'source', source, 'feedback', feedback,
    'quickTip', quick_tip, 'prescribedText', prescribed_text
  ) order by band, coalesce(legacy_id, id::text), id) as items
  from samples where source = 'AI' group by prompt_id
), prompts_by_point as (
  select p.dot_point_id, jsonb_agg(
    jsonb_build_object('id', p.key, 'adminPublished', p.admin_published,
                       'sampleAnswers', coalesce(a.items, '[]')) ||
    case when p.admin_published then jsonb_build_object(
      'question', p.question, 'totalMarks', p.total_marks, 'verb', p.verb,
      'scenario', p.scenario, 'markingCriteria', p.marking_criteria,
      'linkedOutcomes', p.linked_outcomes, 'relatedTopics', p.related_topics,
      'prerequisiteKnowledge', p.prerequisite_knowledge, 'markerNotes', p.marker_notes,
      'commonStudentErrors', p.common_student_errors, 'keywords', p.keywords
    ) || case
      -- Storage paths and external URLs may carry private object names or
      -- access tokens. Only a checked-in relative image can travel with Git.
      when p.scenario_image_path is null and
           p.scenario_image_src ~* '^courseData/images/([a-zA-Z0-9_-]+/)*[a-zA-Z0-9_.-]+[.](png|jpg|jpeg|webp|gif)$'
      then jsonb_build_object('scenarioImage', jsonb_build_object(
        'id', p.key, 'src', p.scenario_image_src, 'alt', p.scenario_image_alt,
        'updatedAt', coalesce(floor(extract(epoch from p.scenario_image_updated_at) * 1000), 0)))
      when p.scenario_image_src is not null or p.scenario_image_path is not null
      then '{"unexportableImage":true}'::jsonb
      else '{}'::jsonb end
    else '{}'::jsonb end order by p.key, p.id) as items
  from questions p left join answers_by_prompt a on a.prompt_id = p.id
  where p.admin_published or a.items is not null group by p.dot_point_id
), points_by_sub as (
  select d.sub_topic_id, jsonb_agg(
    jsonb_build_object('id', coalesce(d.legacy_id, d.id::text), 'adminPublished', d.admin_published,
                       'prompts', coalesce(p.items, '[]')) ||
    case when d.admin_published then jsonb_build_object(
      'description', d.description, 'focusAreas', d.focus_areas
    ) else '{}'::jsonb end order by d.position, d.id) as items
  from points d left join prompts_by_point p on p.dot_point_id = d.id
  where d.admin_published or p.items is not null group by d.sub_topic_id
), subs_by_topic as (
  select s.topic_id, jsonb_agg(
    jsonb_build_object('id', coalesce(s.legacy_id, s.id::text), 'adminPublished', s.admin_published,
                       'dotPoints', coalesce(d.items, '[]')) ||
    case when s.admin_published then jsonb_build_object('name', s.name)
    else '{}'::jsonb end order by s.position, s.id) as items
  from subs s left join points_by_sub d on d.sub_topic_id = s.id
  where s.admin_published or d.items is not null group by s.topic_id
), topics_by_course as (
  select t.course_id, jsonb_agg(
    jsonb_build_object('id', coalesce(t.legacy_id, t.id::text), 'adminPublished', t.admin_published,
                       'subTopics', coalesce(s.items, '[]')) ||
    case when t.admin_published then jsonb_build_object(
      'name', t.name, 'year', coalesce(t.year, 'year12'),
      'performanceBandDescriptors', coalesce((
        select jsonb_agg(jsonb_build_object(
          'band', b->'band', 'label', b->>'label', 'shortLabel', b->>'shortLabel',
          'description', b->>'description'
        ) order by ord) from jsonb_array_elements(t.band_descriptors) with ordinality f(b,ord)
      ), '[]')
    ) else '{}'::jsonb end order by t.position, t.id) as items
  from topics t left join subs_by_topic s on s.topic_id = t.id
  where t.admin_published or s.items is not null group by t.course_id
), history as (
  -- Never send the undo data or publication labels to Git. A reverted change
  -- needs manual review only if no publication still covers the same item.
  select c.key as course, change->>'kind' as kind, change->>'id' as item,
         change->>'action' as action, b.reverted_at
  from public.audit_publications b join courses c on c.id = b.course_id
  cross join lateral jsonb_array_elements(b.changes) change
), reverted as (
  select distinct on (course,kind,item) course,kind,item,action,reverted_at
  from history order by course,kind,item,reverted_at desc nulls first
)
select jsonb_strip_nulls(jsonb_build_object(
  'courses', coalesce((
    select jsonb_agg(jsonb_build_object('id', c.key, 'topics', t.items) order by c.key, c.id)
    from courses c join topics_by_course t on t.course_id = c.id
  ), '[]'),
  'excludedExemplars', (select count(*) from samples where source = 'HSC_EXEMPLAR'),
  'rollbacks', coalesce((
    select jsonb_agg(jsonb_build_object('courseId', course, 'kind', kind, 'id', item, 'action', action)
                     order by course,kind,item)
    from reverted where reverted_at is not null
  ), '[]')
)) as publication_snapshot
\if :{?publication_backup_test}
\gset
\else
\g
commit;
\endif
