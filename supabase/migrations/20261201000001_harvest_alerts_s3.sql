-- Harvest alerts S3: campaigns, per-subscriber delivery outbox, unsubscribe and retention purge.
-- Access model as S1: RLS deny-all, every RPC security definer and executable by service_role only.

create table public.alert_campaigns (
  id uuid primary key default gen_random_uuid(),
  lot_id uuid not null references public.lots (id),
  admin_id bigint not null,
  update_id bigint not null unique,
  mode text not null check (mode in ('dry_run', 'live')),
  status text not null default 'sending' check (status in ('sending', 'done')),
  recipients int not null check (recipients >= 0),
  created_at timestamptz not null default now(),
  completed_at timestamptz,
  check ((status = 'done') = (completed_at is not null))
);
create index alert_campaigns_lot_created_idx on public.alert_campaigns (lot_id, created_at desc);
-- At most one unfinished campaign per lot: a new confirm resumes it instead.
create unique index alert_campaigns_one_open_per_lot on public.alert_campaigns (lot_id) where status = 'sending';

create table public.alert_deliveries (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references public.alert_campaigns (id) on delete cascade,
  -- Unsubscribe hard-deletes the subscriber; the row keeps its history (and still counts toward
  -- the 24h provider cap) with a NULL subscriber, and is skipped if it was not sent yet.
  subscriber_id uuid references public.alert_subscribers (id) on delete set null,
  status text not null default 'pending'
    check (status in ('pending', 'sending', 'sent', 'dry_run', 'failed', 'skipped')),
  attempts int not null default 0 check (attempts >= 0),
  provider_id text,
  error_code text,
  updated_at timestamptz not null default now(),
  sent_at timestamptz,
  unique (campaign_id, subscriber_id)
);
create index alert_deliveries_campaign_status_idx on public.alert_deliveries (campaign_id, status);
create index alert_deliveries_status_sent_idx on public.alert_deliveries (status, sent_at);
create index alert_deliveries_subscriber_sent_idx on public.alert_deliveries (subscriber_id, sent_at);
create index alert_subscribers_consent_idx on public.alert_subscribers (consent_at);

alter table public.alert_campaigns enable row level security;
alter table public.alert_deliveries enable row level security;
revoke all on public.alert_campaigns, public.alert_deliveries from anon, authenticated;

-- Retention: a subscriber is deleted 2 years after the later of consent and the last alert
-- (sent or dry_run). No pg_cron: called by unsubscribe_alert and, best-effort, by /avisar.
create function public.purge_expired_alert_subscribers()
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  v_cutoff timestamptz := now() - interval '2 years';
  v_count int;
begin
  delete from alert_subscribers s
  where s.consent_at < v_cutoff
    and coalesce((select max(d.sent_at) from alert_deliveries d
                  where d.subscriber_id = s.id and d.status in ('sent', 'dry_run')),
                 s.consent_at) < v_cutoff;
  get diagnostics v_count = row_count;
  -- A delivery whose subscriber is gone (unsubscribe/purge) must never be sent.
  update alert_deliveries set status = 'skipped', error_code = 'UNSUBSCRIBED', updated_at = now()
  where subscriber_id is null and status in ('pending', 'sending');
  return v_count;
end;
$$;

