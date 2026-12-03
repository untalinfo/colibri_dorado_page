begin;
select plan(75);

create function pg_temp.addsub(p_email text, p_consent timestamptz default now())
returns uuid language sql as $$
  insert into alert_subscribers (email, consent_at, consent_version, consent_ip_hash)
  values (p_email, p_consent, 'v', 'h') returning id;
$$;
create function pg_temp.camp(p_update bigint, p_mode text default 'live', p_code text default 'tal1', p_cooldown int default 24)
returns jsonb language sql as $$
  select create_alert_campaign(p_code, p_mode, 7, p_update, p_cooldown);
$$;
create function pg_temp.ds(p_status text) returns int language sql as $$
  select count(*)::int from alert_deliveries where status = p_status;
$$;

delete from alert_subscribers;
insert into lots (slug, name, price_cop, stock, code, active) values
  ('t-alert-1', 'Lote 1', 1000, 10, 'tal1', true),
  ('t-alert-2', 'Lote 2', 1000, 0, 'tal2', true),
  ('t-alert-3', 'Lote 3', 1000, 10, 'tal3', false),
  ('t-alert-4', 'Lote 4', 1000, 10, 'tal4', true),
  ('t-alert-5', 'Lote 5', 1000, 10, 'tal5', true);

-- Schema and constraints
select has_table('public', 'alert_campaigns', 'alert_campaigns exists');
select has_table('public', 'alert_deliveries', 'alert_deliveries exists');
select col_is_unique('public', 'alert_campaigns', 'update_id', 'campaign update_id is unique');
select col_is_unique('public', 'alert_deliveries', array['campaign_id', 'subscriber_id'], 'one delivery per subscriber and campaign');
select col_is_null('public', 'alert_deliveries', 'subscriber_id', 'subscriber_id nullable (history survives unsubscribe)');
select has_index('public', 'alert_deliveries', 'alert_deliveries_subscriber_sent_idx', array['subscriber_id', 'sent_at'], 'deliveries indexed by subscriber for purge and cascade');
select has_index('public', 'alert_deliveries', 'alert_deliveries_status_sent_idx', array['status', 'sent_at'], 'deliveries indexed by status for the daily cap');
select has_index('public', 'alert_subscribers', 'alert_subscribers_consent_idx', 'consent_at', 'subscribers indexed by consent_at for purge');

-- RLS, grants, security definer, search_path, for every S3 function
select ok((select relrowsecurity from pg_class where oid = 'public.alert_campaigns'::regclass), 'RLS on alert_campaigns');
select ok((select relrowsecurity from pg_class where oid = 'public.alert_deliveries'::regclass), 'RLS on alert_deliveries');
select ok(not has_table_privilege('anon', 'public.alert_deliveries', 'select'), 'anon cannot select deliveries');
select ok(not has_table_privilege('authenticated', 'public.alert_campaigns', 'insert'), 'authenticated cannot insert campaigns');
create temp table s3_fns as
  select p.oid, p.prosecdef, p.proconfig from pg_proc p
  where p.pronamespace = 'public'::regnamespace and p.proname in (
    'unsubscribe_alert', 'purge_expired_alert_subscribers', 'alert_audience_count', 'create_alert_campaign',
    'claim_alert_deliveries', 'mark_alert_delivery', 'complete_alert_campaign');
select is((select count(*)::int from s3_fns), 7, 'all seven S3 functions exist');
select is((select count(*)::int from s3_fns where prosecdef and 'search_path=public' = any(proconfig)), 7, 'all are security definer with search_path=public');
select is((select count(*)::int from s3_fns where has_function_privilege('anon', oid, 'execute') or has_function_privilege('authenticated', oid, 'execute')), 0, 'anon/authenticated execute none');
select is((select count(*)::int from s3_fns where has_function_privilege('service_role', oid, 'execute')), 7, 'service_role executes all');
set local role anon;
select throws_ok('select * from public.alert_deliveries', '42501', null, 'anon cannot read deliveries');
select throws_ok($$select public.unsubscribe_alert(gen_random_uuid())$$, '42501', null, 'anon cannot unsubscribe');
reset role;

-- create_alert_campaign: errors
select throws_ok($$select pg_temp.camp(1, 'live', 'nope')$$, 'LOT_NOT_FOUND', 'unknown code');
select throws_ok($$select pg_temp.camp(1, 'live', 'tal2')$$, 'LOT_NOT_AVAILABLE', 'lot without stock');
select throws_ok($$select pg_temp.camp(1, 'live', 'tal3')$$, 'LOT_NOT_AVAILABLE', 'inactive lot');
select throws_ok($$select pg_temp.camp(1, 'off')$$, 'INVALID_ARGS', 'unknown mode');
select throws_ok($$select pg_temp.camp(1)$$, 'NO_AUDIENCE', 'no subscribers');
select is(alert_audience_count(), 0, 'audience 0');

