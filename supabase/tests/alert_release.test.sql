begin;
select plan(13);

delete from alert_subscribers;
insert into lots (slug, name, price_cop, stock, code, active)
values ('t-rel-1', 'Lote R', 1000, 10, 'trl1', true);
insert into alert_subscribers (email, consent_at, consent_version, consent_ip_hash)
values ('r1@x.co', now(), 'v', 'h'), ('r2@x.co', now(), 'v', 'h');
create temp table c as select create_alert_campaign('trl1', 'live', 7, 900, 24) as r;
create temp table cid as select (r ->> 'campaign_id')::uuid as id from c;
create temp table dl as
  select delivery_id as id, row_number() over (order by delivery_id) as n
  from claim_alert_deliveries((select id from cid), 10, 90);

select is((select max(attempts) from alert_deliveries), 1, 'claim counted one attempt');

-- release: sending -> pending and the attempt is given back (a provider 429 is not a failure)
select ok(release_alert_delivery((select id from dl where n = 1), 'RATE_LIMITED'), 'release from sending returns true');
select is((select status from alert_deliveries where id = (select id from dl where n = 1)), 'pending', 'released row is pending');
select is((select attempts from alert_deliveries where id = (select id from dl where n = 1)), 0, 'attempt refunded');
select is((select error_code from alert_deliveries where id = (select id from dl where n = 1)), 'RATE_LIMITED', 'error code recorded');
select ok(not release_alert_delivery((select id from dl where n = 1), 'X'), 'second release is a no-op (not sending)');
select is((select attempts from alert_deliveries where id = (select id from dl where n = 1)), 0, 'attempts never go below zero');

-- a released row is claimable again and a repeated release/claim cycle never accumulates attempts
select is((select count(*)::int from claim_alert_deliveries((select id from cid), 1, 90)), 1, 'released row can be claimed again');
select ok(release_alert_delivery((select id from dl where n = 1), 'RATE_LIMITED'), 'released again');
select is((select attempts from alert_deliveries where id = (select id from dl where n = 1)), 0, 'still zero after repeated 429 rounds');

select ok(not has_function_privilege('anon', 'public.release_alert_delivery(uuid, text)', 'execute')
  and not has_function_privilege('authenticated', 'public.release_alert_delivery(uuid, text)', 'execute'), 'anon and authenticated cannot release');
select ok(has_function_privilege('service_role', 'public.release_alert_delivery(uuid, text)', 'execute')
  and (select prosecdef from pg_proc where oid = 'public.release_alert_delivery(uuid, text)'::regprocedure), 'service_role only, security definer');
select throws_ok($$select release_alert_delivery(null, 'X')$$, 'INVALID_ARGS', 'null id rejected');

select * from finish();
rollback;
