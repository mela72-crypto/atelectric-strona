-- Run only after deploying crm-web-push and creating the private Vault configuration.
-- The schedule has no public secret and may be disabled using cron.unschedule('crm-mobile-push').
create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;
select cron.schedule('crm-mobile-push','*/5 * * * *', $job$
 select net.http_post(
   url:='https://dpezjmoqzbmcfhopgyof.supabase.co/functions/v1/crm-web-push',
   headers:=jsonb_build_object('Content-Type','application/json','x-crm-scheduler',
     (select decrypted_secret::jsonb->>'schedulerKey' from vault.decrypted_secrets where name='crm_web_push_config' limit 1)),
   body:='{}'::jsonb,timeout_milliseconds:=45000);
$job$);
