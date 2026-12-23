begin;
create table crm_private.mobile_events (
 id uuid primary key default gen_random_uuid(),subscription_id uuid not null references crm_private.mobile_push_subscriptions(id) on delete cascade,
 offer_id uuid references public.crm_job_offers(id) on delete cascade,revision integer,
 kind text not null check(kind in ('offer','test')),state text not null default 'pending' check(state in ('pending','sending','sent','failed')),
 attempts integer not null default 0,next_attempt timestamptz not null default now(),claim_id uuid,created_at timestamptz not null default now(),
 check((kind='offer' and offer_id is not null and revision is not null) or (kind='test' and offer_id is null and revision is null)),
 unique(subscription_id,offer_id,revision)
);
alter table crm_private.mobile_events enable row level security;
revoke all on crm_private.mobile_events from public,anon,authenticated;
create index mobile_events_due_idx on crm_private.mobile_events(state,next_attempt) where state in ('pending','sending');
create index mobile_events_offer_idx on crm_private.mobile_events(offer_id);
create index mobile_events_sub_idx on crm_private.mobile_events(subscription_id,created_at);
create function crm_private.mobile_push_test(p_endpoint text) returns boolean language plpgsql security definer set search_path='' as $$
declare s uuid;
begin
 select id into s from crm_private.mobile_push_subscriptions where user_id=auth.uid() and endpoint=p_endpoint and enabled for update;
 if s is null then raise exception 'not authorized' using errcode='42501';end if;
 if exists(select 1 from crm_private.mobile_events where subscription_id=s and kind='test' and created_at>now()-interval '1 minute') then return true;end if;
 insert into crm_private.mobile_events(subscription_id,kind) values(s,'test');return true;
end $$;
create function public.crm_mobile_push_test(p_endpoint text) returns boolean language sql security invoker set search_path='' as $$select crm_private.mobile_push_test(p_endpoint)$$;
revoke all on function crm_private.mobile_push_test(text),public.crm_mobile_push_test(text) from public,anon,authenticated;
grant execute on function crm_private.mobile_push_test(text),public.crm_mobile_push_test(text) to authenticated;
create function crm_private.mobile_event_claim() returns jsonb language plpgsql security definer set search_path='' as $$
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
 and (d.kind='test' or (o.is_open and o.revision=d.revision and (o.scheduled_date+o.scheduled_time) at time zone 'Europe/Warsaw'>stamp
 and not exists(select 1 from public.crm_job_responses r join public.crm_staff s on s.id=r.staff_id where r.offer_id=o.id and r.revision=o.revision and s.user_id=p.user_id)
 and not exists(select 1 from public.crm_assignments a join public.crm_staff s on s.id=a.staff_id where a.job_id=o.job_id and a.status='planned' and s.user_id=p.user_id)))
 order by case when d.kind='test' then 0 else 1 end,d.created_at limit 30 for update of d skip locked
 ),claimed as(
 update crm_private.mobile_events d set state='sending',attempts=d.attempts+1,next_attempt=stamp+interval '5 minutes',claim_id=gen_random_uuid()
 from candidates c where d.id=c.id returning d.*
 ) select coalesce(jsonb_agg(jsonb_build_object('id',d.id,'claim_id',d.claim_id,'endpoint',p.endpoint,'p256dh',p.p256dh,'auth',p.auth_key,'kind',d.kind,'tag','event-'||d.id::text)), '[]'::jsonb) into result from claimed d join crm_private.mobile_push_subscriptions p on p.id=d.subscription_id;
 return result;
end $$;
create function crm_private.mobile_event_finish(p_id uuid,p_claim uuid,p_result text) returns boolean language plpgsql security definer set search_path='' as $$
declare subscription uuid;
begin
 if p_result not in ('sent','retry','gone','failed') then raise exception 'invalid result';end if;
 update crm_private.mobile_events set state=case when p_result='sent' then 'sent' when p_result='retry' and attempts<3 then 'pending' else 'failed' end,next_attempt=now()+interval '2 minutes',claim_id=null
 where id=p_id and state='sending' and claim_id=p_claim returning subscription_id into subscription;
 if not found then return false;end if;
 if p_result='gone' then update crm_private.mobile_push_subscriptions set enabled=false where id=subscription;end if;
 return true;
end $$;
create function public.crm_mobile_event_claim() returns jsonb language sql security invoker set search_path='' as $$select crm_private.mobile_event_claim()$$;
create function public.crm_mobile_event_finish(p_id uuid,p_claim uuid,p_result text) returns boolean language sql security invoker set search_path='' as $$select crm_private.mobile_event_finish(p_id,p_claim,p_result)$$;
revoke all on function crm_private.mobile_event_claim(),crm_private.mobile_event_finish(uuid,uuid,text),public.crm_mobile_event_claim(),public.crm_mobile_event_finish(uuid,uuid,text) from public,anon,authenticated;
grant execute on function crm_private.mobile_event_claim(),crm_private.mobile_event_finish(uuid,uuid,text),public.crm_mobile_event_claim(),public.crm_mobile_event_finish(uuid,uuid,text) to service_role;
-- Reuse the existing job command and scheduler secret; do not expose credentials.
select cron.alter_job((select jobid from cron.job where jobname='crm-mobile-push'),schedule:='* * * * *');
commit;
