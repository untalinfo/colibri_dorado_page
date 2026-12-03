-- Harvest alerts S3b: give a delivery back to the queue without spending an attempt.
-- A provider 429 is our rate limit, not a failure of that email, so it must not count toward
-- the 3-attempt ceiling that claim_alert_deliveries enforces.
create function public.release_alert_delivery(p_delivery_id uuid, p_error_code text)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_delivery_id is null then
    raise exception 'INVALID_ARGS';
  end if;
  update alert_deliveries
  set status = 'pending', attempts = greatest(attempts - 1, 0), error_code = p_error_code,
      updated_at = now()
  where id = p_delivery_id and status = 'sending';
  return found;
end;
$$;

revoke execute on function public.release_alert_delivery(uuid, text) from public, anon, authenticated;
grant execute on function public.release_alert_delivery(uuid, text) to service_role;
