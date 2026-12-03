-- Rollback for harvest availability alerts. Run sections in reverse order (newest first).
-- Redeploy the previous functions first (see README).

-- S3b
drop function if exists public.release_alert_delivery(uuid, text);

-- S3
drop function if exists public.complete_alert_campaign(uuid);
drop function if exists public.mark_alert_delivery(uuid, text, text, text);
drop function if exists public.claim_alert_deliveries(uuid, int, int);
drop function if exists public.create_alert_campaign(text, text, bigint, bigint, int);
drop function if exists public.alert_audience_count();
drop function if exists public.unsubscribe_alert(uuid);
drop function if exists public.purge_expired_alert_subscribers();
drop table if exists public.alert_deliveries;
drop table if exists public.alert_campaigns;
drop index if exists public.alert_subscribers_consent_idx;

-- S1
drop function if exists public.subscribe_alert(text, text, text, int);
drop table if exists public.alert_subscribe_attempts;
drop table if exists public.alert_subscribers;
