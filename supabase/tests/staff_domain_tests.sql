begin;

-- A teacher or school approval needs an email domain on the sign-up allowlist, when the
-- allowlist is set. The refusal must name the domain and where to add it, so a private
-- school on its own domain is not a dead end.

insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data) values
  ('00000000-0000-0000-0000-000000006a01', 'domain_admin@example.test', now(), '{}'),
  ('00000000-0000-0000-0000-000000006a02', 'domain_staff@education.nsw.gov.au', now(), '{}'),
  ('00000000-0000-0000-0000-000000006a03', 'domain_sub@sub.education.nsw.gov.au', now(), '{}'),
  ('00000000-0000-0000-0000-000000006a04', 'domain_lookalike@noteducation.nsw.gov.au', now(), '{}'),
  ('00000000-0000-0000-0000-000000006a05', 'domain_private@stjohns.example.edu.au', now(), '{}');
update public.profiles set role = 'admin' where id = '00000000-0000-0000-0000-000000006a01';

set local role authenticated;

-- The administrator sets the allowlist through the same RPC the admin panel uses.
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000006a01","role":"authenticated"}', true);
select public.set_signup_settings(true, array['education.nsw.gov.au'], null);

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000006a02","role":"authenticated"}', true);
select public.request_staff_registration('teacher', 'Education applicant');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000006a03","role":"authenticated"}', true);
select public.request_staff_registration('teacher', 'Sub-domain applicant');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000006a04","role":"authenticated"}', true);
select public.request_staff_registration('teacher', 'Lookalike applicant');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000006a05","role":"authenticated"}', true);
select public.request_staff_registration('school', 'Private applicant', 'St John Test College', 'Parramatta 2150', 'Principal', 'new');

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000006a01","role":"authenticated"}', true);
do $$
declare
  v_at timestamptz;
begin
  select requested_at into strict v_at from public.staff_registration_requests
    where user_id = '00000000-0000-0000-0000-000000006a02' and kind = 'teacher';
  perform public.review_staff_registration('00000000-0000-0000-0000-000000006a02', 'teacher', true, v_at);
  select requested_at into strict v_at from public.staff_registration_requests
    where user_id = '00000000-0000-0000-0000-000000006a03' and kind = 'teacher';
  perform public.review_staff_registration('00000000-0000-0000-0000-000000006a03', 'teacher', true, v_at);
  if not exists (select 1 from public.profiles where id = '00000000-0000-0000-0000-000000006a02' and role = 'teacher')
     or not exists (select 1 from public.profiles where id = '00000000-0000-0000-0000-000000006a03' and role = 'teacher') then
    raise exception 'A listed domain and its sub-domain must be approved';
  end if;
  raise notice 'PASS a listed domain and its sub-domain can be approved';
end $$;

do $$
declare
  v_at timestamptz;
begin
  select requested_at into strict v_at from public.staff_registration_requests
    where user_id = '00000000-0000-0000-0000-000000006a04' and kind = 'teacher';
  begin
    perform public.review_staff_registration('00000000-0000-0000-0000-000000006a04', 'teacher', true, v_at);
    raise exception 'A lookalike domain was approved';
  exception when invalid_parameter_value then
    if sqlerrm not like '%noteducation.nsw.gov.au is not on the sign-up allowlist%Sign-up limits%' then
      raise exception 'The refusal does not name the domain and where to add it: %', sqlerrm;
    end if;
  end;
  if exists (select 1 from public.profiles where id = '00000000-0000-0000-0000-000000006a04' and role <> 'student') then
    raise exception 'A refused approval must not change the role';
  end if;
  raise notice 'PASS a lookalike domain is refused, and the refusal names the domain and the setting';
end $$;

do $$
declare
  v_at timestamptz;
begin
  select requested_at into strict v_at from public.staff_registration_requests
    where user_id = '00000000-0000-0000-0000-000000006a05' and kind = 'school';
  begin
    perform public.review_staff_registration('00000000-0000-0000-0000-000000006a05', 'school', true, v_at, null, 'St John Test College');
    raise exception 'A private school domain was approved while it is not on the allowlist';
  exception when invalid_parameter_value then
    if sqlerrm not like '%stjohns.example.edu.au is not on the sign-up allowlist%' then
      raise exception 'The refusal does not name the private domain: %', sqlerrm;
    end if;
  end;
  raise notice 'PASS a private school domain is refused until the administrator adds it';
end $$;

-- The administrator adds the private domain through the admin panel's RPC, then approves.
select public.set_signup_settings(true, array['education.nsw.gov.au', 'stjohns.example.edu.au'], null);
do $$
declare
  v_at timestamptz;
begin
  select requested_at into strict v_at from public.staff_registration_requests
    where user_id = '00000000-0000-0000-0000-000000006a05' and kind = 'school';
  perform public.review_staff_registration('00000000-0000-0000-0000-000000006a05', 'school', true, v_at, null, 'St John Test College');
  if not exists (
    select 1 from public.profiles p join public.schools s on s.id = p.school_id
    where p.id = '00000000-0000-0000-0000-000000006a05' and s.name = 'St John Test College'
  ) then
    raise exception 'Adding the domain must let the school approval through';
  end if;
  raise notice 'PASS adding the domain to the allowlist lets the school approval through';
end $$;

-- An empty allowlist means any domain, so the check does nothing by default.
select public.set_signup_settings(true, '{}'::text[], null);
do $$
declare
  v_at timestamptz;
begin
  select requested_at into strict v_at from public.staff_registration_requests
    where user_id = '00000000-0000-0000-0000-000000006a04' and kind = 'teacher';
  perform public.review_staff_registration('00000000-0000-0000-0000-000000006a04', 'teacher', true, v_at);
  if not exists (select 1 from public.profiles where id = '00000000-0000-0000-0000-000000006a04' and role = 'teacher') then
    raise exception 'With no allowlist set, any domain must be approvable';
  end if;
  raise notice 'PASS an empty allowlist approves any domain, as before';
end $$;

rollback;
