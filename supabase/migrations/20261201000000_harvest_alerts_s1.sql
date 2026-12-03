-- Harvest alerts S1: opt-in subscribers, subscribe attempts (rate limit), subscribe RPC.
-- Access model: RLS deny-all. Only service_role (Edge Functions) touches data.
-- Unsubscribe is a hard delete (no status/unsubscribed_at); resubscribing creates a
-- new row with fresh consent. The raw IP is never stored, only its hash.

create table public.alert_subscribers (
  id uuid primary key default gen_random_uuid(),
  -- Stored trimmed + lowercase, so unique(email) is case-insensitive.
  email text not null unique
    check (email = lower(btrim(email))
           and char_length(email) between 3 and 254
           and position('@' in email) > 1),
  consent_at timestamptz not null,
  consent_version text not null check (length(btrim(consent_version)) > 0),
  consent_ip_hash text not null,
  created_at timestamptz not null default now()
);

create table public.alert_subscribe_attempts (
  id bigserial primary key,
  ip_hash text not null,
  created_at timestamptz not null default now()
);

create index alert_subscribe_attempts_ip_created_idx
  on public.alert_subscribe_attempts (ip_hash, created_at);
-- Serves the per-call purge of attempts older than a day.
create index alert_subscribe_attempts_created_idx
  on public.alert_subscribe_attempts (created_at);

alter table public.alert_subscribers enable row level security;
alter table public.alert_subscribe_attempts enable row level security;
revoke all on public.alert_subscribers, public.alert_subscribe_attempts from anon, authenticated;
revoke all on sequence public.alert_subscribe_attempts_id_seq from anon, authenticated;

-- Every call counts toward the per-ip_hash hourly limit, duplicates included,
-- because a duplicate inserts no subscriber row. Result never leaks more than
-- created|noop, and the handler answers both with the same generic 201.
-- Raises INVALID_RATE_LIMIT, INVALID_ARGS, RATE_LIMITED.
create function public.subscribe_alert(
  p_email text,
  p_consent_version text,
  p_ip_hash text,
  p_rate_limit int
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_email text := lower(btrim(p_email));
  v_id uuid;
begin
  -- Fail closed: a missing limit must never disable throttling.
  if p_rate_limit is null or p_rate_limit < 1 then
    raise exception 'INVALID_RATE_LIMIT';
  end if;

  -- Mirror the table check so bad input fails as INVALID_ARGS, not a raw 23514.
  if v_email is null
     or char_length(v_email) not between 3 and 254
     or position('@' in v_email) <= 1
     or coalesce(btrim(p_consent_version), '') = ''
     or coalesce(btrim(p_ip_hash), '') = '' then
    raise exception 'INVALID_ARGS';
  end if;

  delete from alert_subscribe_attempts where created_at < now() - interval '1 day';

  -- Serialize calls per ip_hash: under READ COMMITTED, count-then-insert would let
  -- concurrent requests from the same ip_hash all see the same count and exceed the limit.
  perform pg_advisory_xact_lock(hashtextextended(p_ip_hash, 0));

  if (select count(*) from alert_subscribe_attempts
      where ip_hash = p_ip_hash and created_at > now() - interval '1 hour') >= p_rate_limit then
    raise exception 'RATE_LIMITED';
  end if;

  insert into alert_subscribe_attempts (ip_hash) values (p_ip_hash);

  insert into alert_subscribers (email, consent_at, consent_version, consent_ip_hash)
  values (v_email, now(), p_consent_version, p_ip_hash)
  on conflict (email) do nothing
  returning id into v_id;

  return jsonb_build_object('result', case when v_id is null then 'noop' else 'created' end);
end;
$$;

revoke execute on function public.subscribe_alert(text, text, text, int) from public, anon, authenticated;
grant execute on function public.subscribe_alert(text, text, text, int) to service_role;
