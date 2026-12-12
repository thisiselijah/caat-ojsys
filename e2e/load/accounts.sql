-- Test students for rush.mjs, on a test server (never the real one): S26000001 … S26000100,
-- with the password of an existing student (set it first), in the course of the assignment.
--   psql … -v from=S11000001 -v course=1 -f accounts.sql
begin;
insert into users (account, password, identity)
  select format('S26%s', lpad(i::text, 6, '0')), u.password, 'student'
  from users u, generate_series(1, 100) i where u.account = :'from'
  on conflict do nothing;
insert into course_members (course_id, user_id)
  select :course, id from users where account like 'S26%' on conflict do nothing;
commit;
-- Afterwards: delete from submissions where user_id in (select id from users where account like 'S26%');
--             delete from users where account like 'S26%';
