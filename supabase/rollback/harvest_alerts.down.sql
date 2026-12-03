-- Rollback for harvest availability alerts. Run sections in reverse order (newest first).
-- Redeploy the previous functions first (see README).

-- S1
drop function if exists public.subscribe_alert(text, text, text, int);
drop table if exists public.alert_subscribe_attempts;
drop table if exists public.alert_subscribers;