-- Hard delete, idempotent: always true, so the caller learns nothing about existence.
-- The opt-out is committed first; a failing purge is only reported, never rolls it back.
create function public.unsubscribe_alert(p_subscriber_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_subscriber_id is null then
    raise exception 'INVALID_ARGS';
  end if;
  delete from alert_subscribers where id = p_subscriber_id;
  -- A delivery whose subscriber is gone (unsubscribe/purge) must never be sent.
  update alert_deliveries set status = 'skipped', error_code = 'UNSUBSCRIBED', updated_at = now()
  where subscriber_id is null and status in ('pending', 'sending');
  begin
    perform purge_expired_alert_subscribers();
  exception when others then
    raise warning 'purge_expired_alert_subscribers failed: %', sqlstate;
  end;
  return true;
end;
$$;

create function public.alert_audience_count()
returns int
language sql
stable
security definer
set search_path = public
as $$
  select count(*)::int from alert_subscribers;
$$;

-- Lock the lot first (as adjust_stock), then: replay by update_id, availability, resume the
-- open campaign, cooldown after a finished live one, snapshot every subscriber.
-- Raises INVALID_ARGS, LOT_NOT_FOUND, LOT_NOT_AVAILABLE, RECENT_CAMPAIGN, NO_AUDIENCE.
create function public.create_alert_campaign(
  p_code text, p_mode text, p_admin_id bigint, p_update_id bigint, p_cooldown_hours int
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  l lots;
  c alert_campaigns;
  v_count int;
begin
  if p_mode is null or p_mode not in ('dry_run', 'live')
     or p_admin_id is null or p_update_id is null
     or p_cooldown_hours is null or p_cooldown_hours < 0 then
    raise exception 'INVALID_ARGS';
  end if;

  select * into l from lots where code = p_code for update;
  if not found then
    raise exception 'LOT_NOT_FOUND';
  end if;

  select * into c from alert_campaigns where update_id = p_update_id;
  if found then
    return jsonb_build_object('campaign_id', c.id, 'mode', c.mode, 'recipients', c.recipients,
                              'replayed', true, 'resumed', false);
  end if;

  if not l.active or coalesce(available_units(l.id), 0) <= 0 then
    raise exception 'LOT_NOT_AVAILABLE';
  end if;

  select * into c from alert_campaigns where lot_id = l.id and status = 'sending';
  if found then
    return jsonb_build_object('campaign_id', c.id, 'mode', c.mode, 'recipients', c.recipients,
                              'replayed', false, 'resumed', true);
  end if;

  if exists (select 1 from alert_campaigns
             where lot_id = l.id and mode = 'live' and status = 'done'
               and completed_at > now() - make_interval(hours => p_cooldown_hours)) then
    raise exception 'RECENT_CAMPAIGN';
  end if;

  select count(*)::int into v_count from alert_subscribers;
  if v_count = 0 then
    raise exception 'NO_AUDIENCE';
  end if;

  insert into alert_campaigns (lot_id, admin_id, update_id, mode, recipients)
  values (l.id, p_admin_id, p_update_id, p_mode, v_count)
  returning * into c;
  insert into alert_deliveries (campaign_id, subscriber_id)
  select c.id, s.id from alert_subscribers s;

  return jsonb_build_object('campaign_id', c.id, 'mode', c.mode, 'recipients', v_count,
                            'replayed', false, 'resumed', false);
end;
$$;

-- Picks pending rows, or `sending` rows stale for 15 min..24h (a crashed sender), and marks them
-- `sending`. Older than 24h the provider idempotency key has expired, so those fail instead of
-- risking a duplicate email; so do rows that reached 3 attempts. For live campaigns the batch is
-- capped by the rolling 24h provider budget: sent plus in-flight live deliveries.
create function public.claim_alert_deliveries(p_campaign_id uuid, p_limit int, p_daily_cap int)
returns table (delivery_id uuid, subscriber_id uuid, email text)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_mode text;
  v_limit int := p_limit;
begin
  if p_campaign_id is null or p_limit is null or p_limit < 1
     or p_daily_cap is null or p_daily_cap < 0 then
    raise exception 'INVALID_ARGS';
  end if;

  -- One claim at a time: count-then-claim must not let two senders overspend the cap.
  perform pg_advisory_xact_lock(hashtextextended('claim_alert_deliveries', 0));

  select c.mode into v_mode from alert_campaigns c where c.id = p_campaign_id and c.status = 'sending';
  if not found then
    return;
  end if;

  update alert_deliveries d set status = 'skipped', error_code = 'UNSUBSCRIBED', updated_at = now()
  where d.campaign_id = p_campaign_id and d.subscriber_id is null and d.status in ('pending', 'sending');

  update alert_deliveries d
  set status = 'failed', updated_at = now(),
      error_code = case when d.status = 'sending' and d.updated_at <= now() - interval '24 hours' then 'STALE_SENDING' else 'MAX_ATTEMPTS' end
  where d.campaign_id = p_campaign_id
    and ((d.status = 'sending' and d.updated_at <= now() - interval '24 hours')
         or (d.attempts >= 3 and (d.status = 'pending'
              or (d.status = 'sending' and d.updated_at <= now() - interval '15 minutes'))));

  if v_mode = 'live' then
    v_limit := least(p_limit, p_daily_cap - (
      (select count(*) from alert_deliveries d
       where d.status = 'sent' and d.sent_at > now() - interval '24 hours')
      + (select count(*) from alert_deliveries d join alert_campaigns c on c.id = d.campaign_id
         where d.status = 'sending' and c.mode = 'live' and d.updated_at > now() - interval '24 hours'))::int);
  end if;
  if v_limit <= 0 then
    return;
  end if;

  return query
  with picked as (
    select d.id from alert_deliveries d
    where d.campaign_id = p_campaign_id and d.attempts < 3
      and (d.status = 'pending'
           or (d.status = 'sending' and d.updated_at <= now() - interval '15 minutes'))
    order by d.id
    limit v_limit
    for update skip locked
  )
  update alert_deliveries d
  set status = 'sending', attempts = d.attempts + 1, updated_at = now()
  from picked p, alert_subscribers s
  where d.id = p.id and s.id = d.subscriber_id
  returning d.id, d.subscriber_id, s.email;
end;
$$;

-- Only a `sending` row can move: a late or duplicate result never overwrites a final state.
-- `pending` releases the row for a retry (it keeps its attempt count).
create function public.mark_alert_delivery(
  p_delivery_id uuid, p_status text, p_provider_id text, p_error_code text
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_delivery_id is null or p_status is null
     or p_status not in ('sent', 'dry_run', 'failed', 'skipped', 'pending') then
    raise exception 'INVALID_ARGS';
  end if;
  update alert_deliveries
  set status = p_status, provider_id = p_provider_id, error_code = p_error_code, updated_at = now(),
      sent_at = case when p_status in ('sent', 'dry_run') then now() end
  where id = p_delivery_id and status = 'sending';
  return found;
end;
$$;

-- Counts outcomes; closes the campaign once nothing is pending or in flight.
create function public.complete_alert_campaign(p_campaign_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  r record;
begin
  perform 1 from alert_campaigns where id = p_campaign_id for update;
  select count(*) filter (where status = 'sent') as sent,
         count(*) filter (where status = 'dry_run') as dry_run,
         count(*) filter (where status = 'failed') as failed,
         count(*) filter (where status in ('pending', 'sending')) as pending
  into r from alert_deliveries where campaign_id = p_campaign_id;
  if r.pending = 0 then
    update alert_campaigns set status = 'done', completed_at = now()
    where id = p_campaign_id and status = 'sending';
  end if;
  return jsonb_build_object('sent', r.sent, 'dry_run', r.dry_run, 'failed', r.failed, 'pending', r.pending);
end;
$$;

revoke execute on function public.purge_expired_alert_subscribers() from public, anon, authenticated;
revoke execute on function public.unsubscribe_alert(uuid) from public, anon, authenticated;
revoke execute on function public.alert_audience_count() from public, anon, authenticated;
revoke execute on function public.create_alert_campaign(text, text, bigint, bigint, int) from public, anon, authenticated;
revoke execute on function public.claim_alert_deliveries(uuid, int, int) from public, anon, authenticated;
revoke execute on function public.mark_alert_delivery(uuid, text, text, text) from public, anon, authenticated;
revoke execute on function public.complete_alert_campaign(uuid) from public, anon, authenticated;
grant execute on function public.purge_expired_alert_subscribers() to service_role;
grant execute on function public.unsubscribe_alert(uuid) to service_role;
grant execute on function public.alert_audience_count() to service_role;
grant execute on function public.create_alert_campaign(text, text, bigint, bigint, int) to service_role;
grant execute on function public.claim_alert_deliveries(uuid, int, int) to service_role;
grant execute on function public.mark_alert_delivery(uuid, text, text, text) to service_role;
grant execute on function public.complete_alert_campaign(uuid) to service_role;
