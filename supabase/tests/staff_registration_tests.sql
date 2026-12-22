begin;

insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data) values
  ('00000000-0000-0000-0000-000000006f01', 'staff_admin@example.test', now(), '{}'),
  ('00000000-0000-0000-0000-000000006f02', 'staff_teacher@example.test', now(), '{"role":"teacher"}'),
  ('00000000-0000-0000-0000-000000006f03', 'staff_school@example.test', now(), '{}'),
  ('00000000-0000-0000-0000-000000006f04', 'staff_unconfirmed@example.test', null, '{}'),
  ('00000000-0000-0000-0000-000000006f05', 'staff_colleague@example.test', now(), '{}');
update public.profiles set role = 'admin' where id = '00000000-0000-0000-0000-000000006f01';

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000006f04","role":"authenticated"}', true);
do $$
begin
  begin
    perform public.request_staff_registration('teacher', 'Unconfirmed');
    raise exception 'Unconfirmed accounts cannot request access';
  exception when insufficient_privilege then null;
  end;
end $$;

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000006f02","role":"authenticated"}', true);
do $$
declare
  v_first public.staff_registration_requests;
  v_second public.staff_registration_requests;
begin
  v_first := jsonb_populate_record(null::public.staff_registration_requests,
    public.request_staff_registration('teacher', 'Teacher applicant'));
  v_second := jsonb_populate_record(null::public.staff_registration_requests,
    public.request_staff_registration('teacher', 'Duplicate click'));
  if v_first is distinct from v_second or v_first.contact_email <> 'staff_teacher@example.test' then
    raise exception 'A retry must return the same pending request with its verified email';
  end if;
  if public.current_role() <> 'student' then
    raise exception 'Sign-up metadata and a pending request must not give staff access';
  end if;
  begin
    perform public.review_staff_registration(auth.uid(), 'teacher', true, v_first.requested_at);
    raise exception 'An applicant cannot approve a request';
  exception when insufficient_privilege then null;
  end;
  begin
    update public.staff_registration_requests set status = 'approved' where user_id = auth.uid();
    raise exception 'A direct write must be refused';
  exception when insufficient_privilege then null;
  end;
  raise notice 'PASS confirmed requester can submit and retry without changing privileges';
end $$;

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000006f99","role":"authenticated"}', true);
do $$
begin
  begin
    perform public.review_staff_registration(
      '00000000-0000-0000-0000-000000006f02', 'teacher', true, now()
    );
    raise exception 'A missing profile must never pass the admin check';
  exception when insufficient_privilege then null;
  end;
end $$;

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000006f03","role":"authenticated"}', true);
select public.request_staff_registration('school', 'School applicant', 'Staff test school', 'Sydney 2000', 'Principal', 'new');
do $$
begin
  if (select count(*) from public.staff_registration_requests) <> 1
      or exists (select 1 from public.staff_registration_requests where user_id <> auth.uid()) then
    raise exception 'Requesters may read only their own requests';
  end if;
  raise notice 'PASS request visibility is limited to the requester';
end $$;

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000006f01","role":"authenticated"}', true);
do $$
declare
  v_teacher public.staff_registration_requests;
  v_school public.staff_registration_requests;
begin
  select user_id, requested_at into strict v_teacher.user_id, v_teacher.requested_at
    from public.staff_registration_requests where kind = 'teacher';
  select user_id, requested_at into strict v_school.user_id, v_school.requested_at
    from public.staff_registration_requests where kind = 'school';
  perform public.review_staff_registration(v_teacher.user_id, 'teacher', true, v_teacher.requested_at);
  perform public.review_staff_registration(v_school.user_id, 'school', true, v_school.requested_at, null, 'Staff test school');
  if not exists (select 1 from public.profiles where id = v_teacher.user_id and role = 'teacher' and school_id is null)
     or not exists (
       select 1 from public.profiles p join public.schools s on s.id = p.school_id
       where p.id = v_school.user_id and p.role = 'teacher' and s.name = 'Staff test school'
     ) then raise exception 'Verified role or school assignment is missing';
  end if;
  begin
    perform public.review_staff_registration(v_school.user_id, 'school', true, v_school.requested_at, null, 'Staff test school');
    raise exception 'A reviewed request cannot be approved twice';
  exception when invalid_parameter_value then null;
  end;
  raise notice 'PASS administrators can approve teachers and create and attach a verified school';
end $$;

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000006f05","role":"authenticated"}', true);
select public.request_staff_registration('school', 'Colleague', 'Staff  TEST school', 'Sydney 2000', 'Teacher', 'new');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000006f01","role":"authenticated"}', true);
do $$
declare
  v_request public.staff_registration_requests;
begin
  select user_id, requested_at, school_name into strict v_request.user_id, v_request.requested_at, v_request.school_name
    from public.staff_registration_requests where status = 'pending';
  begin
    perform public.review_staff_registration(v_request.user_id, 'school', true, v_request.requested_at, null, v_request.school_name);
    raise exception 'Administrator must explicitly choose the existing school';
  exception when invalid_parameter_value then null;
  end;
  perform public.review_staff_registration(v_request.user_id, 'school', false, v_request.requested_at);
  if exists (select 1 from public.profiles where id = v_request.user_id and (school_id is not null or role <> 'student')) then
    raise exception 'Declined requests cannot grant access';
  end if;
  raise notice 'PASS duplicate school names require an explicit match and declines grant no access';
end $$;

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000006f05","role":"authenticated"}', true);
select public.request_staff_registration('school', 'Colleague', 'Staff test school', 'Sydney 2000', 'Teacher', 'join');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000006f01","role":"authenticated"}', true);
do $$
declare
  v_request public.staff_registration_requests;
  v_school_id uuid;
begin
  select id into strict v_school_id from public.schools where name = 'Staff test school';
  select user_id, requested_at, school_name into strict v_request.user_id, v_request.requested_at, v_request.school_name
    from public.staff_registration_requests where status = 'pending';
  perform public.review_staff_registration(v_request.user_id, 'school', true, v_request.requested_at, v_school_id);
  if not exists (select 1 from public.profiles where id = v_request.user_id and school_id = v_school_id) then
    raise exception 'An approved request to join must use the selected school';
  end if;
  raise notice 'PASS a declined request can be corrected and approved against an existing school';
end $$;

rollback;