-- create: snapshot, replay, resume
select pg_temp.addsub('a@x.co'), pg_temp.addsub('b@x.co'), pg_temp.addsub('c@x.co');
select is(alert_audience_count(), 3, 'audience counts subscribers');
create temp table c1 as select pg_temp.camp(100) as r;
select is((select (r ->> 'recipients')::int from c1), 3, 'campaign snapshots 3 recipients');
select is((select r -> 'replayed' from c1), 'false'::jsonb, 'new campaign not replayed');
select is(pg_temp.ds('pending'), 3, '3 pending deliveries');
select is((select pg_temp.camp(100) ->> 'campaign_id'), (select r ->> 'campaign_id' from c1), 'same update_id replays the campaign');
select is((select pg_temp.camp(100) -> 'replayed'), 'true'::jsonb, 'replay flagged');
select pg_temp.addsub('d@x.co');
create temp table c2 as select pg_temp.camp(101) as r;
select is((select r ->> 'campaign_id' from c2), (select r ->> 'campaign_id' from c1), 'unfinished campaign is resumed');
select is((select r -> 'resumed' from c2), 'true'::jsonb, 'resume flagged');
select is((select count(*)::int from alert_campaigns), 1, 'no second campaign');
select is((select count(*)::int from alert_deliveries), 3, 'resume adds no deliveries');
create temp table cid as select (r ->> 'campaign_id')::uuid as id from c1;

-- claim: limit, in-flight daily cap
select is((select count(*)::int from claim_alert_deliveries((select id from cid), 2, 90)), 2, 'claim respects limit');
select is(pg_temp.ds('sending'), 2, 'claimed rows are sending');
select is((select max(attempts) from alert_deliveries where status = 'sending'), 1, 'claim counts an attempt');
select is((select count(*)::int from claim_alert_deliveries((select id from cid), 10, 2)), 0, 'in-flight sends count toward the cap');
select is((select count(*)::int from claim_alert_deliveries((select id from cid), 10, 3)), 1, 'cap leaves one');
select is((select count(*)::int from claim_alert_deliveries((select id from cid), 10, 90)), 0, 'fresh sending is not reclaimed');

-- mark: only from sending
create temp table dl as select id, row_number() over (order by id) as n from alert_deliveries;
select ok(mark_alert_delivery((select id from dl where n = 1), 'sent', 'prov-1', null), 'sending -> sent');
select ok(not mark_alert_delivery((select id from dl where n = 1), 'failed', null, 'X'), 'sent cannot change');
select ok((select sent_at is not null and provider_id = 'prov-1' from alert_deliveries where id = (select id from dl where n = 1)), 'sent_at and provider_id stored');
select throws_ok($$select mark_alert_delivery(gen_random_uuid(), 'sending', null, null)$$, 'INVALID_ARGS', 'mark rejects bad status');
select ok(mark_alert_delivery((select id from dl where n = 2), 'pending', null, 'HTTP_503'), 'sending -> pending (release)');
select is((select count(*)::int from claim_alert_deliveries((select id from cid), 10, 2)), 0, 'sent in last 24h counts toward cap');

-- claim: aged rows (stale 15 min..24h reclaimed, >24h failed, attempts >= 3 failed)
update alert_deliveries set status = 'sending', updated_at = now() - interval '20 minutes', attempts = 1 where id = (select id from dl where n = 2);
update alert_deliveries set status = 'sending', updated_at = now() - interval '25 hours', attempts = 1 where id = (select id from dl where n = 3);
select is((select array_agg(delivery_id) from claim_alert_deliveries((select id from cid), 10, 90)), array[(select id from dl where n = 2)], 'stale sending reclaimed, >24h not');
select is((select status || ':' || error_code from alert_deliveries where id = (select id from dl where n = 3)), 'failed:STALE_SENDING', 'sending older than 24h fails');
update alert_deliveries set updated_at = now() - interval '20 minutes', attempts = 3 where id = (select id from dl where n = 2);
select is((select count(*)::int from claim_alert_deliveries((select id from cid), 10, 90)), 0, 'stale row at max attempts not reclaimed');
select is((select status || ':' || error_code from alert_deliveries where id = (select id from dl where n = 2)), 'failed:MAX_ATTEMPTS', 'max attempts fails');

-- complete
create temp table done1 as select complete_alert_campaign((select id from cid)) as r;
select is((select r from done1), '{"sent": 1, "dry_run": 0, "failed": 2, "pending": 0}'::jsonb, 'completion counts');
select is((select status from alert_campaigns where id = (select id from cid)), 'done', 'campaign done');
select throws_ok($$select pg_temp.camp(102)$$, 'RECENT_CAMPAIGN', 'cooldown after a live campaign');
create temp table c3 as select pg_temp.camp(103, 'dry_run', 'tal1', 0) as r;
select is((select (r ->> 'recipients')::int from c3), 4, 'cooldown 0 allows a new campaign');
select is((select count(*)::int from claim_alert_deliveries((select (r ->> 'campaign_id')::uuid from c3), 10, 0)), 4, 'dry_run ignores the daily cap');
create temp table c4 as select (pg_temp.camp(104, 'live', 'tal4') ->> 'campaign_id')::uuid as id;
select is((select count(*)::int from claim_alert_deliveries((select id from c4), 10, 1)), 0, 'recent live send fills a cap of 1');
update alert_deliveries set sent_at = now() - interval '25 hours' where status = 'sent';
select is((select count(*)::int from claim_alert_deliveries((select id from c4), 10, 1)), 1, 'sends older than 24h free the cap');
select is((select (complete_alert_campaign((select id from c4)) ->> 'pending')::int), 4, 'not done while pending or sending');
select is((select status from alert_campaigns where id = (select id from c4)), 'sending', 'campaign stays sending');

