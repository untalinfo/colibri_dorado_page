begin;
select plan(52);

-- Helper for calls: sub(email, ip, limit)
create function pg_temp.sub(p_email text, p_ip text default 'ip-default', p_limit int default 100)
returns text language sql as $$
  select subscribe_alert(p_email, '2026-12-01', p_ip, p_limit) ->> 'result';
$$;

-- Schema: unsubscribe is a hard delete, so there is no status/unsubscribed_at
select has_table('public', 'alert_subscribers', 'alert_subscribers exists');
select has_table('public', 'alert_subscribe_attempts', 'alert_subscribe_attempts exists');
select hasnt_column('public', 'alert_subscribers', 'status', 'no status column (unsubscribe deletes the row)');
select hasnt_column('public', 'alert_subscribers', 'unsubscribed_at', 'no unsubscribed_at column');
select hasnt_column('public', 'alert_subscribers', 'ip', 'no raw ip column');
select hasnt_column('public', 'alert_subscribers', 'ip_address', 'no raw ip_address column');
select hasnt_column('public', 'alert_subscribe_attempts', 'ip', 'attempts keep no raw ip column');
select col_not_null('public', 'alert_subscribers', 'consent_at', 'consent_at is required');
select col_not_null('public', 'alert_subscribers', 'consent_version', 'consent_version is required');
select col_not_null('public', 'alert_subscribers', 'consent_ip_hash', 'consent_ip_hash is required');
select col_not_null('public', 'alert_subscribe_attempts', 'ip_hash', 'attempt ip_hash is required');
select has_index('public', 'alert_subscribe_attempts', 'alert_subscribe_attempts_created_idx', 'created_at', 'attempts indexed by created_at for the purge');

-- RLS and grants: service_role only
select ok((select relrowsecurity from pg_class where oid = 'public.alert_subscribers'::regclass), 'RLS enabled on alert_subscribers');
select ok((select relrowsecurity from pg_class where oid = 'public.alert_subscribe_attempts'::regclass), 'RLS enabled on alert_subscribe_attempts');
select ok(not has_table_privilege('anon', 'public.alert_subscribers', 'select'), 'anon cannot select alert_subscribers');
select ok(not has_table_privilege('anon', 'public.alert_subscribers', 'insert'), 'anon cannot insert alert_subscribers');
select ok(not has_table_privilege('authenticated', 'public.alert_subscribers', 'select'), 'authenticated cannot select alert_subscribers');
select ok(not has_table_privilege('anon', 'public.alert_subscribe_attempts', 'select'), 'anon cannot select alert_subscribe_attempts');
select ok(not has_table_privilege('authenticated', 'public.alert_subscribe_attempts', 'insert'), 'authenticated cannot insert alert_subscribe_attempts');
select ok(has_table_privilege('service_role', 'public.alert_subscribers', 'select'), 'service_role can select alert_subscribers');
select ok(not has_function_privilege('anon', 'public.subscribe_alert(text,text,text,int)', 'execute'), 'anon cannot execute subscribe_alert');
select ok(not has_function_privilege('authenticated', 'public.subscribe_alert(text,text,text,int)', 'execute'), 'authenticated cannot execute subscribe_alert');
select ok(has_function_privilege('service_role', 'public.subscribe_alert(text,text,text,int)', 'execute'), 'service_role can execute subscribe_alert');
select ok((select prosecdef from pg_proc where proname = 'subscribe_alert' and pronamespace = 'public'::regnamespace), 'subscribe_alert is security definer');
select ok((select 'search_path=public' = any(proconfig) from pg_proc where proname = 'subscribe_alert' and pronamespace = 'public'::regnamespace), 'subscribe_alert pins search_path=public');
select ok(not has_sequence_privilege('anon', 'public.alert_subscribe_attempts_id_seq', 'usage, select, update'), 'anon has no privilege on attempts sequence');
select ok(not has_sequence_privilege('authenticated', 'public.alert_subscribe_attempts_id_seq', 'usage, select, update'), 'authenticated has no privilege on attempts sequence');

set local role anon;
select throws_ok('select * from public.alert_subscribers', '42501', null, 'anon cannot read alert_subscribers');
select throws_ok($$select public.subscribe_alert('x@example.com', 'v', 'ip', 5)$$, '42501', null, 'anon cannot call subscribe_alert');
reset role;

