-- Admit only verified administrators or verified active workers; never trust a client-supplied role.
alter table crm_private.mobile_push_subscriptions drop constraint mobile_push_transport_check;
alter table crm_private.mobile_push_subscriptions add constraint mobile_push_transport_check check (
 (fcm_installation is null and endpoint not like 'fcm:%' and p256dh is not null and auth_key is not null)
 or
 (fcm_installation is not null and app_role in ('worker','admin') and length(endpoint) between 24 and 1028 and endpoint ~ '^fcm:[A-Za-z0-9_:-]+$' and p256dh is null and auth_key is null)
);
create or replace function crm_private.mobile_fcm_register(p_token text,p_installation uuid) returns boolean language plpgsql security definer set search_path='' as $$
declare ep text; r text;
begin
 if auth.uid() is null then raise exception 'not authorized' using errcode='42501';end if;
 if crm_private.mobile_role('admin') then r:='admin';elsif crm_private.mobile_role('worker') then r:='worker';else raise exception 'not authorized' using errcode='42501';end if;
 if p_installation is null or p_token is null or length(p_token) not between 20 and 1024 or p_token !~ '^[A-Za-z0-9_:-]+$' then raise exception 'invalid token';end if;
 ep:='fcm:'||p_token;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_installation::text,0));
 insert into crm_private.mobile_push_subscriptions(user_id,app_role,endpoint,p256dh,auth_key,fcm_installation,enabled)
 values(auth.uid(),r,ep,null,null,p_installation,true)
 on conflict(endpoint) do update set user_id=excluded.user_id,app_role=excluded.app_role,enabled=true,updated_at=now()
 where mobile_push_subscriptions.fcm_installation=excluded.fcm_installation;
 if not found then return false;end if;
 update crm_private.mobile_push_subscriptions set enabled=false,updated_at=now() where fcm_installation=p_installation and endpoint<>ep and enabled;
 return true;
end $$;
-- Queue a privacy-preserving alert for administrators on an actual new or changed response.
alter table crm_private.mobile_events add column response_offer_id uuid references public.crm_job_offers(id) on delete cascade, add column response_revision integer;
alter table crm_private.mobile_events drop constraint mobile_events_kind_check;
alter table crm_private.mobile_events add constraint mobile_events_kind_check check (kind in ('offer','test','response'));
alter table crm_private.mobile_events drop constraint mobile_events_check;
alter table crm_private.mobile_events add constraint mobile_events_check check (
 (kind='offer' and offer_id is not null and revision is not null and response_offer_id is null and response_revision is null)
 or (kind='test' and offer_id is null and revision is null and response_offer_id is null and response_revision is null)
 or (kind='response' and offer_id is null and revision is null and response_offer_id is not null and response_revision is not null)
);
create index mobile_events_response_offer_idx on crm_private.mobile_events(response_offer_id) where response_offer_id is not null;
create or replace function crm_private.queue_admin_response_notification() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if tg_op='UPDATE' then
   if new.revision=old.revision and new.response=old.response then return new;end if;
 end if;
 insert into crm_private.mobile_events(subscription_id,kind,response_offer_id,response_revision)
 select p.id,'response',new.offer_id,new.revision from crm_private.mobile_push_subscriptions p
 join public.crm_admins a on a.user_id=p.user_id where p.enabled and p.app_role='admin';
 return new;
end $$;
revoke all on function crm_private.queue_admin_response_notification() from public,anon,authenticated;
create trigger crm_queue_admin_response_notification after insert or update of response,revision on public.crm_job_responses
for each row execute function crm_private.queue_admin_response_notification();
create or replace function crm_private.mobile_event_claim() returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb; stamp timestamptz:=clock_timestamp();
begin
 insert into crm_private.mobile_events(subscription_id,offer_id,revision,kind)
 select p.id,o.id,o.revision,'offer' from public.crm_job_offers o cross join crm_private.mobile_push_subscriptions p
 join public.crm_staff s on s.user_id=p.user_id and s.active
 where p.enabled and p.app_role='worker' and o.is_open and o.updated_at>stamp-interval '24 hours' and (o.scheduled_date+o.scheduled_time) at time zone 'Europe/Warsaw'>stamp
 and not exists(select 1 from public.crm_assignments a where a.job_id=o.job_id and a.staff_id=s.id and a.status='planned')
 on conflict(subscription_id,offer_id,revision) do nothing;
 with candidates as (
 select d.id from crm_private.mobile_events d join crm_private.mobile_push_subscriptions p on p.id=d.subscription_id and p.enabled
 left join public.crm_job_offers o on o.id=d.offer_id
 where d.state in ('pending','sending') and d.next_attempt<=stamp and d.attempts<3 and d.created_at>stamp-interval '24 hours'
 and ((p.app_role='worker' and exists(select 1 from public.crm_staff s where s.user_id=p.user_id and s.active)) or (p.app_role='admin' and exists(select 1 from public.crm_admins a where a.user_id=p.user_id)))
 and (d.kind='test' or (d.kind='response' and p.app_role='admin' and exists(select 1 from public.crm_job_offers ro where ro.id=d.response_offer_id and ro.revision=d.response_revision)) or (d.kind='offer' and p.app_role='worker' and o.is_open and o.revision=d.revision and (o.scheduled_date+o.scheduled_time) at time zone 'Europe/Warsaw'>stamp
 and not exists(select 1 from public.crm_job_responses r join public.crm_staff s on s.id=r.staff_id where r.offer_id=o.id and r.revision=o.revision and s.user_id=p.user_id)
 and not exists(select 1 from public.crm_assignments a join public.crm_staff s on s.id=a.staff_id where a.job_id=o.job_id and a.status='planned' and s.user_id=p.user_id)))
 order by case when d.kind='test' then 0 else 1 end,d.created_at limit 30 for update of d skip locked
 ),claimed as(
 update crm_private.mobile_events d set state='sending',attempts=d.attempts+1,next_attempt=stamp+interval '5 minutes',claim_id=gen_random_uuid()
 from candidates c where d.id=c.id returning d.*
 ) select coalesce(jsonb_agg(jsonb_build_object('id',d.id,'claim_id',d.claim_id,'endpoint',p.endpoint,'p256dh',p.p256dh,'auth',p.auth_key,'kind',d.kind,'tag','event-'||d.id::text)), '[]'::jsonb) into result from claimed d join crm_private.mobile_push_subscriptions p on p.id=d.subscription_id;
 return result;
end $$;
