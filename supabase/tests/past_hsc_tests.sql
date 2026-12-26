-- Past HSC switch: hidden from everyone but an admin until switched on.
\set ON_ERROR_STOP on
begin;
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000a1', 'past-admin@example.com'),
  ('00000000-0000-0000-0000-0000000000a2', 'past-teacher@example.com');
update public.profiles set role = 'admin' where id = '00000000-0000-0000-0000-0000000000a1';
update public.profiles set role = 'teacher' where id = '00000000-0000-0000-0000-0000000000a2';

insert into public.courses (id, name, status) values ('10000000-0000-0000-0000-0000000000b1', 'Past switch', 'approved');
insert into public.topics (id, course_id, name) values ('10000000-0000-0000-0000-0000000000b2', '10000000-0000-0000-0000-0000000000b1', 't');
insert into public.sub_topics (id, topic_id, name) values ('10000000-0000-0000-0000-0000000000b3', '10000000-0000-0000-0000-0000000000b2', 's');
insert into public.dot_points (id, sub_topic_id, description) values ('10000000-0000-0000-0000-0000000000b4', '10000000-0000-0000-0000-0000000000b3', 'd');
insert into public.prompts (id, dot_point_id, question, status, is_past_hsc) values
  ('10000000-0000-0000-0000-0000000000b5', '10000000-0000-0000-0000-0000000000b4', 'past', 'approved', true),
  ('10000000-0000-0000-0000-0000000000b6', '10000000-0000-0000-0000-0000000000b4', 'own', 'approved', false);
insert into public.sample_answers (prompt_id, band, mark, answer, status) values
  ('10000000-0000-0000-0000-0000000000b5', 1, 1, 'past answer', 'approved'),
  ('10000000-0000-0000-0000-0000000000b6', 1, 1, 'own answer', 'approved');

create function pg_temp.visible(uid text, want int, label text) returns void language plpgsql as $$
declare p int; a int;
begin
  perform set_config('request.jwt.claim.sub', uid, true);
  perform set_config('request.jwt.claims', case when uid = '' then '' else json_build_object('sub', uid)::text end, true);
  select count(*) into p from public.prompts where dot_point_id = '10000000-0000-0000-0000-0000000000b4';
  select count(*) into a from public.sample_answers where prompt_id in
    ('10000000-0000-0000-0000-0000000000b5', '10000000-0000-0000-0000-0000000000b6');
  if p <> want or a <> want then
    raise exception '% sees % questions and % answers, expected %', label, p, a, want;
  end if;
end $$;

set local role anon;
select pg_temp.visible('', 1, 'signed out');
set local role authenticated;
select pg_temp.visible('00000000-0000-0000-0000-0000000000a2', 1, 'teacher');
select pg_temp.visible('00000000-0000-0000-0000-0000000000a1', 2, 'admin');
reset role;
update public.content_settings set show_past_hsc = true;
set local role anon;
select pg_temp.visible('', 2, 'signed out, switched on');
reset role;
rollback;