-- Email must be stored trimmed and lowercase
select throws_ok(
  $$insert into alert_subscribers (email, consent_at, consent_version, consent_ip_hash) values ('Ana@Example.com', now(), 'v', 'h')$$,
  '23514', null, 'uppercase email rejected by check');
select throws_ok(
  $$insert into alert_subscribers (email, consent_at, consent_version, consent_ip_hash) values (' ana@example.com', now(), 'v', 'h')$$,
  '23514', null, 'untrimmed email rejected by check');
select throws_ok(
  $$insert into alert_subscribers (email, consent_at, consent_version, consent_ip_hash) values ('ana.example.com', now(), 'v', 'h')$$,
  '23514', null, 'email without @ rejected by check');

-- Created, then dedupe (noop) without revealing anything else
select is(pg_temp.sub('ana@example.com', 'ip-a'), 'created', 'new email is created');
select is((select consent_version from alert_subscribers where email = 'ana@example.com'), '2026-12-01', 'consent_version stored');
select is((select consent_ip_hash from alert_subscribers where email = 'ana@example.com'), 'ip-a', 'only the ip hash is stored');
select ok((select consent_at is not null and consent_at <= now() from alert_subscribers where email = 'ana@example.com'), 'consent_at stored');
select is(pg_temp.sub('ana@example.com', 'ip-a'), 'noop', 'same email again is noop');
select is(pg_temp.sub('  ANA@Example.COM ', 'ip-a'), 'noop', 'case/space variant is noop (normalized)');
select is((select count(*)::int from alert_subscribers where email = 'ana@example.com'), 1, 'dedupe keeps a single row');
select is(pg_temp.sub('luis@example.com', 'ip-a'), 'created', 'a different email is created');

-- Rate limit counts every attempt, duplicates included
select is(pg_temp.sub('rl1@example.com', 'ip-rl', 2), 'created', 'first attempt passes');
select is(pg_temp.sub('rl1@example.com', 'ip-rl', 2), 'noop', 'duplicate attempt passes but is counted');
select throws_ok($$select pg_temp.sub('rl2@example.com', 'ip-rl', 2)$$, 'RATE_LIMITED', 'third attempt from same ip refused');
select is((select count(*)::int from alert_subscribers where email = 'rl2@example.com'), 0, 'rate limited call stores no subscriber');
select is(pg_temp.sub('rl2@example.com', 'ip-other', 2), 'created', 'other ip hash is not throttled');

-- Only the last hour counts toward the limit
insert into alert_subscribe_attempts (ip_hash, created_at) values ('ip-win-old', now() - interval '2 hours'), ('ip-win-old', now() - interval '2 hours');
select is(pg_temp.sub('win-old@example.com', 'ip-win-old', 2), 'created', 'attempts older than an hour do not count');
insert into alert_subscribe_attempts (ip_hash, created_at) values ('ip-win-new', now() - interval '30 minutes'), ('ip-win-new', now() - interval '30 minutes');
select throws_ok($$select pg_temp.sub('win-new@example.com', 'ip-win-new', 2)$$, 'RATE_LIMITED', 'attempts within the hour count');

-- Attempts older than a day are purged on the next call
insert into alert_subscribe_attempts (ip_hash, created_at) values ('ip-old', now() - interval '25 hours');
select pg_temp.sub('purge@example.com', 'ip-purge');
select is((select count(*)::int from alert_subscribe_attempts where ip_hash = 'ip-old'), 0, 'stale attempts purged');

-- Fail closed on bad arguments
select throws_ok($$select pg_temp.sub('x@example.com', 'ip-z', null)$$, 'INVALID_RATE_LIMIT', 'missing rate limit fails closed');
select throws_ok($$select subscribe_alert('x@example.com', null, 'ip-z', 5)$$, 'INVALID_ARGS', 'missing consent_version rejected');
select throws_ok($$select pg_temp.sub('ana.example.com', 'ip-z')$$, 'INVALID_ARGS', 'email without @ rejected by RPC');
select throws_ok($$select pg_temp.sub(repeat('a', 250) || '@x.com', 'ip-z')$$, 'INVALID_ARGS', 'email over 254 chars rejected by RPC');

select * from finish();
rollback;