-- unsubscribe: hard delete; deliveries keep their history with a NULL subscriber
create temp table ua as select pg_temp.addsub('u@x.co') as id;
create temp table c5 (id uuid);
with x as (insert into alert_campaigns (lot_id, admin_id, update_id, mode, recipients)
  values ((select id from lots where code = 'tal5'), 7, 105, 'dry_run', 1) returning id)
insert into c5 select id from x;
create temp table ud (id uuid, status text);
with x as (insert into alert_deliveries (campaign_id, subscriber_id, status, sent_at) values
    ((select id from cid), (select id from ua), 'sent', now()),
    ((select id from c5), (select id from ua), 'pending', null)
  returning id, status)
insert into ud select id, status from x;
select ok(unsubscribe_alert((select id from ua)), 'unsubscribe returns true');
select is((select count(*)::int from alert_subscribers where id = (select id from ua)), 0, 'subscriber row deleted');
select is((select status from alert_deliveries where id = (select id from ud where status = 'sent') and subscriber_id is null), 'sent', 'sent row kept with NULL subscriber');
select is((select count(*)::int from claim_alert_deliveries((select id from c4), 10, 2)), 0, 'orphaned sent row still counts toward the cap');
select is((select status from alert_deliveries where id = (select id from ud where status = 'pending')), 'skipped', 'pending row of the unsubscriber is skipped');
select is((select complete_alert_campaign((select id from c5)) ->> 'pending'), '0', 'campaign with only orphaned rows has nothing pending');
select is((select status from alert_campaigns where id = (select id from c5)), 'done', 'campaign with only orphaned rows completes');
select ok(unsubscribe_alert((select id from ua)), 'repeat unsubscribe still true');
select throws_ok($$select unsubscribe_alert(null)$$, 'INVALID_ARGS', 'null id rejected');

-- claim sweeps orphans left by any other delete path
delete from alert_subscribers where email = 'b@x.co';
select is((select count(*)::int from alert_deliveries where campaign_id = (select id from c4) and subscriber_id is null and status in ('pending', 'sending')), 1, 'direct delete leaves an orphan');
select claim_alert_deliveries((select id from c4), 1, 0);
select is((select count(*)::int from alert_deliveries where campaign_id = (select id from c4) and subscriber_id is null and status in ('pending', 'sending')), 0, 'claim skips orphans');

-- purge (run by unsubscribe): coalesce(last sent/dry_run, consent_at) older than 2 years
create temp table od as select pg_temp.addsub('old@x.co', now() - interval '3 years') as id;
select pg_temp.addsub('recent@x.co', now() - interval '1 year');
create temp table os as select pg_temp.addsub('oldsent@x.co', now() - interval '3 years') as id;
create temp table oo as select pg_temp.addsub('oldold@x.co', now() - interval '3 years') as id;
create temp table pd (id uuid, status text);
with x as (insert into alert_deliveries (campaign_id, subscriber_id, status, sent_at) values
    ((select id from cid), (select id from os), 'sent', now() - interval '1 year'),
    ((select id from cid), (select id from oo), 'dry_run', now() - interval '30 months'),
    ((select id from c4), (select id from od), 'pending', null)
  returning id, status)
insert into pd select id, status from x;
select unsubscribe_alert(gen_random_uuid());
select is((select array_agg(email order by email) from alert_subscribers where email in ('old@x.co', 'recent@x.co', 'oldsent@x.co', 'oldold@x.co')),
  array['oldsent@x.co', 'recent@x.co'], 'purge keeps recent consent or recent delivery');
select is((select status from alert_deliveries where id = (select id from pd where status = 'dry_run') and subscriber_id is null), 'dry_run', 'purge keeps delivery history with NULL subscriber');
select is((select status from alert_deliveries where id = (select id from pd where status = 'pending')), 'skipped', 'purge skips pending rows of purged subscribers');

-- a failing purge never blocks the opt-out (purge replaced only inside this rolled-back test)
create or replace function public.purge_expired_alert_subscribers() returns int
language plpgsql security definer set search_path = public as $$ begin raise exception 'PURGE_BROKEN'; end; $$;
create temp table uz as select pg_temp.addsub('z@x.co') as id;
select ok(unsubscribe_alert((select id from uz)), 'unsubscribe succeeds when purge fails');
select is((select count(*)::int from alert_subscribers where id = (select id from uz)), 0, 'subscriber deleted despite purge failure');

select * from finish();
rollback;
