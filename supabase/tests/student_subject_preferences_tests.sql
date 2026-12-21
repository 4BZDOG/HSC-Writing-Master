-- Signed-in students can store their own choices without reading or editing another account's.
begin;

insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-000000006e01', 'subjects_one@example.test',
   '{"username":"subjects_one","display_name":"Subjects One"}'),
  ('00000000-0000-0000-0000-000000006e02', 'subjects_two@example.test',
   '{"username":"subjects_two","display_name":"Subjects Two"}');

insert into public.student_subject_preferences values
  ('00000000-0000-0000-0000-000000006e02', array['chemistry'], 'chemistry');

select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-000000006e01","role":"authenticated"}', true);
set local role authenticated;

insert into public.student_subject_preferences values
  ('00000000-0000-0000-0000-000000006e01', array['biology'], 'biology');

update public.student_subject_preferences
  set course_ids = array['biology', 'physics']
  where user_id = '00000000-0000-0000-0000-000000006e01';

do $$
declare
  edited integer;
begin
  if (select count(*) from public.student_subject_preferences) <> 1 then
    raise exception 'Student should see only their own subjects';
  end if;

  update public.student_subject_preferences set course_ids = '{}', primary_course_id = null
    where user_id = '00000000-0000-0000-0000-000000006e02';
  get diagnostics edited = row_count;
  if edited <> 0 then raise exception 'Student can edit another profile'; end if;

  begin
    insert into public.student_subject_preferences values
      ('00000000-0000-0000-0000-000000006e02', array['biology'], 'biology');
    raise exception 'Student can insert another profile';
  exception when insufficient_privilege then null;
  end;

  if (select course_ids from public.student_subject_preferences) <>
    array['biology', 'physics'] then raise exception 'Own subjects failed to update'; end if;
end $$;

rollback;
